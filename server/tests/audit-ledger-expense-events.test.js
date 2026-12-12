'use strict';

process.env.AUDIT_LOG_HMAC_KEY = process.env.AUDIT_LOG_HMAC_KEY || 'test-only-expense-audit-key-at-least-32-bytes';
process.env.AUDIT_LOG_HMAC_KEY_VERSION = process.env.AUDIT_LOG_HMAC_KEY_VERSION || '1';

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
const { verifyAuditChain } = require('../utils/audit-ledger');

let userId;
let token;
let createdExpenseId;

before(async () => {
  await setupTestDatabase();
  const registration = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Compte audit dépenses',
      email: emailDeTest('expense-audit-owner'),
      password: 'motdepasse123',
      acceptTerms: true
    });
  assert.equal(registration.status, 201, registration.text);
  userId = Number(registration.body.user.id);
  token = registration.body.token;
  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [userId]);
});

test('le CRUD des dépenses signe ses mutations, respecte idempotence et rollback', async () => {
  const idempotencyKey = 'expense-audit-create-0001';
  const createPayload = {
    libelle: 'ACHAT CONFIDENTIEL TEST',
    montant: 4500,
    categorie: 'Transport privé',
    mode_reglement: 'caisse',
    date_depense: '2026-11-20',
    notes: 'Note privée à ne pas copier dans la piste HMAC'
  };

  const created = await request(app)
    .post('/api/depenses')
    .set('Authorization', 'Bearer ' + token)
    .set('Idempotency-Key', idempotencyKey)
    .send(createPayload);
  assert.equal(created.status, 201, created.text);
  createdExpenseId = Number(created.body.depense.id);

  const replay = await request(app)
    .post('/api/depenses')
    .set('Authorization', 'Bearer ' + token)
    .set('Idempotency-Key', idempotencyKey)
    .send(createPayload);
  assert.equal(replay.status, 201, replay.text);
  assert.equal(replay.headers['idempotent-replay'], 'true');
  assert.equal(Number(replay.body.depense.id), createdExpenseId);

  const updated = await request(app)
    .put('/api/depenses/' + createdExpenseId)
    .set('Authorization', 'Bearer ' + token)
    .send({
      libelle: 'NOUVEAU LIBELLE CONFIDENTIEL',
      montant: 5400,
      categorie: 'Achats privés',
      mode_reglement: 'banque',
      date_depense: '2026-11-25',
      notes: 'Nouvelle note privée'
    });
  assert.equal(updated.status, 200, updated.text);
  assert.equal(Number(updated.body.depense.montant), 5400);
  assert.equal(updated.body.depense.mode_reglement, 'banque');

  const deleted = await request(app)
    .delete('/api/depenses/' + createdExpenseId)
    .set('Authorization', 'Bearer ' + token);
  assert.equal(deleted.status, 200, deleted.text);

  const [events] = await pool.query(
    "SELECT event_type, entity_id, actor_user_id, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type IN ('expense.created', 'expense.updated', 'expense.deleted') ORDER BY chain_sequence",
    [userId]
  );
  assert.deepEqual(events.map(row => row.event_type), [
    'expense.created', 'expense.updated', 'expense.deleted'
  ]);
  assert.ok(events.every(row => Number(row.actor_user_id) === userId));
  assert.ok(events.every(row => Number(row.entity_id) === createdExpenseId));

  const metadata = events.map(row =>
    typeof row.metadata_json === 'string' ? JSON.parse(row.metadata_json) : row.metadata_json
  );
  assert.deepEqual(metadata[0], {
    amount: 4500,
    has_category: true,
    has_notes: true,
    payment_method: 'caisse'
  });
  assert.deepEqual(metadata[1], {
    changed_fields: ['libelle', 'montant', 'categorie', 'mode_reglement', 'date_depense', 'notes']
  });
  assert.deepEqual(metadata[2], { deleted: true });

  const serialized = JSON.stringify(metadata);
  for (const privateValue of [
    createPayload.libelle,
    createPayload.categorie,
    createPayload.notes,
    'NOUVEAU LIBELLE CONFIDENTIEL',
    'Achats privés',
    'Nouvelle note privée'
  ]) {
    assert.equal(serialized.includes(privateValue), false, 'les libellés, catégories et notes ne doivent pas fuiter');
  }

  const integrity = await verifyAuditChain(userId);
  assert.equal(integrity.valid, true, JSON.stringify(integrity));

  const [[expenseCountBefore]] = await pool.query(
    'SELECT COUNT(*) AS total FROM depenses WHERE user_id = ?',
    [userId]
  );
  const [[createdEventCountBefore]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'expense.created'",
    [userId]
  );
  const previousKeyring = process.env.AUDIT_LOG_HMAC_KEYRING;
  const failedKey = 'expense-audit-rollback-0001';
  try {
    process.env.AUDIT_LOG_HMAC_KEYRING = '{invalid-json';
    const failed = await request(app)
      .post('/api/depenses')
      .set('Authorization', 'Bearer ' + token)
      .set('Idempotency-Key', failedKey)
      .send({
        libelle: 'NE DOIT PAS ETRE CREE',
        montant: 7000,
        categorie: 'Rollback',
        mode_reglement: 'banque'
      });
    assert.equal(failed.status, 500, failed.text);
  } finally {
    if (previousKeyring === undefined) delete process.env.AUDIT_LOG_HMAC_KEYRING;
    else process.env.AUDIT_LOG_HMAC_KEYRING = previousKeyring;
  }

  const [[expenseCountAfter]] = await pool.query(
    'SELECT COUNT(*) AS total FROM depenses WHERE user_id = ?',
    [userId]
  );
  const [[receiptCount]] = await pool.query(
    'SELECT COUNT(*) AS total FROM idempotency_receipts WHERE user_id = ? AND scope = ? AND idempotency_key = ?',
    [userId, 'depenses', failedKey]
  );
  const [[createdEventCountAfter]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'expense.created'",
    [userId]
  );
  assert.equal(Number(expenseCountAfter.total), Number(expenseCountBefore.total),
    'le rollback HMAC doit annuler la création métier');
  assert.equal(Number(receiptCount.total), 0,
    'la réservation idempotence doit être annulée avec la transaction métier');
  assert.equal(Number(createdEventCountAfter.total), Number(createdEventCountBefore.total),
    'le rollback ne doit laisser aucun événement expense.created');
});

after(async () => {
  try {
    await nettoyerUtilisateur(userId);
  } finally {
    await teardownTestEnvironment();
  }
});
