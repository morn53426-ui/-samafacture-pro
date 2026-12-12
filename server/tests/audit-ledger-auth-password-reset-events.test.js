'use strict';

process.env.AUDIT_LOG_HMAC_KEY = process.env.AUDIT_LOG_HMAC_KEY || 'test-only-auth-reset-audit-key-material-32';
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
let email;
let initialCredential;
let oldSessionToken;
const originalEnv = {};

before(async () => {
  for (const key of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_PORT']) {
    originalEnv[key] = process.env[key];
  }
  for (const key of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD']) delete process.env[key];

  await setupTestDatabase();
  email = emailDeTest('auth-password-reset-audit');
  initialCredential = crypto.randomBytes(32).toString('hex');

  const registration = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Compte audit réinitialisation',
      email,
      password: initialCredential,
      acceptTerms: true
    });
  assert.equal(registration.status, 201, registration.text);
  userId = Number(registration.body.user.id);
  oldSessionToken = registration.body.token;
});

test('la demande et la consommation du jeton de réinitialisation sont signées atomiquement', async () => {
  const genericRequest = () => request(app)
    .post('/api/auth/mot-de-passe-oublie')
    .send({ email });

  const requestResponse = await genericRequest();
  assert.equal(requestResponse.status, 200, requestResponse.text);
  assert.match(requestResponse.body.message, /Si un compte existe/i);

  const [[issued]] = await pool.query(
    'SELECT reset_token_hash, reset_token_expires FROM users WHERE id = ?',
    [userId]
  );
  assert.match(issued.reset_token_hash || '', /^[a-f0-9]{64}$/);
  assert.ok(issued.reset_token_expires);

  const [[requestEvent]] = await pool.query(
    "SELECT actor_user_id, actor_kind, outcome, entity_id, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'auth.password_reset.requested' ORDER BY chain_sequence DESC LIMIT 1",
    [userId]
  );
  assert.ok(requestEvent);
  assert.equal(requestEvent.actor_user_id, null);
  assert.equal(requestEvent.actor_kind, 'anonymous');
  assert.equal(requestEvent.outcome, 'pending');
  assert.equal(Number(requestEvent.entity_id), userId);
  const requestMetadata = typeof requestEvent.metadata_json === 'string'
    ? JSON.parse(requestEvent.metadata_json)
    : requestEvent.metadata_json;
  assert.deepEqual(requestMetadata, {
    auth_method: 'reset_token',
    lifetime_minutes: 30
  });

  const unknownEmail = await request(app)
    .post('/api/auth/mot-de-passe-oublie')
    .send({ email: emailDeTest('unknown-reset-audit') });
  assert.equal(unknownEmail.status, 200, unknownEmail.text);
  assert.deepEqual(unknownEmail.body, requestResponse.body,
    'le résultat HTTP doit rester identique pour une adresse inconnue');

  const [[requestCountBeforeFailure]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'auth.password_reset.requested'",
    [userId]
  );
  const previousKeyring = process.env.AUDIT_LOG_HMAC_KEYRING;
  try {
    process.env.AUDIT_LOG_HMAC_KEYRING = '{invalid-json';
    const failedRequest = await genericRequest();
    assert.equal(failedRequest.status, 500, failedRequest.text);
  } finally {
    if (previousKeyring === undefined) delete process.env.AUDIT_LOG_HMAC_KEYRING;
    else process.env.AUDIT_LOG_HMAC_KEYRING = previousKeyring;
  }
  const [[afterRequestFailure]] = await pool.query(
    'SELECT reset_token_hash FROM users WHERE id = ?',
    [userId]
  );
  assert.equal(afterRequestFailure.reset_token_hash, issued.reset_token_hash,
    'une signature invalide doit annuler la rotation du jeton de réinitialisation');
  const [[requestCountAfterFailure]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'auth.password_reset.requested'",
    [userId]
  );
  assert.equal(Number(requestCountAfterFailure.total), Number(requestCountBeforeFailure.total));

  const rawToken = crypto.randomBytes(32).toString('hex');
  const resetHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  await pool.query(
    'UPDATE users SET reset_token_hash = ?, reset_token_expires = DATE_ADD(NOW(), INTERVAL 30 MINUTE) WHERE id = ?',
    [resetHash, userId]
  );
  const [[beforeReset]] = await pool.query(
    'SELECT password_hash, token_version, reset_token_hash FROM users WHERE id = ?',
    [userId]
  );
  const completedCountQuery =
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'auth.password_reset.completed'";

  const oldSessionBefore = await request(app)
    .get('/api/auth/me')
    .set('Authorization', 'Bearer ' + oldSessionToken);
  assert.equal(oldSessionBefore.status, 200, oldSessionBefore.text);

  const secondPreviousKeyring = process.env.AUDIT_LOG_HMAC_KEYRING;
  try {
    process.env.AUDIT_LOG_HMAC_KEYRING = '{invalid-json';
    const failedCompletion = await request(app)
      .post('/api/auth/reinitialiser-mot-de-passe')
      .send({ token: rawToken, password: 'nouveau-mot-de-passe-rollback' });
    assert.equal(failedCompletion.status, 500, failedCompletion.text);
  } finally {
    if (secondPreviousKeyring === undefined) delete process.env.AUDIT_LOG_HMAC_KEYRING;
    else process.env.AUDIT_LOG_HMAC_KEYRING = secondPreviousKeyring;
  }

  const [[afterCompletionFailure]] = await pool.query(
    'SELECT password_hash, token_version, reset_token_hash FROM users WHERE id = ?',
    [userId]
  );
  assert.equal(afterCompletionFailure.password_hash, beforeReset.password_hash);
  assert.equal(Number(afterCompletionFailure.token_version), Number(beforeReset.token_version));
  assert.equal(afterCompletionFailure.reset_token_hash, resetHash,
    'le jeton reste utilisable lorsque le commit HMAC échoue');
  const [[completedEventsAfterFailure]] = await pool.query(completedCountQuery, [userId]);
  assert.equal(Number(completedEventsAfterFailure.total), 0);
  const oldSessionAfterFailure = await request(app)
    .get('/api/auth/me')
    .set('Authorization', 'Bearer ' + oldSessionToken);
  assert.equal(oldSessionAfterFailure.status, 200,
    'la session en cours reste valide puisque la révocation a été rollbackée');

  const replacementCredential = crypto.randomBytes(32).toString('hex');
  const completed = await request(app)
    .post('/api/auth/reinitialiser-mot-de-passe')
    .send({ token: rawToken, password: replacementCredential });
  assert.equal(completed.status, 200, completed.text);

  const [[afterReset]] = await pool.query(
    'SELECT password_hash, token_version, reset_token_hash, reset_token_expires FROM users WHERE id = ?',
    [userId]
  );
  assert.notEqual(afterReset.password_hash, beforeReset.password_hash);
  assert.equal(Number(afterReset.token_version), Number(beforeReset.token_version) + 1);
  assert.equal(afterReset.reset_token_hash, null);
  assert.equal(afterReset.reset_token_expires, null);

  const oldSessionRevoked = await request(app)
    .get('/api/auth/me')
    .set('Authorization', 'Bearer ' + oldSessionToken);
  assert.equal(oldSessionRevoked.status, 401,
    'la consommation du jeton révoque les sessions précédemment émises');

  const loginWithNewPassword = await request(app)
    .post('/api/auth/login')
    .send({ email, password: replacementCredential });
  assert.equal(loginWithNewPassword.status, 200, loginWithNewPassword.text);

  const [[completedEvent]] = await pool.query(
    "SELECT actor_user_id, actor_kind, outcome, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'auth.password_reset.completed' ORDER BY chain_sequence DESC LIMIT 1",
    [userId]
  );
  assert.ok(completedEvent);
  assert.equal(completedEvent.actor_user_id, null);
  assert.equal(completedEvent.actor_kind, 'anonymous');
  assert.equal(completedEvent.outcome, 'success');
  const completedMetadata = typeof completedEvent.metadata_json === 'string'
    ? JSON.parse(completedEvent.metadata_json)
    : completedEvent.metadata_json;
  assert.deepEqual(completedMetadata, {
    auth_method: 'reset_token',
    sessions_revoked: true
  });

  const metadataKeys = [
    ...Object.keys(requestMetadata),
    ...Object.keys(completedMetadata)
  ].join(',');
  const serializedMetadata = JSON.stringify([requestMetadata, completedMetadata]);
  assert.doesNotMatch(metadataKeys, /email|token|password|secret|authorization/i,
    'aucune clé de métadonnée sensible ne doit être utilisée');
  assert.equal(serializedMetadata.includes(email), false);
  assert.equal(serializedMetadata.includes(rawToken), false);
  assert.equal(serializedMetadata.includes(resetHash), false);
  assert.equal(serializedMetadata.includes(replacementCredential), false);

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
