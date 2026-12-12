'use strict';

process.env.AUDIT_LOG_HMAC_KEY = process.env.AUDIT_LOG_HMAC_KEY || 'test-only-crm-audit-key-at-least-32-bytes';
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
let activityId;
let portalTokenHash;

before(async () => {
  await setupTestDatabase();
  const registration = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Compte audit CRM',
      email: emailDeTest('crm-audit-owner'),
      password: 'motdepasse123',
      acceptTerms: true
    });
  assert.equal(registration.status, 201, registration.text);
  userId = Number(registration.body.user.id);
  token = registration.body.token;
  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [userId]);

  const createdClient = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + token)
    .send({
      nom: 'Client de test CRM',
      email: emailDeTest('crm-client'),
      telephone: '+221700000000',
      notes: 'Donnée privée client'
    });
  assert.equal(createdClient.status, 201, createdClient.text);
  clientId = Number(createdClient.body.client.id);

  portalTokenHash = crypto.createHash('sha256').update('test-only-portal-token').digest('hex');
  await pool.query(
    'INSERT INTO pro_customer_portal_access (user_id, client_id, token_hash, expires_at) VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL 30 DAY))',
    [userId, clientId, portalTokenHash]
  );
});

test('les activités CRM, la révocation du portail et la localisation sont signées atomiquement', async () => {
  const headers = { Authorization: 'Bearer ' + token };

  const created = await request(app)
    .post('/api/pro/crm/activities')
    .set(headers)
    .send({
      client_id: clientId,
      type: 'tache',
      titre: 'TITRE CRM CONFIDENTIEL',
      description: 'DESCRIPTION CRM CONFIDENTIELLE',
      due_at: '2027-01-12T10:00:00.000Z'
    });
  assert.equal(created.status, 201, created.text);
  activityId = Number(created.body.id);
  assert.equal(created.body.statut, 'a_faire');

  const updated = await request(app)
    .put('/api/pro/crm/activities/' + activityId)
    .set(headers)
    .send({
      titre: 'TITRE CRM MODIFIE CONFIDENTIEL',
      description: 'DESCRIPTION CRM MODIFIEE CONFIDENTIELLE',
      statut: 'terminee',
      due_at: null
    });
  assert.equal(updated.status, 200, updated.text);

  const revoked = await request(app)
    .delete('/api/pro/clients/' + clientId + '/portal')
    .set(headers);
  assert.equal(revoked.status, 200, revoked.text);
  assert.equal(revoked.body.acces_revoques, 1);

  const currentLocalization = await request(app)
    .get('/api/pro/localization')
    .set(headers);
  assert.equal(currentLocalization.status, 200, currentLocalization.text);
  const current = currentLocalization.body.parametres;
  const nextLocalization = {
    pays_code: current.pays_code,
    langue: current.langue === 'en' ? 'fr' : 'en',
    devise: current.devise,
    fuseau_horaire: current.fuseau_horaire === 'Europe/Paris' ? 'Africa/Dakar' : 'Europe/Paris',
    format_date: current.format_date === 'yyyy-MM-dd' ? 'dd/MM/yyyy' : 'yyyy-MM-dd',
    regime_fiscal: current.regime_fiscal === 'simplifie' ? 'standard' : 'simplifie'
  };
  const localization = await request(app)
    .put('/api/pro/localization')
    .set(headers)
    .send(nextLocalization);
  assert.equal(localization.status, 200, localization.text);

  const [events] = await pool.query(
    "SELECT event_type, entity_id, actor_user_id, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type IN ('crm.activity.created', 'crm.activity.updated', 'customer_portal.access.revoked', 'company.localization.updated') ORDER BY chain_sequence",
    [userId]
  );
  assert.deepEqual(events.map(row => row.event_type), [
    'crm.activity.created',
    'crm.activity.updated',
    'customer_portal.access.revoked',
    'company.localization.updated'
  ]);
  assert.ok(events.every(row => Number(row.actor_user_id) === userId));

  const metadata = events.map(row =>
    typeof row.metadata_json === 'string' ? JSON.parse(row.metadata_json) : row.metadata_json
  );
  assert.deepEqual(metadata[0], {
    client_id: clientId,
    activity_type: 'tache',
    initial_status: 'a_faire',
    due_date_set: true,
    description_present: true
  });
  assert.deepEqual(metadata[1], {
    changed_fields: ['titre', 'description', 'statut', 'due_at'],
    resulting_status: 'terminee'
  });
  assert.deepEqual(metadata[2], { revoked_count: 1 });
  assert.deepEqual(metadata[3], {
    changed_fields: ['langue', 'fuseau_horaire', 'format_date', 'regime_fiscal'],
    country: nextLocalization.pays_code,
    language: nextLocalization.langue,
    currency: nextLocalization.devise,
    timezone: nextLocalization.fuseau_horaire,
    date_format: nextLocalization.format_date,
    tax_regime: nextLocalization.regime_fiscal
  });

  const serialized = JSON.stringify(metadata);
  for (const privateValue of [
    'TITRE CRM CONFIDENTIEL',
    'DESCRIPTION CRM CONFIDENTIELLE',
    'TITRE CRM MODIFIE CONFIDENTIEL',
    'DESCRIPTION CRM MODIFIEE CONFIDENTIELLE',
    portalTokenHash
  ]) {
    assert.equal(serialized.includes(privateValue), false, 'les titres, descriptions et jetons ne doivent pas fuiter');
  }
  assert.doesNotMatch(serialized, /token_hash|portal_url|email|telephone|password|secret/i);

  const integrity = await verifyAuditChain(userId);
  assert.equal(integrity.valid, true, JSON.stringify(integrity));

  const [[countBefore]] = await pool.query(
    'SELECT COUNT(*) AS total FROM pro_crm_activities WHERE user_id = ?',
    [userId]
  );
  const [[eventsBefore]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'crm.activity.created'",
    [userId]
  );
  const previousKeyring = process.env.AUDIT_LOG_HMAC_KEYRING;
  try {
    process.env.AUDIT_LOG_HMAC_KEYRING = '{invalid-json';
    const failed = await request(app)
      .post('/api/pro/crm/activities')
      .set(headers)
      .send({
        client_id: clientId,
        type: 'note',
        titre: 'NE DOIT PAS ETRE ENREGISTRE',
        description: 'rollback test'
      });
    assert.equal(failed.status, 500, failed.text);
  } finally {
    if (previousKeyring === undefined) delete process.env.AUDIT_LOG_HMAC_KEYRING;
    else process.env.AUDIT_LOG_HMAC_KEYRING = previousKeyring;
  }

  const [[countAfter]] = await pool.query(
    'SELECT COUNT(*) AS total FROM pro_crm_activities WHERE user_id = ?',
    [userId]
  );
  const [[eventsAfter]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'crm.activity.created'",
    [userId]
  );
  assert.equal(Number(countAfter.total), Number(countBefore.total),
    'le rollback de signature doit annuler la création CRM');
  assert.equal(Number(eventsAfter.total), Number(eventsBefore.total),
    'aucun événement HMAC orphelin ne doit subsister');
});

after(async () => {
  try {
    await nettoyerUtilisateur(userId);
  } finally {
    await teardownTestEnvironment();
  }
});
