import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

// Two things Workers provide and Node does not: .html imports and subtle.timingSafeEqual.
registerHooks({
  load: (url, context, next) => url.endsWith('.html')
    ? { format: 'module', source: 'export default ""', shortCircuit: true }
    : next(url, context),
});
crypto.subtle.timingSafeEqual = (a, b) => timingSafeEqual(new Uint8Array(a), new Uint8Array(b));
const { default: worker } = await import('../src/index.js');

// The parts of D1 the app uses, on an in-memory SQLite database.
function fakeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  const prepare = (sql, args = []) => {
    const exec = () => {
      const params = sql.includes('?1') ? [Object.fromEntries(args.map((v, i) => [`?${i + 1}`, v]))] : args;
      const statement = db.prepare(sql);
      return /^\s*SELECT/.test(sql) ? { results: statement.all(...params) } : { meta: statement.run(...params) };
    };
    return { bind: (...values) => prepare(sql, values), all: async () => exec(), run: async () => exec(), exec };
  };
  const batch = async (statements) => {
    db.exec('BEGIN');
    try {
      const out = statements.map((s) => s.exec());
      db.exec('COMMIT');
      return out;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };
  return { prepare, batch };
}

// Signed in, with Ann (1) and Bob (2). Bob owes Ann $25.
async function setup() {
  const env = { ACCESS_CODE: 'test', DB: fakeD1(), LOGIN_LIMIT: { limit: async () => ({ success: true }) } };
  let cookie = '';
  const send = (method, path, body) => worker.fetch(new Request('https://splid.test' + path, {
    method, headers: { Origin: 'https://splid.test', Cookie: cookie }, body: body && JSON.stringify(body),
  }), env);
  const post = (path, body) => send('POST', path, body);
  cookie = (await post('/login', { code: 'test' })).headers.get('Set-Cookie').split(';')[0];
  await post('/api/members', { name: 'Ann' });
  await post('/api/members', { name: 'Bob' });
  const expense = { id: randomUUID(), description: 'food', amount: 5000, paidBy: 1, sharedWith: [1, 2] };
  assert.deepEqual(await (await post('/api/expenses', expense)).json(), { ok: true });
  const state = async () => (await send('GET', '/api/state')).json();
  const pay = async (from, to, amount, last) => {
    last ??= (await state()).entries[0].id;
    return (await post('/api/settle', { id: randomUUID(), from, to, amount, last })).status;
  };
  return { post, expense, state, pay };
}

test('resending a saved expense keeps the first amount and says so', async () => {
  const { post, expense, state } = await setup();
  const res = await post('/api/expenses', { ...expense, amount: 6000 });
  assert.deepEqual(await res.json(), { ok: true, duplicate: true });
  assert.deepEqual((await state()).debts, [{ from: 2, to: 1, cents: 2500 }]);
});

test('a payment cannot exceed the debt, go the wrong way, or repeat', async () => {
  const { state, pay } = await setup();
  assert.equal(await pay(2, 1, 2501), 409);
  assert.equal(await pay(1, 2, 2500), 409);
  assert.equal((await state()).entries.length, 1);
  assert.equal(await pay(2, 1, 2500), 200);
  assert.equal(await pay(2, 1, 2500), 409);
  const { entries, debts } = await state();
  assert.equal(entries.length, 2);
  assert.deepEqual(debts, []);
});

test('two people marking the same payment record it once', async () => {
  const { post, state, pay } = await setup();
  await post('/api/members', { name: 'Cy' });
  await post('/api/members', { name: 'Di' });
  // Bob now owes 5000 in total and Ann is owed 5000, so the balances alone would allow 2500 twice.
  await post('/api/expenses', { id: randomUUID(), description: 'a', amount: 2500, paidBy: 3, sharedWith: [2] });
  await post('/api/expenses', { id: randomUUID(), description: 'b', amount: 2500, paidBy: 1, sharedWith: [4] });
  const last = (await state()).entries[0].id;
  assert.equal(await pay(2, 1, 2500, last), 200);
  assert.equal(await pay(2, 1, 2500, last), 409);
});

test('a debt can be paid to someone who never shared an expense with you', async () => {
  const { post, state, pay } = await setup();
  await post('/api/members', { name: 'Cy' });
  await post('/api/expenses', { id: randomUUID(), description: 'a', amount: 2500, paidBy: 3, sharedWith: [1] });
  assert.deepEqual((await state()).debts, [{ from: 2, to: 3, cents: 2500 }]);
  assert.equal(await pay(2, 3, 2500), 200);
  assert.deepEqual((await state()).debts, []);
});
