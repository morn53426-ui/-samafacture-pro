'use strict';

process.env.GOOGLE_CLIENT_ID = 'samafacture-google-test.apps.googleusercontent.com';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { linkGoogleIdentity, findGoogleUserAfterInsertConflict } = require('../utils/google-account');
const { OAuth2Client } = require('google-auth-library');
const { verifyAuditChain } = require('../utils/audit-ledger');
const { TRIAL_DAYS } = require('../utils/free-trial');
const request = require('supertest');
const { app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment } = require('./setup');

describe('Concurrence de liaison des comptes Google', () => {
  test('une identité Google déjà liée est réutilisée sans réinitialiser le mot de passe', async () => {
    const user = { id: 7, google_id: 'google-7', password_hash: 'hash-existant' };
    const calls = [];
    const pool = { query: async (...args) => { calls.push(args); return [[], []]; } };
    const linked = await linkGoogleIdentity(pool, user, 'google-7', async () => {
      throw new Error('le hash ne doit pas être recalculé');
    });
    assert.equal(linked, user);
    assert.equal(calls.length, 0);
  });

  test('lie un compte sans google_id en une mise à jour atomique et révoque ses sessions', async () => {
    const user = { id: 8, google_id: null };
    const calls = [];
    const linkedRow = { id: 8, google_id: 'google-8', token_version: 3 };
    const pool = {
      query: async (sql, params) => {
        calls.push({ sql, params });
        if (sql.startsWith('UPDATE users')) return [{ affectedRows: 1 }, []];
        if (sql === 'SELECT * FROM users WHERE id = ?') return [[linkedRow], []];
        throw new Error('Requête inattendue : ' + sql);
      }
    };
    let hashCalls = 0;
    const linked = await linkGoogleIdentity(pool, user, 'google-8', async () => {
      hashCalls += 1;
      return 'hash-aleatoire';
    });
    assert.equal(linked, linkedRow);
    assert.equal(hashCalls, 1);
    assert.match(calls[0].sql, /token_version = token_version \+ 1/);
    assert.match(calls[0].sql, /google_id IS NULL OR google_id = ''/);
    assert.deepEqual(calls[0].params, ['google-8', 'hash-aleatoire', 8]);
    assert.equal(calls.length, 2);
  });

  test('ne remplace pas une identité Google différente liée entre-temps', async () => {
    const user = { id: 9, google_id: null };
    const calls = [];
    const linkedByAnotherRequest = { id: 9, google_id: 'google-other' };
    const pool = {
      query: async (sql) => {
        calls.push(sql);
        if (sql.startsWith('UPDATE users')) return [{ affectedRows: 0 }, []];
        return [[linkedByAnotherRequest], []];
      }
    };
    const linked = await linkGoogleIdentity(pool, user, 'google-request', async () => 'hash');
    assert.equal(linked, null);
    assert.equal(calls.length, 2);
  });

  test('refuse une collision unique de google_id au lieu de remplacer un autre compte', async () => {
    const user = { id: 10, google_id: null };
    const pool = {
      query: async (sql) => {
        if (sql.startsWith('UPDATE users')) {
          const error = new Error('duplicate google_id');
          error.code = 'ER_DUP_ENTRY';
          throw error;
        }
        throw new Error('aucune relecture attendue');
      }
    };
    const linked = await linkGoogleIdentity(pool, user, 'google-owned-elsewhere', async () => 'hash');
    assert.equal(linked, null);
  });

  test('après une insertion concurrente, privilégie le même Google ID avant l’email', async () => {
    const calls = [];
    const googleUser = { id: 11, google_id: 'google-11', email: 'same@example.test' };
    const pool = {
      query: async (sql, params) => {
        calls.push({ sql, params });
        if (sql.includes('WHERE google_id = ?')) return [[googleUser], []];
        throw new Error('la recherche par email ne doit pas être nécessaire');
      }
    };
    const result = await findGoogleUserAfterInsertConflict(pool, 'google-11', 'same@example.test');
    assert.deepEqual(result, { source: 'google', user: googleUser });
    assert.equal(calls.length, 1);
  });

  test('après une insertion concurrente email, retourne le compte existant à l’étape de liaison', async () => {
    const calls = [];
    const emailUser = { id: 12, google_id: null, email: 'same@example.test' };
    const pool = {
      query: async (sql, params) => {
        calls.push({ sql, params });
        if (sql.includes('WHERE google_id = ?')) return [[], []];
        if (sql.includes('WHERE email = ?')) return [[emailUser], []];
        throw new Error('Requête inattendue : ' + sql);
      }
    };
    const result = await findGoogleUserAfterInsertConflict(pool, 'google-12', 'same@example.test');
    assert.deepEqual(result, { source: 'email', user: emailUser });
    assert.equal(calls.length, 2);
  });

  test('signale une collision non retrouvée sans masquer l’erreur appelante', async () => {
    const pool = { query: async () => [[], []] };
    const result = await findGoogleUserAfterInsertConflict(pool, 'google-13', 'missing@example.test');
    assert.deepEqual(result, { source: 'missing', user: null });
  });
});

