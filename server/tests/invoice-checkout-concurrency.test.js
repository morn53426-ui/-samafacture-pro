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
const { encryptSecret } = require('../utils/pro-webhooks');
const paymentWebhooksRoutes = require('../routes/payment-webhooks');
const {
  reserveInvoiceCheckout,
  findActiveInvoiceCheckout,
  confirmedTerminalCheckoutStatus
} = require('../services/invoice-checkout-lifecycle');

let userId;
let token;
let clientId;
let secondUserId;
let secondToken;
let secondClientId;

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
    const reference = (suffix + Date.now().toString(16)).padEnd(64, '0').slice(0, 64);
    const result = await reserveInvoiceCheckout(connection, {
      userId,
      invoiceId,
      provider,
      reference
    });
    await connection.commit();
    return { ...result, reference };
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

  // Ces scénarios portent sur les verrous de checkout, pas sur le quota mensuel.
  // Les factures sont créées via l'API dans plusieurs tests : utiliser le plan Pro
  // uniquement pour ce compte de test évite qu'un plafond Gratuit interrompe la recette.
  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [userId]);

  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + token)
    .send({ nom: 'Client checkout concurrency' });
  assert.equal(client.status, 201, client.text);
  clientId = Number(client.body.client.id);

  const secondRegistration = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Second tenant checkout test',
      email: emailDeTest('checkout-concurrency-second'),
      password: 'motdepasse123',
      acceptTerms: true
    });
  assert.equal(secondRegistration.status, 201, secondRegistration.text);
  secondUserId = Number(secondRegistration.body.user.id);
  secondToken = secondRegistration.body.token;

  const secondClient = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + secondToken)
    .send({ nom: 'Second tenant client checkout' });
  assert.equal(secondClient.status, 201, secondClient.text);
  secondClientId = Number(secondClient.body.client.id);
});

after(async () => {
  // Avoirs et acomptes retiennent leurs factures via ON DELETE RESTRICT :
  // nettoyer explicitement les fixtures avant la cascade utilisateur.
  if (userId) await pool.query('DELETE FROM pro_avoirs WHERE user_id = ?', [userId]);
  if (userId) await pool.query('DELETE FROM pro_acomptes WHERE user_id = ?', [userId]);
  if (userId) await nettoyerUtilisateur(userId);
  if (secondUserId) await nettoyerUtilisateur(secondUserId);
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

  const connection = await pool.getConnection();
  try {
    const active = await findActiveInvoiceCheckout(connection, userId, invoiceId);
    assert.ok(active, 'une seule réservation active doit rester présente');
  } finally {
    connection.release();
  }

  const [[count]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_invoice_checkouts WHERE user_id = ? AND facture_id = ? AND statut IN ('creation', 'en_attente')",
    [userId, invoiceId]
  );
  assert.equal(Number(count.total), 1);
});

