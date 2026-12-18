'use strict';

process.env.AUDIT_LOG_HMAC_KEY = process.env.AUDIT_LOG_HMAC_KEY || 'test-only-manual-accounting-audit-key-32';
process.env.AUDIT_LOG_HMAC_KEY_VERSION = process.env.AUDIT_LOG_HMAC_KEY_VERSION || '1';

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
const { verifyAuditChain } = require('../utils/audit-ledger');

let userId;
let token;
let accountIds;
let journalIds;
let createdAccountId;
let secondAccountId;
let manualEntryId;

before(async () => {
  await setupTestDatabase();
  const registration = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Entreprise audit comptabilité manuelle',
      entreprise_nom: 'Entreprise audit comptabilité manuelle',
      email: emailDeTest('manual-accounting-audit'),
      password: 'motdepasse123',
      acceptTerms: true
    });
  assert.equal(registration.status, 201, registration.text);
  userId = Number(registration.body.user.id);
  token = registration.body.token;
  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [userId]);

  const config = await request(app)
    .get('/api/pro/accounting/config')
    .set('Authorization', 'Bearer ' + token);
  assert.equal(config.status, 200, config.text);
  accountIds = Object.fromEntries(config.body.comptes.map(account => [account.code, Number(account.id)]));
  journalIds = Object.fromEntries(config.body.journaux.map(journal => [journal.code, Number(journal.id)]));
  for (const code of ['411', '521', '701']) {
    assert.ok(accountIds[code], 'Le compte OHADA ' + code + ' doit être initialisé.');
  }
  assert.ok(journalIds.OD, 'Le journal des opérations diverses doit être initialisé.');
});

