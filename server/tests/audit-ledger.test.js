'use strict';

process.env.AUDIT_LOG_HMAC_KEY = process.env.AUDIT_LOG_HMAC_KEY || 'test-only-audit-ledger-key-at-least-32-bytes';
process.env.AUDIT_LOG_HMAC_KEY_VERSION = process.env.AUDIT_LOG_HMAC_KEY_VERSION || '1';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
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
const { genererFactureDepuisModele } = require('../routes/factures-recurrentes');
const abonnementRoutes = require('../routes/abonnement');
const paymentWebhookRoutes = require('../routes/payment-webhooks');

let ownerA;
let ownerB;
let memberA;
let ownerAToken;
let ownerBToken;
let ownerBEmail;
let memberAToken;
let firstEventId;
const createdUsers = [];

async function createAccount(prefix) {
  // Fixtures neutres : les tests de migration vérifient l'absence d'essais
  // rétroactifs dans toute la base. Ne pas créer ici d'essai public de 15 jours.
  const email = emailDeTest(prefix);
  const passwordHash = await bcrypt.hash('motdepasse123', 10);
  const [insert] = await pool.query(
    `INSERT INTO users (nom, email, password_hash, entreprise_nom, plan, trial_status)
     VALUES (?, ?, ?, ?, 'gratuit', 'not_started')`,
    ['Audit test', email, passwordHash, 'Entreprise audit ' + prefix]
  );
  const id = Number(insert.insertId);
  createdUsers.push(id);

  const login = await request(app).post('/api/auth/login').send({
    email,
    password: 'motdepasse123'
  });
  assert.equal(login.status, 200, login.text);
  return { id, token: login.body.token, email };
}

before(async () => {
  await setupTestDatabase();
  const a = await createAccount('audit-ledger-owner-a');
  const b = await createAccount('audit-ledger-owner-b');
  const member = await createAccount('audit-ledger-member-a');
  ownerA = a.id;
  ownerAToken = a.token;
  ownerB = b.id;
  ownerBToken = b.token;
  ownerBEmail = b.email;
  memberA = member.id;
  memberAToken = member.token;

  await pool.query(
    'INSERT INTO pro_team_members (owner_user_id, member_user_id, role, permissions_json, active) VALUES (?, ?, ?, ?, 1)',
    [ownerA, memberA, 'lecture_seule', JSON.stringify(['clients.read'])]
  );
});

test('migration v26 : tables d’audit signées, triggers immuables et absence de FK vers users', async () => {
  const [tables] = await pool.query(
    `SELECT TABLE_NAME FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME IN ('pro_audit_events', 'pro_audit_chain_heads')`
  );
  assert.deepEqual(tables.map(row => row.TABLE_NAME).sort(), ['pro_audit_chain_heads', 'pro_audit_events']);

  const [triggers] = await pool.query(
    `SELECT TRIGGER_NAME FROM information_schema.TRIGGERS
     WHERE TRIGGER_SCHEMA = DATABASE()
       AND TRIGGER_NAME IN ('trg_pro_audit_events_block_update', 'trg_pro_audit_events_block_delete')`
  );
  assert.deepEqual(triggers.map(row => row.TRIGGER_NAME).sort(), [
    'trg_pro_audit_events_block_delete',
    'trg_pro_audit_events_block_update'
  ]);

  const [foreignKeys] = await pool.query(
    `SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pro_audit_events'
       AND REFERENCED_TABLE_NAME IS NOT NULL`
  );
  assert.equal(foreignKeys.length, 0, 'le cycle de vie d’un compte ne doit pas supprimer ses preuves d’audit');
});

test('journal signé : redaction des secrets, concurrence et intégrité de la chaîne', async () => {
  const pendingConnection = await pool.getConnection();
  let rolledBackId;
  try {
    await pendingConnection.beginTransaction();
    const pending = await appendAuditEvent({
      tenantId: ownerA,
      actorUserId: ownerA,
      eventType: 'audit.test.rolled_back',
      category: 'security',
      metadata: { transaction: 'rollback' }
    }, pendingConnection);
    rolledBackId = pending.id;
    await pendingConnection.rollback();
  } finally {
    pendingConnection.release();
  }
  const [rolledBackRows] = await pool.query('SELECT id FROM pro_audit_events WHERE id = ?', [rolledBackId]);
  assert.equal(rolledBackRows.length, 0, 'un rollback métier doit aussi annuler son événement d’audit');

  const first = await appendAuditEvent({
    tenantId: ownerA,
    actorUserId: ownerA,
    eventType: 'audit.test.created',
    category: 'security',
    severity: 'info',
    entityType: 'invoice',
    entityId: 'INV-AUDIT-1',
    metadata: {
      invoice_id: 42,
      password: 'ne-doit-pas-etre-stocke',
      apiKey: 'ne-doit-pas-etre-stocke',
      email: 'personne@example.test',
      iban: 'SN00TEST123456789',
      bearer_note: 'Bearer secret-value-ne-doit-pas-etre-stocke',
      reference: 'opération de test'
    }
  });
  firstEventId = first.id;

  const concurrent = await Promise.all(Array.from({ length: 6 }, (_, index) =>
    appendAuditEvent({
      tenantId: ownerA,
      actorUserId: ownerA,
      eventType: 'audit.test.concurrent',
      category: 'security',
      metadata: { index }
    })
  ));
  const sequences = [first.sequence, ...concurrent.map(item => item.sequence)].sort((a, b) => a - b);
  assert.deepEqual(sequences, [2, 3, 4, 5, 6, 7, 8], 'les écritures concurrentes doivent recevoir une séquence continue après l’événement d’inscription');

  const [storedRows] = await pool.query(
    'SELECT metadata_json FROM pro_audit_events WHERE id = ? AND tenant_scope_id = ?',
    [first.id, ownerA]
  );
  const metadata = typeof storedRows[0].metadata_json === 'string'
    ? JSON.parse(storedRows[0].metadata_json)
    : storedRows[0].metadata_json;
  assert.equal(metadata.password, '[REDACTED]');
  assert.equal(metadata.apiKey, '[REDACTED]');
  assert.equal(metadata.email, '[REDACTED]');
  assert.equal(metadata.iban, '[REDACTED]');
  assert.equal(metadata.bearer_note, 'Bearer [REDACTED]');
  assert.equal(metadata.invoice_id, 42);

  const integrity = await verifyAuditChain(ownerA);
  assert.equal(integrity.valid, true, JSON.stringify(integrity));
  assert.equal(integrity.checked, 8);
});

test('les événements sont immuables au niveau SQL', async () => {
  assert.ok(firstEventId);
  await assert.rejects(
    () => pool.query('UPDATE pro_audit_events SET outcome = ? WHERE id = ?', ['failure', firstEventId]),
    err => /append-only/i.test(String(err.sqlMessage || err.message))
  );
  await assert.rejects(
    () => pool.query('DELETE FROM pro_audit_events WHERE id = ?', [firstEventId]),
    err => /append-only/i.test(String(err.sqlMessage || err.message))
  );
  const integrity = await verifyAuditChain(ownerA);
  assert.equal(integrity.valid, true, JSON.stringify(integrity));
});

