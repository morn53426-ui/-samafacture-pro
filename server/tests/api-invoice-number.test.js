const { test } = require('node:test');
const assert = require('node:assert/strict');
const { genererNumeroFactureApi } = require('../utils/api-invoice-number');

test('un numéro API tiré uniquement en chiffres contient quand même une lettre', () => {
  const numero = genererNumeroFactureApi('2026', Buffer.from([0x09, 0x20, 0x78, 0x77, 0x65]));
  assert.match(numero, /^API-2026-[0-9A-F]{10}$/);
  assert.match(numero, /[A-F]/);
  assert.notEqual(numero, 'API-2026-0920787765');
});

test('un numéro API normal est conservé tel quel', () => {
  assert.equal(genererNumeroFactureApi('2026', Buffer.from([0xab, 0xcd, 0xef, 0x01, 0x23])), 'API-2026-ABCDEF0123');
});

test('1000 numéros aléatoires ne ressemblent jamais à un numéro de carte', () => {
  for (let i = 0; i < 1000; i++) {
    const n = genererNumeroFactureApi('2026');
    assert.match(n, /[A-F]/, n);
  }
});
