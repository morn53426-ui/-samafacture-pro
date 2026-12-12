'use strict';

process.env.AUDIT_LOG_HMAC_KEY = process.env.AUDIT_LOG_HMAC_KEY || 'test-only-portal-quote-decision-audit-key';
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
let token;
let clientId;
let portalToken;
let portalTokenHash;

async function createQuote(label) {
  const response = await request(app)
    .post('/api/factures')
    .set('Authorization', 'Bearer ' + token)
    .send({
      client_id: clientId,
      type: 'devis',
      objet: label,
      date_validite: '2027-12-31',
      commentaires: 'COMMENTAIRE DU DEVIS CONFIDENTIEL',
      lignes: [{
        designation: 'PRESTATION DEVIS CONFIDENTIELLE',
        quantite: 1,
        prix_unitaire: 25000,
        tva: 18
      }]
    });
  assert.equal(response.status, 201, response.text);
  return Number(response.body.facture.id);
}

before(async () => {
  await setupTestDatabase();
  const registration = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Compte audit portail devis',
      email: emailDeTest('portal-quote-audit-owner'),
      password: 'motdepasse123',
      acceptTerms: true
    });
  assert.equal(registration.status, 201, registration.text);
  userId = Number(registration.body.user.id);
  token = registration.body.token;

  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + token)
    .send({
      nom: 'Client portail sensible',
      email: emailDeTest('portal-quote-client'),
      telephone: '+221771234567',
      whatsapp: '+221771234567'
    });
  assert.equal(client.status, 201, client.text);
  clientId = Number(client.body.client.id);

  portalToken = crypto.randomBytes(32).toString('hex');
  portalTokenHash = crypto.createHash('sha256').update(portalToken).digest('hex');
  await pool.query(
    'INSERT INTO pro_customer_portal_access (user_id, client_id, token_hash, expires_at) VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL 30 DAY))',
    [userId, clientId, portalTokenHash]
  );
});

test('une décision portail est unique, signée comme anonyme et atomique avec le CRM', async () => {
  const quoteId = await createQuote('DEVIS PORTAIL INITIAL CONFIDENTIEL');
  const privateComment = 'COMMENTAIRE CLIENT TRES CONFIDENTIEL';
  const headers = { 'X-SF-Portal-Token': portalToken };

  const accepted = await request(app)
    .post('/api/portal/quotes/' + quoteId + '/decision')
    .set(headers)
    .send({ decision: 'accepte', commentaire: privateComment });
  assert.equal(accepted.status, 201, accepted.text);
  assert.equal(accepted.body.decision, 'accepte');

  const duplicate = await request(app)
    .post('/api/portal/quotes/' + quoteId + '/decision')
    .set(headers)
    .send({ decision: 'refuse', commentaire: 'seconde réponse non autorisée' });
  assert.equal(duplicate.status, 409, duplicate.text);
  assert.equal(duplicate.body.decision, 'accepte');

  const [decisions] = await pool.query(
    'SELECT id, decision, commentaire, portal_access_id FROM pro_portal_quote_decisions WHERE user_id = ? AND facture_id = ?',
    [userId, quoteId]
  );
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].decision, 'accepte');
  assert.equal(decisions[0].commentaire, privateComment);

  const [activities] = await pool.query(
    "SELECT id, description FROM pro_crm_activities WHERE user_id = ? AND client_id = ? AND titre = ?",
    [userId, clientId, 'Réponse client au devis ' + accepted.body.numero]
  );
  assert.equal(activities.length, 1);
  assert.ok(activities[0].description.includes(privateComment));

  const [events] = await pool.query(
    "SELECT event_type, tenant_id, actor_user_id, actor_kind, entity_id, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'quote.portal_decision.recorded' ORDER BY chain_sequence",
    [userId]
  );
  assert.equal(events.length, 1, 'une décision unique doit créer un seul événement HMAC');
  assert.equal(events[0].event_type, 'quote.portal_decision.recorded');
  assert.equal(Number(events[0].tenant_id), userId);
  assert.equal(events[0].actor_user_id, null);
  assert.equal(events[0].actor_kind, 'anonymous');
  assert.equal(Number(events[0].entity_id), quoteId);

  const metadata = typeof events[0].metadata_json === 'string'
    ? JSON.parse(events[0].metadata_json)
    : events[0].metadata_json;
  assert.deepEqual(metadata, {
    decision: 'accepte',
    quote_number: accepted.body.numero,
    portal_access_id: Number(decisions[0].portal_access_id),
    client_id: clientId,
    comment_present: true
  });

  const serialized = JSON.stringify(metadata);
  assert.equal(serialized.includes(privateComment), false);
  assert.equal(serialized.includes(portalToken), false);
  assert.equal(serialized.includes(portalTokenHash), false);
  assert.doesNotMatch(serialized, /email|telephone|whatsapp|token|password|secret|authorization|commentaire/i);

  const integrity = await verifyAuditChain(userId);
  assert.equal(integrity.valid, true, JSON.stringify(integrity));

  const rollbackQuoteId = await createQuote('DEVIS PORTAIL ROLLBACK');
  const [[decisionsBefore]] = await pool.query(
    'SELECT COUNT(*) AS total FROM pro_portal_quote_decisions WHERE user_id = ?',
    [userId]
  );
  const [[activitiesBefore]] = await pool.query(
    'SELECT COUNT(*) AS total FROM pro_crm_activities WHERE user_id = ? AND client_id = ?',
    [userId, clientId]
  );
  const [[eventsBefore]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'quote.portal_decision.recorded'",
    [userId]
  );

  const previousKeyring = process.env.AUDIT_LOG_HMAC_KEYRING;
  try {
    process.env.AUDIT_LOG_HMAC_KEYRING = '{invalid-json';
    const failed = await request(app)
      .post('/api/portal/quotes/' + rollbackQuoteId + '/decision')
      .set(headers)
      .send({ decision: 'refuse', commentaire: 'COMMENTAIRE QUI DOIT ETRE ANNULE' });
    assert.equal(failed.status, 500, failed.text);
  } finally {
    if (previousKeyring === undefined) delete process.env.AUDIT_LOG_HMAC_KEYRING;
    else process.env.AUDIT_LOG_HMAC_KEYRING = previousKeyring;
  }

  const [[decisionsAfter]] = await pool.query(
    'SELECT COUNT(*) AS total FROM pro_portal_quote_decisions WHERE user_id = ?',
    [userId]
  );
  const [[activitiesAfter]] = await pool.query(
    'SELECT COUNT(*) AS total FROM pro_crm_activities WHERE user_id = ? AND client_id = ?',
    [userId, clientId]
  );
  const [[eventsAfter]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'quote.portal_decision.recorded'",
    [userId]
  );
  const [[rollbackDecision]] = await pool.query(
    'SELECT id FROM pro_portal_quote_decisions WHERE user_id = ? AND facture_id = ? LIMIT 1',
    [userId, rollbackQuoteId]
  );
  assert.equal(Number(decisionsAfter.total), Number(decisionsBefore.total),
    'une erreur HMAC doit annuler la décision portail');
  assert.equal(Number(activitiesAfter.total), Number(activitiesBefore.total),
    'le même rollback doit annuler l’activité CRM associée');
  assert.equal(Number(eventsAfter.total), Number(eventsBefore.total),
    'aucun événement de décision orphelin ne doit subsister');
  assert.equal(rollbackDecision, undefined);
});

after(async () => {
  try {
    await nettoyerUtilisateur(userId);
  } finally {
    await teardownTestEnvironment();
  }
});
