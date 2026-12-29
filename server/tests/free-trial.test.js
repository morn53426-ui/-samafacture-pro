'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {
  TRIAL_DAYS, TRIAL_DURATION_MS, normalizeTrialPlan, isTrialActive
} = require('../utils/free-trial');
const { verifyAuditChain } = require('../utils/audit-ledger');
const {
  app, pool, setupTestDatabase, emailDeTest, teardownTestEnvironment
} = require('./setup');

const createdUserIds = [];

before(async () => {
  await setupTestDatabase();
});

after(async () => {
  for (const id of createdUserIds) {
    await pool.query('DELETE FROM users WHERE id = ?', [id]);
  }
  await teardownTestEnvironment();
});

async function registerTrial(plan, prefix) {
  const email = emailDeTest(prefix || 'trial');
  const response = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Compte essai',
      email,
      password: 'motdepasse123',
      entreprise_nom: 'Entreprise essai',
      acceptTerms: true,
      plan
    });
  if (response.body.user?.id) createdUserIds.push(response.body.user.id);
  return response;
}

test('les formules Standard, Pro et Entreprise sont normalisées sans renommer les plans stockés', () => {
  assert.equal(TRIAL_DAYS, 7);
  assert.equal(TRIAL_DURATION_MS, 7 * 24 * 60 * 60 * 1000);
  assert.equal(normalizeTrialPlan('Standard'), 'starter');
  assert.equal(normalizeTrialPlan('starter'), 'starter');
  assert.equal(normalizeTrialPlan('PRO'), 'pro');
  assert.equal(normalizeTrialPlan('entreprise'), 'entreprise');
  assert.equal(normalizeTrialPlan('gratuit'), null);
  assert.equal(normalizeTrialPlan('inconnu'), null);
});


test('les inscriptions email et Google attribuent exactement sept jours aux nouveaux comptes', () => {
  const authSource = fs.readFileSync(path.join(__dirname, '..', 'routes', 'auth.js'), 'utf8');
  const registrationStart = authSource.indexOf("router.post('/register'");
  const googleMarker = authSource.indexOf('// --- Connexion avec Google ---');
  const googleStart = authSource.indexOf("router.post('/google'");
  assert.ok(registrationStart >= 0 && googleMarker > registrationStart,
    'Le parcours d’inscription email doit être présent.');
  assert.ok(googleStart > googleMarker,
    'Le parcours de création de compte Google doit être présent.');

  const emailRegistration = authSource.slice(registrationStart, googleMarker);
  const googleRegistration = authSource.slice(googleStart);
  // La durée est configurable par l'administrateur (7 jours par défaut, voir saas-billing.test.js).
  const officialTrialInterval = 'INTERVAL ${trialDays} DAY';

  assert.equal(emailRegistration.split(officialTrialInterval).length - 1, 1,
    'Une inscription email doit utiliser la durée d’essai configurée.');
  assert.equal(googleRegistration.split(officialTrialInterval).length - 1, 1,
    'Une création de compte Google doit utiliser la durée d’essai configurée.');
  assert.doesNotMatch(emailRegistration, /INTERVAL\s+\d+\s+DAY/,
    'Le parcours email ne doit pas recopier une durée numérique.');
  assert.doesNotMatch(googleRegistration, /INTERVAL\s+\d+\s+DAY/,
    'Le parcours Google ne doit pas recopier une durée numérique.');
});

test('la fin d’essai est exclusive et l’évaluation utilise une date UTC explicite', () => {
  const trial = { trial_status: 'trialing', trial_ends_at: '2026-11-22 12:00:00' };
  assert.equal(isTrialActive(trial, '2026-11-22T11:59:59Z'), true);
  assert.equal(isTrialActive(trial, '2026-11-22T12:00:00Z'), false);
  assert.equal(isTrialActive({ ...trial, trial_status: 'expired' }, '2026-11-22T11:00:00Z'), false);
  assert.equal(isTrialActive({ ...trial, trial_ends_at: null }, '2026-11-22T11:00:00Z'), false);
});

