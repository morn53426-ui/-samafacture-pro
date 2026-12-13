'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const {
  pool,
  setupTestDatabase,
  teardownTestEnvironment
} = require('./setup');

const EXPECTED_TABLES = [
  'saas_subscription_price_versions',
  'saas_subscriptions',
  'saas_subscription_consents',
  'saas_subscription_mandates',
  'saas_subscription_periods',
  'saas_subscription_payment_attempts',
  'saas_subscription_webhook_events',
  'saas_subscription_audit_events'
];

before(async () => {
  await setupTestDatabase();
});

after(async () => {
  await teardownTestEnvironment();
});

test('la migration v15 crée les huit tables du moteur SaaS', async () => {
  const [rows] = await pool.query(
    `SELECT TABLE_NAME
     FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME IN (${EXPECTED_TABLES.map(() => '?').join(', ')})`,
    EXPECTED_TABLES
  );

  const actual = rows.map(row => row.TABLE_NAME).sort();
  assert.deepEqual(actual, [...EXPECTED_TABLES].sort());
});

test('la base de test annonce la version de schéma 28 après migration', async () => {
  const [[meta]] = await pool.query(
    'SELECT version FROM _samafacture_schema_meta WHERE id = 1'
  );
  assert.ok(meta);
  assert.equal(Number(meta.version), 28);
});


test('la version 24 expose comptabilité, essai et fréquentation sans activer de paiement ni créer d’essai rétroactif', async () => {
  const [trialColumns] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'
       AND COLUMN_NAME IN ('trial_plan', 'trial_started_at', 'trial_ends_at', 'trial_status')`
  );
  assert.deepEqual(trialColumns.map(row => row.COLUMN_NAME).sort(), [
    'trial_ends_at', 'trial_plan', 'trial_started_at', 'trial_status'
  ]);
  const [[trialStatus]] = await pool.query(
    `SELECT COLUMN_DEFAULT FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'trial_status'`
  );
  assert.equal(trialStatus.COLUMN_DEFAULT, 'not_started');
  const [[paymentMode]] = await pool.query(
    `SELECT COLUMN_DEFAULT FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'depenses' AND COLUMN_NAME = 'mode_reglement'`
  );
  assert.equal(paymentMode.COLUMN_DEFAULT, 'caisse');
  const [eventTable] = await pool.query(
    `SELECT TABLE_NAME FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pro_compta_facture_events'`
  );
  assert.equal(eventTable.length, 1, 'la table des événements comptables doit exister');
});

test('la migration ne crée aucun tarif, abonnement, mandat ni tentative de débit', async () => {
  const tables = [
    'saas_subscription_price_versions',
    'saas_subscriptions',
    'saas_subscription_consents',
    'saas_subscription_mandates',
    'saas_subscription_periods',
    'saas_subscription_payment_attempts',
    'saas_subscription_webhook_events'
  ];

  for (const table of tables) {
    // Les noms proviennent uniquement de la liste statique ci-dessus, jamais d'une entrée HTTP.
    const [[row]] = await pool.query('SELECT COUNT(*) AS total FROM `' + table + '`');
    assert.equal(Number(row.total), 0, table + ' ne doit contenir aucune donnée métier après migration');
  }

  // La table d'audit peut contenir des preuves légitimes de callbacks legacy
  // mis en rapprochement par les tests de paiement exécutés auparavant. Ces
  // événements ne créent ni abonnement, ni mandat, ni tentative de débit.
});

test('la migration SQL reste additive et utilise CREATE TABLE IF NOT EXISTS', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const sql = fs.readFileSync(
    path.join(__dirname, '..', 'database', 'migrations', '010_saas_subscriptions_simulation.sql'),
    'utf8'
  );
  assert.equal((sql.match(/CREATE TABLE IF NOT EXISTS/g) || []).length, 8);
  assert.doesNotMatch(sql, /INSERT INTO|UPDATE users|ALTER TABLE users/i);
  assert.doesNotMatch(sql, /CALL |CREATE TRIGGER|CREATE EVENT/i);
});


test("le lien des paiements historiques vers le moteur SaaS est nullable, unique et protégé par une FK", async () => {
  const [[column]] = await pool.query(
    `SELECT IS_NULLABLE, COLUMN_TYPE
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'abonnement_paiements'
       AND COLUMN_NAME = 'saas_payment_attempt_id'`
  );
  assert.ok(column);
  assert.equal(column.IS_NULLABLE, 'YES');
  assert.equal(column.COLUMN_TYPE, 'bigint unsigned');

  const [[foreignKey]] = await pool.query(
    `SELECT k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME, r.DELETE_RULE
     FROM information_schema.KEY_COLUMN_USAGE k
     JOIN information_schema.REFERENTIAL_CONSTRAINTS r
       ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
      AND r.TABLE_NAME = k.TABLE_NAME
      AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
     WHERE k.CONSTRAINT_SCHEMA = DATABASE()
       AND k.TABLE_NAME = 'abonnement_paiements'
       AND k.CONSTRAINT_NAME = 'fk_abonnement_paiements_saas_attempt'`
  );
  assert.deepEqual(foreignKey, {
    REFERENCED_TABLE_NAME: 'saas_subscription_payment_attempts',
    REFERENCED_COLUMN_NAME: 'id',
    DELETE_RULE: 'SET NULL'
  });

  const [indexes] = await pool.query(
    `SELECT NON_UNIQUE FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'abonnement_paiements'
       AND INDEX_NAME = 'uk_abonnement_paiements_saas_attempt'`
  );
  assert.ok(indexes.length > 0);
  assert.ok(indexes.every(row => Number(row.NON_UNIQUE) === 0));

  const [reconciliationIndexes] = await pool.query(
    `SELECT NON_UNIQUE
     FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'abonnement_paiements'
       AND INDEX_NAME = 'idx_abonnement_paiements_status_id'`
  );
  assert.ok(reconciliationIndexes.length > 0, 'la file de rapprochement doit disposer de son index composé');
  assert.ok(reconciliationIndexes.every(row => Number(row.NON_UNIQUE) === 1));
});