test('API audit : pagination, filtres, vérification et isolation stricte des tenants', async () => {
  const filtered = await request(app)
    .get('/api/pro/audit-events?event_type=audit.test.created&limit=10')
    .set('Authorization', 'Bearer ' + ownerAToken);
  assert.equal(filtered.status, 200, filtered.text);
  assert.equal(filtered.body.pagination.total, 1);
  assert.equal(filtered.body.events[0].event_type, 'audit.test.created');
  assert.equal(filtered.body.events[0].metadata.password, '[REDACTED]');

  const invalid = await request(app)
    .get('/api/pro/audit-events?page=0&limit=1000')
    .set('Authorization', 'Bearer ' + ownerAToken);
  assert.equal(invalid.status, 400);

  const integrity = await request(app)
    .get('/api/pro/audit-events/integrity')
    .set('Authorization', 'Bearer ' + ownerAToken);
  assert.equal(integrity.status, 200, integrity.text);
  assert.equal(integrity.body.valid, true);
  assert.ok(integrity.body.checked >= 10);

  const memberForbidden = await request(app)
    .get('/api/pro/audit-events')
    .set('Authorization', 'Bearer ' + memberAToken)
    .set('X-SF-Company-Owner', String(ownerA));
  assert.equal(memberForbidden.status, 403, memberForbidden.text);

  // Un membre doté uniquement de audit.read peut consulter le registre mais ne peut pas exporter les données.
  await pool.query(
    'UPDATE pro_team_members SET permissions_json = ? WHERE owner_user_id = ? AND member_user_id = ?',
    [JSON.stringify(['audit.read']), ownerA, memberA]
  );
  const memberRead = await request(app)
    .get('/api/pro/audit-events')
    .set('Authorization', 'Bearer ' + memberAToken)
    .set('X-SF-Company-Owner', String(ownerA));
  assert.equal(memberRead.status, 200, memberRead.text);
  const memberExportDenied = await request(app)
    .get('/api/pro/audit-events/export.csv')
    .set('Authorization', 'Bearer ' + memberAToken)
    .set('X-SF-Company-Owner', String(ownerA));
  assert.equal(memberExportDenied.status, 403, memberExportDenied.text);

  const formulaValues = [
    { entityId: 'formula-first', userAgent: '=1+1' },
    { entityId: 'formula-space', userAgent: ' =2+2' },
    { entityId: 'formula-tab', userAgent: '\t=3+3' }
  ];
  for (const value of formulaValues) {
    const formulaEvent = await appendAuditEvent({
      tenantId: ownerA,
      actorUserId: ownerA,
      eventType: 'audit.test.export_formula',
      category: 'security',
      entityType: 'spreadsheet_formula_test',
      entityId: value.entityId,
      userAgent: value.userAgent,
      metadata: { note: 'CSV injection check' }
    });
    assert.ok(formulaEvent.id);
  }

  const csvExport = await request(app)
    .get('/api/pro/audit-events/export.csv?event_type=audit.test.export_formula')
    .set('Authorization', 'Bearer ' + ownerAToken);
  assert.equal(csvExport.status, 200, csvExport.text);
  assert.match(csvExport.headers['content-type'], /text\/csv/);
  assert.match(csvExport.headers['content-disposition'], /samafacture-registre-audit\.csv/);
  assert.equal(csvExport.headers['x-export-row-count'], '3');
  assert.ok(csvExport.text.includes("\"'=1+1\""), 'une formule en début de cellule doit être neutralisée');
  assert.ok(csvExport.text.includes("\"' =2+2\""), 'une formule précédée d’espaces doit être neutralisée');
  assert.ok(csvExport.text.includes("\"'\t=3+3\""), 'une formule précédée d’une tabulation doit être neutralisée');
  const allTenantExport = await request(app)
    .get('/api/pro/audit-events/export.csv')
    .set('Authorization', 'Bearer ' + ownerAToken);
  assert.equal(allTenantExport.status, 200, allTenantExport.text);
  assert.match(allTenantExport.text, /audit\.test\.export_formula/);
  assert.doesNotMatch(allTenantExport.text, /audit\.test\.tenant_b/,
    'l’export ne doit jamais inclure les événements d’une autre entreprise');

  const reversedDates = await request(app)
    .get('/api/pro/audit-events/export.csv?from=2026-11-27&to=2026-11-01')
    .set('Authorization', 'Bearer ' + ownerAToken);
  assert.equal(reversedDates.status, 400);

  const pdfExport = await request(app)
    .get('/api/pro/audit-events/export.pdf?event_type=audit.test.export_formula')
    .set('Authorization', 'Bearer ' + ownerAToken)
    .buffer(true)
    .parse((response, callback) => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => callback(null, Buffer.concat(chunks)));
    });
  assert.equal(pdfExport.status, 200, String(pdfExport.body || ''));
  assert.match(pdfExport.headers['content-type'], /application\/pdf/);
  assert.ok(Buffer.isBuffer(pdfExport.body));
  assert.equal(pdfExport.body.subarray(0, 5).toString('ascii'), '%PDF-');

  const [exportEvents] = await pool.query(
    "SELECT event_type, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'audit.events.exported'",
    [ownerA]
  );
  assert.ok(exportEvents.length >= 2, 'chaque export réussi doit être tracé');
  assert.equal(memberExportDenied.headers['content-disposition'], undefined);

  const memberLogout = await request(app)
    .post('/api/auth/logout')
    .set('Authorization', 'Bearer ' + memberAToken);
  assert.equal(memberLogout.status, 204, memberLogout.text);
  const [memberLogoutEvents] = await pool.query(
    "SELECT tenant_scope_id, actor_user_id FROM pro_audit_events WHERE event_type = 'auth.logout' AND actor_user_id = ?",
    [memberA]
  );
  assert.equal(memberLogoutEvents.length, 1);
  assert.equal(Number(memberLogoutEvents[0].tenant_scope_id), memberA,
    'la déconnexion doit rester rattachée au compte authentifié sur la route globale de session');
  
  const tenantB = await appendAuditEvent({
    tenantId: ownerB,
    actorUserId: ownerB,
    eventType: 'audit.test.tenant_b',
    category: 'security'
  });
  assert.ok(tenantB.id);
  const tenantBRead = await request(app)
    .get('/api/pro/audit-events')
    .set('Authorization', 'Bearer ' + ownerBToken);
  assert.equal(tenantBRead.status, 200, tenantBRead.text);
  assert.ok(tenantBRead.body.events.some(event => event.event_type === 'audit.test.tenant_b'));
  assert.equal(tenantBRead.body.events.some(event => event.event_type === 'audit.test.created'), false);

  const failedLogin = await request(app).post('/api/auth/login').send({
    email: ownerBEmail,
    password: 'mot-de-passe-volontairement-incorrect'
  });
  assert.equal(failedLogin.status, 401);

  const successfulLogin = await request(app).post('/api/auth/login').send({
    email: ownerBEmail,
    password: 'motdepasse123'
  });
  assert.equal(successfulLogin.status, 200, successfulLogin.text);
  const logout = await request(app)
    .post('/api/auth/logout')
    .set('Authorization', 'Bearer ' + successfulLogin.body.token);
  assert.equal(logout.status, 204, logout.text);

  const [authEvents] = await pool.query(
    'SELECT event_type, outcome FROM pro_audit_events WHERE tenant_scope_id = ? ORDER BY chain_sequence',
    [ownerB]
  );
  assert.ok(authEvents.some(event => event.event_type === 'auth.login.failed' && event.outcome === 'failure'));
  assert.ok(authEvents.some(event => event.event_type === 'auth.login.succeeded' && event.outcome === 'success'));
  assert.ok(authEvents.some(event => event.event_type === 'auth.logout' && event.outcome === 'success'));
  const tenantBIntegrity = await verifyAuditChain(ownerB);
  assert.equal(tenantBIntegrity.valid, true, JSON.stringify(tenantBIntegrity));
});