test('une inscription avec chaque formule démarre un seul essai de exactement 7 jours', async () => {
  for (const [selected, canonical] of [
    ['standard', 'starter'],
    ['pro', 'pro'],
    ['entreprise', 'entreprise']
  ]) {
    const response = await registerTrial(selected, 'trial-' + canonical);
    assert.equal(response.status, 201, response.text);
    assert.equal(response.body.user.plan, canonical);
    assert.equal(response.body.user.trial_plan, canonical);
    assert.equal(response.body.user.trial_status, 'trialing');
    assert.ok(response.body.user.trial_started_at);
    assert.ok(response.body.user.trial_ends_at);

    const [[timing]] = await pool.query(
      'SELECT TIMESTAMPDIFF(SECOND, trial_started_at, trial_ends_at) AS seconds FROM users WHERE id = ?',
      [response.body.user.id]
    );
    assert.equal(Number(timing.seconds), 7 * 24 * 60 * 60);

    const [trialEvents] = await pool.query(
      "SELECT event_type, actor_kind, actor_user_id, metadata_json FROM pro_audit_events " +
      "WHERE tenant_scope_id = ? AND event_type = 'subscription.trial_started'",
      [response.body.user.id]
    );
    assert.equal(trialEvents.length, 1, 'un essai créé doit avoir exactement une preuve HMAC');
    assert.equal(trialEvents[0].actor_kind, 'user');
    assert.equal(Number(trialEvents[0].actor_user_id), Number(response.body.user.id));
    const metadata = typeof trialEvents[0].metadata_json === 'string'
      ? JSON.parse(trialEvents[0].metadata_json)
      : trialEvents[0].metadata_json;
    assert.equal(metadata.trial_plan, canonical);
    assert.equal(metadata.duration_days, 7);
    assert.equal((await verifyAuditChain(response.body.user.id)).valid, true);
  }
});

test('changer de formule pendant l’essai conserve les dates et signe la transition', async () => {
  const response = await registerTrial('standard', 'trial-switch');
  assert.equal(response.status, 201, response.text);
  const userId = response.body.user.id;
  const token = response.body.token;
  const [[beforeChange]] = await pool.query(
    'SELECT trial_started_at, trial_ends_at FROM users WHERE id = ?',
    [userId]
  );

  const changed = await request(app)
    .put('/api/auth/plan')
    .set('Authorization', 'Bearer ' + token)
    .send({ plan: 'pro' });

  assert.equal(changed.status, 200, changed.text);
  assert.equal(changed.body.user.plan, 'pro');
  assert.equal(changed.body.user.trial_plan, 'pro');
  assert.equal(changed.body.user.trial_status, 'trialing');
  assert.equal(changed.body.changed, true);

  const [[afterChange]] = await pool.query(
    'SELECT trial_started_at, trial_ends_at FROM users WHERE id = ?',
    [userId]
  );
  assert.equal(afterChange.trial_started_at, beforeChange.trial_started_at);
  assert.equal(afterChange.trial_ends_at, beforeChange.trial_ends_at);

  const [events] = await pool.query(
    "SELECT event_type, actor_kind, actor_user_id, metadata_json FROM pro_audit_events " +
    "WHERE tenant_scope_id = ? AND event_type = 'subscription.trial_plan_changed'",
    [userId]
  );
  assert.equal(events.length, 1);
  assert.equal(events[0].actor_kind, 'user');
  assert.equal(Number(events[0].actor_user_id), Number(userId));
  const metadata = typeof events[0].metadata_json === 'string'
    ? JSON.parse(events[0].metadata_json)
    : events[0].metadata_json;
  assert.equal(metadata.previous_plan, 'starter');
  assert.equal(metadata.new_plan, 'pro');
  assert.equal(metadata.reason, 'trial_plan_selection');
  assert.equal(metadata.trial_status_after, 'trialing');
  assert.equal((await verifyAuditChain(userId)).valid, true);

  const repeated = await request(app)
    .put('/api/auth/plan')
    .set('Authorization', 'Bearer ' + token)
    .send({ plan: 'pro' });
  assert.equal(repeated.status, 200, repeated.text);
  assert.equal(repeated.body.changed, false);
  const [[eventCount]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events " +
    "WHERE tenant_scope_id = ? AND event_type = 'subscription.trial_plan_changed'",
    [userId]
  );
  assert.equal(Number(eventCount.total), 1, 'un choix identique ne doit pas dupliquer l’événement signé');
});