test('la réconciliation du statut checkout limite les appels provider à un par fenêtre de 30 secondes', async () => {
  const invoiceId = await createInvoice('Checkout throttle status polling');
  const checkout = await reserve(invoiceId, 'status-throttle-', 'wave');
  const providerRef = 'cos-status-throttle-test';

  await pool.query(
    "UPDATE pro_invoice_checkouts SET reference_prestataire = ?, statut = 'en_attente', updated_at = DATE_SUB(NOW(), INTERVAL 1 MINUTE) WHERE id = ? AND user_id = ?",
    [providerRef, checkout.checkoutId, userId]
  );
  await pool.query(
    'INSERT INTO pro_payment_gateways (user_id, fournisseur, credentials_enc, mode, actif) VALUES (?, ?, ?, ?, 1) ON DUPLICATE KEY UPDATE credentials_enc = VALUES(credentials_enc), mode = VALUES(mode), actif = 1',
    [userId, 'wave', encryptSecret(JSON.stringify({
      WAVE_API_KEY: 'wave-api-key-test',
      WAVE_SIGNING_SECRET: 'wave-webhook-secret-test'
    })), 'live']
  );

  let providerCalls = 0;
  let providerJsonResponses = 0;
  let expiredCheckout = null;
  const originalFetch = global.fetch;
  global.fetch = async url => {
    providerCalls++;
    const isBusinessRetry = String(url).endsWith('/cos-invoice-throttle-test');
    assert.equal(
      String(url),
      'https://api.wave.com/v1/checkout/sessions/' + (isBusinessRetry ? 'cos-invoice-throttle-test' : providerRef)
    );
    const responseCheckout = isBusinessRetry ? expiredCheckout : checkout;
    assert.ok(responseCheckout, 'les données du checkout métier doivent être disponibles au faux fournisseur');
    return {
      ok: true,
      json: async () => {
        providerJsonResponses += 1;
        return {
          id: isBusinessRetry ? 'cos-invoice-throttle-test' : providerRef,
          client_reference: responseCheckout.reference,
          amount: String(responseCheckout.remaining),
          currency: 'XOF',
          checkout_status: 'open',
          payment_status: 'processing'
        };
      }
    };
  };
  try {
    const first = await paymentWebhooksRoutes.reconcileCheckoutByReference(checkout.reference, userId);
    assert.equal(first, false, 'la session reste active tant que Wave la retourne ouverte');
    assert.equal(providerCalls, 1);

    const repeated = await paymentWebhooksRoutes.reconcileCheckoutByReference(checkout.reference, userId);
    assert.equal(repeated, false);
    assert.equal(providerCalls, 1,
      'un second sondage immédiat ne doit pas effectuer un deuxième appel Wave');

    const expiredInvoiceId = await createInvoice('Checkout throttle operation retry');
    expiredCheckout = await reserve(expiredInvoiceId, 'invoice-throttle-', 'wave');
    const expiredProviderRef = 'cos-invoice-throttle-test';
    await pool.query(
      "UPDATE pro_invoice_checkouts SET reference_prestataire = ?, statut = 'en_attente', expire_at = DATE_SUB(NOW(), INTERVAL 1 MINUTE), updated_at = DATE_SUB(NOW(), INTERVAL 1 MINUTE) WHERE id = ? AND user_id = ?",
      [expiredProviderRef, expiredCheckout.checkoutId, userId]
    );

    const firstBusinessRetry = await paymentWebhooksRoutes.reconcileInvoiceCheckoutsForInvoice(userId, expiredInvoiceId);
    const secondBusinessRetry = await paymentWebhooksRoutes.reconcileInvoiceCheckoutsForInvoice(userId, expiredInvoiceId);
    assert.equal(firstBusinessRetry, undefined);
    assert.equal(secondBusinessRetry, undefined);
    assert.equal(providerCalls, 2,
      'les opérations métier et le polling doivent partager le même bail de 30 secondes');
    assert.equal(providerJsonResponses, 2,
      'chaque réconciliation autorisée doit traiter une réponse Wave simulée, sans exception masquée');
  } finally {
    global.fetch = originalFetch;
  }
});

test('un tenant ne peut pas réserver la facture d’une autre entreprise', async () => {
  const secondInvoice = await request(app)
    .post('/api/factures')
    .set('Authorization', 'Bearer ' + secondToken)
    .send({
      client_id: secondClientId,
      type: 'facture',
      lignes: [{ designation: 'Facture second tenant', quantite: 1, prix_unitaire: 10000, tva: 0 }]
    });
  assert.equal(secondInvoice.status, 201, secondInvoice.text);
  const secondInvoiceId = Number(secondInvoice.body.facture.id);

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await assert.rejects(
      reserveInvoiceCheckout(connection, {
        userId,
        invoiceId: secondInvoiceId,
        provider: 'wave',
        reference: ('tenant-cross-' + Date.now().toString(16)).padEnd(64, '0').slice(0, 64)
      }),
      error => error.code === 'FACTURE_INTROUVABLE' && error.status === 404
    );
    await connection.rollback();
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally {
    connection.release();
  }

  const [[reservationCount]] = await pool.query(
    'SELECT COUNT(*) AS total FROM pro_invoice_checkouts WHERE user_id = ? AND facture_id = ?',
    [userId, secondInvoiceId]
  );
  assert.equal(Number(reservationCount.total), 0,
    'aucune réservation ne doit être créée par un tenant étranger');
});

test('le statut checkout authentifié ne réconcilie jamais la session d’une autre entreprise', async () => {
  const invoiceId = await createInvoice('Checkout isolé pour réconciliation');
  const checkout = await reserve(invoiceId, 'tenant-reconcile-', 'wave');

  await pool.query(
    "UPDATE pro_invoice_checkouts SET reference_prestataire = ?, statut = 'en_attente' WHERE id = ? AND user_id = ?",
    ['cos-tenant-reconcile-test', checkout.checkoutId, userId]
  );
  await pool.query(
    'INSERT INTO pro_payment_gateways (user_id, fournisseur, credentials_enc, mode, actif) VALUES (?, ?, ?, ?, 1) ON DUPLICATE KEY UPDATE credentials_enc = VALUES(credentials_enc), mode = VALUES(mode), actif = 1',
    [userId, 'wave', encryptSecret(JSON.stringify({
      WAVE_API_KEY: 'wave-api-key-test',
      WAVE_SIGNING_SECRET: 'wave-webhook-secret-test'
    })), 'live']
  );

  let providerCalls = 0;
  const originalFetch = global.fetch;
  global.fetch = async () => {
    providerCalls++;
    return {
      ok: true,
      json: async () => ({
        id: 'cos-tenant-reconcile-test',
        client_reference: checkout.reference,
        amount: String(checkout.remaining),
        currency: 'XOF',
        checkout_status: 'open',
        payment_status: 'processing'
      })
    };
  };
  try {
    const result = await paymentWebhooksRoutes.reconcileCheckoutByReference(
      checkout.reference,
      secondUserId
    );
    assert.equal(result, false);
    assert.equal(providerCalls, 0,
      'un tenant ne doit même pas déclencher un appel provider pour la référence d’un autre tenant');
  } finally {
    global.fetch = originalFetch;
  }
});

