import { test } from 'node:test';
import assert from 'node:assert/strict';
import { split, debts } from '../src/money.js';

test('split keeps every cent', () => {
  assert.deepEqual(split(1000, [1, 2, 3]), [[1, 334], [2, 333], [3, 333]]);
});

test('debts net both directions and payments close them', () => {
  const rows = [
    { payer: 1, member: 1, cents: 500 },
    { payer: 1, member: 2, cents: 500 }, // 2 owes 1
    { payer: 2, member: 1, cents: 200 }, // 1 owes 2
  ];
  assert.deepEqual(debts(rows), [{ from: 2, to: 1, cents: 300 }]);
  assert.deepEqual(debts([...rows, { payer: 2, member: 1, cents: 300 }]), []);
});

test('debts skip the middle person', () => {
  const rows = [
    { payer: 2, member: 1, cents: 1000 }, // 1 owes 2
    { payer: 3, member: 2, cents: 1000 }, // 2 owes 3
  ];
  assert.deepEqual(debts(rows), [{ from: 1, to: 3, cents: 1000 }]);
});

test('debts find groups that settle among themselves', () => {
  // Paying largest to largest would take 4 transfers here.
  const rows = [
    { payer: 2, member: 1, cents: 300 },
    { payer: 2, member: 3, cents: 300 },
    { payer: 5, member: 4, cents: 400 },
  ];
  assert.equal(debts(rows).length, 3);
});

test('debts settle everyone, also above the exact-search limit', () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({ payer: (i * 7) % 20, member: (i * 11 + 3) % 20, cents: 100 + i * 37 }));
  const paid = debts(rows).map((d) => ({ payer: d.from, member: d.to, cents: d.cents }));
  assert.ok(paid.length > 0 && paid.length < 20);
  assert.deepEqual(debts([...rows, ...paid]), []);
});
