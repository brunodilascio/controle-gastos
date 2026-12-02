import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMessage, toCents } from '../src/parser.js';
import { openDb, syncMembers, listCategories } from '../src/db.js';
import { handleMessage, samePhone } from '../src/service.js';

const db = openDb(':memory:');
const categories = listCategories(db);
const ctx = { today: '2026-12-01', categories };
const cat = (id) => categories.find((c) => c.id === id)?.name;

test('valores em formatos brasileiros', () => {
  assert.equal(toCents('32,90'), 3290);
  assert.equal(toCents('1.234,56'), 123456);
  assert.equal(toCents('12.50'), 1250);
  assert.equal(toCents('1.500'), 150000);
  assert.equal(toCents('50'), 5000);
});

test('gastos com categoria por palavra-chave', () => {
  const cases = [
    ['mercado 235,90', 23590, 'Mercado', 'mercado'],
    ['Gastei 42 no iFood', 4200, 'Alimentação', 'ifood'],
    ['uber 18,50', 1850, 'Transporte', 'uber'],
    ['R$ 1.200 aluguel', 120000, 'Casa', 'aluguel'],
    ['compra no mercado livre 89,90', 8990, 'Compras', 'compra mercado livre'],
    ['Farmácia 60', 6000, 'Saúde', 'farmacia'],
    ['coisa aleatória 10', 1000, 'Outros', 'coisa aleatoria'],
    ['presente 120 #lazer', 12000, 'Lazer', 'presente'],
  ];
  for (const [msg, cents, category, desc] of cases) {
    const p = parseMessage(msg, ctx);
    assert.equal(p.type, 'expense', msg);
    assert.equal(p.cents, cents, msg);
    assert.equal(cat(p.categoryId), category, msg);
    assert.equal(p.description, desc, msg);
  }
});

test('datas', () => {
  assert.equal(parseMessage('uber 20 ontem', ctx).date, '2026-11-30');
  assert.equal(parseMessage('padaria 15 anteontem', ctx).date, '2026-11-29');
  assert.equal(parseMessage('farmácia 60 15/11', ctx).date, '2026-11-15');
  assert.equal(parseMessage('farmácia 60 25/12', ctx).date, '2025-12-25');
  assert.equal(parseMessage('mercado 100', ctx).date, '2026-12-01');
});

test('comandos', () => {
  assert.equal(parseMessage('Resumo', ctx).name, 'summary');
  assert.equal(parseMessage('desfazer', ctx).name, 'undo');
  const l = parseMessage('limite mercado 1.800', ctx);
  assert.equal(l.name, 'set_limit');
  assert.equal(l.cents, 180000);
  assert.equal(parseMessage('limite xyz 10', ctx).type, 'error');
  assert.equal(parseMessage('oi tudo bem?', ctx).type, 'unknown');
});

test('telefone com e sem nono dígito', () => {
  assert.ok(samePhone('5511999990001', '551199990001'));
  assert.ok(!samePhone('5511999990001', '5511999990002'));
});

test('fluxo completo com alerta de limite e aviso para o parceiro', () => {
  syncMembers(db, 'Ana:5511999990001,Pedro:5511999990002');
  const ana = db.prepare("SELECT * FROM members WHERE name='Ana'").get();
  handleMessage(db, ana, 'limite lazer 100');
  let r = handleMessage(db, ana, 'cinema 50');
  assert.match(r.reply, /50,00/);
  assert.equal(r.broadcast, undefined);
  r = handleMessage(db, ana, 'show 35');
  assert.match(r.reply, /85% do limite/);
  assert.match(r.broadcast, /Ana registrou/);
  r = handleMessage(db, ana, 'netflix 40');
  assert.match(r.reply, /estourou/);
  r = handleMessage(db, ana, 'desfazer');
  assert.match(r.reply, /Apagado/);
  assert.match(handleMessage(db, ana, 'resumo').reply, /Resumo/);
});