test('la réservation respecte les durées de session documentées par les prestataires', async () => {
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

  assert.ok(Number(waveExpiry.minutes_left) >= 29 && Number(waveExpiry.minutes_left) <= 30);
  assert.ok(Number(paydunyaExpiry.minutes_left) >= 1439 && Number(paydunyaExpiry.minutes_left) <= 1440);
});

test('un avoir non rejeté réserve le solde et ne peut pas être créé/validé pendant un checkout actif', async () => {
  const reservedInvoiceId = await createInvoice('Avoir non rejeté bloque checkout');
  await pool.query(
    "INSERT INTO pro_avoirs (user_id, facture_id, numero, date_emission, montant, motif, statut) VALUES (?, ?, ?, CURDATE(), ?, ?, 'brouillon')",
    [userId, reservedInvoiceId, 'AVR-RESERVE-' + Date.now(), 1500, 'Avoir en brouillon']
  );

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await assert.rejects(
      reserveInvoiceCheckout(connection, {
        userId,
        invoiceId: reservedInvoiceId,
        provider: 'wave',
        reference: ('credit-note-pending-' + Date.now().toString(16)).padEnd(64, '0').slice(0, 64)
      }),
      error => error.code === 'AVOIR_EN_ATTENTE' && error.status === 409
    );
    await connection.rollback();
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally {
    connection.release();
  }

  const [[reservedCount]] = await pool.query(
    'SELECT COUNT(*) AS total FROM pro_invoice_checkouts WHERE user_id = ? AND facture_id = ?',
    [userId, reservedInvoiceId]
  );
  assert.equal(Number(reservedCount.total), 0);

  const manualPayment = await request(app)
    .post('/api/factures/' + reservedInvoiceId + '/paiements')
    .set('Authorization', 'Bearer ' + token)
    .send({ montant: 100, methode: 'especes', reference: 'TEST-PAIEMENT-AVOIR-EN-ATTENTE' });
  assert.equal(manualPayment.status, 409, manualPayment.text);
  assert.equal(manualPayment.body.code, 'AVOIR_EN_ATTENTE');

  const createDeposit = await request(app)
    .post('/api/pro/deposits')
    .set('Authorization', 'Bearer ' + token)
    .send({ facture_id: reservedInvoiceId, montant: 500 });
  assert.equal(createDeposit.status, 409, createDeposit.text);
  assert.equal(createDeposit.body.code, 'AVOIR_EN_ATTENTE');

  const [pendingDeposit] = await pool.query(
    "INSERT INTO pro_acomptes (user_id, facture_id, numero, date_emission, montant, statut) VALUES (?, ?, ?, CURDATE(), ?, 'a_encaisser')",
    [userId, reservedInvoiceId, 'ACP-AVOIR-' + Date.now(), 500]
  );
  const receiveDeposit = await request(app)
    .post('/api/pro/deposits/' + pendingDeposit.insertId + '/receive')
    .set('Authorization', 'Bearer ' + token)
    .send({ methode: 'especes', reference: 'TEST-ACOMPTE-AVOIR-EN-ATTENTE' });
  assert.equal(receiveDeposit.status, 409, receiveDeposit.text);
  assert.equal(receiveDeposit.body.code, 'AVOIR_EN_ATTENTE');

  const [[reservedInvoice]] = await pool.query(
    'SELECT montant_paye FROM factures WHERE id = ? AND user_id = ?',
    [reservedInvoiceId, userId]
  );
  const [[reservedDepositAfter]] = await pool.query(
    'SELECT statut FROM pro_acomptes WHERE id = ? AND user_id = ?',
    [pendingDeposit.insertId, userId]
  );
  assert.equal(Number(reservedInvoice.montant_paye), 0);
  assert.equal(reservedDepositAfter.statut, 'a_encaisser');

  const activeInvoiceId = await createInvoice('Checkout bloque création et validation avoir');
  const checkout = await reserve(activeInvoiceId, 'credit-note-active-', 'wave');

  const createCreditNote = await request(app)
    .post('/api/pro/credit-notes')
    .set('Authorization', 'Bearer ' + token)
    .send({ facture_id: activeInvoiceId, montant: 1200, motif: 'Avoir test bloqué par checkout' });
  assert.equal(createCreditNote.status, 409, createCreditNote.text);
  assert.equal(createCreditNote.body.code, 'CHECKOUT_DEJA_ACTIF');

  // Simuler un brouillon historique déjà créé avant l'ouverture de la session.
  const [draft] = await pool.query(
    "INSERT INTO pro_avoirs (user_id, facture_id, numero, date_emission, montant, motif, statut) VALUES (?, ?, ?, CURDATE(), ?, ?, 'brouillon')",
    [userId, activeInvoiceId, 'AVR-HISTORIQUE-' + Date.now(), 800, 'Avoir historique']
  );

  const validateCreditNote = await request(app)
    .put('/api/pro/credit-notes/' + draft.insertId + '/status')
    .set('Authorization', 'Bearer ' + token)
    .send({ statut: 'valide' });
  assert.equal(validateCreditNote.status, 409, validateCreditNote.text);
  assert.equal(validateCreditNote.body.code, 'CHECKOUT_DEJA_ACTIF');

  const rejectCreditNote = await request(app)
    .put('/api/pro/credit-notes/' + draft.insertId + '/status')
    .set('Authorization', 'Bearer ' + token)
    .send({ statut: 'rejete' });
  assert.equal(rejectCreditNote.status, 200, rejectCreditNote.text);
  assert.equal(rejectCreditNote.body.statut, 'rejete');

  const [[draftAfter]] = await pool.query(
    'SELECT statut FROM pro_avoirs WHERE id = ? AND user_id = ?',
    [draft.insertId, userId]
  );
  const [[checkoutAfter]] = await pool.query(
    'SELECT statut FROM pro_invoice_checkouts WHERE id = ? AND user_id = ?',
    [checkout.checkoutId, userId]
  );
  assert.equal(draftAfter.statut, 'rejete');
  assert.equal(checkoutAfter.statut, 'creation');
});

