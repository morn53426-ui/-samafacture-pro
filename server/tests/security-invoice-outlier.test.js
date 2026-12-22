'use strict';

process.env.AUDIT_LOG_HMAC_KEY = process.env.AUDIT_LOG_HMAC_KEY || 'test-only-invoice-outlier-key-at-least-32-bytes';
process.env.AUDIT_LOG_HMAC_KEY_VERSION = process.env.AUDIT_LOG_HMAC_KEY_VERSION || '1';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment } = require('./setup');
const { evaluateInvoiceAmountOutlier } = require('../utils/security-alerts');

const users = [];
let owner;
let clientId;
let seq = 0;

async function account(prefix) {
  const email = emailDeTest(prefix);
  const hash = await bcrypt.hash('motdepasse123', 10);
  const [r] = await pool.query(
    "INSERT INTO users (nom, email, password_hash, entreprise_nom, plan, trial_status) VALUES (?, ?, ?, ?, 'gratuit', 'not_started')",
    ['Outlier test', email, hash, 'Entreprise ' + prefix]
  );
  users.push(Number(r.insertId));
  return { id: Number(r.insertId), email };
}

async function insertInvoice(userId, total, { currency = 'FCFA', type = 'facture', status = 'en_attente' } = {}) {
  seq += 1;
  const [r] = await pool.query(
    "INSERT INTO factures (user_id, client_id, numero, type, date_emission, statut, total, devise) VALUES (?, ?, ?, ?, CURDATE(), ?, ?, ?)",
    [userId, clientId, 'OUT-' + userId + '-' + seq, type, status, total, currency]
  );
  return Number(r.insertId);
}

async function alertsFor(userId) {
  const [rows] = await pool.query(
    "SELECT * FROM pro_security_alerts WHERE tenant_scope_id = ? AND alert_type = 'billing.invoice.amount_outlier'",
    [userId]
  );
  return rows;
}

before(async () => {
  await setupTestDatabase();
  owner = await account('outlier-owner');
  const [c] = await pool.query('INSERT INTO clients (user_id, nom) VALUES (?, ?)', [owner.id, 'Client outlier']);
  clientId = Number(c.insertId);
  for (let i = 0; i < 20; i += 1) await insertInvoice(owner.id, 10000 + i * 10);
});

after(async () => {
  for (const id of users) await nettoyerUtilisateur(id);
  await teardownTestEnvironment();
});

test('une facture au moins 5 fois supérieure à la médiane crée une alerte dédupliquée à vérifier', async () => {
  const id = await insertInvoice(owner.id, 80000);
  const alert = await evaluateInvoiceAmountOutlier({ tenantId: owner.id, invoiceId: id, total: 80000, currency: 'fcfa' });
  assert.ok(alert, 'une alerte était attendue');
  const first = await alertsFor(owner.id);
  assert.equal(first.length, 1);
  assert.equal(first[0].severity, 'medium');
  assert.equal(first[0].status, 'open');
  assert.equal(first[0].entity_id, String(id));
  const details = typeof first[0].details_json === 'string' ? JSON.parse(first[0].details_json) : first[0].details_json;
  assert.equal(details.sample_size, 20);
  assert.equal(details.currency, 'FCFA');
  assert.ok(details.median_amount > 10000 && details.median_amount < 10200);

  await evaluateInvoiceAmountOutlier({ tenantId: owner.id, invoiceId: id, total: 80000, currency: 'FCFA' });
  const second = await alertsFor(owner.id);
  assert.equal(second.length, 1, 'même facture : une seule alerte (déduplication)');
  assert.equal(Number(second[0].occurrences), 2);
});

test('un montant ordinaire, un autre devise ou un historique insuffisant ne créent aucune alerte', async () => {
  const before = (await alertsFor(owner.id)).length;
  const normal = await insertInvoice(owner.id, 40000);
  assert.equal(await evaluateInvoiceAmountOutlier({ tenantId: owner.id, invoiceId: normal, total: 40000, currency: 'FCFA' }), null, 'moins de 5 fois la médiane');
  const eur = await insertInvoice(owner.id, 900000, { currency: 'EUR' });
  assert.equal(await evaluateInvoiceAmountOutlier({ tenantId: owner.id, invoiceId: eur, total: 900000, currency: 'EUR' }), null, 'aucun historique dans cette devise');
  const newcomer = await account('outlier-newcomer');
  const [c] = await pool.query('INSERT INTO clients (user_id, nom) VALUES (?, ?)', [newcomer.id, 'Client']);
  const prev = clientId; clientId = Number(c.insertId);
  for (let i = 0; i < 19; i += 1) await insertInvoice(newcomer.id, 1000);
  const big = await insertInvoice(newcomer.id, 999999);
  clientId = prev;
  assert.equal(await evaluateInvoiceAmountOutlier({ tenantId: newcomer.id, invoiceId: big, total: 999999, currency: 'FCFA' }), null, '19 échantillons : seuil de 20 non atteint');
  assert.equal((await alertsFor(owner.id)).length, before);
  assert.equal((await alertsFor(newcomer.id)).length, 0);
});