test('quitter volontairement un essai est tracé sans modifier ses dates historiques', async () => {
  const response = await registerTrial('pro', 'trial-opt-out');
  assert.equal(response.status, 201, response.text);
  const userId = response.body.user.id;
  const token = response.body.token;
  const [[beforeChange]] = await pool.query(
    'SELECT trial_started_at, trial_ends_at FROM users WHERE id = ?',
    [userId]
  );

  const changed = await request(app)
    .put('/api/auth/plan')
    .set('Authorization', 'Bearer ' + token)
    .send({ plan: 'gratuit' });

  assert.equal(changed.status, 200, changed.text);
  assert.equal(changed.body.user.plan, 'gratuit');
  assert.equal(changed.body.user.trial_status, 'expired');
  assert.equal(changed.body.changed, true);

  const [[afterChange]] = await pool.query(
    'SELECT trial_started_at, trial_ends_at FROM users WHERE id = ?',
    [userId]
  );
  assert.equal(afterChange.trial_started_at, beforeChange.trial_started_at);
  assert.equal(afterChange.trial_ends_at, beforeChange.trial_ends_at);

  const [events] = await pool.query(
    "SELECT event_type, actor_kind, actor_user_id, metadata_json FROM pro_audit_events " +
    "WHERE tenant_scope_id = ? AND event_type = 'subscription.trial_cancelled'",
    [userId]
  );
  assert.equal(events.length, 1);
  assert.equal(events[0].actor_kind, 'user');
  assert.equal(Number(events[0].actor_user_id), Number(userId));
  const metadata = typeof events[0].metadata_json === 'string'
    ? JSON.parse(events[0].metadata_json)
    : events[0].metadata_json;
  assert.equal(metadata.previous_plan, 'pro');
  assert.equal(metadata.new_plan, 'gratuit');
  assert.equal(metadata.reason, 'user_opt_out');
  assert.equal(metadata.trial_status_after, 'expired');
  assert.equal((await verifyAuditChain(userId)).valid, true);
});

