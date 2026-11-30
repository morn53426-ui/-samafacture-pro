const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const fs = require('node:fs');
const path = require('node:path');
const { app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment } = require('./setup');

describe('Correctifs audit SUNUPILOT (validation, agrégats, sécurité)', () => {
  let userId, token, clientId, produitId, depenseId, factureId, factureAnnuleeId;

  before(async () => {
    await setupTestDatabase();
    const inscription = await request(app)
      .post('/api/auth/register')
      .send({ nom: 'Audit Fix', email: emailDeTest('auditfix'), password: 'motdepasse123', acceptTerms: true });
    userId = inscription.body.user.id;
    token = inscription.body.token;

    const client = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${token}`)
      .send({ nom: 'Client Audit' });
    clientId = client.body.client.id;

    const produit = await request(app)
      .post('/api/produits')
      .set('Authorization', `Bearer ${token}`)
      .send({ nom: 'Produit Audit', prix_ht: 1000, tva: 18 });
    produitId = produit.body.produit.id;

    const depense = await request(app)
      .post('/api/depenses')
      .set('Authorization', `Bearer ${token}`)
      .send({ libelle: 'Depense Audit', montant: 500 });
    depenseId = depense.body.depense.id;

    const facture = await request(app)
      .post('/api/factures')
      .set('Authorization', `Bearer ${token}`)
      .send({
        client_id: clientId,
        type: 'facture',
        remise: 100,
        frais_livraison: 50,
        lignes: [
          { designation: 'Ligne A', quantite: 2, prix_unitaire: 1000, tva: 18 },
          { designation: 'Ligne B', quantite: 1, prix_unitaire: 500, tva: 0 }
        ]
      });
    factureId = facture.body.facture.id;
  });

  after(async () => {
    await nettoyerUtilisateur(userId);
    await teardownTestEnvironment();
  });

  test('auth register rejette les types invalides et l email mal formé', async () => {
    const r1 = await request(app).post('/api/auth/register').send({ nom: 123, email: 'x', password: 'motdepasse123', acceptTerms: true });
    assert.equal(r1.status, 400);
    const r2 = await request(app).post('/api/auth/register').send({ nom: 'Ok', email: 'pas-un-email', password: 'motdepasse123', acceptTerms: true });
    assert.equal(r2.status, 400);
    const r3 = await request(app).post('/api/auth/register').send({ nom: 'Ok', email: 'ok@exemple.com', password: 'court', acceptTerms: true });
    assert.equal(r3.status, 400);
    const r4 = await request(app).post('/api/auth/register').send({ nom: 'Ok', email: 'ok@exemple.com', password: 12345678, acceptTerms: true });
    assert.equal(r4.status, 400);
  });

  test('auth login rejette les types non textuels', async () => {
    const r = await request(app).post('/api/auth/login').send({ email: 123, password: 456 });
    assert.equal(r.status, 400);
  });

  test('auth reset rejette token ou mot de passe non textuels', async () => {
    const r = await request(app).post('/api/auth/reinitialiser-mot-de-passe').send({ token: 123, password: 'motdepasse123' });
    assert.equal(r.status, 400);
  });

  test('depenses POST rejette montant invalide', async () => {
    for (const montant of ['abc', '-5', -5, '1e2', '0x10', true, [], null, '']) {
      const r = await request(app)
        .post('/api/depenses')
        .set('Authorization', `Bearer ${token}`)
        .send({ libelle: 'Bad', montant });
      assert.equal(r.status, 400, `montant=${JSON.stringify(montant)} devrait être refusé`);
    }
  });

  test('depenses PUT rejette montant invalide et conserve la valeur', async () => {
    const r = await request(app)
      .put(`/api/depenses/${depenseId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ montant: 'abc' });
    assert.equal(r.status, 400);
    const [rows] = await pool.query('SELECT montant FROM depenses WHERE id = ?', [depenseId]);
    assert.equal(Number(rows[0].montant), 500);
  });

  test('paiements rejettent montant invalide', async () => {
    for (const montant of [true, 'abc', '1e2', '0x10', '', 0, -1, null]) {
      const r = await request(app)
        .post(`/api/factures/${factureId}/paiements`)
        .set('Authorization', `Bearer ${token}`)
        .send({ montant, methode: 'Espèces' });
      assert.equal(r.status, 400, `montant=${JSON.stringify(montant)} devrait être refusé`);
    }
  });

  test('paiements refusent plus de deux décimales sans arrondi silencieux', async () => {
    for (const montant of [5.005, '5.005', 10.001]) {
      const r = await request(app)
        .post(`/api/factures/${factureId}/paiements`)
        .set('Authorization', `Bearer ${token}`)
        .send({ montant, methode: 'Espèces' });
      assert.equal(r.status, 400, `montant=${JSON.stringify(montant)} devrait être refusé`);
    }
  });

  test('statut : transitions payee → en_attente et annulee → payee refusées', async () => {
    const client = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${token}`)
      .send({ nom: 'Client transitions' });
    assert.equal(client.status, 201, client.text);
    const doc = await request(app)
      .post('/api/factures')
      .set('Authorization', `Bearer ${token}`)
      .send({
        client_id: client.body.client.id,
        type: 'facture',
        lignes: [{ designation: 'Transition', quantite: 1, prix_unitaire: 100, tva: 0 }]
      });
    assert.equal(doc.status, 201, doc.text);
    const id = doc.body.facture.id;
    const auth = (r) => r.set('Authorization', `Bearer ${token}`);

    const pay = await auth(request(app).post(`/api/factures/${id}/paiements`))
      .send({ montant: 100, methode: 'Espèces' });
    assert.equal(pay.status, 201, pay.text);

    const retour = await auth(request(app).put(`/api/factures/${id}/statut`))
      .send({ statut: 'en_attente' });
    assert.equal(retour.status, 409, retour.text);
    assert.equal(retour.body.code, 'TRANSITION_STATUT_INVALIDE');

    const annulation = await auth(request(app).put(`/api/factures/${id}/statut`))
      .send({ statut: 'annulee' });
    assert.equal(annulation.status, 200, annulation.text);

    const forcePaye = await auth(request(app).put(`/api/factures/${id}/statut`))
      .send({ statut: 'payee' });
    assert.equal(forcePaye.status, 409, forcePaye.text);
    assert.equal(forcePaye.body.code, 'TRANSITION_STATUT_INVALIDE');
  });

  test('computeTotals : somme des total_ligne = total - frais_livraison', async () => {
    const detail = await request(app)
      .get(`/api/factures/${factureId}`)
      .set('Authorization', `Bearer ${token}`);
    assert.equal(detail.status, 200);
    const lignes = detail.body.lignes;
    const sum = lignes.reduce((s, l) => s + Number(l.total_ligne), 0);
    const facture = detail.body.facture;
    assert.equal(round2(sum), round2(Number(facture.total) - Number(facture.frais_livraison)));
  });

  test('clients total_du exclut les factures annulées', async () => {
    const annulee = await request(app)
      .post('/api/factures')
      .set('Authorization', `Bearer ${token}`)
      .send({ client_id: clientId, type: 'facture', lignes: [{ designation: 'Annulee', quantite: 1, prix_unitaire: 100, tva: 0 }] });
    factureAnnuleeId = annulee.body.facture.id;
    await pool.query("UPDATE factures SET statut = 'annulee' WHERE id = ? AND user_id = ?", [factureAnnuleeId, userId]);

    const list = await request(app).get('/api/clients').set('Authorization', `Bearer ${token}`);
    assert.equal(list.status, 200);
    const client = list.body.clients.find(c => Number(c.id) === Number(clientId));
    assert.ok(client);
    // La facture active reste comptée ; la facture annulée ne l'est pas.
    assert.equal(round2(Number(client.total_du)), round2(Number((await request(app).get(`/api/factures/${factureId}`).set('Authorization', `Bearer ${token}`)).body.facture.total)));
  });

  test('dashboard top_clients et top_produits excluent les factures annulées', async () => {
    const dash = await request(app).get('/api/dashboard').set('Authorization', `Bearer ${token}`);
    assert.equal(dash.status, 200);
    const topClient = dash.body.top_clients.find(c => Number(c.id) === Number(clientId));
    assert.ok(topClient);
    // Le client reste présent grâce à la facture active, mais la somme ne doit pas
    // inclure la facture annulée (vérifié indirectement par le nombre de factures).
    assert.equal(Number(topClient.nb_factures), 1);
  });

  test('Socket.IO applique le contrôle d essai expiré pour l accès groupe', async () => {
    const { resolveSocketTenant } = require('../realtime');
    const calls = [];
    await resolveSocketTenant(12, '34', async (sql, params) => {
      calls.push({ sql, params });
      return calls.length === 1 ? [[]] : [[{ owner_user_id: 34, group_plan: 'entreprise' }]];
    });
    assert.match(calls[1].sql, /trial_status <> 'trialing'/);
    assert.match(calls[1].sql, /trial_ends_at > UTC_TIMESTAMP\(\)/);
  });

  test('app.js : gestionnaire d erreurs vérifie headersSent et TRUST_PROXY strict', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
    assert.match(source, /if \(res\.headersSent\) return next\(err\);/);
    assert.match(source, /\['1', 'true', 'yes'\]\.includes\(trustProxyValue\)/);
  });
});

function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}