'use strict';

process.env.AUDIT_LOG_HMAC_KEY = process.env.AUDIT_LOG_HMAC_KEY || 'test-only-public-api-portal-audit-key-32-bytes';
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
let userToken;
let clientId;
let apiKey;
let apiKeyId;
let portalToken;
let firstQuoteId;
let secondQuoteId;
const originalEnv = {};

before(async () => {
  for (const key of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'APP_URL']) {
    originalEnv[key] = process.env[key];
  }
  for (const key of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD']) delete process.env[key];
  process.env.APP_URL = 'https://audit-test.samafacture.invalid';

  await setupTestDatabase();
  const registration = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Compte intégrations audit',
      email: emailDeTest('public-api-portal-audit'),
      password: 'motdepasse123',
      acceptTerms: true
    });
  assert.equal(registration.status, 201, registration.text);
  userId = Number(registration.body.user.id);
  userToken = registration.body.token;
  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [userId]);

  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + userToken)
    .send({
      nom: 'Client portail audit',
      email: 'client-portail-audit@example.test',
      telephone: '+221770000000'
    });
  assert.equal(client.status, 201, client.text);
  clientId = Number(client.body.client.id);

  const apiKeyResponse = await request(app)
    .post('/api/pro/integrations/api-keys')
    .set('Authorization', 'Bearer ' + userToken)
    .send({ nom: 'Clé intégration audit', scopes: ['invoices:write'] });
  assert.equal(apiKeyResponse.status, 201, apiKeyResponse.text);
  apiKey = apiKeyResponse.body.token;
  apiKeyId = Number(apiKeyResponse.body.id);
  assert.match(apiKey, /^sf_live_[a-f0-9]{64}$/);

  const invitation = await request(app)
    .post('/api/pro/clients/' + clientId + '/portal')
    .set('Authorization', 'Bearer ' + userToken)
    .send({});
  assert.equal(invitation.status, 201, invitation.text);
  assert.equal(invitation.body.sent, false,
    'le test doit laisser SMTP désactivé et ne doit pas envoyer de message réel');
  portalToken = new URLSearchParams(new URL(invitation.body.url).hash.slice(1)).get('token');
  assert.match(portalToken || '', /^[a-f0-9]{64}$/);

  const createQuote = async (designation) => {
    const result = await request(app)
      .post('/api/factures')
      .set('Authorization', 'Bearer ' + userToken)
      .send({
        client_id: clientId,
        type: 'devis',
        date_validite: '2027-02-01',
        commentaires: 'COMMENTAIRE NON PUBLIC',
        lignes: [{ designation, quantite: 1, prix_unitaire: 15000, tva: 18 }]
      });
    assert.equal(result.status, 201, result.text);
    return Number(result.body.facture.id);
  };
  firstQuoteId = await createQuote('DEVIS ACCEPTE PORTAIL');
  secondQuoteId = await createQuote('DEVIS ROLLBACK PORTAIL');
});