test('l’expiration ramène au Gratuit avant les routes protégées sans supprimer les données', async () => {
  const response = await registerTrial('entreprise', 'trial-expire');
  assert.equal(response.status, 201, response.text);
  const userId = response.body.user.id;
  const token = response.body.token;

  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + token)
    .send({ nom: 'Client conservé après essai' });
  assert.equal(client.status, 201, client.text);

  await pool.query(
    'UPDATE users SET trial_ends_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 SECOND) WHERE id = ?',
    [userId]
  );

  // Le premier appel protégé après l’expiration ne doit pas pouvoir réactiver
  // directement un abonnement payant sans passer par /api/auth/me.
  const attempt = await request(app)
    .put('/api/auth/plan')
    .set('Authorization', 'Bearer ' + token)
    .send({ plan: 'pro' });
  assert.equal(attempt.status, 403, attempt.text);
  assert.equal(attempt.body.code, 'PAIEMENT_REQUIS');

  const [[expiredAccount]] = await pool.query(
    'SELECT plan, trial_status FROM users WHERE id = ?',
    [userId]
  );
  assert.equal(expiredAccount.plan, 'gratuit');
  assert.equal(expiredAccount.trial_status, 'expired');

  const me = await request(app)
    .get('/api/auth/me')
    .set('Authorization', 'Bearer ' + token);
  assert.equal(me.status, 200, me.text);
  assert.equal(me.body.user.plan, 'gratuit');
  assert.equal(me.body.user.trial_status, 'expired');

  const [expirationEvents] = await pool.query(
    "SELECT event_type, actor_kind, actor_user_id, outcome, metadata_json FROM pro_audit_events " +
    "WHERE tenant_scope_id = ? AND event_type = 'subscription.trial_expired'",
    [userId]
  );
  assert.equal(expirationEvents.length, 1,
    'plusieurs requêtes protégées ne doivent produire qu’une seule expiration signée');
  assert.equal(expirationEvents[0].actor_kind, 'system');
  assert.equal(expirationEvents[0].actor_user_id, null);
  assert.equal(expirationEvents[0].outcome, 'success');
  const expirationMetadata = typeof expirationEvents[0].metadata_json === 'string'
    ? JSON.parse(expirationEvents[0].metadata_json)
    : expirationEvents[0].metadata_json;
  assert.equal(expirationMetadata.previous_plan, 'entreprise');
  assert.equal(expirationMetadata.new_plan, 'gratuit');
  assert.equal(expirationMetadata.reason, 'period_elapsed');
  assert.equal((await verifyAuditChain(userId)).valid, true);

  const [[remaining]] = await pool.query(
    'SELECT COUNT(*) AS total FROM clients WHERE user_id = ?',
    [userId]
  );
  assert.equal(Number(remaining.total), 1);
});

test('la connexion par mot de passe signe aussi une expiration arrivée à échéance', async () => {
  const registration = await registerTrial('pro', 'trial-login-expire');
  assert.equal(registration.status, 201, registration.text);
  const userId = Number(registration.body.user.id);
  await pool.query(
    'UPDATE users SET trial_ends_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 SECOND) WHERE id = ?',
    [userId]
  );

  const login = await request(app)
    .post('/api/auth/login')
    .send({ email: registration.body.user.email, password: 'motdepasse123' });
  assert.equal(login.status, 200, login.text);

  const [events] = await pool.query(
    "SELECT event_type FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'subscription.trial_expired'",
    [userId]
  );
  assert.equal(events.length, 1);
  assert.equal((await verifyAuditChain(userId)).valid, true);
});

test('un nouveau compte créé avec une invitation d’équipe ne reçoit pas un essai individuel concurrent', async () => {
  const inviterEmail = emailDeTest('trial-inviter');
  const invitedEmail = emailDeTest('trial-invited');
  const [inviter] = await pool.query(
    'INSERT INTO users (nom, email, password_hash, entreprise_nom) VALUES (?, ?, ?, ?)',
    ['Entreprise invitante', inviterEmail, 'hash-test-inutilisable', 'Entreprise invitante']
  );
  createdUserIds.push(inviter.insertId);

  await pool.query(
    `INSERT INTO pro_team_invitations
      (user_id, email, role, permissions_json, token_hash, expire_at)
     VALUES (?, ?, 'employe', ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 DAY))`,
    [inviter.insertId, invitedEmail, JSON.stringify(['dashboard.read']), crypto.randomBytes(32).toString('hex')]
  );

  const response = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Membre invité',
      email: invitedEmail,
      password: 'motdepasse123',
      acceptTerms: true,
      plan: 'entreprise'
    });
  if (response.body.user?.id) createdUserIds.push(response.body.user.id);

  assert.equal(response.status, 201, response.text);
  assert.equal(response.body.user.plan, 'gratuit');
  assert.equal(response.body.user.trial_status, 'not_started');
  assert.equal(response.body.user.trial_started_at, null);
  assert.equal(response.body.user.trial_ends_at, null);
});
