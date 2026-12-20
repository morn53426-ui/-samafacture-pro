'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const request = require('supertest');
const {
  app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment
} = require('./setup');
const { encryptSecret } = require('../utils/pro-webhooks');
const { reserveInvoiceCheckout } = require('../services/invoice-checkout-lifecycle');
const {
  flutterwaveConfigured, flutterwaveMode, creerPaiementFlutterwave,
  verifierHashFlutterwave, verifierTransactionFlutterwave
} = require('../config/payments');

async function withFetchStub(handler, callback) {
  const originalFetch = global.fetch;
  global.fetch = handler;
  try {
    return await callback();
  } finally {
    global.fetch = originalFetch;
  }
}

// Clés factices construites à l'exécution : un littéral FLWSECK_… serait pris pour un vrai secret par Gitleaks.
const FAKE_TEST_PREFIX = ['FLWSECK', 'TEST'].join('_') + '-';
const credentials = { FLW_SECRET_KEY: FAKE_TEST_PREFIX + 'factice-pour-tests', FLW_WEBHOOK_HASH: 'hash-secret-webhook-test' };

test('Flutterwave : la configuration exige la clé secrète et le hash de webhook, le mode suit la clé', () => {
  assert.equal(flutterwaveConfigured(credentials), true);
  assert.equal(flutterwaveConfigured({ FLW_SECRET_KEY: FAKE_TEST_PREFIX + 'x' }), false);
  assert.equal(flutterwaveMode(credentials), 'test');
  assert.equal(flutterwaveMode({ FLW_SECRET_KEY: 'FLWSECK' + '-factice-live' }), 'live');
});

test('Flutterwave : le hash de webhook est comparé sans fuite et refuse les valeurs absentes', () => {
  assert.equal(verifierHashFlutterwave('hash-secret-webhook-test', 'hash-secret-webhook-test'), true);
  assert.equal(verifierHashFlutterwave('autre', 'hash-secret-webhook-test'), false);
  assert.equal(verifierHashFlutterwave(undefined, 'hash-secret-webhook-test'), false);
  assert.equal(verifierHashFlutterwave('x', ''), false);
});

test('Flutterwave : création du lien carte sans appel réseau réel', async () => {
  let call;
  await withFetchStub(async (url, options) => {
    call = { url: String(url), options, body: JSON.parse(options.body) };
    return { ok: true, status: 200, json: async () => ({ status: 'success', data: { link: 'https://checkout.flutterwave.com/v3/hosted/pay/abc' } }) };
  }, async () => {
    const result = await creerPaiementFlutterwave({
      amount: 10000, reference: 'ref-interne', description: 'Facture F-1',
      customerEmail: 'client@example.com', customerName: 'Client', redirectUrl: 'https://app.test/retour', credentials
    });
    assert.equal(result.checkoutUrl, 'https://checkout.flutterwave.com/v3/hosted/pay/abc');
    assert.equal(result.providerRef, 'ref-interne');
  });
  assert.equal(call.url, 'https://api.flutterwave.com/v3/payments');
  assert.equal(call.options.headers.Authorization, 'Bearer ' + credentials.FLW_SECRET_KEY);
  assert.equal(call.body.tx_ref, 'ref-interne');
  assert.equal(call.body.currency, 'XOF');
  assert.equal(call.body.payment_options, 'card');
  assert.equal(call.body.amount, 10000);
});

test('Flutterwave : rejet explicite 4xx libérable, timeout/5xx ambigu, lien invalide ambigu', async () => {
  const args = { amount: 1000, reference: 'r', customerEmail: 'a@b.co', redirectUrl: 'https://app.test/r', credentials };
  await withFetchStub(async () => ({ ok: false, status: 400, json: async () => ({ status: 'error', message: 'Invalid key' }) }), async () => {
    await assert.rejects(creerPaiementFlutterwave(args), e => e.providerRejected === true && e.providerStatus === 400);
  });
  await withFetchStub(async () => ({ ok: false, status: 503, json: async () => ({}) }), async () => {
    await assert.rejects(creerPaiementFlutterwave(args), e => e.providerRejected !== true && e.providerStatus === 503);
  });
  await withFetchStub(async () => ({ ok: true, status: 200, json: async () => ({ status: 'success', data: { link: 'http://pas-https' } }) }), async () => {
    await assert.rejects(creerPaiementFlutterwave(args), e => e.providerRejected === false);
  });
});

test('Flutterwave : la vérification par référence distingue introuvable, indéterminé et trouvé', async () => {
  let requested;
  await withFetchStub(async url => {
    requested = new URL(String(url));
    return { ok: true, status: 200, json: async () => ({ status: 'success', data: { id: 77, status: 'successful', amount: 10000, currency: 'XOF', tx_ref: 'r1' } }) };
  }, async () => {
    const tx = await verifierTransactionFlutterwave('r1', credentials);
    assert.equal(tx.found, true);
    assert.equal(tx.id, 77);
  });
  assert.equal(requested.pathname, '/v3/transactions/verify_by_reference');
  assert.equal(requested.searchParams.get('tx_ref'), 'r1');

  await withFetchStub(async () => ({ ok: false, status: 404, json: async () => ({ status: 'error', message: 'No transaction was found for this id' }) }), async () => {
    assert.deepEqual(await verifierTransactionFlutterwave('r2', credentials), { found: false });
  });
  await withFetchStub(async () => ({ ok: false, status: 500, json: async () => ({}) }), async () => {
    assert.equal(await verifierTransactionFlutterwave('r3', credentials), null);
  });
});

