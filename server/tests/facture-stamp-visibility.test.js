'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const {
  app,
  pool,
  setupTestDatabase,
  emailDeTest,
  nettoyerUtilisateur,
  teardownTestEnvironment
} = require('./setup');

let userIdA;
let tokenA;
let clientIdA;
let userIdB;
let tokenB;

async function creerUtilisateur(prefix) {
  const response = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Test tampon ' + prefix,
      email: emailDeTest('stamp-' + prefix),
      password: 'motdepasse123',
      acceptTerms: true
    });
  assert.equal(response.status, 201, response.text);
  return { userId: Number(response.body.user.id), token: response.body.token };
}

async function creerClient(token, nom) {
  const response = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + token)
    .send({ nom });
  assert.equal(response.status, 201, response.text);
  return Number(response.body.client.id);
}

async function creerFacture(token, clientId, afficherTampon) {
  const body = {
    client_id: clientId,
    type: 'facture',
    lignes: [{ designation: 'Prestation de test', quantite: 1, prix_unitaire: 10000, tva: 0 }]
  };
  if (afficherTampon !== undefined) body.afficher_tampon_statut = afficherTampon;
  const response = await request(app)
    .post('/api/factures')
    .set('Authorization', 'Bearer ' + token)
    .send(body);
  assert.equal(response.status, 201, response.text);
  return Number(response.body.facture.id);
}

before(async () => {
  await setupTestDatabase();
  const first = await creerUtilisateur('a');
  userIdA = first.userId;
  tokenA = first.token;
  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [userIdA]);
  clientIdA = await creerClient(tokenA, 'Client tampon A');

  const second = await creerUtilisateur('b');
  userIdB = second.userId;
  tokenB = second.token;
  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [userIdB]);
});

after(async () => {
  try {
    await nettoyerUtilisateur(userIdA);
    await nettoyerUtilisateur(userIdB);
  } finally {
    await teardownTestEnvironment();
  }
});

test('la préférence est conservée séparément pour chaque facture et reste visible par défaut', async () => {
  const invoiceHidden = await creerFacture(tokenA, clientIdA, false);
  const invoiceDefault = await creerFacture(tokenA, clientIdA);

  const hidden = await request(app)
    .get('/api/factures/' + invoiceHidden)
    .set('Authorization', 'Bearer ' + tokenA);
  const visible = await request(app)
    .get('/api/factures/' + invoiceDefault)
    .set('Authorization', 'Bearer ' + tokenA);

  assert.equal(hidden.status, 200, hidden.text);
  assert.equal(Number(hidden.body.facture.afficher_tampon_statut), 0);
  assert.equal(visible.status, 200, visible.text);
  assert.equal(Number(visible.body.facture.afficher_tampon_statut), 1);
});

test('la route dédiée change uniquement le rendu, sans modifier les données financières', async () => {
  const invoiceId = await creerFacture(tokenA, clientIdA, true);
  const [beforeRows] = await pool.query(
    'SELECT statut, total, montant_paye FROM factures WHERE id = ? AND user_id = ?',
    [invoiceId, userIdA]
  );

  const hidden = await request(app)
    .put('/api/factures/' + invoiceId + '/options-affichage')
    .set('Authorization', 'Bearer ' + tokenA)
    .send({ afficher_tampon_statut: false });

  assert.equal(hidden.status, 200, hidden.text);
  assert.equal(Number(hidden.body.facture.afficher_tampon_statut), 0);

  const [afterRows] = await pool.query(
    'SELECT statut, total, montant_paye FROM factures WHERE id = ? AND user_id = ?',
    [invoiceId, userIdA]
  );
  assert.deepEqual(afterRows[0], beforeRows[0],
    'le statut, le total et le montant encaissé doivent rester strictement identiques');

  const visible = await request(app)
    .put('/api/factures/' + invoiceId + '/options-affichage')
    .set('Authorization', 'Bearer ' + tokenA)
    .send({ afficher_tampon_statut: true });
  assert.equal(visible.status, 200, visible.text);
  assert.equal(Number(visible.body.facture.afficher_tampon_statut), 1);
});

test('la duplication conserve le choix de visibilité du tampon', async () => {
  const sourceId = await creerFacture(tokenA, clientIdA, false);
  const duplicate = await request(app)
    .post('/api/factures/' + sourceId + '/dupliquer')
    .set('Authorization', 'Bearer ' + tokenA);

  assert.equal(duplicate.status, 201, duplicate.text);
  assert.equal(Number(duplicate.body.facture.afficher_tampon_statut), 0);
  assert.equal(duplicate.body.facture.statut, 'en_attente',
    'la copie reçoit son propre statut initial, indépendant du statut de la facture source');
});

test('une autre entreprise ne peut pas modifier le tampon de cette facture', async () => {
  const invoiceId = await creerFacture(tokenA, clientIdA, true);
  const denied = await request(app)
    .put('/api/factures/' + invoiceId + '/options-affichage')
    .set('Authorization', 'Bearer ' + tokenB)
    .send({ afficher_tampon_statut: false });

  assert.equal(denied.status, 404);
  const invoice = await request(app)
    .get('/api/factures/' + invoiceId)
    .set('Authorization', 'Bearer ' + tokenA);
  assert.equal(Number(invoice.body.facture.afficher_tampon_statut), 1);
});

test('la route refuse les valeurs qui ne sont pas des booléens', async () => {
  const invoiceId = await creerFacture(tokenA, clientIdA, true);
  const invalid = await request(app)
    .put('/api/factures/' + invoiceId + '/options-affichage')
    .set('Authorization', 'Bearer ' + tokenA)
    .send({ afficher_tampon_statut: 0 });

  assert.equal(invalid.status, 400);
});

