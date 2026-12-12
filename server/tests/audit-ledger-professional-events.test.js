'use strict';

// Clé réservée aux tests, injectée avant le chargement de l'application.
process.env.AUDIT_LOG_HMAC_KEY = 'test-only-audit-ledger-key-at-least-32-bytes';
process.env.AUDIT_LOG_HMAC_KEY_VERSION = '1';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const {
  app,
  pool,
  setupTestDatabase,
  emailDeTest,
  nettoyerUtilisateur,
  teardownTestEnvironment
} = require('./setup');
const { appendAuditEvent, verifyAuditChain } = require('../utils/audit-ledger');

let accountId;
let token;

before(async () => {
  await setupTestDatabase();
  const email = emailDeTest('audit-professional-events');
  const passwordHash = await bcrypt.hash('motdepasse123', 10);
  const [insert] = await pool.query(
    `INSERT INTO users (nom, email, password_hash, entreprise_nom, plan, trial_status)
     VALUES (?, ?, ?, ?, 'gratuit', 'not_started')`,
    ['Audit professionnel', email, passwordHash, 'Entreprise audit professionnel']
  );
  accountId = Number(insert.insertId);
  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [accountId]);
  const login = await request(app).post('/api/auth/login').send({
    email,
    password: 'motdepasse123'
  });
  assert.equal(login.status, 200, login.text);
  token = login.body.token;
});

