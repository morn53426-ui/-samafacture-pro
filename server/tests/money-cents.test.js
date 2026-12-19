'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { toCents, fromCents, addAmounts, subtractAmountsFloor, sumAmounts, multiplyAmounts } = require('../utils/money-cents');

test('addition et somme sans erreur flottante', () => {
  assert.equal(addAmounts(0.1, 0.2), 0.3);
  assert.equal(sumAmounts(['0.10', '0.20', '0.30', '19.99', '0.01']), 20.6);
  assert.equal(sumAmounts(Array(1000).fill('0.1')), 100);
});

test('quantité × prix : arrondi demi vers le haut au centime', () => {
  assert.equal(multiplyAmounts('3', '0.1'), 0.3);
  assert.equal(multiplyAmounts('1.5', '19.99'), 29.99); // 29.985 -> 29.99
  assert.equal(multiplyAmounts('0.333', '100'), 33.3);
  assert.equal(multiplyAmounts('2', '1234.565'), 2469.13); // seul le total est arrondi
  assert.equal(multiplyAmounts('1000', '0.005'), 5); // pas d'arrondi préalable du prix
  assert.equal(multiplyAmounts('1000000', '99999.99'), 99999990000);
});

test('valeurs invalides rejetées', () => {
  assert.throws(() => multiplyAmounts('abc', '1'));
  assert.throws(() => multiplyAmounts('-1', '1'));
  assert.throws(() => multiplyAmounts('1', 'NaN'));
  assert.equal(toCents('12,50'), null);
});

test('soustraction plancher et conversion', () => {
  assert.equal(subtractAmountsFloor('10.00', '10.01'), 0);
  assert.equal(subtractAmountsFloor('10.10', '0.20'), 9.9);
  assert.equal(fromCents(toCents('1234.565')), 1234.57);
});
