'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeMetadata } = require('../utils/audit-ledger');

test('une référence de facture API générée est conservée dans les métadonnées d’audit', () => {
  const metadata = normalizeMetadata({ invoice_number: 'API-2026-0920787765' });
  assert.equal(metadata.invoice_number, 'API-2026-0920787765');
});

test('un numéro de carte présent dans une autre métadonnée reste masqué', () => {
  const metadata = normalizeMetadata({ payment_reference: '4111111111111111' });
  assert.equal(metadata.payment_reference, '[REDACTED_CARD_NUMBER]');
});

test('le format de référence API est strict et ne désactive pas le masquage générique', () => {
  const metadata = normalizeMetadata({
    valid: 'API-2026-0920787765',
    malformed: 'API-2026-0920787765123',
    card: '4111111111111111'
  });
  assert.equal(metadata.valid, 'API-2026-0920787765');
  assert.equal(metadata.malformed, 'API-[REDACTED_CARD_NUMBER]');
  assert.equal(metadata.card, '[REDACTED_CARD_NUMBER]');
});
