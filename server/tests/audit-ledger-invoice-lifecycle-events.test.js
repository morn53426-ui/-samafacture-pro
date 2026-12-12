'use strict';

process.env.AUDIT_LOG_HMAC_KEY = process.env.AUDIT_LOG_HMAC_KEY || 'test-only-invoice-lifecycle-audit-key-32-bytes';
process.env.AUDIT_LOG_HMAC_KEY_VERSION = process.env.AUDIT_LOG_HMAC_KEY_VERSION || '1';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const {
  app,
  pool,
  setupTestDatabase,
  emailDeTest,
  nettoyerUtilisateur,
  teardownTestEnvironment
} = require('./setup');
const { verifyAuditChain } = require('../utils/audit-ledger');

let userId;
let token;
let clientId;
let initialQuoteId;
let convertedInvoiceId;
let duplicatedInvoiceId;
let deletableQuoteId;

before(async () => {
  await setupTestDatabase();
  const registration = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Compte audit cycle facture',
      email: emailDeTest('invoice-lifecycle-audit'),
      password: 'motdepasse123',
      acceptTerms: true
    });
  assert.equal(registration.status, 201, registration.text);
  userId = Number(registration.body.user.id);
  token = registration.body.token;
  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [userId]);

  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + token)
    .send({ nom: 'Client audit cycle de facture' });
  assert.equal(client.status, 201, client.text);
  clientId = Number(client.body.client.id);
});

