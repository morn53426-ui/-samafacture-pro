const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { amountToCents, resolveInvoiceStatus, invoiceStatusSql } = require('../services/invoice-status');

describe('Statut canonique de facture', () => {
  const today = '2026-12-23';
  test('une facture intégralement réglée est payée même si le statut stocké est en attente', () => {
    assert.equal(resolveInvoiceStatus({ type: 'facture', statut: 'en_attente', total: '100.00', montant_paye: '100.00' }, today), 'payee');
  });
  test('une facture partiellement réglée échue est en retard', () => {
    assert.equal(resolveInvoiceStatus({ type: 'facture', statut: 'en_attente', total: '100.00', montant_paye: '25.00', date_echeance: '2026-12-22' }, today), 'en_retard');
  });
  test('une facture non échue avec paiement partiel reste en attente', () => {
    assert.equal(resolveInvoiceStatus({ type: 'facture', statut: 'en_retard', total: '100.00', montant_paye: '25.00', date_echeance: '2026-12-24' }, today), 'en_attente');
  });
  test('une facture annulée reste annulée même si elle est intégralement réglée', () => {
    assert.equal(resolveInvoiceStatus({ type: 'facture', statut: 'annulee', total: '100.00', montant_paye: '100.00' }, today), 'annulee');
  });
  test('un devis conserve son statut documentaire', () => {
    assert.equal(resolveInvoiceStatus({ type: 'devis', statut: 'en_attente', total: '100.00', montant_paye: 0, date_echeance: '2026-01-01' }, today), 'en_attente');
  });
  test('les valeurs financières invalides ne sont pas transformées en statut payé', () => {
    assert.equal(resolveInvoiceStatus({ type: 'facture', statut: 'en_attente', total: 'invalide', montant_paye: '100' }, today), 'en_attente');
    assert.equal(amountToCents('1.005'), null);
    assert.equal(amountToCents('1.01'), 101n);
  });
  test('l’expression SQL n’accepte que les alias internes', () => {
    assert.throws(() => invoiceStatusSql('f; DROP TABLE factures'), TypeError);
    assert.match(invoiceStatusSql('f'), /date_echeance < \?/);
  });
});

test('une facture soldée par avoir n’est ni en retard ni payée', () => {
  const { resolveInvoiceStatus } = require('../services/invoice-status');
  const facture = { type: 'facture', statut: 'en_attente', total: '100.00', montant_paye: '40.00',
    date_echeance: '2020-01-01' };
  assert.equal(resolveInvoiceStatus({ ...facture, montant_avoirs_valides: 60 }, '2026-12-24'), 'en_attente');
  assert.equal(resolveInvoiceStatus({ ...facture, statut: 'en_retard', montant_avoirs_valides: 60 }, '2026-12-24'), 'en_attente');
  assert.equal(resolveInvoiceStatus({ ...facture, montant_avoirs_valides: 30 }, '2026-12-24'), 'en_retard');
});
