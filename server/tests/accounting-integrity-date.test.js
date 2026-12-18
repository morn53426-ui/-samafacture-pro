'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { assertNotFuture } = require('../utils/accounting-integrity');

test('assertNotFuture utilise la date civile du fuseau de l’entreprise', () => {
  // À cet instant UTC, Kiritimati est déjà au 18 décembre, Dakar est au 17.
  const now = new Date('2026-12-17T12:00:00.000Z');

  assert.doesNotThrow(() => assertNotFuture('2026-12-18', 'Pacific/Kiritimati', now));
  assert.doesNotThrow(() => assertNotFuture('2026-12-17', 'Africa/Dakar', now));

  assert.throws(
    () => assertNotFuture('2026-12-18', 'Africa/Dakar', now),
    error => error && error.code === 'DATE_FUTURE'
  );
  assert.throws(
    () => assertNotFuture('2026-12-18', 'America/Adak', now),
    error => error && error.code === 'DATE_FUTURE'
  );
});