test('création, modification et suppression d’un client sont journalisées atomiquement', async () => {
  const created = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + ownerAToken)
    .send({
      nom: 'Client cycle audit',
      email: 'contact-client-audit@example.test',
      telephone: '+221770000000'
    });
  assert.equal(created.status, 201, created.text);
  const clientId = Number(created.body.client.id);

  const updated = await request(app)
    .put('/api/clients/' + clientId)
    .set('Authorization', 'Bearer ' + ownerAToken)
    .send({ telephone: '+221780000000', notes: 'Mise à jour tracée' });
  assert.equal(updated.status, 200, updated.text);
  assert.equal(updated.body.client.telephone, '+221780000000');

  const deleted = await request(app)
    .delete('/api/clients/' + clientId)
    .set('Authorization', 'Bearer ' + ownerAToken);
  assert.equal(deleted.status, 200, deleted.text);

  const [events] = await pool.query(
    `SELECT event_type, entity_id, metadata_json
       FROM pro_audit_events
      WHERE tenant_scope_id = ? AND entity_type = 'client' AND entity_id = ?
      ORDER BY chain_sequence ASC`,
    [ownerA, String(clientId)]
  );
  assert.deepEqual(events.map(event => event.event_type), [
    'client.created', 'client.updated', 'client.deleted'
  ]);
  const updateMetadata = typeof events[1].metadata_json === 'string'
    ? JSON.parse(events[1].metadata_json)
    : events[1].metadata_json;
  assert.deepEqual(updateMetadata.changed_fields, ['telephone', 'notes']);
  assert.equal((await verifyAuditChain(ownerA)).valid, true);
});

test('création de facture et encaissement : audit atomique avec les opérations métier', async () => {
  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + ownerAToken)
    .send({ nom: 'Client audit financier' });
  assert.equal(client.status, 201, client.text);
  const clientId = Number(client.body.client.id);

  const clientUpdate = await request(app)
    .put('/api/clients/' + clientId)
    .set('Authorization', 'Bearer ' + ownerAToken)
    .send({ nom: 'Client audit financier mis à jour' });
  assert.equal(clientUpdate.status, 200, clientUpdate.text);

  const removableClient = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + ownerAToken)
    .send({ nom: 'Client sans historique à supprimer' });
  assert.equal(removableClient.status, 201, removableClient.text);
  const clientDelete = await request(app)
    .delete('/api/clients/' + removableClient.body.client.id)
    .set('Authorization', 'Bearer ' + ownerAToken);
  assert.equal(clientDelete.status, 200, clientDelete.text);

  const [clientEvents] = await pool.query(
    "SELECT event_type, entity_id, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type IN ('client.created', 'client.updated', 'client.deleted')",
    [ownerA]
  );
  assert.ok(clientEvents.some(event => event.event_type === 'client.created' && event.entity_id === String(clientId)));
  const updatedClientEvent = clientEvents.find(event =>
    event.event_type === 'client.updated' && event.entity_id === String(clientId)
  );
  assert.ok(updatedClientEvent);
  const updatedMetadata = typeof updatedClientEvent.metadata_json === 'string'
    ? JSON.parse(updatedClientEvent.metadata_json)
    : updatedClientEvent.metadata_json;
  assert.deepEqual(updatedMetadata.changed_fields, ['nom']);
  assert.ok(clientEvents.some(event =>
    event.event_type === 'client.deleted' && event.entity_id === String(removableClient.body.client.id)
  ));

  const created = await request(app)
    .post('/api/factures')
    .set('Authorization', 'Bearer ' + ownerAToken)
    .send({
      client_id: client.body.client.id,
      type: 'facture',
      lignes: [{ designation: 'Prestation audit', quantite: 1, prix_unitaire: 1250, tva: 0 }]
    });
  assert.equal(created.status, 201, created.text);
  const invoice = created.body.facture;
  assert.ok(invoice.id);

  const [createdEvents] = await pool.query(
    'SELECT event_type, entity_id, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND entity_id = ?',
    [ownerA, String(invoice.id)]
  );
  assert.ok(createdEvents.some(event => event.event_type === 'invoice.created'));

  const payment = await request(app)
    .post('/api/factures/' + invoice.id + '/paiements')
    .set('Authorization', 'Bearer ' + ownerAToken)
    .send({ montant: invoice.total, methode: 'Espèces', reference: 'audit-ledger-test' });
  assert.equal(payment.status, 201, payment.text);

  const [paymentEvents] = await pool.query(
    "SELECT event_type, entity_id FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'payment.received'",
    [ownerA]
  );
  assert.equal(paymentEvents.length, 1);
  const integrity = await verifyAuditChain(ownerA);
  assert.equal(integrity.valid, true, JSON.stringify(integrity));
});



