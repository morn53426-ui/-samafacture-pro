'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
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

async function reserve(invoiceId, provider = 'wave') {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await reserveInvoiceCheckout(connection, {
      userId,
      invoiceId,
      provider,
      reference: crypto.randomBytes(32).toString('hex')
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
      nom: 'Checkout atomic reservation test',
      email: emailDeTest('checkout-atomic-reservation'),
      password: 'motdepasse123',
      acceptTerms: true
    });
  assert.equal(registration.status, 201, registration.text);
  userId = Number(registration.body.user.id);
  token = registration.body.token;

  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + token)
    .send({ nom: 'Client checkout atomic reservation' });
  assert.equal(client.status, 201, client.text);
  clientId = Number(client.body.client.id);
});

after(async () => {
  try {
    await nettoyerUtilisateur(userId);
  } finally {
    await teardownTestEnvironment();
  }
});

test('deux réservations concurrentes ne créent qu’un checkout actif', async () => {
  const invoiceId = await createInvoice('Checkout concurrent');
  const attempts = await Promise.all([
    reserve(invoiceId),
    reserve(invoiceId)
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

test('la réservation respecte les durées d’expiration Wave et PayDunya', async () => {
  const waveInvoiceId = await createInvoice('Expiration checkout Wave');
  const paydunyaInvoiceId = await createInvoice('Expiration checkout PayDunya');
  const waveCheckout = await reserve(waveInvoiceId, 'wave');
  const paydunyaCheckout = await reserve(paydunyaInvoiceId, 'paydunya');

  assert.equal(waveCheckout.expiresInMinutes, 30);
  assert.equal(paydunyaCheckout.expiresInMinutes, 1440);

  const [[waveExpiry]] = await pool.query(
    'SELECT TIMESTAMPDIFF(MINUTE, NOW(), expire_at) AS minutes_left FROM pro_invoice_checkouts WHERE id = ? AND user_id = ?',
    [waveCheckout.checkoutId, userId]
  );
  const [[paydunyaExpiry]] = await pool.query(
    'SELECT TIMESTAMPDIFF(MINUTE, NOW(), expire_at) AS minutes_left FROM pro_invoice_checkouts WHERE id = ? AND user_id = ?',
    [paydunyaCheckout.checkoutId, userId]
  );

  assert.ok(Number(waveExpiry.minutes_left) >= 34 && Number(waveExpiry.minutes_left) <= 35);
  assert.ok(Number(paydunyaExpiry.minutes_left) >= 1444 && Number(paydunyaExpiry.minutes_left) <= 1445);
});

test('un ancien checkout PayDunya reste protégé après son ancienne échéance locale de 30 minutes', async () => {
  const invoiceId = await createInvoice('Checkout PayDunya historique');
  const reference = crypto.randomBytes(32).toString('hex');
  await pool.query(
    `INSERT INTO pro_invoice_checkouts
      (user_id, facture_id, fournisseur, reference_interne, montant, devise, statut, expire_at, created_at)
     VALUES (?, ?, 'paydunya', ?, 10000, 'XOF', 'en_attente',
       DATE_SUB(NOW(), INTERVAL 1 MINUTE), DATE_SUB(NOW(), INTERVAL 30 MINUTE))`,
    [userId, invoiceId, reference]
  );

  await assert.rejects(
    reserve(invoiceId, 'wave'),
    error => error.code === 'CHECKOUT_DEJA_ACTIF' && error.status === 409
  );
});

test('un checkout actif bloque le paiement manuel et l’annulation de la facture', async () => {
  const invoiceId = await createInvoice('Checkout bloque les opérations');
  const checkout = await reserve(invoiceId, 'wave');

  const manualPayment = await request(app)
    .post('/api/factures/' + invoiceId + '/paiements')
    .set('Authorization', 'Bearer ' + token)
    .send({ montant: 100, methode: 'Espèces', reference: 'TEST-CHECKOUT-ACTIF' });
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

  // Simuler une session Wave au-delà de sa durée maximale, pas seulement
  // une échéance locale raccourcie alors que le lien distant pourrait encore vivre.
  await pool.query(
    `UPDATE pro_invoice_checkouts
        SET expire_at = DATE_SUB(NOW(), INTERVAL 1 MINUTE),
            created_at = DATE_SUB(NOW(), INTERVAL 36 MINUTE)
      WHERE id = ? AND user_id = ?`,
    [checkout.checkoutId, userId]
  );

  const nowAllowed = await request(app)
    .post('/api/factures/' + invoiceId + '/paiements')
    .set('Authorization', 'Bearer ' + token)
    .send({ montant: 100, methode: 'Espèces', reference: 'TEST-CHECKOUT-EXPIRE' });
  assert.equal(nowAllowed.status, 201, nowAllowed.text);
});
