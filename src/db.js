import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const DEFAULT_CATEGORIES = [
  ['Mercado', 1500_00, 'mercado, supermercado, feira, hortifruti, sacolao, padaria, acougue, atacadao, assai, carrefour, pao de acucar'],
  ['Alimentação', 800_00, 'restaurante, ifood, lanche, almoco, jantar, pizza, cafe, bar, hamburguer, delivery, rappi, sorvete'],
  ['Transporte', 600_00, 'uber, gasolina, combustivel, posto, estacionamento, onibus, metro, pedagio, taxi, etanol, oficina'],
  ['Casa', 3000_00, 'aluguel, condominio, luz, energia, agua, gas, internet, iptu, limpeza, manutencao, diarista'],
  ['Saúde', 500_00, 'farmacia, remedio, medico, consulta, exame, dentista, plano, academia, drogaria'],
  ['Lazer', 500_00, 'cinema, show, viagem, netflix, spotify, streaming, passeio, jogo, ingresso, hotel'],
  ['Compras', 500_00, 'roupa, sapato, amazon, shopee, mercado livre, presente, eletronico, shein, loja'],
  ['Educação', 300_00, 'curso, escola, livro, faculdade, mensalidade, material'],
  ['Pets', 300_00, 'pet, racao, veterinario, petshop, banho e tosa'],
  ['Outros', 300_00, ''],
];

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS members (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT NOT NULL UNIQUE
    );
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      monthly_limit_cents INTEGER NOT NULL DEFAULT 0,
      keywords TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY,
      member_id INTEGER REFERENCES members(id),
      category_id INTEGER REFERENCES categories(id),
      amount_cents INTEGER NOT NULL,
      description TEXT NOT NULL,
      date TEXT NOT NULL,              -- YYYY-MM-DD
      source TEXT NOT NULL DEFAULT 'web', -- web | whatsapp
      raw_message TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(date);
  `);

  const count = db.prepare('SELECT COUNT(*) AS n FROM categories').get().n;
  if (count === 0) {
    const ins = db.prepare('INSERT INTO categories (name, monthly_limit_cents, keywords) VALUES (?, ?, ?)');
    for (const [name, limit, kw] of DEFAULT_CATEGORIES) ins.run(name, limit, kw);
  }
  return db;
}

/** "Ana:5511999990001,Pedro:5511999990002" -> upsert dos membros */
export function syncMembers(db, membersEnv = '') {
  const upsert = db.prepare(
    'INSERT INTO members (name, phone) VALUES (?, ?) ON CONFLICT(phone) DO UPDATE SET name = excluded.name'
  );
  for (const entry of membersEnv.split(',').map((s) => s.trim()).filter(Boolean)) {
    const [name, phone] = entry.split(':').map((s) => s.trim());
    if (name && phone) upsert.run(name, phone.replace(/\D/g, ''));
  }
}

export function listCategories(db) {
  return db
    .prepare('SELECT id, name, monthly_limit_cents AS limitCents, keywords FROM categories ORDER BY id')
    .all()
    .map((c) => ({ ...c, keywords: c.keywords.split(',').map((k) => k.trim()).filter(Boolean) }));
}
