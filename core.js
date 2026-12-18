/*
 * Fluxo — regras financeiras e assistente de perguntas.
 *
 * Tudo aqui é cálculo puro sobre os dados guardados no aparelho:
 * saldos, faturas de cartão, recorrências, relatórios, exportações e
 * as respostas do assistente. Nada é inventado: se não houver dados,
 * as respostas dizem isso.
 */
(function (root) {
  'use strict';
  const P = (typeof module !== 'undefined' && module.exports) ? require('./parser.js') : root.FluxoParser;
  const { norm, ymd, parseYmd, addDays, daysInMonth, MONTHS } = P;

  /* ---------- formatação ---------- */

  const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const fmt = (c) => BRL.format((c || 0) / 100).replace(/ /g, ' ');
  const fmtSigned = (c) => (c > 0 ? '+' : c < 0 ? '−' : '') + fmt(Math.abs(c));
  const MONTH_NAMES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const MON = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const fmtDate = (s) => { const d = parseYmd(s); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const fmtDateLong = (s) => { const d = parseYmd(s); return `${d.getDate()} de ${MONTH_NAMES[d.getMonth()]}`; };
  const ym = (s) => s.slice(0, 7);
  const ymOf = (y, m0) => { const d = new Date(y, m0, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const monthLabel = (k) => { const [y, m] = k.split('-').map(Number); return `${MONTH_NAMES[m - 1]} de ${y}`; };
  const rangeLabel = (r) => r.from === r.to ? fmtDateLong(r.from) : `${fmtDate(r.from)} a ${fmtDate(r.to)}`;

  /* ---------- períodos ---------- */

  function startOfWeek(d) { const x = new Date(d); const wd = (x.getDay() + 6) % 7; return addDays(x, -wd); } // segunda-feira
  function periodRange(key, today, custom) {
    const t = new Date(today); t.setHours(12, 0, 0, 0);
    const y = t.getFullYear(), m = t.getMonth();
    switch (key) {
      case 'hoje': return { key, from: ymd(t), to: ymd(t), label: 'Hoje' };
      case 'semana': { const s = startOfWeek(t); return { key, from: ymd(s), to: ymd(addDays(s, 6)), label: 'Esta semana' }; }
      case 'mesAnterior': return { key, from: ymd(new Date(y, m - 1, 1)), to: ymd(new Date(y, m, 0)), label: cap(MONTH_NAMES[(m + 11) % 12]) };
      case 'custom': return { key, from: custom.from, to: custom.to, label: `${fmtDate(custom.from)} – ${fmtDate(custom.to)}` };
      case 'mes': default: return { key: 'mes', from: ymd(new Date(y, m, 1)), to: ymd(new Date(y, m + 1, 0)), label: cap(MONTH_NAMES[m]) };
    }
  }
  // Período anterior de mesmo tamanho (mês fechado quando o período é um mês)
  function previousRange(r) {
    const f = parseYmd(r.from), t = parseYmd(r.to);
    if (f.getDate() === 1 && addDays(t, 1).getDate() === 1) {
      return { from: ymd(new Date(f.getFullYear(), f.getMonth() - 1, 1)), to: ymd(new Date(f.getFullYear(), f.getMonth(), 0)) };
    }
    const days = Math.round((t - f) / 864e5) + 1;
    return { from: ymd(addDays(f, -days)), to: ymd(addDays(f, -1)) };
  }
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

  /* ---------- lançamentos e saldos ---------- */

  const isCash = (a) => a && a.type !== 'credito';
  const accById = (st, id) => st.accounts.find((a) => a.id === id);
  const catById = (st, id) => st.categories.find((c) => c.id === id);
  const catName = (st, id) => (catById(st, id) || {}).name || 'Sem categoria';

  // Lançamentos já realizados (data até hoje) dentro do período
  function realized(st, from, to, today) {
    const lim = today ? ymd(today) : '9999-12-31';
    return st.txs.filter((t) => t.date >= from && t.date <= to && t.date <= lim);
  }
  function totals(txs) {
    let inc = 0, out = 0;
    for (const t of txs) { if (t.kind === 'in') inc += t.amount; else if (t.kind === 'out') out += t.amount; }
    return { in: inc, out, net: inc - out };
  }
  function byCategory(st, txs, kind) {
    const m = new Map();
    for (const t of txs) if (t.kind === kind) m.set(t.categoryId, (m.get(t.categoryId) || 0) + t.amount);
    return [...m.entries()].map(([id, v]) => ({ id, name: catName(st, id), color: (catById(st, id) || {}).color || '#868e96', value: v })).sort((a, b) => b.value - a.value);
  }
  function byParty(txs, kind) {
    const m = new Map();
    for (const t of txs) if (t.kind === kind) { const k = t.party || t.desc || '—'; m.set(k, (m.get(k) || 0) + t.amount); }
    return [...m.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
  }

  // Efeito de um lançamento sobre uma conta (centavos)
  function effect(t, accId) {
    if (t.kind === 'in' && t.accountId === accId) return t.amount;
    if (t.kind === 'out' && t.accountId === accId) return -t.amount;
    if (t.kind === 'transfer') { if (t.accountId === accId) return -t.amount; if (t.toAccountId === accId) return t.amount; }
    return 0;
  }
  function accountBalance(st, acc, upTo) {
    let b = acc.initialBalance || 0;
    for (const t of st.txs) if (!upTo || t.date <= upTo) b += effect(t, acc.id);
    return b;
  }
  // Saldo disponível = soma das contas que não são cartão de crédito
  function cashBalance(st, upTo) {
    return st.accounts.filter((a) => isCash(a) && !a.archived).reduce((s, a) => s + accountBalance(st, a, upTo), 0);
  }
  // Evolução diária do saldo disponível
  function balanceSeries(st, from, to) {
    const cashIds = new Set(st.accounts.filter(isCash).map((a) => a.id));
    let b = st.accounts.filter(isCash).reduce((s, a) => s + (a.initialBalance || 0), 0);
    const daily = new Map();
    for (const t of st.txs) {
      let e = 0;
      if (t.kind === 'in' && cashIds.has(t.accountId)) e = t.amount;
      else if (t.kind === 'out' && cashIds.has(t.accountId)) e = -t.amount;
      else if (t.kind === 'transfer') e = (cashIds.has(t.toAccountId) ? t.amount : 0) - (cashIds.has(t.accountId) ? t.amount : 0);
      if (!e) continue;
      if (t.date < from) b += e; else daily.set(t.date, (daily.get(t.date) || 0) + e);
    }
    const out = [];
    for (let d = parseYmd(from); ymd(d) <= to; d = addDays(d, 1)) { b += daily.get(ymd(d)) || 0; out.push({ date: ymd(d), value: b }); }
    return out;
  }

  /* ---------- cartão de crédito ---------- */

  // Fatura à qual uma compra pertence, pelo dia de fechamento e vencimento do cartão
  function faturaOf(card, dateStr) {
    const d = parseYmd(dateStr);
    const C = card.closingDay || 1, D = card.dueDay || 10;
    let y = d.getFullYear(), m = d.getMonth();
    if (d.getDate() > Math.min(C, daysInMonth(y, m))) { m += 1; if (m > 11) { m = 0; y += 1; } }
    const closing = new Date(y, m, Math.min(C, daysInMonth(y, m)));
    let dy = y, dm = D > C ? m : m + 1;
    if (dm > 11) { dm = 0; dy += 1; }
    const due = new Date(dy, dm, Math.min(D, daysInMonth(dy, dm)));
    return { closing: ymd(closing), due: ymd(due) };
  }
  // Faturas do cartão: compras agrupadas por vencimento, pagamentos abatidos da mais antiga
  function cardFaturas(st, card, today) {
    const tday = ymd(today);
    const map = new Map();
    let payments = 0;
    for (const t of st.txs) {
      if (t.kind === 'transfer' && t.toAccountId === card.id) { payments += t.amount; continue; }
      if (t.kind === 'transfer' && t.accountId === card.id) { payments -= t.amount; continue; }
      if (t.accountId !== card.id || t.kind === 'transfer') continue;
      const f = faturaOf(card, t.date);
      if (!map.has(f.due)) map.set(f.due, { ...f, total: 0, items: [] });
      const fx = map.get(f.due);
      fx.total += t.kind === 'out' ? t.amount : -t.amount;
      fx.items.push(t);
    }
    // saldo inicial negativo do cartão = fatura anterior em aberto
    if (card.initialBalance && card.initialBalance < 0) {
      const f = faturaOf(card, ymd(addDays(today, -31)));
      if (!map.has(f.due)) map.set(f.due, { ...f, total: 0, items: [] });
      map.get(f.due).total += -card.initialBalance;
    }
    const list = [...map.values()].sort((a, b) => a.due.localeCompare(b.due));
    let left = payments;
    for (const f of list) {
      f.paid = Math.max(0, Math.min(f.total, left));
      left -= f.paid;
      f.remaining = f.total - f.paid;
      f.status = f.remaining <= 0 ? 'paga' : f.closing >= tday ? 'aberta' : f.due < tday ? 'vencida' : 'fechada';
    }
    const debt = list.reduce((s, f) => s + f.remaining, 0);
    const current = list.find((f) => f.status === 'aberta') || null;
    const next = list.find((f) => f.remaining > 0) || null;
    return { list, debt, current, next, overpaid: Math.max(0, left) };
  }

  /* ---------- recorrências e compromissos ---------- */

  function monthsBetween(fromYm, toYm) {
    const out = [];
    let [y, m] = fromYm.split('-').map(Number);
    const [ty, tm] = toYm.split('-').map(Number);
    while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } }
    return out;
  }
  // Ocorrências previstas (ainda não registradas) de recorrências no período
  function recurringDue(st, from, to) {
    const out = [];
    for (const r of st.recurring || []) {
      if (r.active === false) continue;
      const startYm = r.start || ym(from);
      for (const k of monthsBetween(startYm > ym(from) ? startYm : ym(from), ym(to))) {
        if (r.end && k > r.end) break;
        const [y, m] = k.split('-').map(Number);
        const date = `${k}-${String(Math.min(r.day || 1, daysInMonth(y, m - 1))).padStart(2, '0')}`;
        if (date < from || date > to) continue;
        if (st.txs.some((t) => t.recurringId === r.id && t.refMonth === k)) continue;
        out.push({ type: 'recorrente', id: r.id + ':' + k, recurringId: r.id, refMonth: k, date, kind: r.kind, amount: r.amount, desc: r.desc, party: r.party || '', categoryId: r.categoryId, accountId: r.accountId, method: r.method });
      }
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }
  // Compromissos: recorrências não registradas, lançamentos agendados e faturas a vencer
  function commitments(st, today, days = 45) {
    const t = ymd(today);
    const back = ymd(addDays(today, -40));
    const end = ymd(addDays(today, days));
    const items = recurringDue(st, back, end).map((x) => ({ ...x, overdue: x.date < t }));
    for (const x of st.txs) if (x.date > t && x.date <= end && !(accById(st, x.accountId) || {}).type?.startsWith('credito')) {
      if (x.kind !== 'transfer') items.push({ type: 'agendado', id: x.id, date: x.date, kind: x.kind, amount: x.amount, desc: x.desc, categoryId: x.categoryId, accountId: x.accountId, overdue: false });
    }
    for (const card of st.accounts.filter((a) => a.type === 'credito' && !a.archived)) {
      const cf = cardFaturas(st, card, today);
      for (const f of cf.list) if (f.remaining > 0 && f.due <= end) {
        items.push({ type: 'fatura', id: card.id + ':' + f.due, date: f.due, kind: 'out', amount: f.remaining, desc: `Fatura ${card.name}`, accountId: card.id, cardId: card.id, status: f.status, overdue: f.due < t });
      }
    }
    return items.sort((a, b) => a.date.localeCompare(b.date));
  }
  // Quanto dá para gastar até o fim do mês mantendo os compromissos já conhecidos
  function spendable(st, today) {
    const t = ymd(today);
    const end = ymd(new Date(today.getFullYear(), today.getMonth() + 1, 0));
    const cash = cashBalance(st, t);
    let pendOut = 0, pendIn = 0;
    const parts = [];
    const monthStart = ymd(new Date(today.getFullYear(), today.getMonth(), 1));
    for (const x of commitments(st, today, 62)) {
      if (x.date > end) continue;
      if (x.type === 'recorrente' && x.date < monthStart) continue;
      const acc = accById(st, x.accountId);
      if (x.type === 'recorrente' && acc && acc.type === 'credito') { // vai para a fatura
        const due = faturaOf(acc, x.date).due;
        if (due > end || due < t) continue;
      }
      if (x.kind === 'in') pendIn += x.amount; else pendOut += x.amount;
      parts.push(x);
    }
    const available = cash - pendOut + pendIn;
    const daysLeft = Math.round((parseYmd(end) - parseYmd(t)) / 864e5) + 1;
    return { cash, pendOut, pendIn, available, daysLeft, perDay: Math.floor(available / daysLeft), parts, end };
  }

  /* ---------- relatório ---------- */

  function report(st, from, to, today) {
    const txs = realized(st, from, to, today);
    const tot = totals(txs);
    const outs = txs.filter((t) => t.kind === 'out').sort((a, b) => b.amount - a.amount);
    const prev = previousRange({ from, to });
    const ptot = totals(realized(st, prev.from, prev.to, today));
    // últimos 6 meses
    const last = parseYmd(to);
    const months = [];
    for (let i = 5; i >= 0; i--) {
      const s = new Date(last.getFullYear(), last.getMonth() - i, 1), e = new Date(last.getFullYear(), last.getMonth() - i + 1, 0);
      const tt = totals(realized(st, ymd(s), ymd(e), today));
      months.push({ key: ymd(s).slice(0, 7), label: MON[s.getMonth()], ...tt, balance: cashBalance(st, ymd(e) < ymd(today) ? ymd(e) : ymd(today)) });
    }
    return {
      from, to, txs, ...tot,
      committed: tot.in ? Math.round((tot.out / tot.in) * 1000) / 10 : null,
      categories: byCategory(st, txs, 'out'),
      incomeCats: byCategory(st, txs, 'in'),
      sources: byParty(txs, 'in'),
      biggest: outs.slice(0, 5),
      prev: { ...prev, ...ptot },
      months,
      endBalance: cashBalance(st, to < ymd(today) ? to : ymd(today)),
      count: txs.length,
    };
  }

  /* ---------- exportações ---------- */

  const METHOD_LABEL = { pix: 'Pix', credito: 'Cartão de crédito', debito: 'Cartão de débito', dinheiro: 'Dinheiro', transferencia: 'Transferência', boleto: 'Boleto' };
  const KIND_LABEL = { in: 'Entrada', out: 'Saída', transfer: 'Transferência' };
  function toCSV(st, txs) {
    const esc = (v) => { const s = String(v == null ? '' : v); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const head = ['Data', 'Tipo', 'Valor', 'Descrição', 'Cliente/Estabelecimento', 'Categoria', 'Forma', 'Conta', 'Conta destino', 'Parcela', 'Frase original'];
    const rows = txs.slice().sort((a, b) => a.date.localeCompare(b.date)).map((t) => [
      fmtDate(t.date) + '/' + t.date.slice(0, 4), KIND_LABEL[t.kind], ((t.kind === 'out' ? -1 : 1) * t.amount / 100).toFixed(2).replace('.', ','),
      t.desc, t.party, t.kind === 'transfer' ? '' : catName(st, t.categoryId), METHOD_LABEL[t.method] || '', (accById(st, t.accountId) || {}).name || '',
      (accById(st, t.toAccountId) || {}).name || '', t.installment ? `${t.installment.n}/${t.installment.total}` : '', t.text || '',
    ]);
    return '﻿' + [head, ...rows].map((r) => r.map(esc).join(';')).join('\r\n');
  }
  // Arquivo de calendário (.ics) com lembretes das contas recorrentes
  function toICS(st) {
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Fluxo//PT-BR', 'CALSCALE:GREGORIAN'];
    const now = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    for (const r of (st.recurring || []).filter((x) => x.active !== false)) {
      const start = (r.start || ymd(new Date()).slice(0, 7)) + '-' + String(Math.min(r.day || 1, 28)).padStart(2, '0');
      const byday = (r.day || 1) > 28 ? '-1' : String(r.day || 1);
      lines.push('BEGIN:VEVENT', `UID:${r.id}@fluxo`, `DTSTAMP:${now}`, `DTSTART;VALUE=DATE:${start.replace(/-/g, '')}`,
        `RRULE:FREQ=MONTHLY;BYMONTHDAY=${byday}${r.end ? ';UNTIL=' + r.end.replace('-', '') + '28' : ''}`,
        `SUMMARY:${(r.kind === 'in' ? 'Receber: ' : 'Pagar: ') + r.desc} (${fmt(r.amount)})`,
        'BEGIN:VALARM', 'TRIGGER:-PT15H', 'ACTION:DISPLAY', `DESCRIPTION:${r.desc} vence amanhã`, 'END:VALARM', 'END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    return lines.join('\r\n');
  }

  /* ---------- assistente ---------- */

  const NUMW = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12 };

  // Reconhece o período citado na pergunta
  function questionPeriod(n, today) {
    const t = new Date(today); t.setHours(12, 0, 0, 0);
    const y = t.getFullYear(), m = t.getMonth();
    const R = (from, to, label) => ({ from: ymd(from), to: ymd(to), label, explicit: true });
    let mm;
    if (/\bhoje\b/.test(n)) return R(t, t, 'hoje');
    if (/\bontem\b/.test(n)) return R(addDays(t, -1), addDays(t, -1), 'ontem');
    if (/semana passada/.test(n)) { const s = addDays(startOfWeek(t), -7); return R(s, addDays(s, 6), 'na semana passada'); }
    if (/(esta|nesta|essa|nessa) semana|semana atual/.test(n)) { const s = startOfWeek(t); return R(s, t, 'nesta semana'); }
    if ((mm = n.match(/ultim[oa]s (\d+|\w+) (meses|dias|semanas)/))) {
      const k = /^\d+$/.test(mm[1]) ? +mm[1] : NUMW[mm[1]] || 1;
      if (mm[2] === 'dias') return R(addDays(t, -(k - 1)), t, `nos últimos ${k} dias`);
      if (mm[2] === 'semanas') return R(addDays(t, -(7 * k - 1)), t, `nas últimas ${k} semanas`);
      const s = new Date(y, m - k, t.getDate() + 1);
      return R(s, t, `nos últimos ${k} meses (${fmtDate(ymd(s))} a ${fmtDate(ymd(t))})`);
    }
    if (/mes passado|ultimo mes|mes anterior/.test(n)) return R(new Date(y, m - 1, 1), new Date(y, m, 0), `em ${MONTH_NAMES[(m + 11) % 12]}`);
    if (/(este|neste|esse|nesse|no) mes|mes atual|\bmes\b/.test(n)) return R(new Date(y, m, 1), t, `neste mês (1º a ${t.getDate()} de ${MONTH_NAMES[m]})`);
    if (/ano passado/.test(n)) return R(new Date(y - 1, 0, 1), new Date(y - 1, 11, 31), `em ${y - 1}`);
    if (/(este|neste|esse|nesse) ano|no ano/.test(n)) return R(new Date(y, 0, 1), t, `em ${y} (até hoje)`);
    const months = monthsIn(n, today);
    if (months.length === 1) { const k = months[0]; const [yy, mo] = k.split('-').map(Number); return R(new Date(yy, mo - 1, 1), new Date(yy, mo, 0), `em ${monthLabel(k)}`); }
    if ((mm = n.match(/\bem (20\d\d)\b/))) return R(new Date(+mm[1], 0, 1), new Date(+mm[1], 11, 31), `em ${mm[1]}`);
    if (/\b(sempre|tudo|total|desde o inicio|ate hoje)\b/.test(n)) return { from: '0000-01-01', to: ymd(t), label: 'desde o início dos registros', explicit: true };
    return null;
  }
  // Meses citados pelo nome ("novembro e dezembro")
  function monthsIn(n, today) {
    const out = [];
    const re = /\b(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b(?: de (\d{4}))?/g;
    let mm;
    while ((mm = re.exec(n))) {
      const mo = MONTHS.indexOf(mm[1]);
      let y = mm[2] ? +mm[2] : today.getFullYear();
      if (!mm[2] && mo > today.getMonth()) y -= 1;
      out.push(ymOf(y, mo));
    }
    return out;
  }

  const Q_WORDS = new Set(['quanto', 'quantos', 'quanta', 'quantas', 'qual', 'quais', 'foi', 'foram', 'meu', 'minha', 'meus', 'minhas', 'eu', 'gastei', 'gasto', 'gastos', 'gastamos', 'gastou', 'paguei', 'pago', 'pagamos', 'recebi', 'recebemos', 'ganhei', 'entrou', 'entraram', 'despesa', 'despesas', 'receita', 'receitas', 'com', 'em', 'de', 'do', 'da', 'dos', 'das', 'no', 'na', 'nos', 'nas', 'os', 'as', 'o', 'a', 'total', 'ja', 'ate', 'agora', 'e', 'que', 'tive', 'tivemos', 'claude', 'fluxo', 'me', 'diga', 'mostre', 'mostra', 'valor', 'pelo', 'pela', 'por', 'para', 'pra', 'cliente', 'clientes', 'pagamento', 'pagamentos', 'compras', 'tenho']);
  const PERIOD_RE = /\b(hoje|ontem|semana passada|(esta|nesta|essa|nessa) semana|semana atual|ultim[oa]s (\d+|\w+) (meses|dias|semanas)|mes passado|ultimo mes|mes anterior|(este|neste|esse|nesse|no) mes|mes atual|mes|ano passado|(este|neste|esse|nesse|no) ano|em 20\d\d|sempre|tudo|desde o inicio|ate hoje|(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)( de \d{4})?)\b/g;

  function extractTarget(n) {
    const words = n.replace(PERIOD_RE, ' ').replace(/[?.!,]/g, ' ').split(/\s+/).filter((w) => w && !Q_WORDS.has(w));
    return words.join(' ');
  }
  // Encontra a categoria ou os lançamentos que a pergunta cita
  function resolveTarget(st, target, kind, txs) {
    if (!target) return { all: true };
    const cats = st.categories.filter((c) => c.kind === kind);
    const exact = cats.find((c) => norm(c.name) === target) || cats.find((c) => norm(c.name).startsWith(target) || target.startsWith(norm(c.name)));
    if (exact) return { categoryId: exact.id, label: exact.name };
    const words = target.split(' ');
    const match = (t) => { const h = norm([t.desc, t.party, t.text].join(' ')); return words.every((w) => h.includes(w)); };
    const hit = txs.find((t) => t.kind === kind && match(t));
    if (hit) {
      const nice = [hit.party, hit.desc].find((v) => v && words.every((w) => norm(v).includes(w))) || target;
      return { match, label: nice };
    }
    const sug = P.suggestCategory(target, kind, st.categories, null);
    if (!sug.fallback) return { categoryId: sug.id, label: catName(st, sug.id), inferred: true };
    return { match, label: `“${target}”`, none: true };
  }

  function answer(question, st, today = new Date()) {
    const n = norm(question).replace(/[?!.]/g, ' ').replace(/\s+/g, ' ').trim();
    const t = ymd(today);
    const per = questionPeriod(n, today);
    // quem lançou (quando a casa tem mais de uma pessoa)
    const people = st.members || [];
    const meId = (st.settings && st.settings.uid) || 'me';
    const pk = (x) => (!x.by || x.by === 'me' ? meId : x.by);
    let person = people.length > 1 ? people.find((pp) => pp.name && pp.uid !== meId && P.hasWord(n, norm(pp.name.split(' ')[0]))) : null;
    if (!person && people.length > 1 && /\b(eu|meus|minhas|minha)\b/.test(n) && !/\bminha (maior|menor)\b/.test(n)) person = people.find((pp) => pp.uid === meId);
    const R = (f, t2, td) => realized(st, f, t2, td).filter((x) => !person || pk(x) === person.uid);
    const subj = person ? (person.uid === meId ? 'Você' : person.name) : people.length > 1 ? 'Vocês' : 'Você';
    const plural = subj === 'Vocês';
    const has = (re) => re.test(n);
    if (!st.txs.length && !has(/ajuda|o que voce/)) return { text: 'Ainda não há nenhum lançamento registrado, então não tenho dados para responder. Registre algo como “gastei 45 na padaria” e pergunte de novo.' };

    // resumo por pessoa
    if (people.length > 1 && has(/cada um|por pessoa|quem (gastou|recebeu|lancou)/)) {
      const p = per || questionPeriod('este mes', today);
      const txs = realized(st, p.from, p.to, today);
      return { text: `${cap(p.label)}, por quem lançou:`, rows: people.map((pp) => { const tt = totals(txs.filter((x) => pk(x) === pp.uid)); return { label: pp.uid === meId ? pp.name + ' (você)' : pp.name, value: '−' + fmt(tt.out), note: 'recebeu ' + fmt(tt.in) }; }) };
    }

    // comparação entre meses
    if (has(/compar|diferenca|versus|\bvs\b/)) {
      let ms = monthsIn(n, today);
      if (ms.length < 2) { const cur = t.slice(0, 7); ms = [ymOf(today.getFullYear(), today.getMonth() - 1), cur]; }
      const [a, b] = ms.slice(0, 2).sort();
      const range = (k) => { const [y, m] = k.split('-').map(Number); return { from: ymd(new Date(y, m - 1, 1)), to: ymd(new Date(y, m, 0)) }; };
      const kind = has(/receb|receita|ganh|entrad/) ? 'in' : 'out';
      const ra = range(a), rb = range(b);
      const ta = R(ra.from, ra.to, today), tb = R(rb.from, rb.to, today);
      const sa = totals(ta)[kind], sb = totals(tb)[kind];
      if (!sa && !sb) return { text: `Não há ${kind === 'out' ? 'gastos' : 'receitas'} registrados em ${monthLabel(a)} nem em ${monthLabel(b)}.` };
      const ca = new Map(byCategory(st, ta, kind).map((c) => [c.name, c.value]));
      const cb = new Map(byCategory(st, tb, kind).map((c) => [c.name, c.value]));
      const diffs = [...new Set([...ca.keys(), ...cb.keys()])].map((k) => ({ k, a: ca.get(k) || 0, b: cb.get(k) || 0, d: (cb.get(k) || 0) - (ca.get(k) || 0) })).sort((x, y) => Math.abs(y.d) - Math.abs(x.d));
      const pct = sa ? ` (${sb >= sa ? '+' : '−'}${Math.abs(Math.round(((sb - sa) / sa) * 100))}%)` : '';
      const partial = rb.to > t ? ` ${cap(MONTH_NAMES[+b.slice(5) - 1])} ainda está em andamento (dados até ${fmtDate(t)}).` : '';
      return {
        text: `${kind === 'out' ? 'Gastos' : 'Receitas'}: ${monthLabel(a)} ${fmt(sa)} · ${monthLabel(b)} ${fmt(sb)}. Diferença de ${fmtSigned(sb - sa)}${pct}.${partial}`,
        rows: diffs.slice(0, 6).map((x) => ({ label: x.k, value: `${fmt(x.a)} → ${fmt(x.b)}`, note: fmtSigned(x.d) })),
      };
    }

    // quanto posso gastar
    if (has(/posso gastar|pode gastar|da pra gastar|consigo gastar|sobra pra gastar|limite/)) {
      const s = spendable(st, today);
      const rows = [{ label: 'Saldo disponível hoje', value: fmt(s.cash) }];
      if (s.pendOut) rows.push({ label: 'Compromissos até o fim do mês', value: '−' + fmt(s.pendOut) });
      if (s.pendIn) rows.push({ label: 'Entradas previstas até o fim do mês', value: '+' + fmt(s.pendIn) });
      for (const p of s.parts.slice(0, 6)) rows.push({ label: `${fmtDate(p.date)} · ${p.desc}`, value: (p.kind === 'in' ? '+' : '−') + fmt(p.amount), note: p.type === 'fatura' ? 'fatura' : p.type === 'recorrente' ? 'recorrente' : 'agendado' });
      const txt = s.available > 0
        ? `Mantendo os compromissos que estão registrados, você pode gastar até ${fmt(s.available)} até ${fmtDate(s.end)} — cerca de ${fmt(s.perDay)} por dia nos ${s.daysLeft} dias restantes.`
        : `Os compromissos registrados até ${fmtDate(s.end)} já superam seu saldo disponível em ${fmt(-s.available)}. Não sobra margem para novos gastos sem usar outra reserva.`;
      return { text: txt + (s.parts.length ? '' : ' Não encontrei contas recorrentes nem faturas a vencer, então o cálculo considera só o saldo atual.'), rows };
    }

    // saldo
    if (has(/\bsaldo\b/) && !has(/sobrou|resultado/)) {
      const rows = st.accounts.filter((a) => !a.archived).map((a) => {
        if (a.type === 'credito') { const cf = cardFaturas(st, a, today); return { label: a.name, value: cf.debt ? '−' + fmt(cf.debt) : fmt(0), note: 'fatura' }; }
        return { label: a.name, value: fmt(accountBalance(st, a, t)) };
      });
      return { text: `Seu saldo disponível hoje é ${fmt(cashBalance(st, t))} (soma das contas e da carteira, sem os cartões de crédito).`, rows };
    }

    // fatura
    if (has(/fatura|cartao/)) {
      const cards = st.accounts.filter((a) => a.type === 'credito' && !a.archived);
      if (!cards.length) return { text: 'Você ainda não cadastrou nenhum cartão de crédito. Vá em Mais › Contas e cartões.' };
      const rows = [];
      for (const c of cards) {
        const cf = cardFaturas(st, c, today);
        const open = cf.list.filter((f) => f.remaining > 0);
        if (!open.length) rows.push({ label: c.name, value: 'Sem faturas em aberto' });
        for (const f of open.slice(0, 3)) rows.push({ label: `${c.name} · vence ${fmtDate(f.due)}`, value: fmt(f.remaining), note: f.status });
      }
      return { text: 'Faturas dos seus cartões:', rows };
    }

    // próximos compromissos
    if (has(/vencimento|vence|vencer|proxim|contas a pagar|a pagar|compromisso|previst/)) {
      const items = commitments(st, today, 30);
      if (!items.length) return { text: 'Não há compromissos registrados para os próximos 30 dias. Cadastre contas recorrentes em Mais › Recorrentes.' };
      return { text: `Você tem ${items.length} compromisso${items.length > 1 ? 's' : ''} nos próximos 30 dias:`, rows: items.slice(0, 10).map((x) => ({ label: `${fmtDate(x.date)} · ${x.desc}`, value: (x.kind === 'in' ? '+' : '−') + fmt(x.amount), note: x.overdue ? 'atrasado' : x.type })) };
    }

    // quanto sobrou / resultado
    if (has(/sobrou|sobra|resultado|lucro|prejuizo|fechei|balanco/)) {
      const p = per || { ...questionPeriod('este mes', today) };
      const tt = totals(R(p.from, p.to, today));
      if (!tt.in && !tt.out) return { text: `Não há entradas nem saídas registradas ${p.label}.` };
      return { text: `${cap(p.label)} entraram ${fmt(tt.in)} e saíram ${fmt(tt.out)}. ${tt.net >= 0 ? 'Sobraram ' + fmt(tt.net) : 'Faltaram ' + fmt(-tt.net)}.` };
    }

    // maior despesa / receita
    if (has(/maior|mais car|mais alt/)) {
      const kind = has(/receita|entrada|recebi|recebimento|ganho/) ? 'in' : 'out';
      const p = per || { ...questionPeriod('este mes', today) };
      const list = R(p.from, p.to, today).filter((x) => x.kind === kind).sort((a, b) => b.amount - a.amount);
      if (!list.length) return { text: `Não há ${kind === 'out' ? 'despesas' : 'receitas'} registradas ${p.label}.` };
      const x = list[0];
      return { text: `${person && person.uid !== meId ? 'A maior ' + (kind === 'out' ? 'despesa' : 'receita') + ' de ' + person.name : (plural ? 'A maior ' : 'Sua maior ') + (kind === 'out' ? 'despesa' : 'receita')} ${p.label} foi ${x.desc}${x.party && x.party !== x.desc ? ' (' + x.party + ')' : ''}: ${fmt(x.amount)}, em ${fmtDate(x.date)}, na categoria ${catName(st, x.categoryId)}.`, rows: list.slice(1, 5).map((y) => ({ label: `${fmtDate(y.date)} · ${y.desc}`, value: fmt(y.amount) })) };
    }

    // onde mais gastei / categorias
    if (has(/onde|categoria|com o que|em que/)) {
      const p = per || { ...questionPeriod('este mes', today) };
      const cats = byCategory(st, R(p.from, p.to, today), 'out');
      if (!cats.length) return { text: `Não há gastos registrados ${p.label}.` };
      const tot = cats.reduce((s, c) => s + c.value, 0);
      return { text: `${cap(p.label)} você gastou ${fmt(tot)}. Onde mais foi dinheiro:`, rows: cats.slice(0, 6).map((c) => ({ label: c.name, value: fmt(c.value), note: Math.round((c.value / tot) * 100) + '%' })) };
    }

    // quanto gastei / recebi (com algo, de alguém)
    const isIn = has(/receb|ganh|entrou|entraram|receita|faturei|pagou|pagaram/);
    const isOut = has(/gast|pagu|despesa|compr|sai/);
    if (isIn || isOut) {
      const kind = isIn && !has(/gast|despesa/) ? 'in' : 'out';
      let target = extractTarget(n);
      if (person) target = target.split(' ').filter((w) => w !== norm(person.name.split(' ')[0])).join(' ');
      // por padrão: mês atual; para clientes/pessoas, todo o histórico
      const isPerson = /\bcliente|\bdo [a-z]+$|\bda [a-z]+$/.test(n) || (kind === 'in' && target && !st.categories.some((c) => norm(c.name) === target));
      const p = per || (isPerson ? { from: '0000-01-01', to: t, label: 'desde o início dos registros' } : { ...questionPeriod('este mes', today) });
      const txs = R(p.from, p.to, today);
      const tg = resolveTarget(st, target, kind, st.txs);
      const list = txs.filter((x) => x.kind === kind && (tg.all || (tg.categoryId ? x.categoryId === tg.categoryId : tg.match(x))));
      const verb = plural ? (kind === 'out' ? 'gastaram' : 'receberam') : (kind === 'out' ? 'gastou' : 'recebeu');
      const what = tg.all ? "" : (tg.categoryId ? ` com ${tg.label}` : (kind === "in" ? ` de ${tg.label}` : ` com ${tg.label}`));
      if (!list.length) {
        return { text: `Não encontrei ${kind === 'out' ? 'gastos' : 'entradas'}${tg.all ? '' : (tg.categoryId ? ' na categoria ' + tg.label : ' com ' + tg.label)} ${p.label}.${tg.none ? ' Confira se o nome está escrito como nos lançamentos.' : ''}` };
      }
      const sum = list.reduce((s, x) => s + x.amount, 0);
      const extra = tg.inferred ? ` (considerei a categoria ${tg.label})` : '';
      return {
        text: `${subj} ${verb} ${fmt(sum)}${what} ${p.label}, em ${list.length} lançamento${list.length > 1 ? 's' : ''}${extra}.`,
        rows: list.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6).map((x) => ({ label: `${fmtDate(x.date)} · ${x.desc}`, value: fmt(x.amount) })),
      };
    }

    return {
      text: 'Não entendi a pergunta. Respondo só com os dados registrados aqui. Experimente:',
      rows: ['Quanto gastei com alimentação este mês?', 'Quanto recebi do cliente João?', 'Qual foi minha maior despesa?', 'Quanto sobrou neste mês?', 'Compare meus gastos de novembro e dezembro', 'Quanto posso gastar até o final do mês?', 'Quais contas vencem nos próximos dias?'].map((q) => ({ label: q, ask: true })),
    };
  }

  const api = { fmt, fmtSigned, fmtDate, fmtDateLong, monthLabel, rangeLabel, MONTH_NAMES, MON, periodRange, previousRange, realized, totals, byCategory, byParty, accountBalance, cashBalance, balanceSeries, faturaOf, cardFaturas, recurringDue, commitments, spendable, report, toCSV, toICS, answer, METHOD_LABEL, KIND_LABEL, isCash, catName, accById, startOfWeek };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FluxoCore = api;
})(typeof self !== 'undefined' ? self : this);
