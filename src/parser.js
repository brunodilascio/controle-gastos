// Interpreta mensagens em português como "gastei 32,90 no ifood" ou "limite mercado 800".

export function normalize(s) {
  return String(s)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const FILLER = new Set([
  'gastei', 'paguei', 'comprei', 'gasto', 'gastamos', 'pagamos', 'compramos', 'foi', 'deu',
  'de', 'do', 'da', 'dos', 'das', 'no', 'na', 'nos', 'nas', 'em', 'com', 'pra', 'para', 'pro',
  'o', 'a', 'os', 'as', 'um', 'uma', 'e', 'reais', 'real', 'r$', 'rs', 'conto', 'contos',
  'hoje', 'ontem', 'anteontem',
]);

/** Converte "1.234,56", "32,90", "12.50", "1.500" ou "50" em centavos. */
export function toCents(raw) {
  let s = raw;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

const AMOUNT_RE = /(?<![\d/])(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)(?![\d/])/;
const DATE_RE = /(?<!\d)(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?!\d)/;

function shiftDate(isoDate, days) {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Acha a categoria cuja palavra-chave mais longa aparece no texto. */
export function guessCategory(text, categories) {
  const norm = ` ${normalize(text)} `;
  let best = null;
  let bestLen = 0;
  for (const cat of categories) {
    const terms = [cat.name, ...(cat.keywords || [])].map(normalize).filter(Boolean);
    for (const t of terms) {
      if (norm.includes(` ${t} `) && t.length > bestLen) {
        best = cat;
        bestLen = t.length;
      }
    }
  }
  return best;
}

export function findCategoryByName(name, categories) {
  const n = normalize(name);
  return (
    categories.find((c) => normalize(c.name) === n) ||
    categories.find((c) => normalize(c.name).startsWith(n)) ||
    null
  );
}

/**
 * @param {string} text
 * @param {{ today: string, categories: {id:number,name:string,keywords:string[]}[] }} ctx
 */
export function parseMessage(text, { today, categories }) {
  const t = normalize(text);
  if (!t) return { type: 'unknown' };

  if (/^(ajuda|help|menu|comandos|\?)$/.test(t)) return { type: 'command', name: 'help' };
  if (/^(resumo|saldo|total|extrato|status)( do mes)?$/.test(t)) return { type: 'command', name: 'summary' };
  if (/^limites?$/.test(t)) return { type: 'command', name: 'limits' };
  if (/^categorias?$/.test(t)) return { type: 'command', name: 'categories' };
  if (/^(ultimos|historico|lista)$/.test(t)) return { type: 'command', name: 'recent' };
  if (/^(desfazer|apagar|cancelar|excluir)( (o )?ultimo)?$/.test(t)) return { type: 'command', name: 'undo' };

  const lim = t.match(/^limite (.+?) (?:r\$\s*)?([\d.,]+)$/);
  if (lim) {
    const cat = findCategoryByName(lim[1], categories);
    const cents = toCents(lim[2]);
    if (!cat) return { type: 'error', message: `Não encontrei a categoria "${lim[1]}". Envie *categorias* para ver a lista.` };
    if (cents == null) return { type: 'error', message: 'Valor inválido.' };
    return { type: 'command', name: 'set_limit', categoryId: cat.id, cents };
  }

  // --- Lançamento de gasto ---
  let rest = t;
  let date = today;

  const dm = rest.match(DATE_RE);
  if (dm) {
    const [, d, m, y] = dm;
    let year = y ? Number(y.length === 2 ? `20${y}` : y) : Number(today.slice(0, 4));
    const iso = `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (!y && iso > today) year -= 1; // "28/12" lançado em janeiro = ano passado
    date = `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    rest = rest.replace(dm[0], ' ');
  } else if (/\banteontem\b/.test(rest)) {
    date = shiftDate(today, -2);
  } else if (/\bontem\b/.test(rest)) {
    date = shiftDate(today, -1);
  }

  const am = rest.match(AMOUNT_RE);
  if (!am) return { type: 'unknown' };
  const cents = toCents(am[1]);
  if (!cents || cents <= 0) return { type: 'unknown' };
  rest = rest.replace(am[0], ' ');

  // Categoria explícita: "#lazer"
  let category = null;
  const tag = rest.match(/#([\w-]+)/);
  if (tag) {
    category = findCategoryByName(tag[1], categories);
    rest = rest.replace(tag[0], ' ');
  }

  const original = String(text).replace(/\s+/g, ' ');
  const description = rest
    .split(' ')
    .filter((w) => w && !FILLER.has(w))
    .join(' ')
    .trim();

  if (!category) category = guessCategory(description, categories);
  if (!category) category = categories.find((c) => normalize(c.name) === 'outros') || categories[0];

  return {
    type: 'expense',
    cents,
    date,
    categoryId: category?.id ?? null,
    description: description || category?.name || 'gasto',
    raw: original,
  };
}