test('inscription et événement signé sont atomiques si le registre refuse une écriture', async () => {
  const email = emailDeTest('audit-register-atomic');
  const envKeys = ['NODE_ENV', 'AUDIT_LOG_HMAC_KEY', 'AUDIT_LOG_HMAC_KEY_VERSION', 'AUDIT_LOG_HMAC_KEYRING', 'DATA_ENCRYPTION_KEY'];
  const original = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));

  try {
    process.env.NODE_ENV = 'production';
    delete process.env.AUDIT_LOG_HMAC_KEY;
    delete process.env.AUDIT_LOG_HMAC_KEYRING;
    delete process.env.DATA_ENCRYPTION_KEY;
    process.env.AUDIT_LOG_HMAC_KEY_VERSION = '1';

    const refused = await request(app)
      .post('/api/auth/register')
      .send({
        nom: 'Compte audit atomique',
        email,
        password: 'motdepasse123',
        acceptTerms: true,
        plan: 'standard'
      });
    assert.equal(refused.status, 500, refused.text);

    const [afterFailure] = await pool.query('SELECT id FROM users WHERE email = ?', [email]);
    assert.equal(afterFailure.length, 0,
      'un défaut de configuration HMAC doit annuler la création du compte');

    // Une clé valide permet ensuite à la même inscription d'être validée avec sa preuve.
    process.env.NODE_ENV = 'test';
    process.env.AUDIT_LOG_HMAC_KEY = 'test-only-audit-ledger-key-at-least-32-bytes';
    const accepted = await request(app)
      .post('/api/auth/register')
      .send({
        nom: 'Compte audit atomique',
        email,
        password: 'motdepasse123',
        acceptTerms: true,
        plan: 'standard'
      });
    assert.equal(accepted.status, 201, accepted.text);
    const userId = Number(accepted.body.user.id);
    createdUsers.push(userId);

    const [events] = await pool.query(
      `SELECT id, event_type, actor_user_id
         FROM pro_audit_events
        WHERE tenant_scope_id = ? AND event_type = 'auth.account.registered'`,
      [userId]
    );
    assert.equal(events.length, 1);
    assert.equal(Number(events[0].actor_user_id), userId);
    assert.equal((await verifyAuditChain(userId)).valid, true);
  } finally {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('réinitialisation du mot de passe : journal et consommation du jeton atomiques', async () => {
  const account = await createAccount('audit-password-reset');
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  await pool.query(
    'UPDATE users SET reset_token_hash = ?, reset_token_expires = DATE_ADD(NOW(), INTERVAL 30 MINUTE) WHERE id = ?',
    [tokenHash, account.id]
  );

  const reset = await request(app)
    .post('/api/auth/reinitialiser-mot-de-passe')
    .send({ token: rawToken, password: 'nouveau-motdepasse-123' });
  assert.equal(reset.status, 200, reset.text);

  const oldSession = await request(app)
    .get('/api/auth/me')
    .set('Authorization', 'Bearer ' + account.token);
  assert.equal(oldSession.status, 401, 'les sessions précédentes doivent être révoquées');

  const replay = await request(app)
    .post('/api/auth/reinitialiser-mot-de-passe')
    .send({ token: rawToken, password: 'autre-motdepasse-123' });
  assert.equal(replay.status, 400, 'le jeton de réinitialisation ne peut être utilisé qu’une fois');

  const [events] = await pool.query(
    `SELECT actor_user_id, actor_kind, event_type, metadata_json
       FROM pro_audit_events
      WHERE tenant_scope_id = ? AND event_type = 'auth.password_reset.completed'`,
    [account.id]
  );
  assert.equal(events.length, 1);
  assert.equal(events[0].actor_user_id, null);
  assert.equal(events[0].actor_kind, 'anonymous');
  const metadata = typeof events[0].metadata_json === 'string'
    ? JSON.parse(events[0].metadata_json)
    : events[0].metadata_json;
  assert.equal(metadata.reset_method, 'email_token');
  assert.equal(metadata.sessions_revoked, true);
  assert.equal(JSON.stringify(metadata).includes(rawToken), false);
  assert.equal(JSON.stringify(metadata).includes(tokenHash), false);

  const login = await request(app).post('/api/auth/login').send({
    email: account.email,
    password: 'nouveau-motdepasse-123'
  });
  assert.equal(login.status, 200, login.text);
  assert.equal((await verifyAuditChain(account.id)).valid, true);
});

test('conversion et duplication de devis : chaque opération crée une preuve dans sa transaction', async () => {
  const account = await createAccount('audit-invoice-lifecycle');
  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + account.token)
    .send({ nom: 'Client audit cycle devis' });
  assert.equal(client.status, 201, client.text);

  const quote = await request(app)
    .post('/api/factures')
    .set('Authorization', 'Bearer ' + account.token)
    .send({
      client_id: client.body.client.id,
      type: 'devis',
      lignes: [{ designation: 'Prestation convertie', quantite: 1, prix_unitaire: 1500, tva: 0 }]
    });
  assert.equal(quote.status, 201, quote.text);

  const converted = await request(app)
    .post('/api/factures/' + quote.body.facture.id + '/transformer-en-facture')
    .set('Authorization', 'Bearer ' + account.token)
    .send({});
  assert.equal(converted.status, 200, converted.text);
  assert.equal(converted.body.facture.type, 'facture');

  const quoteToDuplicate = await request(app)
    .post('/api/factures')
    .set('Authorization', 'Bearer ' + account.token)
    .send({
      client_id: client.body.client.id,
      type: 'devis',
      lignes: [{ designation: 'Prestation à dupliquer', quantite: 2, prix_unitaire: 900, tva: 0 }]
    });
  assert.equal(quoteToDuplicate.status, 201, quoteToDuplicate.text);

  const duplicated = await request(app)
    .post('/api/factures/' + quoteToDuplicate.body.facture.id + '/dupliquer')
    .set('Authorization', 'Bearer ' + account.token)
    .send({});
  assert.equal(duplicated.status, 201, duplicated.text);

  const [conversionEvents] = await pool.query(
    `SELECT event_type, entity_id, metadata_json
       FROM pro_audit_events
      WHERE tenant_scope_id = ? AND event_type = 'invoice.converted_from_quote'`,
    [account.id]
  );
  assert.equal(conversionEvents.length, 1);
  assert.equal(conversionEvents[0].entity_id, String(quote.body.facture.id));

  const [duplicateEvents] = await pool.query(
    `SELECT event_type, entity_id, metadata_json
       FROM pro_audit_events
      WHERE tenant_scope_id = ? AND event_type = 'quote.duplicated'`,
    [account.id]
  );
  assert.equal(duplicateEvents.length, 1);
  assert.equal(duplicateEvents[0].entity_id, String(duplicated.body.facture.id));
  const duplicateMetadata = typeof duplicateEvents[0].metadata_json === 'string'
    ? JSON.parse(duplicateEvents[0].metadata_json)
    : duplicateEvents[0].metadata_json;
  assert.equal(Number(duplicateMetadata.source_document_id), Number(quoteToDuplicate.body.facture.id));
  assert.equal(duplicateMetadata.document_type, 'devis');
  assert.equal((await verifyAuditChain(account.id)).valid, true);
});


