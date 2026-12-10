'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const crypto = require('node:crypto');
const {
  TRIAL_DAYS, TRIAL_DURATION_MS, normalizeTrialPlan, isTrialActive
} = require('../utils/free-trial');
const {
  app, pool, setupTestDatabase, emailDeTest, teardownTestEnvironment
} = require('./setup');
const { verifyAuditChain } = require('../utils/audit-ledger');
const { expireTrialIfDue } = require('../services/free-trial-lifecycle');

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
  assert.equal(TRIAL_DAYS, 15);
  assert.equal(TRIAL_DURATION_MS, 15 * 24 * 60 * 60 * 1000);
  assert.equal(normalizeTrialPlan('Standard'), 'starter');
  assert.equal(normalizeTrialPlan('starter'), 'starter');
  assert.equal(normalizeTrialPlan('PRO'), 'pro');
  assert.equal(normalizeTrialPlan('entreprise'), 'entreprise');
  assert.equal(normalizeTrialPlan('gratuit'), null);
  assert.equal(normalizeTrialPlan('inconnu'), null);
});

test('la fin d’essai est exclusive et l’évaluation utilise une date UTC explicite', () => {
  const trial = { trial_status: 'trialing', trial_ends_at: '2026-11-22 12:00:00' };
  assert.equal(isTrialActive(trial, '2026-11-22T11:59:59Z'), true);
  assert.equal(isTrialActive(trial, '2026-11-22T12:00:00Z'), false);
  assert.equal(isTrialActive({ ...trial, trial_status: 'expired' }, '2026-11-22T11:00:00Z'), false);
  assert.equal(isTrialActive({ ...trial, trial_ends_at: null }, '2026-11-22T11:00:00Z'), false);
});

test('une inscription avec chaque formule démarre un seul essai de exactement 15 jours', async () => {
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
    assert.equal(Number(timing.seconds), 15 * 24 * 60 * 60);

    const [trialEvents] = await pool.query(
      "SELECT event_type, actor_kind, actor_user_id, metadata_json FROM pro_audit_events " +
      "WHERE tenant_scope_id = ? AND event_type = 'subscription.trial_started'",
      [response.body.user.id]
    );
    assert.equal(trialEvents.length, 1);
    assert.equal(trialEvents[0].actor_kind, 'user');
    assert.equal(Number(trialEvents[0].actor_user_id), Number(response.body.user.id));
    const metadata = typeof trialEvents[0].metadata_json === 'string'
      ? JSON.parse(trialEvents[0].metadata_json)
      : trialEvents[0].metadata_json;
    assert.equal(metadata.trial_plan, canonical);
    assert.equal(metadata.duration_days, 15);
    assert.equal((await verifyAuditChain(response.body.user.id)).valid, true);
  }
});

test('changer de formule pendant l’essai ne remet jamais le compteur à zéro', async () => {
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

  const [[afterChange]] = await pool.query(
    'SELECT trial_started_at, trial_ends_at FROM users WHERE id = ?',
    [userId]
  );
  assert.equal(afterChange.trial_started_at, beforeChange.trial_started_at);
  assert.equal(afterChange.trial_ends_at, beforeChange.trial_ends_at);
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

  const me = await request(app)
    .get('/api/auth/me')
    .set('Authorization', 'Bearer ' + token);
  assert.equal(me.status, 200, me.text);
  assert.equal(me.body.user.plan, 'gratuit');
  assert.equal(me.body.user.trial_status, 'expired');

  const repeatedMe = await request(app)
    .get('/api/auth/me')
    .set('Authorization', 'Bearer ' + token);
  assert.equal(repeatedMe.status, 200, repeatedMe.text);

  const [expirationEvents] = await pool.query(
    "SELECT event_type, actor_kind, actor_user_id, outcome, metadata_json FROM pro_audit_events " +
    "WHERE tenant_scope_id = ? AND event_type = 'subscription.trial_expired'",
    [userId]
  );
  assert.equal(expirationEvents.length, 1);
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

  const attempt = await request(app)
    .put('/api/auth/plan')
    .set('Authorization', 'Bearer ' + token)
    .send({ plan: 'pro' });
  assert.equal(attempt.status, 403);
  assert.equal(attempt.body.code, 'PAIEMENT_REQUIS');
});


test('deux expirations MySQL réellement concurrentes ne produisent qu’un événement signé', async () => {
  const response = await registerTrial('standard', 'trial-expire-race');
  assert.equal(response.status, 201, response.text);
  const userId = response.body.user.id;

  await pool.query(
    'UPDATE users SET trial_ends_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 SECOND) WHERE id = ?',
    [userId]
  );

  const blocker = await pool.getConnection();
  const originalGetConnection = pool.getConnection;
  let blockerTransactionOpen = false;
  let observerActive = true;
  let lockAttempts = 0;
  let resolveBothAttempts;
  let timeout;
  const bothAttempts = new Promise(resolve => { resolveBothAttempts = resolve; });
  let expirationPromises = [];

  try {
    await blocker.beginTransaction();
    blockerTransactionOpen = true;
    await blocker.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [userId]);

    // Maintient le verrou métier pendant que les deux appels d'expiration
    // tentent réellement leur SELECT ... FOR UPDATE sur des connexions distinctes.
    pool.getConnection = async (...args) => {
      const conn = await originalGetConnection.apply(pool, args);
      const originalQuery = conn.query.bind(conn);
      conn.query = (sql, ...queryArgs) => {
        const result = originalQuery(sql, ...queryArgs);
        const normalizedSql = typeof sql === 'string' ? sql.replace(/\s+/g, ' ') : '';
      // trial_status apparaît dans la liste SELECT, avant FROM users.
      const isTrialLock = /\bSELECT\b/i.test(normalizedSql) &&
        /\btrial_status\b/i.test(normalizedSql) &&
        /\bFROM\s+users\b/i.test(normalizedSql) &&
        /\bFOR\s+UPDATE\b/i.test(normalizedSql);
        if (observerActive && isTrialLock) {
          lockAttempts += 1;
          if (lockAttempts === 2) resolveBothAttempts();
        }
        return result;
      };
      return conn;
    };

    expirationPromises = [expireTrialIfDue(userId), expireTrialIfDue(userId)];
    await Promise.race([
      bothAttempts,
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error(
          'Les deux appels n’ont pas atteint le verrou d’expiration dans le délai imparti.'
        )), 5000);
      })
    ]);
    clearTimeout(timeout);
    timeout = null;

    await blocker.commit();
    blockerTransactionOpen = false;

    const results = await Promise.all(expirationPromises);
    assert.equal(results.filter(Boolean).length, 1);

    const [events] = await pool.query(
      "SELECT actor_kind, actor_user_id FROM pro_audit_events " +
      "WHERE tenant_scope_id = ? AND event_type = 'subscription.trial_expired'",
      [userId]
    );
    assert.equal(events.length, 1);
    assert.equal(events[0].actor_kind, 'system');
    assert.equal(events[0].actor_user_id, null);
    assert.equal((await verifyAuditChain(userId)).valid, true);
  } finally {
    observerActive = false;
    pool.getConnection = originalGetConnection;
    if (timeout) clearTimeout(timeout);
    if (blockerTransactionOpen) await blocker.rollback().catch(() => {});
    blocker.release();
    await Promise.allSettled(expirationPromises);
  }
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
