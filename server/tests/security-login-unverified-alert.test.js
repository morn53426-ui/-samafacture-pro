'use strict';

// B-05 : les connexions bloquées pour email non vérifié sont journalisées en
// auth.login.failed, mais ne doivent pas compter dans la détection de force brute.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const {
  app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment
} = require('./setup');

let userId;

before(async () => {
  await setupTestDatabase();
});

after(async () => {
  if (userId) await nettoyerUtilisateur(userId);
  await teardownTestEnvironment();
});

test('B-05 : les blocages email_not_verified ne déclenchent pas d’alerte de force brute', async () => {
  const email = emailDeTest('security-unverified-b05');
  const passwordHash = await bcrypt.hash('motdepasse123', 10);
  const [insert] = await pool.query(
    `INSERT INTO users (nom, email, password_hash, entreprise_nom, plan, trial_status, email_verification_required_at)
     VALUES (?, ?, ?, ?, 'gratuit', 'not_started', UTC_TIMESTAMP())`,
    ['Compte non vérifié B-05', email, passwordHash, 'Entreprise non vérifiée B-05']
  );
  userId = Number(insert.insertId);

  for (let i = 0; i < 4; i++) {
    const blocked = await request(app).post('/api/auth/login').send({ email, password: 'motdepasse123' });
    assert.equal(blocked.status, 403, blocked.text);
    assert.equal(blocked.body.code, 'EMAIL_VERIFICATION_REQUIRED');
  }

  const firstWrong = await request(app).post('/api/auth/login').send({ email, password: 'mauvais-mot-de-passe' });
  assert.equal(firstWrong.status, 401, firstWrong.text);
  let [alerts] = await pool.query(
    "SELECT id FROM pro_security_alerts WHERE tenant_scope_id = ? AND alert_type = 'auth.failed_login_burst'",
    [userId]
  );
  assert.equal(alerts.length, 0,
    'quatre blocages email non vérifié + un mauvais mot de passe ne doivent pas créer d’alerte');

  for (let i = 0; i < 4; i++) {
    const failed = await request(app).post('/api/auth/login').send({ email, password: 'mauvais-mot-de-passe' });
    assert.equal(failed.status, 401, failed.text);
  }
  [alerts] = await pool.query(
    "SELECT id FROM pro_security_alerts WHERE tenant_scope_id = ? AND alert_type = 'auth.failed_login_burst'",
    [userId]
  );
  assert.equal(alerts.length, 1, 'cinq vrais échecs de mot de passe doivent déclencher l’alerte');
});