test('API publique et factures récurrentes : toutes les opérations métier sont journalisées atomiquement', async () => {
  const account = await createAccount('audit-api-recurring');
  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + account.token)
    .send({ nom: 'Client audit API et récurrence' });
  assert.equal(client.status, 201, client.text);
  const clientId = Number(client.body.client.id);

  const apiKeyResponse = await request(app)
    .post('/api/pro/integrations/api-keys')
    .set('Authorization', 'Bearer ' + account.token)
    .send({ nom: 'Clé audit API publique', scopes: ['invoices:write'] });
  assert.equal(apiKeyResponse.status, 201, apiKeyResponse.text);

  const publicInvoice = await request(app)
    .post('/api/v1/invoices')
    .set('X-SamaFacture-Key', apiKeyResponse.body.token)
    .send({
      client_id: clientId,
      lignes: [{ designation: 'Prestation API audit', quantite: 1, prix_unitaire: 2500, tva: 0 }]
    });
  assert.equal(publicInvoice.status, 201, publicInvoice.text);

  const [publicEvents] = await pool.query(
    "SELECT event_type, entity_id, actor_user_id, actor_kind, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'invoice.created' AND entity_id = ?",
    [account.id, String(publicInvoice.body.facture.id)]
  );
  assert.equal(publicEvents.length, 1);
  assert.equal(Number(publicEvents[0].actor_user_id), account.id);
  assert.equal(publicEvents[0].actor_kind, 'user');
  const publicMetadata = typeof publicEvents[0].metadata_json === 'string'
    ? JSON.parse(publicEvents[0].metadata_json)
    : publicEvents[0].metadata_json;
  assert.equal(publicMetadata.source, 'public_api');
  assert.equal(Number(publicMetadata.client_id), clientId);
  assert.equal(Number(publicMetadata.line_count), 1);

  const recurring = await request(app)
    .post('/api/factures-recurrentes')
    .set('Authorization', 'Bearer ' + account.token)
    .send({
      client_id: clientId,
      libelle: 'Abonnement audit',
      frequence: 'mensuelle',
      prochaine_date: '2000-01-01',
      lignes: [{ designation: 'Service récurrent', quantite: 1, prix_unitaire: 1500, tva: 0 }]
    });
  assert.equal(recurring.status, 201, recurring.text);
  const recurringId = Number(recurring.body.recurrente.id);

  const updated = await request(app)
    .put('/api/factures-recurrentes/' + recurringId)
    .set('Authorization', 'Bearer ' + account.token)
    .send({ libelle: 'Abonnement audit modifié' });
  assert.equal(updated.status, 200, updated.text);

  const generated = await request(app)
    .post('/api/factures-recurrentes/' + recurringId + '/generer')
    .set('Authorization', 'Bearer ' + account.token);
  assert.equal(generated.status, 201, generated.text);
  const [generatedEvents] = await pool.query(
    "SELECT actor_user_id, actor_kind, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'invoice.created' AND entity_id = ?",
    [account.id, String(generated.body.facture.id)]
  );
  assert.equal(generatedEvents.length, 1);
  assert.equal(Number(generatedEvents[0].actor_user_id), account.id);
  const generatedMetadata = typeof generatedEvents[0].metadata_json === 'string'
    ? JSON.parse(generatedEvents[0].metadata_json)
    : generatedEvents[0].metadata_json;
  assert.equal(generatedMetadata.source, 'recurring_manual');
  assert.equal(Number(generatedMetadata.recurring_invoice_id), recurringId);

  const deleted = await request(app)
    .delete('/api/factures-recurrentes/' + recurringId)
    .set('Authorization', 'Bearer ' + account.token);
  assert.equal(deleted.status, 200, deleted.text);

  const [createdModelEvents] = await pool.query(
    "SELECT metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'recurring_invoice.created' AND entity_id = ?",
    [account.id, String(recurringId)]
  );
  assert.equal(createdModelEvents.length, 1);
  const createdModelMetadata = typeof createdModelEvents[0].metadata_json === 'string'
    ? JSON.parse(createdModelEvents[0].metadata_json)
    : createdModelEvents[0].metadata_json;
  assert.equal(createdModelMetadata.mail_delivery_enabled, false);

  const [modelEvents] = await pool.query(
    "SELECT event_type FROM pro_audit_events WHERE tenant_scope_id = ? AND entity_type = 'recurring_invoice' AND entity_id = ? ORDER BY chain_sequence",
    [account.id, String(recurringId)]
  );
  assert.deepEqual(modelEvents.map(row => row.event_type), [
    'recurring_invoice.created',
    'recurring_invoice.updated',
    'recurring_invoice.deleted'
  ]);

  const schedulerModel = await request(app)
    .post('/api/factures-recurrentes')
    .set('Authorization', 'Bearer ' + account.token)
    .send({
      client_id: clientId,
      libelle: 'Abonnement déclenché par le scheduler',
      frequence: 'mensuelle',
      prochaine_date: '2000-01-01',
      lignes: [{ designation: 'Service planifié', quantite: 1, prix_unitaire: 900, tva: 0 }]
    });
  assert.equal(schedulerModel.status, 201, schedulerModel.text);
  const schedulerInvoice = await genererFactureDepuisModele(
    schedulerModel.body.recurrente.id,
    account.id,
    { onlyIfDue: true }
  );
  assert.ok(schedulerInvoice);
  const [schedulerEvents] = await pool.query(
    "SELECT actor_user_id, actor_kind, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'invoice.created' AND entity_id = ?",
    [account.id, String(schedulerInvoice.id)]
  );
  assert.equal(schedulerEvents.length, 1);
  assert.equal(schedulerEvents[0].actor_user_id, null);
  assert.equal(schedulerEvents[0].actor_kind, 'system');
  const schedulerMetadata = typeof schedulerEvents[0].metadata_json === 'string'
    ? JSON.parse(schedulerEvents[0].metadata_json)
    : schedulerEvents[0].metadata_json;
  assert.equal(schedulerMetadata.source, 'recurring_scheduler');
  assert.equal((await verifyAuditChain(account.id)).valid, true);
});


