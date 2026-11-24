import test from 'node:test';
import assert from 'node:assert/strict';
import { consolidateOrderNote, elapsedSeconds, formatElapsed, isDelayed } from '../src/orderPresentation.js';

test('el reloj pasa de 59m 59s a 60m 00s y la demora comienza a los 30 minutos', () => {
  const start = '2026-11-25T10:00:00Z';
  const seconds = delta => elapsedSeconds(start, Date.parse(start) + delta);
  assert.equal(formatElapsed(seconds(3599999)), '59m 59s');
  assert.equal(formatElapsed(seconds(3600000)), '60m 00s');
  assert.equal(formatElapsed(seconds(-1000)), '00m 00s');
  assert.equal(isDelayed('Pendiente', seconds(1799999)), false);
  assert.equal(isDelayed('Pendiente', seconds(1800000)), true);
  assert.equal(isDelayed('Lista', seconds(1800000)), false);
  assert.equal(isDelayed('En preparación', seconds(1800000)), true);
});

test('la nota de comanda reúne las notas anteriores sin repetir instrucciones iguales', () => {
  const line = { name: 'Hamburguesa', note: 'Sin cebolla' };
  assert.equal(consolidateOrderNote('Empacar', [line, line, { name: 'Papas' }]), 'Empacar\nHamburguesa: Sin cebolla');
});
