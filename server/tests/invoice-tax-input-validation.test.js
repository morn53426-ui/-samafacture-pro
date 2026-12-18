const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseTvaPercent } = require('../../public/js/decimal-input');

test('parse les taux de TVA décimaux avec une virgule ou un point', () => {
  assert.deepEqual(parseTvaPercent('18'), { valid: true, value: 18, error: '' });
  assert.deepEqual(parseTvaPercent('18,5'), { valid: true, value: 18.5, error: '' });
  assert.deepEqual(parseTvaPercent('33,35'), { valid: true, value: 33.35, error: '' });
  assert.deepEqual(parseTvaPercent('33.35'), { valid: true, value: 33.35, error: '' });
  assert.deepEqual(parseTvaPercent('100,00'), { valid: true, value: 100, error: '' });
  assert.deepEqual(parseTvaPercent(''), { valid: true, value: 0, error: '' });
});

test('refuse les taux de TVA hors de la plage 0–100 %', () => {
  const tooHigh = parseTvaPercent('3335');
  assert.equal(tooHigh.valid, false);
  assert.equal(tooHigh.value, null);
  assert.match(tooHigh.error, /0 et 100/);

  const overHundred = parseTvaPercent('100,01');
  assert.equal(overHundred.valid, false);
  assert.equal(overHundred.value, null);

  const negative = parseTvaPercent('-1');
  assert.equal(negative.valid, false);
});

test('refuse les formats ambigus et les taux dépassant deux décimales', () => {
  for (const value of ['1 000', '1.000,00', '18,555', 'abc', '18,,5']) {
    assert.equal(parseTvaPercent(value).valid, false, 'Valeur refusée : ' + value);
  }
});
