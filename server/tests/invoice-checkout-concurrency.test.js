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
const {
  reserveInvoiceCheckout,
  findActiveInvoiceCheckout
} = require('../services/invoice-checkout-lifecycle');

let userId;
let token;
let clientId;

async function createInvoice(label, amount = 10000) {
  const response = await request(app)
    .post('/api/factures')
    .set('Authorization', 'Bearer ' + token)
    .send({
      client_id: clientId,
      type: 'facture',
      lignes: [{ designation: label, quantite: 1, prix_unitaire: amount, tva: 0 }]
    });
  assert.equal(response.status, 201, response.text);
  return Number(response.body.facture.id);
}

async function reserve(invoiceId, reference, provider = 'wave') {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await reserveInvoiceCheckout(connection, {
      userId,
      invoiceId,
      provider,
      reference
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

async function captureReservation(invoiceId, reference) {
  try {
    return { ok: true, value: await reserve(invoiceId, reference) };
  } catch (error) {
    return { ok: false, code: error.code, status: error.status };
  }
}

before(async () => {
  await setupTestDatabase();
  const registration = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Tests concurrence checkout',
      entreprise_nom: 'Tests concurrence checkout',
      email: emailDeTest('checkout-concurrency'),
      password: 'motdepasse123',
      acceptTerms: true
    });
  assert.equal(registration.status, 201, registration.text);
  userId = Number(registration.body.user.id);
  token = registration.body.token;
  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [userId]);

  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + token)
    .send({ nom: 'Client tests checkout' });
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
  const [first, second] = await Promise.all([
    captureReservation(invoiceId, 'a'.repeat(64)),
    captureReservation(invoiceId, 'b'.repeat(64))
  ]);

  assert.deepEqual([first.ok, second.ok].sort(), [false, true]);
  const rejected = first.ok ? second : first;
  assert.equal(rejected.code, 'CHECKOUT_DEJA_ACTIF');
  assert.equal(rejected.status, 409);

  const connection = await pool.getConnection();
  try {
    const active = await findActiveInvoiceCheckout(connection, userId, invoiceId);
    assert.ok(active, 'la facture doit avoir exactement une réservation active');
    const [[count]] = await connection.query(
      `SELECT COUNT(*) AS total
         FROM pro_invoice_checkouts
        WHERE user_id = ? AND facture_id = ?
          AND statut IN ('creation', 'en_attente')
          AND (expire_at IS NULL OR expire_at > NOW())`,
      [userId, invoiceId]
    );
    assert.equal(Number(count.total), 1);
  } finally {
    connection.release();
  }
});

test('les réservations utilisent les expirations documentées de Wave et PayDunya', async () => {
  const waveInvoiceId = await createInvoice('Durée checkout Wave');
  const paydunyaInvoiceId = await createInvoice('Durée checkout PayDunya');
  const waveCheckout = await reserve(waveInvoiceId, 'w'.repeat(64), 'wave');
  const paydunyaCheckout = await reserve(paydunyaInvoiceId, 'p'.repeat(64), 'paydunya');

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
  assert.ok(Number(waveExpiry.minutes_left) >= 29 && Number(waveExpiry.minutes_left) <= 30);
  assert.ok(Number(paydunyaExpiry.minutes_left) >= 1439 && Number(paydunyaExpiry.minutes_left) <= 1440);
});

test('un checkout actif bloque le paiement manuel et l’annulation, puis libère la facture après expiration', async () => {
  const invoiceId = await createInvoice('Checkout bloque les opérations');
  const checkout = await reserve(invoiceId, 'c'.repeat(64));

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

  const [[beforeExpiry]] = await pool.query(
    'SELECT statut, montant_paye FROM factures WHERE id = ? AND user_id = ?',
    [invoiceId, userId]
  );
  assert.equal(beforeExpiry.statut, 'en_attente');
  assert.equal(Number(beforeExpiry.montant_paye), 0);

  await pool.query(
    "UPDATE pro_invoice_checkouts SET expire_at = DATE_SUB(NOW(), INTERVAL 1 MINUTE) WHERE id = ? AND user_id = ?",
    [checkout.checkoutId, userId]
  );

  const nowAllowed = await request(app)
    .post('/api/factures/' + invoiceId + '/paiements')
    .set('Authorization', 'Bearer ' + token)
    .send({ montant: 100, methode: 'Espèces', reference: 'TEST-CHECKOUT-EXPIRE' });
  assert.equal(nowAllowed.status, 201, nowAllowed.text);
});

