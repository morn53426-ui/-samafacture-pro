const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const {
  addInvoiceBalances,
  amountToCents,
  computeInvoiceBalance
} = require('../utils/invoice-balance');

describe('Solde de facture après avoirs validés', () => {
  test('les calculs restent exacts au centime et ne transforment pas un avoir en paiement', () => {
    const balance = computeInvoiceBalance({
      total: '1 000.00',
      montant_paye: '200.00',
      montant_avoirs_valides: '300.00'
    });

    // Une chaîne contenant un séparateur de milliers n'est pas une valeur DB valide.
    assert.equal(balance.balance_valid, false);
    assert.equal(amountToCents('1000.00'), 100000n);
    assert.equal(amountToCents('0.01'), 1n);

    const exact = computeInvoiceBalance({
      total: '1000.00',
      montant_paye: '200.00',
      montant_avoirs_valides: '300.00'
    });
    assert.equal(exact.balance_valid, true);
    assert.equal(exact.montant_avoirs_valides, 300);
    assert.equal(exact.total_net_ttc, 700);
    assert.equal(exact.solde_restant, 500);
    assert.equal(exact.solde_crediteur_client, 0);
    assert.equal(exact.etat_reglement, 'partiellement_reglee');
  });

  test('un avoir validé après encaissement fait apparaître un crédit client, sans diminuer les encaissements', () => {
    const balance = computeInvoiceBalance({
      total: '1000.00',
      montant_paye: '1000.00',
      montant_avoirs_valides: '250.00'
    });
    assert.equal(balance.total_net_ttc, 750);
    assert.equal(balance.solde_restant, 0);
    assert.equal(balance.solde_crediteur_client, 250);
    assert.equal(balance.etat_reglement, 'credit_client');
  });

  test('un avoir intégral solde commercialement la facture sans la marquer payée', () => {
    const balance = computeInvoiceBalance({
      total: '1000.00',
      montant_paye: '0.00',
      montant_avoirs_valides: '1000.00'
    });
    assert.equal(balance.total_net_ttc, 0);
    assert.equal(balance.solde_restant, 0);
    assert.equal(balance.solde_crediteur_client, 0);
    assert.equal(balance.etat_reglement, 'soldee_par_avoir');
  });

  test('un montant encaissé supérieur au TTC initial est une incohérence bloquante', () => {
    const balance = computeInvoiceBalance({ total: '1000.00', montant_paye: '1000.01', montant_avoirs_valides: '0.00' });
    assert.equal(balance.balance_valid, false);
    assert.equal(balance.anomalie_encaissements_superieurs_facture, true);
  });

  test('un cumul d’avoirs supérieur au TTC est une anomalie bloquante', () => {
    const balance = computeInvoiceBalance({
      total: '1000.00',
      montant_paye: '0.00',
      montant_avoirs_valides: '1000.01'
    });
    assert.equal(balance.balance_valid, false);
    assert.equal(balance.anomalie_avoirs_superieurs_facture, true);
    assert.equal(balance.solde_restant, 0);
  });

  test('les soldes sont enrichis en une seule lecture isolée par entreprise', async () => {
    const calls = [];
    const fakeConnection = {
      async query(sql, params) {
        calls.push({ sql, params });
        return [[
          { facture_id: 11, total: '125.00' }
        ]];
      }
    };
    const invoices = await addInvoiceBalances(fakeConnection, 7, [
      { id: 11, total: '500.00', montant_paye: '100.00' },
      { id: 12, total: '300.00', montant_paye: '300.00' }
    ]);

    assert.equal(calls.length, 1);
    assert.match(calls[0].sql, /user_id = \?/);
    assert.match(calls[0].sql, /statut = 'valide'/);
    assert.deepEqual(calls[0].params, [7, 11, 12]);
    assert.equal(invoices[0].montant_avoirs_valides, 125);
    assert.equal(invoices[0].total_net_ttc, 375);
    assert.equal(invoices[0].solde_restant, 275);
    assert.equal(invoices[1].montant_avoirs_valides, 0);
    assert.equal(invoices[1].solde_restant, 0);
  });
});
