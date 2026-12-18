/*
 * Fluxo — interpretador de frases financeiras em português (pt-BR).
 *
 * Transforma frases como "gastei 45 na padaria ontem no pix" em um lançamento
 * estruturado (tipo, valor, data, categoria, forma de pagamento, conta...).
 * Roda 100% no aparelho, sem internet e sem enviar nada para fora.
 *
 * Funciona no navegador (window.FluxoParser) e no Node (testes).
 */
(function (root) {
  'use strict';

  /* ---------- utilitários ---------- */

  // Remove acentos e passa para minúsculas: "Alimentação" -> "alimentacao"
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const daysInMonth = (y, m0) => new Date(y, m0 + 1, 0).getDate();
  const cap = (s) => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;

  // Procura uma expressão como palavra(s) inteira(s) dentro de um texto normalizado
  const hasWord = (text, w) => new RegExp('(^|[^a-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z0-9])').test(text);

  /* ---------- categorias padrão (editáveis no app) ---------- */

  const DEFAULT_CATEGORIES = [
    // Receitas
    { id: 'in-salario', name: 'Salário', kind: 'in', color: '#0a8f5a', kw: ['salario', 'holerite', 'contracheque', 'adiantamento', 'decimo terceiro', '13o', 'ferias', 'plr'] },
    { id: 'in-servicos', name: 'Serviços', kind: 'in', color: '#0f9fb0', kw: ['servico', 'servicos', 'freela', 'freelance', 'trabalho', 'manutencao', 'instalacao', 'conserto', 'projeto', 'consultoria', 'job', 'diaria'] },
    { id: 'in-clientes', name: 'Clientes', kind: 'in', color: '#2f9e44', kw: ['cliente', 'clientes'] },
    { id: 'in-comissoes', name: 'Comissões', kind: 'in', color: '#74b816', kw: ['comissao', 'comissoes', 'bonus', 'bonificacao'] },
    { id: 'in-rendimentos', name: 'Rendimentos', kind: 'in', color: '#1c7ed6', kw: ['rendimento', 'rendimentos', 'juros', 'dividendo', 'dividendos', 'cdb', 'tesouro', 'cashback', 'rendeu'] },
    { id: 'in-outras', name: 'Outras receitas', kind: 'in', color: '#868e96', kw: ['reembolso', 'venda', 'vendi', 'presente'] },
    // Despesas
    { id: 'out-alimentacao', name: 'Alimentação', kind: 'out', color: '#f76707', kw: ['padaria', 'padoca', 'almoco', 'jantar', 'janta', 'lanche', 'restaurante', 'cafe', 'cafeteria', 'pizza', 'pizzaria', 'ifood', 'hamburguer', 'hamburgueria', 'lanchonete', 'sorvete', 'acai', 'marmita', 'comida', 'delivery', 'refeicao', 'salgado', 'churrasco', 'sushi', 'bar', 'boteco', 'cerveja', 'doceria', 'pastel', 'cafe da manha'] },
    { id: 'out-mercado', name: 'Mercado', kind: 'out', color: '#e8590c', kw: ['mercado', 'supermercado', 'feira', 'hortifruti', 'sacolao', 'acougue', 'atacadao', 'assai', 'carrefour', 'pao de acucar', 'compras do mes', 'oba', 'quitanda'] },
    { id: 'out-moradia', name: 'Moradia', kind: 'out', color: '#a61e4d', kw: ['aluguel', 'condominio', 'iptu', 'reforma', 'moveis', 'movel', 'diarista', 'faxina', 'faxineira'] },
    { id: 'out-transporte', name: 'Transporte', kind: 'out', color: '#5f3dc4', kw: ['uber', 'taxi', 'onibus', 'metro', 'trem', 'estacionamento', 'pedagio', 'passagem de onibus', 'mecanico', 'oficina', 'ipva', 'licenciamento', 'seguro do carro', 'lava rapido', 'lavagem do carro', 'pneu', 'bilhete unico', 'sem parar'] },
    { id: 'out-combustivel', name: 'Combustível', kind: 'out', color: '#3b5bdb', kw: ['combustivel', 'gasolina', 'etanol', 'alcool', 'diesel', 'posto', 'abasteci', 'abastecer', 'abastecimento', 'gnv'] },
    { id: 'out-saude', name: 'Saúde', kind: 'out', color: '#c2255c', kw: ['farmacia', 'drogaria', 'remedio', 'remedios', 'medico', 'consulta', 'exame', 'exames', 'dentista', 'plano de saude', 'hospital', 'academia', 'fisioterapia', 'otica', 'oculos', 'terapia', 'psicologo'] },
    { id: 'out-educacao', name: 'Educação', kind: 'out', color: '#1971c2', kw: ['curso', 'faculdade', 'escola', 'livro', 'livros', 'mba', 'pos graduacao', 'material escolar', 'apostila', 'udemy', 'alura', 'ingles', 'aula', 'aulas'] },
    { id: 'out-lazer', name: 'Lazer', kind: 'out', color: '#ae3ec9', kw: ['cinema', 'show', 'teatro', 'festa', 'passeio', 'parque', 'balada', 'jogo', 'game', 'ingresso', 'museu', 'clube', 'praia'] },
    { id: 'out-compras', name: 'Compras', kind: 'out', color: '#d6336c', kw: ['roupa', 'roupas', 'sapato', 'tenis', 'loja', 'shopping', 'amazon', 'mercado livre', 'shopee', 'magalu', 'presente', 'perfume', 'cosmetico', 'maquiagem', 'eletronico', 'eletronicos', 'tv', 'televisao', 'geladeira', 'fogao', 'notebook', 'celular', 'iphone', 'eletrodomestico'] },
    { id: 'out-contas', name: 'Contas e serviços', kind: 'out', color: '#495057', kw: ['energia', 'luz', 'conta de luz', 'agua', 'conta de agua', 'internet', 'telefone', 'conta de celular', 'gas', 'cpfl', 'sanasa', 'vivo', 'claro', 'tim', 'boleto', 'tarifa', 'cartorio', 'seguro'] },
    { id: 'out-assinaturas', name: 'Assinaturas', kind: 'out', color: '#7048e8', kw: ['assinatura', 'netflix', 'spotify', 'amazon prime', 'prime video', 'disney', 'youtube premium', 'icloud', 'chatgpt', 'claude', 'hbo', 'globoplay', 'deezer', 'apple music', 'wellhub', 'gympass'] },
    { id: 'out-viagens', name: 'Viagens', kind: 'out', color: '#0b7285', kw: ['viagem', 'hotel', 'passagem', 'passagem aerea', 'aviao', 'airbnb', 'pousada', 'hospedagem', 'aluguel de carro'] },
    { id: 'out-outros', name: 'Outros', kind: 'out', color: '#868e96', kw: [] },
  ];

  const FALLBACK = { in: 'in-outras', out: 'out-outros' };

  /* ---------- vocabulário ---------- */

  const IN_WORDS = ['recebi', 'recebido', 'recebemos', 'receber', 'ganhei', 'entrou', 'entrada', 'caiu', 'cairam', 'depositaram', 'vendi', 'faturei', 'rendeu', 'renderam', 'reembolso', 'reembolsaram', 'pagaram', 'transferiram'];
  const OUT_WORDS = ['gastei', 'gasto', 'gastos', 'paguei', 'pago', 'pagar', 'comprei', 'compra', 'saida', 'saiu', 'despesa', 'debitou', 'debitaram', 'abasteci', 'torrei', 'doei', 'emprestei', 'cobraram', 'mandei'];
  const TRANSFER_WORDS = ['transferi', 'transferencia', 'guardei', 'apliquei', 'resgatei', 'saquei', 'depositei', 'movi', 'passei'];
  const STOP = new Set(['na', 'no', 'nas', 'nos', 'em', 'do', 'da', 'dos', 'das', 'de', 'com', 'por', 'pelo', 'pela', 'pra', 'pro', 'para', 'um', 'uma', 'o', 'a', 'os', 'as', 'ao', 'e', 'meu', 'minha', 'eu', 'agora', 'acabei', 'hoje', 'via', 'ai', 'la', 'aqui', 'so', 'mais', 'tipo', 'claude', 'fluxo', 'que']);
  const MEALS = ['almoco', 'jantar', 'janta', 'lanche', 'cafe', 'cafe da manha'];
  const WEEKDAYS = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
  const MONTHS = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const NUM_WORDS = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, quinze: 15, vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90, cem: 100, cento: 100, duzentos: 200, trezentos: 300, quatrocentos: 400, quinhentos: 500, seiscentos: 600, setecentos: 700, oitocentos: 800, novecentos: 900 };
  const CURRENCY_AFTER = ['reais', 'real', 'conto', 'contos', 'pila', 'pilas', 'mil', 'k'];

  const RE_NUM = /^(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)$/;
  const RE_DATE = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/;

  /* ---------- tokenização ---------- */

  function tokenize(text) {
    const t = String(text || '')
      .replace(/R\$\s*/gi, ' R$ ')
      .replace(/(\d)\s*(reais|real)\b/gi, '$1 $2')
      .replace(/(\d+)\s*x\b/gi, '$1x')
      .replace(/[“”"!?;:()]/g, ' ');
    return t.split(/\s+/).filter(Boolean).map((raw) => {
      const o = raw.replace(/^[.,]+|[.,]+$/g, '');
      return { o, n: norm(o), used: false };
    }).filter((t) => t.o);
  }

  function toNumber(s) {
    if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) return Number(s.replace(/\./g, '').replace(',', '.'));
    return Number(s.replace(',', '.'));
  }

  /* ---------- valor ---------- */

  function findAmount(tk) {
    const cands = [];
    tk.forEach((t, i) => {
      if (t.used) return;
      const prev = tk[i - 1] ? tk[i - 1].n : '';
      const next = tk[i + 1] ? tk[i + 1].n : '';
      let value = null;
      if (RE_NUM.test(t.o)) value = toNumber(t.o);
      else if (/^\d+(?:[.,]\d+)?k$/i.test(t.o)) value = toNumber(t.o.slice(0, -1)) * 1000;
      else if (NUM_WORDS[t.n] !== undefined && (CURRENCY_AFTER.includes(next) || prev === 'r$')) value = NUM_WORDS[t.n];
      else if (t.n === 'mil' && !RE_NUM.test(tk[i - 1] ? tk[i - 1].o : '')) value = 1000;
      if (value === null || isNaN(value)) return;
      // descarta números que são dia, parcelas ou parte de nomes
      if (prev === 'dia' || ['x', 'vezes', 'parcelas', 'parcela', 'meses'].includes(next)) return;
      let score = 1;
      if (prev === 'r$') score += 5;
      if (CURRENCY_AFTER.includes(next)) score += 4;
      if (/[.,]/.test(t.o)) score += 1;
      cands.push({ i, value, score, next });
    });
    if (!cands.length) return null;
    cands.sort((a, b) => b.score - a.score || a.i - b.i);
    const c = cands[0];
    let v = c.value;
    tk[c.i].used = true;
    if (tk[c.i - 1] && tk[c.i - 1].n === 'r$') tk[c.i - 1].used = true;
    let j = c.i + 1;
    if (tk[j] && (tk[j].n === 'mil' || tk[j].n === 'k') && tk[c.i].n !== 'mil') { v *= 1000; tk[j].used = true; j++; }
    if (tk[j] && ['reais', 'real', 'conto', 'contos', 'pila', 'pilas'].includes(tk[j].n)) { tk[j].used = true; j++; }
    // "45 reais e 90 centavos" / "45 e 90"
    if (tk[j] && tk[j].n === 'e' && tk[j + 1] && /^\d{1,2}$/.test(tk[j + 1].o) && tk[j + 2] && tk[j + 2].n.startsWith('centavo')) {
      v += Number(tk[j + 1].o) / 100; tk[j].used = tk[j + 1].used = tk[j + 2].used = true;
    }
    tk.forEach((t) => { if (t.n === 'r$') t.used = true; });
    return Math.round(v * 100); // centavos
  }

  /* ---------- parcelas ---------- */

  function findInstallments(tk) {
    for (let i = 0; i < tk.length; i++) {
      const t = tk[i];
      let n = null;
      const m = t.o.match(/^(\d{1,2})x$/i);
      if (m) { n = +m[1]; t.used = true; }
      else if ((/^\d{1,2}$/.test(t.o) || NUM_WORDS[t.n]) && tk[i + 1] && ['vezes', 'parcelas', 'x'].includes(tk[i + 1].n)) {
        n = /^\d+$/.test(t.o) ? +t.o : NUM_WORDS[t.n]; t.used = tk[i + 1].used = true;
      }
      if (n) {
        if (tk[i - 1] && ['em', 'parcelado', 'parcelei', 'parcelada'].includes(tk[i - 1].n)) tk[i - 1].used = true;
        if (tk[i - 2] && ['parcelado', 'parcelei', 'parcelada'].includes(tk[i - 2].n)) tk[i - 2].used = true;
        return n > 1 && n <= 48 ? n : null;
      }
    }
    tk.forEach((t, i) => {
      if (t.n === 'vista' && tk[i - 1] && (tk[i - 1].n === 'a')) { t.used = tk[i - 1].used = true; }
    });
    return null;
  }

  /* ---------- data ---------- */

  function markPrep(tk, i) {
    const p = tk[i - 1];
    if (p && ['no', 'na', 'em', 'de', 'do', 'da', 'nesta', 'neste', 'nessa', 'nesse', 'esta', 'este'].includes(p.n)) p.used = true;
  }

  function findDate(tk, today) {
    const issues = [];
    for (let i = 0; i < tk.length; i++) {
      const t = tk[i];
      if (t.used) continue;
      if (t.n === 'hoje') { t.used = true; markPrep(tk, i); return { date: ymd(today) }; }
      if (t.n === 'ontem') { t.used = true; markPrep(tk, i); return { date: ymd(addDays(today, -1)) }; }
      if (t.n === 'anteontem') { t.used = true; markPrep(tk, i); return { date: ymd(addDays(today, -2)) }; }
      if (t.n === 'amanha') { t.used = true; markPrep(tk, i); return { date: ymd(addDays(today, 1)) }; }
      const dm = t.o.match(RE_DATE);
      if (dm) {
        const d = +dm[1], m = +dm[2] - 1;
        let y = dm[3] ? +dm[3] : today.getFullYear();
        if (y < 100) y += 2000;
        if (m < 0 || m > 11 || d < 1 || d > 31) continue;
        let dt = new Date(y, m, Math.min(d, daysInMonth(y, m)));
        if (!dm[3] && dt - today > 60 * 864e5) dt = new Date(y - 1, m, d); // "15/12" em janeiro = dezembro passado
        t.used = true; markPrep(tk, i);
        return { date: ymd(dt) };
      }
      if (t.n === 'dia' && tk[i + 1] && /^\d{1,2}$/.test(tk[i + 1].o)) {
        const d = +tk[i + 1].o;
        if (d < 1 || d > 31) continue;
        let y = today.getFullYear(), m = today.getMonth();
        // "dia 10 de janeiro"
        let k = i + 2;
        if (tk[k] && tk[k].n === 'de' && tk[k + 1] && MONTHS.includes(tk[k + 1].n)) {
          m = MONTHS.indexOf(tk[k + 1].n); tk[k].used = tk[k + 1].used = true;
          if (new Date(y, m, d) - today > 60 * 864e5) y -= 1;
        } else if (d > today.getDate()) {
          // "dia 20" quando hoje é dia 15: entende como mês passado e pede confirmação
          m -= 1; if (m < 0) { m = 11; y -= 1; }
          issues.push('data');
        }
        t.used = tk[i + 1].used = true; markPrep(tk, i);
        return { date: ymd(new Date(y, m, Math.min(d, daysInMonth(y, m)))), issues };
      }
      const wd = WEEKDAYS.indexOf(t.n.replace('-feira', ''));
      if (wd >= 0) {
        let back = (today.getDay() - wd + 7) % 7;
        const nx = tk[i + 1] ? tk[i + 1].n : '';
        if (nx === 'feira') tk[i + 1].used = true;
        const after = tk[i + (nx === 'feira' ? 2 : 1)];
        if (after && ['passada', 'passado'].includes(after.n)) { after.used = true; if (back === 0) back = 7; }
        t.used = true; markPrep(tk, i);
        return { date: ymd(addDays(today, -back)) };
      }
      if (t.n === 'semana' && tk[i + 1] && tk[i + 1].n === 'passada') {
        t.used = tk[i + 1].used = true; markPrep(tk, i);
        return { date: ymd(addDays(today, -7)), issues: ['data'] };
      }
    }
    return { date: ymd(today) };
  }

  /* ---------- contas e forma de pagamento ---------- */

  function findMethod(tk) {
    const txt = tk.map((t) => t.n).join(' ');
    const use = (words) => {
      for (let i = 0; i < tk.length; i++) {
        if (words.includes(tk[i].n)) {
          tk[i].used = true;
          const p = tk[i - 1];
          if (p && ['no', 'na', 'via', 'pelo', 'pela', 'em', 'com', 'de', 'do', 'por', 'cartao'].includes(p.n)) {
            p.used = true;
            const pp = tk[i - 2];
            if (p.n === 'de' && pp && pp.n === 'cartao') { pp.used = true; if (tk[i - 3] && ['no', 'com', 'pelo'].includes(tk[i - 3].n)) tk[i - 3].used = true; }
            if (p.n === 'cartao' && pp && ['no', 'com', 'pelo'].includes(pp.n)) pp.used = true;
          }
        }
      }
    };
    if (hasWord(txt, 'pix')) { use(['pix']); return 'pix'; }
    if (/(^| )credito( |$)/.test(txt)) { use(['credito']); return 'credito'; }
    if (/(^| )debito( |$)/.test(txt)) { use(['debito']); return 'debito'; }
    if (hasWord(txt, 'dinheiro') || hasWord(txt, 'especie')) { use(['dinheiro', 'especie']); return 'dinheiro'; }
    if (hasWord(txt, 'boleto')) { use(['boleto']); return 'boleto'; }
    if (hasWord(txt, 'ted') || hasWord(txt, 'doc')) { use(['ted', 'doc']); return 'transferencia'; }
    if (hasWord(txt, 'cartao') && !hasWord(txt, 'fatura')) { use(['cartao']); return 'credito'; }
    return null;
  }

  // Procura contas citadas pelo nome ("nubank", "poupança", "carteira")
  function findAccounts(tk, accounts) {
    const found = [];
    (accounts || []).forEach((a) => {
      const names = [a.name, a.institution].filter(Boolean).map(norm);
      if (a.type === 'poupanca') names.push('poupanca');
      if (a.type === 'dinheiro') names.push('carteira');
      for (const nm of names) {
        if (!nm) continue;
        const words = nm.split(/\s+/);
        for (let i = 0; i + words.length <= tk.length; i++) {
          if (words.every((w, k) => tk[i + k].n === w)) {
            for (let k = 0; k < words.length; k++) tk[i + k].used = true;
            const p = tk[i - 1];
            let role = null;
            if (p && ['para', 'pra', 'pro', 'na', 'no', 'pa'].includes(p.n)) role = 'to';
            if (p && ['de', 'da', 'do'].includes(p.n)) role = 'from';
            if (p && ['para', 'pra', 'pro', 'na', 'no', 'de', 'da', 'do', 'com', 'pelo', 'pela', 'via', 'a', 'o'].includes(p.n)) p.used = true;
            if (tk[i - 2] && ['a', 'o', 'minha', 'meu'].includes(p && p.n) && ['para', 'pra', 'na', 'no', 'de', 'da', 'do'].includes(tk[i - 2].n)) {
              tk[i - 2].used = true; role = ['de', 'da', 'do'].includes(tk[i - 2].n) ? 'from' : 'to';
            }
            if (!found.some((f) => f.account.id === a.id)) found.push({ account: a, role, i });
            return;
          }
        }
      }
    });
    return found.sort((x, y) => x.i - y.i);
  }

  /* ---------- categoria (palavras-chave + aprendizado local) ---------- */

  // chave segura para guardar na nuvem (sem pontos e barras)
  const lkey = (text) => norm(text).replace(/[.~*/[\]`$#]/g, ' ').replace(/\s+/g, ' ').trim();

  function suggestCategory(text, kind, categories, learn) {
    const t = lkey(text);
    const cats = (categories || DEFAULT_CATEGORIES).filter((c) => c.kind === kind);
    if (learn) {
      // 1) frase inteira já corrigida antes
      if (learn.phrases && learn.phrases[t] && cats.some((c) => c.id === learn.phrases[t])) return { id: learn.phrases[t], learned: true };
      // 2) palavras que você já associou a uma categoria
      let best = null;
      for (const w of t.split(/\s+/)) {
        const hit = learn.words && learn.words[kind + ':' + w];
        if (hit && cats.some((c) => c.id === hit.id) && (!best || hit.n > best.n)) best = hit;
      }
      if (best) return { id: best.id, learned: true };
    }
    let best = null, bestScore = 0;
    for (const c of cats) {
      for (const k of c.kw || []) {
        if (hasWord(t, k) && k.length > bestScore) { best = c.id; bestScore = k.length; }
      }
      if (hasWord(t, norm(c.name)) && norm(c.name).length > bestScore) { best = c.id; bestScore = norm(c.name).length; }
    }
    if (best) return { id: best, learned: false };
    const fb = cats.find((c) => c.id === FALLBACK[kind]) || cats[cats.length - 1];
    return { id: fb ? fb.id : null, fallback: true };
  }

  // Guarda a correção do usuário para sugerir melhor da próxima vez
  function learnFrom(learn, text, kind, categoryId) {
    learn.phrases = learn.phrases || {};
    learn.words = learn.words || {};
    const t = lkey(text);
    if (!t) return learn;
    learn.phrases[t] = categoryId;
    for (const w of t.split(/\s+/)) {
      if (w.length < 3 || STOP.has(w) || /^\d/.test(w)) continue;
      const key = kind + ':' + w;
      const cur = learn.words[key];
      learn.words[key] = cur && cur.id === categoryId ? { id: categoryId, n: cur.n + 1 } : { id: categoryId, n: 1 };
    }
    return learn;
  }

  /* ---------- função principal ---------- */

  /**
   * parse("gastei 45 na padaria ontem", { today, accounts, categories, learn, defaultAccountId })
   * Retorna { kind, amount (centavos), date, desc, party, categoryId, method, accountId,
   *           toAccountId, installments, issues[], text }
   */
  function parse(text, ctx = {}) {
    const today = ctx.today ? new Date(ctx.today) : new Date();
    today.setHours(12, 0, 0, 0);
    const accounts = (ctx.accounts || []).filter((a) => !a.archived);
    const tk = tokenize(text);
    const all = tk.map((t) => t.n).join(' ');
    const issues = [];

    // 1. tipo de movimentação
    let kind = null;
    const firstVerb = tk.find((t) => IN_WORDS.includes(t.n) || OUT_WORDS.includes(t.n) || TRANSFER_WORDS.includes(t.n));
    if (/\bfatura\b/.test(all) && /\b(paguei|pagamento|pago|quitei)\b/.test(all)) kind = 'fatura';
    else if (/\bme (pagou|pagaram|transferiu|mandou|deu|deram)\b/.test(all) || /\b(pagou|transferiu|mandou|depositou|pix)\b.*\b(pra|para) mim\b/.test(all)) kind = 'in';
    else if (firstVerb) {
      if (IN_WORDS.includes(firstVerb.n)) kind = 'in';
      else if (OUT_WORDS.includes(firstVerb.n)) kind = 'out';
      else kind = 'transfer?';
    }
    if (/\b(salario|rendimento|rendeu|reembolso)\b/.test(all) && !kind) kind = 'in';

    // 2. valor, parcelas, data, forma de pagamento, contas
    const installments = findInstallments(tk);
    const amount = findAmount(tk);
    const dt = findDate(tk, today);
    if (dt.issues) issues.push(...dt.issues);
    let method = findMethod(tk);
    const mentioned = findAccounts(tk, accounts);

    // marca verbos e expressões já interpretadas
    tk.forEach((t, i) => {
      if (IN_WORDS.includes(t.n) || OUT_WORDS.includes(t.n) || TRANSFER_WORDS.includes(t.n)) t.used = true;
      if (t.n === 'me' && tk[i + 1] && (tk[i + 1].used || ['pagou', 'pagaram', 'transferiu', 'mandou', 'deu', 'deram'].includes(tk[i + 1].n))) t.used = true;
      if (['mim', 'fatura'].includes(t.n)) t.used = true;
      if (['pagou', 'transferiu', 'mandou', 'deu', 'deram'].includes(t.n) && kind === 'in') t.used = true;
    });

    let accountId = null, toAccountId = null;
    const def = accounts.find((a) => a.id === ctx.defaultAccountId) || accounts.find((a) => a.type === 'corrente') || accounts.find((a) => a.type !== 'credito') || accounts[0];
    const byType = (type) => accounts.find((a) => a.type === type);

    // 3. transferências entre contas próprias
    if (kind === 'fatura') {
      const card = (mentioned.find((m) => m.account.type === 'credito') || {}).account || byType('credito');
      const from = (mentioned.find((m) => m.account.type !== 'credito') || {}).account || def;
      tk.forEach((t) => { if (['do', 'da', 'de', 'cartao', 'credito'].includes(t.n)) t.used = true; });
      kind = 'transfer';
      accountId = from && from.id; toAccountId = card && card.id;
      if (!card) issues.push('cartao');
      return finish({ kind, amount, date: dt.date, desc: card ? 'Pagamento da fatura ' + card.name : 'Pagamento de fatura', party: '', categoryId: null, method: method || 'transferencia', accountId, toAccountId, installments: null, issues, text });
    }
    if (kind === 'transfer?' || (mentioned.length >= 2 && kind !== 'in')) {
      const verb = firstVerb ? firstVerb.n : '';
      let to = mentioned.find((m) => m.role === 'to');
      let from = mentioned.find((m) => m.role === 'from' && m !== to);
      if (!to && mentioned.length === 1 && !from) to = mentioned[0];
      if (verb === 'saquei') { to = to || { account: byType('dinheiro') }; from = from || { account: def }; }
      if (verb === 'guardei' || verb === 'apliquei') { to = to || { account: byType('poupanca') }; }
      if (verb === 'resgatei') { from = from || { account: byType('poupanca') }; to = to && to.account !== (from && from.account) ? to : { account: def }; }
      if (verb === 'depositei' && !from) from = { account: byType('dinheiro') };
      if (to && to.account) {
        const src = (from && from.account) || (to.account.id === (def && def.id) ? accounts.find((a) => a.id !== def.id && a.type !== 'credito') : def);
        if (src && src.id !== to.account.id) {
          return finish({ kind: 'transfer', amount, date: dt.date, desc: `${src.name} → ${to.account.name}`, party: '', categoryId: null, method: method || 'transferencia', accountId: src.id, toAccountId: to.account.id, installments: null, issues, text });
        }
      }
      // "transferi 200 para o João" = saída para outra pessoa
      kind = kind === 'transfer?' ? 'out' : kind;
      if (!method) method = 'transferencia';
    }
    if (!kind) {
      // sem verbo ("uber 23,50"): decide pela categoria reconhecida
      const o = suggestCategory(all, 'out', ctx.categories, ctx.learn), n = suggestCategory(all, 'in', ctx.categories, ctx.learn);
      if (!n.fallback && o.fallback) kind = 'in';
      else { kind = 'out'; if (o.fallback) issues.push('tipo'); }
    }

    // 4. conta usada
    const acc = mentioned.length ? mentioned[0].account : null;
    if (acc) accountId = acc.id;
    if (!method && acc) method = acc.type === 'credito' ? 'credito' : acc.type === 'dinheiro' ? 'dinheiro' : null;
    if (installments && !method) method = 'credito';
    if (!accountId) {
      if (method === 'credito') { const c = byType('credito'); accountId = c ? c.id : def && def.id; if (!c) issues.push('cartao'); }
      else if (method === 'dinheiro') accountId = (byType('dinheiro') || def || {}).id;
      else accountId = def && def.id;
    }
    if (!method) method = kind === 'in' ? 'pix' : null;

    // 5. descrição, cliente/estabelecimento
    const rest = tk.filter((t) => !t.used);
    let lead = null;
    while (rest.length && STOP.has(rest[0].n)) { const s = rest.shift(); if (!lead) lead = s.n; }
    while (rest.length && STOP.has(rest[rest.length - 1].n)) rest.pop();
    // remove "um/uma" logo após a preposição: "por um serviço"
    let words = rest.map((t) => t.o);
    let nwords = rest.map((t) => t.n);
    let party = '';
    let desc = words.join(' ');
    const firstIdx = tk.indexOf(rest[0]);
    if (nwords[0] === 'cliente' && words.length > 1) {
      party = words.slice(1).join(' ');
      desc = 'Cliente ' + party;
    } else {
      // nomes próprios (palavra com inicial maiúscula que não abre a frase)
      const isKw = (t) => (ctx.categories || DEFAULT_CATEGORIES).some((c) => (c.kw || []).includes(t.n) || norm(c.name) === t.n);
      const proper = rest.filter((t) => /^[A-ZÀ-Ý]/.test(t.o) && !STOP.has(t.n) && (tk.indexOf(t) > 0 || !isKw(t)));
      if (proper.length) party = proper.map((t) => t.o).join(' ');
      else if (kind === 'out' && ['na', 'no', 'nas', 'nos', 'em'].includes(lead) && desc && !MEALS.includes(norm(desc))) party = cap(desc);
    }
    if (firstIdx === 0 && desc) desc = cap(desc);
    desc = cap(desc);

    // 6. categoria
    const sug = suggestCategory([desc, party].join(' ') || all, kind, ctx.categories, ctx.learn);
    let categoryId = sug.id;
    if (sug.fallback) {
      // tenta pela frase inteira (ex.: "paguei 350 de energia")
      const s2 = suggestCategory(all, kind, ctx.categories, ctx.learn);
      if (!s2.fallback) categoryId = s2.id;
      else if (kind === 'in' && party && (ctx.categories || DEFAULT_CATEGORIES).some((c) => c.id === 'in-clientes')) categoryId = 'in-clientes';
      else issues.push('categoria');
    }
    if (!desc) {
      const c = (ctx.categories || DEFAULT_CATEGORIES).find((x) => x.id === categoryId);
      desc = c ? c.name : (kind === 'in' ? 'Entrada' : 'Saída');
    }
    if (amount === null) issues.push('valor');

    return finish({ kind, amount, date: dt.date, desc, party, categoryId, method, accountId, toAccountId: null, installments, issues, text });
  }

  function finish(r) {
    r.issues = [...new Set(r.issues)];
    // precisa de confirmação quando falta valor, o tipo é incerto ou a data foi presumida
    r.needsReview = r.issues.some((i) => ['valor', 'tipo', 'data', 'cartao'].includes(i));
    return r;
  }

  const api = { parse, suggestCategory, learnFrom, norm, ymd, parseYmd, addDays, daysInMonth, DEFAULT_CATEGORIES, MONTHS, WEEKDAYS, tokenize, hasWord };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FluxoParser = api;
})(typeof self !== 'undefined' ? self : this);
