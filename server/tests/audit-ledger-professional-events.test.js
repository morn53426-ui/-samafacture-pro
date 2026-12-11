'use strict';

process.env.DATA_ENCRYPTION_KEY = process.env.DATA_ENCRYPTION_KEY || 'test-only-merchant-encryption-key-not-for-production';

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
    'success', 'success', 'pending', 'success', 'success', 'success'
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
  assert.equal(metadata[9].name, 'Caisse audit');
  assert.equal(Number(metadata[10].amount), 250);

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


test('prestataires marchands et cycle achats : événements HMAC atomiques, minimisés et idempotents', async () => {
  const gatewaySecrets = {
    api_key: 'wave-api-key-test-never-store-in-audit',
    signing_secret: 'wave-signing-secret-test-never-store'
  };
  const configuredGateway = await request(app)
    .put('/api/pro/payment-gateways/wave')
    .set('Authorization', 'Bearer ' + token)
    .send(gatewaySecrets);
  assert.equal(configuredGateway.status, 200, configuredGateway.text);
  assert.equal(configuredGateway.body.credentials_masked, true);

  const [[gatewayRow]] = await pool.query(
    'SELECT credentials_enc, mode, actif FROM pro_payment_gateways WHERE user_id = ? AND fournisseur = ?',
    [accountId, 'wave']
  );
  assert.ok(gatewayRow);
  assert.equal(gatewayRow.actif, 1);
  assert.equal(gatewayRow.mode, 'live');
  assert.doesNotMatch(gatewayRow.credentials_enc, /wave-api-key-test|wave-signing-secret-test/);

  const supplier = await request(app)
    .post('/api/pro/suppliers')
    .set('Authorization', 'Bearer ' + token)
    .send({
      nom: 'Fournisseur audit achats',
      email: 'supplier-private@example.test',
      telephone: '+221770000000',
      adresse: 'Adresse privée test',
      ninea: 'NINEA-PRIVE-TEST',
      notes: 'Note fournisseur qui ne doit pas être auditée'
    });
  assert.equal(supplier.status, 201, supplier.text);

  const supplierUpdate = await request(app)
    .put('/api/pro/suppliers/' + supplier.body.id)
    .set('Authorization', 'Bearer ' + token)
    .send({
      nom: 'Fournisseur audit achats modifié',
      email: 'updated-private@example.test',
      telephone: '+221771111111',
      adresse: 'Nouvelle adresse privée',
      ninea: 'NINEA-MODIFIE',
      notes: 'Autre note privée',
      actif: true
    });
  assert.equal(supplierUpdate.status, 200, supplierUpdate.text);

  const product = await request(app)
    .post('/api/produits')
    .set('Authorization', 'Bearer ' + token)
    .send({ nom: 'Produit réception audit', prix_ht: 1000, prix_achat: 600, tva: 18, stock: 0 });
  assert.equal(product.status, 201, product.text);

  const createOrder = async designation => request(app)
    .post('/api/pro/purchase-orders')
    .set('Authorization', 'Bearer ' + token)
    .send({
      fournisseur_id: supplier.body.id,
      date_commande: '2026-12-11',
      notes: 'Note commande privée non auditée',
      lignes: [{ designation, quantite: 2, prix_unitaire: 600, tva: 18 }]
    });

  const order = await createOrder('Produit réception audit');
  assert.equal(order.status, 201, order.text);
  const [[orderLine]] = await pool.query(
    'SELECT id FROM pro_commandes_fournisseurs_lignes WHERE commande_id = ? AND user_id = ?',
    [order.body.id, accountId]
  );
  assert.ok(orderLine);

  const linkProduct = await request(app)
    .put('/api/pro/purchase-orders/' + order.body.id + '/lines/' + orderLine.id + '/product')
    .set('Authorization', 'Bearer ' + token)
    .send({ produit_id: product.body.produit.id });
  assert.equal(linkProduct.status, 200, linkProduct.text);

  const operationId = 'audit-receipt-operation-001';
  const receive = await request(app)
    .post('/api/pro/purchase-orders/' + order.body.id + '/receive')
    .set('Authorization', 'Bearer ' + token)
    .send({ operation_id: operationId, lignes: [{ ligne_id: orderLine.id, quantite: 2 }] });
  assert.equal(receive.status, 201, receive.text);
  assert.equal(receive.body.repeated, false);

  const receiveReplay = await request(app)
    .post('/api/pro/purchase-orders/' + order.body.id + '/receive')
    .set('Authorization', 'Bearer ' + token)
    .send({ operation_id: operationId, lignes: [{ ligne_id: orderLine.id, quantite: 2 }] });
  assert.equal(receiveReplay.status, 200, receiveReplay.text);
  assert.equal(receiveReplay.body.repeated, true);

  const orderToCancel = await createOrder('Commande achat à annuler');
  assert.equal(orderToCancel.status, 201, orderToCancel.text);
  const cancelled = await request(app)
    .post('/api/pro/purchase-orders/' + orderToCancel.body.id + '/cancel')
    .set('Authorization', 'Bearer ' + token);
  assert.equal(cancelled.status, 200, cancelled.text);
  assert.equal(cancelled.body.statut, 'annulee');

  const expectedTypes = [
    'payment_gateway.configured',
    'supplier.created',
    'supplier.updated',
    'purchase_order.created',
    'purchase_order.line_product_linked',
    'purchase.receipt_recorded',
    'purchase_order.created',
    'purchase_order.cancelled'
  ];
  const [events] = await pool.query(
    `SELECT event_type, entity_type, entity_id, metadata_json
       FROM pro_audit_events
      WHERE tenant_scope_id = ? AND event_type IN (${expectedTypes.map(() => '?').join(',')})
      ORDER BY chain_sequence`,
    [accountId, ...expectedTypes]
  );
  assert.deepEqual(events.map(row => row.event_type), expectedTypes);
  const metadata = events.map(row => typeof row.metadata_json === 'string'
    ? JSON.parse(row.metadata_json)
    : row.metadata_json);
  assert.equal(metadata[0].provider, 'wave');
  assert.deepEqual(metadata[0].credential_fields_updated.sort(), ['api_key', 'signing_secret']);
  assert.deepEqual(metadata[1].fields_present.sort(), ['adresse', 'email', 'ninea', 'nom', 'notes', 'telephone']);
  assert.deepEqual(metadata[2].fields_updated.sort(), ['actif', 'adresse', 'email', 'ninea', 'nom', 'notes', 'telephone']);
  assert.equal(Number(metadata[3].supplier_id), Number(supplier.body.id));
  assert.equal(Number(metadata[3].line_count), 1);
  assert.equal(Number(metadata[4].product_id), Number(product.body.produit.id));
  assert.equal(Number(metadata[5].total_quantity), 2);
  assert.equal(metadata[5].resulting_order_status, 'recue');
  assert.equal(metadata[7].previous_status, 'confirmee');

  const serializedMetadata = JSON.stringify(metadata);
  assert.doesNotMatch(serializedMetadata, /wave-api-key-test|wave-signing-secret-test|supplier-private@example|updated-private@example|NINEA-PRIVE-TEST|NINEA-MODIFIE|Note fournisseur|Note commande privée|Adresse privée test|Nouvelle adresse privée/i,
    'les secrets marchands, coordonnées et notes libres ne doivent pas figurer dans le registre');
  const [[receiptEventCount]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'purchase.receipt_recorded' AND entity_id = ?",
    [accountId, String(receive.body.reception_id)]
  );
  assert.equal(Number(receiptEventCount.total), 1, 'une réception rejouée ne doit pas créer une seconde preuve');
  assert.equal((await verifyAuditChain(accountId)).valid, true);
});