test('dépenses et paiements fournisseurs : preuves d’audit transactionnelles et idempotentes', async () => {
  const account = await createAccount('audit-financial-provider-events');

  const expense = await request(app)
    .post('/api/depenses')
    .set('Authorization', 'Bearer ' + account.token)
    .send({
      libelle: 'Fournitures atelier',
      montant: 4200,
      categorie: 'Fournitures',
      mode_reglement: 'banque',
      date_depense: '2026-12-01',
      notes: 'Ne pas recopier les notes dans le registre'
    });
  assert.equal(expense.status, 201, expense.text);
  const expenseId = Number(expense.body.depense.id);

  const updatedExpense = await request(app)
    .put('/api/depenses/' + expenseId)
    .set('Authorization', 'Bearer ' + account.token)
    .send({ montant: 4700, notes: 'Note actualisée' });
  assert.equal(updatedExpense.status, 200, updatedExpense.text);

  const deletedExpense = await request(app)
    .delete('/api/depenses/' + expenseId)
    .set('Authorization', 'Bearer ' + account.token);
  assert.equal(deletedExpense.status, 200, deletedExpense.text);

  const [expenseEvents] = await pool.query(
    "SELECT event_type, entity_id, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND entity_type = 'expense' AND entity_id = ? ORDER BY chain_sequence",
    [account.id, String(expenseId)]
  );
  assert.deepEqual(expenseEvents.map(row => row.event_type), [
    'expense.created', 'expense.updated', 'expense.deleted'
  ]);
  const expenseUpdateMetadata = typeof expenseEvents[1].metadata_json === 'string'
    ? JSON.parse(expenseEvents[1].metadata_json)
    : expenseEvents[1].metadata_json;
  assert.deepEqual(expenseUpdateMetadata.changed_fields, ['montant', 'notes']);
  for (const row of expenseEvents) {
    const metadata = typeof row.metadata_json === 'string' ? JSON.parse(row.metadata_json) : row.metadata_json;
    assert.equal(metadata.notes, undefined, 'le texte libre des notes ne doit jamais être journalisé');
  }

  const subscriptionRef = 'audit-subscription-success-' + Date.now();
  const [subscriptionPayment] = await pool.query(
    "INSERT INTO abonnement_paiements (user_id, plan, montant, devise, fournisseur, reference, internal_reference, statut) VALUES (?, 'pro', 15000, 'XOF', 'wave', ?, ?, 'en_attente')",
    [account.id, subscriptionRef, 'internal-' + subscriptionRef]
  );
  const subscriptionConfirmed = await abonnementRoutes.confirmerPaiementPourTests({
    id: subscriptionPayment.insertId,
    montant: 15000,
    fournisseur: 'wave'
  }, 15000);
  assert.equal(subscriptionConfirmed, true);
  const [subscriptionEvents] = await pool.query(
    "SELECT actor_user_id, actor_kind, event_type, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND entity_type = 'subscription_payment' AND entity_id = ?",
    [account.id, String(subscriptionPayment.insertId)]
  );
  assert.equal(subscriptionEvents.length, 1);
  assert.equal(subscriptionEvents[0].actor_user_id, null);
  assert.equal(subscriptionEvents[0].actor_kind, 'system');
  assert.equal(subscriptionEvents[0].event_type, 'subscription.payment_received');

  const failedSubscriptionRef = 'audit-subscription-failed-' + Date.now();
  const [failedSubscriptionPayment] = await pool.query(
    "INSERT INTO abonnement_paiements (user_id, plan, montant, devise, fournisseur, reference, internal_reference, statut) VALUES (?, 'starter', 9000, 'XOF', 'paydunya', ?, ?, 'en_attente')",
    [account.id, failedSubscriptionRef, 'internal-' + failedSubscriptionRef]
  );
  const markedFailed = await abonnementRoutes.marquerPaiementEchouePourTests(failedSubscriptionPayment.insertId);
  assert.equal(markedFailed, true);
  const [failedEvents] = await pool.query(
    "SELECT event_type, outcome, actor_kind FROM pro_audit_events WHERE tenant_scope_id = ? AND entity_type = 'subscription_payment' AND entity_id = ?",
    [account.id, String(failedSubscriptionPayment.insertId)]
  );
  assert.equal(failedEvents.length, 1);
  assert.equal(failedEvents[0].event_type, 'subscription.payment_failed');
  assert.equal(failedEvents[0].outcome, 'failure');
  assert.equal(failedEvents[0].actor_kind, 'system');

  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + account.token)
    .send({ nom: 'Client paiement webhook audit' });
  assert.equal(client.status, 201, client.text);
  const invoice = await request(app)
    .post('/api/factures')
    .set('Authorization', 'Bearer ' + account.token)
    .send({
      client_id: client.body.client.id,
      type: 'facture',
      lignes: [{ designation: 'Commande payée en ligne', quantite: 1, prix_unitaire: 3000, tva: 0 }]
    });
  assert.equal(invoice.status, 201, invoice.text);

  const [checkout] = await pool.query(
    "INSERT INTO pro_invoice_checkouts (user_id, facture_id, fournisseur, reference_interne, montant, devise, statut) VALUES (?, ?, 'wave', ?, ?, 'XOF', 'en_attente')",
    [account.id, invoice.body.facture.id, 'audit-checkout-' + Date.now(), Number(invoice.body.facture.total)]
  );
  const eventId = 'audit-wave-event-' + Date.now();
  const paymentResult = await paymentWebhookRoutes.applySuccessfulCheckoutForTests(
    checkout.insertId,
    'audit-wave-provider-ref-' + Date.now(),
    Number(invoice.body.facture.total),
    'wave',
    eventId,
    { ignored: 'payload non persisté' }
  );
  assert.equal(paymentResult.received, true);
  const [[paymentRow]] = await pool.query(
    "SELECT id FROM paiements WHERE user_id = ? AND facture_id = ? AND methode = 'wave' ORDER BY id DESC LIMIT 1",
    [account.id, invoice.body.facture.id]
  );
  const [providerPaymentEvents] = await pool.query(
    "SELECT event_type, actor_user_id, actor_kind, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND entity_type = 'payment' AND entity_id = ?",
    [account.id, String(paymentRow.id)]
  );
  assert.equal(providerPaymentEvents.length, 1);
  assert.equal(providerPaymentEvents[0].event_type, 'payment.received');
  assert.equal(providerPaymentEvents[0].actor_user_id, null);
  assert.equal(providerPaymentEvents[0].actor_kind, 'system');
  const providerMetadata = typeof providerPaymentEvents[0].metadata_json === 'string'
    ? JSON.parse(providerPaymentEvents[0].metadata_json)
    : providerPaymentEvents[0].metadata_json;
  assert.equal(providerMetadata.source, 'payment_webhook');
  assert.equal(providerMetadata.provider, 'wave');
  assert.equal(providerMetadata.ignored, undefined, 'le corps brut du webhook ne doit jamais être conservé');

  const replay = await paymentWebhookRoutes.applySuccessfulCheckoutForTests(
    checkout.insertId,
    'audit-wave-provider-ref-replay',
    Number(invoice.body.facture.total),
    'wave',
    eventId,
    { ignored: 'duplicate payload' }
  );
  assert.equal(replay.duplicate, true);
  const [[eventCount]] = await pool.query(
    "SELECT COUNT(*) AS n FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'payment.received' AND entity_id = ?",
    [account.id, String(paymentRow.id)]
  );
  assert.equal(Number(eventCount.n), 1, 'un callback rejoué ne doit pas ajouter une seconde preuve de paiement');

  assert.equal((await verifyAuditChain(account.id)).valid, true);
});


