'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { recordInvoiceAccountingTransition } = require('../services/accounting-invoice-lifecycle');

function createConn({
  originalRows = [{ id: 10, journal_id: 1 }],
  events = [],
  entryTotals = { total_debit: 100, total_credit: 100 },
  lines = [
    { compte_id: 1, libelle: 'Client', debit: 100, credit: 0, tiers: null, facture_id: 42, paiement_id: null },
    { compte_id: 2, libelle: 'Vente', debit: 0, credit: 100, tiers: null, facture_id: 42, paiement_id: null }
  ]
} = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('FROM pro_compta_ecritures WHERE user_id = ? AND source_type')) return [originalRows];
      if (sql.includes('FROM pro_compta_facture_events')) return [events];
      if (sql.includes('SELECT id, journal_id, total_debit, total_credit FROM pro_compta_ecritures')) {
        return [[{ id: 10, journal_id: 1, ...entryTotals }]];
      }
      if (sql.includes('FROM pro_compta_lignes WHERE ecriture_id')) return [lines];
      if (sql.includes('SELECT fuseau_horaire FROM users')) return [[{ fuseau_horaire: 'Africa/Dakar' }]];
      if (sql.includes('INSERT INTO pro_compta_facture_events')) return [{ insertId: 5 }];
      if (sql.includes('INSERT INTO pro_compta_ecritures')) return [{ insertId: 99 }];
      if (sql.includes('INSERT INTO pro_compta_lignes')) return [{ insertId: 1 }];
      if (sql.includes('UPDATE pro_compta_facture_events')) return [{ affectedRows: 1 }];
      throw new Error('Requête inattendue : ' + sql);
    }
  };
}

const invoice = { id: 42, numero: 'FAC-2026-0001' };

test('refuse de contre-passer une écriture déséquilibrée d’un seul centime', async () => {
  const conn = createConn({
    entryTotals: { total_debit: 100.01, total_credit: 100 },
    lines: [
      { compte_id: 1, libelle: 'Client', debit: 100.01, credit: 0, tiers: null, facture_id: 42, paiement_id: null },
      { compte_id: 2, libelle: 'Vente', debit: 0, credit: 100, tiers: null, facture_id: 42, paiement_id: null }
    ]
  });

  await assert.rejects(
    recordInvoiceAccountingTransition(conn, {
      userId: 7,
      actorUserId: 7,
      invoice,
      transition: 'annulation'
    }),
    /déséquilibrée/
  );
  assert.equal(conn.calls.some(call => call.sql.includes('INSERT INTO pro_compta_ecritures')), false,
    'aucune écriture de contrepassation ne doit être créée pour une source déséquilibrée');
});

test('refuse une écriture dont les lignes ne totalisent pas exactement le même montant', async () => {
  const conn = createConn({
    entryTotals: { total_debit: 100, total_credit: 100 },
    lines: [
      { compte_id: 1, libelle: 'Client', debit: 100.01, credit: 0, tiers: null, facture_id: 42, paiement_id: null },
      { compte_id: 2, libelle: 'Vente', debit: 0, credit: 100, tiers: null, facture_id: 42, paiement_id: null }
    ]
  });

  await assert.rejects(
    recordInvoiceAccountingTransition(conn, {
      userId: 7,
      actorUserId: 7,
      invoice,
      transition: 'annulation'
    }),
    /déséquilibrée/
  );
  assert.equal(conn.calls.some(call => call.sql.includes('INSERT INTO pro_compta_ecritures')), false);
});

test('contre-passe exactement les lignes d’une écriture équilibrée', async () => {
  const conn = createConn();
  const result = await recordInvoiceAccountingTransition(conn, {
    userId: 7,
    actorUserId: 7,
    invoice,
    transition: 'annulation'
  });

  assert.equal(result.recorded, true);
  assert.equal(result.transition, 'annulation');
  assert.equal(result.total_debit, 100);
  assert.equal(result.total_credit, 100);

  const insertedLines = conn.calls
    .filter(call => call.sql.includes('INSERT INTO pro_compta_lignes'))
    .map(call => ({ compte_id: call.params[2], debit: call.params[4], credit: call.params[5] }));
  assert.deepEqual(insertedLines, [
    { compte_id: 1, debit: 0, credit: 100 },
    { compte_id: 2, debit: 100, credit: 0 }
  ]);
});

test('une annulation déjà contre-passée reste idempotente', async () => {
  const conn = createConn({
    events: [{ id: 5, transition: 'annulation', previous_ecriture_id: 10, ecriture_id: 99 }]
  });
  const result = await recordInvoiceAccountingTransition(conn, {
    userId: 7,
    actorUserId: 7,
    invoice,
    transition: 'annulation'
  });
  assert.equal(result.recorded, false);
  assert.equal(result.duplicate, true);
  assert.equal(result.reason, 'FACTURE_DEJA_CONTREPASSEE');
});
