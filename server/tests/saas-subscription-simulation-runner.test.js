'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const {
  pool,
  setupTestDatabase,
  emailDeTest,
  teardownTestEnvironment
} = require('./setup');
const {
  runSaasSubscriptionDryRun
} = require('../services/saas-subscription-simulation-runner');
const { nextMonthlyPeriod } = require('../services/subscription-simulator');

const createdUserIds = [];

before(async () => {
  await setupTestDatabase();
});

after(async () => {
  for (const userId of createdUserIds) {
    // Le journal d'audit conserve volontairement ses événements quand un compte disparaît.
    // On retire uniquement les événements de ce fixture de test avant la suppression du compte.
    await pool.query('DELETE FROM saas_subscription_audit_events WHERE user_id = ?', [userId]);
    await pool.query('DELETE FROM users WHERE id = ?', [userId]);
  }
  await teardownTestEnvironment();
});

async function createFixture({
  consent = 'active',
  mandate = 'simulation',
  plan = 'pro',
  due = true,
  subscriptionAmount = 15000,
  consentAmount = 15000,
  cancelAtPeriodEnd = false
} = {}) {
  const [userInsert] = await pool.query(
    'INSERT INTO users (nom, email, password_hash, entreprise_nom) VALUES (?, ?, ?, ?)',
    ['Test SaaS Dry Run', emailDeTest('saas-dry-run'), 'hash-test-inutilisable', 'Entreprise de test']
  );
  const userId = userInsert.insertId;
  createdUserIds.push(userId);

  const renewalAtSql = due
    ? 'DATE_SUB(UTC_TIMESTAMP(), INTERVAL 2 MINUTE)'
    : 'DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 DAY)';
  const [subscriptionInsert] = await pool.query(
    `INSERT INTO saas_subscriptions
       (user_id, plan, statut, amount, currency, interval_months, billing_anchor_day,
        billing_timezone, current_period_start, current_period_end, next_renewal_at, auto_renew_enabled, cancel_at_period_end)
     VALUES (?, ?, 'active', ?, 'XOF', 1, 29, 'Africa/Dakar',
             DATE_SUB(UTC_DATE(), INTERVAL 1 MONTH), UTC_DATE(), ${renewalAtSql}, 1, ?)`,
    [userId, plan, subscriptionAmount, cancelAtPeriodEnd ? 1 : 0]
  );
  const subscriptionId = subscriptionInsert.insertId;

  const addConsent = async (optedIn, revokedAt = null) => {
    await pool.query(
      `INSERT INTO saas_subscription_consents
         (subscription_id, user_id, consent_scope, opted_in, amount, currency, interval_months,
          terms_version, terms_sha256, terms_snapshot, consented_at, revoked_at)
       VALUES (?, ?, 'auto_renewal', ?, ?, 'XOF', 1, 'dry-run-test-v1', ?, ?, UTC_TIMESTAMP(), ?)`,
      [
        subscriptionId,
        userId,
        optedIn ? 1 : 0,
        consentAmount,
        'a'.repeat(64),
        JSON.stringify({ test_fixture: true, opted_in: !!optedIn }),
        revokedAt
      ]
    );
  };

  if (consent === 'active') {
    await addConsent(true);
  } else if (consent === 'revoked') {
    await addConsent(true);
    await addConsent(false, new Date().toISOString().slice(0, 19).replace('T', ' '));
  } else if (consent === 'opted_out') {
    await addConsent(false);
  }

  if (mandate !== 'none') {
    const isRealMandate = mandate === 'real';
    await pool.query(
      `INSERT INTO saas_subscription_mandates
         (subscription_id, user_id, fournisseur, provider_mandate_reference, statut,
          authorized_at, revoked_at, expires_at)
       VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP(), ?, ?)`,
      [
        subscriptionId,
        userId,
        isRealMandate ? 'wave' : 'simulation',
        'dry-run-mandate-' + subscriptionId,
        isRealMandate ? 'authorized' : 'sim_authorized',
        mandate === 'revoked' ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null,
        mandate === 'expired' ? '2000-01-01 00:00:00' : null
      ]
    );
  }

  return { userId, subscriptionId };
}