test('API publique et portail client signent leur activité avec le bon type d’acteur', async () => {
  const apiIdempotencyKey = 'api-portal-audit-idempotency-0001';
  const apiInvoicePayload = {
    client_id: clientId,
    lignes: [{ designation: 'Prestation API externe', quantite: 1, prix_unitaire: 25000, tva: 18 }]
  };
  const apiInvoice = await request(app)
    .post('/api/v1/invoices')
    .set('X-SamaFacture-Key', apiKey)
    .set('Idempotency-Key', apiIdempotencyKey)
    .send(apiInvoicePayload);
  assert.equal(apiInvoice.status, 201, apiInvoice.text);

  const apiInvoiceReplay = await request(app)
    .post('/api/v1/invoices')
    .set('X-SamaFacture-Key', apiKey)
    .set('Idempotency-Key', apiIdempotencyKey)
    .send(apiInvoicePayload);
  assert.equal(apiInvoiceReplay.status, 200, apiInvoiceReplay.text);
  assert.equal(apiInvoiceReplay.body.idempotent_replay, true);
  assert.equal(Number(apiInvoiceReplay.body.facture.id), Number(apiInvoice.body.facture.id));

  const [[apiEventCount]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'invoice.created' AND entity_id = ?",
    [userId, apiInvoice.body.facture.id]
  );
  assert.equal(Number(apiEventCount.total), 1,
    'un rejeu idempotent ne doit produire ni seconde facture ni second événement HMAC');

  const concurrentIdempotencyKey = 'api-portal-audit-concurrent-0001';
  const concurrentPayload = {
    client_id: clientId,
    lignes: [{ designation: 'Prestation API concurrente', quantite: 1, prix_unitaire: 18000, tva: 18 }]
  };
  const concurrentRequests = await Promise.all([1, 2].map(() => request(app)
    .post('/api/v1/invoices')
    .set('X-SamaFacture-Key', apiKey)
    .set('Idempotency-Key', concurrentIdempotencyKey)
    .send(concurrentPayload)));
  assert.deepEqual(
    concurrentRequests.map(response => response.status).sort((a, b) => a - b),
    [200, 201],
    'deux requêtes simultanées doivent créer une facture et rejouer la même facture'
  );
  const concurrentInvoiceIds = concurrentRequests.map(response => Number(response.body.facture.id));
  assert.equal(concurrentInvoiceIds[0], concurrentInvoiceIds[1],
    'les requêtes concurrentes doivent retourner le même identifiant de facture');
  const [[concurrentInvoiceCount]] = await pool.query(
    'SELECT COUNT(*) AS total FROM factures WHERE user_id = ? AND idempotency_key = ?',
    [userId, concurrentIdempotencyKey]
  );
  assert.equal(Number(concurrentInvoiceCount.total), 1,
    'une clé d’idempotence concurrente ne doit créer qu’une facture');
  const [[concurrentAuditCount]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'invoice.created' AND entity_id = ?",
    [userId, concurrentInvoiceIds[0]]
  );
  assert.equal(Number(concurrentAuditCount.total), 1,
    'une création concurrente idempotente ne doit créer qu’un événement HMAC');

  const [[apiEvent]] = await pool.query(
    "SELECT actor_user_id, actor_kind, entity_id, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'invoice.created' AND entity_id = ? ORDER BY chain_sequence DESC LIMIT 1",
    [userId, apiInvoice.body.facture.id]
  );
  assert.ok(apiEvent);
  assert.equal(apiEvent.actor_user_id, null,
    'une intégration ne doit pas être présentée comme une action humaine du propriétaire');
  assert.equal(apiEvent.actor_kind, 'system');
  const apiMetadata = typeof apiEvent.metadata_json === 'string'
    ? JSON.parse(apiEvent.metadata_json)
    : apiEvent.metadata_json;
  assert.deepEqual(apiMetadata, {
    origin: 'public_api',
    integration_id: apiKeyId,
    invoice_number: apiInvoice.body.facture.numero,
    currency: apiInvoice.body.facture.devise,
    total: Number(apiInvoice.body.facture.total),
    line_count: 1
  });
  assert.ok(Number(apiMetadata.integration_id) === apiKeyId);

  const portalDecision = await request(app)
    .post('/api/portal/quotes/' + firstQuoteId + '/decision')
    .set('X-SF-Portal-Token', portalToken)
    .send({
      decision: 'accepte',
      commentaire: 'COMMENTAIRE CLIENT CONFIDENTIEL'
    });
  assert.equal(portalDecision.status, 201, portalDecision.text);
  assert.equal(portalDecision.body.decision, 'accepte');

  const [[portalEvent]] = await pool.query(
    "SELECT actor_user_id, actor_kind, entity_id, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'quote.portal_decision.recorded' AND entity_id = ? ORDER BY chain_sequence DESC LIMIT 1",
    [userId, firstQuoteId]
  );
  assert.ok(portalEvent);
  assert.equal(portalEvent.actor_user_id, null);
  assert.equal(portalEvent.actor_kind, 'anonymous');
  const portalMetadata = typeof portalEvent.metadata_json === 'string'
    ? JSON.parse(portalEvent.metadata_json)
    : portalEvent.metadata_json;
  assert.deepEqual(portalMetadata, {
    decision: 'accepte',
    portal_access_id: portalMetadata.portal_access_id,
    crm_activity_recorded: true
  });
  assert.ok(Number(portalMetadata.portal_access_id) > 0);
  assert.equal(JSON.stringify(portalMetadata).includes('COMMENTAIRE CLIENT CONFIDENTIEL'), false);

  const [[decisionRow]] = await pool.query(
    'SELECT decision, commentaire FROM pro_portal_quote_decisions WHERE user_id = ? AND facture_id = ?',
    [userId, firstQuoteId]
  );
  assert.equal(decisionRow.decision, 'accepte');
  assert.equal(decisionRow.commentaire, 'COMMENTAIRE CLIENT CONFIDENTIEL');

  const [[crmRow]] = await pool.query(
    "SELECT description FROM pro_crm_activities WHERE user_id = ? AND client_id = ? AND titre = ? ORDER BY id DESC LIMIT 1",
    [userId, clientId, 'Réponse client au devis ' + portalDecision.body.numero]
  );
  assert.ok(crmRow);
  assert.match(crmRow.description, /Devis accepté/);

  const duplicateDecision = await request(app)
    .post('/api/portal/quotes/' + firstQuoteId + '/decision')
    .set('X-SF-Portal-Token', portalToken)
    .send({ decision: 'refuse' });
  assert.equal(duplicateDecision.status, 409);

  const metadataText = JSON.stringify([apiMetadata, portalMetadata]);
  assert.doesNotMatch(metadataText, /sf_live_|COMMENTAIRE CLIENT CONFIDENTIEL|token_hash|secret/i);
  const integrity = await verifyAuditChain(userId);
  assert.equal(integrity.valid, true, JSON.stringify(integrity));
});