test('les cinq opérations professionnelles sont journalisées atomiquement et sans données sensibles', async () => {
  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + token)
    .send({ nom: 'Client audit des opérations professionnelles' });
  assert.equal(client.status, 201, client.text);

  const invoice = await request(app)
    .post('/api/factures')
    .set('Authorization', 'Bearer ' + token)
    .send({
      client_id: client.body.client.id,
      type: 'facture',
      lignes: [{ designation: 'Prestation audit', quantite: 1, prix_unitaire: 10000, tva: 0 }]
    });
  assert.equal(invoice.status, 201, invoice.text);
  const invoiceId = Number(invoice.body.facture.id);

  const createCreditNote = amount => request(app)
    .post('/api/pro/credit-notes')
    .set('Authorization', 'Bearer ' + token)
    .send({ facture_id: invoiceId, montant: amount, motif: 'Motif privé qui ne doit pas être journalisé' });

  const firstNote = await createCreditNote(1200);
  assert.equal(firstNote.status, 201, firstNote.text);
  const validated = await request(app)
    .put('/api/pro/credit-notes/' + firstNote.body.id + '/status')
    .set('Authorization', 'Bearer ' + token)
    .send({ statut: 'valide' });
  assert.equal(validated.status, 200, validated.text);

  const secondNote = await createCreditNote(800);
  assert.equal(secondNote.status, 201, secondNote.text);
  const rejected = await request(app)
    .put('/api/pro/credit-notes/' + secondNote.body.id + '/status')
    .set('Authorization', 'Bearer ' + token)
    .send({ statut: 'rejete' });
  assert.equal(rejected.status, 200, rejected.text);

  const paymentLink = await request(app)
    .post('/api/pro/payment-links')
    .set('Authorization', 'Bearer ' + token)
    .send({ facture_id: invoiceId, montant: 2000 });
  assert.equal(paymentLink.status, 201, paymentLink.text);
  assert.ok(paymentLink.body.url);

  const deposit = await request(app)
    .post('/api/pro/deposits')
    .set('Authorization', 'Bearer ' + token)
    .send({ facture_id: invoiceId, montant: 1500 });
  assert.equal(deposit.status, 201, deposit.text);
  const receivedDeposit = await request(app)
    .post('/api/pro/deposits/' + deposit.body.id + '/receive')
    .set('Authorization', 'Bearer ' + token)
    .send({ methode: 'especes' });
  assert.equal(receivedDeposit.status, 200, receivedDeposit.text);

  const [paymentsForRefund] = await pool.query(
    'SELECT id FROM paiements WHERE user_id = ? AND facture_id = ? ORDER BY id DESC LIMIT 1',
    [accountId, invoiceId]
  );
  assert.equal(paymentsForRefund.length, 1);
  const refundRequest = await request(app)
    .post('/api/pro/payments/' + paymentsForRefund[0].id + '/refunds')
    .set('Authorization', 'Bearer ' + token)
    .send({ montant: 300, motif: 'Motif remboursement privé à ne pas journaliser' });
  assert.equal(refundRequest.status, 201, refundRequest.text);
  const approvedRefund = await request(app)
    .put('/api/pro/refunds/' + refundRequest.body.id + '/status')
    .set('Authorization', 'Bearer ' + token)
    .send({ statut: 'approuve' });
  assert.equal(approvedRefund.status, 200, approvedRefund.text);

  // Le passage à « rembourse » doit être atomique avec la contre-écriture
  // OHADA, la mise à jour du montant encaissé et l'événement HMAC.
  const refundId = Number(refundRequest.body.id);
  const [[invoiceBeforeRefundExecution]] = await pool.query(
    'SELECT montant_paye FROM factures WHERE id = ? AND user_id = ?',
    [invoiceId, accountId]
  );
  const [[refundAuditBefore]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'refund.status_changed' AND entity_id = ?",
    [accountId, String(refundId)]
  );
  const [[refundAccountingBefore]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_compta_ecritures WHERE user_id = ? AND source_type = 'remboursement' AND source_id = ?",
    [accountId, String(refundId)]
  );
  assert.equal(Number(refundAuditBefore.total), 1,
    'la demande approuvée doit avoir exactement un événement de statut');
  assert.equal(Number(refundAccountingBefore.total), 0,
    'aucune contre-écriture ne doit exister avant l’exécution effective');

  const previousKeyring = process.env.AUDIT_LOG_HMAC_KEYRING;
  try {
    process.env.AUDIT_LOG_HMAC_KEYRING = '{invalid-json';
    const failedRefundExecution = await request(app)
      .put('/api/pro/refunds/' + refundId + '/status')
      .set('Authorization', 'Bearer ' + token)
      .send({
        statut: 'rembourse',
        reference_prestataire: 'REFUND-ROLLBACK-TEST-001'
      });
    assert.equal(failedRefundExecution.status, 500, failedRefundExecution.text);
  } finally {
    if (previousKeyring === undefined) delete process.env.AUDIT_LOG_HMAC_KEYRING;
    else process.env.AUDIT_LOG_HMAC_KEYRING = previousKeyring;
  }

  const [[refundAfterHmacFailure]] = await pool.query(
    'SELECT statut, reference_prestataire FROM pro_refund_requests WHERE id = ? AND user_id = ?',
    [refundId, accountId]
  );
  const [[invoiceAfterHmacFailure]] = await pool.query(
    'SELECT montant_paye FROM factures WHERE id = ? AND user_id = ?',
    [invoiceId, accountId]
  );
  const [[refundAuditAfterFailure]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'refund.status_changed' AND entity_id = ?",
    [accountId, String(refundId)]
  );
  const [[refundAccountingAfterFailure]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_compta_ecritures WHERE user_id = ? AND source_type = 'remboursement' AND source_id = ?",
    [accountId, String(refundId)]
  );
  assert.equal(refundAfterHmacFailure.statut, 'approuve');
  assert.equal(refundAfterHmacFailure.reference_prestataire, null);
  assert.equal(Number(invoiceAfterHmacFailure.montant_paye), Number(invoiceBeforeRefundExecution.montant_paye));
  assert.equal(Number(refundAuditAfterFailure.total), 1,
    'aucun événement de remboursement effectif ne doit survivre au rollback');
  assert.equal(Number(refundAccountingAfterFailure.total), 0,
    'la contre-écriture comptable doit être annulée si la signature HMAC échoue');

  const executedRefund = await request(app)
    .put('/api/pro/refunds/' + refundId + '/status')
    .set('Authorization', 'Bearer ' + token)
    .send({
      statut: 'rembourse',
      reference_prestataire: 'REFUND-EXECUTED-TEST-001'
    });
  assert.equal(executedRefund.status, 200, executedRefund.text);
  assert.equal(executedRefund.body.statut, 'rembourse');
  assert.equal(executedRefund.body.solde_facture_ajuste, true);

  const [[refundAfterExecution]] = await pool.query(
    'SELECT statut, reference_prestataire FROM pro_refund_requests WHERE id = ? AND user_id = ?',
    [refundId, accountId]
  );
  const [[invoiceAfterExecution]] = await pool.query(
    'SELECT montant_paye FROM factures WHERE id = ? AND user_id = ?',
    [invoiceId, accountId]
  );
  assert.equal(refundAfterExecution.statut, 'rembourse');
  assert.equal(refundAfterExecution.reference_prestataire, 'REFUND-EXECUTED-TEST-001');
  assert.equal(
    Number(invoiceAfterExecution.montant_paye),
    Math.round((Number(invoiceBeforeRefundExecution.montant_paye) - 300) * 100) / 100
  );

  const [[refundAccountingEntry]] = await pool.query(
    `SELECT e.id, e.total_debit, e.total_credit, j.code AS journal_code
       FROM pro_compta_ecritures e
       JOIN pro_compta_journaux j ON j.id = e.journal_id AND j.user_id = e.user_id
      WHERE e.user_id = ? AND e.source_type = 'remboursement' AND e.source_id = ?
      LIMIT 1`,
    [accountId, String(refundId)]
  );
  assert.ok(refundAccountingEntry, 'une contre-écriture OHADA doit être créée pour le remboursement exécuté');
  assert.equal(Number(refundAccountingEntry.total_debit), 300);
  assert.equal(Number(refundAccountingEntry.total_credit), 300);
  assert.equal(refundAccountingEntry.journal_code, 'CA');
  const [refundAccountingLines] = await pool.query(
    `SELECT c.code, l.debit, l.credit
       FROM pro_compta_lignes l
       JOIN pro_compta_comptes c ON c.id = l.compte_id AND c.user_id = l.user_id
      WHERE l.user_id = ? AND l.ecriture_id = ?
      ORDER BY l.id`,
    [accountId, refundAccountingEntry.id]
  );
  assert.deepEqual(refundAccountingLines.map(line => line.code), ['411', '571']);
  assert.equal(Number(refundAccountingLines[0].debit), 300);
  assert.equal(Number(refundAccountingLines[0].credit), 0);
  assert.equal(Number(refundAccountingLines[1].debit), 0);
  assert.equal(Number(refundAccountingLines[1].credit), 300);

  const cashRegister = await request(app)
    .post('/api/pro/cash/registers')
    .set('Authorization', 'Bearer ' + token)
    .send({ nom: 'Caisse audit', solde_initial: 1000 });
  assert.equal(cashRegister.status, 201, cashRegister.text);

  const cashOperation = await request(app)
    .post('/api/pro/cash/registers/' + cashRegister.body.id + '/operations')
    .set('Authorization', 'Bearer ' + token)
    .send({
      type: 'sortie',
      montant: 250,
      motif: 'Motif caisse privé',
      reference: 'REFERENCE-CAISSE-PRIVEE'
    });
  assert.equal(cashOperation.status, 201, cashOperation.text);

  const eventTypes = [
    'credit_note.created',
    'credit_note.status_changed',
    'credit_note.created',
    'credit_note.status_changed',
    'payment_link.created',
    'deposit.created',
    'deposit.received',
    'refund.requested',
    'refund.status_changed',
    'refund.status_changed',
    'cash_register.created',
    'cash_operation.created'
  ];
  const [events] = await pool.query(
    `SELECT id, event_type, entity_id, outcome, metadata_json
       FROM pro_audit_events
      WHERE tenant_scope_id = ? AND event_type IN (${eventTypes.map(() => '?').join(', ')})
      ORDER BY chain_sequence`,
    [accountId, ...eventTypes]
  );
  assert.deepEqual(events.map(row => row.event_type), eventTypes);
  assert.deepEqual(events.map(row => row.outcome), [
    'success', 'success', 'success', 'denied', 'success',
    'success', 'success', 'pending', 'success', 'success', 'success', 'success'
  ]);

  const metadata = events.map(row => typeof row.metadata_json === 'string'
    ? JSON.parse(row.metadata_json)
    : row.metadata_json);
  assert.equal(Number(metadata[0].invoice_id), invoiceId);
  assert.equal(Number(metadata[0].amount), 1200);
  assert.equal(metadata[1].status, 'valide');
  assert.equal(metadata[3].status, 'rejete');
  assert.equal(Number(metadata[4].amount), 2000);
  assert.equal(Number(metadata[5].amount), 1500);
  assert.equal(Number(metadata[6].amount), 1500);
  assert.equal(Number(metadata[7].amount), 300);
  assert.equal(metadata[8].status, 'approuve');
  assert.equal(metadata[9].status, 'rembourse');
  assert.equal(Number(metadata[9].amount), 300);
  assert.equal(metadata[10].name, 'Caisse audit');
  assert.equal(Number(metadata[11].amount), 250);

  const serializedMetadata = JSON.stringify(metadata);
  assert.doesNotMatch(serializedMetadata, /Motif privé|Motif remboursement privé|REFERENCE-CAISSE-PRIVEE|paiement\.html\?token=/i);
  assert.doesNotMatch(serializedMetadata, /[a-f0-9]{64}/i,
    'les tokens et hashes de lien ne doivent pas être copiés dans les métadonnées métier');

  const list = await request(app)
    .get('/api/pro/audit-events?event_type=credit_note.created&limit=10')
    .set('Authorization', 'Bearer ' + token);
  assert.equal(list.status, 200, list.text);
  assert.equal(list.body.pagination.total, 2);

  const integrity = await verifyAuditChain(accountId);
  assert.equal(integrity.valid, true, JSON.stringify(integrity));
  assert.ok(integrity.checked >= eventTypes.length);

  const pdfExport = await request(app)
    .get('/api/pro/audit-events/export.pdf?limit=10')
    .set('Authorization', 'Bearer ' + token)
    .buffer(true)
    .parse((res, callback) => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => callback(null, Buffer.concat(chunks)));
    });
  assert.equal(pdfExport.status, 200, pdfExport.text);
  assert.match(pdfExport.headers['content-type'] || '', /application\/pdf/i);
  assert.equal(pdfExport.body.slice(0, 5).toString('latin1'), '%PDF-');

  await assert.rejects(
    () => pool.query('UPDATE pro_audit_events SET outcome = ? WHERE id = ?', ['failure', events[0].id]),
    err => /append-only/i.test(String(err.sqlMessage || err.message))
  );
  await assert.rejects(
    () => pool.query('DELETE FROM pro_audit_events WHERE id = ?', [events[0].id]),
    err => /append-only/i.test(String(err.sqlMessage || err.message))
  );
});

