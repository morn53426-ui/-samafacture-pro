const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment } = require('./setup');
const mfa = require('../utils/admin-mfa');

describe('Double authentification des administrateurs plateforme', () => {
  const precedent = { ids: process.env.SUNUPILOT_ADMIN_USER_IDS, off: process.env.SUNUPILOT_ADMIN_MFA };
  let admin; let autre;

  async function creer(prefixe) {
    const res = await request(app).post('/api/auth/register')
      .send({ nom: prefixe, email: emailDeTest(prefixe), password: 'motdepasse123', acceptTerms: true });
    assert.equal(res.status, 201, res.text);
    return { id: res.body.user.id, auth: { Authorization: `Bearer ${res.body.token}` } };
  }

  before(async () => {
    await setupTestDatabase();
    delete process.env.SUNUPILOT_ADMIN_MFA;
    admin = await creer('mfa-admin');
    autre = await creer('mfa-autre');
    process.env.SUNUPILOT_ADMIN_USER_IDS = String(admin.id);
  });
  after(async () => {
    for (const c of [admin, autre]) await nettoyerUtilisateur(c.id);
    if (precedent.ids === undefined) delete process.env.SUNUPILOT_ADMIN_USER_IDS; else process.env.SUNUPILOT_ADMIN_USER_IDS = precedent.ids;
    if (precedent.off === undefined) delete process.env.SUNUPILOT_ADMIN_MFA; else process.env.SUNUPILOT_ADMIN_MFA = precedent.off;
    await teardownTestEnvironment();
  });

  test('le code TOTP respecte le vecteur de test RFC 6238', () => {
    // Secret ASCII « 12345678901234567890 », t = 59 s → 94287082 ; 6 derniers chiffres : 287082.
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // gitleaks:allow (vecteur public RFC 6238)
    assert.equal(mfa.code(secret, 1), '287082');
    assert.equal(mfa.verifierCode(secret, '287082', 59_000), 1);
    assert.equal(mfa.verifierCode(secret, '000000', 59_000), null);
    assert.equal(mfa.verifierCode(secret, 'abcdef', 59_000), null);
  });

  test('sans preuve, les données du centre sont refusées même pour un administrateur', async () => {
    const res = await request(app).get('/api/admin/overview').set(admin.auth);
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'ADMIN_MFA_REQUIRED');
    assert.equal((await request(app).get('/api/admin/payment-reconciliation').set(admin.auth)).body.code, 'ADMIN_MFA_REQUIRED');
  });

  test('un non-administrateur ne peut ni activer ni vérifier', async () => {
    assert.equal((await request(app).post('/api/admin/mfa/setup').set(autre.auth)).status, 403);
    assert.equal((await request(app).post('/api/admin/mfa/verify').set(autre.auth).send({ code: '123456' })).status, 403);
  });

  test('activation, preuve par cookie, rejeu refusé, secret jamais exposé', async () => {
    const setup = await request(app).post('/api/admin/mfa/setup').set(admin.auth);
    assert.equal(setup.status, 200, setup.text);
    const secret = setup.body.secret;
    const [[brut]] = await pool.query('SELECT admin_totp_secret_enc FROM users WHERE id = ?', [admin.id]);
    assert.ok(!brut.admin_totp_secret_enc.includes(secret), 'le secret doit être chiffré en base');

    assert.equal((await request(app).post('/api/admin/mfa/enable').set(admin.auth).send({ code: '000000' })).status, 400);
    const pas = Math.floor(Date.now() / 30000);
    const enable = await request(app).post('/api/admin/mfa/enable').set(admin.auth).send({ code: mfa.code(secret, pas) });
    assert.equal(enable.status, 200, enable.text);
    const cookie = enable.headers['set-cookie'].find((c) => c.startsWith('sf_admin_mfa='));
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Strict/i);

    const ok = await request(app).get('/api/admin/overview').set(admin.auth).set('Cookie', cookie.split(';')[0]);
    assert.equal(ok.status, 200, ok.text);
    // Le même code ne peut pas rouvrir une session.
    const rejeu = await request(app).post('/api/admin/mfa/verify').set(admin.auth).send({ code: mfa.code(secret, pas) });
    assert.equal(rejeu.status, 400);
    // La preuve d'un administrateur ne vaut rien sur une autre session.
    // Le JWT est daté à la seconde : deux connexions dans la même seconde donneraient le même jeton.
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const autreSession = await request(app).post('/api/auth/login')
      .send({ email: (await pool.query('SELECT email FROM users WHERE id = ?', [admin.id]))[0][0].email, password: 'motdepasse123' });
    const sessionB = { Authorization: `Bearer ${autreSession.body.token}` };
    const refus = await request(app).get('/api/admin/overview').set(sessionB).set('Cookie', cookie.split(';')[0]);
    assert.equal(refus.status, 403);
    const me = await request(app).get('/api/auth/me').set(admin.auth);
    assert.ok(!('admin_totp_secret_enc' in me.body.user));
    assert.ok(!('admin_totp_last_step' in me.body.user));
  });
});
