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

async function createRawInvoice(total, paid, status, suffix) {
  const [result] = await pool.query(
    `INSERT INTO factures
      (user_id, client_id, numero, type, date_emission, statut, remise, frais_livraison,
       sous_total, total_tva, total, montant_paye, devise)
     VALUES (?, ?, ?, 'facture', CURDATE(), ?, 0, 0, ?, 0, ?, ?, 'XOF')`,
    [
      userId,
      clientId,
      'ARRONDI-' + suffix + '-' + Date.now() + '-' + Math.random().toString(16).slice(2),
      status,
      total,
      total,
      paid
    ]
  );
  return Number(result.insertId);
}

before(async () => {
  await setupTestDatabase();
  const registration = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Compte arrondis paiements pro',
      entreprise_nom: 'Compte arrondis paiements pro',
      email: emailDeTest('professional-payment-rounding'),
      password: 'motdepasse123',
      acceptTerms: true
    });
  assert.equal(registration.status, 201, registration.text);
  userId = Number(registration.body.user.id);
  token = registration.body.token;
  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [userId]);

  const accountingConfig = await request(app)
    .get('/api/pro/accounting/config')
    .set('Authorization', 'Bearer ' + token);
  assert.equal(accountingConfig.status, 200, accountingConfig.text);

  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + token)
    .send({ nom: 'Client arrondis paiements pro' });
  assert.equal(client.status, 201, client.text);
  clientId = Number(client.body.client.id);
});

after(async () => {
  try {
    if (userId) {
      await pool.query('DELETE FROM pro_acomptes WHERE user_id = ?', [userId]);
      await nettoyerUtilisateur(userId);
    }
  } finally {
    await teardownTestEnvironment();
  }
});

test('un acompte qui solde exactement la facture conserve le centime et le statut payé', async () => {
  const invoiceId = await createRawInvoice(0.8, 0.1, 'en_attente', 'ACOMPTE');
  const [deposit] = await pool.query(
    "INSERT INTO pro_acomptes (user_id, facture_id, numero, date_emission, montant, statut) VALUES (?, ?, ?, CURDATE(), ?, 'a_encaisser')",
    [userId, invoiceId, 'ACP-ARRONDI-' + Date.now(), 0.7]
  );

  const received = await request(app)
    .post('/api/pro/deposits/' + deposit.insertId + '/receive')
    .set('Authorization', 'Bearer ' + token)
    .send({ methode: 'Espèces', reference: 'ARRONDI-ACOMPTE' });

  assert.equal(received.status, 200, received.text);
  assert.equal(received.body.solde_restant, 0,
    'un acompte de 0,70 sur un reste de 0,70 ne doit laisser aucun solde résiduel');
  const [[invoice]] = await pool.query(
    'SELECT total, montant_paye, statut FROM factures WHERE id = ? AND user_id = ?',
    [invoiceId, userId]
  );
  assert.equal(Number(invoice.total), 0.8);
  assert.equal(Number(invoice.montant_paye), 0.8);
  assert.equal(invoice.statut, 'payee',
    'la facture doit être soldée dès que les centimes encaissés égalent le total');
});

test('un remboursement partiel conserve le solde exact au centime', async () => {
  const invoiceId = await createRawInvoice(0.8, 0.8, 'payee', 'REMBOURSEMENT');
  const [payment] = await pool.query(
    'INSERT INTO paiements (user_id, facture_id, montant, methode) VALUES (?, ?, ?, ?)',
    [userId, invoiceId, 0.8, 'Espèces']
  );
  const [refund] = await pool.query(
    'INSERT INTO pro_refund_requests (user_id, paiement_id, montant, motif) VALUES (?, ?, ?, ?)',
    [userId, payment.insertId, 0.7, 'Vérification arrondi remboursement']
  );

  const executed = await request(app)
    .put('/api/pro/refunds/' + refund.insertId + '/status')
    .set('Authorization', 'Bearer ' + token)
    .send({ statut: 'rembourse', reference_prestataire: 'ARRONDI-REMBOURSEMENT' });

  assert.equal(executed.status, 200, executed.text);
  const [[invoice]] = await pool.query(
    'SELECT montant_paye, statut FROM factures WHERE id = ? AND user_id = ?',
    [invoiceId, userId]
  );
  assert.equal(Number(invoice.montant_paye), 0.1);
  assert.equal(invoice.statut, 'en_attente');

  const [[entry]] = await pool.query(
    "SELECT total_debit, total_credit FROM pro_compta_ecritures WHERE user_id = ? AND source_type = 'remboursement' AND source_id = ?",
    [userId, refund.insertId]
  );
  assert.equal(Number(entry.total_debit), 0.7);
  assert.equal(Number(entry.total_credit), 0.7);
});