test('les correspondances, les comptes personnalisés et les écritures manuelles sont signés sans contenu privé', async () => {
  const headers = { Authorization: 'Bearer ' + token };

  const createdAccount = await request(app)
    .post('/api/pro/accounting/accounts')
    .set(headers)
    .send({
      code: '9987',
      libelle: 'LIBELLE COMPTE PRIVE NE PAS AUDITER',
      classe: 7,
      nature: 'credit',
      lettrable: true
    });
  assert.equal(createdAccount.status, 201, createdAccount.text);
  createdAccountId = Number(createdAccount.body.id);

  const [[accountEvent]] = await pool.query(
    "SELECT actor_user_id, actor_kind, entity_id, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'accounting.account.created' AND entity_id = ? ORDER BY chain_sequence DESC LIMIT 1",
    [userId, String(createdAccountId)]
  );
  assert.ok(accountEvent);
  assert.equal(Number(accountEvent.actor_user_id), userId);
  assert.equal(accountEvent.actor_kind, 'user');
  const accountMetadata = typeof accountEvent.metadata_json === 'string'
    ? JSON.parse(accountEvent.metadata_json)
    : accountEvent.metadata_json;
  assert.deepEqual(accountMetadata, {
    account_code: '9987',
    account_class: 7,
    account_nature: 'credit',
    lettrable: true
  });
  assert.equal(JSON.stringify(accountMetadata).includes('LIBELLE COMPTE PRIVE'), false);

  const mapping = await request(app)
    .put('/api/pro/accounting/mappings')
    .set(headers)
    .send({
      type_source: 'vente',
      cle_source: 'produit',
      compte_id: createdAccountId
    });
  assert.equal(mapping.status, 200, mapping.text);

  const mappingEntityId = 'vente:' + crypto.createHash('sha256').update('produit').digest('hex').slice(0, 24);
  const [[mappingEvent]] = await pool.query(
    "SELECT actor_user_id, actor_kind, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'accounting.mapping.updated' AND entity_id = ? ORDER BY chain_sequence DESC LIMIT 1",
    [userId, mappingEntityId]
  );
  assert.ok(mappingEvent);
  assert.equal(Number(mappingEvent.actor_user_id), userId);
  assert.equal(mappingEvent.actor_kind, 'user');
  const mappingMetadata = typeof mappingEvent.metadata_json === 'string'
    ? JSON.parse(mappingEvent.metadata_json)
    : mappingEvent.metadata_json;
  assert.deepEqual(mappingMetadata, {
    source_type: 'vente',
    account_code: '9987',
    account_class: 7
  });
  assert.doesNotMatch(JSON.stringify(mappingMetadata), /produit|libelle|prive/i,
    'la clé de correspondance et le libellé ne doivent pas être copiés dans les métadonnées');

  const manualLabel = 'LIBELLE ECRITURE MANUELLE CONFIDENTIEL';
  const privateReference = 'REFERENCE MANUELLE CONFIDENTIELLE';
  const privateLineLabels = ['DETAIL LIGNE CONFIDENTIEL 1', 'DETAIL LIGNE CONFIDENTIEL 2'];
  const privateTiers = ['CLIENT PRIVE CONFIDENTIEL', 'FOURNISSEUR PRIVE CONFIDENTIEL'];
  const manual = await request(app)
    .post('/api/pro/accounting/entries')
    .set(headers)
    .send({
      journal_id: journalIds.OD,
      date_ecriture: '2026-12-12',
      reference: privateReference,
      libelle: manualLabel,
      lignes: [
        { compte_id: accountIds['521'], debit: 500, credit: 0, libelle: privateLineLabels[0], tiers: privateTiers[0] },
        { compte_id: accountIds['411'], debit: 0, credit: 500, libelle: privateLineLabels[1], tiers: privateTiers[1] }
      ]
    });
  assert.equal(manual.status, 201, manual.text);
  manualEntryId = Number(manual.body.id);
  assert.equal(Number(manual.body.total_debit), 500);
  assert.equal(Number(manual.body.total_credit), 500);

  const [[entryEvent]] = await pool.query(
    "SELECT actor_user_id, actor_kind, entity_id, metadata_json FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'accounting.manual_entry.created' AND entity_id = ? ORDER BY chain_sequence DESC LIMIT 1",
    [userId, String(manualEntryId)]
  );
  assert.ok(entryEvent);
  assert.equal(Number(entryEvent.actor_user_id), userId);
  assert.equal(entryEvent.actor_kind, 'user');
  const entryMetadata = typeof entryEvent.metadata_json === 'string'
    ? JSON.parse(entryEvent.metadata_json)
    : entryEvent.metadata_json;
  assert.deepEqual(entryMetadata, {
    journal_code: 'OD',
    entry_number: manual.body.numero,
    line_count: 2,
    total_debit: 500,
    total_credit: 500
  });
  const metadataText = JSON.stringify([accountMetadata, mappingMetadata, entryMetadata]);
  for (const privateValue of [
    'LIBELLE COMPTE PRIVE',
    manualLabel,
    privateReference,
    ...privateLineLabels,
    ...privateTiers
  ]) {
    assert.equal(metadataText.includes(privateValue), false,
      'aucun libellé, référence ou tiers privé ne doit fuiter dans le registre HMAC');
  }
  assert.equal((await verifyAuditChain(userId)).valid, true);
});

