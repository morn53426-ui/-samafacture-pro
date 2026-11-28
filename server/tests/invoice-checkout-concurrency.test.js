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
const { reserveInvoiceCheckout } = require('../services/invoice-checkout-lifecycle');

let userId;
let token;
let clientId;

async function createInvoice(label) {
  const response = await request(app)
    .post('/api/factures')
    .set('Authorization', 'Bearer ' + token)
    .send({
      client_id: clientId,
      type: 'facture',
      lignes: [{ designation: label, quantite: 1, prix_unitaire: 10000, tva: 0 }]
    });
  assert.equal(response.status, 201, response.text);
  return Number(response.body.facture.id);
}

async function reserve(invoiceId, suffix, provider = 'wave') {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await reserveInvoiceCheckout(connection, {
      userId,
      invoiceId,
      provider,
      reference: (suffix + Date.now().toString(16)).padEnd(64, '0').slice(0, 64)
    });
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally {
    connection.release();
  }
}

before(async () => {
  await setupTestDatabase();
  const registration = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Checkout concurrency test',
      email: emailDeTest('checkout-concurrency'),
      password: 'motdepasse123',
      acceptTerms: true
    });
  assert.equal(registration.status, 201, registration.text);
  userId = Number(registration.body.user.id);
  token = registration.body.token;

  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + token)
    .send({ nom: 'Client checkout concurrency' });
  assert.equal(client.status, 201, client.text);
  clientId = Number(client.body.client.id);
});

after(async () => {
  await nettoyerUtilisateur(userId);
  await teardownTestEnvironment();
});

test('deux réservations concurrentes ne créent qu’un seul checkout actif', async () => {
  const invoiceId = await createInvoice('Checkout concurrent');
  const attempts = await Promise.all([
    reserve(invoiceId, 'a'.repeat(16)),
    reserve(invoiceId, 'b'.repeat(16))
  ].map(promise => promise.then(value => ({ ok: true, value })).catch(error => ({
    ok: false,
    code: error.code,
    status: error.status
  }))));

  assert.deepEqual(attempts.map(result => result.ok).sort(), [false, true]);
  const rejected = attempts.find(result => !result.ok);
  assert.equal(rejected.code, 'CHECKOUT_DEJA_ACTIF');
  assert.equal(rejected.status, 409);

  const [[count]] = await pool.query(
    `SELECT COUNT(*) AS total
       FROM pro_invoice_checkouts
      WHERE user_id = ? AND facture_id = ?
        AND statut IN ('creation', 'en_attente')
        AND (expire_at IS NULL OR expire_at > NOW())`,
    [userId, invoiceId]
  );
  assert.equal(Number(count.total), 1);
});

test('la réservation respecte la durée de vie propre à Wave et PayDunya', async () => {
  const waveInvoiceId = await createInvoice('Durée checkout Wave');
  const paydunyaInvoiceId = await createInvoice('Durée checkout PayDunya');
  const waveCheckout = await reserve(waveInvoiceId, 'wave-duration-', 'wave');
  const paydunyaCheckout = await reserve(paydunyaInvoiceId, 'paydunya-duration-', 'paydunya');

  assert.equal(waveCheckout.expiresInMinutes, 30);
  assert.equal(paydunyaCheckout.expiresInMinutes, 24 * 60);

  const [[waveExpiry]] = await pool.query(
    'SELECT TIMESTAMPDIFF(MINUTE, NOW(), expire_at) AS minutes_left FROM pro_invoice_checkouts WHERE id = ? AND user_id = ?',
    [waveCheckout.checkoutId, userId]
  );
  const [[paydunyaExpiry]] = await pool.query(
    'SELECT TIMESTAMPDIFF(MINUTE, NOW(), expire_at) AS minutes_left FROM pro_invoice_checkouts WHERE id = ? AND user_id = ?',
    [paydunyaCheckout.checkoutId, userId]
  );

  assert.ok(Number(waveExpiry.minutes_left) >= 29 && Number(waveExpiry.minutes_left) <= 30,
    'Wave expire sa session ouverte après 30 minutes');
  assert.ok(Number(paydunyaExpiry.minutes_left) >= 1439 && Number(paydunyaExpiry.minutes_left) <= 1440,
    'PayDunya peut laisser une facture en attente pendant 24 heures');
});


