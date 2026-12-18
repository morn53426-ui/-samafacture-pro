const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const request = require('supertest');
const { app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment } = require('./setup');

describe('Vérification de l’adresse email', () => {
  const ids = [];
  const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');

  async function creerCompte(prefixe) {
    const res = await request(app).post('/api/auth/register')
      .send({ nom: prefixe, email: emailDeTest(prefixe), password: 'motdepasse123', acceptTerms: true });
    assert.equal(res.status, 201, res.text);
    ids.push(res.body.user.id);
    return { id: res.body.user.id, auth: { Authorization: `Bearer ${res.body.token}` }, user: res.body.user };
  }
  // Le jeton clair n'existe que dans l'email : on en pose un connu pour tester la confirmation.
  async function poserJeton(id, { expire = false } = {}) {
    const brut = crypto.randomBytes(32).toString('hex');
    await pool.query(
      `UPDATE users SET email_verify_token_hash = ?, email_verify_expires = DATE_ADD(NOW(), INTERVAL ${expire ? '-1' : '1'} HOUR) WHERE id = ?`,
      [sha(brut), id]
    );
    return brut;
  }

  before(setupTestDatabase);
  after(async () => {
    for (const id of ids) await nettoyerUtilisateur(id);
    await teardownTestEnvironment();
  });

  test('un nouveau compte n’est pas confirmé et n’expose aucun jeton', async () => {
    const { user } = await creerCompte('verif-nouveau');
    assert.equal(user.email_verified_at, null);
    assert.ok(!('email_verify_token_hash' in user));
    assert.ok(!('email_verify_expires' in user));
  });

  test('le lien confirme l’adresse une seule fois', async () => {
    const compte = await creerCompte('verif-ok');
    const jeton = await poserJeton(compte.id);
    assert.equal((await request(app).post('/api/auth/verifier-email').send({ token: jeton })).status, 200);
    const me = await request(app).get('/api/auth/me').set(compte.auth);
    assert.ok(me.body.user.email_verified_at);
    assert.equal((await request(app).post('/api/auth/verifier-email').send({ token: jeton })).status, 400);
  });

  test('refuse un jeton expiré, inconnu ou mal formé', async () => {
    const compte = await creerCompte('verif-refus');
    const expire = await poserJeton(compte.id, { expire: true });
    assert.equal((await request(app).post('/api/auth/verifier-email').send({ token: expire })).status, 400);
    assert.equal((await request(app).post('/api/auth/verifier-email').send({ token: 'a'.repeat(64) })).status, 400);
    assert.equal((await request(app).post('/api/auth/verifier-email').send({ token: "' OR 1=1 --" })).status, 400);
    const [[ligne]] = await pool.query('SELECT email_verified_at FROM users WHERE id = ?', [compte.id]);
    assert.equal(ligne.email_verified_at, null);
  });

  test('le renvoi remplace l’ancien jeton et exige d’être connecté', async () => {
    const compte = await creerCompte('verif-renvoi');
    const ancien = await poserJeton(compte.id);
    assert.equal((await request(app).post('/api/auth/renvoyer-verification')).status, 401);
    assert.equal((await request(app).post('/api/auth/renvoyer-verification').set(compte.auth)).status, 200);
    assert.equal((await request(app).post('/api/auth/verifier-email').send({ token: ancien })).status, 400);
  });
});