test('le cycle devis/facture signe création, conversion, duplication, statut et suppression', async () => {
  const headers = { Authorization: 'Bearer ' + token };
  const privateValues = [
    'OBJET DEVIS CONFIDENTIEL',
    'REFERENCE EXTERNE CONFIDENTIELLE',
    'CONDITIONS DE REGLEMENT CONFIDENTIELLES',
    'COMMENTAIRE FINANCIER CONFIDENTIEL',
    'DESIGNATION LIGNE CONFIDENTIELLE'
  ];
  const createQuote = async (prefix) => request(app)
    .post('/api/factures')
    .set(headers)
    .send({
      client_id: clientId,
      type: 'devis',
      objet: prefix + ' OBJET DEVIS CONFIDENTIEL',
      reference_externe: 'REFERENCE EXTERNE CONFIDENTIELLE',
      conditions_reglement: 'CONDITIONS DE REGLEMENT CONFIDENTIELLES',
      commentaires: 'COMMENTAIRE FINANCIER CONFIDENTIEL',
      date_validite: '2027-01-31',
      lignes: [{
        designation: 'DESIGNATION LIGNE CONFIDENTIELLE',
        quantite: 1,
        prix_unitaire: 10000,
        tva: 18
      }]
    });

  const createdQuote = await createQuote('PREMIER');
  assert.equal(createdQuote.status, 201, createdQuote.text);
  initialQuoteId = Number(createdQuote.body.facture.id);
  assert.equal(createdQuote.body.facture.type, 'devis');

  const converted = await request(app)
    .post('/api/factures/' + initialQuoteId + '/transformer-en-facture')
    .set(headers)
    .send({});
  assert.equal(converted.status, 200, converted.text);
  convertedInvoiceId = Number(converted.body.facture.id);
  assert.equal(converted.body.facture.type, 'facture');

  const duplicated = await request(app)
    .post('/api/factures/' + convertedInvoiceId + '/dupliquer')
    .set(headers);
  assert.equal(duplicated.status, 201, duplicated.text);
  duplicatedInvoiceId = Number(duplicated.body.facture.id);
  assert.equal(duplicated.body.facture.type, 'facture');
  assert.notEqual(duplicatedInvoiceId, convertedInvoiceId);

  const cancelled = await request(app)
    .put('/api/factures/' + duplicatedInvoiceId + '/statut')
    .set(headers)
    .send({ statut: 'annulee' });
  assert.equal(cancelled.status, 200, cancelled.text);
  assert.equal(cancelled.body.facture.statut, 'annulee');

  const secondQuote = await createQuote('SECOND');
  assert.equal(secondQuote.status, 201, secondQuote.text);
  deletableQuoteId = Number(secondQuote.body.facture.id);

  const deleted = await request(app)
    .delete('/api/factures/' + deletableQuoteId)
    .set(headers);
  assert.equal(deleted.status, 200, deleted.text);

  const [events] = await pool.query(
    "SELECT event_type, actor_user_id, entity_id, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type IN ('quote.created', 'invoice.converted_from_quote', 'invoice.duplicated', 'quote.duplicated', 'invoice.status.updated', 'quote.deleted') ORDER BY chain_sequence",
    [userId]
  );
  assert.deepEqual(events.map(row => row.event_type), [
    'quote.created',
    'invoice.converted_from_quote',
    'invoice.duplicated',
    'invoice.status.updated',
    'quote.created',
    'quote.deleted'
  ]);
  assert.ok(events.every(row => Number(row.actor_user_id) === userId));
  assert.deepEqual(events.map(row => Number(row.entity_id)), [
    initialQuoteId,
    initialQuoteId,
    duplicatedInvoiceId,
    duplicatedInvoiceId,
    deletableQuoteId,
    deletableQuoteId
  ]);

  const metadata = events.map(row =>
    typeof row.metadata_json === 'string' ? JSON.parse(row.metadata_json) : row.metadata_json
  );
  assert.deepEqual(metadata[0], {
    numero: createdQuote.body.facture.numero,
    currency: createdQuote.body.facture.devise,
    total: Number(createdQuote.body.facture.total),
    line_count: 1
  });
  assert.equal(metadata[1].source_document_type, 'devis');
  assert.equal(metadata[1].invoice_number, converted.body.facture.numero);
  assert.equal(metadata[1].line_count, 1);
  assert.equal(metadata[2].source_document_id, convertedInvoiceId);
  assert.equal(metadata[2].document_type, 'facture');
  assert.equal(metadata[2].line_count, 1);
  assert.deepEqual(metadata[3], {
    document_type: 'facture',
    previous_status: 'en_attente',
    new_status: 'annulee',
    accounting_transition: 'annulation'
  });
  assert.deepEqual(metadata[5], {
    deleted: true,
    previous_status: 'en_attente',
    no_linked_history: true
  });

  const serializedMetadata = JSON.stringify(metadata);
  for (const value of privateValues) {
    assert.equal(serializedMetadata.includes(value), false,
      'objet, référence, conditions, commentaires et désignations ne doivent pas fuiter');
  }
  assert.doesNotMatch(serializedMetadata, /email|token|password|secret|authorization|iban/i);

  const [preservedInvoices] = await pool.query(
    'SELECT id FROM factures WHERE user_id = ? AND id IN (?, ?)',
    [userId, convertedInvoiceId, duplicatedInvoiceId]
  );
  assert.deepEqual(
    preservedInvoices.map(row => Number(row.id)).sort((a, b) => a - b),
    [convertedInvoiceId, duplicatedInvoiceId].sort((a, b) => a - b),
    'les factures émises restent présentes après les transitions de statut'
  );

  const [deletedQuote] = await pool.query(
    'SELECT id FROM factures WHERE id = ? AND user_id = ?',
    [deletableQuoteId, userId]
  );
  assert.equal(deletedQuote.length, 0, 'le devis sans historique doit être supprimé');

  const integrity = await verifyAuditChain(userId);
  assert.equal(integrity.valid, true, JSON.stringify(integrity));

  const [[quotesBeforeRollback]] = await pool.query(
    "SELECT COUNT(*) AS total FROM factures WHERE user_id = ? AND type = 'devis'",
    [userId]
  );
  const [[quoteEventsBeforeRollback]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'quote.created'",
    [userId]
  );
  const previousKeyring = process.env.AUDIT_LOG_HMAC_KEYRING;
  try {
    process.env.AUDIT_LOG_HMAC_KEYRING = '{invalid-json';
    const failed = await request(app)
      .post('/api/factures')
      .set(headers)
      .send({
        client_id: clientId,
        type: 'devis',
        objet: 'DEVIS QUI DOIT ETRE ANNULE',
        lignes: [{ designation: 'Service rollback', quantite: 1, prix_unitaire: 3000, tva: 0 }]
      });
    assert.equal(failed.status, 500, failed.text);
  } finally {
    if (previousKeyring === undefined) delete process.env.AUDIT_LOG_HMAC_KEYRING;
    else process.env.AUDIT_LOG_HMAC_KEYRING = previousKeyring;
  }

  const [[quotesAfterRollback]] = await pool.query(
    "SELECT COUNT(*) AS total FROM factures WHERE user_id = ? AND type = 'devis'",
    [userId]
  );
  const [[quoteEventsAfterRollback]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'quote.created'",
    [userId]
  );
  assert.equal(Number(quotesAfterRollback.total), Number(quotesBeforeRollback.total),
    'une erreur HMAC doit annuler la création du devis');
  assert.equal(Number(quoteEventsAfterRollback.total), Number(quoteEventsBeforeRollback.total),
    'aucun événement quote.created orphelin ne doit subsister');
});

after(async () => {
  try {
    await nettoyerUtilisateur(userId);
  } finally {
    await teardownTestEnvironment();
  }
});
