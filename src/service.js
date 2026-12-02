import { listCategories } from './db.js';
import { parseMessage } from './parser.js';

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const money = (cents) => BRL.format((cents || 0) / 100);

export function todayISO(tz = process.env.TZ || 'America/Sao_Paulo') {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

const daysInMonth = (month) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/** Compara telefones tolerando o 9º dígito de celulares brasileiros (WhatsApp às vezes omite). */
export function samePhone(a, b) {
  const variants = (p) => {
    const d = String(p).replace(/\D/g, '');
    const v = new Set([d]);
    if (/^55\d{2}9\d{8}$/.test(d)) v.add(d.slice(0, 4) + d.slice(5));
    if (/^55\d{2}\d{8}$/.test(d)) v.add(`${d.slice(0, 4)}9${d.slice(4)}`);
    return v;
  };
  const va = variants(a);
  return [...variants(b)].some((x) => va.has(x));
}

export function findMemberByPhone(db, phone) {
  return db.prepare('SELECT * FROM members').all().find((m) => samePhone(m.phone, phone)) || null;
}

export function addExpense(db, { memberId, categoryId, cents, description, date, source = 'web', raw = null }) {
  const r = db
    .prepare(
      'INSERT INTO expenses (member_id, category_id, amount_cents, description, date, source, raw_message) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    .run(memberId ?? null, categoryId ?? null, cents, description, date, source, raw);
  return Number(r.lastInsertRowid);
}

function categorySpent(db, categoryId, month) {
  return db
    .prepare("SELECT COALESCE(SUM(amount_cents),0) AS s FROM expenses WHERE category_id = ? AND substr(date,1,7) = ?")
    .get(categoryId, month).s;
}

export function getSummary(db, month = todayISO().slice(0, 7)) {
  const today = todayISO();
  const cats = listCategories(db);
  const spentByCat = new Map(
    db
      .prepare("SELECT category_id AS id, SUM(amount_cents) AS s FROM expenses WHERE substr(date,1,7) = ? GROUP BY category_id")
      .all(month)
      .map((r) => [r.id, r.s])
  );
  const categories = cats.map((c) => {
    const spent = spentByCat.get(c.id) || 0;
    return { id: c.id, name: c.name, keywords: c.keywords, limit: c.limitCents, spent, pct: c.limitCents ? spent / c.limitCents : null };
  });

  const members = db
    .prepare(
      `SELECT m.id, m.name, COALESCE(SUM(e.amount_cents),0) AS spent
       FROM members m LEFT JOIN expenses e ON e.member_id = m.id AND substr(e.date,1,7) = ?
       GROUP BY m.id ORDER BY m.id`
    )
    .all(month);

  const dim = daysInMonth(month);
  const dailyRows = new Map(
    db
      .prepare("SELECT CAST(substr(date,9,2) AS INTEGER) AS d, SUM(amount_cents) AS s FROM expenses WHERE substr(date,1,7) = ? GROUP BY d")
      .all(month)
      .map((r) => [r.d, r.s])
  );
  const daily = Array.from({ length: dim }, (_, i) => ({ day: i + 1, spent: dailyRows.get(i + 1) || 0 }));

  const history = db
    .prepare(
      `SELECT substr(date,1,7) AS month, SUM(amount_cents) AS spent FROM expenses
       WHERE substr(date,1,7) <= ? GROUP BY month ORDER BY month DESC LIMIT 6`
    )
    .all(month)
    .reverse();

  const spent = categories.reduce((a, c) => a + c.spent, 0);
  const limit = categories.reduce((a, c) => a + c.limit, 0);
  const currentMonth = today.slice(0, 7);
  const elapsed = month < currentMonth ? dim : month > currentMonth ? 0 : Number(today.slice(8, 10));
  // Com poucos dias, contas fixas do início do mês (aluguel etc.) distorcem a projeção
  const projected = elapsed >= 5 ? Math.round((spent / elapsed) * dim) : null;

  return {
    month,
    today,
    daysInMonth: dim,
    daysElapsed: elapsed,
    totals: { spent, limit, remaining: limit - spent, projected },
    categories,
    members,
    daily,
    history,
  };
}

export function listExpenses(db, month, limit = 500) {
  return db
    .prepare(
      `SELECT e.id, e.amount_cents AS cents, e.description, e.date, e.source, e.created_at AS createdAt,
              c.id AS categoryId, c.name AS category, m.id AS memberId, m.name AS member
       FROM expenses e LEFT JOIN categories c ON c.id = e.category_id LEFT JOIN members m ON m.id = e.member_id
       WHERE (? IS NULL OR substr(e.date,1,7) = ?)
       ORDER BY e.date DESC, e.id DESC LIMIT ?`
    )
    .all(month ?? null, month ?? null, limit);
}

/** Retorna alerta se o gasto fez a categoria cruzar 80% ou 100% do limite. */
function limitAlert(cat, before, after) {
  if (!cat.limitCents) return null;
  for (const t of [1, 0.8]) {
    const line = cat.limitCents * t;
    if (before < line && after >= line) {
      const pct = Math.round((after / cat.limitCents) * 100);
      return t === 1
        ? `🚨 *${cat.name}* estourou o limite: ${money(after)} de ${money(cat.limitCents)} (${pct}%).`
        : `⚠️ *${cat.name}* chegou a ${pct}% do limite: ${money(after)} de ${money(cat.limitCents)}. Restam ${money(cat.limitCents - after)}.`;
    }
  }
  return null;
}

const HELP = `*Como registrar um gasto* 💸
Mande o valor e o que foi, por exemplo:
• _mercado 235,90_
• _gastei 42 no ifood_
• _uber 18,50 ontem_
• _farmácia 60 15/11_
• _presente 120 #lazer_ (força a categoria)

*Comandos*
• *resumo* – gastos do mês x limites
• *limites* – limites por categoria
• *limite mercado 1500* – altera um limite
• *ultimos* – últimos lançamentos
• *desfazer* – apaga seu último lançamento
• *categorias* – lista categorias`;

/**
 * Processa uma mensagem de um membro.
 * @returns {{ reply: string, broadcast?: string }} broadcast = aviso para os outros membros
 */
export function handleMessage(db, member, text) {
  const today = todayISO();
  const month = today.slice(0, 7);
  const categories = listCategories(db);
  const parsed = parseMessage(text, { today, categories });

  if (parsed.type === 'error') return { reply: parsed.message };
  if (parsed.type === 'unknown')
    return { reply: 'Não entendi 🤔 Envie algo como *mercado 120,50* ou *ajuda* para ver os comandos.' };

  if (parsed.type === 'expense') {
    const cat = categories.find((c) => c.id === parsed.categoryId);
    const exMonth = parsed.date.slice(0, 7);
    const before = cat ? categorySpent(db, cat.id, exMonth) : 0;
    addExpense(db, {
      memberId: member.id,
      categoryId: parsed.categoryId,
      cents: parsed.cents,
      description: parsed.description,
      date: parsed.date,
      source: 'whatsapp',
      raw: parsed.raw,
    });
    const after = before + parsed.cents;
    const dateLabel = parsed.date === today ? '' : ` em ${parsed.date.split('-').reverse().join('/')}`;
    let reply = `✅ ${money(parsed.cents)} – ${parsed.description} (*${cat?.name ?? 'Sem categoria'}*)${dateLabel}`;
    if (cat?.limitCents) {
      reply += `\n${cat.name}: ${money(after)} de ${money(cat.limitCents)} (${Math.round((after / cat.limitCents) * 100)}%)`;
    }
    const alert = cat ? limitAlert(cat, before, after) : null;
    if (alert) reply += `\n\n${alert}`;
    reply += '\n_Categoria errada? Envie *desfazer* e mande de novo com #categoria._';
    return {
      reply,
      broadcast: alert ? `${member.name} registrou ${money(parsed.cents)} (${parsed.description}).\n${alert}` : undefined,
    };
  }

  switch (parsed.name) {
    case 'help':
      return { reply: HELP };

    case 'categories':
      return { reply: `*Categorias*\n${categories.map((c) => `• ${c.name}`).join('\n')}\n\nUse #nome para forçar uma categoria.` };

    case 'summary': {
      const s = getSummary(db, month);
      const lines = s.categories
        .filter((c) => c.spent || c.limit)
        .sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0))
        .map((c) => {
          const icon = c.pct == null ? '•' : c.pct >= 1 ? '🔴' : c.pct >= 0.8 ? '🟡' : '🟢';
          return `${icon} ${c.name}: ${money(c.spent)}${c.limit ? ` / ${money(c.limit)}` : ''}`;
        });
      const who = s.members.map((m) => `${m.name}: ${money(m.spent)}`).join(' · ');
      return {
        reply:
          `*Resumo de ${month.split('-').reverse().join('/')}*\n` +
          `Gasto: *${money(s.totals.spent)}* de ${money(s.totals.limit)}\n` +
          `Restante: ${money(s.totals.remaining)}\n` +
          (s.totals.projected != null ? `Projeção p/ o mês: ${money(s.totals.projected)}\n` : '') + '\n' +
          `${lines.join('\n')}\n\n👥 ${who}`,
      };
    }

    case 'limits':
      return {
        reply: `*Limites mensais*\n${categories.map((c) => `• ${c.name}: ${money(c.limitCents)}`).join('\n')}\n\nPara alterar: *limite mercado 1500*`,
      };

    case 'set_limit': {
      db.prepare('UPDATE categories SET monthly_limit_cents = ? WHERE id = ?').run(parsed.cents, parsed.categoryId);
      const cat = categories.find((c) => c.id === parsed.categoryId);
      return {
        reply: `✅ Limite de *${cat.name}* agora é ${money(parsed.cents)}.`,
        broadcast: `${member.name} alterou o limite de *${cat.name}* para ${money(parsed.cents)}.`,
      };
    }

    case 'recent': {
      const rows = listExpenses(db, null, 10);
      if (!rows.length) return { reply: 'Nenhum gasto registrado ainda.' };
      return {
        reply: `*Últimos lançamentos*\n${rows
          .map((r) => `• ${r.date.slice(8)}/${r.date.slice(5, 7)} ${money(r.cents)} – ${r.description} (${r.category ?? '-'}, ${r.member ?? '-'})`)
          .join('\n')}`,
      };
    }

    case 'undo': {
      const last = db
        .prepare('SELECT id, amount_cents, description FROM expenses WHERE member_id = ? ORDER BY id DESC LIMIT 1')
        .get(member.id);
      if (!last) return { reply: 'Você ainda não tem lançamentos para desfazer.' };
      db.prepare('DELETE FROM expenses WHERE id = ?').run(last.id);
      return { reply: `🗑️ Apagado: ${money(last.amount_cents)} – ${last.description}` };
    }
  }
  return { reply: HELP };
}