test('un échec HMAC annule la création de compte, la correspondance et l’écriture manuelle', async () => {
  const headers = { Authorization: 'Bearer ' + token };

  const [[accountCountBefore]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_compta_comptes WHERE user_id = ? AND code = '9985'",
    [userId]
  );
  const [[accountEventCountBefore]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'accounting.account.created'",
    [userId]
  );
  const previousKeyringForAccount = process.env.AUDIT_LOG_HMAC_KEYRING;
  try {
    process.env.AUDIT_LOG_HMAC_KEYRING = '{invalid-json';
    const failedAccount = await request(app)
      .post('/api/pro/accounting/accounts')
      .set(headers)
      .send({
        code: '9985',
        libelle: 'COMPTE QUI DOIT ETRE ANNULE',
        classe: 7,
        nature: 'credit',
        lettrable: false
      });
    assert.equal(failedAccount.status, 500, failedAccount.text);
  } finally {
    if (previousKeyringForAccount === undefined) delete process.env.AUDIT_LOG_HMAC_KEYRING;
    else process.env.AUDIT_LOG_HMAC_KEYRING = previousKeyringForAccount;
  }
  const [[accountCountAfter]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_compta_comptes WHERE user_id = ? AND code = '9985'",
    [userId]
  );
  const [[accountEventCountAfter]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'accounting.account.created'",
    [userId]
  );
  assert.equal(Number(accountCountAfter.total), Number(accountCountBefore.total),
    'le nouveau compte doit être annulé si la preuve HMAC ne peut pas être signée');
  assert.equal(Number(accountEventCountAfter.total), Number(accountEventCountBefore.total));

  const replacementAccount = await request(app)
    .post('/api/pro/accounting/accounts')
    .set(headers)
    .send({
      code: '9986',
      libelle: 'Compte temporaire pour test de rollback',
      classe: 7,
      nature: 'credit',
      lettrable: false
    });
  assert.equal(replacementAccount.status, 201, replacementAccount.text);
  secondAccountId = Number(replacementAccount.body.id);

  const [[mappingBefore]] = await pool.query(
    "SELECT compte_id FROM pro_compta_correspondances WHERE user_id = ? AND type_source = 'vente' AND cle_source = 'produit'",
    [userId]
  );
  assert.ok(mappingBefore);
  const [[mappingEventCountBefore]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'accounting.mapping.updated'",
    [userId]
  );

  const previousKeyring = process.env.AUDIT_LOG_HMAC_KEYRING;
  try {
    process.env.AUDIT_LOG_HMAC_KEYRING = '{invalid-json';
    const failedMapping = await request(app)
      .put('/api/pro/accounting/mappings')
      .set(headers)
      .send({
        type_source: 'vente',
        cle_source: 'produit',
        compte_id: secondAccountId
      });
    assert.equal(failedMapping.status, 500, failedMapping.text);
  } finally {
    if (previousKeyring === undefined) delete process.env.AUDIT_LOG_HMAC_KEYRING;
    else process.env.AUDIT_LOG_HMAC_KEYRING = previousKeyring;
  }

  const [[mappingAfter]] = await pool.query(
    "SELECT compte_id FROM pro_compta_correspondances WHERE user_id = ? AND type_source = 'vente' AND cle_source = 'produit'",
    [userId]
  );
  const [[mappingEventCountAfter]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'accounting.mapping.updated'",
    [userId]
  );
  assert.equal(Number(mappingAfter.compte_id), Number(mappingBefore.compte_id),
    'la correspondance doit être restaurée si la preuve HMAC ne peut pas être signée');
  assert.equal(Number(mappingEventCountAfter.total), Number(mappingEventCountBefore.total));

  const manualLabel = 'ECRITURE QUI DOIT ETRE ANNULEE';
  const [[entryCountBefore]] = await pool.query(
    'SELECT COUNT(*) AS total FROM pro_compta_ecritures WHERE user_id = ? AND libelle = ?',
    [userId, manualLabel]
  );
  const [[manualEventCountBefore]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'accounting.manual_entry.created'",
    [userId]
  );
  const previousKeyringForEntry = process.env.AUDIT_LOG_HMAC_KEYRING;
  try {
    process.env.AUDIT_LOG_HMAC_KEYRING = '{invalid-json';
    const failedEntry = await request(app)
      .post('/api/pro/accounting/entries')
      .set(headers)
      .send({
        journal_id: journalIds.OD,
        date_ecriture: '2026-12-12',
        libelle: manualLabel,
        lignes: [
          { compte_id: accountIds['521'], debit: 250, credit: 0, libelle: 'ROLLBACK PRIVATE DEBIT' },
          { compte_id: accountIds['411'], debit: 0, credit: 250, libelle: 'ROLLBACK PRIVATE CREDIT' }
        ]
      });
    assert.equal(failedEntry.status, 500, failedEntry.text);
  } finally {
    if (previousKeyringForEntry === undefined) delete process.env.AUDIT_LOG_HMAC_KEYRING;
    else process.env.AUDIT_LOG_HMAC_KEYRING = previousKeyringForEntry;
  }

  const [[entryCountAfter]] = await pool.query(
    'SELECT COUNT(*) AS total FROM pro_compta_ecritures WHERE user_id = ? AND libelle = ?',
    [userId, manualLabel]
  );
  const [[manualEventCountAfter]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type = 'accounting.manual_entry.created'",
    [userId]
  );
  assert.equal(Number(entryCountAfter.total), Number(entryCountBefore.total),
    'aucune écriture manuelle ne doit rester après un échec HMAC');
  assert.equal(Number(manualEventCountAfter.total), Number(manualEventCountBefore.total));
  assert.equal((await verifyAuditChain(userId)).valid, true);
});

after(async () => {
  try {
    if (userId) await nettoyerUtilisateur(userId);
  } finally {
    await teardownTestEnvironment();
  }
});
