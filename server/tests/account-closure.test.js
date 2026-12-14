const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment } = require('./setup');

describe('Fermeture de compte', () => {
  const ids = [];
  const MOT_DE_PASSE = 'motdepasse123';

  async function creerCompte(prefixe) {
    const email = emailDeTest(prefixe);
    const res = await request(app).post('/api/auth/register')
      .send({ nom: prefixe, email, password: MOT_DE_PASSE, acceptTerms: true });
    assert.equal(res.status, 201, res.text);
    ids.push(res.body.user.id);
    return { id: res.body.user.id, email, auth: { Authorization: `Bearer ${res.body.token}` } };
  }
  const fermer = (compte, corps) => request(app).post('/api/compte/cloture').set(compte.auth).send(corps);

  before(setupTestDatabase);
  after(async () => {
    for (const id of ids) await nettoyerUtilisateur(id);
    await teardownTestEnvironment();
  });

  test('exige l’email et le mot de passe exacts', async () => {
    const compte = await creerCompte('cloture-refus');
    assert.equal((await fermer(compte, { confirmation: 'x@y.z', password: MOT_DE_PASSE })).status, 400);
    assert.equal((await fermer(compte, { confirmation: compte.email, password: 'faux' })).status, 403);
    assert.equal((await request(app).get('/api/auth/me').set(compte.auth)).status, 200);
  });

  test('coupe tous les accès sans supprimer les données', async () => {
    const compte = await creerCompte('cloture-ok');
    const membre = await creerCompte('cloture-membre');
    const temoin = await creerCompte('cloture-temoin');
    const client = await request(app).post('/api/clients').set(compte.auth).send({ nom: 'Client conservé' });
    assert.equal(client.status, 201, client.text);
    await pool.query(
      "INSERT INTO pro_team_members (owner_user_id, member_user_id, role, permissions_json, active) VALUES (?, ?, 'manager', ?, 1)",
      [compte.id, membre.id, '["clients.read"]']
    );
    const espace = { ...membre.auth, 'X-SF-Company-Owner': String(compte.id) };
    assert.equal((await request(app).get('/api/clients').set(espace)).status, 200);

    const res = await fermer(compte, { confirmation: compte.email.toUpperCase(), password: MOT_DE_PASSE });
    assert.equal(res.status, 204, res.text);

    assert.equal((await request(app).get('/api/auth/me').set(compte.auth)).status, 401);
    const login = await request(app).post('/api/auth/login').send({ email: compte.email, password: MOT_DE_PASSE });
    assert.equal(login.status, 403);
    assert.equal(login.body.code, 'COMPTE_FERME');
    assert.equal((await request(app).get('/api/clients').set(espace)).status, 403);
    assert.equal((await request(app).get('/api/auth/me').set(temoin.auth)).status, 200);

    const [[conserve]] = await pool.query('SELECT COUNT(*) AS n FROM clients WHERE user_id = ?', [compte.id]);
    assert.equal(Number(conserve.n), 1);
    const [[preuve]] = await pool.query(
      "SELECT COUNT(*) AS n FROM pro_audit_events WHERE tenant_id = ? AND event_type = 'account.closed'", [compte.id]
    );
    assert.equal(Number(preuve.n), 1);
  });
});
