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

let userId;
let token;
let clientId;

before(async () => {
  await setupTestDatabase();
  const registration = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Compte concurrence remboursements',
      entreprise_nom: 'Compte concurrence remboursements',
      email: emailDeTest('refund-request-concurrency'),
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
    .send({ nom: 'Client test remboursements concurrents' });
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

test('deux demandes de remboursement concurrentes ne dépassent pas le paiement d’origine', async () => {
  const [invoiceResult] = await pool.query(
    `INSERT INTO factures
      (user_id, client_id, numero, type, date_emission, statut, remise, frais_livraison,
       sous_total, total_tva, total, montant_paye)
     VALUES (?, ?, ?, 'facture', CURDATE(), 'payee', 0, 0, 1000, 0, 1000, 1000)`,
    [userId, clientId, 'REFUND-RACE-' + Date.now()]
  );
  const invoiceId = Number(invoiceResult.insertId);
  let paymentId = null;

  try {
    const [paymentResult] = await pool.query(
      'INSERT INTO paiements (user_id, facture_id, montant, methode) VALUES (?, ?, ?, ?)',
      [userId, invoiceId, 1000, 'Espèces']
    );
    paymentId = Number(paymentResult.insertId);

    const createRefund = (suffix) => request(app)
      .post('/api/pro/payments/' + paymentId + '/refunds')
      .set('Authorization', 'Bearer ' + token)
      .send({
        montant: 700,
        motif: 'Test concurrence demande remboursement ' + suffix
      });

    const [first, second] = await Promise.all([
      createRefund('A'),
      createRefund('B')
    ]);

    assert.deepEqual(
      [first.status, second.status].sort((a, b) => a - b),
      [201, 400],
      'une seule demande de 700 doit être acceptée sur un paiement de 1 000'
    );

    const [[stored]] = await pool.query(
      `SELECT COUNT(*) AS refund_count, COALESCE(SUM(montant), 0) AS requested_total
         FROM pro_refund_requests
        WHERE user_id = ? AND paiement_id = ?
          AND statut IN ('a_traiter', 'approuve', 'rembourse')`,
      [userId, paymentId]
    );
    assert.equal(Number(stored.refund_count), 1);
    assert.equal(Number(stored.requested_total), 700);
    assert.ok(Number(stored.requested_total) <= 1000,
      'les demandes cumulées ne doivent jamais dépasser le paiement initial');
  } finally {
    if (paymentId) {
      await pool.query(
        'DELETE FROM pro_refund_requests WHERE user_id = ? AND paiement_id = ?',
        [userId, paymentId]
      );
      await pool.query(
        'DELETE FROM paiements WHERE user_id = ? AND id = ?',
        [userId, paymentId]
      );
    }
    await pool.query(
      'DELETE FROM factures WHERE user_id = ? AND id = ?',
      [userId, invoiceId]
    );
  }
});

test('les demandes de remboursement conservent l’arrondi décimal exact au centime', async () => {
  const [invoiceResult] = await pool.query(
    `INSERT INTO factures
      (user_id, client_id, numero, type, date_emission, statut, remise, frais_livraison,
       sous_total, total_tva, total, montant_paye)
     VALUES (?, ?, ?, 'facture', CURDATE(), 'payee', 0, 0, 1000, 0, 1000, 1000)`,
    [userId, clientId, 'REFUND-ROUNDING-' + Date.now()]
  );
  const invoiceId = Number(invoiceResult.insertId);
  let paymentId = null;
  let refundId = null;

  try {
    const [paymentResult] = await pool.query(
      'INSERT INTO paiements (user_id, facture_id, montant, methode) VALUES (?, ?, ?, ?)',
      [userId, invoiceId, 1000, 'Espèces']
    );
    paymentId = Number(paymentResult.insertId);

    const created = await request(app)
      .post('/api/pro/payments/' + paymentId + '/refunds')
      .set('Authorization', 'Bearer ' + token)
      .send({
        montant: 10.075,
        motif: 'Vérification arrondi exact au centime'
      });
    assert.equal(created.status, 201, created.text);
    refundId = Number(created.body.id);

    const [[stored]] = await pool.query(
      'SELECT montant FROM pro_refund_requests WHERE id = ? AND user_id = ?',
      [refundId, userId]
    );
    assert.equal(Number(stored.montant), 10.08,
      '10,075 doit être arrondi commercialement à 10,08 et non tronqué à 10,07.');
  } finally {
    if (refundId) {
      await pool.query('DELETE FROM pro_refund_requests WHERE user_id = ? AND id = ?', [userId, refundId]);
    }
    if (paymentId) {
      await pool.query('DELETE FROM paiements WHERE user_id = ? AND id = ?', [userId, paymentId]);
    }
    await pool.query('DELETE FROM factures WHERE user_id = ? AND id = ?', [userId, invoiceId]);
  }
});
