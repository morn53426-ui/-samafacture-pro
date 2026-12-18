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

let tenantAId;
let tenantAToken;
let tenantAClientId;
let tenantBId;
let tenantBToken;

async function registerTenant(prefix, name) {
  const response = await request(app)
    .post('/api/auth/register')
    .send({
      nom: name,
      entreprise_nom: name,
      email: emailDeTest(prefix),
      password: 'motdepasse123',
      acceptTerms: true
    });
  assert.equal(response.status, 201, response.text);

  const id = Number(response.body.user.id);
  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [id]);
  return { id, token: response.body.token };
}

before(async () => {
  await setupTestDatabase();

  const tenantA = await registerTenant(
    'refund-tenant-isolation-a',
    'Entreprise A — remboursements'
  );
  tenantAId = tenantA.id;
  tenantAToken = tenantA.token;

  const tenantB = await registerTenant(
    'refund-tenant-isolation-b',
    'Entreprise B — remboursements'
  );
  tenantBId = tenantB.id;
  tenantBToken = tenantB.token;

  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + tenantAToken)
    .send({ nom: 'Client facture entreprise A' });
  assert.equal(client.status, 201, client.text);
  tenantAClientId = Number(client.body.client.id);
});

after(async () => {
  try {
    if (tenantAId) await nettoyerUtilisateur(tenantAId);
    if (tenantBId) await nettoyerUtilisateur(tenantBId);
  } finally {
    await teardownTestEnvironment();
  }
});

test('une entreprise ne peut ni demander ni exécuter le remboursement du paiement d’une autre entreprise', async () => {
  const suffix = Date.now();
  const [invoiceResult] = await pool.query(
    `INSERT INTO factures
      (user_id, client_id, numero, type, date_emission, statut, remise, frais_livraison,
       sous_total, total_tva, total, montant_paye)
     VALUES (?, ?, ?, 'facture', CURDATE(), 'payee', 0, 0, 1000, 0, 1000, 1000)`,
    [tenantAId, tenantAClientId, 'REFUND-TENANT-' + suffix]
  );
  const invoiceId = Number(invoiceResult.insertId);
  let paymentId = null;
  let refundId = null;

  try {
    const [paymentResult] = await pool.query(
      'INSERT INTO paiements (user_id, facture_id, montant, methode) VALUES (?, ?, ?, ?)',
      [tenantAId, invoiceId, 1000, 'Espèces']
    );
    paymentId = Number(paymentResult.insertId);

    const created = await request(app)
      .post('/api/pro/payments/' + paymentId + '/refunds')
      .set('Authorization', 'Bearer ' + tenantAToken)
      .send({ montant: 300, motif: 'Demande légitime de test entreprise A' });
    assert.equal(created.status, 201, created.text);
    refundId = Number(created.body.id);

    // Les identifiants métier d’une autre entreprise doivent rester opaques.
    const foreignRequest = await request(app)
      .post('/api/pro/payments/' + paymentId + '/refunds')
      .set('Authorization', 'Bearer ' + tenantBToken)
      .send({ montant: 300, motif: 'Tentative interentreprises entreprise B' });
    assert.equal(foreignRequest.status, 404, foreignRequest.text);

    const foreignExecution = await request(app)
      .put('/api/pro/refunds/' + refundId + '/status')
      .set('Authorization', 'Bearer ' + tenantBToken)
      .send({
        statut: 'rembourse',
        reference_prestataire: 'FOREIGN-TENANT-REFUND-' + suffix
      });
    assert.equal(foreignExecution.status, 404, foreignExecution.text);

    const [[storedRefund]] = await pool.query(
      'SELECT id, statut, reference_prestataire, traite_le FROM pro_refund_requests WHERE id = ? AND user_id = ?',
      [refundId, tenantAId]
    );
    assert.equal(storedRefund.statut, 'a_traiter');
    assert.equal(storedRefund.reference_prestataire, null);
    assert.equal(storedRefund.traite_le, null);

    const [[foreignRefundCount]] = await pool.query(
      'SELECT COUNT(*) AS total FROM pro_refund_requests WHERE user_id = ? AND paiement_id = ?',
      [tenantBId, paymentId]
    );
    assert.equal(Number(foreignRefundCount.total), 0,
      'l’entreprise B ne doit créer aucune demande liée au paiement de A');

    const [[storedInvoice]] = await pool.query(
      'SELECT montant_paye, statut FROM factures WHERE id = ? AND user_id = ?',
      [invoiceId, tenantAId]
    );
    assert.equal(Number(storedInvoice.montant_paye), 1000);
    assert.equal(storedInvoice.statut, 'payee');

    const [[refundEntryCount]] = await pool.query(
      "SELECT COUNT(*) AS total FROM pro_compta_ecritures WHERE user_id = ? AND source_type = 'remboursement' AND source_id = ?",
      [tenantAId, refundId]
    );
    assert.equal(Number(refundEntryCount.total), 0,
      'une tentative étrangère ne doit déclencher aucune contre-écriture comptable');
  } finally {
    if (refundId) {
      await pool.query(
        'DELETE FROM pro_refund_requests WHERE id = ? AND user_id = ?',
        [refundId, tenantAId]
      );
    }
    if (paymentId) {
      await pool.query(
        'DELETE FROM paiements WHERE id = ? AND user_id = ?',
        [paymentId, tenantAId]
      );
    }
    await pool.query(
      'DELETE FROM factures WHERE id = ? AND user_id = ?',
      [invoiceId, tenantAId]
    );
  }
});
