/*
 * Fluxo — aplicativo (interface, armazenamento, voz, bloqueio, exportações).
 * Depende de parser.js (frases -> lançamentos) e core.js (cálculos e assistente).
 */
(() => {
  'use strict';
  const P = window.FluxoParser, C = window.FluxoCore, L = window.FluxoPlans;
  const { fmt, fmtDate } = C;
  const app = document.getElementById('app');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const today = () => { const d = new Date(); d.setHours(12, 0, 0, 0); return d; };
  const todayStr = () => P.ymd(today());
  const VERSION = '1.4.0';
  const IOS_APP = window.navigator.standalone === true;

  /* =========================================================
   * Ícones
   * ======================================================= */
  const ic = (d) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const I = {
    mic: ic('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
    send: ic('<path d="M5 12h14M13 6l6 6-6 6"/>'),
    gear: ic('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
    plus: ic('<path d="M12 5v14M5 12h14"/>'),
    minus: ic('<path d="M5 12h14"/>'),
    swap: ic('<path d="M7 7h13l-4-4M17 17H4l4 4"/>'),
    left: ic('<path d="M15 18l-6-6 6-6"/>'),
    right: ic('<path d="M9 18l6-6-6-6"/>'),
    x: ic('<path d="M18 6L6 18M6 6l12 12"/>'),
    back: ic('<path d="M15 18l-6-6 6-6"/>'),
    search: ic('<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>'),
    lock: ic('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
    check: ic('<path d="M5 12l5 5 9-10"/>'),
    chart: ic('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
  };

  /* =========================================================
   * Armazenamento local (IndexedDB, com reserva em localStorage)
   * ======================================================= */
  const DB = (() => {
    let dbp = null;
    const open = () => dbp || (dbp = new Promise((res, rej) => {
      const r = indexedDB.open('fluxo', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));
    const run = async (mode, fn) => {
      const db = await open();
      return new Promise((res, rej) => {
        const t = db.transaction('kv', mode);
        const req = fn(t.objectStore('kv'));
        t.oncomplete = () => res(req && req.result);
        t.onerror = () => rej(t.error);
        t.onabort = () => rej(t.error);
      });
    };
    return {
      async get(k) { try { return await run('readonly', (s) => s.get(k)); } catch (e) { const v = localStorage.getItem('fluxo:' + k); return v ? JSON.parse(v) : undefined; } },
      async set(k, v) { try { await run('readwrite', (s) => s.put(v, k)); } catch (e) { localStorage.setItem('fluxo:' + k, JSON.stringify(v)); } },
    };
  })();

  const newState = () => ({
    version: 1,
    settings: { name: '', autoSave: false, quickStart: true, autoSendDictation: true, defaultAccountId: 'cc', lock: false, credId: null, pinHash: null, lastBackup: null, created: todayStr(), uid: null, email: '', hid: null },
    accounts: [
      { id: 'carteira', name: 'Carteira', type: 'dinheiro', institution: '', initialBalance: 0 },
      { id: 'cc', name: 'Conta corrente', type: 'corrente', institution: '', initialBalance: 0 },
    ],
    categories: P.DEFAULT_CATEGORIES.map((c) => ({ ...c, kw: [...c.kw] })),
    txs: [], recurring: [], learn: {}, chat: [], members: [], sync: { hid: null, shadow: {} }, goals: [], debts: [], budget: { ...L.DEFAULT_BUDGET },
  });
  // Garante que dados antigos ou restaurados tenham todos os campos
  function migrate(s) {
    const base = newState();
    s = s && typeof s === 'object' ? s : base;
    s.settings = { ...base.settings, ...(s.settings || {}) };
    for (const k of ['accounts', 'categories', 'txs', 'recurring', 'chat']) if (!Array.isArray(s[k])) s[k] = base[k];
    if (!s.categories.length) s.categories = base.categories;
    s.learn = s.learn || {};
    s.members = Array.isArray(s.members) ? s.members : [];
    s.goals = Array.isArray(s.goals) ? s.goals : [];
    s.debts = Array.isArray(s.debts) ? s.debts : [];
    s.budget = { ...L.DEFAULT_BUDGET, ...(s.budget || {}) };
    s.sync = s.sync && typeof s.sync === 'object' ? s.sync : { hid: null, shadow: {} };
    s.sync.shadow = s.sync.shadow || {};
    for (const a of s.accounts) if (!a.owner) a.owner = s.settings.uid || 'me';
    s.version = 1;
    return s;
  }

  let S = null;
  let saveTimer = null;
  const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(flush, 80); if (engine && engine.running) engine.pushSoon(); };
  const flush = () => { clearTimeout(saveTimer); if (S) return DB.set('state', S).catch((e) => toast('Erro ao salvar: ' + e.message)); };

  /* =========================================================
   * Estado da interface
   * ======================================================= */
  const ui = { fin: 'relatorios', view: 'inicio', period: 'mes', custom: null, filter: 'todos', person: 'todos', search: '', limit: 120, rep: { unit: 'mes', offset: 0 }, draft: null };
  const VIEWS_OK = ['inicio', 'extrato', 'relatorios', 'assistente', 'mais'];

  /* =========================================================
   * Utilidades de interface: toast, diálogo, folha inferior
   * ======================================================= */
  let toastTimer;
  function toast(msg, action) {
    document.querySelectorAll('.toast').forEach((t) => t.remove());
    const el = document.createElement('div');
    el.className = 'toast'; el.setAttribute('role', 'status');
    el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button>${esc(action.label)}</button>` : ''}`;
    if (action) el.querySelector('button').onclick = () => { el.remove(); action.fn(); };
    document.body.appendChild(el);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.remove(), action ? 6000 : 3500);
  }
  function ask(msg, { ok = 'Confirmar', cancel = 'Cancelar', danger = false } = {}) {
    return new Promise((res) => {
      const scrim = document.createElement('div'); scrim.className = 'scrim show'; scrim.style.zIndex = 59;
      const d = document.createElement('div'); d.className = 'dialog'; d.setAttribute('role', 'alertdialog');
      d.innerHTML = `<p>${esc(msg)}</p><div class="btns"><button class="btn" data-r="0">${esc(cancel)}</button><button class="btn ${danger ? 'danger' : 'primary'}" data-r="1">${esc(ok)}</button></div>`;
      const done = (v) => { scrim.remove(); d.remove(); res(v); };
      d.addEventListener('click', (e) => { const b = e.target.closest('[data-r]'); if (b) done(b.dataset.r === '1'); });
      scrim.onclick = () => done(false);
      document.body.append(scrim, d);
      d.querySelector('[data-r="1"]').focus();
    });
  }
  let sheetEl = null, scrimEl = null, sheetClose = null;
  function openSheet(html, { onClose } = {}) {
    closeSheet(true);
    scrimEl = document.createElement('div'); scrimEl.className = 'scrim';
    sheetEl = document.createElement('div'); sheetEl.className = 'sheet'; sheetEl.setAttribute('role', 'dialog');
    sheetEl.innerHTML = '<div class="grab"></div>' + html;
    scrimEl.onclick = () => closeSheet();
    document.body.append(scrimEl, sheetEl);
    sheetClose = onClose || null;
    requestAnimationFrame(() => { scrimEl.classList.add('show'); sheetEl.classList.add('show'); });
    return sheetEl;
  }
  function setSheet(html) { if (sheetEl) { sheetEl.innerHTML = '<div class="grab"></div>' + html; sheetEl.scrollTop = 0; } }
  function closeSheet(instant) {
    if (!sheetEl) return;
    const s = sheetEl, sc = scrimEl, cb = sheetClose;
    sheetEl = scrimEl = sheetClose = null;
    if (stopVoice) stopVoice();
    if (instant) { s.remove(); sc.remove(); } else { s.classList.remove('show'); sc.classList.remove('show'); setTimeout(() => { s.remove(); sc.remove(); }, 250); }
    if (cb) cb();
  }

  /* =========================================================
   * Dinheiro e datas
   * ======================================================= */
  function parseMoney(str) {
    let s = String(str || '').replace(/[R$\s]/g, '');
    if (!s) return null;
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    const v = Number(s);
    return isFinite(v) && v >= 0 ? Math.round(v * 100) : null;
  }
  const moneyInput = (c) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));
  function addMonths(dateStr, n) {
    const d = P.parseYmd(dateStr);
    const y = d.getFullYear(), m = d.getMonth() + n;
    const dim = P.daysInMonth(y, m);
    return P.ymd(new Date(y, m, Math.min(d.getDate(), dim)));
  }
  const accName = (id) => (C.accById(S, id) || {}).name || '—';
  const activeAccounts = () => S.accounts.filter((a) => !a.archived);
  const catOf = (id) => S.categories.find((c) => c.id === id);
  const TYPE_LABEL = { dinheiro: 'Dinheiro', corrente: 'Conta corrente', poupanca: 'Poupança', investimento: 'Investimento', credito: 'Cartão de crédito', outra: 'Outra' };

  /* =========================================================
   * Gráficos (SVG desenhado aqui, sem bibliotecas — funciona offline)
   * ======================================================= */
  const chartW = () => Math.max(260, Math.min(608, document.documentElement.clientWidth - 32) - 32);
  function barsChart(buckets) {
    const W = chartW(), H = 180, pb = 18, pt = 20;
    const max = Math.max(1, ...buckets.map((b) => Math.max(b.in, b.out)));
    const bw = (W - 4) / buckets.length;
    const gap = Math.max(1, Math.min(4, bw * 0.15));
    const barw = Math.max(1.5, (bw - gap * 3) / 2);
    const step = Math.ceil(buckets.length / 7);
    let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Gráfico de entradas e saídas">`;
    s += `<line x1="0" x2="${W}" y1="${H - pb}" y2="${H - pb}" stroke="var(--line)"/>`;
    buckets.forEach((b, i) => {
      const x = 2 + i * bw + gap;
      const hi = ((H - pb - pt) * b.in) / max, ho = ((H - pb - pt) * b.out) / max;
      if (b.in) s += `<rect x="${x.toFixed(1)}" y="${(H - pb - hi).toFixed(1)}" width="${barw.toFixed(1)}" height="${hi.toFixed(1)}" rx="${Math.min(3, barw / 2)}" fill="var(--in)"><title>${esc(b.label)}: entradas ${fmt(b.in)}</title></rect>`;
      if (b.out) s += `<rect x="${(x + barw + gap).toFixed(1)}" y="${(H - pb - ho).toFixed(1)}" width="${barw.toFixed(1)}" height="${ho.toFixed(1)}" rx="${Math.min(3, barw / 2)}" fill="var(--out)"><title>${esc(b.label)}: saídas ${fmt(b.out)}</title></rect>`;
      if (i % step === 0) s += `<text x="${(2 + i * bw + bw / 2).toFixed(1)}" y="${H - 4}" text-anchor="middle">${esc(b.label)}</text>`;
    });
    if (max > 1) s += `<text x="${W - 2}" y="12" text-anchor="end">${esc(fmt(max))}</text>`;
    s += "</svg>";
    return s + '<div class="legend"><span><i style="background:var(--in)"></i>Entradas</span><span><i style="background:var(--out)"></i>Saídas</span></div>';
  }
  function lineChart(points) {
    const W = chartW(), H = 150, pb = 18, pt = 14;
    if (points.length < 2) return '<div class="empty">Poucos dados para o gráfico.</div>';
    const vals = points.map((p) => p.value);
    let min = Math.min(...vals), max = Math.max(...vals);
    if (min === max) { min -= 100; max += 100; }
    const x = (i) => 4 + (i * (W - 8)) / (points.length - 1);
    const y = (v) => pt + ((H - pb - pt) * (max - v)) / (max - min);
    const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
    const area = `${d}L${x(points.length - 1).toFixed(1)},${H - pb}L${x(0)},${H - pb}Z`;
    const last = points[points.length - 1];
    let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" style="height:${H}px" role="img" aria-label="Evolução do saldo">`;
    s += `<path d="${area}" fill="var(--accent)" opacity=".10"/><path d="${d}" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linejoin="round"/>`;
    if (min < 0 && max > 0) s += `<line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" stroke="var(--muted)" stroke-dasharray="3 3"/>`;
    s += `<circle cx="${x(points.length - 1)}" cy="${y(last.value)}" r="3.5" fill="var(--accent)"/>`;
    s += `<text x="4" y="${H - 4}">${esc(points[0].label)}</text><text x="${W - 4}" y="${H - 4}" text-anchor="end">${esc(last.label)}</text>`;
    s += `<text x="${W - 4}" y="10" text-anchor="end">${esc(fmt(max))}</text></svg>`;
    return s;
  }
  // Agrupa lançamentos em barras por dia ou por mês
  function buckets(from, to) {
    const days = Math.round((P.parseYmd(to) - P.parseYmd(from)) / 864e5) + 1;
    const txs = C.realized(S, from, to, today());
    if (days <= 62) {
      const map = new Map();
      for (let d = P.parseYmd(from); P.ymd(d) <= to; d = P.addDays(d, 1)) map.set(P.ymd(d), { label: String(d.getDate()), in: 0, out: 0 });
      for (const t of txs) { const b = map.get(t.date); if (b && t.kind !== 'transfer') b[t.kind] += t.amount; }
      return [...map.values()];
    }
    const map = new Map();
    for (let d = P.parseYmd(from.slice(0, 8) + '01'); P.ymd(d) <= to; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) map.set(P.ymd(d).slice(0, 7), { label: C.MON[d.getMonth()], in: 0, out: 0 });
    for (const t of txs) { const b = map.get(t.date.slice(0, 7)); if (b && t.kind !== 'transfer') b[t.kind] += t.amount; }
    return [...map.values()];
  }
  function sampleSeries(series) {
    const step = Math.ceil(series.length / 90);
    const out = series.filter((_, i) => i % step === 0 || i === series.length - 1);
    return out.map((p) => ({ label: fmtDate(p.date), value: p.value }));
  }

  /* =========================================================
   * Componentes de lista
   * ======================================================= */
  function initials(s) { return (s || '?').trim().charAt(0).toUpperCase(); }
  function txRow(t) {
    const cat = catOf(t.categoryId);
    const color = t.kind === 'transfer' ? 'var(--tr)' : cat ? cat.color : '#868e96';
    const future = t.date > todayStr();
    const debt = t.debtId && (S.debts || []).find((x) => x.id === t.debtId), goal = t.goalId && (S.goals || []).find((x) => x.id === t.goalId);
    if (debt || goal || t.debtId || t.goalId) {
      const inc = debt ? debt.direction === 'me_devem' : t.goalOp === 'resgate';
      const sub2 = debt ? (inc ? `${esc(debt.person || 'Devedor')} → ${esc(accName(t.toAccountId))}` : `${esc(accName(t.accountId))} → ${esc(debt.person || 'credor')}`) : goal ? (inc ? `Meta → ${esc(accName(t.toAccountId))}` : `${esc(accName(t.accountId))} → meta`) : 'vínculo removido';
      return `<button class="item" data-act="edit" data-id="${esc(t.id)}"><span class="dot" style="background:${debt || t.debtId ? 'var(--tr)' : 'var(--accent)'}">${debt || t.debtId ? '⇄' : '★'}</span><span class="main"><div class="t">${esc(t.desc)} <span class="tag ${goal ? 'brand' : ''}">${t.debtId ? 'dívida' : 'meta'}</span>${t.date > todayStr() ? ' <span class="tag warn">previsto</span>' : ''}</div><div class="s">${multi() ? `<b style="font-weight:600;color:var(--ink)">${esc(personName(personKey(t)).split(' ')[0])}</b> · ` : ''}${sub2}</div></span><span class="amt num ${inc ? 'in' : 'tr'}">${inc ? '+' : '−'}${esc(fmt(t.amount))}</span></button>`;
    }
    const sub = t.kind === 'transfer'
      ? `${esc(accName(t.accountId))} → ${esc(accName(t.toAccountId))}`
      : [cat ? cat.name : 'Sem categoria', accName(t.accountId), C.METHOD_LABEL[t.method]].filter(Boolean).map(esc).join(' · ');
    const sign = t.kind === 'in' ? '+' : t.kind === 'out' ? '−' : '';
    const who = multi() ? `<b style="font-weight:600">${esc(personName(personKey(t)).split(' ')[0])}</b> · ` : '';
    const tags = (t.installment ? ` <span class="tag">${t.installment.n}/${t.installment.total}</span>` : '') + (future ? ' <span class="tag warn">previsto</span>' : '');
    return `<button class="item" data-act="edit" data-id="${esc(t.id)}">
      <span class="dot" style="background:${esc(color)}">${t.kind === 'transfer' ? '⇄' : esc(initials(cat ? cat.name : t.desc))}</span>
      <span class="main"><div class="t">${esc(t.desc || (cat && cat.name) || '—')}${tags}</div><div class="s">${who}${t.party && t.party !== t.desc ? esc(t.party) + ' · ' : ''}${sub}</div></span>
      <span class="amt num ${t.kind === 'in' ? 'in' : t.kind === 'out' ? 'out' : 'tr'}">${sign}${esc(fmt(t.amount))}</span>
    </button>`;
  }
  function commitmentRow(x) {
    const cat = catOf(x.categoryId);
    const color = x.type === 'fatura' ? 'var(--tr)' : cat ? cat.color : '#868e96';
    const tag = x.overdue ? '<span class="tag warn">atrasado</span>' : `<span class="tag">${x.type === 'fatura' ? 'fatura' : x.type === 'recorrente' ? 'recorrente' : 'agendado'}</span>`;
    const btn = x.type === 'recorrente' ? `<button class="mini" data-act="regRec" data-id="${esc(x.recurringId)}" data-m="${esc(x.refMonth)}">Registrar</button>`
      : x.type === 'fatura' ? `<button class="mini" data-act="payCard" data-id="${esc(x.cardId)}" data-v="${x.amount}">Pagar</button>` : '';
    return `<div class="item"><span class="dot" style="background:${esc(color)}">${esc(initials(x.desc))}</span>
      <span class="main"><div class="t">${esc(x.desc)} ${tag}</div><div class="s">${esc(C.fmtDateLong(x.date))} · <span class="${x.kind === 'in' ? 'in' : 'out'}">${x.kind === 'in' ? '+' : '−'}${esc(fmt(x.amount))}</span></div></span>${btn}</div>`;
  }
  const header = (title, sub) => `<header class="top"><div><div class="sub"><img src="mark.png" alt="Fluxo">${esc(sub || '')}</div><h1>${esc(title)}</h1></div><button class="iconbtn" data-go="mais" aria-label="Ajustes">${I.gear}</button></header>`;

  /* =========================================================
   * Tela: Início (painel)
   * ======================================================= */
  function viewInicio() {
    const t = today(), ts = todayStr();
    const r = C.periodRange(ui.period, t, ui.custom);
    const txs = C.realized(S, r.from, r.to, t);
    const tot = C.totals(txs);
    // compara com o mesmo número de dias do período anterior
    const prev = C.previousRange(r);
    const elapsed = Math.round((P.parseYmd(r.to < ts ? r.to : ts) - P.parseYmd(r.from)) / 864e5);
    const prevTo = P.ymd(P.addDays(P.parseYmd(prev.from), Math.max(0, elapsed)));
    const ptot = C.totals(C.realized(S, prev.from, prevTo < prev.to ? prevTo : prev.to, t));
    const cmp = (a, b) => { if (!b) return a ? 'sem base anterior' : '—'; const p = Math.round(((a - b) / b) * 100); return `${p >= 0 ? '+' : '−'}${Math.abs(p)}% vs anterior`; };
    const cash = C.cashBalance(S, ts);
    const cards = activeAccounts().filter((a) => a.type === 'credito');
    const debt = cards.reduce((s, c) => s + C.cardFaturas(S, c, t).debt, 0);
    const name = S.settings.name ? `Olá, ${S.settings.name}` : 'Fluxo';
    const periods = [['hoje', 'Hoje'], ['semana', 'Semana'], ['mes', 'Mês'], ['mesAnterior', 'Mês anterior'], ['custom', 'Período…']];

    let h = header(name, new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }).format(t));
    const syncTag = S.settings.hid ? `<span class="sync ${cloudStatus === 'sincronizado' || cloudStatus === 'enviando' ? '' : 'off'}"><i></i>${esc(STATUS_LABEL[cloudStatus] || cloudStatus)}</span>` : '';
    h += `<section class="card hero"><div class="top"><div class="lbl">Saldo disponível${multi() ? ' · casa' : ''}</div>${syncTag}</div><div class="big num ${cash < 0 ? 'out' : ''}">${esc(fmt(cash))}</div>
      <div class="note">${debt ? `Cartões: ${esc(fmt(debt))} em faturas a pagar` : 'Contas e carteira, sem cartões de crédito'}</div>
      <div class="quick noprint">
        <button data-act="new" data-k="in"><span class="in">${I.plus}</span>Entrada</button>
        <button data-act="new" data-k="out"><span class="out">${I.minus}</span>Saída</button>
        <button data-act="voice"><span style="color:var(--accent)">${I.mic}</span>Falar</button>
      </div></section>`;

    if (!S.txs.length) {
      h += `<section class="card"><h2>Comece por aqui</h2><p class="muted" style="margin:0 0 12px">Escreva ou fale como numa conversa: “gastei 45 na padaria”, “recebi 500 do cliente João”. O Fluxo entende, categoriza e pede confirmação.</p>
        <div class="btns"><button class="btn" data-act="accounts">Ajustar saldos iniciais</button><button class="btn primary" data-act="quick">Primeiro lançamento</button></div></section>`;
    }
    const lastB = S.settings.lastBackup;
    if (S.txs.length >= 15 && (!lastB || (t - P.parseYmd(lastB)) / 864e5 > 30)) {
      h += `<div class="notice">Seus dados ficam só neste iPhone. ${lastB ? 'Último backup em ' + esc(fmtDate(lastB)) + '.' : 'Você ainda não fez backup.'} <button class="mini" data-act="backup">Fazer backup</button></div>`;
    }

    h += `<div class="chips noprint" role="tablist">${periods.map(([k, l]) => `<button class="chip ${ui.period === k ? 'on' : ''}" data-act="period" data-k="${k}">${k === 'custom' && ui.period === 'custom' ? esc(r.label) : l}</button>`).join('')}</div>`;
    h += `<div class="stats">
      <div class="stat"><div class="k">Entradas</div><div class="v num in">${esc(fmt(tot.in))}</div><div class="d">${esc(cmp(tot.in, ptot.in))}</div></div>
      <div class="stat"><div class="k">Saídas</div><div class="v num out">${esc(fmt(tot.out))}</div><div class="d">${esc(cmp(tot.out, ptot.out))}</div></div>
      <div class="stat"><div class="k">Resultado</div><div class="v num ${tot.net < 0 ? 'out' : ''}">${esc(C.fmtSigned(tot.net))}</div><div class="d">${tot.in ? Math.round((tot.out / tot.in) * 100) + '% da renda gasta' : '—'}</div></div>
    </div>`;

    const days = Math.round((P.parseYmd(r.to) - P.parseYmd(r.from)) / 864e5) + 1;
    const cf = days < 14 ? P.ymd(P.addDays(t, -29)) : r.from;
    const ct = days < 14 ? ts : r.to;
    h += `<section class="card"><h2>Entradas e saídas <small>${days < 14 ? 'últimos 30 dias' : esc(r.label)}</small></h2>${barsChart(buckets(cf, ct))}</section>`;
    const sf = days < 14 ? cf : r.from, st = (r.to < ts ? r.to : ts);
    if (st >= sf) h += `<section class="card"><h2>Evolução do saldo <small>${days < 14 ? 'últimos 30 dias' : esc(r.label)}</small></h2>${lineChart(sampleSeries(C.balanceSeries(S, sf, st)))}</section>`;

    const cats = C.byCategory(S, txs, 'out').slice(0, 5);
    if (cats.length) {
      const top = cats[0].value;
      h += `<section class="card"><h2>Onde foi o dinheiro <small>${esc(r.label)}</small></h2><div class="bars">${cats.map((c) => `<div class="row"><div class="l"><span>${esc(c.name)}</span><b class="num">${esc(fmt(c.value))}</b></div><div class="track"><div class="fill" style="width:${((c.value / top) * 100).toFixed(1)}%;background:${esc(c.color)}"></div></div></div>`).join('')}</div></section>`;
    }

    {
      const b = L.budget(S, t), gs = S.goals || [], ds = (S.debts || []).filter((d) => !L.debtStatus(S, d).done), f = L.forecast(S, t, 3), lastF = f.months[f.months.length - 1];
      const gp = gs.length ? Math.round(gs.reduce((s, g) => s + L.goalStatus(S, g, t).pct, 0) / gs.length) : 0;
      const owe = ds.filter((d) => d.direction !== 'me_devem').reduce((s, d) => s + L.debtStatus(S, d).remaining, 0);
      const pr = (k, title, sub, val) => `<button class="item" data-act="fin" data-k="${k}"><span class="main"><div class="t">${title}</div><div class="s">${sub}</div></span><span class="amt num">${val}</span></button>`;
      h += `<section class="card"><h2>Planejamento <small>${esc(C.MONTH_NAMES[t.getMonth()])}</small></h2><div class="list">
        ${pr('orcamento', 'Orçamento 50/30/20', b.base ? b.groups.map((g) => `${g.name.split(' ')[0]} ${Math.round(g.pct)}%`).join(' · ') : 'Sem renda registrada no mês', b.base ? esc(fmt(Math.max(0, b.groups[0].limit + b.groups[1].limit - b.groups[0].used - b.groups[1].used))) + '<small>livre p/ gastar</small>' : '—')}
        ${pr('metas', 'Metas', gs.length ? `${gs.length} meta${gs.length > 1 ? 's' : ''} · ${gp}% em média` : 'Nenhuma meta ainda', gs.length ? esc(fmt(gs.reduce((s, g) => s + L.goalStatus(S, g, t).saved, 0))) + '<small>guardado</small>' : 'Criar')}
        ${pr('dividas', 'Dívidas', ds.length ? `${ds.length} em aberto` : 'Nenhuma dívida em aberto', ds.length ? esc(fmt(owe)) + '<small>a quitar</small>' : '—')}
        ${pr('previsao', 'Previsão', `saldo no fim de ${esc(lastF.label)}`, `<span class="${lastF.end < 0 ? 'out' : ''}">${esc(fmt(lastF.end))}</span>`)}
      </div></section>`;
    }
    const com = C.commitments(S, t, 30);
    h += `<section class="card"><h2>Próximos compromissos <small>30 dias</small></h2>${com.length ? `<div class="list">${com.slice(0, 5).map(commitmentRow).join('')}</div>` : '<div class="muted" style="font-size:14px">Nada previsto. Cadastre contas fixas em Ajustes › Recorrentes.</div>'}</section>`;

    // fechamentos automáticos
    const y1 = P.ymd(P.addDays(t, -1));
    const ws = P.addDays(C.startOfWeek(t), -7);
    const pm = C.periodRange('mesAnterior', t);
    const tile = (label, from, to, unit, off) => { const x = C.totals(C.realized(S, from, to, t)); return `<button class="tile" data-act="report" data-u="${unit}" data-o="${off}"><div class="k">${label}</div><div class="v num ${x.net < 0 ? 'out' : ''}">${esc(C.fmtSigned(x.net))}</div><div class="k">${esc(fmt(x.out))} gastos</div></button>`; };
    h += `<section class="card"><h2>Fechamentos <small>toque para ver</small></h2><div class="tiles">
      ${tile('Ontem', y1, y1, 'dia', -1)}${tile('Semana passada', P.ymd(ws), P.ymd(P.addDays(ws, 6)), 'semana', -1)}${tile(C.MONTH_NAMES[P.parseYmd(pm.from).getMonth()].replace(/^./, (c) => c.toUpperCase()), pm.from, pm.to, 'mes', -1)}
    </div></section>`;

    const recent = S.txs.filter((x) => x.date <= ts).sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 5);
    if (recent.length) h += `<section class="card"><h2>Últimos lançamentos <small><button class="mini" data-go="extrato">Ver todos</button></small></h2><div class="list">${recent.map(txRow).join('')}</div></section>`;
    return h;
  }

  /* =========================================================
   * Tela: Extrato
   * ======================================================= */
  function viewExtrato() {
    const ts = todayStr();
    const q = P.norm(ui.search);
    const f = ui.filter;
    let h = header('Extrato', `${S.txs.length} lançamentos`);
    h += `<label class="f" style="margin-bottom:8px"><input class="inp" type="search" placeholder="Buscar descrição, cliente, categoria…" value="${esc(ui.search)}" data-ui="search" enterkeyhint="search" aria-label="Buscar"></label>`;
    h += `<div class="chips">${[['todos', 'Todos'], ['in', 'Entradas'], ['out', 'Saídas'], ['transfer', 'Transferências'], ['previstos', 'Previstos']].map(([k, l]) => `<button class="chip ${f === k ? 'on' : ''}" data-act="filter" data-k="${k}">${l}</button>`).join('')}</div>`;

    if (f === 'previstos') {
      const com = C.commitments(S, today(), 60);
      const fut = S.txs.filter((x) => x.date > ts && (C.accById(S, x.accountId) || {}).type === 'credito').slice(0, 30);
      h += `<section class="card"><h2>Compromissos <small>60 dias</small></h2>${com.length ? '<div class="list">' + com.map(commitmentRow).join('') + '</div>' : '<div class="empty">Nada previsto.</div>'}</section>`;
      if (fut.length) h += `<section class="card"><h2>Parcelas futuras no cartão</h2><div class="list">${fut.sort((a, b) => a.date.localeCompare(b.date)).map(txRow).join('')}</div></section>`;
      return h;
    }
    if (multi()) h += `<div class="chips" style="margin-top:-6px">${[['todos', 'Todos'], ...S.members.map((m) => [m.uid, m.uid === meKey() ? 'Eu' : m.name.split(' ')[0]])].map(([k, l]) => `<button class="chip ${ui.person === k ? 'on' : ''}" data-act="person" data-k="${esc(k)}">${esc(l)}</button>`).join('')}</div>`;
    let list = S.txs.filter((x) => (f === 'todos' || x.kind === f) && (ui.person === 'todos' || !multi() || personKey(x) === ui.person));
    if (q) list = list.filter((x) => P.norm([x.desc, x.party, x.text, C.catName(S, x.categoryId), accName(x.accountId), fmt(x.amount)].join(' ')).includes(q));
    // realizados do mais novo para o mais antigo; previstos (datas futuras) no fim, do mais próximo ao mais distante
    list.sort((a, b) => { const fa = a.date > ts, fb = b.date > ts; if (fa !== fb) return fa ? 1 : -1; if (fa) return a.date.localeCompare(b.date); return b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0); });
    if (!list.length) return h + `<div class="empty">${q ? 'Nada encontrado para essa busca.' : 'Nenhum lançamento ainda. Toque em + para registrar.'}</div>`;
    const shown = list.slice(0, ui.limit);
    let cur = null, group = [];
    const flushGroup = () => {
      if (!group.length) return;
      const tt = C.totals(group);
      h += `<div class="day"><span>${cur === ts ? 'Hoje, ' : cur === P.ymd(P.addDays(today(), -1)) ? 'Ontem, ' : ''}${esc(C.fmtDateLong(cur))}${cur > ts ? ' · previsto' : ''}</span><span class="num">${tt.in ? '+' + esc(fmt(tt.in)) + ' ' : ''}${tt.out ? '−' + esc(fmt(tt.out)) : ''}</span></div><section class="card" style="padding:4px 16px"><div class="list">${group.map(txRow).join('')}</div></section>`;
      group = [];
    };
    for (const x of shown) { if (x.date !== cur) { flushGroup(); cur = x.date; } group.push(x); }
    flushGroup();
    if (list.length > ui.limit) h += `<button class="btn block" data-act="more">Mostrar mais (${list.length - ui.limit})</button>`;
    return h;
  }

  /* =========================================================
   * Tela: Relatórios (fechamento diário, semanal, mensal, anual)
   * ======================================================= */
  function repRange() {
    const t = today(), { unit, offset } = ui.rep;
    if (unit === 'dia') { const d = P.addDays(t, offset); return { from: P.ymd(d), to: P.ymd(d), label: C.fmtDateLong(P.ymd(d)) }; }
    if (unit === 'semana') { const s = P.addDays(C.startOfWeek(t), 7 * offset); return { from: P.ymd(s), to: P.ymd(P.addDays(s, 6)), label: `${fmtDate(P.ymd(s))} a ${fmtDate(P.ymd(P.addDays(s, 6)))}` }; }
    if (unit === 'ano') { const y = t.getFullYear() + offset; return { from: `${y}-01-01`, to: `${y}-12-31`, label: String(y) }; }
    const s = new Date(t.getFullYear(), t.getMonth() + offset, 1), e = new Date(t.getFullYear(), t.getMonth() + offset + 1, 0);
    return { from: P.ymd(s), to: P.ymd(e), label: C.monthLabel(P.ymd(s).slice(0, 7)).replace(/^./, (c) => c.toUpperCase()) };
  }
  const FIN = [['relatorios', 'Relatórios'], ['orcamento', 'Orçamento'], ['metas', 'Metas'], ['dividas', 'Dívidas'], ['previsao', 'Previsão']];
  function finHeader(sub) {
    return header('Finanças', sub) + `<div class="chips noprint" role="tablist" aria-label="Seções">${FIN.map(([k, l]) => `<button class="chip ${ui.fin === k ? 'on' : ''}" data-act="finSec" data-k="${k}" role="tab" aria-selected="${ui.fin === k}">${l}</button>`).join('')}</div>`;
  }
  const barRow = (pct, color) => `<div class="track" style="height:10px;border-radius:5px;background:var(--card2);overflow:hidden;margin:8px 0"><div style="height:100%;border-radius:5px;width:${Math.max(0, Math.min(100, pct)).toFixed(1)}%;background:${color}"></div></div>`;
  function viewOrcamento() {
    const b = L.budget(S, today());
    let h = finHeader('Orçamento 50/30/20');
    h += `<section class="card hero"><div class="top"><div class="lbl">Renda base de ${esc(C.MONTH_NAMES[P.parseYmd(b.from).getMonth()])}</div><button class="mini" style="background:var(--hero-btn);color:#fff" data-act="budgetCfg">Ajustar</button></div>
      <div class="big num" style="font-size:clamp(30px,10vw,40px)">${esc(fmt(b.base))}</div>
      <div class="note">${b.fixed ? 'Renda fixa definida por você' : `Recebido ${esc(fmt(b.received))}${b.expected ? ` + previsto ${esc(fmt(b.expected))}` : ''}`} · divisão ${b.cfg.needs}/${b.cfg.wants}/${b.cfg.save}</div></section>`;
    if (!b.base) h += `<div class="notice">Ainda não há renda neste mês. Lance uma entrada, cadastre o salário em Recorrentes ou defina uma renda fixa em Ajustar.</div>`;
    for (const g of b.groups) {
      const color = g.id === 'save' ? 'var(--in)' : g.state === 'estourou' ? 'var(--out)' : g.state === 'atencao' ? 'var(--warn)' : 'var(--accent)';
      const left = g.limit - g.used;
      const line = g.id === 'save'
        ? (g.used >= g.limit ? `Meta do mês atingida: ${esc(fmt(g.used))}` : `Guardado e pago: ${esc(fmt(g.used))}. Faltam ${esc(fmt(left))} para os ${g.percent}%`)
        : left >= 0 ? `Gasto ${esc(fmt(g.used))} · restam <b>${esc(fmt(left))}</b>` : `Passou <b class="out">${esc(fmt(-left))}</b> do limite`;
      h += `<section class="card"><h2>${esc(g.name)} <small>${g.percent}% · ${esc(fmt(g.limit))}</small></h2>${barRow(g.limit ? (g.used / g.limit) * 100 : 0, color)}
        <div style="font-size:14px">${line}${g.state === 'atencao' ? ' <span class="tag warn">perto do limite</span>' : g.state === 'estourou' ? ' <span class="tag warn">acima do limite</span>' : ''}</div>
        <div class="muted" style="font-size:13px;margin-top:2px">${esc(g.hint)}</div>`;
      if (g.items.length) h += `<div class="list" style="margin-top:8px">${g.items.slice(0, 8).map((it) => `<div class="item"><span class="dot" style="background:${esc(it.color || '#868e96')};width:12px;height:12px"></span><span class="main"><div class="t" style="font-weight:500">${esc(it.name)}</div></span><span class="amt num" style="font-weight:600">${esc(fmt(it.spent))}<small>de ${esc(fmt(it.suggested))} sugeridos</small></span></div>`).join('')}</div>`;
      h += `</section>`;
    }
    h += `<div class="muted" style="font-size:13px;padding:0 4px 8px">A sugestão por categoria divide o limite do grupo pelo peso de cada categoria nos últimos 3 meses. Para mudar o grupo de uma categoria, vá em Ajustes › Categorias.</div>`;
    return h;
  }
  function viewMetas() {
    let h = finHeader('Metas financeiras');
    const gs = S.goals || [];
    h += `<div class="btns" style="margin:0 0 12px"><button class="btn primary block" data-act="goalNew">${I.plus} Nova meta</button></div>`;
    if (!gs.length) return h + `<div class="empty">Crie uma meta (viagem, reserva de emergência, carro) e registre aportes com frases como “guardei 200 para a viagem”.</div>`;
    const t = today();
    for (const g of gs) {
      const s = L.goalStatus(S, g, t);
      const tip = s.done ? 'Meta alcançada.' : s.late ? `Prazo passou: faltam ${esc(fmt(s.remaining))}.` : s.perMonth ? `Guarde ${esc(fmt(s.perMonth))} por mês até ${esc(L.ymLabel(g.deadline))}.` : `Faltam ${esc(fmt(s.remaining))}.`;
      const pace = s.pace > 0 && !s.done ? ` No ritmo atual (${esc(fmt(s.pace))}/mês), chega em ${esc(L.ymLabel(s.eta || P.ymd(t).slice(0, 7)))}.` : '';
      h += `<section class="card"><h2>${esc(g.name)} <small>${g.deadline ? 'até ' + esc(L.ymLabel(g.deadline)) : 'sem prazo'}</small></h2>
        <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px"><b class="num" style="font-size:24px;letter-spacing:-.02em">${esc(fmt(s.saved))}</b><span class="muted num" style="font-size:14px">de ${esc(fmt(g.target))} · ${Math.round(s.pct)}%</span></div>
        ${barRow(s.pct, s.done ? 'var(--in)' : 'var(--accent)')}
        <div style="font-size:14px">${tip}<span class="muted">${pace}</span></div>
        <div class="btns" style="margin-top:12px"><button class="btn" data-act="goalTake" data-id="${esc(g.id)}">Resgatar</button><button class="btn" data-act="goalEdit" data-id="${esc(g.id)}">Editar</button><button class="btn primary" data-act="goalAdd" data-id="${esc(g.id)}">Guardar</button></div></section>`;
    }
    return h;
  }
  function viewDividas() {
    let h = finHeader('Dívidas e quitação');
    const ds = S.debts || [];
    const owe = ds.filter((d) => d.direction !== 'me_devem'), owed = ds.filter((d) => d.direction === 'me_devem');
    const sum = (arr) => arr.reduce((s, d) => s + L.debtStatus(S, d).remaining, 0);
    h += `<section class="card hero"><div class="lbl">Você deve</div><div class="big num" style="font-size:clamp(30px,10vw,40px)">${esc(fmt(sum(owe)))}</div><div class="note">${owed.length ? `A receber: ${esc(fmt(sum(owed)))} · ` : ''}${ds.filter((d) => !L.debtStatus(S, d).done).length} em aberto</div></section>`;
    h += `<div class="btns" style="margin:0 0 12px"><button class="btn primary block" data-act="debtNew">${I.plus} Nova dívida</button></div>`;
    if (!ds.length) return h + `<div class="empty">Cadastre uma dívida (valor, credor ou devedor). Depois, frases como “paguei 50 do empréstimo Diego” abatem sozinhas.</div>`;
    const sorted = ds.slice().sort((a, b) => Number(L.debtStatus(S, a).done) - Number(L.debtStatus(S, b).done));
    for (const d of sorted) {
      const s = L.debtStatus(S, d), inc = d.direction === 'me_devem';
      const last = s.payments[0];
      h += `<section class="card"${s.done ? ' style="opacity:.75"' : ''}><h2>${esc(d.name)} <small><span class="tag ${inc ? '' : 'warn'}">${inc ? 'me devem' : 'eu devo'}</span></small></h2>
        <div class="muted" style="font-size:14px;margin-top:-6px">${inc ? 'Devedor' : 'Credor'}: ${esc(d.person || '—')}${d.installment ? ` · parcela de ${esc(fmt(d.installment))} todo dia ${d.installmentDay || 10}` : ''}${d.dueDate ? ` · até ${esc(fmtDate(d.dueDate))}` : ''}</div>
        <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-top:10px"><b class="num" style="font-size:24px;letter-spacing:-.02em">${s.done ? 'Quitada' : esc(fmt(s.remaining))}</b><span class="muted num" style="font-size:14px">${inc ? 'recebido' : 'pago'} ${esc(fmt(s.paid))} de ${esc(fmt(d.total))}</span></div>
        ${barRow(s.pct, 'var(--in)')}
        <div class="muted" style="font-size:13px">${last ? `Último ${inc ? 'recebimento' : 'pagamento'}: ${esc(fmt(last.amount))} em ${esc(fmtDate(last.date))}` : `Nenhum ${inc ? 'recebimento' : 'pagamento'} ainda`} · ${Math.round(s.pct)}%</div>
        <div class="btns" style="margin-top:12px"><button class="btn" data-act="debtEdit" data-id="${esc(d.id)}">Detalhes</button>${s.done ? '' : `<button class="btn primary" data-act="debtPay" data-id="${esc(d.id)}" style="flex:2">${inc ? 'Registrar recebimento' : 'Registrar pagamento'}</button>`}</div></section>`;
    }
    h += `<div class="muted" style="font-size:13px;padding:0 4px 8px">Dica: escreva ou fale “paguei 50 do empréstimo Diego” ou “quitei o empréstimo do Diego”. O Fluxo reconhece a dívida pelo nome, pela pessoa ou pelas palavras extras que você cadastrou.</div>`;
    return h;
  }
  function viewPrevisao() {
    const t = today();
    const f = L.forecast(S, t, 3);
    const last = f.months[f.months.length - 1];
    let h = finHeader('Previsão de 3 meses');
    h += `<section class="card hero"><div class="lbl">Saldo previsto no fim de ${esc(last.label)}</div><div class="big num ${last.end < 0 ? 'out' : ''}" style="font-size:clamp(30px,10vw,40px)">${esc(fmt(last.end))}</div>
      <div class="note">Hoje: ${esc(fmt(C.cashBalance(S, todayStr())))}${f.negative ? ` · fica negativo em ${esc(f.low.label)}` : ''}</div></section>`;
    if (f.negative) h += `<div class="notice">Em ${esc(f.low.label)} o saldo previsto fica em ${esc(fmt(f.low.end))}. Reveja gastos variáveis ou adie compras parceladas.</div>`;
    h += `<section class="card"><h2>Evolução prevista</h2>${lineChart([{ label: 'hoje', value: C.cashBalance(S, todayStr()) }, ...f.months.map((m) => ({ label: m.label, value: m.end }))])}</section>`;
    for (const m of f.months) {
      h += `<section class="card"><h2>${esc(m.label)} <small>${m.current ? 'resto do mês' : 'mês inteiro'}</small></h2><div class="list">
        <div class="item"><span class="main"><div class="t" style="font-weight:500">Entradas previstas</div></span><span class="amt num in">+${esc(fmt(m.ins))}</span></div>
        <div class="item"><span class="main"><div class="t" style="font-weight:500">Contas fixas e faturas</div></span><span class="amt num out">−${esc(fmt(m.fixed))}</span></div>
        ${m.debts ? `<div class="item"><span class="main"><div class="t" style="font-weight:500">Parcelas de dívidas</div></span><span class="amt num out">−${esc(fmt(m.debts))}</span></div>` : ''}
        <div class="item"><span class="main"><div class="t" style="font-weight:500">Dia a dia (média)</div></span><span class="amt num out">−${esc(fmt(m.variable))}</span></div>
        <div class="item"><span class="main"><div class="t">Saldo no fim do mês</div></span><span class="amt num ${m.end < 0 ? 'out' : ''}" style="font-weight:700">${esc(fmt(m.end))}</span></div></div></section>`;
    }
    h += `<div class="muted" style="font-size:13px;padding:0 4px 8px">Como calculo: saldo disponível de hoje + entradas recorrentes − contas recorrentes, faturas a vencer e parcelas de dívidas cadastradas − ${esc(fmt(f.varAvg))} por mês de gastos do dia a dia (média dos últimos 3 meses, sem contar recorrentes e parcelas). Aportes em metas não entram na conta.</div>`;
    return h;
  }
  function viewRelatorios() {
    if (ui.fin === 'orcamento') return viewOrcamento();
    if (ui.fin === 'metas') return viewMetas();
    if (ui.fin === 'dividas') return viewDividas();
    if (ui.fin === 'previsao') return viewPrevisao();
    const rr = repRange();
    const r = C.report(S, rr.from, rr.to, today());
    const unitL = { dia: 'Diário', semana: 'Semanal', mes: 'Mensal', ano: 'Anual' }[ui.rep.unit];
    let h = finHeader('Fechamento ' + unitL.toLowerCase());
    h += `<div class="seg noprint">${[['dia', 'Dia'], ['semana', 'Semana'], ['mes', 'Mês'], ['ano', 'Ano']].map(([k, l]) => `<button class="${ui.rep.unit === k ? 'on' : ''}" data-act="repUnit" data-k="${k}">${l}</button>`).join('')}</div>`;
    h += `<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px"><button class="iconbtn noprint" data-act="repNav" data-k="-1" aria-label="Anterior">${I.left}</button><b style="font-size:18px">${esc(rr.label)}</b><button class="iconbtn noprint" data-act="repNav" data-k="1" aria-label="Próximo" ${ui.rep.offset >= 0 ? 'disabled style="opacity:.3"' : ''}>${I.right}</button></div>`;
    h += `<div id="report">`;
    const pct = r.committed == null ? null : Math.min(100, r.committed);
    h += `<section class="card hero"><div class="lbl">Resultado ${ui.rep.unit === 'dia' ? 'do dia' : ui.rep.unit === 'semana' ? 'da semana' : ui.rep.unit === 'ano' ? 'do ano' : 'do mês'}</div>
      <div class="big num" style="font-size:clamp(30px,10vw,40px);margin:6px 0 14px">${esc(C.fmtSigned(r.net))}</div>
      <div class="trio"><div><div class="k">Recebido</div><div class="v" style="color:#4ade9a">${esc(fmt(r.in))}</div></div><div><div class="k">Gasto</div><div class="v" style="color:#ff8a80">${esc(fmt(r.out))}</div></div><div><div class="k">Renda gasta</div><div class="v">${pct == null ? '—' : String(r.committed).replace('.', ',') + '%'}</div></div></div>
      ${pct == null ? '' : `<div class="bar" role="img" aria-label="${String(r.committed).replace('.', ',')}% da renda gasta"><div style="width:${pct}%"></div></div>`}
      <div class="note" style="margin-top:12px">Antes: ${esc(C.fmtSigned(r.prev.net))} · saldo ao final ${esc(fmt(r.endBalance))} · ${r.count} lançamentos</div></section>`;

    if (!r.count) h += `<div class="empty">Nenhum lançamento neste período.</div>`;
    if (r.categories.length) {
      const top = r.categories[0].value;
      h += `<section class="card"><h2>Principais categorias de gasto</h2><div class="bars">${r.categories.slice(0, 8).map((c) => `<div class="row"><div class="l"><span>${esc(c.name)}</span><span class="num"><b>${esc(fmt(c.value))}</b> <span class="muted">${Math.round((c.value / r.out) * 100)}%</span></span></div><div class="track"><div class="fill" style="width:${((c.value / top) * 100).toFixed(1)}%;background:${esc(c.color)}"></div></div></div>`).join('')}</div></section>`;
    }
    if (r.biggest.length) h += `<section class="card"><h2>Maiores despesas</h2><div class="list">${r.biggest.map(txRow).join('')}</div></section>`;
    if (multi() && r.count) {
      const per = S.members.map((m) => ({ m, ...C.totals(r.txs.filter((x) => personKey(x) === m.uid)) }));
      h += `<section class="card"><h2>Por pessoa <small>quem lançou</small></h2><div class="list">${per.map((p) => `<div class="item"><span class="dot" style="background:var(--tr)">${esc(initials(p.m.name))}</span><span class="main"><div class="t">${esc(p.m.uid === meKey() ? p.m.name + ' (você)' : p.m.name)}</div><div class="s">recebeu ${esc(fmt(p.in))}</div></span><span class="amt num out">−${esc(fmt(p.out))}<small>${r.out ? Math.round((p.out / r.out) * 100) : 0}% dos gastos</small></span></div>`).join('')}</div></section>`;
    }
    if (r.incomeCats.length) {
      h += `<section class="card"><h2>Principais fontes de receita</h2><div class="list">${r.sources.slice(0, 6).map((s) => `<div class="item"><span class="main"><div class="t">${esc(s.name)}</div></span><span class="amt num in">${esc(fmt(s.value))}</span></div>`).join('')}</div>
        <div class="muted" style="font-size:13px;margin-top:8px">Por categoria: ${r.incomeCats.map((c) => `${esc(c.name)} ${esc(fmt(c.value))}`).join(' · ')}</div></section>`;
    }
    if (ui.rep.unit === 'mes' || ui.rep.unit === 'ano') {
      h += `<section class="card"><h2>Comparação com meses anteriores</h2>${barsChart(r.months.map((m) => ({ label: m.label, in: m.in, out: m.out })))}
        <div class="list" style="margin-top:8px">${r.months.slice().reverse().map((m) => `<div class="item"><span class="main"><div class="t">${esc(C.monthLabel(m.key))}</div><div class="s">+${esc(fmt(m.in))} · −${esc(fmt(m.out))}</div></span><span class="amt num ${m.net < 0 ? 'out' : ''}">${esc(C.fmtSigned(m.net))}</span></div>`).join('')}</div></section>`;
      h += `<section class="card"><h2>Evolução financeira <small>saldo no fim de cada mês</small></h2>${lineChart(r.months.map((m) => ({ label: m.label, value: m.balance })))}</section>`;
    } else if (r.count) {
      h += `<section class="card"><h2>Entradas e saídas</h2>${barsChart(buckets(rr.from, rr.to))}</section>`;
    }
    h += `</div><div class="btns noprint"><button class="btn" data-act="pdf">Exportar PDF</button><button class="btn" data-act="csvPeriod">Exportar planilha</button></div>`;
    return h;
  }

  /* =========================================================
   * Tela: Assistente
   * ======================================================= */
  const SUGGESTIONS = ['Quanto gastei com alimentação este mês?', 'Como está meu orçamento 50/30/20?', 'Quanto falta para quitar minhas dívidas?', 'Como estão minhas metas?', 'Qual a previsão para os próximos meses?', 'Quanto posso gastar até o final do mês?'];
  function msgHtml(m) {
    if (m.me) return `<div class="msg me">${esc(m.text)}</div>`;
    const rows = (m.rows || []).map((r) => r.ask ? `<div><button data-act="askq" data-q="${esc(r.label)}">${esc(r.label)}</button></div>` : `<div><span>${esc(r.label)}${r.note ? `<em>${esc(r.note)}</em>` : ''}</span><b>${esc(r.value)}</b></div>`).join('');
    if (m.ok) return `<div class="msg bot ok"><b class="okh">${I.check} ${esc(m.ok)}</b>${esc(m.text)}</div>`;
    return `<div class="msg bot">${esc(m.text)}${rows ? `<div class="rows">${rows}</div>` : ''}</div>`;
  }
  function viewAssistente() {
    let h = header('Assistente', 'Pergunte ou registre');
    h += '<div class="chat" id="chat">';
    if (!S.chat.length) {
      h += msgHtml({ text: 'Posso registrar lançamentos (“gastei 32 no almoço”) e responder perguntas usando só o que está registrado aqui. Alguns exemplos:', rows: SUGGESTIONS.map((q) => ({ label: q, ask: true })) });
    }
    h += S.chat.map(msgHtml).join('') + '</div>';
    h += `<div class="chatbar"><div class="composer"><button class="mic" data-act="chatVoice" aria-label="Falar">${I.mic}</button><textarea class="inp" id="chatIn" rows="1" placeholder="Pergunte ou registre…" enterkeyhint="send" aria-label="Mensagem"></textarea><button class="send" data-act="chatSend" aria-label="Enviar">${I.send}</button></div></div>`;
    return h;
  }
  const QUESTION_RE = /^(quanto|quantos|quantas|qual|quais|compar|onde|como|quando|o que|mostr|list|me diga|meu saldo|saldo|tenho|devo|posso|resumo)/;
  function looksLikeCommand(text) {
    const n = P.norm(text);
    if (text.trim().endsWith('?') || QUESTION_RE.test(n)) return false;
    const r = parseText(text);
    return r.amount != null && !r.issues.includes('tipo');
  }
  function pushChat(m) { S.chat.push(m); if (S.chat.length > 80) S.chat = S.chat.slice(-80); save(); }
  async function chatSend(text) {
    text = (text || '').trim();
    if (!text) return;
    pushChat({ me: true, text });
    if (looksLikeCommand(text)) {
      const res = await submitPhrase(text, { fromChat: true });
      const saved = /registrada/.test(res);
      pushChat(saved ? { ok: res.split(':')[0], text: res.slice(res.indexOf(':') + 1).trim() + ' Toque no lançamento no Extrato para corrigir.' } : { text: res });
    } else {
      const a = L.answer(text, S, today()) || C.answer(text, S, today());
      pushChat({ text: a.text, rows: a.rows });
    }
    if (ui.view === 'assistente') { render(); scrollChat(); }
  }
  const scrollChat = () => requestAnimationFrame(() => window.scrollTo({ top: document.body.scrollHeight }));

  /* =========================================================
   * Tela: Ajustes (contas, categorias, recorrentes, dados, segurança)
   * ======================================================= */
  function viewMais() {
    const t = today();
    let h = `<header class="top"><div><div class="sub">Fluxo ${VERSION}</div><h1>Ajustes</h1></div><button class="iconbtn" data-go="inicio" aria-label="Voltar">${I.x}</button></header>`;
    h += cloudSection();
    // contas
    h += `<section class="card"><h2>Contas e cartões <small><button class="mini" data-act="accNew">Adicionar</button></small></h2><div class="list">`;
    for (const a of S.accounts) {
      const isCard = a.type === 'credito';
      const val = isCard ? C.cardFaturas(S, a, t).debt : C.accountBalance(S, a, todayStr());
      h += `<button class="item" data-act="accEdit" data-id="${esc(a.id)}"><span class="dot" style="background:${isCard ? 'var(--tr)' : '#495057'}">${esc(initials(a.name))}</span><span class="main"><div class="t">${esc(a.name)}${a.archived ? ' <span class="tag">arquivada</span>' : ''}${multi() || a.owner === 'casa' ? ` <span class="tag ${a.owner === 'casa' ? 'brand' : ''}">${esc(ownerLabel(a.owner))}</span>` : ''}${a.id === S.settings.defaultAccountId ? ' <span class="tag">padrão</span>' : ''}</div><div class="s">${esc(TYPE_LABEL[a.type] || a.type)}${a.institution ? ' · ' + esc(a.institution) : ''}${isCard ? ` · fecha dia ${a.closingDay} · vence dia ${a.dueDay}` : ''}</div></span><span class="amt num ${isCard && val ? 'out' : val < 0 ? 'out' : ''}">${isCard ? (val ? '−' + esc(fmt(val)) : esc(fmt(0))) + '<small>a pagar</small>' : esc(fmt(val))}</span></button>`;
    }
    h += `</div></section>`;
    // recorrentes
    h += `<section class="card"><h2>Recorrentes <small><button class="mini" data-act="recNew">Adicionar</button></small></h2>`;
    if (!S.recurring.length) h += '<div class="muted" style="font-size:14px">Aluguel, internet, salário, assinaturas… Cadastre para ver a previsão e os vencimentos.</div>';
    else h += '<div class="list">' + S.recurring.map((r) => `<button class="item" data-act="recEdit" data-id="${esc(r.id)}"><span class="dot" style="background:${esc((catOf(r.categoryId) || {}).color || '#868e96')}">${esc(initials(r.desc))}</span><span class="main"><div class="t">${esc(r.desc)}${r.active === false ? ' <span class="tag">pausado</span>' : ''}</div><div class="s">Todo dia ${r.day} · ${esc(accName(r.accountId))}${r.end ? ' · até ' + esc(r.end.split('-').reverse().join('/')) : ''}</div></span><span class="amt num ${r.kind === 'in' ? 'in' : 'out'}">${r.kind === 'in' ? '+' : '−'}${esc(fmt(r.amount))}</span></button>`).join('') + '</div>';
    if (S.recurring.length) h += `<button class="btn block" style="margin-top:10px" data-act="ics">Adicionar lembretes ao Calendário</button>`;
    h += `</section>`;
    // categorias
    h += `<section class="card"><h2>Categorias <small><button class="mini" data-act="catNew">Adicionar</button></small></h2>`;
    for (const kind of ['out', 'in']) {
      h += `<div class="muted" style="font-size:13px;margin:6px 0">${kind === 'out' ? 'Despesas' : 'Receitas'}</div><div class="examples" style="margin:0 0 8px">${S.categories.filter((c) => c.kind === kind).map((c) => `<button data-act="catEdit" data-id="${esc(c.id)}"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${esc(c.color)};margin-right:6px"></span>${esc(c.name)}</button>`).join('')}</div>`;
    }
    const learned = Object.keys((S.learn && S.learn.words) || {}).length;
    h += `<div class="muted" style="font-size:13px">O Fluxo aprendeu ${learned} palavra${learned === 1 ? '' : 's'} com suas correções. Isso fica só no aparelho.${learned ? ' <button class="mini" data-act="forget">Esquecer</button>' : ''}</div></section>`;
    // preferências
    const tog = (k, label, sub) => `<div class="switch"><div>${label}<small>${sub}</small></div><button class="tog ${S.settings[k] ? 'on' : ''}" role="switch" aria-checked="${!!S.settings[k]}" data-act="toggle" data-k="${k}" aria-label="${esc(label)}"></button></div>`;
    h += `<section class="card"><h2>Preferências</h2>
      <label class="f"><span>Seu nome</span><input class="inp" data-set="name" value="${esc(S.settings.name)}" placeholder="Como quer ser chamado" autocomplete="given-name"></label>
      <label class="f"><span>Conta padrão para lançamentos</span><select class="inp" data-set="defaultAccountId">${activeAccounts().filter((a) => a.type !== 'credito').map((a) => `<option value="${esc(a.id)}" ${a.id === S.settings.defaultAccountId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
      ${tog('autoSave', 'Lançamento automático', 'Salva direto quando a frase é clara; pede confirmação quando há dúvida')}
      ${tog('quickStart', 'Abrir já no lançamento', 'Ao tocar no ícone, o app abre pronto para escrever ou falar')}
      ${tog('autoSendDictation', 'Enviar sozinho depois de ditar', 'Quando você para de falar no ditado do teclado, a frase é interpretada sem tocar em ➜')}
    </section>`;
    // segurança
    h += `<section class="card"><h2>Segurança</h2>${tog('lock', 'Bloquear com Face ID', 'Pede Face ID (ou código) ao abrir e ao voltar ao app')}
      <div class="muted" style="font-size:13px;margin-top:8px">O bloqueio impede que alguém com seu iPhone desbloqueado veja os valores. Os dados ficam no armazenamento do app, protegidos pela criptografia do próprio iPhone.</div></section>`;
    // dados
    h += `<section class="card"><h2>Seus dados</h2>
      <div class="muted" style="font-size:14px;margin-bottom:10px">${S.txs.length} lançamentos guardados neste iPhone. ${S.settings.lastBackup ? 'Último backup: ' + esc(fmtDate(S.settings.lastBackup)) + '.' : 'Nenhum backup ainda.'}</div>
      <div class="btns"><button class="btn" data-act="backup">Fazer backup</button><button class="btn" data-act="restore">Restaurar</button></div>
      <div class="btns"><button class="btn" data-act="csvAll">Exportar planilha</button><button class="btn danger" data-act="wipe">Apagar tudo</button></div>
      <input type="file" id="restoreFile" accept=".json,application/json" hidden>
    </section>`;
    h += `<section class="card"><h2>Sobre o Fluxo</h2><div class="muted" style="font-size:14px">
      Funciona sem internet e sem servidores: o interpretador de frases, os cálculos e o assistente rodam no próprio iPhone. Nada é enviado para fora.<br><br>
      Limites de um app web no iPhone: não existe widget na tela de início, a Siri não abre o app com uma frase e lembretes de vencimento vão para o app Calendário (botão em Recorrentes).
    </div></section>`;
    return h;
  }

  /* =========================================================
   * Renderização e navegação
   * ======================================================= */
  const VIEWS = { inicio: viewInicio, extrato: viewExtrato, relatorios: viewRelatorios, assistente: viewAssistente, mais: viewMais };
  function render() {
    if (!S) return;
    const y = window.scrollY;
    app.innerHTML = VIEWS[ui.view]();
    document.querySelectorAll('nav.tabs [data-go]').forEach((b) => b.classList.toggle('on', b.dataset.go === ui.view));
    const ci = document.getElementById('chatIn');
    if (ci) armDictation(ci, (v) => { ci.value = ''; chatSend(v); }, (m) => toast(m));
    return y;
  }
  function go(v, keepScroll) {
    if (!VIEWS_OK.includes(v)) v = 'inicio';
    ui.view = v;
    if (location.hash !== '#' + v) history.replaceState(null, '', '#' + v);
    render();
    if (!keepScroll) window.scrollTo(0, 0);
    if (v === 'assistente') scrollChat();
  }
  const rerender = () => { const y = window.scrollY; render(); window.scrollTo(0, y); };

  /* =========================================================
   * Lançamento rápido: texto e voz
   * ======================================================= */
  const parseText = (text) => L.applyPlans(P.parse(text, { today: today(), accounts: activeAccounts(), categories: S.categories, learn: S.learn, defaultAccountId: S.settings.defaultAccountId }), text, S);

  function openQuick(prefill = '', autoVoice = false) {
    const ex = ['gastei 45 na padaria', 'recebi 500 do cliente João', 'paguei 120 de combustível no débito', 'jantar 80 ontem no cartão', 'comprei tênis 600 em 3x', 'transferi 300 para a poupança'];
    openSheet(`<h3>Novo lançamento <button class="iconbtn" data-act="close" aria-label="Fechar">${I.x}</button></h3>
      <div class="composer"><textarea class="inp" id="qIn" rows="2" placeholder="Ex.: gastei 45 na padaria" enterkeyhint="done" aria-label="Frase do lançamento">${esc(prefill)}</textarea><button class="send" data-act="qSend" aria-label="Interpretar">${I.send}</button></div>
      <button class="mic big" data-act="qVoice" aria-label="Falar">${I.mic}</button>
      <div class="hint" id="qHint">Toque no microfone e fale, ou escreva como numa conversa.</div>
      <div class="examples">${ex.map((e) => `<button data-act="qEx" data-v="${esc(e)}">${esc(e)}</button>`).join('')}</div>
      <div class="btns" style="margin-top:16px"><button class="btn" data-act="new" data-k="in"><span class="in">${I.plus}</span>Entrada</button><button class="btn" data-act="new" data-k="out"><span class="out">${I.minus}</span>Saída</button><button class="btn" data-act="new" data-k="transfer"><span class="tr">${I.swap}</span>Transf.</button></div>`);
    const ta = sheetEl.querySelector('#qIn');
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submitPhrase(ta.value); } });
    armDictation(ta, (v) => submitPhrase(v), (m) => setQuickHint(m));
    if (autoVoice) startQuickVoice();
    else if (IOS_APP) setQuickHint('Toque no microfone laranja para ditar, ou escreva a frase.');
    else setTimeout(() => ta.focus(), 260);
  }

  let stopVoice = null;
  function listen(btn, onText, onDone) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    // No iPhone, com o app aberto pela Tela de Início, o reconhecimento de fala do navegador
    // grava mas não devolve o texto. Nesse caso usamos o ditado do teclado, que funciona sempre.
    if (!SR || IOS_APP) return false;
    if (stopVoice) { stopVoice(); return true; }
    let rec;
    try { rec = new SR(); } catch (e) { return false; }
    rec.lang = 'pt-BR'; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
    let finalText = '', ended = false, heard = false;
    rec.onresult = (e) => { heard = true; let txt = ''; for (const r of e.results) txt += r[0].transcript; finalText = txt; onText(txt); };
    // se em 7 segundos nada for transcrito, desiste e orienta o ditado do teclado
    setTimeout(() => { if (!heard && !ended) { try { rec.abort(); } catch (e) { /* já parou */ } toast('Não recebi o texto da fala. Toque na caixa e use o microfone do teclado.'); } }, 7000);
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toast('Permita Microfone e Reconhecimento de Fala para o Safari em Ajustes. Enquanto isso, use o microfone do teclado.');
      else if (e.error !== 'aborted' && e.error !== 'no-speech') toast('Não consegui ouvir agora. Use o microfone do teclado.');
    };
    rec.onend = () => { if (ended) return; ended = true; btn && btn.classList.remove('live'); stopVoice = null; if (finalText.trim()) onDone(finalText.trim()); };
    stopVoice = () => { try { rec.stop(); } catch (e) { /* já parou */ } };
    try { rec.start(); } catch (e) { stopVoice = null; return false; }
    btn && btn.classList.add('live');
    return true;
  }
  function setQuickHint(msg) {
    const hint = sheetEl && sheetEl.querySelector('#qHint');
    if (hint) { hint.textContent = msg; hint.style.color = 'var(--ink)'; hint.style.fontWeight = '600'; }
  }
  // Abre o teclado (precisa ser no toque) e orienta o ditado
  function keyboardDictationHint(input) {
    input.dataset.listen = '1';
    input.focus();
    const msg = S.settings.autoSendDictation
      ? 'Toque no microfone do teclado (canto inferior direito) e fale. Quando você parar, eu interpreto sozinho.'
      : 'Toque no microfone do teclado (canto inferior direito), fale e depois toque em ➜.';
    if (sheetEl && sheetEl.contains(input)) setQuickHint(msg); else toast(msg);
  }
  // Percebe texto vindo do ditado (palavras inteiras de uma vez) e envia após uma pausa
  function armDictation(ta, send, hint) {
    if (ta.dataset.armed) return;
    ta.dataset.armed = '1';
    let dictated = false, timer = null, lastLen = ta.value.length;
    const cancel = (msg) => { if (timer) { clearTimeout(timer); timer = null; if (msg) hint(msg); } };
    ta.addEventListener('input', (e) => {
      const it = e.inputType || '', delta = ta.value.length - lastLen;
      lastLen = ta.value.length;
      cancel();
      if (it === 'insertFromPaste' || it.startsWith('delete')) { dictated = false; return; }
      if (it === 'insertFromDictation' || it === 'insertReplacementText' || delta >= 2) dictated = true;
      else if (it === 'insertText' && delta === 1) dictated = false; // digitando letra por letra
      // só envia sozinho se a pessoa tocou no microfone do app (evita enviar ao usar sugestões do teclado)
      if (dictated && ta.dataset.listen === '1' && S.settings.autoSendDictation && ta.value.trim()) {
        hint('Entendendo… (toque no texto para corrigir antes)');
        timer = setTimeout(() => { timer = null; if (!document.body.contains(ta) || !ta.value.trim()) return; dictated = false; ta.dataset.listen = ''; const v = ta.value; ta.blur(); lastLen = 0; send(v); }, 2200);
      }
    });
    ta.addEventListener('pointerdown', () => { if (timer) { dictated = false; cancel('Envio automático cancelado. Toque em ➜ quando terminar.'); } });
  }
  function startQuickVoice() {
    const ta = sheetEl && sheetEl.querySelector('#qIn');
    const btn = sheetEl && sheetEl.querySelector('[data-act="qVoice"]');
    if (!ta) return;
    const hint = sheetEl.querySelector('#qHint');
    const ok = listen(btn, (t) => { ta.value = t; if (hint) hint.textContent = 'Ouvindo… toque de novo para parar.'; }, (t) => submitPhrase(t));
    if (ok && hint) hint.textContent = 'Ouvindo… fale a frase.';
    if (!ok) keyboardDictationHint(ta);
  }

  // Interpreta a frase e salva direto ou abre a confirmação
  async function submitPhrase(text, { fromChat = false } = {}) {
    text = (text || '').trim();
    if (!text) { toast('Escreva ou fale uma frase.'); return ''; }
    const r = parseText(text);
    const d = draftFromParse(r);
    const clear = S.settings.autoSave && !r.needsReview && !r.issues.includes('categoria') && r.amount;
    if (clear && !findDuplicate(d)) {
      const ids = commit(d);
      closeSheet();
      const msg = `${d.kind === 'in' ? 'Entrada' : d.kind === 'out' ? 'Saída' : 'Transferência'} registrada: ${d.desc} ${fmt(d.amount)}`;
      toast(msg, { label: 'Desfazer', fn: () => undo(ids) });
      rerender();
      return msg + ` (${C.catName(S, d.categoryId)}, ${fmtDate(d.date)}).`;
    }
    openForm(d, { mode: 'new', issues: r.issues });
    return fromChat ? 'Abri o lançamento para você conferir e salvar.' : '';
  }
  function draftFromParse(r) {
    return {
      kind: r.kind, amount: r.amount, date: r.date, desc: r.desc, party: r.party, categoryId: r.categoryId, method: r.method || '',
      accountId: r.accountId || S.settings.defaultAccountId, toAccountId: r.toAccountId || '', installments: r.installments || 1,
      text: r.text, _suggested: r.categoryId, repeat: false, debtId: r.debtId || null, debtOp: r.debtOp || null, goalId: r.goalId || null, goalOp: r.goalOp || null,
    };
  }
  function blankDraft(kind) {
    const def = activeAccounts().find((a) => a.id === S.settings.defaultAccountId) || activeAccounts()[0];
    const cat = S.categories.find((c) => c.kind === (kind === 'in' ? 'in' : 'out'));
    const other = activeAccounts().find((a) => a.id !== (def && def.id));
    return { kind, amount: null, date: todayStr(), desc: '', party: '', categoryId: kind === 'transfer' ? null : cat && cat.id, method: kind === 'in' ? 'pix' : '', accountId: def && def.id, toAccountId: kind === 'transfer' && other ? other.id : '', installments: 1, text: '', _suggested: null, repeat: false };
  }

  /* =========================================================
   * Formulário de confirmação / edição
   * ======================================================= */
  const ISSUE_MSG = { divida: 'Mais de uma dívida combina com a frase: confira qual é.', meta: 'Mais de uma meta combina com a frase: confira qual é.', valor: 'Não identifiquei o valor.', tipo: 'Não sei se é entrada ou saída — confira o tipo.', data: 'Confira a data: presumi a mais provável.', categoria: 'Não reconheci a categoria — escolha uma e eu aprendo.', cartao: 'Cadastre um cartão de crédito em Ajustes para separar a fatura.' };
  let formCtx = null;
  function openForm(draft, ctx = {}) {
    ui.draft = { ...draft };
    formCtx = { mode: ctx.mode || 'new', id: ctx.id || null, issues: ctx.issues || [] };
    const html = formHtml();
    if (sheetEl) setSheet(html); else openSheet(html);
  }
  function formHtml() {
    const d = ui.draft, issues = formCtx.issues;
    const isT = d.kind === 'transfer';
    const accs = activeAccounts();
    const acc = C.accById(S, d.accountId);
    const flag = (k) => (issues.includes(k) ? ' flag' : '');
    const cats = S.categories.filter((c) => c.kind === d.kind);
    const editing = formCtx.mode === 'edit';
    const tx = editing ? S.txs.find((x) => x.id === formCtx.id) : null;
    if (d.debtId || d.goalId) return planFormHtml(editing, tx);
    let h = `<h3>${editing ? 'Editar lançamento' : 'Confirmar lançamento'} <button class="iconbtn" data-act="close" aria-label="Fechar">${I.x}</button></h3>`;
    if (d.text) h += `<div class="muted" style="font-size:14px;margin:-6px 0 12px">“${esc(d.text)}”</div>`;
    const msgs = issues.filter((i) => i === 'tipo' || i === 'cartao').map((i) => ISSUE_MSG[i]);
    if (msgs.length) h += `<div class="notice">${msgs.map(esc).join('<br>')}</div>`;
    const fmsg = (k) => (issues.includes(k) ? `<small class="fmsg">${esc(ISSUE_MSG[k])}</small>` : '');
    h += `<div class="seg">${[['out', 'Saída'], ['in', 'Entrada'], ['transfer', 'Transferência']].map(([k, l]) => `<button class="${d.kind === k ? 'on' : ''}" data-act="fKind" data-k="${k}">${l}</button>`).join('')}</div>`;
    h += `<label class="f"><span>${d.installments > 1 ? 'Valor total da compra' : 'Valor'}</span><input class="inp money num${flag('valor')}" data-k="amount" inputmode="decimal" placeholder="0,00" value="${esc(moneyInput(d.amount))}" autocomplete="off">${fmsg('valor')}</label>`;
    if (isT) {
      h += `<div class="grid2"><label class="f"><span>De</span><select class="inp" data-k="accountId">${accs.map((a) => `<option value="${esc(a.id)}" ${a.id === d.accountId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
        <label class="f"><span>Para</span><select class="inp${flag('cartao')}" data-k="toAccountId">${accs.map((a) => `<option value="${esc(a.id)}" ${a.id === d.toAccountId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label></div>`;
      h += `<div class="muted" style="font-size:13px;margin:-4px 0 12px">Transferências entre suas contas (e pagamento de fatura) não contam como receita nem despesa.</div>`;
      h += `<label class="f"><span>Descrição</span><input class="inp" data-k="desc" value="${esc(d.desc)}" placeholder="Ex.: Reserva de emergência"></label>`;
    } else {
      h += `<label class="f"><span>Descrição</span><input class="inp" data-k="desc" value="${esc(d.desc)}" placeholder="${d.kind === 'in' ? 'Ex.: Serviço de instalação' : 'Ex.: Padaria'}"></label>`;
      h += `<label class="f"><span>${d.kind === 'in' ? 'Cliente ou pagador' : 'Estabelecimento ou destinatário'}</span><input class="inp" data-k="party" value="${esc(d.party)}" placeholder="Opcional"></label>`;
      h += `<label class="f"><span>Categoria</span><select class="inp${flag('categoria')}" data-k="categoryId">${cats.map((c) => `<option value="${esc(c.id)}" ${c.id === d.categoryId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>${fmsg('categoria')}</label>`;
    }
    h += `<div class="grid2"><label class="f"><span>Data</span><input class="inp${flag('data')}" type="date" data-k="date" value="${esc(d.date)}">${fmsg('data')}</label>`;
    if (!isT) h += `<label class="f"><span>Conta</span><select class="inp" data-k="accountId">${accs.map((a) => `<option value="${esc(a.id)}" ${a.id === d.accountId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label></div>`;
    else h += `<label class="f"><span>Forma</span><select class="inp" data-k="method">${['transferencia', 'pix', 'dinheiro', 'boleto'].map((m) => `<option value="${m}" ${m === d.method ? 'selected' : ''}>${C.METHOD_LABEL[m]}</option>`).join('')}</select></label></div>`;
    if (!isT) {
      const methods = d.kind === 'in' ? ['pix', 'transferencia', 'dinheiro', 'boleto'] : ['pix', 'credito', 'debito', 'dinheiro', 'transferencia', 'boleto'];
      h += `<div class="grid2"><label class="f"><span>${d.kind === 'in' ? 'Recebido via' : 'Pago com'}</span><select class="inp" data-k="method"><option value="">—</option>${methods.map((m) => `<option value="${m}" ${m === d.method ? 'selected' : ''}>${C.METHOD_LABEL[m]}</option>`).join('')}</select></label>`;
      if (d.kind === 'out' && acc && acc.type === 'credito' && !editing) h += `<label class="f"><span>Parcelas</span><input class="inp" type="number" min="1" max="48" inputmode="numeric" data-k="installments" value="${d.installments || 1}"></label></div>`;
      else h += '<div></div></div>';
      if (d.kind === 'out' && d.method === 'credito' && acc && acc.type !== 'credito') h += `<div class="notice">Escolha a conta do cartão de crédito para a compra entrar na fatura (e não descontar do saldo agora).${S.accounts.some((a) => a.type === 'credito') ? '' : ' Cadastre o cartão em Ajustes › Contas.'}</div>`;
      if (acc && acc.type === 'credito' && d.date && d.kind === 'out') {
        const f = C.faturaOf(acc, d.date);
        h += `<div class="muted" style="font-size:13px;margin:-4px 0 12px">Entra na fatura que vence em ${esc(fmtDate(f.due))}${d.installments > 1 ? `; ${d.installments} parcelas de ${esc(fmt(Math.floor((d.amount || 0) / d.installments)))}` : ''}. O pagamento da fatura depois é uma transferência, não outra despesa.</div>`;
      }
      if (!editing && !(tx && tx.recurringId) && !d.recurringId) h += `<div class="switch" style="border:0;padding-top:0"><div>Repetir todo mês<small>Cria uma recorrência com lembrete e previsão</small></div><button class="tog ${d.repeat ? 'on' : ''}" role="switch" aria-checked="${!!d.repeat}" data-act="fRepeat" aria-label="Repetir todo mês"></button></div>`;
    }
    if (d.date > todayStr()) h += `<div class="muted" style="font-size:13px;margin-bottom:10px">Data futura: fica como previsto e só entra no saldo nesse dia.</div>`;
    if (tx && tx.installment) h += `<div class="muted" style="font-size:13px;margin-bottom:10px">Parcela ${tx.installment.n} de ${tx.installment.total}. Alterações valem só para esta parcela.</div>`;
    h += `<div class="btns">${editing ? `<button class="btn danger" data-act="fDelete">Excluir</button>` : '<button class="btn" data-act="close">Cancelar</button>'}<button class="btn primary" data-act="fSave" style="flex:2">Salvar ${d.kind === 'in' ? 'entrada' : d.kind === 'out' ? 'saída' : 'transferência'}</button></div>`;
    return h;
  }
  const cashAccounts = () => activeAccounts().filter((x) => x.type !== 'credito');
  function planFormHtml(editing, tx) {
    const d = ui.draft, issues = formCtx.issues;
    const fmsg = (k) => (issues.includes(k) ? `<small class="fmsg">${esc(ISSUE_MSG[k] || '')}</small>` : '');
    const isDebt = !!d.debtId;
    const debt = isDebt ? (S.debts || []).find((x) => x.id === d.debtId) : null;
    const goal = !isDebt ? (S.goals || []).find((x) => x.id === d.goalId) : null;
    const incoming = isDebt ? debt && debt.direction === 'me_devem' : d.goalOp === 'resgate';
    const what = isDebt ? (incoming ? 'recebimento de dívida' : 'pagamento de dívida') : (incoming ? 'resgate da meta' : 'aporte na meta');
    let h = `<h3>${editing ? 'Editar' : 'Confirmar'} ${what} <button class="iconbtn" data-act="close" aria-label="Fechar">${I.x}</button></h3>`;
    if (d.text) h += `<div class="muted" style="font-size:14px;margin:-6px 0 12px">“${esc(d.text)}”</div>`;
    const opts = isDebt
      ? (S.debts || []).filter((x) => x.id === d.debtId || !L.debtStatus(S, x).done).map((x) => `<option value="${esc(x.id)}" ${x.id === d.debtId ? 'selected' : ''}>${esc(x.name)}${x.person ? ' · ' + esc(x.person) : ''}</option>`).join('')
      : (S.goals || []).map((x) => `<option value="${esc(x.id)}" ${x.id === d.goalId ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
    h += `<label class="f"><span>${isDebt ? 'Dívida' : 'Meta'}</span><select class="inp${issues.includes(isDebt ? 'divida' : 'meta') ? ' flag' : ''}" data-k="${isDebt ? 'debtId' : 'goalId'}">${opts}</select>${issues.includes(isDebt ? 'divida' : 'meta') ? `<small class="fmsg">Mais de uma ${isDebt ? 'dívida' : 'meta'} combina com a frase: confira qual é.</small>` : ''}</label>`;
    if (!isDebt) h += `<div class="seg">${[['aporte', 'Guardar'], ['resgate', 'Resgatar']].map(([k, l]) => `<button class="${(d.goalOp || 'aporte') === k ? 'on' : ''}" data-act="fGoalOp" data-k="${k}">${l}</button>`).join('')}</div>`;
    h += `<label class="f"><span>Valor</span><input class="inp money num${issues.includes('valor') ? ' flag' : ''}" data-k="amount" inputmode="decimal" placeholder="0,00" value="${esc(moneyInput(d.amount))}" autocomplete="off">${fmsg('valor')}</label>`;
    const accKey = incoming ? 'toAccountId' : 'accountId';
    h += `<div class="grid2"><label class="f"><span>${incoming ? 'Entra na conta' : 'Sai da conta'}</span><select class="inp" data-k="${accKey}">${cashAccounts().filter((x) => !goal || x.id !== goal.accountId).map((x) => `<option value="${esc(x.id)}" ${x.id === d[accKey] ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>`;
    h += `<label class="f"><span>Data</span><input class="inp${issues.includes('data') ? ' flag' : ''}" type="date" data-k="date" value="${esc(d.date)}">${fmsg('data')}</label></div>`;
    const amt = d.amount || 0;
    if (debt) {
      const s = L.debtStatus(S, debt);
      const rem = s.remaining + (editing && tx && tx.debtId === debt.id ? tx.amount : 0);
      const after = rem - amt;
      h += `<div class="card" style="margin:0 0 12px;background:var(--card2);box-shadow:none"><div style="display:flex;justify-content:space-between;font-size:14px"><span>${incoming ? 'Falta receber' : 'Saldo devedor'}</span><b class="num">${esc(fmt(rem))}</b></div>
        <div class="bars"><div class="row" style="margin:8px 0 6px"><div class="track"><div class="fill" style="width:${debt.total ? Math.min(100, ((debt.total - Math.max(0, after)) / debt.total) * 100).toFixed(1) : 0}%;background:var(--in)"></div></div></div></div>
        <div style="font-size:14px;font-weight:600">${after > 0 ? `Depois ${incoming ? 'deste recebimento' : 'deste pagamento'}: restam ${esc(fmt(after))}` : after === 0 ? 'Este valor quita a dívida.' : `Passa ${esc(fmt(-after))} do saldo da dívida.`}</div></div>`;
    }
    if (goal) {
      const s = L.goalStatus(S, goal, today());
      const base = s.saved - (editing && tx && tx.goalId === goal.id ? (tx.goalOp === 'resgate' ? -tx.amount : tx.amount) : 0);
      const after = base + (incoming ? -amt : amt);
      h += `<div class="card" style="margin:0 0 12px;background:var(--card2);box-shadow:none"><div style="display:flex;justify-content:space-between;font-size:14px"><span>${esc(goal.name)}</span><b class="num">${esc(fmt(after))} de ${esc(fmt(goal.target))}</b></div>
        <div class="bars"><div class="row" style="margin:8px 0 0"><div class="track"><div class="fill" style="width:${goal.target ? Math.max(0, Math.min(100, (after / goal.target) * 100)).toFixed(1) : 0}%;background:var(--accent)"></div></div></div></div></div>`;
    }
    h += `<div class="muted" style="font-size:13px;margin:-2px 0 12px">Não conta como despesa nem receita, como o pagamento de uma fatura. No orçamento 50/30/20, entra em investimentos e dívidas.</div>`;
    if (!editing) h += `<button class="mini" data-act="fUnlink" style="margin-bottom:12px">Não é ${isDebt ? 'uma dívida' : 'uma meta'}: lançar normal</button>`;
    h += `<div class="btns">${editing ? `<button class="btn danger" data-act="fDelete">Excluir</button>` : '<button class="btn" data-act="close">Cancelar</button>'}<button class="btn primary" data-act="fSave" style="flex:2">Salvar ${isDebt ? (incoming ? 'recebimento' : 'pagamento') : incoming ? 'resgate' : 'aporte'}</button></div>`;
    return h;
  }
  // Ajusta as contas de um lançamento de dívida ou meta antes de salvar
  function normalizePlan(d) {
    const def = (cashAccounts().find((x) => x.id === S.settings.defaultAccountId) || cashAccounts()[0] || {}).id;
    d.kind = 'transfer'; d.categoryId = null; d.installments = 1; d.repeat = false;
    if (d.debtId) {
      const debt = (S.debts || []).find((x) => x.id === d.debtId);
      d.debtOp = 'pagamento'; d.goalId = null; d.goalOp = null;
      if (debt && debt.direction === 'me_devem') { d.toAccountId = d.toAccountId || d.accountId || def; d.accountId = null; }
      else { d.accountId = d.accountId || def; d.toAccountId = null; }
      if (debt) { d.desc = d.desc && !d.text ? d.desc : debt.name; d.party = debt.person || ''; }
    } else if (d.goalId) {
      const goal = (S.goals || []).find((x) => x.id === d.goalId);
      d.debtId = null; d.debtOp = null; d.goalOp = d.goalOp || 'aporte';
      if (d.goalOp === 'resgate') { d.toAccountId = d.toAccountId || d.accountId || def; d.accountId = (goal && goal.accountId) || null; }
      else { d.accountId = d.accountId || def; d.toAccountId = (goal && goal.accountId) || null; }
      if (goal) d.desc = (d.goalOp === 'resgate' ? 'Resgate · ' : '') + goal.name;
    }
    return d;
  }
  function readForm() {
    if (!sheetEl) return;
    sheetEl.querySelectorAll('[data-k]').forEach((el) => {
      const k = el.dataset.k;
      if (k === 'amount') ui.draft.amount = parseMoney(el.value);
      else if (k === 'installments') ui.draft.installments = Math.max(1, Math.min(48, parseInt(el.value, 10) || 1));
      else ui.draft[k] = el.value;
    });
  }
  function refreshForm() { readForm(); const y = sheetEl.scrollTop; setSheet(formHtml()); sheetEl.scrollTop = y; }

  function findDuplicate(d, ignoreId) {
    return S.txs.find((t) => t.id !== ignoreId && t.kind === d.kind && t.amount === d.amount && t.date === d.date &&
      (t.categoryId === d.categoryId || P.norm(t.desc) === P.norm(d.desc)));
  }
  // Grava o rascunho; retorna os ids criados (para desfazer)
  function commit(d) {
    const now = Date.now();
    const base = { kind: d.kind, desc: (d.desc || '').trim(), party: (d.party || '').trim(), categoryId: d.kind === 'transfer' ? null : d.categoryId, method: d.method || null, accountId: d.accountId, toAccountId: d.kind === 'transfer' ? d.toAccountId : null, text: d.text || '', createdAt: now, updatedAt: now, by: meKey(), byName: myName(), debtId: d.debtId || null, debtOp: d.debtOp || null, goalId: d.goalId || null, goalOp: d.goalOp || null };
    if (!base.desc) base.desc = d.kind === 'transfer' ? `${accName(d.accountId)} → ${accName(d.toAccountId)}` : C.catName(S, d.categoryId);
    const ids = [];
    // aprendizado: só quando você corrige a sugestão
    if (d.kind !== 'transfer' && d.categoryId && d.categoryId !== d._suggested) P.learnFrom(S.learn, [base.desc, base.party].join(' ').trim(), d.kind, d.categoryId);
    let recurringId = d.recurringId || null, refMonth = d.refMonth || null;
    if (d.repeat && d.kind !== 'transfer') {
      recurringId = uid(); refMonth = d.date.slice(0, 7);
      S.recurring.push({ id: recurringId, kind: d.kind, amount: d.amount, desc: base.desc, party: base.party, categoryId: d.categoryId, accountId: d.accountId, method: d.method, day: P.parseYmd(d.date).getDate(), start: refMonth, end: null, active: true });
    }
    const n = d.kind === 'out' && (C.accById(S, d.accountId) || {}).type === 'credito' ? (d.installments || 1) : 1;
    if (n > 1) {
      const group = uid(), per = Math.floor(d.amount / n), rest = d.amount - per * n;
      for (let i = 0; i < n; i++) {
        const id = uid();
        S.txs.push({ ...base, id, amount: per + (i === 0 ? rest : 0), date: addMonths(d.date, i), installment: { n: i + 1, total: n, group, totalAmount: d.amount } });
        ids.push(id);
      }
    } else {
      const id = uid();
      S.txs.push({ ...base, id, amount: d.amount, date: d.date, recurringId, refMonth });
      ids.push(id);
    }
    save();
    return { ids, recurringId: d.repeat ? recurringId : null };
  }
  function undo(res) {
    S.txs = S.txs.filter((t) => !res.ids.includes(t.id));
    if (res.recurringId) S.recurring = S.recurring.filter((r) => r.id !== res.recurringId);
    save(); rerender(); toast('Lançamento desfeito.');
  }
  async function saveForm() {
    readForm();
    const d = ui.draft;
    if (!d.amount || d.amount <= 0) { formCtx.issues = [...new Set([...formCtx.issues, 'valor'])]; refreshForm(); toast('Informe o valor.'); return; }
    if (!d.date) { toast('Informe a data.'); return; }
    if (d.debtId || d.goalId) {
      normalizePlan(d);
      if (d.debtId) {
        const debt = S.debts.find((x) => x.id === d.debtId), s = L.debtStatus(S, debt);
        const t0 = formCtx.mode === 'edit' ? S.txs.find((x) => x.id === formCtx.id) : null;
        const rem = s.remaining + (t0 && t0.debtId === debt.id ? t0.amount : 0);
        if (d.amount > rem && !(await ask(`O valor passa ${fmt(d.amount - rem)} do saldo de ${debt.name}. Salvar mesmo assim?`, { ok: 'Salvar' }))) return;
      }
    } else if (d.kind === 'transfer' && (!d.toAccountId || d.toAccountId === d.accountId)) { toast('Escolha contas diferentes de origem e destino.'); return; }
    if (d.kind !== 'transfer' && !d.categoryId) { toast('Escolha a categoria.'); return; }
    if (formCtx.mode === 'edit') {
      const t = S.txs.find((x) => x.id === formCtx.id);
      if (!t) return closeSheet();
      if (d.kind !== 'transfer' && d.categoryId !== t.categoryId) P.learnFrom(S.learn, [d.desc, d.party].join(' ').trim(), d.kind, d.categoryId);
      Object.assign(t, { kind: d.kind, amount: d.amount, date: d.date, desc: d.desc.trim(), party: (d.party || '').trim(), categoryId: d.kind === 'transfer' ? null : d.categoryId, method: d.method || null, accountId: d.accountId, toAccountId: d.kind === 'transfer' ? d.toAccountId : null, debtId: d.debtId || null, debtOp: d.debtOp || null, goalId: d.goalId || null, goalOp: d.goalOp || null, updatedAt: Date.now() });
      save(); closeSheet(); rerender(); toast('Lançamento atualizado.');
      return;
    }
    const dup = findDuplicate(d);
    if (dup && !(await ask(`Já existe um lançamento igual em ${fmtDate(dup.date)}: ${dup.desc} ${fmt(dup.amount)}. Salvar mesmo assim?`, { ok: 'Salvar' }))) return;
    const res = commit(d);
    closeSheet();
    rerender();
    toast(`${d.debtId ? 'Pagamento de dívida' : d.goalId ? (d.goalOp === 'resgate' ? 'Resgate' : 'Aporte') : d.kind === 'in' ? 'Entrada' : d.kind === 'out' ? 'Saída' : 'Transferência'} salvo: ${fmt(d.amount)}`, { label: 'Desfazer', fn: () => undo(res) });
  }
  async function deleteTx() {
    const t = S.txs.find((x) => x.id === formCtx.id);
    if (!t) return;
    if (t.installment) {
      const all = S.txs.filter((x) => x.installment && x.installment.group === t.installment.group);
      const ok = await ask(`Esta compra tem ${all.length} parcelas. Excluir todas?`, { ok: 'Excluir todas', cancel: 'Só esta', danger: true });
      const ids = ok ? all.map((x) => x.id) : [t.id];
      const backup = S.txs.filter((x) => ids.includes(x.id));
      S.txs = S.txs.filter((x) => !ids.includes(x.id));
      save(); closeSheet(); rerender();
      toast(ok ? 'Parcelas excluídas.' : 'Parcela excluída.', { label: 'Desfazer', fn: () => { S.txs.push(...backup); save(); rerender(); } });
      return;
    }
    S.txs = S.txs.filter((x) => x.id !== t.id);
    save(); closeSheet(); rerender();
    toast('Lançamento excluído.', { label: 'Desfazer', fn: () => { S.txs.push(t); save(); rerender(); } });
  }
  function editTx(id) {
    const t = S.txs.find((x) => x.id === id);
    if (!t) return;
    openForm({ kind: t.kind, amount: t.amount, date: t.date, desc: t.desc, party: t.party || '', categoryId: t.categoryId, method: t.method || '', accountId: t.accountId, toAccountId: t.toAccountId || '', installments: 1, text: t.text || '', _suggested: t.categoryId, recurringId: t.recurringId, debtId: t.debtId || null, debtOp: t.debtOp || null, goalId: t.goalId || null, goalOp: t.goalOp || null }, { mode: 'edit', id });
  }

  /* =========================================================
   * Contas, categorias e recorrentes
   * ======================================================= */
  function accountForm(a) {
    const isNew = !a;
    a = a || { id: '', name: '', type: 'corrente', institution: '', initialBalance: 0, closingDay: 1, dueDay: 10 };
    const isCard = a.type === 'credito';
    let extra = '';
    if (!isNew && isCard) {
      const cf = C.cardFaturas(S, a, today());
      const open = cf.list.filter((f) => f.remaining > 0 || f.status === 'aberta').slice(0, 4);
      extra = `<div class="card" style="background:var(--card2)"><h2>Faturas</h2>${open.length ? open.map((f) => `<div class="switch"><div>Vence ${esc(fmtDate(f.due))}<small>${f.status === 'aberta' ? 'aberta, fecha ' + esc(fmtDate(f.closing)) : f.status}</small></div><b class="num">${esc(fmt(f.remaining))}</b></div>`).join('') : '<div class="muted">Sem faturas em aberto.</div>'}
      ${cf.debt ? `<button class="btn primary block" style="margin-top:10px" data-act="payCard" data-id="${esc(a.id)}" data-v="${(cf.next || {}).remaining || cf.debt}">Pagar fatura</button>` : ''}</div>`;
    }
    openSheet(`<h3>${isNew ? 'Nova conta' : esc(a.name)} <button class="iconbtn" data-act="close" aria-label="Fechar">${I.x}</button></h3>${extra}
      <form id="accForm">
      <label class="f"><span>Nome</span><input class="inp" name="name" required value="${esc(a.name)}" placeholder="Ex.: Nubank, Itaú, Carteira"></label>
      <div class="grid2"><label class="f"><span>Tipo</span><select class="inp" name="type">${Object.entries(TYPE_LABEL).map(([k, l]) => `<option value="${k}" ${k === a.type ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f"><span>Instituição</span><input class="inp" name="institution" value="${esc(a.institution || '')}" placeholder="Opcional"></label></div>
      <label class="f"><span id="ibl">${isCard ? 'Fatura em aberto hoje (opcional)' : 'Saldo antes de começar a usar o Fluxo'}</span><input class="inp num" name="initialBalance" inputmode="decimal" value="${esc(moneyInput(Math.abs(a.initialBalance || 0)))}" placeholder="0,00"></label>
      <label class="f"><span>De quem é</span><select class="inp" name="owner">${ownerOptions(a.owner || meKey())}</select></label>
      <div class="grid2 cardOnly" ${isCard ? '' : 'hidden'}><label class="f"><span>Dia do fechamento</span><input class="inp" name="closingDay" type="number" min="1" max="31" inputmode="numeric" value="${a.closingDay || 1}"></label>
      <label class="f"><span>Dia do vencimento</span><input class="inp" name="dueDay" type="number" min="1" max="31" inputmode="numeric" value="${a.dueDay || 10}"></label></div>
      <div class="muted" style="font-size:13px;margin:-4px 0 12px">Cartão de débito: use a própria conta corrente e escolha “Cartão de débito” como forma de pagamento.</div>
      <div class="btns">${isNew ? '<button type="button" class="btn" data-act="close">Cancelar</button>' : `<button type="button" class="btn danger" data-act="accDel" data-id="${esc(a.id)}">${a.archived ? 'Reativar' : 'Arquivar'}</button>`}<button class="btn primary">Salvar</button></div></form>`);
    const form = sheetEl.querySelector('#accForm');
    form.type.addEventListener('change', () => {
      const card = form.type.value === 'credito';
      form.querySelector('.cardOnly').hidden = !card;
      sheetEl.querySelector('#ibl').textContent = card ? 'Fatura em aberto hoje (opcional)' : 'Saldo antes de começar a usar o Fluxo';
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = form.name.value.trim();
      if (!name) return toast('Dê um nome à conta.');
      const type = form.type.value;
      const ib = parseMoney(form.initialBalance.value) || 0;
      const data = { updatedAt: Date.now(), owner: form.owner.value, name, type, institution: form.institution.value.trim(), initialBalance: type === 'credito' ? -ib : ib, closingDay: Math.min(31, Math.max(1, +form.closingDay.value || 1)), dueDay: Math.min(31, Math.max(1, +form.dueDay.value || 10)) };
      if (isNew) S.accounts.push({ id: uid(), ...data });
      else Object.assign(S.accounts.find((x) => x.id === a.id), data);
      save(); closeSheet(); rerender(); toast('Conta salva.');
    });
  }
  function categoryForm(c) {
    const isNew = !c;
    c = c || { id: '', name: '', kind: 'out', color: '#495057', kw: [] };
    const palette = ['#f76707', '#e8590c', '#a61e4d', '#5f3dc4', '#3b5bdb', '#1971c2', '#0b7285', '#0a8f5a', '#2f9e44', '#74b816', '#c2255c', '#ae3ec9', '#d6336c', '#495057', '#868e96'];
    const locked = ['in-outras', 'out-outros'].includes(c.id);
    openSheet(`<h3>${isNew ? 'Nova categoria' : 'Editar categoria'} <button class="iconbtn" data-act="close" aria-label="Fechar">${I.x}</button></h3><form id="catForm">
      <label class="f"><span>Nome</span><input class="inp" name="name" required value="${esc(c.name)}"></label>
      <label class="f"><span>Tipo</span><select class="inp" name="kind" ${isNew ? '' : 'disabled'}><option value="out" ${c.kind === 'out' ? 'selected' : ''}>Despesa</option><option value="in" ${c.kind === 'in' ? 'selected' : ''}>Receita</option></select></label>
      ${c.kind === 'out' ? `<label class="f"><span>Grupo no orçamento 50/30/20</span><select class="inp" name="group">${L.GROUPS.filter((g) => g.id !== 'save').map((g) => `<option value="${g.id}" ${L.groupOf(c) === g.id ? 'selected' : ''}>${g.name}</option>`).join('')}</select></label>` : ''}
      <label class="f"><span>Palavras que indicam esta categoria</span><textarea class="inp" name="kw" rows="3" placeholder="separe por vírgula: padaria, lanche, café">${esc((c.kw || []).join(', '))}</textarea></label>
      <div class="f"><span class="muted" style="font-size:13px">Cor</span><div class="colors" style="margin-top:6px">${palette.map((p) => `<button type="button" class="${p === c.color ? 'on' : ''}" style="background:${p}" data-color="${p}" aria-label="Cor ${p}"></button>`).join('')}</div></div>
      <div class="btns" style="margin-top:14px">${isNew || locked ? '<button type="button" class="btn" data-act="close">Cancelar</button>' : `<button type="button" class="btn danger" data-act="catDel" data-id="${esc(c.id)}">Excluir</button>`}<button class="btn primary">Salvar</button></div></form>`);
    const form = sheetEl.querySelector('#catForm');
    let color = c.color;
    form.querySelector('.colors').addEventListener('click', (e) => { const b = e.target.closest('[data-color]'); if (!b) return; color = b.dataset.color; form.querySelectorAll('.colors button').forEach((x) => x.classList.toggle('on', x === b)); });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const data = { updatedAt: Date.now(), ...(form.group ? { group: form.group.value } : {}), name: form.name.value.trim(), color, kw: form.kw.value.split(',').map((s) => P.norm(s)).filter(Boolean) };
      if (!data.name) return;
      if (isNew) S.categories.push({ id: uid(), kind: form.kind.value, ...data });
      else Object.assign(S.categories.find((x) => x.id === c.id), data);
      save(); closeSheet(); rerender(); toast('Categoria salva.');
    });
  }
  function recurringForm(r) {
    const isNew = !r;
    r = r || { id: '', kind: 'out', amount: null, desc: '', party: '', categoryId: 'out-contas', accountId: S.settings.defaultAccountId, method: 'boleto', day: today().getDate(), start: todayStr().slice(0, 7), end: '', active: true };
    const catOpts = (kind) => S.categories.filter((c) => c.kind === kind).map((c) => `<option value="${esc(c.id)}" ${c.id === r.categoryId ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
    openSheet(`<h3>${isNew ? 'Nova recorrência' : 'Recorrência'} <button class="iconbtn" data-act="close" aria-label="Fechar">${I.x}</button></h3><form id="recForm">
      <label class="f"><span>Tipo</span><select class="inp" name="kind"><option value="out" ${r.kind === 'out' ? 'selected' : ''}>Despesa (conta a pagar)</option><option value="in" ${r.kind === 'in' ? 'selected' : ''}>Receita (a receber)</option></select></label>
      <label class="f"><span>Descrição</span><input class="inp" name="desc" required value="${esc(r.desc)}" placeholder="Ex.: Aluguel, Internet, Salário"></label>
      <div class="grid2"><label class="f"><span>Valor (aprox.)</span><input class="inp num" name="amount" inputmode="decimal" required value="${esc(moneyInput(r.amount))}" placeholder="0,00"></label>
      <label class="f"><span>Dia do mês</span><input class="inp" name="day" type="number" min="1" max="31" inputmode="numeric" value="${r.day}"></label></div>
      <label class="f"><span>Categoria</span><select class="inp" name="categoryId">${catOpts(r.kind)}</select></label>
      <div class="grid2"><label class="f"><span>Conta</span><select class="inp" name="accountId">${activeAccounts().map((a) => `<option value="${esc(a.id)}" ${a.id === r.accountId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
      <label class="f"><span>Forma</span><select class="inp" name="method">${Object.entries(C.METHOD_LABEL).map(([k, l]) => `<option value="${k}" ${k === r.method ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
      <div class="grid2"><label class="f"><span>Começa em</span><input class="inp" name="start" type="month" value="${esc(r.start || '')}"></label>
      <label class="f"><span>Termina em (opcional)</span><input class="inp" name="end" type="month" value="${esc(r.end || '')}"></label></div>
      <div class="muted" style="font-size:13px;margin:-4px 0 12px">Para parcelamentos (financiamento, carnê), informe o mês da última parcela.</div>
      <div class="btns">${isNew ? '<button type="button" class="btn" data-act="close">Cancelar</button>' : `<button type="button" class="btn danger" data-act="recDel" data-id="${esc(r.id)}">Excluir</button><button type="button" class="btn" data-act="recPause" data-id="${esc(r.id)}">${r.active === false ? 'Retomar' : 'Pausar'}</button>`}<button class="btn primary">Salvar</button></div></form>`);
    const form = sheetEl.querySelector('#recForm');
    form.kind.addEventListener('change', () => { form.categoryId.innerHTML = catOpts(form.kind.value); });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const amount = parseMoney(form.amount.value);
      if (!amount) return toast('Informe o valor.');
      const data = { updatedAt: Date.now(), kind: form.kind.value, desc: form.desc.value.trim(), amount, day: Math.min(31, Math.max(1, +form.day.value || 1)), categoryId: form.categoryId.value, accountId: form.accountId.value, method: form.method.value, start: form.start.value || todayStr().slice(0, 7), end: form.end.value || null };
      if (isNew) S.recurring.push({ id: uid(), party: '', active: true, ...data });
      else Object.assign(S.recurring.find((x) => x.id === r.id), data);
      save(); closeSheet(); rerender(); toast('Recorrência salva.');
    });
  }
  function goalForm(g) {
    const isNew = !g;
    g = g || { id: '', name: '', target: null, initial: 0, deadline: '', accountId: '', keywords: '' };
    openSheet(`<h3>${isNew ? 'Nova meta' : 'Editar meta'} <button class="iconbtn" data-act="close" aria-label="Fechar">${I.x}</button></h3><form id="goalForm">
      <label class="f"><span>Nome</span><input class="inp" name="name" required value="${esc(g.name)}" placeholder="Ex.: Viagem para o Chile, Reserva de emergência"></label>
      <div class="grid2"><label class="f"><span>Quanto quer juntar</span><input class="inp num" name="target" inputmode="decimal" required value="${esc(moneyInput(g.target))}" placeholder="0,00"></label>
      <label class="f"><span>Já tem guardado</span><input class="inp num" name="initial" inputmode="decimal" value="${esc(moneyInput(g.initial || 0))}" placeholder="0,00"></label></div>
      <div class="grid2"><label class="f"><span>Prazo (opcional)</span><input class="inp" name="deadline" type="month" value="${esc(g.deadline || '')}"></label>
      <label class="f"><span>Onde fica o dinheiro</span><select class="inp" name="accountId"><option value="">Separado (sai do saldo)</option>${cashAccounts().map((x) => `<option value="${esc(x.id)}" ${x.id === g.accountId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label></div>
      <label class="f"><span>Outras palavras para reconhecer (opcional)</span><input class="inp" name="keywords" value="${esc(g.keywords || '')}" placeholder="Ex.: chile, santiago"></label>
      <div class="muted" style="font-size:13px;margin:-4px 0 12px">Aportes: “guardei 200 para a viagem”. Resgates: “resgatei 100 da reserva”.</div>
      <div class="btns">${isNew ? '<button type="button" class="btn" data-act="close">Cancelar</button>' : `<button type="button" class="btn danger" data-act="goalDel" data-id="${esc(g.id)}">Excluir</button>`}<button class="btn primary">Salvar</button></div></form>`);
    const form = sheetEl.querySelector('#goalForm');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const target = parseMoney(form.target.value);
      if (!target) return toast('Informe quanto quer juntar.');
      const data = { name: form.name.value.trim(), target, initial: parseMoney(form.initial.value) || 0, deadline: form.deadline.value || null, accountId: form.accountId.value || null, keywords: form.keywords.value.trim(), updatedAt: Date.now() };
      if (isNew) S.goals.push({ id: uid(), createdAt: Date.now(), ...data }); else Object.assign(S.goals.find((x) => x.id === g.id), data);
      save(); closeSheet(); ui.fin = 'metas'; go('relatorios'); toast('Meta salva.');
    });
  }
  function debtForm(d) {
    const isNew = !d;
    d = d || { id: '', name: '', person: '', direction: 'devo', total: null, startDate: todayStr(), dueDate: '', installment: null, installmentDay: 10, keywords: '', notes: '' };
    const s = isNew ? null : L.debtStatus(S, d);
    const hist = s && s.payments.length ? `<div class="card" style="background:var(--card2);box-shadow:none;margin:0 0 12px"><h2>Histórico <small>${s.payments.length}</small></h2><div class="list">${s.payments.map((p) => `<button class="item" type="button" data-act="edit" data-id="${esc(p.id)}"><span class="main"><div class="t" style="font-weight:500">${esc(fmtDate(p.date))}</div><div class="s">${esc(accName(p.accountId || p.toAccountId))}</div></span><span class="amt num">${esc(fmt(p.amount))}</span></button>`).join('')}</div></div>` : '';
    openSheet(`<h3>${isNew ? 'Nova dívida' : esc(d.name)} <button class="iconbtn" data-act="close" aria-label="Fechar">${I.x}</button></h3>${hist}<form id="debtForm">
      <div class="seg" role="radiogroup">${[['devo', 'Eu devo'], ['me_devem', 'Me devem']].map(([k, l]) => `<label style="display:grid"><input type="radio" name="direction" value="${k}" ${d.direction === k ? 'checked' : ''} style="position:absolute;opacity:0"><span class="segl">${l}</span></label>`).join('')}</div>
      <label class="f"><span>Nome da dívida</span><input class="inp" name="name" required value="${esc(d.name)}" placeholder="Ex.: Empréstimo Diego, Acordo banco"></label>
      <div class="grid2"><label class="f"><span id="personL">${d.direction === 'me_devem' ? 'Quem deve (devedor)' : 'Para quem (credor)'}</span><input class="inp" name="person" value="${esc(d.person || '')}" placeholder="Ex.: Diego"></label>
      <label class="f"><span>Valor total</span><input class="inp num" name="total" inputmode="decimal" required value="${esc(moneyInput(d.total))}" placeholder="0,00"></label></div>
      <div class="grid2"><label class="f"><span>Parcela (opcional)</span><input class="inp num" name="installment" inputmode="decimal" value="${esc(moneyInput(d.installment))}" placeholder="0,00"></label>
      <label class="f"><span>Dia da parcela</span><input class="inp" name="installmentDay" type="number" min="1" max="31" inputmode="numeric" value="${d.installmentDay || 10}"></label></div>
      <div class="grid2"><label class="f"><span>Começou em</span><input class="inp" name="startDate" type="date" value="${esc(d.startDate || '')}"></label>
      <label class="f"><span>Quitar até (opcional)</span><input class="inp" name="dueDate" type="date" value="${esc(d.dueDate || '')}"></label></div>
      <label class="f"><span>Outras palavras para reconhecer (opcional)</span><input class="inp" name="keywords" value="${esc(d.keywords || '')}" placeholder="Ex.: moto, cunhado"></label>
      ${isNew ? `<label class="f"><span>O dinheiro passou por uma conta agora?</span><select class="inp" name="originAcc"><option value="">Não registrar (dívida antiga)</option>${cashAccounts().map((x) => `<option value="${esc(x.id)}">${d.direction === 'me_devem' ? 'Saiu de' : 'Entrou em'} ${esc(x.name)}</option>`).join('')}</select></label>` : ''}
      <div class="muted" style="font-size:13px;margin:-4px 0 12px">Os pagamentos abatem o saldo e não contam como despesa. A parcela entra na previsão dos próximos meses.</div>
      <div class="btns">${isNew ? '<button type="button" class="btn" data-act="close">Cancelar</button>' : `<button type="button" class="btn danger" data-act="debtDel" data-id="${esc(d.id)}">Excluir</button>`}<button class="btn primary">Salvar</button></div></form>`);
    const form = sheetEl.querySelector('#debtForm');
    const syncSeg = () => { form.querySelectorAll('.segl').forEach((sp) => { const on = sp.previousElementSibling.checked; sp.style.cssText = `display:block;text-align:center;padding:9px 4px;border-radius:9px;font-size:14px;font-weight:600;${on ? 'background:var(--card);color:var(--ink);box-shadow:0 1px 3px rgba(0,0,0,.12)' : 'color:var(--muted)'}`; }); sheetEl.querySelector('#personL').textContent = form.direction.value === 'me_devem' ? 'Quem deve (devedor)' : 'Para quem (credor)'; };
    form.addEventListener('change', syncSeg); syncSeg();
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const total = parseMoney(form.total.value);
      if (!total) return toast('Informe o valor total.');
      const data = { name: form.name.value.trim(), person: form.person.value.trim(), direction: form.direction.value, total, installment: parseMoney(form.installment.value) || null, installmentDay: Math.min(31, Math.max(1, +form.installmentDay.value || 10)), startDate: form.startDate.value || todayStr(), dueDate: form.dueDate.value || null, keywords: form.keywords.value.trim(), updatedAt: Date.now() };
      if (isNew) {
        const id = uid();
        S.debts.push({ id, createdAt: Date.now(), ...data });
        const acc = form.originAcc && form.originAcc.value;
        if (acc) S.txs.push({ id: uid(), kind: 'transfer', amount: total, date: data.startDate, desc: data.name, party: data.person, categoryId: null, method: 'transferencia', accountId: data.direction === 'me_devem' ? acc : null, toAccountId: data.direction === 'me_devem' ? null : acc, debtId: id, debtOp: 'origem', text: '', createdAt: Date.now(), updatedAt: Date.now(), by: meKey(), byName: myName() });
      } else Object.assign(S.debts.find((x) => x.id === d.id), data);
      save(); closeSheet(); ui.fin = 'dividas'; go('relatorios'); toast('Dívida salva.');
    });
  }
  function budgetForm() {
    const b = { ...L.DEFAULT_BUDGET, ...(S.budget || {}) };
    openSheet(`<h3>Ajustar orçamento <button class="iconbtn" data-act="close" aria-label="Fechar">${I.x}</button></h3><form id="budForm">
      <p class="muted" style="margin-top:0;font-size:14px">A regra 50/30/20 divide a renda em essenciais, variáveis e investimentos ou dívidas. Ajuste se quiser outra divisão (a soma precisa dar 100).</p>
      <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px">${L.GROUPS.map((g) => `<label class="f"><span>${g.name.split(' ')[0]} %</span><input class="inp num" name="${g.id}" type="number" min="0" max="100" inputmode="numeric" value="${b[g.id]}"></label>`).join('')}</div>
      <label class="f"><span>Renda fixa mensal (opcional)</span><input class="inp num" name="fixedIncome" inputmode="decimal" value="${esc(moneyInput(b.fixedIncome))}" placeholder="Vazio = usar as entradas do mês"></label>
      <div class="btns"><button type="button" class="btn" data-act="budgetReset">Voltar ao 50/30/20</button><button class="btn primary">Salvar</button></div></form>`);
    const form = sheetEl.querySelector('#budForm');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = { needs: +form.needs.value || 0, wants: +form.wants.value || 0, save: +form.save.value || 0 };
      if (v.needs + v.wants + v.save !== 100) return toast('A soma precisa dar 100%.');
      S.budget = { ...v, fixedIncome: parseMoney(form.fixedIncome.value) || null, updatedAt: Date.now() };
      save(); closeSheet(); rerender(); toast('Orçamento ajustado.');
    });
  }
  function planDraft(kind, id, op) {
    const def = (cashAccounts().find((x) => x.id === S.settings.defaultAccountId) || cashAccounts()[0] || {}).id;
    const d = { kind: 'transfer', amount: null, date: todayStr(), desc: '', party: '', categoryId: null, method: 'pix', accountId: def, toAccountId: def, installments: 1, text: '', _suggested: null, debtId: kind === 'debt' ? id : null, goalId: kind === 'goal' ? id : null, goalOp: kind === 'goal' ? op : null, debtOp: kind === 'debt' ? 'pagamento' : null };
    if (kind === 'debt') { const debt = S.debts.find((x) => x.id === id); const s = L.debtStatus(S, debt); d.amount = debt.installment ? Math.min(debt.installment, s.remaining) : null; d.desc = debt.name; }
    openForm(normalizePlan(d), { mode: 'new' });
  }
  function registerRecurring(id, month) {
    const r = S.recurring.find((x) => x.id === id);
    if (!r) return;
    const [y, m] = month.split('-').map(Number);
    const date = `${month}-${String(Math.min(r.day, P.daysInMonth(y, m - 1))).padStart(2, '0')}`;
    openForm({ kind: r.kind, amount: r.amount, date: date > todayStr() ? todayStr() : date, desc: r.desc, party: r.party || '', categoryId: r.categoryId, method: r.method || '', accountId: r.accountId, toAccountId: '', installments: 1, text: '', _suggested: r.categoryId, recurringId: r.id, refMonth: month }, { mode: 'new' });
  }
  function payCard(cardId, amount) {
    const from = activeAccounts().find((a) => a.id === S.settings.defaultAccountId) || activeAccounts().find((a) => a.type !== 'credito');
    const card = C.accById(S, cardId);
    openForm({ kind: 'transfer', amount: +amount || null, date: todayStr(), desc: 'Pagamento da fatura ' + (card ? card.name : ''), party: '', categoryId: null, method: 'transferencia', accountId: from && from.id, toAccountId: cardId, installments: 1, text: '', _suggested: null }, { mode: 'new' });
  }

  /* =========================================================
   * Exportação, backup e restauração
   * ======================================================= */
  async function saveFile(name, type, data) {
    const file = new File([data], name, { type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    return true;
  }
  async function backup() {
    const data = JSON.stringify({ app: 'fluxo', version: VERSION, exportedAt: new Date().toISOString(), data: { ...S, chat: [] } });
    const ok = await saveFile(`fluxo-backup-${todayStr()}.json`, 'application/json', data);
    if (ok) { S.settings.lastBackup = todayStr(); save(); rerender(); toast('Backup gerado. Guarde em Arquivos › iCloud Drive.'); }
  }
  async function restore(file) {
    try {
      const j = JSON.parse(await file.text());
      const data = j && j.app === 'fluxo' ? j.data : null;
      if (!data || !Array.isArray(data.txs)) throw new Error('arquivo não é um backup do Fluxo');
      if (!(await ask(`Restaurar ${data.txs.length} lançamentos de ${j.exportedAt ? fmtDate(j.exportedAt.slice(0, 10)) : 'um backup'}? Os dados atuais serão substituídos.`, { ok: 'Restaurar', danger: true }))) return;
      if (engine && engine.running && !(await ask('Você está sincronizando com a casa: a restauração também substitui os dados no outro celular. Continuar?', { ok: 'Substituir', danger: true }))) return;
      const keepLock = { lock: S.settings.lock, credId: S.settings.credId, pinHash: S.settings.pinHash, uid: S.settings.uid, email: S.settings.email, hid: S.settings.hid };
      const keepSync = S.sync, keepMembers = S.members;
      S = migrate(data);
      Object.assign(S.settings, keepLock);
      S.sync = keepSync; S.members = keepMembers;
      if (engine && engine.running) { stopSync(); startSync(); save(); }
      await flush(); go('inicio'); toast('Dados restaurados.');
    } catch (e) { toast('Não foi possível restaurar: ' + e.message); }
  }

  /* =========================================================
   * Bloqueio: Face ID (WebAuthn) com código de reserva
   * ======================================================= */
  const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
  const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  async function sha(s) { const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('fluxo:' + s)); return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join(''); }
  async function registerFaceId() {
    if (!window.PublicKeyCredential || !navigator.credentials) return false;
    try {
      const cred = await navigator.credentials.create({ publicKey: {
        challenge: rand(32), rp: { name: 'Fluxo' }, user: { id: rand(16), name: 'fluxo-' + todayStr(), displayName: S.settings.name || 'Fluxo' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' }, timeout: 60000,
      } });
      S.settings.credId = b64(cred.rawId); save(); return true;
    } catch (e) { return false; }
  }
  async function verifyFaceId() {
    if (!S.settings.credId) return false;
    try {
      await navigator.credentials.get({ publicKey: { challenge: rand(32), allowCredentials: [{ type: 'public-key', id: unb64(S.settings.credId) }], userVerification: 'required', timeout: 60000 } });
      return true;
    } catch (e) { return false; }
  }
  function setupLock() {
    openSheet(`<h3>Ativar bloqueio <button class="iconbtn" data-act="close" aria-label="Fechar">${I.x}</button></h3><form id="pinForm">
      <p class="muted" style="margin-top:0">Primeiro, crie um código de 4 a 6 números. Ele serve de reserva se o Face ID falhar.</p>
      <label class="f"><span>Código</span><input class="inp pin" name="p1" type="password" inputmode="numeric" pattern="[0-9]{4,6}" maxlength="6" required autocomplete="new-password"></label>
      <label class="f"><span>Repita o código</span><input class="inp pin" name="p2" type="password" inputmode="numeric" pattern="[0-9]{4,6}" maxlength="6" required autocomplete="new-password"></label>
      <button class="btn primary block">Continuar</button></form>`);
    const form = sheetEl.querySelector('#pinForm');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!/^\d{4,6}$/.test(form.p1.value)) return toast('Use de 4 a 6 números.');
      if (form.p1.value !== form.p2.value) return toast('Os códigos não conferem.');
      S.settings.pinHash = await sha(form.p1.value);
      const face = await registerFaceId();
      S.settings.lock = true; save(); closeSheet(); rerender();
      toast(face ? 'Bloqueio ativado com Face ID.' : 'Bloqueio ativado com código (Face ID indisponível neste modo).');
    });
  }
  let locked = false, hiddenAt = 0;
  function showLock() {
    if (locked || !S.settings.lock) return;
    locked = true;
    const el = document.createElement('div'); el.id = 'lock';
    el.innerHTML = `<img class="logo" src="icon-192.png" alt=""><h2>Fluxo bloqueado</h2>
      ${S.settings.credId ? `<button class="btn primary" data-l="face">${I.lock} Desbloquear com Face ID</button>` : ''}
      <form id="lockPin" style="display:flex;flex-direction:column;gap:10px;align-items:center"><input class="inp pin" name="pin" type="password" inputmode="numeric" maxlength="6" placeholder="código" aria-label="Código" autocomplete="off"><button class="btn">Entrar com código</button></form>`;
    document.body.appendChild(el);
    const unlock = () => { el.remove(); locked = false; };
    const fb = el.querySelector('[data-l="face"]');
    if (fb) fb.onclick = async () => { if (await verifyFaceId()) unlock(); else toast('Face ID não confirmado. Use o código.'); };
    el.querySelector('#lockPin').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (S.settings.pinHash && (await sha(e.target.pin.value)) === S.settings.pinHash) unlock();
      else { e.target.pin.value = ''; toast('Código incorreto.'); }
    });
  }


  /* =========================================================
   * Nuvem e família (sincronização com Firebase)
   * ======================================================= */
  const CFG = window.FLUXO_FIREBASE && window.FLUXO_FIREBASE.apiKey ? window.FLUXO_FIREBASE : null;
  let cloud = null, engine = null, cloudUser = null, cloudStatus = CFG ? 'carregando' : 'desligado', cloudErr = '', unsubHouse = null;
  const STATUS_LABEL = { carregando: 'carregando…', conectando: 'conectando…', sincronizado: 'sincronizado', enviando: 'enviando…', offline: 'sem internet · salvo no iPhone', erro: 'com erro', semcasa: 'sem casa', saiu: 'desconectado', desligado: 'desligado' };

  function loadFirebase() {
    return new Promise((res, rej) => {
      if (window.FB) return res();
      const s = document.createElement('script');
      s.src = 'firebase.js'; s.onload = () => res(); s.onerror = () => rej(new Error('não foi possível carregar o firebase.js'));
      document.head.appendChild(s);
    });
  }
  async function initCloud() {
    if (!CFG) return;
    try { await loadFirebase(); cloud = (window.__FluxoCloudFactory || FluxoSync.Cloud)(window.FB, CFG); }
    catch (e) { cloudStatus = 'erro'; cloudErr = FluxoSync.errMsg(e); refreshCloudUI(); return; }
    cloud.onAuth(async (user) => {
      cloudUser = user;
      if (!user) { stopSync(); cloudStatus = 'saiu'; refreshCloudUI(); return; }
      S.settings.uid = user.uid; S.settings.email = user.email || '';
      if (!S.settings.name && user.displayName) S.settings.name = user.displayName;
      if (!S.settings.hid) {
        try { const u = await cloud.userDoc(); if (u && u.householdId) { S.settings.hid = u.householdId; if (!S.settings.name && u.name) S.settings.name = u.name; } } catch (e) { /* sem internet */ }
      }
      adoptIdentity(); save();
      if (S.settings.hid) startSync(); else { cloudStatus = 'semcasa'; refreshCloudUI(); }
    });
  }
  // Troca o "eu" provisório pelo id da conta
  function adoptIdentity() {
    const u = S.settings.uid;
    if (!u) return;
    for (const t of S.txs) if (!t.by || t.by === 'me') { t.by = u; t.byName = t.byName || myName(); }
    for (const a of S.accounts) if (!a.owner || a.owner === 'me') a.owner = u;
  }
  const getCol = (c) => c === 'meta' ? [
    { id: 'learn', words: (S.learn || {}).words || {}, phrases: (S.learn || {}).phrases || {} },
    { id: 'budget', ...(S.budget || L.DEFAULT_BUDGET) },
    ...(S.goals || []).map((g) => ({ ...g, id: 'goal_' + g.id })),
    ...(S.debts || []).map((d) => ({ ...d, id: 'debt_' + d.id })),
  ] : S[c];
  const setCol = (c, arr) => {
    if (c === 'meta') {
      const l = arr.find((x) => x.id === 'learn'); S.learn = l ? { words: l.words || {}, phrases: l.phrases || {} } : {};
      const b = arr.find((x) => x.id === 'budget'); if (b) { const { id, ...rest } = b; S.budget = { ...L.DEFAULT_BUDGET, ...rest }; }
      S.goals = arr.filter((x) => String(x.id).startsWith('goal_')).map((x) => ({ ...x, id: x.id.slice(5) }));
      S.debts = arr.filter((x) => String(x.id).startsWith('debt_')).map((x) => ({ ...x, id: x.id.slice(5) }));
    }
    else S[c] = arr;
  };
  function startSync() {
    if (!cloud || !S.settings.hid || (engine && engine.running)) return;
    if (!S.sync || S.sync.hid !== S.settings.hid) S.sync = { hid: S.settings.hid, shadow: {} };
    engine = cloud.engine(S.settings.hid, {
      getCol, setCol, shadow: S.sync.shadow,
      onChange: () => { clearTimeout(saveTimer); saveTimer = setTimeout(flush, 80); scheduleRerender(); },
      onStatus: (s, e) => { cloudStatus = s; cloudErr = e ? FluxoSync.errMsg(e) : ''; refreshCloudUI(); },
    });
    engine.start();
    unsubHouse = cloud.listenHousehold(S.settings.hid, (h) => {
      if (!h) return;
      S.members = (h.members || []).map((u) => ({ uid: u, name: (h.names || {})[u] || 'Sem nome' }));
      clearTimeout(saveTimer); saveTimer = setTimeout(flush, 80);
      scheduleRerender();
    }, (e) => { cloudStatus = 'erro'; cloudErr = FluxoSync.errMsg(e); refreshCloudUI(); });
  }
  function stopSync() {
    if (engine) engine.stop();
    engine = null;
    if (unsubHouse) { try { unsubHouse(); } catch (e) { /* já parado */ } }
    unsubHouse = null;
  }
  // Redesenha sem atrapalhar quem está digitando
  let rrT;
  function scheduleRerender() {
    clearTimeout(rrT);
    rrT = setTimeout(() => {
      const a = document.activeElement;
      if (a && app.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) return scheduleRerender();
      rerender();
    }, 250);
  }
  function refreshCloudUI() { if (ui.view === 'mais') scheduleRerender(); }

  const meKey = () => S.settings.uid || 'me';
  const myName = () => S.settings.name || 'Eu';
  const multi = () => (S.members || []).length > 1;
  const personKey = (t) => (!t.by || t.by === 'me' ? meKey() : t.by);
  function personName(key) {
    if (!key || key === 'me' || key === meKey()) return myName();
    const m = (S.members || []).find((x) => x.uid === key);
    return m ? m.name : 'Outra pessoa';
  }
  const ownerLabel = (o) => (o === 'casa' ? 'Conjunta' : (o === 'me' || o === meKey()) ? (multi() ? 'Minha' : 'Pessoal') : personName(o));
  function ownerOptions(sel) {
    const opts = [[meKey(), 'Minha']];
    for (const m of S.members || []) if (m.uid !== meKey()) opts.push([m.uid, m.name]);
    if (sel && sel !== 'casa' && !opts.some(([k]) => k === sel)) opts.push([sel, personName(sel)]);
    opts.push(['casa', 'Conjunta (dos dois)']);
    return opts.map(([k, l]) => `<option value="${esc(k)}" ${k === sel ? 'selected' : ''}>${esc(l)}</option>`).join('');
  }

  function cloudSection() {
    let h = `<section class="card"><h2>Nuvem e família <small>${esc(STATUS_LABEL[cloudStatus] || cloudStatus)}</small></h2>`;
    if (!CFG) {
      h += `<div class="muted" style="font-size:14px">Para lançar a dois, configure o Firebase gratuito e preencha o arquivo <b>config.js</b> no GitHub (guia no README, cerca de 15 minutos). Até lá, tudo fica só neste iPhone.</div>`;
    } else if (!cloud) {
      h += `<div class="muted" style="font-size:14px">${cloudErr ? esc(cloudErr) : 'Carregando…'}</div>`;
    } else if (!cloudUser) {
      h += `<div class="muted" style="font-size:14px;margin-bottom:10px">Entre com sua conta para sincronizar com outra pessoa. Cada um cria a própria conta.</div><div class="btns"><button class="btn" data-act="authUp">Criar conta</button><button class="btn primary" data-act="authIn">Entrar</button></div>`;
    } else if (!S.settings.hid) {
      h += `<div class="muted" style="font-size:14px;margin-bottom:10px">Conectado como ${esc(S.settings.email)}. Crie a casa (quem começa) ou entre com o código que a outra pessoa enviou.</div><div class="btns"><button class="btn" data-act="houseJoin">Entrar com código</button><button class="btn primary" data-act="houseNew">Criar casa</button></div>`;
    } else {
      h += `<div class="list">${(S.members.length ? S.members : [{ uid: meKey(), name: myName() }]).map((m) => `<div class="item"><span class="dot" style="background:var(--tr)">${esc(initials(m.name))}</span><span class="main"><div class="t">${esc(m.name)}${m.uid === meKey() ? ' <span class="tag">você</span>' : ''}</div></span></div>`).join('')}</div>`;
      if (cloudErr) h += `<div class="notice" style="margin-top:10px">${esc(cloudErr)} <button class="mini" data-act="cloudRetry">Tentar de novo</button></div>`;
      if ((S.members || []).length < 6) h += `<div class="muted" style="font-size:13px;margin:10px 0 6px">Código de convite</div><div class="code">${esc(FluxoSync.fmtCode(S.settings.hid))}</div>`;
      h += `<div class="btns" style="margin-top:10px"><button class="btn" data-act="signOut">Sair da conta</button><button class="btn brand" data-act="houseShare">Convidar</button></div>`;
      h += `<div class="muted" style="font-size:13px;margin-top:8px">Conectado como ${esc(S.settings.email)}. Funciona sem internet: o que você lançar sobe quando a conexão voltar.</div>`;
    }
    return h + '</section>';
  }

  function openAuth(mode) {
    const up = mode === 'up';
    openSheet(`<h3>${up ? 'Criar conta' : 'Entrar'} <button class="iconbtn" data-act="close" aria-label="Fechar">${I.x}</button></h3><form id="authForm">
      ${up ? `<label class="f"><span>Seu nome</span><input class="inp" name="name" required value="${esc(S.settings.name)}" autocomplete="given-name"></label>` : ''}
      <label class="f"><span>E-mail</span><input class="inp" name="email" type="email" required autocomplete="email" autocapitalize="off" value="${esc(S.settings.email || '')}"></label>
      <label class="f"><span>Senha</span><input class="inp" name="pass" type="password" required minlength="6" autocomplete="${up ? 'new-password' : 'current-password'}"></label>
      <div class="notice" id="authErr" hidden></div>
      <button class="btn primary block">${up ? 'Criar conta' : 'Entrar'}</button>
      ${up ? '' : '<button type="button" class="btn block" style="margin-top:8px" data-act="authReset">Esqueci a senha</button>'}
      <div class="muted" style="font-size:13px;margin-top:10px">Conta do Fluxo no Firebase, separada do seu ID Apple. A senha fica no Google; o Fluxo não a guarda.</div></form>`);
    const form = sheetEl.querySelector('#authForm');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = form.querySelector('#authErr'); err.hidden = true;
      const btn = form.querySelector('.btn.primary'); btn.disabled = true; btn.textContent = 'Aguarde…';
      try {
        if (up) { S.settings.name = form.name.value.trim(); save(); await cloud.signUp(form.email.value, form.pass.value, S.settings.name); }
        else await cloud.signIn(form.email.value, form.pass.value);
        closeSheet(); go('mais'); toast(up ? 'Conta criada.' : 'Conectado.');
      } catch (ex) { err.textContent = FluxoSync.errMsg(ex); err.hidden = false; btn.disabled = false; btn.textContent = up ? 'Criar conta' : 'Entrar'; }
    });
  }
  async function createHouse() {
    if (!S.settings.name) { toast('Preencha seu nome em Preferências antes.'); return; }
    try {
      const hid = await cloud.createHousehold(myName());
      S.settings.hid = hid; S.sync = { hid, shadow: {} };
      S.members = [{ uid: meKey(), name: myName() }];
      adoptIdentity(); await flush(); startSync(); rerender();
      toast('Casa criada. Toque em Convidar para enviar o código.');
    } catch (e) { toast(FluxoSync.errMsg(e)); }
  }
  function openJoin() {
    openSheet(`<h3>Entrar na casa <button class="iconbtn" data-act="close" aria-label="Fechar">${I.x}</button></h3><form id="joinForm">
      <label class="f"><span>Código de convite (20 letras e números)</span><input class="inp" name="code" required autocapitalize="characters" autocomplete="off" placeholder="XXXXX-XXXXX-XXXXX-XXXXX" style="font-family:ui-monospace,Menlo,monospace"></label>
      <div class="notice" id="joinErr" hidden></div><button class="btn primary block">Continuar</button></form>`);
    const form = sheetEl.querySelector('#joinForm');
    form.addEventListener('submit', (e) => { e.preventDefault(); joinFlow(form.code.value); });
  }
  function choose(msg, options) {
    return new Promise((res) => {
      const scrim = document.createElement('div'); scrim.className = 'scrim show'; scrim.style.zIndex = 59;
      const d = document.createElement('div'); d.className = 'dialog'; d.setAttribute('role', 'alertdialog');
      d.innerHTML = `<p>${esc(msg)}</p>${options.map((o, i) => `<button class="btn block ${o.primary ? 'primary' : ''}" style="margin-top:8px" data-i="${i}">${esc(o.label)}</button>`).join('')}`;
      const done = (v) => { scrim.remove(); d.remove(); res(v); };
      d.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) done(options[+b.dataset.i].value); });
      scrim.onclick = () => done(null);
      document.body.append(scrim, d);
    });
  }
  // Evita que "Carteira" e "Conta corrente" padrão das duas pessoas virem a mesma conta
  function remapForJoin() {
    const map = {};
    for (const a of S.accounts) if (['carteira', 'cc'].includes(a.id)) { const nid = uid(); map[a.id] = nid; a.id = nid; a.name = `${a.name} (${myName()})`; }
    for (const t of S.txs) { if (map[t.accountId]) t.accountId = map[t.accountId]; if (map[t.toAccountId]) t.toAccountId = map[t.toAccountId]; }
    for (const r of S.recurring) if (map[r.accountId]) r.accountId = map[r.accountId];
    if (map[S.settings.defaultAccountId]) S.settings.defaultAccountId = map[S.settings.defaultAccountId];
  }
  async function joinFlow(code) {
    if (!S.settings.name) { toast('Preencha seu nome em Preferências antes.'); return; }
    let mode = 'merge';
    if (S.txs.length || S.recurring.length) {
      mode = await choose(`Este iPhone já tem ${S.txs.length} lançamentos. O que fazer com eles?`, [
        { label: 'Juntar aos da casa', value: 'merge', primary: true },
        { label: 'Usar só os da casa', value: 'replace' },
        { label: 'Cancelar', value: null },
      ]);
      if (!mode) return;
    }
    const err = sheetEl && sheetEl.querySelector('#joinErr');
    try {
      const hid = await cloud.joinHousehold(code, myName());
      if (mode === 'replace') {
        await DB.set('antesDeEntrarNaCasa', JSON.parse(JSON.stringify(S)));
        S.txs = []; S.accounts = []; S.categories = []; S.recurring = []; S.learn = {};
      } else remapForJoin();
      S.settings.hid = hid; S.sync = { hid, shadow: {} };
      adoptIdentity(); await flush(); startSync();
      closeSheet(); go('mais');
      toast('Você entrou na casa. Cadastre suas contas e cartões (dono: você).');
    } catch (e) {
      const m = FluxoSync.errMsg(e);
      if (err) { err.textContent = m.includes('permissão') ? 'Código não encontrado ou sem permissão. Confira o código com a outra pessoa.' : m; err.hidden = false; } else toast(m);
    }
  }
  async function shareInvite() {
    const code = FluxoSync.fmtCode(S.settings.hid);
    const text = `Entre na casa do Fluxo:\n1. Abra ${location.origin + location.pathname} no Safari e adicione à Tela de Início\n2. Ajustes › Nuvem e família › Criar conta › Entrar com código\nCódigo: ${code}`;
    try { if (navigator.share) { await navigator.share({ text }); return; } } catch (e) { if (e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(text); toast('Convite copiado. Cole no WhatsApp.'); } catch (e) { toast('Código: ' + code); }
  }

  /* =========================================================
   * Eventos
   * ======================================================= */
  document.addEventListener('click', async (e) => {
    const g = e.target.closest('[data-go]');
    if (g) { closeSheet(true); go(g.dataset.go); return; }
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act, id = el.dataset.id, k = el.dataset.k;
    switch (act) {
      case 'quick': openQuick(); break;
      case 'voice': openQuick('', true); break;
      case 'close': closeSheet(); break;
      case 'qSend': submitPhrase(sheetEl.querySelector('#qIn').value); break;
      case 'qVoice': startQuickVoice(); break;
      case 'qEx': sheetEl.querySelector('#qIn').value = el.dataset.v; submitPhrase(el.dataset.v); break;
      case 'new': openForm(blankDraft(k), { mode: 'new' }); break;
      case 'edit': editTx(id); break;
      case 'fKind': readForm(); ui.draft.kind = k; if (k !== 'transfer') { const c = S.categories.find((x) => x.kind === k && x.id === ui.draft.categoryId) || P.suggestCategory([ui.draft.desc, ui.draft.party].join(' '), k, S.categories, S.learn); ui.draft.categoryId = c.id; } else if (!ui.draft.toAccountId) { const o = activeAccounts().find((a) => a.id !== ui.draft.accountId); ui.draft.toAccountId = o ? o.id : ''; } formCtx.issues = formCtx.issues.filter((i) => i !== 'tipo'); refreshForm(); break;
      case 'fRepeat': readForm(); ui.draft.repeat = !ui.draft.repeat; refreshForm(); break;
      case 'fSave': saveForm(); break;
      case 'fDelete': deleteTx(); break;
      case 'period': if (k === 'custom') openPeriod(); else { ui.period = k; rerender(); } break;
      case 'filter': ui.filter = k; ui.limit = 120; rerender(); break;
      case 'more': ui.limit += 200; rerender(); break;
      case 'report': ui.rep = { unit: el.dataset.u, offset: +el.dataset.o }; go('relatorios'); break;
      case 'repUnit': ui.rep = { unit: k, offset: 0 }; rerender(); break;
      case 'repNav': ui.rep.offset = Math.min(0, ui.rep.offset + +k); rerender(); break;
      case 'pdf': window.print(); break;
      case 'csvPeriod': { const rr = repRange(); saveFile(`fluxo-${rr.from}-a-${rr.to}.csv`, 'text/csv', C.toCSV(S, C.realized(S, rr.from, rr.to, null))); break; }
      case 'csvAll': saveFile(`fluxo-lancamentos-${todayStr()}.csv`, 'text/csv', C.toCSV(S, S.txs)); break;
      case 'ics': saveFile('fluxo-lembretes.ics', 'text/calendar', C.toICS(S)); toast('Abra o arquivo e toque em “Adicionar tudo” no Calendário.'); break;
      case 'askq': chatSend(el.dataset.q); break;
      case 'chatSend': { const ta = document.getElementById('chatIn'); const v = ta.value; ta.value = ''; chatSend(v); break; }
      case 'chatVoice': { const ta = document.getElementById('chatIn'); const ok = listen(el, (t) => { ta.value = t; }, (t) => { ta.value = ''; chatSend(t); }); if (!ok) keyboardDictationHint(ta); break; }
      case 'regRec': registerRecurring(id, el.dataset.m); break;
      case 'payCard': payCard(id, el.dataset.v); break;
      case 'accounts': go('mais'); break;
      case 'accNew': accountForm(null); break;
      case 'accEdit': accountForm(S.accounts.find((a) => a.id === id)); break;
      case 'accDel': {
        const a = S.accounts.find((x) => x.id === id);
        if (a.archived) { a.archived = false; save(); closeSheet(); rerender(); break; }
        const used = S.txs.some((t) => t.accountId === id || t.toAccountId === id);
        if (!used) { if (await ask(`Excluir a conta ${a.name}?`, { ok: 'Excluir', danger: true })) { S.accounts = S.accounts.filter((x) => x.id !== id); if (S.settings.defaultAccountId === id) S.settings.defaultAccountId = (activeAccounts().find((x) => x.type !== 'credito') || {}).id; save(); closeSheet(); rerender(); } break; }
        if (await ask(`${a.name} tem lançamentos. Arquivar? Ela some das listas e do saldo, mas o histórico continua nos relatórios.`, { ok: 'Arquivar' })) { a.archived = true; if (S.settings.defaultAccountId === id) S.settings.defaultAccountId = (activeAccounts().find((x) => x.type !== 'credito') || {}).id; save(); closeSheet(); rerender(); }
        break;
      }
      case 'catNew': categoryForm(null); break;
      case 'catEdit': categoryForm(S.categories.find((c) => c.id === id)); break;
      case 'catDel': {
        const c = S.categories.find((x) => x.id === id);
        const fb = c.kind === 'in' ? 'in-outras' : 'out-outros';
        const n = S.txs.filter((t) => t.categoryId === id).length;
        if (!(await ask(`Excluir “${c.name}”?${n ? ` ${n} lançamentos vão para “${C.catName(S, fb)}”.` : ''}`, { ok: 'Excluir', danger: true }))) break;
        S.txs.forEach((t) => { if (t.categoryId === id) t.categoryId = fb; });
        S.recurring.forEach((r) => { if (r.categoryId === id) r.categoryId = fb; });
        S.categories = S.categories.filter((x) => x.id !== id);
        save(); closeSheet(); rerender(); break;
      }
      case 'forget': if (await ask('Esquecer o que o Fluxo aprendeu com suas correções de categoria?', { ok: 'Esquecer', danger: true })) { S.learn = {}; save(); rerender(); } break;
      case 'recNew': recurringForm(null); break;
      case 'recEdit': recurringForm(S.recurring.find((r) => r.id === id)); break;
      case 'recPause': { const r = S.recurring.find((x) => x.id === id); r.active = r.active === false; save(); closeSheet(); rerender(); break; }
      case 'recDel': if (await ask('Excluir esta recorrência? Os lançamentos já registrados continuam.', { ok: 'Excluir', danger: true })) { S.recurring = S.recurring.filter((r) => r.id !== id); save(); closeSheet(); rerender(); } break;
      case 'toggle':
        if (k === 'lock') {
          if (S.settings.lock) { if (await ask('Desativar o bloqueio?', { ok: 'Desativar' })) { S.settings.lock = false; S.settings.credId = null; S.settings.pinHash = null; save(); rerender(); } }
          else setupLock();
        } else { S.settings[k] = !S.settings[k]; save(); rerender(); }
        break;
      case 'person': ui.person = k; rerender(); break;
      case 'finSec': ui.fin = k; rerender(); window.scrollTo(0, 0); break;
      case 'fin': ui.fin = k; go('relatorios'); break;
      case 'budgetCfg': budgetForm(); break;
      case 'budgetReset': S.budget = { ...L.DEFAULT_BUDGET, updatedAt: Date.now() }; save(); closeSheet(); rerender(); break;
      case 'goalNew': goalForm(null); break;
      case 'goalEdit': goalForm(S.goals.find((x) => x.id === id)); break;
      case 'goalAdd': planDraft('goal', id, 'aporte'); break;
      case 'goalTake': planDraft('goal', id, 'resgate'); break;
      case 'goalDel': if (await ask('Excluir esta meta? Os aportes continuam no extrato.', { ok: 'Excluir', danger: true })) { S.goals = S.goals.filter((x) => x.id !== id); save(); closeSheet(); rerender(); } break;
      case 'debtNew': debtForm(null); break;
      case 'debtEdit': debtForm(S.debts.find((x) => x.id === id)); break;
      case 'debtPay': planDraft('debt', id); break;
      case 'debtDel': if (await ask('Excluir esta dívida? Os pagamentos continuam no extrato.', { ok: 'Excluir', danger: true })) { S.debts = S.debts.filter((x) => x.id !== id); save(); closeSheet(); rerender(); } break;
      case 'fGoalOp': readForm(); ui.draft.goalOp = k; normalizePlan(ui.draft); refreshForm(); break;
      case 'fUnlink': {
        readForm();
        const base = ui.draft.text ? draftFromParse(P.parse(ui.draft.text, { today: today(), accounts: activeAccounts(), categories: S.categories, learn: S.learn, defaultAccountId: S.settings.defaultAccountId })) : blankDraft('out');
        base.debtId = base.goalId = null; base.amount = base.amount || ui.draft.amount;
        if (base.kind === 'transfer' && !base.toAccountId) base.kind = 'out';
        if (base.kind !== 'transfer' && !base.categoryId) base.categoryId = (S.categories.find((c) => c.kind === base.kind) || {}).id;
        formCtx.issues = []; openForm(base, { mode: 'new' }); break;
      }
      case 'authIn': openAuth('in'); break;
      case 'authUp': openAuth('up'); break;
      case 'authReset': { const em = sheetEl && sheetEl.querySelector('[name=email]'); if (!em || !em.value) { toast('Digite seu e-mail primeiro.'); break; } try { await cloud.reset(em.value); toast('Enviei um e-mail para redefinir a senha.'); } catch (err) { toast(FluxoSync.errMsg(err)); } break; }
      case 'houseNew': createHouse(); break;
      case 'houseJoin': openJoin(); break;
      case 'houseShare': shareInvite(); break;
      case 'signOut': if (await ask('Sair da conta? Os dados continuam neste iPhone, mas param de sincronizar.', { ok: 'Sair' })) { stopSync(); try { await cloud.signOut(); } catch (err) { /* offline */ } S.settings.hid = null; S.sync = { hid: null, shadow: {} }; S.members = []; save(); rerender(); } break;
      case 'cloudRetry': stopSync(); startSync(); break;
      case 'backup': backup(); break;
      case 'restore': document.getElementById('restoreFile').click(); break;
      case 'wipe':
        if (await ask('Apagar todos os lançamentos, contas e ajustes deste iPhone? Isso não pode ser desfeito. Faça um backup antes.', { ok: 'Apagar tudo', danger: true })) {
          if (await ask('Tem certeza? Esta é a última confirmação.', { ok: 'Apagar', danger: true })) {
            // com sincronização ligada, apaga só deste iPhone e desconecta (os dados da casa continuam na nuvem)
            if (cloudUser) { stopSync(); try { await cloud.signOut(); } catch (err) { /* offline */ } }
            S = newState(); await flush(); go('inicio'); toast('Dados apagados deste iPhone.');
          }
        }
        break;
    }
  });
  let renameT;
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.dataset.ui === 'search') { ui.search = t.value; const pos = t.selectionStart; render(); const s = app.querySelector('[data-ui="search"]'); s.focus(); s.setSelectionRange(pos, pos); }
    if (t.dataset.set === 'name') { S.settings.name = t.value.trim(); save(); clearTimeout(renameT); renameT = setTimeout(() => { if (cloud && cloudUser && S.settings.hid && S.settings.name) cloud.rename(S.settings.hid, S.settings.name).catch(() => {}); }, 1500); }
    if (t.id === 'chatIn') { t.style.height = 'auto'; t.style.height = Math.min(140, t.scrollHeight) + 'px'; }
  });
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.set === 'defaultAccountId') { S.settings.defaultAccountId = t.value; save(); }
    if (t.id === 'restoreFile' && t.files[0]) { restore(t.files[0]); t.value = ''; }
    // campos que mudam o formulário (conta de cartão mostra parcelas, etc.)
    if (sheetEl && sheetEl.contains(t) && ['accountId', 'method', 'date', 'installments', 'toAccountId', 'debtId', 'goalId'].includes(t.dataset.k) && ui.draft) { if (t.dataset.k === 'debtId' || t.dataset.k === 'goalId') { readForm(); formCtx.issues = formCtx.issues.filter((i) => i !== 'divida' && i !== 'meta'); normalizePlan(ui.draft); } refreshForm(); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.target.id === 'chatIn' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const v = e.target.value; e.target.value = ''; chatSend(v); }
    if (e.key === 'Escape' && sheetEl) closeSheet();
  });
  function openPeriod() {
    const c = ui.custom || { from: P.ymd(P.addDays(today(), -29)), to: todayStr() };
    openSheet(`<h3>Período personalizado <button class="iconbtn" data-act="close" aria-label="Fechar">${I.x}</button></h3><form id="perForm"><div class="grid2"><label class="f"><span>De</span><input class="inp" type="date" name="from" value="${c.from}" required></label><label class="f"><span>Até</span><input class="inp" type="date" name="to" value="${c.to}" required></label></div><button class="btn primary block">Aplicar</button></form>`);
    sheetEl.querySelector('#perForm').addEventListener('submit', (e) => {
      e.preventDefault();
      let from = e.target.from.value, to = e.target.to.value;
      if (from > to) [from, to] = [to, from];
      ui.custom = { from, to }; ui.period = 'custom'; closeSheet(); rerender();
    });
  }
  window.addEventListener('hashchange', () => { const v = location.hash.slice(1); if (VIEWS_OK.includes(v) && v !== ui.view) go(v); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); flush(); }
    else if (S && S.settings.lock && hiddenAt && Date.now() - hiddenAt > 60000) showLock();
    else if (S && hiddenAt && Date.now() - hiddenAt > 3600000) rerender(); // atualiza datas ao voltar
  });
  window.addEventListener('pagehide', flush);
  let resizeT;
  window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (!sheetEl && ['inicio', 'relatorios'].includes(ui.view)) rerender(); }, 200); });

  /* =========================================================
   * Início
   * ======================================================= */
  async function start() {
    S = migrate(await DB.get('state'));
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    const v = location.hash.slice(1);
    ui.view = VIEWS_OK.includes(v) ? v : 'inicio';
    render();
    if (S.settings.lock) showLock();
    const welcome = !S.settings.onboarded && !S.txs.length && !S.settings.hid;
    if (welcome) showWelcome();
    const fromIcon = new URLSearchParams(location.search).get('origem') === 'icone';
    if (fromIcon) history.replaceState(null, '', location.pathname + '#' + ui.view);
    if (fromIcon && !welcome && S.settings.quickStart && !S.settings.lock && ui.view !== 'assistente') openQuick();
    initCloud();
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      const hadController = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.register('sw.js').catch(() => {});
      let refreshing = !hadController; // na primeira instalação não há o que recarregar
      navigator.serviceWorker.addEventListener('controllerchange', () => { if (refreshing) return; refreshing = true; toast('Nova versão instalada.', { label: 'Recarregar', fn: () => location.reload() }); });
    }
  }
  function showWelcome() {
    const el = document.createElement('div'); el.id = 'welcome'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Boas-vindas');
    el.innerHTML = `<div class="top"><img src="mark-white.png" alt="Fluxo" style="height:44px;width:auto"><h1>Fale o que gastou.<br>O Fluxo cuida do resto.</h1><p>Controle financeiro da casa em uma frase, com voz, para você e quem divide as contas com você.</p></div>
      <ol><li><span>${I.mic}</span><span><b>Fale ou escreva</b><small>“Gastei 45 na padaria.” Valor, categoria e data saem da frase.</small></span></li>
      <li><span>${I.check}</span><span><b>Confira em um toque</b><small>O que ficou em dúvida aparece marcado. O resto já vem certo.</small></span></li>
      <li><span>${I.chart}</span><span><b>Veja para onde vai</b><small>Saldo, mês, categorias e quem gastou, da casa ou de cada um.</small></span></li></ol>
      <div class="acts"><button class="btn primary block" data-w="start">Começar</button><button class="btn block" style="background:transparent" data-w="login">Já tenho conta · entrar</button></div>`;
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-w]'); if (!b) return;
      S.settings.onboarded = true; save(); el.remove();
      if (b.dataset.w === 'login') { go('mais'); if (cloud) openAuth('in'); else toast('Configure a nuvem para entrar com sua conta.'); }
      else openQuick();
    });
    document.body.appendChild(el);
  }
  // exposto para testes automáticos
  window.__fluxo = { get state() { return S; }, submitPhrase, chatSend, go, flush, get engine() { return engine; } };
  start();
})();