test('checkout et paiement manuel concurrents préservent exactement le solde restant', async () => {
  const invoiceId = await createInvoice('Course checkout paiement manuel');
  const referenceSuffix = 'race-' + Date.now().toString(16);
  const manualIdempotencyKey = 'checkout-payment-race-' + Date.now();

  const checkoutAttempt = reserve(invoiceId, referenceSuffix)
    .then(value => ({ ok: true, value }))
    .catch(error => ({ ok: false, error }));

  const manualAttempt = request(app)
    .post('/api/factures/' + invoiceId + '/paiements')
    .set('Authorization', 'Bearer ' + token)
    .set('Idempotency-Key', manualIdempotencyKey)
    .send({
      montant: 100,
      methode: 'especes',
      reference: 'TEST-CHECKOUT-MANUAL-RACE'
    });

  const [checkoutResult, manualPayment] = await Promise.all([
    checkoutAttempt,
    manualAttempt
  ]);

  assert.equal(checkoutResult.ok, true,
    checkoutResult.error?.message || 'la réservation checkout doit aboutir');

  assert.ok(
    manualPayment.status === 201 ||
    (manualPayment.status === 409 && manualPayment.body.code === 'CHECKOUT_DEJA_ACTIF'),
    'le paiement manuel doit soit être sérialisé avant le checkout, soit être bloqué après sa réservation : ' + manualPayment.status + ' ' + manualPayment.text
  );

  const [[invoice]] = await pool.query(
    'SELECT total, montant_paye, statut FROM factures WHERE id = ? AND user_id = ?',
    [invoiceId, userId]
  );
  const [[checkout]] = await pool.query(
    'SELECT montant, statut, expire_at FROM pro_invoice_checkouts WHERE id = ? AND user_id = ? AND facture_id = ?',
    [checkoutResult.value.checkoutId, userId, invoiceId]
  );
  const [[payments]] = await pool.query(
    'SELECT COUNT(*) AS total, COALESCE(SUM(montant), 0) AS amount FROM paiements WHERE user_id = ? AND facture_id = ?',
    [userId, invoiceId]
  );

  assert.ok(checkout, 'la réservation checkout doit être persistée');
  assert.ok(['creation', 'en_attente'].includes(checkout.statut));
  assert.ok(checkout.expire_at, 'le checkout doit posséder une expiration');
  assert.equal(
    Number(checkout.montant),
    Number(invoice.total) - Number(invoice.montant_paye),
    'le montant réservé doit être exactement égal au solde restant après sérialisation'
  );
  assert.equal(
    Number(checkoutResult.value.remaining),
    Number(invoice.total) - Number(invoice.montant_paye)
  );

  if (manualPayment.status === 201) {
    assert.equal(Number(payments.total), 1,
      'si le paiement manuel gagne la course, un seul règlement doit être enregistré');
    assert.equal(Number(payments.amount), 100);
    assert.equal(Number(invoice.montant_paye), 100);
  } else {
    assert.equal(Number(payments.total), 0,
      'si le checkout gagne la course, le paiement manuel doit rester absent');
    assert.equal(Number(payments.amount), 0);
    assert.equal(Number(invoice.montant_paye), 0);
  }

  assert.equal(
    Number(invoice.montant_paye) + Number(checkout.montant),
    Number(invoice.total),
    'aucun montant ne doit être encaissé deux fois ni oublié dans le solde réservé'
  );
});

test('un checkout actif bloque le paiement manuel et l’annulation de la facture', async () => {
  const invoiceId = await createInvoice('Checkout bloque les opérations concurrentes');
  const checkout = await reserve(invoiceId, 'c'.repeat(16));

  const manualPayment = await request(app)
    .post('/api/factures/' + invoiceId + '/paiements')
    .set('Authorization', 'Bearer ' + token)
    .send({ montant: 100, methode: 'especes', reference: 'TEST-CHECKOUT-ACTIF' });
  assert.equal(manualPayment.status, 409, manualPayment.text);
  assert.equal(manualPayment.body.code, 'CHECKOUT_DEJA_ACTIF');

  const cancelInvoice = await request(app)
    .put('/api/factures/' + invoiceId + '/statut')
    .set('Authorization', 'Bearer ' + token)
    .send({ statut: 'annulee' });
  assert.equal(cancelInvoice.status, 409, cancelInvoice.text);
  assert.equal(cancelInvoice.body.code, 'CHECKOUT_DEJA_ACTIF');

  const [[invoice]] = await pool.query(
    'SELECT statut, montant_paye FROM factures WHERE id = ? AND user_id = ?',
    [invoiceId, userId]
  );
  assert.equal(invoice.statut, 'en_attente');
  assert.equal(Number(invoice.montant_paye), 0);

  const [[paymentCount]] = await pool.query(
    'SELECT COUNT(*) AS total FROM paiements WHERE user_id = ? AND facture_id = ?',
    [userId, invoiceId]
  );
  assert.equal(Number(paymentCount.total), 0);

  await pool.query(
    "UPDATE pro_invoice_checkouts SET expire_at = DATE_SUB(NOW(), INTERVAL 1 MINUTE) WHERE id = ? AND user_id = ?",
    [checkout.checkoutId, userId]
  );

  const nowAllowed = await request(app)
    .post('/api/factures/' + invoiceId + '/paiements')
    .set('Authorization', 'Bearer ' + token)
    .send({ montant: 100, methode: 'especes', reference: 'TEST-CHECKOUT-EXPIRE' });
  assert.equal(nowAllowed.status, 201, nowAllowed.text);
});