test('la course checkout contre paiement manuel ne crée jamais deux réservations encaissables', async () => {
  const invoiceId = await createInvoice('Course checkout contre paiement manuel');
  const [reservation, manualPayment] = await Promise.all([
    captureReservation(invoiceId, 'm'.repeat(64)),
    request(app)
      .post('/api/factures/' + invoiceId + '/paiements')
      .set('Authorization', 'Bearer ' + token)
      .send({ montant: 10000, methode: 'Espèces', reference: 'TEST-RACE-MANUAL' })
  ]);

  if (reservation.ok) {
    assert.equal(manualPayment.status, 409, manualPayment.text);
    assert.equal(manualPayment.body.code, 'CHECKOUT_DEJA_ACTIF');
  } else {
    assert.equal(reservation.code, 'FACTURE_DEJA_SOLDEE');
    assert.equal(reservation.status, 409);
    assert.equal(manualPayment.status, 201, manualPayment.text);
  }

  const [[invoice]] = await pool.query(
    'SELECT montant_paye FROM factures WHERE id = ? AND user_id = ?',
    [invoiceId, userId]
  );
  const [[payments]] = await pool.query(
    'SELECT COUNT(*) AS total, COALESCE(SUM(montant), 0) AS amount FROM paiements WHERE user_id = ? AND facture_id = ?',
    [userId, invoiceId]
  );
  const [[checkouts]] = await pool.query(
    `SELECT COUNT(*) AS total
       FROM pro_invoice_checkouts
      WHERE user_id = ? AND facture_id = ?
        AND statut IN ('creation', 'en_attente')
        AND (expire_at IS NULL OR expire_at > NOW())`,
    [userId, invoiceId]
  );

  if (reservation.ok) {
    assert.equal(Number(invoice.montant_paye), 0);
    assert.equal(Number(payments.total), 0);
    assert.equal(Number(checkouts.total), 1);
  } else {
    assert.equal(Number(invoice.montant_paye), 10000);
    assert.equal(Number(payments.total), 1);
    assert.equal(Number(payments.amount), 10000);
    assert.equal(Number(checkouts.total), 0);
  }
});

test('la course checkout contre annulation laisse un seul état possible', async () => {
  const invoiceId = await createInvoice('Course checkout contre annulation');
  const [reservation, cancellation] = await Promise.all([
    captureReservation(invoiceId, 'x'.repeat(64)),
    request(app)
      .put('/api/factures/' + invoiceId + '/statut')
      .set('Authorization', 'Bearer ' + token)
      .send({ statut: 'annulee' })
  ]);

  if (reservation.ok) {
    assert.equal(cancellation.status, 409, cancellation.text);
    assert.equal(cancellation.body.code, 'CHECKOUT_DEJA_ACTIF');
  } else {
    assert.equal(reservation.code, 'FACTURE_ANNULEE');
    assert.equal(reservation.status, 409);
    assert.equal(cancellation.status, 200, cancellation.text);
  }

  const [[invoice]] = await pool.query(
    'SELECT statut FROM factures WHERE id = ? AND user_id = ?',
    [invoiceId, userId]
  );
  const [[checkouts]] = await pool.query(
    `SELECT COUNT(*) AS total
       FROM pro_invoice_checkouts
      WHERE user_id = ? AND facture_id = ?
        AND statut IN ('creation', 'en_attente')
        AND (expire_at IS NULL OR expire_at > NOW())`,
    [userId, invoiceId]
  );

  if (reservation.ok) {
    assert.notEqual(invoice.statut, 'annulee');
    assert.equal(Number(checkouts.total), 1);
  } else {
    assert.equal(invoice.statut, 'annulee');
    assert.equal(Number(checkouts.total), 0);
  }
});
