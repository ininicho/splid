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