test('acomptes et remboursements : chaque transition financière est auditée dans sa transaction', async () => {
  const account = await createAccount('audit-deposits-refunds');
  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [account.id]);
  const accountingConfig = await request(app)
    .get('/api/pro/accounting/config')
    .set('Authorization', 'Bearer ' + account.token);
  assert.equal(accountingConfig.status, 200, accountingConfig.text);

  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + account.token)
    .send({ nom: 'Client test acompte remboursement' });
  assert.equal(client.status, 201, client.text);

  const invoice = await request(app)
    .post('/api/factures')
    .set('Authorization', 'Bearer ' + account.token)
    .send({
      client_id: client.body.client.id,
      type: 'facture',
      lignes: [{ designation: 'Prestation acompte', quantite: 1, prix_unitaire: 5000, tva: 0 }]
    });
  assert.equal(invoice.status, 201, invoice.text);
  const invoiceId = Number(invoice.body.facture.id);

  const deposit = await request(app)
    .post('/api/pro/deposits')
    .set('Authorization', 'Bearer ' + account.token)
    .send({ facture_id: invoiceId, montant: 1000 });
  assert.equal(deposit.status, 201, deposit.text);
  const depositId = Number(deposit.body.id);

  const depositReceived = await request(app)
    .post('/api/pro/deposits/' + depositId + '/receive')
    .set('Authorization', 'Bearer ' + account.token)
    .send({ methode: 'Espèces' });
  assert.equal(depositReceived.status, 200, depositReceived.text);

  const [[payment]] = await pool.query(
    'SELECT id, montant FROM paiements WHERE user_id = ? AND facture_id = ? ORDER BY id DESC LIMIT 1',
    [account.id, invoiceId]
  );
  assert.ok(payment);
  assert.equal(Number(payment.montant), 1000);

  const refundRequest = await request(app)
    .post('/api/pro/payments/' + payment.id + '/refunds')
    .set('Authorization', 'Bearer ' + account.token)
    .send({ montant: 300, motif: 'Motif privé non recopié dans le registre' });
  assert.equal(refundRequest.status, 201, refundRequest.text);
  const refundId = Number(refundRequest.body.id);

  const approved = await request(app)
    .put('/api/pro/refunds/' + refundId + '/status')
    .set('Authorization', 'Bearer ' + account.token)
    .send({ statut: 'approuve' });
  assert.equal(approved.status, 200, approved.text);

  const completed = await request(app)
    .put('/api/pro/refunds/' + refundId + '/status')
    .set('Authorization', 'Bearer ' + account.token)
    .send({ statut: 'rembourse', reference_prestataire: 'REFUND-TEST-' + Date.now() });
  assert.equal(completed.status, 200, completed.text);
  assert.equal(completed.body.solde_facture_ajuste, true);

  const rejectedRequest = await request(app)
    .post('/api/pro/payments/' + payment.id + '/refunds')
    .set('Authorization', 'Bearer ' + account.token)
    .send({ montant: 100, motif: 'Motif privé à rejeter' });
  assert.equal(rejectedRequest.status, 201, rejectedRequest.text);
  const rejectedId = Number(rejectedRequest.body.id);
  const rejected = await request(app)
    .put('/api/pro/refunds/' + rejectedId + '/status')
    .set('Authorization', 'Bearer ' + account.token)
    .send({ statut: 'rejete' });
  assert.equal(rejected.status, 200, rejected.text);

  const [depositEvents] = await pool.query(
    "SELECT event_type, entity_id, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND entity_type = 'deposit' AND entity_id = ? ORDER BY chain_sequence",
    [account.id, String(depositId)]
  );
  assert.deepEqual(depositEvents.map(row => row.event_type), ['deposit.created', 'deposit.received']);

  const [paymentEvents] = await pool.query(
    "SELECT event_type, entity_id, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND entity_type = 'payment' AND entity_id = ?",
    [account.id, String(payment.id)]
  );
  assert.equal(paymentEvents.length, 1);
  assert.equal(paymentEvents[0].event_type, 'payment.received');
  const paymentMetadata = typeof paymentEvents[0].metadata_json === 'string'
    ? JSON.parse(paymentEvents[0].metadata_json)
    : paymentEvents[0].metadata_json;
  assert.equal(paymentMetadata.source, 'deposit');
  assert.equal(Number(paymentMetadata.deposit_id), depositId);

  const [refundEvents] = await pool.query(
    "SELECT event_type, entity_id, outcome, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND entity_type = 'refund' AND entity_id IN (?, ?) ORDER BY chain_sequence",
    [account.id, String(refundId), String(rejectedId)]
  );
  assert.deepEqual(
    refundEvents.map(row => [row.entity_id, row.event_type, row.outcome]),
    [
      [String(refundId), 'refund.requested', 'success'],
      [String(refundId), 'refund.status_changed', 'success'],
      [String(refundId), 'refund.completed', 'success'],
      [String(rejectedId), 'refund.requested', 'success'],
      [String(rejectedId), 'refund.status_changed', 'denied']
    ]
  );
  for (const row of [...depositEvents, ...refundEvents]) {
    const metadata = typeof row.metadata_json === 'string' ? JSON.parse(row.metadata_json) : row.metadata_json;
    assert.equal(metadata.motif, undefined, 'les motifs libres ne doivent pas être copiés dans le registre');
    assert.equal(metadata.reference_prestataire, undefined, 'les références fournisseurs ne doivent pas être copiées dans le registre');
  }
  assert.equal((await verifyAuditChain(account.id)).valid, true);
});



