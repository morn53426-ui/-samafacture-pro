'use strict';

// Non-régression : acomptes, liens de paiement, dépenses, total hors ligne, devise, libellé devis.
process.env.AUDIT_LOG_HMAC_KEY = 'test-only-audit-ledger-key-at-least-32-bytes';
process.env.AUDIT_LOG_HMAC_KEY_VERSION = '1';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment } = require('./setup');

const lire = (fichier) => fs.readFileSync(path.resolve(__dirname, '../../public', fichier), 'utf8');
let email;
let userId;
let auth;
let clientId;

const post = (url, body) => request(app).post('/api' + url).set(auth || {}).send(body);
const put = (url, body) => request(app).put('/api' + url).set(auth).send(body);

async function creerDocument(type) {
  const res = await post('/factures', {
    client_id: clientId, type, lignes: [{ designation: 'Prestation', quantite: 1, prix_unitaire: 1000, tva: 0 }]
  });
  assert.equal(res.status, 201, res.text);
  return res.body.facture.id;
}

before(async () => {
  await setupTestDatabase();
  email = emailDeTest('six-bugs');
  await pool.query(
    "INSERT INTO users (nom, email, password_hash, entreprise_nom, plan, trial_status) VALUES ('Six bugs', ?, ?, 'Six bugs', 'pro', 'not_started')",
    [email, await bcrypt.hash('motdepasse123', 10)]
  );
  const [[user]] = await pool.query('SELECT id FROM users WHERE email = ?', [email]);
  userId = user.id;
  const login = await post('/auth/login', { email, password: 'motdepasse123' });
  auth = { Authorization: 'Bearer ' + login.body.token };
  const client = await post('/clients', { nom: 'Client' });
  clientId = client.body.client.id;
});

after(async () => {
  // Les acomptes protègent leur facture (ON DELETE RESTRICT).
  await pool.query('DELETE FROM pro_acomptes WHERE user_id = ?', [userId]);
  await nettoyerUtilisateur(userId);
  await teardownTestEnvironment();
});

test('un acompte encaissé n’est pas déduit deux fois du solde', async () => {
  const id = await creerDocument('facture');
  const premier = await post('/pro/deposits', { facture_id: id, montant: 400 });
  assert.equal(premier.status, 201, premier.text);
  const encaisse = await post(`/pro/deposits/${premier.body.id}/receive`, { methode: 'especes' });
  assert.equal(encaisse.status, 200, encaisse.text);
  assert.equal((await post('/pro/deposits', { facture_id: id, montant: 601 })).status, 400);
  const solde = await post('/pro/deposits', { facture_id: id, montant: 600 });
  assert.equal(solde.status, 201, solde.text);
});

test('aucun lien de paiement sur un devis ou une facture annulée', async () => {
  const devis = await creerDocument('devis');
  assert.equal((await post('/pro/payment-links', { facture_id: devis, montant: 100 })).status, 404);

  const facture = await creerDocument('facture');
  const lien = await post('/pro/payment-links', { facture_id: facture, montant: 100 });
  assert.equal(lien.status, 201, lien.text);
  const annulation = await put(`/factures/${facture}/statut`, { statut: 'annulee' });
  assert.equal(annulation.status, 200, annulation.text);
  assert.equal((await post('/pro/payment-links', { facture_id: facture, montant: 100 })).status, 404);

  // Un lien créé avant l'annulation ne doit plus être consultable.
  const jeton = JSON.stringify(lien.body).match(/[a-f0-9]{64}/i);
  assert.ok(jeton, lien.text);
  assert.equal((await request(app).get('/api/public/paiement/' + jeton[0])).status, 404);
});

test('une dépense négative, nulle ou non numérique est refusée', async () => {
  for (const montant of [-500, 0, '0', 'abc']) {
    const res = await post('/depenses', { libelle: 'Invalide', montant });
    assert.equal(res.status, 400, `montant ${montant} : ${res.text}`);
  }
  const ok = await post('/depenses', { libelle: 'Valide', montant: 500 });
  assert.equal(ok.status, 201, ok.text);
  assert.equal((await put(`/depenses/${ok.body.depense.id}`, { montant: -1 })).status, 400);
});

test('le total hors ligne applique la remise avant la TVA, comme le serveur', () => {
  const source = lire('js/api.js').match(/function documentTotal\(body\) \{[\s\S]*?\n  \}/)[0];
  const documentTotal = new Function('return ' + source)();
  assert.equal(documentTotal({ remise: 100, lignes: [{ quantite: 1, prix_unitaire: 1000, tva: 18 }] }), 1062);
  assert.equal(documentTotal({ remise: 5000, frais_livraison: 50, lignes: [{ quantite: 1, prix_unitaire: 1000, tva: 18 }] }), 50);
  assert.equal(documentTotal({ lignes: [] }), 0);
});

test('les listes affichent la devise de chaque document', () => {
  assert.match(lire('js/billing-ui.js'), /formatMontant\(f\.total, f\.devise\)/);
  assert.doesNotMatch(lire('js/billing-ui.js'), /formatMontant\((f\.total|restant)\)/);
  assert.match(lire('js/pages/devis.js'), /formatMontant\(f\.total, f\.devise\)/);
  assert.match(lire('js/pages/dashboard.js'), /formatMontant\(invoice\.total, invoice\.devise\)/);
  assert.match(lire('js/pages/facture-detail.js'), /facture\.devise \|\| user\.devise/);
});

test('le champ de validité du devis est relié à son libellé', () => {
  assert.match(lire('nouvelle-facture.html'), /<label for="date_validite">/);
});
