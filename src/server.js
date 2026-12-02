import express from 'express';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { openDb, syncMembers, listCategories } from './db.js';
import { addExpense, findMemberByPhone, getSummary, handleMessage, listExpenses, samePhone, todayISO } from './service.js';
import { extractTextMessages, isConfigured, sendText, validSignature } from './whatsapp.js';
import { toCents } from './parser.js';

try {
  process.loadEnvFile();
} catch {
  /* sem .env: usa variáveis do ambiente */
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const db = openDb(process.env.DB_PATH || join(__dirname, '..', 'data', 'gastos.db'));
syncMembers(db, process.env.MEMBERS);

const app = express();
app.use(express.json({ verify: (req, _res, buf) => (req.rawBody = buf) }));

// ---------------- WhatsApp webhook (público, validado por assinatura) ----------------
app.get('/webhook', (req, res) => {
  if (req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === process.env.WHATSAPP_VERIFY_TOKEN) {
    return res.status(200).send(req.query['hub.challenge']);
  }
  res.sendStatus(403);
});

const seen = new Set(); // a Meta pode reenviar o mesmo evento
app.post('/webhook', async (req, res) => {
  if (!validSignature(req.rawBody, req.get('x-hub-signature-256'))) return res.sendStatus(401);
  res.sendStatus(200); // responde rápido; processa em seguida
  for (const msg of extractTextMessages(req.body)) {
    if (seen.has(msg.id)) continue;
    seen.add(msg.id);
    if (seen.size > 1000) seen.delete(seen.values().next().value);
    await processIncoming(msg.from, msg.text);
  }
});

async function processIncoming(from, text) {
  const member = findMemberByPhone(db, from);
  if (!member) {
    console.warn(`[webhook] mensagem ignorada de número não cadastrado: ${from}`);
    return null;
  }
  const result = handleMessage(db, member, text);
  await sendText(from, result.reply);
  if (result.broadcast) {
    const others = db.prepare('SELECT * FROM members').all().filter((m) => !samePhone(m.phone, from));
    for (const o of others) await sendText(o.phone, result.broadcast);
  }
  return result;
}

// ---------------- Dashboard + API (protegidos por senha) ----------------
function auth(req, res, next) {
  const pwd = process.env.DASHBOARD_PASSWORD;
  if (!pwd) return next();
  const [, encoded = ''] = (req.get('authorization') || '').split(' ');
  const given = Buffer.from(Buffer.from(encoded, 'base64').toString().split(':').slice(1).join(':'));
  const want = Buffer.from(pwd);
  if (given.length === want.length && timingSafeEqual(given, want)) return next();
  res.set('WWW-Authenticate', 'Basic realm="Controle de Gastos"').sendStatus(401);
}

app.use(auth);
app.use(express.static(join(__dirname, '..', 'public')));
app.use('/vendor', express.static(join(__dirname, '..', 'node_modules', 'chart.js', 'dist')));

const monthParam = (q) => (/^\d{4}-\d{2}$/.test(q || '') ? q : todayISO().slice(0, 7));

app.get('/api/summary', (req, res) => res.json(getSummary(db, monthParam(req.query.month))));
app.get('/api/expenses', (req, res) => res.json(listExpenses(db, monthParam(req.query.month))));
app.get('/api/members', (_req, res) => res.json(db.prepare('SELECT id, name FROM members ORDER BY id').all()));
app.get('/api/categories', (_req, res) => res.json(listCategories(db)));
app.get('/api/status', (_req, res) => res.json({ whatsapp: isConfigured() }));

app.post('/api/expenses', (req, res) => {
  const { amount, description, date, categoryId, memberId } = req.body || {};
  const cents = typeof amount === 'number' ? Math.round(amount * 100) : toCents(String(amount ?? ''));
  if (!cents || cents <= 0) return res.status(400).json({ error: 'Valor inválido' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return res.status(400).json({ error: 'Data inválida' });
  const id = addExpense(db, {
    memberId: memberId ? Number(memberId) : null,
    categoryId: categoryId ? Number(categoryId) : null,
    cents,
    description: String(description || '').trim() || 'gasto',
    date,
  });
  res.status(201).json({ id });
});

app.delete('/api/expenses/:id', (req, res) => {
  const r = db.prepare('DELETE FROM expenses WHERE id = ?').run(Number(req.params.id));
  res.sendStatus(r.changes ? 204 : 404);
});

app.put('/api/categories/:id', (req, res) => {
  const { limit, keywords } = req.body || {};
  const id = Number(req.params.id);
  if (limit !== undefined) {
    const cents = typeof limit === 'number' ? Math.round(limit * 100) : toCents(String(limit));
    if (cents == null || cents < 0) return res.status(400).json({ error: 'Limite inválido' });
    db.prepare('UPDATE categories SET monthly_limit_cents = ? WHERE id = ?').run(cents, id);
  }
  if (Array.isArray(keywords)) {
    db.prepare('UPDATE categories SET keywords = ? WHERE id = ?').run(keywords.map((k) => String(k).trim()).filter(Boolean).join(', '), id);
  }
  res.sendStatus(204);
});

// Simulador: testa o fluxo do WhatsApp pelo dashboard, sem precisar da Meta
app.post('/api/simulate', async (req, res) => {
  const { memberId, text } = req.body || {};
  const member = db.prepare('SELECT * FROM members WHERE id = ?').get(Number(memberId));
  if (!member) return res.status(400).json({ error: 'Membro não encontrado' });
  const result = handleMessage(db, member, String(text || ''));
  res.json(result);
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => {
  console.log(`Controle de gastos rodando em http://localhost:${port}`);
  console.log(`WhatsApp: ${isConfigured() ? 'configurado' : 'NÃO configurado (respostas só no console / simulador)'}`);
});