test('les devis, factures annulées et entrées invalides sont ignorés, l’isolation tenant est stricte', async () => {
  assert.equal(await evaluateInvoiceAmountOutlier({ tenantId: owner.id, invoiceId: 0, total: 80000, currency: 'FCFA' }), null);
  assert.equal(await evaluateInvoiceAmountOutlier({ tenantId: owner.id, invoiceId: 5, total: -1, currency: 'FCFA' }), null);
  assert.equal(await evaluateInvoiceAmountOutlier({ tenantId: owner.id, invoiceId: 5, total: 80000, currency: '€' }), null);
  const other = await account('outlier-other');
  const [c] = await pool.query('INSERT INTO clients (user_id, nom) VALUES (?, ?)', [other.id, 'Client']);
  const prev = clientId; clientId = Number(c.insertId);
  for (let i = 0; i < 25; i += 1) await insertInvoice(other.id, 500000, { type: 'devis' });
  for (let i = 0; i < 25; i += 1) await insertInvoice(other.id, 500000, { status: 'annulee' });
  const id = await insertInvoice(other.id, 5000000);
  clientId = prev;
  assert.equal(await evaluateInvoiceAmountOutlier({ tenantId: other.id, invoiceId: id, total: 5000000, currency: 'FCFA' }), null, 'devis et factures annulées exclus de la référence');
  assert.equal((await alertsFor(other.id)).length, 0);
});

test('la création d’une facture via l’API déclenche la règle sans jamais la bloquer', async () => {
  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [owner.id]);
  const login = await request(app).post('/api/auth/login').send({ email: owner.email, password: 'motdepasse123' });
  assert.equal(login.status, 200, login.text);
  const res = await request(app)
    .post('/api/factures')
    .set('Authorization', 'Bearer ' + login.body.token)
    .send({
      client_id: clientId,
      type: 'facture',
      date_emission: new Date().toISOString().slice(0, 10),
      lignes: [{ designation: 'Prestation exceptionnelle', quantite: 1, prix_unitaire: 900000, tva_taux: 0 }]
    });
  assert.ok([200, 201].includes(res.status), 'la facture doit être créée : ' + res.status + ' ' + res.text);
  const id = Number(res.body.id || res.body.facture?.id);
  assert.ok(id > 0);
  // L'évaluation est asynchrone (après la réponse) : on attend l'alerte quelques secondes.
  let alerts = [];
  for (let attempt = 0; attempt < 40 && !alerts.some(a => a.entity_id === String(id)); attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 100));
    alerts = await alertsFor(owner.id);
  }
  assert.ok(alerts.some(a => a.entity_id === String(id)), 'alerte attendue pour la facture créée via l’API');
});

test('la conversion, la duplication, l’API publique et la génération récurrente déclenchent aussi la règle', async () => {
  const login = await request(app).post('/api/auth/login').send({ email: owner.email, password: 'motdepasse123' });
  const auth = { Authorization: 'Bearer ' + login.body.token };
  const lignes = [{ designation: 'Montant exceptionnel', quantite: 1, prix_unitaire: 900000, tva: 0 }];
  const attendreAlerte = async (invoiceId, origine) => {
    let trouve = false;
    for (let essai = 0; essai < 40 && !trouve; essai += 1) {
      await new Promise(resolve => setTimeout(resolve, 100));
      trouve = (await alertsFor(owner.id)).some(a => a.entity_id === String(invoiceId));
    }
    assert.ok(trouve, 'alerte attendue : ' + origine);
  };

  // Le devis précède des factures plus récentes : son identifiant reste ancien après conversion.
  const devis = await request(app).post('/api/factures').set(auth).send({ client_id: clientId, type: 'devis', lignes });
  assert.equal(devis.status, 201, devis.text);
  const devisId = Number(devis.body.facture.id);
  assert.ok(!(await alertsFor(owner.id)).some(a => a.entity_id === String(devisId)), 'un devis ne déclenche rien');
  const conversion = await request(app).post(`/api/factures/${devisId}/transformer-en-facture`).set(auth).send({});
  assert.equal(conversion.status, 200, conversion.text);
  await attendreAlerte(devisId, 'conversion');

  const copie = await request(app).post(`/api/factures/${devisId}/dupliquer`).set(auth).send({});
  assert.equal(copie.status, 201, copie.text);
  await attendreAlerte(copie.body.facture.id, 'duplication');

  const cle = 'sf_live_' + crypto.randomBytes(32).toString('hex');
  await pool.query(
    'INSERT INTO pro_api_keys (user_id, nom, token_hash, scopes_json) VALUES (?, ?, ?, ?)',
    [owner.id, 'Test', crypto.createHash('sha256').update(cle).digest('hex'), JSON.stringify(['invoices:write'])]
  );
  const api = await request(app).post('/api/v1/invoices').set('X-SamaFacture-Key', cle).send({ client_id: clientId, lignes });
  assert.equal(api.status, 201, api.text);
  await attendreAlerte(api.body.facture.id, 'API publique');

  const modele = await request(app).post('/api/factures-recurrentes').set(auth)
    .send({ client_id: clientId, libelle: 'Abonnement', frequence: 'mensuelle', prochaine_date: '2099-01-01', lignes });
  assert.equal(modele.status, 201, modele.text);
  const modeleId = Number((modele.body.modele || modele.body.facture_recurrente || modele.body.recurrente || modele.body).id);
  const generee = await request(app).post(`/api/factures-recurrentes/${modeleId}/generer`).set(auth).send({});
  assert.ok([200, 201].includes(generee.status), generee.text);
  await attendreAlerte(generee.body.facture.id, 'récurrente');
});