test('un rollback métier annule aussi l’événement d’audit append-only', async () => {
  const conn = await pool.getConnection();
  let eventId;
  try {
    await conn.beginTransaction();
    const inserted = await appendAuditEvent({
      tenantId: accountId,
      actorUserId: accountId,
      eventType: 'audit.test.rollback',
      category: 'security',
      metadata: { should_rollback: true }
    }, conn);
    eventId = inserted.id;
    await conn.rollback();
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
  const [rows] = await pool.query('SELECT id FROM pro_audit_events WHERE id = ?', [eventId]);
  assert.equal(rows.length, 0);
  const integrity = await verifyAuditChain(accountId);
  assert.equal(integrity.valid, true, JSON.stringify(integrity));
});


test('les commandes et bons de livraison alimentent le registre signé', async () => {
  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + token)
    .send({ nom: 'Client audit commande et livraison' });
  assert.equal(client.status, 201, client.text);

  const order = await request(app)
    .post('/api/pro/orders')
    .set('Authorization', 'Bearer ' + token)
    .send({
      client_id: client.body.client.id,
      date_commande: '2026-12-11',
      lignes: [{ designation: 'Prestation livraison', quantite: 2, prix_unitaire: 5000 }]
    });
  assert.equal(order.status, 201, order.text);

  const [orderRows] = await pool.query(
    'SELECT numero, statut, total, devise FROM pro_commandes WHERE id = ? AND user_id = ?',
    [order.body.id, accountId]
  );
  assert.equal(orderRows.length, 1);
  assert.equal(orderRows[0].statut, 'confirmee');

  const status = await request(app)
    .put('/api/pro/orders/' + order.body.id + '/status')
    .set('Authorization', 'Bearer ' + token)
    .send({ statut: 'livree' });
  assert.equal(status.status, 200, status.text);

  const delivery = await request(app)
    .post('/api/pro/orders/' + order.body.id + '/delivery-note')
    .set('Authorization', 'Bearer ' + token)
    .send({ date_livraison: '2026-12-11', notes: 'Note privée hors métadonnées' });
  assert.equal(delivery.status, 201, delivery.text);

  const [events] = await pool.query(
    'SELECT event_type, entity_id, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type IN (?, ?, ?) ORDER BY chain_sequence',
    [accountId, 'order.created', 'order.status_changed', 'delivery_note.created']
  );
  assert.deepEqual(events.map(row => row.event_type), [
    'order.created', 'order.status_changed', 'order.status_changed', 'delivery_note.created'
  ]);
  assert.equal(Number(events[0].entity_id), Number(order.body.id));
  assert.equal(Number(events[1].entity_id), Number(order.body.id));
  assert.equal(Number(events[2].entity_id), Number(order.body.id));
  assert.equal(Number(events[3].entity_id), Number(delivery.body.id));

  const metadata = events.map(row => typeof row.metadata_json === 'string'
    ? JSON.parse(row.metadata_json)
    : row.metadata_json);
  assert.equal(metadata[0].order_number, orderRows[0].numero);
  assert.equal(Number(metadata[0].total), Number(orderRows[0].total));
  assert.equal(metadata[1].previous_status, 'confirmee');
  assert.equal(metadata[1].new_status, 'livree');
  assert.equal(metadata[2].order_number, orderRows[0].numero);
  assert.equal(metadata[2].previous_status, 'livree');
  assert.equal(metadata[2].new_status, 'preparee');
  assert.equal(metadata[3].order_number, orderRows[0].numero);
  assert.ok(metadata[3].delivery_note_number);

  const [[orderAfterDelivery]] = await pool.query(
    'SELECT statut FROM pro_commandes WHERE id = ? AND user_id = ?',
    [order.body.id, accountId]
  );
  assert.equal(orderAfterDelivery.statut, 'preparee');
  assert.doesNotMatch(JSON.stringify(metadata), /Note privée hors métadonnées/i);

  const integrity = await verifyAuditChain(accountId);
  assert.equal(integrity.valid, true, JSON.stringify(integrity));
});

