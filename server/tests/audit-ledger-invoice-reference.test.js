'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeMetadata } = require('../utils/audit-ledger');

test('une référence API générée est conservée', () => {
  const metadata = normalizeMetadata({ invoice_number: 'API-2026-0920787765' });
  assert.equal(metadata.invoice_number, 'API-2026-0920787765');
});
test('un numéro de carte reste masqué', () => {
  const metadata = normalizeMetadata({ payment_reference: '4111111111111111' });
  assert.equal(metadata.payment_reference, '[REDACTED_CARD_NUMBER]');
});
test('une référence API malformée reste soumise au masquage générique', () => {
  const metadata = normalizeMetadata({ malformed: 'API-2026-0920787765123' });
  assert.equal(metadata.malformed, 'API-[REDACTED_CARD_NUMBER]');
});