test('un acompte en attente interdit la réservation d’un checkout', async () => {
  const invoiceId = await createInvoice('Acompte en attente bloque checkout');
  await pool.query(
    "INSERT INTO pro_acomptes (user_id, facture_id, numero, date_emission, montant, statut) VALUES (?, ?, ?, CURDATE(), ?, 'a_encaisser')",
    [userId, invoiceId, 'ACP-CHECKOUT-' + Date.now(), 2000]
  );

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await assert.rejects(
      reserveInvoiceCheckout(connection, {
        userId,
        invoiceId,
        provider: 'wave',
        reference: ('pending-deposit-' + Date.now().toString(16)).padEnd(64, '0').slice(0, 64)
      }),
      error => error.code === 'ACOMPTE_EN_ATTENTE' && error.status === 409
    );
    await connection.rollback();
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally {
    connection.release();
  }

  const [[count]] = await pool.query(
    'SELECT COUNT(*) AS total FROM pro_invoice_checkouts WHERE user_id = ? AND facture_id = ?',
    [userId, invoiceId]
  );
  assert.equal(Number(count.total), 0);
});

test('création et encaissement d’acompte sont bloqués par une session checkout active', async () => {
  const invoiceId = await createInvoice('Checkout bloque acompte');
  const checkout = await reserve(invoiceId, 'deposit-guard-', 'wave');

  const createDeposit = await request(app)
    .post('/api/pro/deposits')
    .set('Authorization', 'Bearer ' + token)
    .send({ facture_id: invoiceId, montant: 1500 });
  assert.equal(createDeposit.status, 409, createDeposit.text);
  assert.equal(createDeposit.body.code, 'CHECKOUT_DEJA_ACTIF');

  const [deposit] = await pool.query(
    "INSERT INTO pro_acomptes (user_id, facture_id, numero, date_emission, montant, statut) VALUES (?, ?, ?, CURDATE(), ?, 'a_encaisser')",
    [userId, invoiceId, 'ACP-EXISTANT-' + Date.now(), 1500]
  );

  const receiveDeposit = await request(app)
    .post('/api/pro/deposits/' + deposit.insertId + '/receive')
    .set('Authorization', 'Bearer ' + token)
    .send({ methode: 'especes', reference: 'TEST-ACOMPTE-CHECKOUT-ACTIF' });
  assert.equal(receiveDeposit.status, 409, receiveDeposit.text);
  assert.equal(receiveDeposit.body.code, 'CHECKOUT_DEJA_ACTIF');

  const [[storedDeposit]] = await pool.query(
    'SELECT statut FROM pro_acomptes WHERE id = ? AND user_id = ?',
    [deposit.insertId, userId]
  );
  const [[invoice]] = await pool.query(
    'SELECT montant_paye FROM factures WHERE id = ? AND user_id = ?',
    [invoiceId, userId]
  );
  const [[checkoutRow]] = await pool.query(
    'SELECT statut FROM pro_invoice_checkouts WHERE id = ? AND user_id = ?',
    [checkout.checkoutId, userId]
  );
  assert.equal(storedDeposit.statut, 'a_encaisser');
  assert.equal(Number(invoice.montant_paye), 0);
  assert.equal(checkoutRow.statut, 'creation');
});