test('une erreur de signature annule les commandes, transitions et livraisons', async () => {
  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + token)
    .send({ nom: 'Client rollback audit ledger' });
  assert.equal(client.status, 201, client.text);

  const previousKeyring = process.env.AUDIT_LOG_HMAC_KEYRING;
  const invalidKeyring = '{';
  const marker = 'audit-ledger-rollback-' + Date.now();
  try {
    process.env.AUDIT_LOG_HMAC_KEYRING = invalidKeyring;
    const failedOrder = await request(app)
      .post('/api/pro/orders')
      .set('Authorization', 'Bearer ' + token)
      .send({
        client_id: client.body.client.id,
        notes: marker,
        lignes: [{ designation: 'Commande qui doit être annulée', quantite: 1, prix_unitaire: 2500 }]
      });
    assert.equal(failedOrder.status, 500, failedOrder.text);
    const [rolledBackOrders] = await pool.query(
      'SELECT id FROM pro_commandes WHERE user_id = ? AND notes = ?',
      [accountId, marker]
    );
    assert.equal(rolledBackOrders.length, 0);

    process.env.AUDIT_LOG_HMAC_KEYRING = previousKeyring || '{}';
    const order = await request(app)
      .post('/api/pro/orders')
      .set('Authorization', 'Bearer ' + token)
      .send({
        client_id: client.body.client.id,
        lignes: [{ designation: 'Commande de contrôle', quantite: 1, prix_unitaire: 2500 }]
      });
    assert.equal(order.status, 201, order.text);

    process.env.AUDIT_LOG_HMAC_KEYRING = invalidKeyring;
    const failedStatus = await request(app)
      .put('/api/pro/orders/' + order.body.id + '/status')
      .set('Authorization', 'Bearer ' + token)
      .send({ statut: 'livree' });
    assert.equal(failedStatus.status, 500, failedStatus.text);
    const [[statusAfterFailure]] = await pool.query(
      'SELECT statut FROM pro_commandes WHERE id = ? AND user_id = ?',
      [order.body.id, accountId]
    );
    assert.equal(statusAfterFailure.statut, 'confirmee');

    const failedDelivery = await request(app)
      .post('/api/pro/orders/' + order.body.id + '/delivery-note')
      .set('Authorization', 'Bearer ' + token)
      .send({ date_livraison: '2026-12-11' });
    assert.equal(failedDelivery.status, 500, failedDelivery.text);
    const [[deliveryCount]] = await pool.query(
      'SELECT COUNT(*) AS total FROM pro_bons_livraison WHERE commande_id = ? AND user_id = ?',
      [order.body.id, accountId]
    );
    const [[finalOrderStatus]] = await pool.query(
      'SELECT statut FROM pro_commandes WHERE id = ? AND user_id = ?',
      [order.body.id, accountId]
    );
    assert.equal(Number(deliveryCount.total), 0);
    assert.equal(finalOrderStatus.statut, 'confirmee');
    const [[rollbackAuditCount]] = await pool.query(
      'SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND entity_id = ? AND event_type IN (?, ?)',
      [accountId, String(order.body.id), 'order.status_changed', 'delivery_note.created']
    );
    assert.equal(Number(rollbackAuditCount.total), 0, 'la transition et le bon doivent être absents du registre après rollback');
  } finally {
    if (previousKeyring === undefined) delete process.env.AUDIT_LOG_HMAC_KEYRING;
    else process.env.AUDIT_LOG_HMAC_KEYRING = previousKeyring;
  }
});

after(async () => {
  try {
    if (accountId) {
      // Les avoirs référencent les factures avec ON DELETE RESTRICT :
      // les supprimer explicitement avant le nettoyage en cascade de l’utilisateur.
      await pool.query('DELETE FROM pro_bons_livraison WHERE user_id = ?', [accountId]);
      await pool.query('DELETE FROM pro_commandes WHERE user_id = ?', [accountId]);
      await pool.query('DELETE FROM pro_avoirs WHERE user_id = ?', [accountId]);
      await pool.query('DELETE FROM pro_acomptes WHERE user_id = ?', [accountId]);
      await nettoyerUtilisateur(accountId);
    }
  } finally {
    // Même si une contrainte FK bloque le nettoyage métier, fermer les ressources
    // du worker node --test pour ne pas transformer une erreur SQL en timeout global.
    await teardownTestEnvironment();
  }
});
