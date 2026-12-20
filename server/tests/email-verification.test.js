const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const request = require('supertest');
process.env.SAMAFACTURE_TEST_EMAIL_VERIFICATION = 'required';
const { app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment } = require('./setup');

describe('Vérification de l’adresse email', () => {
  const ids = [];
  const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');

  async function creerCompte(prefixe) {
    const res = await request(app).post('/api/auth/register')
      .send({ nom: prefixe, email: emailDeTest(prefixe), password: 'motdepasse123', acceptTerms: true });
    assert.equal(res.status, 201, res.text);
    ids.push(res.body.user.id);
    return { id: res.body.user.id, email: res.body.user.email, auth: { Authorization: `Bearer ${res.body.token}` }, user: res.body.user };
  }
  // Le jeton clair n'existe que dans l'email : on en pose un connu pour tester la confirmation.
  async function poserJeton(id, { expire = false } = {}) {
    const brut = crypto.randomBytes(32).toString('hex');
    await pool.query(
      `UPDATE users SET email_verify_token_hash = ?, email_verify_expires = DATE_ADD(NOW(), INTERVAL ${expire ? '-1' : '1'} HOUR), email_verify_last_sent_at = DATE_SUB(NOW(), INTERVAL 2 MINUTE) WHERE id = ?`,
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

  test('un nouveau compte email ne reçoit pas de session métier avant confirmation', async () => {
    const email = emailDeTest('verif-session-bloquee');
    const inscription = await request(app)
      .post('/api/auth/register')
      .set('X-SF-Client', 'web')
      .send({ nom: 'Compte non confirmé', email, password: 'motdepasse123', acceptTerms: true });
    assert.equal(inscription.status, 201, inscription.text);
    ids.push(inscription.body.user.id);
    assert.equal(inscription.body.token, undefined, 'le navigateur ne reçoit aucun Bearer token');
    assert.equal((inscription.headers['set-cookie'] || []).some(cookie => /sf_token=/i.test(cookie)), false,
      'aucun cookie de session métier ne doit être posé avant confirmation');

    const connexion = await request(app).post('/api/auth/login')
      .send({ email, password: 'motdepasse123' });
    assert.equal(connexion.status, 403, connexion.text);
    assert.equal(connexion.body.code, 'EMAIL_VERIFICATION_REQUIRED');
    assert.equal(connexion.body.token, undefined);

    const compteNatif = await creerCompte('verif-ticket-natif');
    assert.ok(compteNatif.auth.Authorization, 'le contrat Bearer natif conserve un jeton de vérification');
    assert.equal((await request(app).get('/api/auth/me').set(compteNatif.auth)).status, 403);
    assert.equal((await request(app).get('/api/clients').set(compteNatif.auth)).status, 403);
    assert.equal((await request(app).post('/api/auth/renvoyer-verification').set(compteNatif.auth)).status, 200);
  });

  test('le renvoi public ne révèle pas si un compte éligible existe et remplace son jeton', async () => {
    const compte = await creerCompte('verif-renvoi-public');
    await poserJeton(compte.id);
    const [[avant]] = await pool.query('SELECT email_verify_token_hash FROM users WHERE id = ?', [compte.id]);
    const connu = await request(app).post('/api/auth/renvoyer-verification-public')
      .send({ email: compte.email });
    const inconnu = await request(app).post('/api/auth/renvoyer-verification-public')
      .send({ email: emailDeTest('verif-inconnu') });
    const [[apres]] = await pool.query('SELECT email_verify_token_hash FROM users WHERE id = ?', [compte.id]);
    assert.equal(connu.status, 200, connu.text);
    assert.equal(inconnu.status, 200, inconnu.text);
    assert.deepEqual(connu.body, inconnu.body);
    assert.notEqual(apres.email_verify_token_hash, avant.email_verify_token_hash,
      'le renvoi doit remplacer atomiquement le hash du lien précédent');
  });

  test('les comptes historiques sans exigence d’email restent compatibles', async () => {
    const compte = await creerCompte('verif-legacy');
    await pool.query(
      'UPDATE users SET email_verification_required_at = NULL WHERE id = ?',
      [compte.id]
    );
    const connexion = await request(app).post('/api/auth/login')
      .send({ email: compte.email, password: 'motdepasse123' });
    assert.equal(connexion.status, 200, connexion.text);
    assert.ok(connexion.body.token);
  });

  test('le lien confirme l’adresse une seule fois', async () => {
    const compte = await creerCompte('verif-ok');
    const jeton = await poserJeton(compte.id);
    assert.equal((await request(app).post('/api/auth/verifier-email').send({ token: jeton })).status, 200);
    assert.equal((await request(app).get('/api/auth/me').set(compte.auth)).status, 401,
      'le jeton de vérification ne doit pas devenir une session après confirmation');
    const login = await request(app).post('/api/auth/login')
      .send({ email: compte.email, password: 'motdepasse123' });
    assert.equal(login.status, 200, login.text);
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${login.body.token}`);
    assert.equal(me.status, 200, me.text);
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
