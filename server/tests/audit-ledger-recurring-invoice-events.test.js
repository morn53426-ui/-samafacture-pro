'use strict';

process.env.AUDIT_LOG_HMAC_KEY = process.env.AUDIT_LOG_HMAC_KEY || 'test-only-recurring-invoice-audit-key-32-bytes';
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
const { genererFactureDepuisModele } = require('../routes/factures-recurrentes');
const { localDateString } = require('../utils/local-date');
const { verifyAuditChain } = require('../utils/audit-ledger');

let userId;
let token;
let clientId;
let recurringId;
let manualInvoiceId;
let scheduledInvoiceId;

before(async () => {
  await setupTestDatabase();
  const registration = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Compte audit factures récurrentes',
      email: emailDeTest('recurring-audit-owner'),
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
    .send({ nom: 'Client modèle récurrent' });
  assert.equal(client.status, 201, client.text);
  clientId = Number(client.body.client.id);
});

test('les modèles récurrents et leurs factures générées sont signés avec un acteur précis', async () => {
  const headers = { Authorization: 'Bearer ' + token };
  const [[account]] = await pool.query(
    'SELECT fuseau_horaire FROM users WHERE id = ?',
    [userId]
  );
  const today = localDateString(account.fuseau_horaire || 'Africa/Dakar');
  const futureDate = new Date(Date.now() + 45 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const createPayload = {
    client_id: clientId,
    libelle: 'ABONNEMENT MODELE PRIVE',
    frequence: 'mensuelle',
    prochaine_date: futureDate,
    remise: 1000,
    frais_livraison: 0,
    mode_paiement: 'virement',
    commentaires: 'COMMENTAIRE PRIVE DU MODELE',
    envoi_auto_email: false,
    lignes: [{
      designation: 'LIGNE CONFIDENTIELLE ABONNEMENT',
      quantite: 1,
      prix_unitaire: 10000,
      tva: 18
    }]
  };

  const created = await request(app)
    .post('/api/factures-recurrentes')
    .set(headers)
    .send(createPayload);
  assert.equal(created.status, 201, created.text);
  recurringId = Number(created.body.recurrente.id);

  const updated = await request(app)
    .put('/api/factures-recurrentes/' + recurringId)
    .set(headers)
    .send({
      libelle: 'ABONNEMENT MODIFIE PRIVE',
      frequence: 'hebdomadaire',
      commentaires: 'COMMENTAIRE MODIFIE PRIVE',
      actif: true,
      envoi_auto_email: false
    });
  assert.equal(updated.status, 200, updated.text);
  assert.equal(updated.body.recurrente.frequence, 'hebdomadaire');

  const manual = await request(app)
    .post('/api/factures-recurrentes/' + recurringId + '/generer')
    .set(headers);
  assert.equal(manual.status, 201, manual.text);
  manualInvoiceId = Number(manual.body.facture.id);

  const [[afterManual]] = await pool.query(
    'SELECT prochaine_date FROM factures_recurrentes WHERE id = ? AND user_id = ?',
    [recurringId, userId]
  );
  assert.equal(String(afterManual.prochaine_date).slice(0, 10), futureDate,
    'une génération manuelle anticipée ne doit pas décaler l’échéance future');

  const movedToDue = await request(app)
    .put('/api/factures-recurrentes/' + recurringId)
    .set(headers)
    .send({ prochaine_date: today });
  assert.equal(movedToDue.status, 200, movedToDue.text);

  // Le passage du planificateur doit être signé comme un acteur système.
  const scheduledResults = await Promise.all([
    genererFactureDepuisModele(recurringId, userId, { onlyIfDue: true }),
    genererFactureDepuisModele(recurringId, userId, { onlyIfDue: true })
  ]);
  const scheduledInvoices = scheduledResults.filter(Boolean);
  assert.equal(scheduledInvoices.length, 1,
    'deux exécutions concurrentes du planificateur ne doivent générer qu’une facture pour la même échéance');
  scheduledInvoiceId = Number(scheduledInvoices[0].id);
  assert.ok(scheduledInvoiceId > 0, 'la facture planifiée doit être persistée');

  const deleted = await request(app)
    .delete('/api/factures-recurrentes/' + recurringId)
    .set(headers);
  assert.equal(deleted.status, 200, deleted.text);

  const [events] = await pool.query(
    "SELECT event_type, actor_user_id, actor_kind, entity_id, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type IN ('invoice_recurring.created', 'invoice_recurring.updated', 'invoice.recurring.generated', 'invoice_recurring.deleted') ORDER BY chain_sequence",
    [userId]
  );
  assert.deepEqual(events.map(row => row.event_type), [
    'invoice_recurring.created',
    'invoice_recurring.updated',
    'invoice.recurring.generated',
    'invoice_recurring.updated',
    'invoice.recurring.generated',
    'invoice_recurring.deleted'
  ]);

  for (const index of [0, 1, 2, 3]) {
    assert.equal(Number(events[index].actor_user_id), userId);
    assert.equal(events[index].actor_kind, 'user');
  }
  assert.equal(events[4].actor_user_id, null);
  assert.equal(events[4].actor_kind, 'system');

  const metadata = events.map(row =>
    typeof row.metadata_json === 'string' ? JSON.parse(row.metadata_json) : row.metadata_json
  );
  assert.deepEqual(metadata[0], {
    frequency: 'mensuelle',
    next_due_date: futureDate,
    anchor_day: Number(futureDate.slice(-2)),
    line_count: 1,
    automatic_delivery_enabled: false
  });
  assert.ok(metadata[1].changed_fields.includes('label'));
  assert.ok(metadata[1].changed_fields.includes('frequency'));
  assert.ok(metadata[1].changed_fields.includes('comments'));
  assert.equal(metadata[1].frequency, 'hebdomadaire');
  assert.equal(metadata[1].active, true);
  assert.equal(metadata[1].automatic_delivery_enabled, false);
  assert.equal(metadata[2].generation_mode, 'manual');
  assert.equal(metadata[2].recurring_model_id, recurringId);
  assert.equal(metadata[2].line_count, 1);
  assert.ok(metadata[3].changed_fields.includes('next_due_date'));
  assert.equal(metadata[4].generation_mode, 'scheduled');
  assert.equal(metadata[4].recurring_model_id, recurringId);
  assert.equal(metadata[5].deleted, true);
  assert.equal(metadata[5].previous_frequency, 'hebdomadaire');
  assert.equal(metadata[5].generated_invoice_count, 2);

  const serialized = JSON.stringify(metadata);
  for (const privateValue of [
    createPayload.libelle,
    createPayload.commentaires,
    createPayload.lignes[0].designation,
    'ABONNEMENT MODIFIE PRIVE',
    'COMMENTAIRE MODIFIE PRIVE'
  ]) {
    assert.equal(serialized.includes(privateValue), false,
      'les libellés, commentaires et désignations des lignes ne doivent pas fuiter');
  }
  assert.doesNotMatch(serialized, /email|token|password|secret|authorization/i);

  const [invoices] = await pool.query(
    'SELECT id FROM factures WHERE user_id = ? AND id IN (?, ?)',
    [userId, manualInvoiceId, scheduledInvoiceId]
  );
  assert.deepEqual(invoices.map(row => Number(row.id)).sort((a, b) => a - b),
    [manualInvoiceId, scheduledInvoiceId].sort((a, b) => a - b),
    'la suppression du modèle ne doit pas supprimer les factures déjà générées');

  const integrity = await verifyAuditChain(userId);
  assert.equal(integrity.valid, true, JSON.stringify(integrity));

  const [[modelCountBefore]] = await pool.query(
    'SELECT COUNT(*) AS total FROM factures_recurrentes WHERE user_id = ?',
    [userId]
  );
  const [[createEventsBefore]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'invoice_recurring.created'",
    [userId]
  );
  const previousKeyring = process.env.AUDIT_LOG_HMAC_KEYRING;
  try {
    process.env.AUDIT_LOG_HMAC_KEYRING = '{invalid-json';
    const failed = await request(app)
      .post('/api/factures-recurrentes')
      .set(headers)
      .send({
        client_id: clientId,
        libelle: 'MODELE QUI DOIT ETRE ANNULE',
        lignes: [{ designation: 'Service', quantite: 1, prix_unitaire: 1000, tva: 18 }]
      });
    assert.equal(failed.status, 500, failed.text);
  } finally {
    if (previousKeyring === undefined) delete process.env.AUDIT_LOG_HMAC_KEYRING;
    else process.env.AUDIT_LOG_HMAC_KEYRING = previousKeyring;
  }

  const [[modelCountAfter]] = await pool.query(
    'SELECT COUNT(*) AS total FROM factures_recurrentes WHERE user_id = ?',
    [userId]
  );
  const [[createEventsAfter]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'invoice_recurring.created'",
    [userId]
  );
  assert.equal(Number(modelCountAfter.total), Number(modelCountBefore.total),
    'une erreur HMAC doit annuler la création du modèle');
  assert.equal(Number(createEventsAfter.total), Number(createEventsBefore.total),
    'aucun événement de création orphelin ne doit subsister');
});

after(async () => {
  try {
    await nettoyerUtilisateur(userId);
  } finally {
    await teardownTestEnvironment();
  }
});
