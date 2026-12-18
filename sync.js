/*
 * Fluxo — sincronização em nuvem (Firebase) para usar a dois.
 *
 * Como funciona:
 * - O app continua guardando tudo no aparelho e funciona sem internet.
 * - Cada coleção (contas, categorias, lançamentos, recorrentes, aprendizado) é
 *   comparada com a última versão sincronizada ("sombra"). O que mudou aqui é
 *   enviado; o que mudou no outro celular é recebido.
 * - Se os dois mudarem o mesmo lançamento, vale a alteração mais recente.
 * - O Firebase guarda as gravações feitas sem internet e envia quando a conexão volta.
 */
(function (root) {
  'use strict';

  const COLS = ['accounts', 'categories', 'txs', 'recurring', 'meta'];

  /* ---------- utilitários ---------- */
  function stable(o) {
    if (o === null || typeof o !== 'object') return JSON.stringify(o);
    if (Array.isArray(o)) return '[' + o.map(stable).join(',') + ']';
    return '{' + Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + stable(o[k])).join(',') + '}';
  }
  function hash(o) {
    const s = stable(o);
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36) + '.' + s.length.toString(36);
  }
  const clean = (o) => JSON.parse(JSON.stringify(o)); // remove undefined e funções
  const stamp = (o) => (o && (o.updatedAt || o.createdAt)) || 0;

  /* ---------- motor de sincronização (independe do Firebase) ---------- */
  /**
   * backend: { listen(col, onChanges, onMeta, onError) -> unsubscribe, write(ops) -> Promise }
   * getCol(col) -> array local; setCol(col, array) grava no estado local
   * shadow: { col: { id: hash } } — persistido pelo app junto com o estado
   */
  function SyncEngine({ backend, getCol, setCol, shadow, onChange, onStatus }) {
    for (const c of COLS) shadow[c] = shadow[c] || {};
    const unsubs = [];
    let firstLeft = COLS.length, timer = null, running = false, writing = Promise.resolve();
    const meta = {};
    const status = (s, extra) => onStatus && onStatus(s, extra);

    function apply(col, changes) {
      const sh = shadow[col];
      const map = new Map(getCol(col).map((x) => [x.id, x]));
      let changed = false;
      for (const ch of changes) {
        const id = ch.id, base = sh[id], local = map.get(id);
        if (ch.type === 'removed') {
          if (!local) { delete sh[id]; continue; }
          if (hash(clean(local)) === base) { map.delete(id); delete sh[id]; changed = true; }
          continue; // alterado aqui depois: será reenviado
        }
        const r = { ...ch.data, id };
        const rh = hash(r);
        if (!local) {
          if (base && base === rh) continue; // apagado aqui, exclusão pendente de envio
          map.set(id, r); sh[id] = rh; changed = true; continue;
        }
        const lh = hash(clean(local));
        if (lh === rh) { sh[id] = rh; continue; }
        if (lh === base || base === undefined || stamp(r) >= stamp(local)) { map.set(id, r); sh[id] = rh; changed = true; }
        // senão a versão local é mais nova e será enviada
      }
      if (changed) setCol(col, [...map.values()]);
      return changed;
    }

    function collectOps() {
      const ops = [];
      for (const col of COLS) {
        const sh = shadow[col];
        const ids = new Set();
        for (const item of getCol(col)) {
          if (!item || !item.id) continue;
          ids.add(item.id);
          const data = clean(item);
          const h = hash(data);
          if (sh[item.id] !== h) { const { id, ...rest } = data; ops.push({ type: 'set', col, id, data: rest }); sh[item.id] = h; }
        }
        for (const id of Object.keys(sh)) if (!ids.has(id)) { ops.push({ type: 'delete', col, id }); delete sh[id]; }
      }
      return ops;
    }

    function push() {
      if (!running) return Promise.resolve(0);
      const ops = collectOps();
      if (!ops.length) return Promise.resolve(0);
      status('enviando');
      writing = writing.then(() => backend.write(ops)).then(() => { status(meta.offline ? 'offline' : 'sincronizado'); return ops.length; }, (e) => { status('erro', e); return 0; });
      return writing;
    }

    return {
      start() {
        if (running) return;
        running = true;
        status('conectando');
        for (const col of COLS) {
          let first = true;
          unsubs.push(backend.listen(col, (changes) => {
            if (apply(col, changes) && onChange) onChange(col);
          }, (m) => {
            meta.offline = !!m.fromCache;
            if (first) { first = false; firstLeft--; if (firstLeft === 0) { push(); } }
            status(m.pending ? 'enviando' : m.fromCache ? 'offline' : 'sincronizado');
          }, (e) => status('erro', e)));
        }
      },
      stop() { running = false; while (unsubs.length) { const u = unsubs.pop(); try { u(); } catch (e) { /* já parado */ } } clearTimeout(timer); status('desligado'); },
      push,
      pushSoon(ms = 400) { clearTimeout(timer); timer = setTimeout(push, ms); },
      get running() { return running; },
      _apply: apply, _collectOps: collectOps,
    };
  }

  /* ---------- backend Firebase ---------- */
  function firebaseBackend(FB, db, hid) {
    const colRef = (col) => FB.collection(db, 'households', hid, col);
    return {
      listen(col, onChanges, onMeta, onError) {
        return FB.onSnapshot(colRef(col), { includeMetadataChanges: true }, (snap) => {
          const ch = snap.docChanges().map((c) => ({ type: c.type, id: c.doc.id, data: c.doc.data() }));
          if (ch.length) onChanges(ch);
          onMeta({ fromCache: snap.metadata.fromCache, pending: snap.metadata.hasPendingWrites });
        }, onError);
      },
      async write(ops) {
        for (let i = 0; i < ops.length; i += 400) {
          const b = FB.writeBatch(db);
          for (const o of ops.slice(i, i + 400)) {
            const ref = FB.doc(db, 'households', hid, o.col, o.id);
            if (o.type === 'set') b.set(ref, o.data); else b.delete(ref);
          }
          await b.commit();
        }
      },
    };
  }

  /* ---------- conta, casa e convite ---------- */
  const ALPHA = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  function newCode() {
    const v = crypto.getRandomValues(new Uint8Array(20));
    return [...v].map((b) => ALPHA[b % 32]).join('');
  }
  const fmtCode = (c) => (c || '').replace(/(.{5})(?=.)/g, '$1-');
  const parseCode = (c) => String(c || '').toUpperCase().replace(/[^0-9A-Z]/g, '');

  const AUTH_MSG = {
    'auth/invalid-email': 'E-mail inválido.',
    'auth/missing-password': 'Informe a senha.',
    'auth/weak-password': 'A senha precisa ter pelo menos 6 caracteres.',
    'auth/email-already-in-use': 'Este e-mail já tem conta. Use “Entrar”.',
    'auth/invalid-credential': 'E-mail ou senha incorretos.',
    'auth/wrong-password': 'E-mail ou senha incorretos.',
    'auth/user-not-found': 'Não existe conta com este e-mail.',
    'auth/too-many-requests': 'Muitas tentativas. Espere alguns minutos.',
    'auth/network-request-failed': 'Sem conexão com a internet.',
    'auth/operation-not-allowed': 'O login por e-mail não está ativado no Firebase (veja o guia, passo 2).',
    'permission-denied': 'Sem permissão. Confira as regras do Firestore (guia, passo 4) ou o código do convite.',
    'not-found': 'Código de convite não encontrado.',
    'unavailable': 'Sem conexão com o servidor. Tente de novo com internet.',
  };
  const errMsg = (e) => AUTH_MSG[e && e.code] || (e && e.message) || String(e);

  function Cloud(FB, config) {
    const app = FB.initializeApp(config);
    let auth, db;
    auth = FB.initializeAuth(app, { persistence: [FB.indexedDBLocalPersistence, FB.browserLocalPersistence] });
    try { db = FB.initializeFirestore(app, { localCache: FB.persistentLocalCache(), ignoreUndefinedProperties: true }); }
    catch (e) { db = FB.initializeFirestore(app, { localCache: FB.memoryLocalCache(), ignoreUndefinedProperties: true }); }
    const uid = () => auth.currentUser && auth.currentUser.uid;
    return {
      auth, db,
      onAuth: (cb) => FB.onAuthStateChanged(auth, cb),
      signIn: (email, pass) => FB.signInWithEmailAndPassword(auth, email.trim(), pass),
      async signUp(email, pass, name) {
        const c = await FB.createUserWithEmailAndPassword(auth, email.trim(), pass);
        if (name) await FB.updateProfile(c.user, { displayName: name });
        return c;
      },
      reset: (email) => FB.sendPasswordResetEmail(auth, email.trim()),
      signOut: () => FB.signOut(auth),
      async userDoc() { const s = await FB.getDoc(FB.doc(db, 'users', uid())); return s.exists() ? s.data() : null; },
      async createHousehold(name) {
        const hid = newCode();
        await FB.setDoc(FB.doc(db, 'households', hid), { owner: uid(), members: [uid()], names: { [uid()]: name }, createdAt: Date.now() });
        await FB.setDoc(FB.doc(db, 'users', uid()), { householdId: hid, name });
        return hid;
      },
      async joinHousehold(code, name) {
        const hid = parseCode(code);
        if (hid.length !== 20) throw Object.assign(new Error('O código tem 20 letras e números.'), { code: 'bad-code' });
        await FB.updateDoc(FB.doc(db, 'households', hid), { members: FB.arrayUnion(uid()), ['names.' + uid()]: name });
        await FB.setDoc(FB.doc(db, 'users', uid()), { householdId: hid, name });
        return hid;
      },
      async leaveHousehold(hid) {
        await FB.updateDoc(FB.doc(db, 'households', hid), { members: FB.arrayRemove(uid()), ['names.' + uid()]: FB.deleteField() });
        await FB.setDoc(FB.doc(db, 'users', uid()), { householdId: null });
      },
      async rename(hid, name) {
        await FB.updateDoc(FB.doc(db, 'households', hid), { ['names.' + uid()]: name });
        await FB.setDoc(FB.doc(db, 'users', uid()), { householdId: hid, name });
      },
      listenHousehold(hid, cb, onError) {
        return FB.onSnapshot(FB.doc(db, 'households', hid), (s) => cb(s.exists() ? s.data() : null), onError);
      },
      engine(hid, opts) { return SyncEngine({ ...opts, backend: firebaseBackend(FB, db, hid) }); },
    };
  }

  const api = { SyncEngine, firebaseBackend, Cloud, hash, clean, stable, COLS, newCode, fmtCode, parseCode, errMsg };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FluxoSync = api;
})(typeof self !== 'undefined' ? self : this);