test('avoirs, liens de paiement et opérations de caisse : transitions auditées sans secrets métier', async () => {
  const account = await createAccount('audit-credit-cash-financial');
  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [account.id]);

  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + account.token)
    .send({ nom: 'Client test avoir et caisse' });
  assert.equal(client.status, 201, client.text);

  const invoice = await request(app)
    .post('/api/factures')
    .set('Authorization', 'Bearer ' + account.token)
    .send({
      client_id: client.body.client.id,
      type: 'facture',
      lignes: [{ designation: 'Prestation avoir et lien', quantite: 1, prix_unitaire: 10000, tva: 0 }]
    });
  assert.equal(invoice.status, 201, invoice.text);
  const invoiceId = Number(invoice.body.facture.id);

  const createCreditNote = (amount, motif) => request(app)
    .post('/api/pro/credit-notes')
    .set('Authorization', 'Bearer ' + account.token)
    .send({ facture_id: invoiceId, montant: amount, motif });

  const approvedNote = await createCreditNote(1200, 'Motif privé avoir validé');
  assert.equal(approvedNote.status, 201, approvedNote.text);
  const approvedNoteId = Number(approvedNote.body.id);
  const approvedStatus = await request(app)
    .put('/api/pro/credit-notes/' + approvedNoteId + '/status')
    .set('Authorization', 'Bearer ' + account.token)
    .send({ statut: 'valide' });
  assert.equal(approvedStatus.status, 200, approvedStatus.text);

  const rejectedNote = await createCreditNote(800, 'Motif privé avoir rejeté');
  assert.equal(rejectedNote.status, 201, rejectedNote.text);
  const rejectedNoteId = Number(rejectedNote.body.id);
  const rejectedStatus = await request(app)
    .put('/api/pro/credit-notes/' + rejectedNoteId + '/status')
    .set('Authorization', 'Bearer ' + account.token)
    .send({ statut: 'rejete' });
  assert.equal(rejectedStatus.status, 200, rejectedStatus.text);

  const paymentLink = await request(app)
    .post('/api/pro/payment-links')
    .set('Authorization', 'Bearer ' + account.token)
    .send({ facture_id: invoiceId, montant: 2000 });
  assert.equal(paymentLink.status, 201, paymentLink.text);
  const paymentLinkId = Number(paymentLink.body.id);
  assert.ok(paymentLink.body.url, 'le lien métier doit continuer à être retourné au demandeur');

  const cashRegister = await request(app)
    .post('/api/pro/cash/registers')
    .set('Authorization', 'Bearer ' + account.token)
    .send({ nom: 'Caisse test audit', solde_initial: 1000 });
  assert.equal(cashRegister.status, 201, cashRegister.text);
  const cashRegisterId = Number(cashRegister.body.id);

  const cashOperation = await request(app)
    .post('/api/pro/cash/registers/' + cashRegisterId + '/operations')
    .set('Authorization', 'Bearer ' + account.token)
    .send({
      type: 'sortie',
      montant: 250,
      motif: 'Motif privé opération caisse',
      reference: 'REFERENCE-CAISSE-PRIVEE'
    });
  assert.equal(cashOperation.status, 201, cashOperation.text);
  const cashOperationId = Number(cashOperation.body.id);

  const [events] = await pool.query(
    "SELECT event_type, entity_type, entity_id, outcome, metadata_json " +
    "FROM pro_audit_events WHERE tenant_scope_id = ? " +
    "AND event_type IN ('credit_note.created', 'credit_note.status_changed', " +
    "'payment_link.created', 'cash_register.created', 'cash_operation.created') " +
    "ORDER BY chain_sequence",
    [account.id]
  );
  assert.deepEqual(events.map(row => row.event_type), [
    'credit_note.created',
    'credit_note.status_changed',
    'credit_note.created',
    'credit_note.status_changed',
    'payment_link.created',
    'cash_register.created',
    'cash_operation.created'
  ]);
  assert.deepEqual(events.map(row => row.outcome), [
    'success', 'success', 'success', 'denied', 'success', 'success', 'success'
  ]);
  assert.equal(events[0].entity_id, String(approvedNoteId));
  assert.equal(events[2].entity_id, String(rejectedNoteId));
  assert.equal(events[4].entity_id, String(paymentLinkId));
  assert.equal(events[5].entity_id, String(cashRegisterId));
  assert.equal(events[6].entity_id, String(cashOperationId));

  const metadataFor = row => typeof row.metadata_json === 'string'
    ? JSON.parse(row.metadata_json)
    : row.metadata_json;
  const metadata = events.map(metadataFor);

  assert.equal(Number(metadata[0].invoice_id), invoiceId);
  assert.equal(Number(metadata[0].amount), 1200);
  assert.equal(metadata[1].status, 'valide');
  assert.equal(metadata[3].status, 'rejete');
  assert.equal(Number(metadata[4].invoice_id), invoiceId);
  assert.equal(Number(metadata[4].amount), 2000);
  assert.equal(metadata[5].name, 'Caisse test audit');
  assert.equal(Number(metadata[5].opening_balance), 1000);
  assert.equal(metadata[6].operation_type, 'sortie');
  assert.equal(Number(metadata[6].amount), 250);
  assert.equal(Number(metadata[6].cash_register_id), cashRegisterId);

  for (const item of metadata) {
    assert.equal(item.motif, undefined, 'les motifs libres ne doivent pas être copiés dans le registre');
    assert.equal(item.reference, undefined, 'les références internes ne doivent pas être copiées dans le registre');
    assert.equal(item.reference_prestataire, undefined, 'les références de prestataire ne doivent pas être copiées dans le registre');
    assert.equal(item.token, undefined, 'les tokens bruts ne doivent pas être copiés dans le registre');
    assert.equal(item.token_hash, undefined, 'les empreintes de token ne doivent pas être copiées dans le registre');
    assert.equal(item.url, undefined, 'les URL sensibles ne doivent pas être copiées dans le registre');
    assert.equal(item.qr_code, undefined, 'les données QR ne doivent pas être copiées dans le registre');
  }
  assert.equal((await verifyAuditChain(account.id)).valid, true);
});



test('configuration des prestataires de paiement : changements audités dans la transaction sans secrets', async () => {
  const account = await createAccount('audit-payment-gateway-config');
  const previousEncryptionKey = process.env.DATA_ENCRYPTION_KEY;
  process.env.DATA_ENCRYPTION_KEY = 'a'.repeat(64);

  const masterKey = 'TEST_MASTER_KEY_123456789';
  const privateKey = 'TEST_PRIVATE_KEY_123456789';
  const initialToken = 'TEST_TOKEN_INITIAL_123456789';
  const rotatedToken = 'TEST_TOKEN_ROTATED_123456789';

  try {
    const configured = await request(app)
      .put('/api/pro/payment-gateways/paydunya')
      .set('Authorization', 'Bearer ' + account.token)
      .send({
        master_key: masterKey,
        private_key: privateKey,
        token: initialToken,
        mode: 'test'
      });
    assert.equal(configured.status, 200, configured.text);
    assert.equal(configured.body.mode, 'test');
    assert.equal(configured.body.credentials_masked, true);

    const updated = await request(app)
      .put('/api/pro/payment-gateways/paydunya')
      .set('Authorization', 'Bearer ' + account.token)
      .send({ token: rotatedToken, mode: 'test' });
    assert.equal(updated.status, 200, updated.text);

    const [gatewayRows] = await pool.query(
      'SELECT credentials_enc, mode, actif FROM pro_payment_gateways WHERE user_id = ? AND fournisseur = ?',
      [account.id, 'paydunya']
    );
    assert.equal(gatewayRows.length, 1);
    assert.equal(gatewayRows[0].mode, 'test');
    assert.equal(Number(gatewayRows[0].actif), 1);
    for (const secret of [masterKey, privateKey, initialToken, rotatedToken]) {
      assert.equal(String(gatewayRows[0].credentials_enc).includes(secret), false);
    }

    const [events] = await pool.query(
      "SELECT event_type, entity_type, entity_id, outcome, actor_user_id, metadata_json " +
      "FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'payment_gateway.configured' ORDER BY chain_sequence",
      [account.id]
    );
    assert.equal(events.length, 2);
    assert.deepEqual(events.map(row => row.event_type), [
      'payment_gateway.configured',
      'payment_gateway.configured'
    ]);
    assert.deepEqual(events.map(row => row.entity_type), ['payment_gateway', 'payment_gateway']);
    assert.deepEqual(events.map(row => row.entity_id), ['paydunya', 'paydunya']);
    assert.deepEqual(events.map(row => row.outcome), ['success', 'success']);
    assert.deepEqual(events.map(row => Number(row.actor_user_id)), [account.id, account.id]);

    const metadata = events.map(row => typeof row.metadata_json === 'string'
      ? JSON.parse(row.metadata_json)
      : row.metadata_json);
    assert.deepEqual(metadata.map(item => item.operation), ['created', 'updated']);
    assert.deepEqual(metadata.map(item => item.credential_fields_updated), [
      ['master_key', 'private_key', 'token'],
      ['token']
    ]);
    assert.deepEqual(metadata.map(item => item.mode), ['test', 'test']);
    for (const item of metadata) {
      const serialized = JSON.stringify(item);
      for (const secret of [masterKey, privateKey, initialToken, rotatedToken]) {
        assert.equal(serialized.includes(secret), false, 'aucune valeur de secret ne doit être journalisée');
      }
      assert.equal(item.master_key, undefined);
      assert.equal(item.private_key, undefined);
      assert.equal(item.token, undefined);
      assert.equal(item.credentials, undefined);
    }
    assert.equal((await verifyAuditChain(account.id)).valid, true);
  } finally {
    if (previousEncryptionKey === undefined) delete process.env.DATA_ENCRYPTION_KEY;
    else process.env.DATA_ENCRYPTION_KEY = previousEncryptionKey;
  }
});

after(async () => {
  for (const userId of createdUsers) {
    await nettoyerUtilisateur(userId);
  }
  await teardownTestEnvironment();
});