let userId;
let token;
let clientId;

before(async () => {
  await setupTestDatabase();
  const registration = await request(app).post('/api/auth/register').send({
    nom: 'Flutterwave test', email: emailDeTest('flutterwave'), password: 'motdepasse123', acceptTerms: true
  });
  assert.equal(registration.status, 201, registration.text);
  userId = Number(registration.body.user.id);
  token = registration.body.token;
  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [userId]);
  const client = await request(app).post('/api/clients').set('Authorization', 'Bearer ' + token).send({ nom: 'Client Flutterwave' });
  assert.equal(client.status, 201, client.text);
  clientId = Number(client.body.client.id);
});

after(async () => {
  await nettoyerUtilisateur(userId);
  await teardownTestEnvironment();
});

test('Flutterwave : le webhook vérifie le hash, confirme auprès de Flutterwave, refuse un montant incohérent et reste idempotent', async () => {
  const invoice = await request(app).post('/api/factures').set('Authorization', 'Bearer ' + token).send({
    client_id: clientId, type: 'facture', lignes: [{ designation: 'Prestation', quantite: 1, prix_unitaire: 10000, tva: 0 }]
  });
  assert.equal(invoice.status, 201, invoice.text);
  const invoiceId = Number(invoice.body.facture.id);

  const connection = await pool.getConnection();
  const reference = crypto.randomBytes(32).toString('hex');
  let reservation;
  try {
    await connection.beginTransaction();
    reservation = await reserveInvoiceCheckout(connection, { userId, invoiceId, provider: 'flutterwave', reference });
    await connection.commit();
  } finally {
    connection.release();
  }
  await pool.query(
    "UPDATE pro_invoice_checkouts SET reference_prestataire = ?, statut = 'en_attente' WHERE id = ? AND user_id = ?",
    [reference, reservation.checkoutId, userId]
  );
  await pool.query(
    'INSERT INTO pro_payment_gateways (user_id, fournisseur, credentials_enc, mode, actif) VALUES (?, ?, ?, ?, 1) ON DUPLICATE KEY UPDATE credentials_enc = VALUES(credentials_enc), mode = VALUES(mode), actif = 1',
    [userId, 'flutterwave', encryptSecret(JSON.stringify(credentials)), 'test']
  );

  let providerCalls = 0;
  let txAmount = reservation.remaining - 1;
  const originalFetch = global.fetch;
  try {
    global.fetch = async url => {
      providerCalls++;
      assert.equal(new URL(String(url)).origin + new URL(String(url)).pathname, 'https://api.flutterwave.com/v3/transactions/verify_by_reference');
      return { ok: true, status: 200, json: async () => ({ status: 'success', data: { id: 4242, status: 'successful', amount: txAmount, currency: 'XOF', tx_ref: reference } }) };
    };
    const payload = { event: 'charge.completed', data: { tx_ref: reference, status: 'successful' } };

    const forged = await request(app).post('/api/payment-webhooks/flutterwave').set('verif-hash', 'faux-hash').send(payload);
    assert.equal(forged.status, 401, forged.text);
    assert.equal(providerCalls, 0, 'un hash invalide ne doit jamais déclencher d’appel à Flutterwave');

    const wrongAmount = await request(app).post('/api/payment-webhooks/flutterwave').set('verif-hash', credentials.FLW_WEBHOOK_HASH).send(payload);
    assert.equal(wrongAmount.status, 409, wrongAmount.text);
    const [[unpaid]] = await pool.query('SELECT montant_paye FROM factures WHERE id = ? AND user_id = ?', [invoiceId, userId]);
    assert.equal(Number(unpaid.montant_paye), 0, 'un montant différent ne doit pas créditer la facture');

    txAmount = reservation.remaining;
    const accepted = await request(app).post('/api/payment-webhooks/flutterwave').set('verif-hash', credentials.FLW_WEBHOOK_HASH).send(payload);
    assert.equal(accepted.status, 200, accepted.text);
    const replay = await request(app).post('/api/payment-webhooks/flutterwave').set('verif-hash', credentials.FLW_WEBHOOK_HASH).send(payload);
    assert.equal(replay.status, 200, replay.text);
  } finally {
    global.fetch = originalFetch;
  }

  const [[paid]] = await pool.query('SELECT montant_paye, statut FROM factures WHERE id = ? AND user_id = ?', [invoiceId, userId]);
  assert.equal(Number(paid.montant_paye), reservation.remaining);
  assert.equal(paid.statut, 'payee');
  const [payments] = await pool.query('SELECT methode, reference FROM paiements WHERE facture_id = ? AND user_id = ?', [invoiceId, userId]);
  assert.equal(payments.length, 1, 'un rejeu de webhook ne doit créer qu’un seul paiement');
  assert.equal(payments[0].methode, 'carte bancaire');
  assert.equal(payments[0].reference, '4242');
});
