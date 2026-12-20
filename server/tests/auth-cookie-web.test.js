'use strict';

// Parcours complet d'authentification web par cookie HttpOnly (base MySQL de test requise,
// voir tests/setup.js), avec conservation du contrat Bearer pour les clients natifs/API.
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const {
  app,
  setupTestDatabase,
  emailDeTest,
  confirmerEmailCompteTest,
  nettoyerUtilisateur,
  teardownTestEnvironment
} = require('./setup');

const PASSWORD = 'motdepasse123';
const utilisateurs = [];
const comptes = {};

async function inscrire(prefixe, { client = null } = {}) {
  const email = emailDeTest(prefixe);
  const req = request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Compte ' + prefixe,
      email,
      password: PASSWORD,
      entreprise_nom: 'Société ' + prefixe,
      acceptTerms: true
    });
  if (client) req.set('X-SF-Client', client);
  const res = await req;
  assert.equal(res.status, 201, res.text);
  if (res.body.user?.id) {
    utilisateurs.push(res.body.user.id);
    await confirmerEmailCompteTest(res.body.user.id);
  }
  return { email, res };
}

function cookieSession(res) {
  const cookies = res.headers['set-cookie'] || [];
  return cookies.find((c) => /^sf_token=/.test(c)) || '';
}

describe('Authentification web par cookie HttpOnly', () => {
  before(async () => {
    await setupTestDatabase();
    const a = await inscrire('cookie-a');
    comptes.a = { email: a.email, userId: a.res.body.user.id };
    const b = await inscrire('cookie-b');
    comptes.b = { email: b.email, userId: b.res.body.user.id };
  });

  after(async () => {
    for (const id of utilisateurs) await nettoyerUtilisateur(id);
  });

  test('inscription web : aucun JWT ni cookie de session avant confirmation email', async () => {
    const { res } = await inscrire('cookie-web-register', { client: 'web' });
    assert.equal(res.body.token, undefined, 'le web ne doit jamais recevoir le JWT dans le corps');
    assert.equal(res.body.user.email.startsWith('cookie-web-register-'), true);
    assert.equal(res.body.email_verification_required, false,
      'les fixtures intégration représentent un compte historique ; le flux strict est testé séparément');
    assert.equal(cookieSession(res), '', 'aucun cookie de session ne doit être posé pendant l’inscription');
  });

  test('connexion web sans jeton dans le corps ; le cookie seul ouvre /auth/me', async () => {
    const agent = request.agent(app);
    const login = await agent
      .post('/api/auth/login')
      .set('X-SF-Client', 'web')
      .send({ email: comptes.a.email, password: PASSWORD });
    assert.equal(login.status, 200, login.text);
    assert.equal(login.body.token, undefined, 'aucun JWT ne doit être exposé au JavaScript web');
    assert.ok(login.body.user && login.body.user.email === comptes.a.email);
    assert.match(cookieSession(login), /HttpOnly/i);

    const me = await agent.get('/api/auth/me');
    assert.equal(me.status, 200, me.text);
    assert.equal(me.body.user.email, comptes.a.email);
  });

  test('clients natifs / API (sans X-SF-Client: web) : le jeton Bearer reste renvoyé et fonctionnel', async () => {
    for (const header of [null, 'native']) {
      const req = request(app).post('/api/auth/login').send({ email: comptes.a.email, password: PASSWORD });
      if (header) req.set('X-SF-Client', header);
      const res = await req;
      assert.equal(res.status, 200, res.text);
      assert.ok(res.body.token, 'le champ token doit rester présent hors client web');
      assert.match(cookieSession(res), /HttpOnly/i, 'le cookie est aussi posé pour les clients natifs');
      const me = await request(app).get('/api/auth/me').set('Authorization', 'Bearer ' + res.body.token);
      assert.equal(me.status, 200, me.text);
    }
  });

  test('requête par cookie : 401 sans cookie, 403 sur mutation sans en-tête anti-CSRF ou origine tierce', async () => {
    assert.equal((await request(app).get('/api/auth/me')).status, 401);
    assert.equal((await request(app).get('/api/auth/me').set('Cookie', 'sf_token=jeton-invalide')).status, 401);

    const agent = request.agent(app);
    const login = await agent.post('/api/auth/login').send({ email: comptes.a.email, password: PASSWORD });
    assert.equal(login.status, 200);

    const sansCsrf = await agent.put('/api/auth/entreprise').send({ entreprise_nom: 'Interdit' });
    assert.equal(sansCsrf.status, 403, sansCsrf.text);
    assert.match(sansCsrf.body.error, /CSRF/i);

    const origineTierce = await agent
      .put('/api/auth/entreprise')
      .set('X-Requested-With', 'SamaFacturePro')
      .set('Origin', 'https://site-malveillant.example')
      .send({ entreprise_nom: 'Interdit' });
    assert.equal(origineTierce.status, 403, origineTierce.text);
    assert.match(origineTierce.body.error, /origine/i);

    const autorise = await agent
      .put('/api/auth/entreprise')
      .set('X-Requested-With', 'SamaFacturePro')
      .send({ entreprise_nom: 'Société A mise à jour' });
    assert.equal(autorise.status, 200, autorise.text);
    assert.equal(autorise.body.user.entreprise_nom, 'Société A mise à jour');
  });

  test('logout web : 403 sans en-tête anti-CSRF, puis 204, cookie effacé et jetons de toutes les sessions révoqués', async () => {
    const web = request.agent(app);
    const native = await request(app).post('/api/auth/login').send({ email: comptes.a.email, password: PASSWORD });
    assert.equal(native.status, 200);
    const bearer = native.body.token;
    const secondWeb = request.agent(app);
    assert.equal((await secondWeb.post('/api/auth/login').set('X-SF-Client', 'web').send({
      email: comptes.a.email, password: PASSWORD
    })).status, 200);

    const loginWeb = await web.post('/api/auth/login').set('X-SF-Client', 'web').send({
      email: comptes.a.email, password: PASSWORD
    });
    assert.equal(loginWeb.status, 200);

    const refus = await web.post('/api/auth/logout');
    assert.equal(refus.status, 403, refus.text);

    const logout = await web.post('/api/auth/logout').set('X-Requested-With', 'SamaFacturePro');
    assert.equal(logout.status, 204, logout.text);
    assert.ok((logout.headers['set-cookie'] || []).some((c) => /^sf_token=;/.test(c) || /Expires=Thu, 01 Jan 1970/i.test(c)),
      'le cookie de session doit être effacé');

    assert.equal((await web.get('/api/auth/me')).status, 401, 'le cookie ne doit plus ouvrir de session');
    assert.equal((await request(app).get('/api/auth/me').set('Authorization', 'Bearer ' + bearer)).status, 401,
      'la révocation (token_version) invalide aussi les sessions natives');
    assert.equal((await secondWeb.get('/api/auth/me')).status, 401,
      'les autres sessions web du même compte sont révoquées (comportement documenté)');
  });

  test('deux comptes connectés simultanément dans le même navigateur (agents séparés) restent isolés', async () => {
    const agentA = request.agent(app);
    const agentB = request.agent(app);
    assert.equal((await agentA.post('/api/auth/login').set('X-SF-Client', 'web').send({
      email: comptes.a.email, password: PASSWORD
    })).status, 200);
    assert.equal((await agentB.post('/api/auth/login').set('X-SF-Client', 'web').send({
      email: comptes.b.email, password: PASSWORD
    })).status, 200);

    const [meA, meB] = await Promise.all([agentA.get('/api/auth/me'), agentB.get('/api/auth/me')]);
    assert.equal(meA.body.user.email, comptes.a.email);
    assert.equal(meB.body.user.email, comptes.b.email);

    const logoutB = await agentB.post('/api/auth/logout').set('X-Requested-With', 'SamaFacturePro');
    assert.equal(logoutB.status, 204);
    assert.equal((await agentB.get('/api/auth/me')).status, 401);
    const meAApres = await agentA.get('/api/auth/me');
    assert.equal(meAApres.status, 200, 'la déconnexion de B ne doit pas affecter la session de A');
    assert.equal(meAApres.body.user.email, comptes.a.email);
  });
});

after(teardownTestEnvironment);