test('un écart d’un centime dans l’écriture d’origine bloque le remboursement', async () => {
  // 1000,79 contre 1000,80 : l'ancienne tolérance absolue de 0,01 laissait passer cet écart
  // à cause de la représentation binaire (1000.80 - 1000.79 = 0.009999999999990905).
  const invoiceId = await createRawInvoice(1000.8, 1000.8, 'payee', 'ECART-LEDGER');
  const [payment] = await pool.query(
    'INSERT INTO paiements (user_id, facture_id, montant, methode) VALUES (?, ?, ?, ?)',
    [userId, invoiceId, 1000.8, 'Espèces']
  );
  // Fixture d'une écriture d'encaissement historique désynchronisée d'un centime du
  // paiement enregistré (lignes immuables : on insère l'écriture telle quelle).
  const [[journal]] = await pool.query(
    "SELECT id FROM pro_compta_journaux WHERE user_id = ? AND code = 'CA' LIMIT 1",
    [userId]
  );
  const [[treasuryAccount]] = await pool.query(
    "SELECT id FROM pro_compta_comptes WHERE user_id = ? AND code = '571' LIMIT 1",
    [userId]
  );
  const [[customerAccount]] = await pool.query(
    "SELECT id FROM pro_compta_comptes WHERE user_id = ? AND code = '411' LIMIT 1",
    [userId]
  );
  assert.ok(journal && treasuryAccount && customerAccount);
  const [entry] = await pool.query(
    `INSERT INTO pro_compta_ecritures
      (user_id, journal_id, numero, date_ecriture, reference, libelle, source_type, source_id,
       statut, total_debit, total_credit, validee_le)
     VALUES (?, ?, ?, CURDATE(), ?, 'Encaissement historique désynchronisé', 'paiement', ?,
             'validee', 1000.79, 1000.79, NOW())`,
    [userId, journal.id, 'ECART-LEDGER-' + Date.now(), String(payment.insertId), payment.insertId]
  );
  await pool.query(
    `INSERT INTO pro_compta_lignes
      (user_id, ecriture_id, compte_id, libelle, debit, credit, facture_id, paiement_id)
     VALUES (?, ?, ?, 'Règlement historique', 1000.79, 0, ?, ?),
            (?, ?, ?, 'Lettrage client historique', 0, 1000.79, ?, ?)`,
    [
      userId, entry.insertId, treasuryAccount.id, invoiceId, payment.insertId,
      userId, entry.insertId, customerAccount.id, invoiceId, payment.insertId
    ]
  );

  const [refund] = await pool.query(
    'INSERT INTO pro_refund_requests (user_id, paiement_id, montant, motif) VALUES (?, ?, ?, ?)',
    [userId, payment.insertId, 100, 'Remboursement après écart d’un centime dans l’écriture']
  );
  const execution = await request(app)
    .put('/api/pro/refunds/' + refund.insertId + '/status')
    .set('Authorization', 'Bearer ' + token)
    .send({ statut: 'rembourse', reference_prestataire: 'ECART-LEDGER-2' });

  assert.equal(execution.status, 409, execution.text);
  assert.equal(execution.body.code, 'ECRITURE_PAIEMENT_NON_REVERSIBLE');
  const [[unchanged]] = await pool.query(
    'SELECT montant_paye FROM factures WHERE id = ? AND user_id = ?',
    [invoiceId, userId]
  );
  assert.equal(Number(unchanged.montant_paye), 1000.8);
});