test('la comptabilisation d’un remboursement est bloquée pendant un checkout actif', async () => {
  const invoiceId = await createInvoice('Checkout bloque remboursement');
  const manualPayment = await request(app)
    .post('/api/factures/' + invoiceId + '/paiements')
    .set('Authorization', 'Bearer ' + token)
    .send({ montant: 5000, methode: 'especes', reference: 'TEST-PAIEMENT-AVANT-REMBOURSEMENT' });
  assert.equal(manualPayment.status, 201, manualPayment.text);

  const [[payment]] = await pool.query(
    'SELECT id FROM paiements WHERE user_id = ? AND facture_id = ? ORDER BY id DESC LIMIT 1',
    [userId, invoiceId]
  );
  assert.ok(payment?.id);
  const [refund] = await pool.query(
    "INSERT INTO pro_refund_requests (user_id, paiement_id, montant, motif, statut) VALUES (?, ?, ?, ?, 'approuve')",
    [userId, payment.id, 1000, 'Remboursement test bloqué par checkout']
  );

  const checkout = await reserve(invoiceId, 'refund-guard-', 'wave');
  const refundResponse = await request(app)
    .put('/api/pro/refunds/' + refund.insertId + '/status')
    .set('Authorization', 'Bearer ' + token)
    .send({ statut: 'rembourse', reference_prestataire: 'REFUND-TEST-CHECKOUT-ACTIF' });

  assert.equal(refundResponse.status, 409, refundResponse.text);
  assert.equal(refundResponse.body.code, 'CHECKOUT_DEJA_ACTIF');

  const [[storedRefund]] = await pool.query(
    'SELECT statut FROM pro_refund_requests WHERE id = ? AND user_id = ?',
    [refund.insertId, userId]
  );
  const [[storedInvoice]] = await pool.query(
    'SELECT montant_paye FROM factures WHERE id = ? AND user_id = ?',
    [invoiceId, userId]
  );
  const [[storedCheckout]] = await pool.query(
    'SELECT statut FROM pro_invoice_checkouts WHERE id = ? AND user_id = ?',
    [checkout.checkoutId, userId]
  );
  assert.equal(storedRefund.statut, 'approuve');
  assert.equal(Number(storedInvoice.montant_paye), 5000);
  assert.equal(storedCheckout.statut, 'creation');
});

test('une nouvelle réservation n’est possible qu’après expiration confirmée par Wave', async () => {
  const invoiceId = await createInvoice('Checkout libéré uniquement après confirmation provider');
  const oldCheckout = await reserve(invoiceId, 'confirmed-expiry-', 'wave');
  const providerRef = 'cos-confirmed-expiry-test';

  await pool.query(
    "UPDATE pro_invoice_checkouts SET reference_prestataire = ?, statut = 'en_attente', expire_at = DATE_SUB(NOW(), INTERVAL 1 MINUTE), updated_at = DATE_SUB(NOW(), INTERVAL 1 MINUTE) WHERE id = ? AND user_id = ?",
    [providerRef, oldCheckout.checkoutId, userId]
  );
  await pool.query(
    'INSERT INTO pro_payment_gateways (user_id, fournisseur, credentials_enc, mode, actif) VALUES (?, ?, ?, ?, 1) ON DUPLICATE KEY UPDATE credentials_enc = VALUES(credentials_enc), mode = VALUES(mode), actif = 1',
    [userId, 'wave', encryptSecret(JSON.stringify({
      WAVE_API_KEY: 'wave-api-key-test',
      WAVE_SIGNING_SECRET: 'wave-webhook-secret-test'
    })), 'live']
  );

  let providerCalls = 0;
  const originalFetch = global.fetch;
  global.fetch = async url => {
    providerCalls++;
    assert.equal(String(url), 'https://api.wave.com/v1/checkout/sessions/' + providerRef);
    return {
      ok: true,
      json: async () => ({
        id: providerRef,
        client_reference: oldCheckout.reference,
        amount: String(oldCheckout.remaining),
        currency: 'XOF',
        checkout_status: 'expired',
        payment_status: 'cancelled'
      })
    };
  };
  try {
    await paymentWebhooksRoutes.reconcileInvoiceCheckoutsForInvoice(userId, invoiceId);
  } finally {
    global.fetch = originalFetch;
  }
  assert.equal(providerCalls, 1, 'la réconciliation doit demander le statut réel au provider');

  const [[expired]] = await pool.query(
    'SELECT statut FROM pro_invoice_checkouts WHERE id = ? AND user_id = ?',
    [oldCheckout.checkoutId, userId]
  );
  assert.equal(expired.statut, 'expiree');

  const renewed = await reserve(invoiceId, 'confirmed-expiry-renewed-', 'wave');
  assert.notEqual(renewed.checkoutId, oldCheckout.checkoutId,
    'une nouvelle réservation est possible après confirmation de l’expiration distante');
});

