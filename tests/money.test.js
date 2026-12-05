import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateTotal, formatMoney, priceToCents } from '../src/money.js';

test('precios: cero, decimales y separador local; se rechazan importes ambiguos', () => {
  for (const value of ['0', '0.00', 0]) assert.equal(priceToCents(value), 0);
  assert.equal(priceToCents(' 12,50 '), 1250);
  assert.equal(priceToCents('0.1'), 10);
  for (const value of ['', null, undefined, '-1', '1.234', '1e3', 'NaN', 'Infinity', '100000000', '1,000.00']) {
    assert.equal(priceToCents(value), null, String(value));
  }
  assert.equal(formatMoney(null), 'Sin precio');
});

test('el estimado usa centavos y detecta precios desconocidos', () => {
  const lines = [{ dishId: 'a', quantity: 3, price: '0.10' }, { dishId: 'b', quantity: 1, price: '0.20' }];
  assert.equal(estimateTotal(lines, [{ id: 'a', price: '0.10' }, { id: 'b', price: '0.20' }]), 0.5);
  assert.equal(estimateTotal(lines, []), null);
  assert.equal(estimateTotal(lines, [], true), 0.5);
  assert.equal(estimateTotal([{ dishId: 'a', quantity: 1 }], [], true), null);
});