test('une erreur HMAC annule la facture API, la décision portail et leur historique CRM', async () => {
  const [[invoiceCountBefore]] = await pool.query(
    "SELECT COUNT(*) AS total FROM factures WHERE user_id = ? AND type = 'facture'",
    [userId]
  );
  const [[apiEventCountBefore]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'invoice.created' AND JSON_UNQUOTE(JSON_EXTRACT(metadata_json, '$.origin')) = 'public_api'",
    [userId]
  );

  const previousKeyring = process.env.AUDIT_LOG_HMAC_KEYRING;
  try {
    process.env.AUDIT_LOG_HMAC_KEYRING = '{invalid-json';

    const failedApiInvoice = await request(app)
      .post('/api/v1/invoices')
      .set('X-SamaFacture-Key', apiKey)
      .send({
        client_id: clientId,
        lignes: [{ designation: 'FACTURE API QUI DOIT ETRE ANNULEE', quantite: 1, prix_unitaire: 9000, tva: 0 }]
      });
    assert.equal(failedApiInvoice.status, 500, failedApiInvoice.text);

    const [[invoiceCountAfter]] = await pool.query(
      "SELECT COUNT(*) AS total FROM factures WHERE user_id = ? AND type = 'facture'",
      [userId]
    );
    const [[apiEventCountAfter]] = await pool.query(
      "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'invoice.created' AND JSON_UNQUOTE(JSON_EXTRACT(metadata_json, '$.origin')) = 'public_api'",
      [userId]
    );
    assert.equal(Number(invoiceCountAfter.total), Number(invoiceCountBefore.total),
      'la facture et ses lignes/ajustements doivent être annulés si la signature échoue');
    assert.equal(Number(apiEventCountAfter.total), Number(apiEventCountBefore.total));

    const [[crmCountBefore]] = await pool.query(
      'SELECT COUNT(*) AS total FROM pro_crm_activities WHERE user_id = ? AND client_id = ?',
      [userId, clientId]
    );
    const failedPortalDecision = await request(app)
      .post('/api/portal/quotes/' + secondQuoteId + '/decision')
      .set('X-SF-Portal-Token', portalToken)
      .send({
        decision: 'accepte',
        commentaire: 'COMMENTAIRE QUI NE DOIT PAS ETRE COMMIT'
      });
    assert.equal(failedPortalDecision.status, 500, failedPortalDecision.text);

    const [[decisionCount]] = await pool.query(
      'SELECT COUNT(*) AS total FROM pro_portal_quote_decisions WHERE user_id = ? AND facture_id = ?',
      [userId, secondQuoteId]
    );
    const [[crmCountAfter]] = await pool.query(
      'SELECT COUNT(*) AS total FROM pro_crm_activities WHERE user_id = ? AND client_id = ?',
      [userId, clientId]
    );
    const [[portalEventCount]] = await pool.query(
      "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'quote.portal_decision.recorded' AND entity_id = ?",
      [userId, secondQuoteId]
    );
    assert.equal(Number(decisionCount.total), 0,
      'la décision du portail doit être annulée si sa signature échoue');
    assert.equal(Number(crmCountAfter.total), Number(crmCountBefore.total),
      'la note CRM doit être annulée avec la décision');
    assert.equal(Number(portalEventCount.total), 0,
      'aucun événement HMAC ne doit rester après rollback');
  } finally {
    if (previousKeyring === undefined) delete process.env.AUDIT_LOG_HMAC_KEYRING;
    else process.env.AUDIT_LOG_HMAC_KEYRING = previousKeyring;
  }

  const integrity = await verifyAuditChain(userId);
  assert.equal(integrity.valid, true, JSON.stringify(integrity));
});

after(async () => {
  try {
    await nettoyerUtilisateur(userId);
  } finally {
    await teardownTestEnvironment();
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