test('une expiration locale seule ne libère pas le solde pour un paiement manuel ou une annulation', async () => {
  const invoiceId = await createInvoice('Checkout garde le verrou après expiration locale');
  const checkout = await reserve(invoiceId, 'c'.repeat(16));

  await pool.query(
    "UPDATE pro_invoice_checkouts SET expire_at = DATE_SUB(NOW(), INTERVAL 1 MINUTE) WHERE id = ? AND user_id = ?",
    [checkout.checkoutId, userId]
  );

  // Aucun identifiant prestataire ni identifiants de marchand n'ont été configurés
  // dans ce scénario : la réconciliation ne peut donc pas confirmer l'expiration.
  const manualPayment = await request(app)
    .post('/api/factures/' + invoiceId + '/paiements')
    .set('Authorization', 'Bearer ' + token)
    .send({ montant: 100, methode: 'especes', reference: 'TEST-CHECKOUT-UNCONFIRMED' });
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

  // Simuler un statut terminal écrit uniquement après une confirmation provider.
  await pool.query(
    "UPDATE pro_invoice_checkouts SET statut = 'expiree' WHERE id = ? AND user_id = ?",
    [checkout.checkoutId, userId]
  );

  const nowAllowed = await request(app)
    .post('/api/factures/' + invoiceId + '/paiements')
    .set('Authorization', 'Bearer ' + token)
    .send({ montant: 100, methode: 'especes', reference: 'TEST-CHECKOUT-AFTER-CONFIRMATION' });
  assert.equal(nowAllowed.status, 201, nowAllowed.text);
});