test('catalogue produits et stocks : preuves HMAC atomiques, minimisées et idempotentes', async () => {
  const [[auditHeadBefore]] = await pool.query(
    'SELECT COALESCE(MAX(chain_sequence), 0) AS last_sequence FROM pro_audit_events WHERE tenant_scope_id = ?',
    [accountId]
  );
  const sequenceBefore = Number(auditHeadBefore.last_sequence);

  const warehousesResponse = await request(app)
    .get('/api/pro/warehouses')
    .set('Authorization', 'Bearer ' + token);
  assert.equal(warehousesResponse.status, 200, warehousesResponse.text);
  const mainWarehouse = warehousesResponse.body.entrepots.find(row => row.code === 'PRINCIPAL');
  assert.ok(mainWarehouse, 'l’entrepôt principal doit être initialisé');
  const secondaryWarehouseResponse = await request(app)
    .post('/api/pro/warehouses')
    .set('Authorization', 'Bearer ' + token)
    .send({ code: 'AUDIT-SEC', nom: 'Entrepôt privé secondaire', adresse: 'Adresse entrepôt privée' });
  assert.equal(secondaryWarehouseResponse.status, 201, secondaryWarehouseResponse.text);

  const productBody = {
    nom: 'Produit privé audit catalogue',
    type_catalogue: 'produit',
    reference: 'REF-PRIVEE-CATALOGUE',
    prix_ht: 1200,
    prix_achat: 500,
    tva: 18,
    stock: 5,
    stock_minimum: 1,
    categorie: 'Catégorie privée',
    description: 'Description privée à ne pas recopier dans le registre'
  };
  const idempotencyKey = 'catalogue-audit-20261211-01';
  const created = await request(app)
    .post('/api/produits')
    .set('Authorization', 'Bearer ' + token)
    .set('Idempotency-Key', idempotencyKey)
    .send(productBody);
  assert.equal(created.status, 201, created.text);
  const productId = Number(created.body.produit.id);
  assert.ok(productId > 0);

  const replay = await request(app)
    .post('/api/produits')
    .set('Authorization', 'Bearer ' + token)
    .set('Idempotency-Key', idempotencyKey)
    .send(productBody);
  assert.equal(replay.status, 201, replay.text);
  assert.equal(replay.headers['idempotent-replay'], 'true');
  assert.equal(Number(replay.body.produit.id), productId);

  const adjustment = await request(app)
    .post('/api/pro/inventory/adjustments')
    .set('Authorization', 'Bearer ' + token)
    .send({
      produit_id: productId,
      entrepot_id: mainWarehouse.id,
      quantite: 2,
      motif: 'Motif privé de régularisation'
    });
  assert.equal(adjustment.status, 200, adjustment.text);
  assert.equal(Number(adjustment.body.stock_entrepot), 7);

  const transfer = await request(app)
    .post('/api/pro/inventory/transfers')
    .set('Authorization', 'Bearer ' + token)
    .send({
      produit_id: productId,
      entrepot_source_id: mainWarehouse.id,
      entrepot_destination_id: secondaryWarehouseResponse.body.id,
      quantite: 3
    });
  assert.equal(transfer.status, 200, transfer.text);
  assert.ok(transfer.body.reference);

  const updated = await request(app)
    .put('/api/produits/' + productId)
    .set('Authorization', 'Bearer ' + token)
    .send({ nom: 'Produit privé audit modifié', prix_ht: 1500, stock: 9 });
  assert.equal(updated.status, 200, updated.text);
  assert.equal(Number(updated.body.produit.stock), 9);

  const disposable = await request(app)
    .post('/api/produits')
    .set('Authorization', 'Bearer ' + token)
    .send({ nom: 'Produit privé supprimable', type_catalogue: 'produit', stock: 0 });
  assert.equal(disposable.status, 201, disposable.text);
  const deleted = await request(app)
    .delete('/api/produits/' + disposable.body.produit.id)
    .set('Authorization', 'Bearer ' + token);
  assert.equal(deleted.status, 200, deleted.text);

  const expectedTypes = [
    'product.created',
    'stock.adjustment_recorded',
    'stock.transferred',
    'product.updated',
    'stock.catalogue_adjusted',
    'product.created',
    'product.deleted'
  ];
  const [events] = await pool.query(
    `SELECT event_type, entity_id, metadata_json
       FROM pro_audit_events
      WHERE tenant_scope_id = ? AND chain_sequence > ? AND event_type IN (${expectedTypes.map(() => '?').join(', ')})
      ORDER BY chain_sequence`,
    [accountId, sequenceBefore, ...expectedTypes]
  );
  assert.deepEqual(events.map(row => row.event_type), expectedTypes);
  assert.equal(Number(events[0].entity_id), productId);
  assert.equal(Number(events[1].entity_id) > 0, true);
  assert.equal(events[2].entity_id, transfer.body.reference);
  assert.equal(Number(events[3].entity_id), productId);
  assert.equal(Number(events[4].entity_id), productId);
  assert.equal(Number(events[5].entity_id), Number(disposable.body.produit.id));
  assert.equal(Number(events[6].entity_id), Number(disposable.body.produit.id));

  const metadata = events.map(row => typeof row.metadata_json === 'string'
    ? JSON.parse(row.metadata_json)
    : row.metadata_json);
  assert.ok(metadata[0].fields_present.includes('description'));
  assert.equal(metadata[0].catalogue_type, 'produit');
  assert.equal(Number(metadata[0].initial_stock_quantity), 5);
  assert.equal(Number(metadata[1].quantity_before), 5);
  assert.equal(Number(metadata[1].quantity_delta), 2);
  assert.equal(Number(metadata[1].quantity_after), 7);
  assert.equal(Number(metadata[2].quantity), 3);
  assert.equal(Number(metadata[2].source_quantity_before), 7);
  assert.equal(Number(metadata[2].source_quantity_after), 4);
  assert.equal(Number(metadata[2].target_quantity_before), 0);
  assert.equal(Number(metadata[2].target_quantity_after), 3);
  assert.equal(Number(metadata[3].resulting_stock_quantity), 9);
  assert.ok(metadata[3].fields_updated.includes('prix_ht'));
  assert.equal(Number(metadata[4].quantity_delta), 2);
  assert.equal(Number(metadata[4].resulting_stock_quantity), 9);
  assert.equal(metadata[6].stock_managed, true);

  const [createdCount] = await pool.query(
    "SELECT COUNT(*) AS total FROM produits WHERE user_id = ? AND reference = ?",
    [accountId, productBody.reference]
  );
  assert.equal(Number(createdCount[0].total), 1, 'le rejeu idempotent ne doit pas créer un deuxième produit');
  const serializedMetadata = JSON.stringify(metadata);
  assert.doesNotMatch(serializedMetadata, /Produit privé|REF-PRIVEE-CATALOGUE|Catégorie privée|Description privée|Motif privé|Entrepôt privé|Adresse entrepôt privée/i,
    'les noms, références, descriptions, motifs et adresses ne doivent pas être copiés dans les métadonnées HMAC');
  assert.equal((await verifyAuditChain(accountId)).valid, true);

  // Une erreur de signature doit annuler les mouvements de stock et les modifications catalogue.
  const previousKeyring = process.env.AUDIT_LOG_HMAC_KEYRING;
  const invalidKeyring = '{';
  try {
    process.env.AUDIT_LOG_HMAC_KEYRING = invalidKeyring;

    const failedAdjustment = await request(app)
      .post('/api/pro/inventory/adjustments')
      .set('Authorization', 'Bearer ' + token)
      .send({ produit_id: productId, entrepot_id: mainWarehouse.id, quantite: 1, motif: 'Rollback ajustement privé' });
    assert.equal(failedAdjustment.status, 500, failedAdjustment.text);

    const failedTransfer = await request(app)
      .post('/api/pro/inventory/transfers')
      .set('Authorization', 'Bearer ' + token)
      .send({
        produit_id: productId,
        entrepot_source_id: mainWarehouse.id,
        entrepot_destination_id: secondaryWarehouseResponse.body.id,
        quantite: 1
      });
    assert.equal(failedTransfer.status, 500, failedTransfer.text);

    const failedUpdate = await request(app)
      .put('/api/produits/' + productId)
      .set('Authorization', 'Bearer ' + token)
      .send({ nom: 'Modification qui doit être annulée' });
    assert.equal(failedUpdate.status, 500, failedUpdate.text);

    const failedCreateKey = 'catalogue-audit-rollback-20261211';
    const failedCreate = await request(app)
      .post('/api/produits')
      .set('Authorization', 'Bearer ' + token)
      .set('Idempotency-Key', failedCreateKey)
      .send({ nom: 'Produit création rollback', type_catalogue: 'produit', stock: 0 });
    assert.equal(failedCreate.status, 500, failedCreate.text);

    const [[stockState]] = await pool.query(
      'SELECT p.stock, p.nom, SUM(CASE WHEN s.entrepot_id = ? THEN s.quantite ELSE 0 END) AS source_stock, SUM(CASE WHEN s.entrepot_id = ? THEN s.quantite ELSE 0 END) AS target_stock FROM produits p LEFT JOIN pro_stocks_entrepots s ON s.user_id = p.user_id AND s.produit_id = p.id WHERE p.id = ? AND p.user_id = ? GROUP BY p.id',
      [mainWarehouse.id, secondaryWarehouseResponse.body.id, productId, accountId]
    );
    assert.equal(Number(stockState.stock), 9);
    assert.equal(Number(stockState.source_stock), 6);
    assert.equal(Number(stockState.target_stock), 3);
    assert.equal(stockState.nom, 'Produit privé audit modifié');

    const [[failedProductCount]] = await pool.query(
      'SELECT COUNT(*) AS total FROM produits WHERE user_id = ? AND nom = ?',
      [accountId, 'Produit création rollback']
    );
    assert.equal(Number(failedProductCount.total), 0);

    const [[failedReceiptCount]] = await pool.query(
      'SELECT COUNT(*) AS total FROM idempotency_receipts WHERE user_id = ? AND scope = ? AND idempotency_key = ?',
      [accountId, 'produits', failedCreateKey]
    );
    assert.equal(Number(failedReceiptCount.total), 0, 'le reçu idempotence et le produit doivent être annulés ensemble');

    // Les échecs ci-dessus sont provoqués en injectant un keyring JSON invalide.
    // Restaurer la configuration avant de vérifier la chaîne : le vérificateur
    // doit contrôler les signatures, pas échouer sur la clé volontairement cassée.
    if (previousKeyring === undefined) delete process.env.AUDIT_LOG_HMAC_KEYRING;
    else process.env.AUDIT_LOG_HMAC_KEYRING = previousKeyring;
    const integrityAfterRollback = await verifyAuditChain(accountId);
    assert.equal(integrityAfterRollback.valid, true, JSON.stringify(integrityAfterRollback));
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
