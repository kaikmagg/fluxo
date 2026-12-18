/*
 * Fluxo — planejamento: metas, dívidas, orçamento 50/30/20 e previsão de 3 meses.
 *
 * Regras de contabilidade:
 * - Pagamento de dívida e aporte/resgate de meta são TRANSFERÊNCIAS (não são
 *   receita nem despesa), como o pagamento de fatura. O dinheiro sai (ou entra)
 *   da conta, mas o gasto de verdade já foi contado quando aconteceu.
 * - No 50/30/20 eles entram nos 20% (investimentos e dívidas).
 */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const P = isNode ? require('./parser.js') : root.FluxoParser;
  const C = isNode ? require('./core.js') : root.FluxoCore;
  const { norm, ymd, parseYmd, addDays, daysInMonth, hasWord } = P;
  const { fmt, fmtDate } = C;

  /* ---------- grupos do 50/30/20 ---------- */
  const GROUPS = [
    { id: 'needs', name: 'Essenciais', hint: 'moradia, mercado, contas, transporte, saúde, educação' },
    { id: 'wants', name: 'Variáveis', hint: 'restaurantes, lazer, compras, assinaturas, viagens' },
    { id: 'save', name: 'Investimentos e dívidas', hint: 'aportes em metas, poupança e pagamento de dívidas' },
  ];
  const DEFAULT_GROUP = { 'out-mercado': 'needs', 'out-moradia': 'needs', 'out-transporte': 'needs', 'out-combustivel': 'needs', 'out-saude': 'needs', 'out-educacao': 'needs', 'out-contas': 'needs' };
  const groupOf = (cat) => (cat && cat.group) || (cat && DEFAULT_GROUP[cat.id]) || 'wants';
  const DEFAULT_BUDGET = { needs: 50, wants: 30, save: 20, fixedIncome: null };

  const ymOf = (d) => ymd(d).slice(0, 7);
  const monthRange = (y, m0) => ({ from: ymd(new Date(y, m0, 1)), to: ymd(new Date(y, m0 + 1, 0)) });
  const monthsBetweenYm = (a, b) => { const [ay, am] = a.split('-').map(Number); const [by, bm] = b.split('-').map(Number); return (by * 12 + bm) - (ay * 12 + am); };
  const MONTH_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const ymLabel = (k) => { const [y, m] = k.split('-').map(Number); return `${MONTH_SHORT[m - 1]}/${y}`; };

  /* ---------- dívidas ---------- */
  function debtStatus(st, debt) {
    const payments = (st.txs || []).filter((t) => t.debtId === debt.id && t.debtOp !== 'origem').sort((a, b) => b.date.localeCompare(a.date));
    const paid = payments.reduce((s, t) => s + t.amount, 0);
    const remaining = Math.max(0, (debt.total || 0) - paid);
    return { paid, remaining, pct: debt.total ? Math.min(100, (paid / debt.total) * 100) : 0, payments, done: remaining <= 0, over: Math.max(0, paid - (debt.total || 0)) };
  }
  const activeDebts = (st) => (st.debts || []).filter((d) => !debtStatus(st, d).done);

  const STOPW = new Set(['que', 'com', 'para', 'pra', 'pro', 'dos', 'das', 'meu', 'minha', 'uma', 'por', 'pelo', 'pela']);
  const GENERIC = new Set(['emprestimo', 'divida', 'parcela', 'acordo', 'financiamento', 'credito', 'conta', 'cartao']);
  const wordsOf = (...xs) => [...new Set(xs.filter(Boolean).join(' ').split(/[\s,;]+/).map(norm).filter((w) => w.length >= 3 && !STOPW.has(w)))];
  const DEBT_TRIGGER = /\b(divida|emprestimo|emprestado|parcela|quitei|quitar|quitacao|devolvi|devolver|abati|abater|acerto|devo|deve|devendo|paguei|pagou|pagamento|recebi|financiamento|acordo)\b/;

  // Reconhece a dívida citada na frase ("paguei 50 do empréstimo Diego")
  function matchDebt(st, text) {
    const n = norm(text);
    let best = null, bs = 0, tie = false;
    for (const d of activeDebts(st)) {
      const person = wordsOf(d.person);
      let s = 0;
      for (const w of wordsOf(d.name, d.person, d.keywords)) {
        if (!hasWord(n, w)) continue;
        s += GENERIC.has(w) ? 0.5 : person.includes(w) ? 2 : 1.5;
      }
      if (s > bs) { best = d; bs = s; tie = false; } else if (s === bs && s > 0) tie = true;
    }
    if (!best || bs < 1.5) return null;
    if (!DEBT_TRIGGER.test(n) && bs < 3) return null;
    return { debt: best, ambiguous: tie };
  }

  /* ---------- metas ---------- */
  function goalStatus(st, g, today = new Date()) {
    const ops = (st.txs || []).filter((t) => t.goalId === g.id).sort((a, b) => b.date.localeCompare(a.date));
    let saved = g.initial || 0;
    for (const t of ops) saved += t.goalOp === 'resgate' ? -t.amount : t.amount;
    const remaining = Math.max(0, (g.target || 0) - saved);
    let monthsLeft = null, perMonth = null, late = false;
    if (g.deadline) {
      monthsLeft = monthsBetweenYm(ymOf(today), g.deadline) + 1;
      if (monthsLeft < 1) { late = remaining > 0; monthsLeft = 1; }
      perMonth = Math.ceil(remaining / monthsLeft);
    }
    // ritmo: média de aportes líquidos dos últimos 3 meses
    // conta só os meses desde o primeiro aporte (no máximo 3), para não diluir uma meta nova
    const first = ops.length ? ops[ops.length - 1].date : null;
    const span = first ? Math.min(3, Math.max(1, monthsBetweenYm(first.slice(0, 7), ymOf(today)) + 1)) : 3;
    const since = ymd(new Date(today.getFullYear(), today.getMonth() - span + 1, 1));
    const recent = ops.filter((t) => t.date >= since).reduce((s, t) => s + (t.goalOp === 'resgate' ? -t.amount : t.amount), 0);
    const pace = Math.round(recent / span);
    let eta = null;
    if (remaining > 0 && pace > 0) { const k = Math.ceil(remaining / pace); eta = ymOf(new Date(today.getFullYear(), today.getMonth() + k, 1)); }
    return { saved, remaining, pct: g.target ? Math.max(0, Math.min(100, (saved / g.target) * 100)) : 0, monthsLeft, perMonth, late, done: remaining <= 0, ops, pace, eta };
  }
  const GOAL_IN = /\b(guardei|guardar|guarda|reservei|reservar|juntei|juntar|poupei|poupar|apliquei|aplicar|depositei|aporte|aportei|separei|investi)\b/;
  const GOAL_OUT = /\b(resgatei|resgatar|resgate|tirei|retirei|usei|saquei)\b/;
  function matchGoal(st, text) {
    const n = norm(text);
    const out = GOAL_OUT.test(n), inn = GOAL_IN.test(n);
    if (!out && !inn && !/\bmeta\b/.test(n)) return null;
    let best = null, bs = 0, tie = false;
    for (const g of st.goals || []) {
      let s = 0;
      for (const w of wordsOf(g.name, g.keywords)) if (w !== 'meta' && hasWord(n, w)) s += 1;
      if (s > bs) { best = g; bs = s; tie = false; } else if (s === bs && s > 0) tie = true;
    }
    if (!best) return null;
    return { goal: best, op: out ? 'resgate' : 'aporte', ambiguous: tie };
  }

  /* ---------- reconhecimento na frase ---------- */
  // Ajusta o resultado do interpretador quando a frase fala de uma dívida ou de uma meta
  function applyPlans(r, text, st) {
    const n = norm(text);
    const def = (st.accounts || []).find((a) => a.id === (st.settings || {}).defaultAccountId && a.type !== 'credito') || (st.accounts || []).find((a) => a.type !== 'credito' && !a.archived);
    const cashAcc = (id) => { const a = (st.accounts || []).find((x) => x.id === id); return a && a.type !== 'credito' ? a.id : def && def.id; };
    const dm = matchDebt(st, text);
    if (dm) {
      const d = dm.debt, s = debtStatus(st, d);
      const res = { ...r, kind: 'transfer', debtId: d.id, debtOp: 'pagamento', goalId: null, categoryId: null, desc: d.name, party: d.person || '', installments: null, method: r.method || 'pix' };
      if (res.amount == null && /\b(quit|tudo|total|restante|integral|inteir|saldo)/.test(n)) res.amount = s.remaining;
      const fromRemaining = res.amount != null && r.amount == null;
      if (d.direction === 'me_devem') { res.toAccountId = cashAcc(r.toAccountId || r.accountId); res.accountId = null; }
      else { res.accountId = cashAcc(r.accountId); res.toAccountId = null; }
      res.issues = (r.issues || []).filter((i) => !['categoria', 'tipo', 'cartao'].includes(i) && !(fromRemaining && i === 'valor'));
      if (dm.ambiguous) res.issues.push('divida');
      if (res.amount == null && !res.issues.includes('valor')) res.issues.push('valor');
      res.needsReview = res.issues.some((i) => ['valor', 'data', 'divida'].includes(i));
      return res;
    }
    const gm = matchGoal(st, text);
    if (gm) {
      const g = gm.goal;
      const res = { ...r, kind: 'transfer', goalId: g.id, goalOp: gm.op, debtId: null, categoryId: null, desc: (gm.op === 'resgate' ? 'Resgate · ' : '') + g.name, party: '', installments: null, method: r.method || 'transferencia' };
      const own = cashAcc(r.accountId);
      if (gm.op === 'aporte') { res.accountId = own; res.toAccountId = g.accountId || null; }
      else { res.accountId = g.accountId || null; res.toAccountId = cashAcc(r.toAccountId && r.toAccountId !== g.accountId ? r.toAccountId : null); }
      res.issues = (r.issues || []).filter((i) => !['categoria', 'tipo', 'cartao'].includes(i));
      if (gm.ambiguous) res.issues.push('meta');
      res.needsReview = res.issues.some((i) => ['valor', 'data', 'meta'].includes(i));
      return res;
    }
    return r;
  }

  /* ---------- orçamento 50/30/20 ---------- */
  function budget(st, today = new Date(), ym = null) {
    const t = new Date(today); t.setHours(12, 0, 0, 0);
    const [y, m0] = ym ? [Number(ym.slice(0, 4)), Number(ym.slice(5)) - 1] : [t.getFullYear(), t.getMonth()];
    const R = monthRange(y, m0);
    const cfg = { ...DEFAULT_BUDGET, ...(st.budget || {}) };
    const txs = C.realized(st, R.from, R.to, t);
    const received = C.totals(txs).in;
    const lim = ymd(t) < R.to ? ymd(t) : R.to;
    const expected = C.recurringDue(st, ymd(addDays(parseYmd(lim), 1)), R.to).filter((x) => x.kind === 'in').reduce((s, x) => s + x.amount, 0);
    const base = cfg.fixedIncome || (received + expected);
    const catOf = (id) => (st.categories || []).find((c) => c.id === id);
    const acc = (id) => (st.accounts || []).find((a) => a.id === id);
    const spent = { needs: 0, wants: 0, save: 0 };
    const byCat = {};
    for (const x of txs) {
      if (x.kind === 'out') { const g = groupOf(catOf(x.categoryId)); spent[g] += x.amount; byCat[x.categoryId] = (byCat[x.categoryId] || 0) + x.amount; }
      else if (x.kind === 'transfer') {
        if (x.goalId) spent.save += x.goalOp === 'resgate' ? -x.amount : x.amount;
        else if (x.debtId && x.debtOp !== 'origem' && x.accountId) spent.save += x.amount; // pagamento de dívida que você deve
        else { const to = acc(x.toAccountId), from = acc(x.accountId); if (to && ['poupanca', 'investimento'].includes(to.type) && from && !['poupanca', 'investimento', 'credito'].includes(from.type)) spent.save += x.amount; }
      }
    }
    spent.save = Math.max(0, spent.save);
    // sugestão por categoria: divide o limite do grupo pelo peso de cada categoria nos últimos 3 meses
    const hist = {};
    for (let i = 1; i <= 3; i++) { const r3 = monthRange(y, m0 - i); for (const x of C.realized(st, r3.from, r3.to, t)) if (x.kind === 'out') hist[x.categoryId] = (hist[x.categoryId] || 0) + x.amount; }
    const groups = GROUPS.map((g) => {
      const limit = Math.round((base * cfg[g.id]) / 100);
      const used = spent[g.id];
      const cats = g.id === 'save' ? [] : (st.categories || []).filter((c) => c.kind === 'out' && groupOf(c) === g.id);
      const w = cats.map((c) => (hist[c.id] || 0) + (byCat[c.id] || 0));
      const sw = w.reduce((a, b) => a + b, 0);
      const items = cats.map((c, i) => ({ id: c.id, name: c.name, color: c.color, spent: byCat[c.id] || 0, suggested: Math.round(sw ? (limit * w[i]) / sw : limit / (cats.length || 1)) }))
        .filter((it) => it.spent || it.suggested).sort((a, b) => b.suggested - a.suggested || b.spent - a.spent);
      const pct = limit ? (used / limit) * 100 : 0;
      const state = g.id === 'save' ? (pct >= 100 ? 'ok' : 'abaixo') : pct > 100 ? 'estourou' : pct >= 80 ? 'atencao' : 'ok';
      return { ...g, percent: cfg[g.id], limit, used, pct, state, items };
    });
    return { from: R.from, to: R.to, ym: R.from.slice(0, 7), base, received, expected, fixed: !!cfg.fixedIncome, cfg, groups };
  }

  /* ---------- previsão de 3 meses ---------- */
  function variableAverage(st, today) {
    const t = new Date(today); t.setHours(12, 0, 0, 0);
    let sum = 0, months = 0;
    for (let i = 1; i <= 3; i++) {
      const r = monthRange(t.getFullYear(), t.getMonth() - i);
      const txs = C.realized(st, r.from, r.to, t).filter((x) => x.kind === 'out' && !x.recurringId && !x.installment);
      if ((st.txs || []).some((x) => x.date <= r.to) || txs.length) months++;
      sum += txs.reduce((s, x) => s + x.amount, 0);
    }
    return months ? Math.round(sum / months) : 0;
  }
  function forecast(st, today = new Date(), n = 3) {
    const t = new Date(today); t.setHours(12, 0, 0, 0);
    const ts = ymd(t);
    const varAvg = variableAverage(st, t);
    const sp = C.spendable(st, t);
    const out = [];
    // mês atual: saldo de hoje + o que ainda entra − compromissos − dia a dia proporcional
    const dimNow = daysInMonth(t.getFullYear(), t.getMonth());
    const varNow = Math.round((varAvg * sp.daysLeft) / dimNow);
    const planned = {};
    const debtNow = debtInstallments(st, ymd(addDays(t, 1)), sp.end, planned);
    let bal = sp.available - varNow - debtNow;
    out.push({ ym: ts.slice(0, 7), label: ymLabel(ts.slice(0, 7)), start: sp.cash, ins: sp.pendIn, outs: sp.pendOut + varNow + debtNow, fixed: sp.pendOut, variable: varNow, debts: debtNow, end: bal, current: true });
    for (let i = 1; i <= n; i++) {
      const R = monthRange(t.getFullYear(), t.getMonth() + i);
      const rec = C.recurringDue(st, R.from, R.to);
      const ins = rec.filter((x) => x.kind === 'in').reduce((s, x) => s + x.amount, 0) + (st.txs || []).filter((x) => x.kind === 'in' && x.date >= R.from && x.date <= R.to).reduce((s, x) => s + x.amount, 0);
      let fixed = 0;
      for (const x of rec) if (x.kind === 'out') fixed += x.amount; // recorrentes (no cartão, entram pela fatura do mês)
      for (const x of st.txs || []) { const a = (st.accounts || []).find((q) => q.id === x.accountId); if (x.kind === 'out' && x.date >= R.from && x.date <= R.to && a && a.type !== 'credito') fixed += x.amount; }
      for (const card of (st.accounts || []).filter((a) => a.type === 'credito' && !a.archived)) for (const f of C.cardFaturas(st, card, t).list) if (f.remaining > 0 && f.due >= R.from && f.due <= R.to) fixed += f.remaining;
      const debts = debtInstallments(st, R.from, R.to, planned);
      const start = bal;
      bal = bal + ins - fixed - varAvg - debts;
      out.push({ ym: R.from.slice(0, 7), label: ymLabel(R.from.slice(0, 7)), start, ins, outs: fixed + varAvg + debts, fixed, variable: varAvg, debts, end: bal });
    }
    const low = out.reduce((a, b) => (b.end < a.end ? b : a), out[0]);
    return { months: out, varAvg, low, negative: out.some((m) => m.end < 0) };
  }
  // Parcelas planejadas de dívidas (quando a dívida tem valor de parcela e dia)
  function debtInstallments(st, from, to, planned = {}) {
    let s = 0;
    for (const d of activeDebts(st)) {
      if (!d.installment || d.direction === 'me_devem') continue;
      const rem = debtStatus(st, d).remaining;
      const [fy, fm] = from.split('-').map(Number), [ty, tm] = to.split('-').map(Number);
      let left = rem - (planned[d.id] || 0);
      for (let y = fy, m = fm; y < ty || (y === ty && m <= tm); m === 12 ? (y++, m = 1) : m++) {
        const day = `${y}-${String(m).padStart(2, '0')}-${String(Math.min(d.installmentDay || 10, daysInMonth(y, m - 1))).padStart(2, '0')}`;
        if (day < from || day > to) continue;
        const paidThisMonth = debtStatus(st, d).payments.some((p) => p.date.slice(0, 7) === day.slice(0, 7));
        if (paidThisMonth) continue;
        const v = Math.max(0, Math.min(d.installment, left)); s += v; left -= v; planned[d.id] = (planned[d.id] || 0) + v;
      }
    }
    return s;
  }

  // Lista as próximas parcelas de dívidas que você deve (para a tela inicial)
  function upcomingDebtInstallments(st, from, to) {
    const out = [];
    for (const d of activeDebts(st)) {
      if (!d.installment || d.direction === 'me_devem') continue;
      const s = debtStatus(st, d);
      let left = s.remaining;
      const [fy, fm] = from.split('-').map(Number), [ty, tm] = to.split('-').map(Number);
      for (let y = fy, m = fm; (y < ty || (y === ty && m <= tm)) && left > 0; m === 12 ? (y++, m = 1) : m++) {
        const day = `${y}-${String(m).padStart(2, '0')}-${String(Math.min(d.installmentDay || 10, daysInMonth(y, m - 1))).padStart(2, '0')}`;
        if (day < from || day > to) continue;
        if (s.payments.some((p) => p.date.slice(0, 7) === day.slice(0, 7))) continue;
        const v = Math.min(d.installment, left); left -= v;
        out.push({ id: d.id, name: d.name || d.person || 'Dívida', person: d.person, date: day, amount: v });
      }
    }
    return out;
  }

  /* ---------- perguntas ao assistente ---------- */
  function answer(question, st, today = new Date()) {
    const n = norm(question).replace(/[?!.]/g, ' ').replace(/\s+/g, ' ').trim();
    const has = (re) => re.test(n);
    // dívidas
    if (has(/\b(divida|dividas|emprestimo|devo|deve|devendo|quitar|quitei|credor)\b/)) {
      const ds = st.debts || [];
      if (!ds.length) return { text: 'Você ainda não cadastrou nenhuma dívida. Vá em Finanças › Dívidas › Adicionar.' };
      const m = matchDebt(st, question + ' divida');
      if (m && !has(/\b(todas|total|quanto devo|minhas dividas)\b/)) {
        const s = debtStatus(st, m.debt);
        const dir = m.debt.direction === 'me_devem';
        return { text: s.done ? `${m.debt.name} está quitada: ${fmt(s.paid)} ${dir ? 'recebidos' : 'pagos'} de ${fmt(m.debt.total)}.` : `${m.debt.name}: ${dir ? 'falta receber' : 'faltam'} ${fmt(s.remaining)} de ${fmt(m.debt.total)} (${Math.round(s.pct)}% ${dir ? 'recebido' : 'pago'}).`, rows: s.payments.slice(0, 5).map((p) => ({ label: `${fmtDate(p.date)} · ${dir ? 'recebido' : 'pago'}`, value: fmt(p.amount) })) };
      }
      const owe = ds.filter((d) => d.direction !== 'me_devem'), owed = ds.filter((d) => d.direction === 'me_devem');
      const sum = (a) => a.reduce((s, d) => s + debtStatus(st, d).remaining, 0);
      return { text: `Você deve ${fmt(sum(owe))} no total${owed.length ? ` e tem ${fmt(sum(owed))} a receber` : ''}.`, rows: ds.map((d) => { const s = debtStatus(st, d); return { label: d.name, value: s.done ? 'quitada' : fmt(s.remaining), note: `${Math.round(s.pct)}%` }; }) };
    }
    // metas
    if (has(/\b(meta|metas|objetivo|objetivos|guardar|guardei|juntar)\b/)) {
      const gs = st.goals || [];
      if (!gs.length) return { text: 'Você ainda não tem metas. Vá em Finanças › Metas › Adicionar.' };
      const m = matchGoal(st, question + ' meta');
      const list = m ? [m.goal] : gs;
      return { text: m ? `Meta ${m.goal.name}:` : `Você tem ${gs.length} meta${gs.length > 1 ? 's' : ''}:`, rows: list.map((g) => { const s = goalStatus(st, g, today); return { label: g.name, value: `${fmt(s.saved)} de ${fmt(g.target)}`, note: s.done ? 'concluída' : s.perMonth ? `guardar ${fmt(s.perMonth)}/mês` : `${Math.round(s.pct)}%` }; }) };
    }
    // previsão
    if (has(/\b(previsao|prever|proximos meses|vai sobrar|como vai estar|vou ter|saldo em|futuro)\b/)) {
      const f = forecast(st, today, 3);
      const last = f.months[f.months.length - 1];
      return { text: `Pela previsão, seu saldo disponível fica em ${fmt(last.end)} no fim de ${last.label}.${f.negative ? ` Atenção: em ${f.low.label} ele fica negativo (${fmt(f.low.end)}).` : ''} Considerei recorrentes, faturas, parcelas de dívidas e ${fmt(f.varAvg)} por mês de gastos do dia a dia (média dos últimos 3 meses).`, rows: f.months.map((mm) => ({ label: mm.label + (mm.current ? ' (resto do mês)' : ''), value: fmt(mm.end), note: `+${fmt(mm.ins)} −${fmt(mm.outs)}` })) };
    }
    // orçamento
    if (has(/\b(orcamento|50 30 20|503020|50\/30\/20|essenciais|variaveis|limite)\b/)) {
      const b = budget(st, today);
      return { text: `Orçamento de ${ymLabel(b.ym)} sobre renda de ${fmt(b.base)}:`, rows: b.groups.map((g) => ({ label: `${g.name} (${g.percent}%)`, value: `${fmt(g.used)} de ${fmt(g.limit)}`, note: g.state === 'estourou' ? 'acima do limite' : g.state === 'atencao' ? 'perto do limite' : g.id === 'save' && g.state === 'abaixo' ? 'abaixo da meta' : 'ok' })) };
    }
    return null;
  }

  const api = { GROUPS, groupOf, DEFAULT_BUDGET, debtStatus, activeDebts, matchDebt, goalStatus, matchGoal, applyPlans, budget, forecast, variableAverage, debtInstallments, upcomingDebtInstallments, answer, ymLabel };
  if (isNode) module.exports = api; else root.FluxoPlans = api;
})(typeof self !== 'undefined' ? self : this);