test('un webhook Wave peut solder une session existante après désactivation du prestataire', async () => {
  const invoiceId = await createInvoice('Webhook après désactivation gateway');
  const reservation = await reserve(invoiceId, 'inactive-wave-', 'wave');
  // Simuler un acompte hérité d'une ancienne version qui pouvait coexister avec un checkout.
  const [legacyDeposit] = await pool.query(
    "INSERT INTO pro_acomptes (user_id, facture_id, numero, date_emission, montant, statut) VALUES (?, ?, ?, CURDATE(), ?, 'a_encaisser')",
    [userId, invoiceId, 'ACP-LEGACY-CHECKOUT-' + Date.now(), 1000]
  );
  const providerRef = 'cos-disabled-gateway-test';
  const webhookSecret = 'wave-webhook-secret-test-20261129';
  const providerSession = {
    id: providerRef,
    client_reference: reservation.reference,
    amount: String(reservation.remaining),
    currency: 'XOF',
    checkout_status: 'complete',
    payment_status: 'succeeded',
    transaction_id: 'T_DISABLED_GATEWAY_TEST'
  };

  await pool.query(
    "UPDATE pro_invoice_checkouts SET reference_prestataire = ? WHERE id = ? AND user_id = ?",
    [providerRef, reservation.checkoutId, userId]
  );
  await pool.query(
    'INSERT INTO pro_payment_gateways (user_id, fournisseur, credentials_enc, mode, actif) VALUES (?, ?, ?, ?, 0) ON DUPLICATE KEY UPDATE credentials_enc = VALUES(credentials_enc), mode = VALUES(mode), actif = 0',
    [userId, 'wave', encryptSecret(JSON.stringify({
      WAVE_API_KEY: 'wave-api-key-test',
      WAVE_SIGNING_SECRET: webhookSecret
    })), 'live']
  );

  const eventId = 'EV_DISABLED_GATEWAY_TEST_' + Date.now();
  const event = {
    id: eventId,
    type: 'checkout.session.completed',
    data: providerSession
  };
  const rawBody = JSON.stringify(event);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = crypto.createHmac('sha256', webhookSecret)
    .update(timestamp + rawBody)
    .digest('hex');

  const originalFetch = global.fetch;
  global.fetch = async url => {
    assert.equal(String(url), 'https://api.wave.com/v1/checkout/sessions/' + providerRef);
    return { ok: true, json: async () => providerSession };
  };
  try {
    const response = await request(app)
      .post('/api/payment-webhooks/wave')
      .set('Content-Type', 'application/json')
      .set('Wave-Signature', 't=' + timestamp + ',v1=' + signature)
      .send(rawBody);
    assert.equal(response.status, 200, response.text);
    assert.equal(response.body.received, true);

    const duplicate = await request(app)
      .post('/api/payment-webhooks/wave')
      .set('Content-Type', 'application/json')
      .set('Wave-Signature', 't=' + timestamp + ',v1=' + signature)
      .send(rawBody);
    assert.equal(duplicate.status, 200, duplicate.text);
    assert.equal(duplicate.body.duplicate, true);
  } finally {
    global.fetch = originalFetch;
  }

  const [[checkout]] = await pool.query(
    'SELECT statut FROM pro_invoice_checkouts WHERE id = ? AND user_id = ?',
    [reservation.checkoutId, userId]
  );
  const [[invoice]] = await pool.query(
    'SELECT statut, montant_paye FROM factures WHERE id = ? AND user_id = ?',
    [invoiceId, userId]
  );
  assert.equal(checkout.statut, 'payee');
  assert.equal(invoice.statut, 'payee');
  assert.equal(Number(invoice.montant_paye), reservation.remaining);

  const [[paymentCount]] = await pool.query(
    'SELECT COUNT(*) AS total FROM paiements WHERE user_id = ? AND facture_id = ?',
    [userId, invoiceId]
  );
  assert.equal(Number(paymentCount.total), 1, 'le rejeu du webhook ne doit pas créer un second paiement');

  const [[eventRecord]] = await pool.query(
    "SELECT statut FROM pro_payment_webhook_events WHERE fournisseur = 'wave' AND event_id = ?",
    [eventId]
  );
  assert.equal(eventRecord.statut, 'traite', 'le webhook tardif et son rejeu doivent rester clôturés');

  const [[legacyDepositAfter]] = await pool.query(
    'SELECT statut FROM pro_acomptes WHERE id = ? AND user_id = ?',
    [legacyDeposit.insertId, userId]
  );
  assert.equal(legacyDepositAfter.statut, 'annule',
    'un checkout qui solde le reste de facture doit annuler un acompte hérité encore à encaisser');
});