describe('Route OAuth Google : courses d’inscription réelles sur MySQL', () => {
  const emailsCreated = [];
  before(async () => { await setupTestDatabase(); });
  after(async () => {
    for (const email of emailsCreated) {
      const [rows] = await pool.query('SELECT id FROM users WHERE email = ?', [email]);
      for (const row of rows) await nettoyerUtilisateur(row.id);
    }
    await teardownTestEnvironment();
  });

  async function forceEmailSelectBarrier(email) {
    const originalQuery = pool.query.bind(pool);
    let arrivals = 0;
    let release;
    const barrier = new Promise(resolve => { release = resolve; });
    pool.query = async (sql, params) => {
      const result = await originalQuery(sql, params);
      if (sql === 'SELECT * FROM users WHERE email = ?' && params && params[0] === email && arrivals < 2) {
        arrivals += 1;
        if (arrivals === 2) release();
        await barrier;
      }
      return result;
    };
    return () => { pool.query = originalQuery; };
  }

  test('deux connexions simultanées du même Google ID retournent toutes deux une session', async t => {
    const email = emailDeTest('google-identique');
    emailsCreated.push(email);
    const googleId = 'google-same-' + Date.now();
    const payload = { sub: googleId, email, name: 'Test Google', email_verified: true };
    t.mock.method(OAuth2Client.prototype, 'verifyIdToken', async ({ idToken }) => ({
      getPayload: () => idToken === 'credential-same' ? payload : null
    }));
    const restoreQuery = await forceEmailSelectBarrier(email);
    let responses;
    try {
      responses = await Promise.all([1, 2].map(() => request(app).post('/api/auth/google').send({
        credential: 'credential-same', acceptTerms: true, plan: 'pro'
      })));
    } finally {
      restoreQuery();
    }
    assert.deepEqual(responses.map(response => response.status).sort(), [200, 200]);
    const [rows] = await pool.query('SELECT id, google_id FROM users WHERE email = ?', [email]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].google_id, googleId);

    const userId = Number(rows[0].id);
    const [started] = await pool.query(
      "SELECT actor_kind, actor_user_id, metadata_json FROM pro_audit_events " +
      "WHERE tenant_scope_id = ? AND event_type = 'subscription.trial_started'",
      [userId]
    );
    assert.equal(started.length, 1,
      'les connexions Google concurrentes ne doivent démarrer qu’un seul essai');
    assert.equal(started[0].actor_kind, 'user');
    assert.equal(Number(started[0].actor_user_id), userId);
    const startMetadata = typeof started[0].metadata_json === 'string'
      ? JSON.parse(started[0].metadata_json)
      : started[0].metadata_json;
    assert.equal(startMetadata.duration_days, TRIAL_DAYS);
    assert.equal(startMetadata.trial_plan, 'pro');
    const [[trialDuration]] = await pool.query(
      'SELECT TIMESTAMPDIFF(SECOND, trial_started_at, trial_ends_at) AS seconds FROM users WHERE id = ?',
      [userId]
    );
    assert.equal(Number(trialDuration.seconds), TRIAL_DAYS * 24 * 60 * 60,
      'une création de compte Google doit recevoir exactement quinze jours');

    await pool.query(
      'UPDATE users SET trial_ends_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 SECOND) WHERE id = ?',
      [userId]
    );
    const expiredLogin = await request(app).post('/api/auth/google').send({
      credential: 'credential-same', acceptTerms: true
    });
    assert.equal(expiredLogin.status, 200, expiredLogin.text);

    const [expired] = await pool.query(
      "SELECT actor_kind, actor_user_id, metadata_json FROM pro_audit_events " +
      "WHERE tenant_scope_id = ? AND event_type = 'subscription.trial_expired'",
      [userId]
    );
    assert.equal(expired.length, 1);
    assert.equal(expired[0].actor_kind, 'system');
    assert.equal(expired[0].actor_user_id, null);
    const expiryMetadata = typeof expired[0].metadata_json === 'string'
      ? JSON.parse(expired[0].metadata_json)
      : expired[0].metadata_json;
    assert.equal(expiryMetadata.new_plan, 'gratuit');
    assert.equal(expiryMetadata.reason, 'period_elapsed');
    assert.equal((await verifyAuditChain(userId)).valid, true);
  });

  test('deux identités Google différentes sur le même email ne peuvent pas se remplacer', async t => {
    const email = emailDeTest('google-conflit');
    emailsCreated.push(email);
    const googleIdA = 'google-a-' + Date.now();
    const googleIdB = 'google-b-' + Date.now();
    const payloads = {
      'credential-a': { sub: googleIdA, email, name: 'Test Google A', email_verified: true },
      'credential-b': { sub: googleIdB, email, name: 'Test Google B', email_verified: true }
    };
    t.mock.method(OAuth2Client.prototype, 'verifyIdToken', async ({ idToken }) => ({
      getPayload: () => payloads[idToken] || null
    }));
    const restoreQuery = await forceEmailSelectBarrier(email);
    let responses;
    try {
      responses = await Promise.all(['credential-a', 'credential-b'].map(credential =>
        request(app).post('/api/auth/google').send({ credential, acceptTerms: true })
      ));
    } finally {
      restoreQuery();
    }
    assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
    const [rows] = await pool.query('SELECT id, google_id FROM users WHERE email = ?', [email]);
    assert.equal(rows.length, 1);
    assert.ok([googleIdA, googleIdB].includes(rows[0].google_id));
  });
});
