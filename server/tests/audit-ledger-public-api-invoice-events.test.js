'use strict';

process.env.AUDIT_LOG_HMAC_KEY = process.env.AUDIT_LOG_HMAC_KEY || 'test-only-public-api-invoice-audit-key-32';
process.env.AUDIT_LOG_HMAC_KEY_VERSION = process.env.AUDIT_LOG_HMAC_KEY_VERSION || '1';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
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
let apiKey;
let apiKeyHash;
let apiCredentialId;
let clientId;

before(async () => {
  await setupTestDatabase();
  const registration = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Compte audit API publique',
      email: emailDeTest('public-api-audit'),
      password: 'motdepasse123',
      acceptTerms: true
    });
  assert.equal(registration.status, 201, registration.text);
  userId = Number(registration.body.user.id);
  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [userId]);

  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + registration.body.token)
    .send({ nom: 'Client API audit confidentiel' });
  assert.equal(client.status, 201, client.text);
  clientId = Number(client.body.client.id);

  const key = await request(app)
    .post('/api/pro/integrations/api-keys')
    .set('Authorization', 'Bearer ' + registration.body.token)
    .send({
      nom: 'Clé de test facture API',
      scopes: ['invoices:write', 'invoices:read']
    });
  assert.equal(key.status, 201, key.text);
  apiKey = key.body.token;
  apiKeyHash = crypto.createHash('sha256').update(apiKey).digest('hex');
  const [[credential]] = await pool.query(
    'SELECT id FROM pro_api_keys WHERE token_hash = ? AND user_id = ?',
    [apiKeyHash, userId]
  );
  assert.ok(credential);
  apiCredentialId = Number(credential.id);
});

test('la création de facture via API est signée, idempotente et annulée si le HMAC échoue', async () => {
  const idempotencyKey = 'public-api-invoice-audit-0001';
  const privateLine = 'PRESTATION API STRICTEMENT CONFIDENTIELLE';
  const privateComment = 'COMMENTAIRE API CONFIDENTIEL A NE PAS JOURNALISER';
  const payload = {
    client_id: clientId,
    commentaires: privateComment,
    lignes: [{
      designation: privateLine,
      quantite: 2,
      prix_unitaire: 7500,
      tva: 18
    }]
  };

  const created = await request(app)
    .post('/api/v1/invoices')
    .set('X-SamaFacture-Key', apiKey)
    .set('Idempotency-Key', idempotencyKey)
    .send(payload);
  assert.equal(created.status, 201, created.text);
  const invoiceId = Number(created.body.facture.id);

  const replay = await request(app)
    .post('/api/v1/invoices')
    .set('X-SamaFacture-Key', apiKey)
    .set('Idempotency-Key', idempotencyKey)
    .send(payload);
  assert.equal(replay.status, 200, replay.text);
  assert.equal(replay.body.idempotent_replay, true);
  assert.equal(Number(replay.body.facture.id), invoiceId);

  const [events] = await pool.query(
    "SELECT event_type, tenant_id, actor_user_id, actor_kind, entity_id, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'invoice.created_via_api' ORDER BY chain_sequence",
    [userId]
  );
  assert.equal(events.length, 1, 'un rejeu idempotent ne doit pas créer un second événement');
  assert.equal(Number(events[0].tenant_id), userId);
  assert.equal(events[0].actor_user_id, null);
  assert.equal(events[0].actor_kind, 'anonymous');
  assert.equal(Number(events[0].entity_id), invoiceId);

  const metadata = typeof events[0].metadata_json === 'string'
    ? JSON.parse(events[0].metadata_json)
    : events[0].metadata_json;
  assert.deepEqual(metadata, {
    source: 'public_api',
    integration_credential_id: apiCredentialId,
    invoice_number: created.body.facture.numero,
    currency: created.body.facture.devise,
    total: Number(created.body.facture.total),
    line_count: 1
  });

  const serialized = JSON.stringify(metadata);
  assert.equal(serialized.includes(privateLine), false);
  assert.equal(serialized.includes(privateComment), false);
  assert.equal(serialized.includes(apiKey), false);
  assert.equal(serialized.includes(apiKeyHash), false);
  assert.doesNotMatch(serialized, /api.?key|token|password|secret|authorization|email|telephone/i);

  const integrity = await verifyAuditChain(userId);
  assert.equal(integrity.valid, true, JSON.stringify(integrity));

  const [[invoicesBefore]] = await pool.query(
    'SELECT COUNT(*) AS total FROM factures WHERE user_id = ?',
    [userId]
  );
  const [[eventsBefore]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'invoice.created_via_api'",
    [userId]
  );
  const failedKey = 'public-api-invoice-audit-rollback-0001';
  const previousKeyring = process.env.AUDIT_LOG_HMAC_KEYRING;
  try {
    process.env.AUDIT_LOG_HMAC_KEYRING = '{invalid-json';
    const failed = await request(app)
      .post('/api/v1/invoices')
      .set('X-SamaFacture-Key', apiKey)
      .set('Idempotency-Key', failedKey)
      .send({
        client_id: clientId,
        commentaires: 'CE COMMENTAIRE NE DOIT PAS RESTER',
        lignes: [{ designation: 'Rollback API', quantite: 1, prix_unitaire: 9000, tva: 0 }]
      });
    assert.equal(failed.status, 500, failed.text);
  } finally {
    if (previousKeyring === undefined) delete process.env.AUDIT_LOG_HMAC_KEYRING;
    else process.env.AUDIT_LOG_HMAC_KEYRING = previousKeyring;
  }

  const [[invoicesAfter]] = await pool.query(
    'SELECT COUNT(*) AS total FROM factures WHERE user_id = ?',
    [userId]
  );
  const [[eventsAfter]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'invoice.created_via_api'",
    [userId]
  );
  const [[failedInvoice]] = await pool.query(
    'SELECT id FROM factures WHERE user_id = ? AND idempotency_key = ? LIMIT 1',
    [userId, failedKey]
  );
  assert.equal(Number(invoicesAfter.total), Number(invoicesBefore.total),
    'le rollback HMAC doit annuler aussi la création de facture via API');
  assert.equal(Number(eventsAfter.total), Number(eventsBefore.total),
    'aucun événement invoice.created_via_api orphelin ne doit subsister');
  assert.equal(failedInvoice, undefined,
    'le rollback doit aussi annuler la clé d’idempotence attachée à la facture');
});

after(async () => {
  try {
    await nettoyerUtilisateur(userId);
  } finally {
    await teardownTestEnvironment();
  }
});