test('PayDunya : le webhook confirme le montant distant et son rejeu ne double pas le paiement', async () => {
  const invoiceId = await createInvoice('Webhook PayDunya idempotent');
  const reservation = await reserve(invoiceId, 'paydunya-webhook-', 'paydunya');
  const providerToken = 'token-paydunya-webhook-' + Date.now();
  const masterKey = 'master-key-paydunya-test-' + Date.now();
  const webhookHash = crypto.createHash('sha512').update(masterKey).digest('hex');
  const eventId = 'paydunya-' + providerToken;

  await pool.query(
    "UPDATE pro_invoice_checkouts SET reference_prestataire = ?, statut = 'en_attente' WHERE id = ? AND user_id = ?",
    [providerToken, reservation.checkoutId, userId]
  );
  await pool.query(
    'INSERT INTO pro_payment_gateways (user_id, fournisseur, credentials_enc, mode, actif) VALUES (?, ?, ?, ?, 1) ON DUPLICATE KEY UPDATE credentials_enc = VALUES(credentials_enc), mode = VALUES(mode), actif = 1',
    [userId, 'paydunya', encryptSecret(JSON.stringify({
      PAYDUNYA_MASTER_KEY: masterKey,
      PAYDUNYA_PRIVATE_KEY: 'private-key-test-paydunya',
      PAYDUNYA_TOKEN: 'token-test-paydunya'
    })), 'test']
  );

  let providerCalls = 0;
  let confirmedAmount = reservation.remaining - 1;
  const originalFetch = global.fetch;
  try {
    global.fetch = async (url, options = {}) => {
      providerCalls++;
      assert.equal(
        String(url),
        'https://app.paydunya.com/sandbox-api/v1/checkout-invoice/confirm/' + encodeURIComponent(providerToken),
        'la confirmation doit rester sur l’API sandbox PayDunya'
      );
      assert.equal(options.headers?.['PAYDUNYA-MASTER-KEY'], masterKey);
      assert.equal(options.headers?.['PAYDUNYA-PRIVATE-KEY'], 'private-key-test-paydunya');
      assert.equal(options.headers?.['PAYDUNYA-TOKEN'], 'token-test-paydunya');
      return {
        ok: true,
        json: async () => ({
          response_code: '00',
          status: 'completed',
          invoice: { total_amount: confirmedAmount }
        })
      };
    };

    const forged = await request(app)
      .post('/api/payment-webhooks/paydunya')
      .send({ data: { invoice: { token: providerToken }, hash: 'hash-invalide' } });
    assert.equal(forged.status, 401, forged.text);
    assert.equal(providerCalls, 0,
      'un hash IPN invalide ne doit jamais déclencher un appel de confirmation');

    const wrongAmount = await request(app)
      .post('/api/payment-webhooks/paydunya')
      .send({ data: { invoice: { token: providerToken }, hash: webhookHash } });
    assert.equal(wrongAmount.status, 500, wrongAmount.text);
    const [[invoiceAfterWrongAmount]] = await pool.query(
      'SELECT montant_paye FROM factures WHERE id = ? AND user_id = ?',
      [invoiceId, userId]
    );
    assert.equal(Number(invoiceAfterWrongAmount.montant_paye), 0,
      'un montant confirmé différent du solde attendu ne doit pas créditer la facture');

    confirmedAmount = reservation.remaining;
    // PayDunya livre ses IPN en application/x-www-form-urlencoded avec le
    // champ "data" contenant le JSON de notification : tester le format réel,
    // et pas seulement un corps JSON simplifié propre aux tests.
    const accepted = await request(app)
      .post('/api/payment-webhooks/paydunya')
      .type('form')
      .send({
        data: JSON.stringify({
          invoice: { token: providerToken },
          hash: webhookHash
        })
      });
    assert.equal(accepted.status, 200, accepted.text);
    assert.equal(accepted.body.received, true);

    const duplicate = await request(app)
      .post('/api/payment-webhooks/paydunya')
      .send({ data: { invoice: { token: providerToken }, hash: webhookHash } });
    assert.equal(duplicate.status, 200, duplicate.text);
    assert.equal(duplicate.body.duplicate, true);
    assert.equal(providerCalls, 3,
      'chaque IPN signé interroge PayDunya, mais le rejeu ne doit pas recréer un paiement');

    const [[checkout]] = await pool.query(
      'SELECT statut FROM pro_invoice_checkouts WHERE id = ? AND user_id = ?',
      [reservation.checkoutId, userId]
    );
    const [[invoice]] = await pool.query(
      'SELECT statut, montant_paye FROM factures WHERE id = ? AND user_id = ?',
      [invoiceId, userId]
    );
    const [[paymentCount]] = await pool.query(
      'SELECT COUNT(*) AS total FROM paiements WHERE user_id = ? AND facture_id = ?',
      [userId, invoiceId]
    );
    const [[eventRecord]] = await pool.query(
      "SELECT statut FROM pro_payment_webhook_events WHERE fournisseur = 'paydunya' AND event_id = ?",
      [eventId]
    );
    assert.equal(checkout.statut, 'payee');
    assert.equal(invoice.statut, 'payee');
    assert.equal(Number(invoice.montant_paye), reservation.remaining);
    assert.equal(Number(paymentCount.total), 1);
    assert.equal(eventRecord.statut, 'traite');
  } finally {
    global.fetch = originalFetch;
    await pool.query(
      "DELETE FROM pro_payment_webhook_events WHERE fournisseur = 'paydunya' AND event_id = ?",
      [eventId]
    );
  }
});

test('seuls les statuts terminaux confirmés par Wave ou PayDunya libèrent la réservation', () => {
  assert.equal(
    confirmedTerminalCheckoutStatus('wave', { checkout_status: 'expired', payment_status: 'cancelled' }),
    'expiree'
  );
  assert.equal(
    confirmedTerminalCheckoutStatus('wave', { checkout_status: 'open', payment_status: 'cancelled' }),
    null,
    'un échec de tentative Wave peut être suivi d’une nouvelle tentative sur la même session'
  );
  assert.equal(
    confirmedTerminalCheckoutStatus('wave', { checkout_status: 'complete', payment_status: 'succeeded' }),
    null,
    'une session payée doit être traitée comme un paiement, pas comme une simple expiration'
  );
  assert.equal(
    confirmedTerminalCheckoutStatus('paydunya', { status: 'cancelled' }),
    'expiree'
  );
  assert.equal(
    confirmedTerminalCheckoutStatus('paydunya', { status: 'failed' }),
    'expiree'
  );
  assert.equal(
    confirmedTerminalCheckoutStatus('paydunya', { status: 'pending' }),
    null
  );
});