async function withSimulationFlag(enabled, task, nodeEnv = 'test') {
  const previousFlag = process.env.SAAS_SUBSCRIPTION_SIMULATION_ENABLED;
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.SAAS_SUBSCRIPTION_SIMULATION_ENABLED = enabled ? 'true' : 'false';
  process.env.NODE_ENV = nodeEnv;
  try {
    return await task();
  } finally {
    if (previousFlag === undefined) delete process.env.SAAS_SUBSCRIPTION_SIMULATION_ENABLED;
    else process.env.SAAS_SUBSCRIPTION_SIMULATION_ENABLED = previousFlag;
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
}

test('la simulation est désactivée par défaut et ne crée aucune période', async () => {
  const fixture = await createFixture({ due: false });
  await withSimulationFlag(false, async () => {
    const result = await runSaasSubscriptionDryRun();
    assert.equal(result.enabled, false);
    assert.equal(result.reason, 'SIMULATION_DISABLED');
  });

  const [[periods]] = await pool.query(
    'SELECT COUNT(*) AS total FROM saas_subscription_periods WHERE subscription_id = ?',
    [fixture.subscriptionId]
  );
  assert.equal(Number(periods.total), 0);
});

test('un environnement production reste bloqué même si le drapeau local est activé', async () => {
  const fixture = await createFixture({ due: false });
  await withSimulationFlag(true, async () => {
    const result = await runSaasSubscriptionDryRun();
    assert.equal(result.enabled, false);
    assert.equal(result.reason, 'SIMULATION_DISABLED');
  }, 'production');

  const [[periods]] = await pool.query(
    'SELECT COUNT(*) AS total FROM saas_subscription_periods WHERE subscription_id = ?',
    [fixture.subscriptionId]
  );
  assert.equal(Number(periods.total), 0);
});

test('un échéancier dû crée une période et une tentative simulées sans débit ni changement de plan', async () => {
  const fixture = await createFixture();
  const [[beforeUser]] = await pool.query(
    'SELECT plan FROM users WHERE id = ?',
    [fixture.userId]
  );
  const [[beforeSubscription]] = await pool.query(
    'SELECT current_period_end, next_renewal_at, auto_renew_enabled FROM saas_subscriptions WHERE id = ?',
    [fixture.subscriptionId]
  );

  const originalFetch = global.fetch;
  let providerCalls = 0;
  global.fetch = async () => {
    providerCalls++;
    throw new Error('Un fournisseur ne doit jamais être appelé par la simulation locale.');
  };

  try {
    await withSimulationFlag(true, async () => {
      const result = await runSaasSubscriptionDryRun();
      assert.equal(result.enabled, true);
      assert.equal(result.busy, false);
      assert.equal(result.candidates, 1);
      assert.equal(result.simulated, 1);
      assert.equal(result.skipped, 0);
    });
  } finally {
    global.fetch = originalFetch;
  }

  const [[period]] = await pool.query(
    `SELECT period_start, period_end, statut, idempotency_key, due_at
       FROM saas_subscription_periods
      WHERE subscription_id = ?`,
    [fixture.subscriptionId]
  );
  const [[attempt]] = await pool.query(
    `SELECT fournisseur, statut, simulated, result_code, provider_reference
       FROM saas_subscription_payment_attempts
      WHERE subscription_id = ?`,
    [fixture.subscriptionId]
  );
  const [[audit]] = await pool.query(
    `SELECT event_type, details_json FROM saas_subscription_audit_events
      WHERE subscription_id = ?`,
    [fixture.subscriptionId]
  );
  const [[afterUser]] = await pool.query('SELECT plan FROM users WHERE id = ?', [fixture.userId]);
  const [[afterSubscription]] = await pool.query(
    'SELECT current_period_end, next_renewal_at, auto_renew_enabled FROM saas_subscriptions WHERE id = ?',
    [fixture.subscriptionId]
  );

  const expectedEnd = nextMonthlyPeriod(String(beforeSubscription.current_period_end), 29).periodEnd;
  assert.equal(String(period.period_start), String(beforeSubscription.current_period_end));
  assert.equal(String(period.period_end), expectedEnd);
  assert.equal(period.statut, 'simulation');
  assert.match(period.idempotency_key, /^[a-f0-9]{64}$/);
  assert.ok(period.due_at);
  assert.equal(attempt.fournisseur, 'simulation');
  assert.equal(attempt.statut, 'simulated');
  assert.equal(Number(attempt.simulated), 1);
  assert.equal(attempt.result_code, 'DRY_RUN_READY');
  assert.equal(attempt.provider_reference, null);
  assert.equal(audit.event_type, 'renewal_dry_run');
  assert.equal(JSON.parse(audit.details_json).charge_requested, false);
  assert.equal(JSON.parse(audit.details_json).provider_call_made, false);
  assert.equal(providerCalls, 0);
  assert.equal(afterUser.plan, beforeUser.plan);
  assert.equal(String(afterSubscription.current_period_end), String(beforeSubscription.current_period_end));
  assert.equal(String(afterSubscription.next_renewal_at), String(beforeSubscription.next_renewal_at));
  assert.equal(Number(afterSubscription.auto_renew_enabled), Number(beforeSubscription.auto_renew_enabled));
});

test('deux passages successifs ne créent jamais une seconde période ni tentative', async () => {
  const fixture = await createFixture();

  await withSimulationFlag(true, async () => {
    const first = await runSaasSubscriptionDryRun();
    const second = await runSaasSubscriptionDryRun();
    assert.equal(first.simulated, 1);
    assert.equal(second.simulated, 0);
    assert.equal(second.candidates, 0);
    assert.equal(second.skipped, 0);
  });

  const [[counts]] = await pool.query(
    `SELECT
       (SELECT COUNT(*) FROM saas_subscription_periods WHERE subscription_id = ?) AS periods,
       (SELECT COUNT(*) FROM saas_subscription_payment_attempts WHERE subscription_id = ?) AS attempts,
       (SELECT COUNT(*) FROM saas_subscription_audit_events WHERE subscription_id = ?) AS audit_events`,
    [fixture.subscriptionId, fixture.subscriptionId, fixture.subscriptionId]
  );
  assert.equal(Number(counts.periods), 1);
  assert.equal(Number(counts.attempts), 1);
  assert.equal(Number(counts.audit_events), 1);
});

test('des exécutions concurrentes ne créent qu’une seule période et une seule tentative', async () => {
  const fixture = await createFixture();

  await withSimulationFlag(true, async () => {
    const results = await Promise.all([
      runSaasSubscriptionDryRun(),
      runSaasSubscriptionDryRun()
    ]);
    assert.equal(results.reduce((sum, result) => sum + result.simulated, 0), 1);
  });

  const [[counts]] = await pool.query(
    `SELECT
       (SELECT COUNT(*) FROM saas_subscription_periods WHERE subscription_id = ?) AS periods,
       (SELECT COUNT(*) FROM saas_subscription_payment_attempts WHERE subscription_id = ?) AS attempts`,
    [fixture.subscriptionId, fixture.subscriptionId]
  );
  assert.equal(Number(counts.periods), 1);
  assert.equal(Number(counts.attempts), 1);
});

test('un consentement absent/révoqué ou un mandat réel, révoqué ou expiré bloque la simulation', async () => {
  const fixtures = [
    await createFixture({ consent: 'none' }),
    await createFixture({ consent: 'revoked' }),
    await createFixture({ mandate: 'none' }),
    await createFixture({ mandate: 'real' }),
    await createFixture({ mandate: 'revoked' }),
    await createFixture({ mandate: 'expired' })
  ];

  await withSimulationFlag(true, async () => {
    const result = await runSaasSubscriptionDryRun();
    assert.equal(result.simulated, 0);
    assert.equal(result.candidates, 0);
    assert.equal(result.skipped, 0);
  });

  for (const fixture of fixtures) {
    const [[periods]] = await pool.query(
      'SELECT COUNT(*) AS total FROM saas_subscription_periods WHERE subscription_id = ?',
      [fixture.subscriptionId]
    );
    assert.equal(Number(periods.total), 0);
  }
});


test('un consentement dont le montant diffère ou une résiliation planifiée exclut le renouvellement simulé', async () => {
  const mismatchedConsent = await createFixture({ consentAmount: 12000 });
  const scheduledCancellation = await createFixture({ cancelAtPeriodEnd: true });

  await withSimulationFlag(true, async () => {
    const result = await runSaasSubscriptionDryRun();
    assert.equal(result.candidates, 0);
    assert.equal(result.simulated, 0);
  });

  for (const fixture of [mismatchedConsent, scheduledCancellation]) {
    const [[periods]] = await pool.query(
      'SELECT COUNT(*) AS total FROM saas_subscription_periods WHERE subscription_id = ?',
      [fixture.subscriptionId]
    );
    assert.equal(Number(periods.total), 0);
  }
});
