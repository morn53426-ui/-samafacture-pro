'use strict';

const crypto = require('node:crypto');
const { pool } = require('../config/db');
const {
  nextMonthlyPeriod,
  buildPeriodIdempotencyKey,
  evaluateRenewalSimulation
} = require('./subscription-simulator');

const LOCK_NAME = 'samafacture:saas-subscription-dry-run';
const AUTO_RENEW_CONSENT_SCOPE = 'auto_renewal';
const ALLOWED_ENVIRONMENTS = new Set(['development', 'test']);
const MAX_SUBSCRIPTIONS_PER_PASS = 100;

/**
 * Le moteur ne fonctionne que sur un environnement explicitement local/test
 * et avec un drapeau opt-in. En production, il reste bloqué même si le drapeau
 * est configuré par erreur.
 */
function simulationIsEnabled(env = process.env) {
  return env.SAAS_SUBSCRIPTION_SIMULATION_ENABLED === 'true' &&
    ALLOWED_ENVIRONMENTS.has(env.NODE_ENV);
}

function toUtcIsoFromMysqlDateTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) {
    throw new TypeError('Date de renouvellement SQL invalide.');
  }
  return value.replace(' ', 'T') + 'Z';
}

function buildSimulationAttemptKey(periodKey) {
  return crypto
    .createHash('sha256')
    .update('samafacture-saas-dry-run-attempt:v1:' + periodKey, 'utf8')
    .digest('hex');
}

/**
 * Évalue et persiste une trace de simulation pour les échéances SaaS locales.
 *
 * Ce worker :
 * - exige un consentement explicite non révoqué et un faux mandat "simulation_authorized" ;
 * - écrit uniquement une période "simulation" et une tentative simulée ;
 * - ne contacte aucun fournisseur, ne demande aucun débit et ne modifie ni users.plan
 *   ni les dates de période de l'abonnement ;
 * - s'appuie sur un verrou MySQL, les clés déterministes et les contraintes uniques.
 */
async function runSaasSubscriptionDryRun({ database = pool } = {}) {
  if (!simulationIsEnabled()) {
    return {
      enabled: false,
      busy: false,
      candidates: 0,
      simulated: 0,
      skipped: 0,
      reason: 'SIMULATION_DISABLED'
    };
  }

  const conn = await database.getConnection();
  let lockAcquired = false;
  try {
    const [[lock]] = await conn.query('SELECT GET_LOCK(?, 0) AS acquired', [LOCK_NAME]);
    lockAcquired = Number(lock?.acquired) === 1;
    if (!lockAcquired) {
      return {
        enabled: true,
        busy: true,
        candidates: 0,
        simulated: 0,
        skipped: 0,
        reason: 'SIMULATION_LOCK_BUSY'
      };
    }

    const [[clock]] = await conn.query(
      "SELECT DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%dT%H:%i:%sZ') AS now_iso, " +
      "DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%d %H:%i:%s') AS now_sql"
    );
    const nowIso = clock.now_iso;
    const nowSql = clock.now_sql;

    const [candidates] = await conn.query(
      `SELECT s.id
         FROM saas_subscriptions s
        WHERE s.statut = 'active'
          AND s.auto_renew_enabled = 1
          AND s.cancel_at_period_end = 0
          AND s.cancelled_at IS NULL
          AND s.interval_months = 1
          AND s.plan IN ('starter', 'pro', 'entreprise')
          AND s.amount > 0
          AND CHAR_LENGTH(TRIM(s.currency)) = 3
          AND s.billing_anchor_day BETWEEN 1 AND 31
          AND s.next_renewal_at IS NOT NULL
          AND s.next_renewal_at <= ?
          AND s.current_period_end IS NOT NULL
          AND NOT EXISTS (
            SELECT 1
              FROM saas_subscription_periods p
             WHERE p.subscription_id = s.id
               AND p.period_start = s.current_period_end
          )
          AND EXISTS (
            SELECT 1
              FROM saas_subscription_consents c
             WHERE c.subscription_id = s.id
               AND c.user_id = s.user_id
               AND c.consent_scope = 'auto_renewal'
               AND c.opted_in = 1
               AND c.consented_at IS NOT NULL
               AND c.revoked_at IS NULL
               AND c.amount = s.amount
               AND UPPER(c.currency) = UPPER(s.currency)
               AND c.interval_months = s.interval_months
               AND NOT EXISTS (
                 SELECT 1
                   FROM saas_subscription_consents newer
                  WHERE newer.subscription_id = c.subscription_id
                    AND newer.user_id = c.user_id
                    AND newer.consent_scope = c.consent_scope
                    AND (
                      newer.created_at > c.created_at
                      OR (newer.created_at = c.created_at AND newer.id > c.id)
                    )
               )
          )
          AND EXISTS (
            SELECT 1
              FROM saas_subscription_mandates m
             WHERE m.subscription_id = s.id
               AND m.user_id = s.user_id
               AND m.fournisseur = 'simulation'
               AND m.statut = 'sim_authorized'
               AND m.authorized_at IS NOT NULL
               AND m.revoked_at IS NULL
               AND (m.expires_at IS NULL OR m.expires_at > ?)
               AND NOT EXISTS (
                 SELECT 1
                   FROM saas_subscription_mandates newer
                  WHERE newer.subscription_id = m.subscription_id
                    AND newer.user_id = m.user_id
                    AND (
                      newer.created_at > m.created_at
                      OR (newer.created_at = m.created_at AND newer.id > m.id)
                    )
               )
          )
        ORDER BY s.next_renewal_at ASC, s.id ASC
        LIMIT ?`,
      [nowSql, nowSql, MAX_SUBSCRIPTIONS_PER_PASS]
    );

    let simulated = 0;
    let skipped = 0;

    for (const candidate of candidates) {
      await conn.beginTransaction();
      try {
        const [subscriptionRows] = await conn.query(
          `SELECT *
             FROM saas_subscriptions
            WHERE id = ?
              AND statut = 'active'
              AND auto_renew_enabled = 1
              AND cancel_at_period_end = 0
              AND cancelled_at IS NULL
              AND interval_months = 1
              AND next_renewal_at IS NOT NULL
              AND next_renewal_at <= ?
              AND current_period_end IS NOT NULL
              AND NOT EXISTS (
                SELECT 1
                  FROM saas_subscription_periods p
                 WHERE p.subscription_id = saas_subscriptions.id
                   AND p.period_start = saas_subscriptions.current_period_end
              )
            FOR UPDATE`,
          [candidate.id, nowSql]
        );
        const subscription = subscriptionRows[0];
        const anchorDay = Number(subscription?.billing_anchor_day);
        if (!subscription || !subscription.current_period_end ||
            !Number.isInteger(anchorDay) || anchorDay < 1 || anchorDay > 31) {
          await conn.commit();
          skipped++;
          continue;
        }

        // On lit le dernier consentement (et non le dernier consentement actif) :
        // un opt-out plus récent doit neutraliser un ancien opt-in.
        const [consentRows] = await conn.query(
          `SELECT opted_in, consented_at, revoked_at, amount, currency, interval_months
             FROM saas_subscription_consents
            WHERE subscription_id = ? AND user_id = ? AND consent_scope = ?
            ORDER BY created_at DESC, id DESC
            LIMIT 1
            FOR UPDATE`,
          [subscription.id, subscription.user_id, AUTO_RENEW_CONSENT_SCOPE]
        );
        const consent = consentRows[0];
        const consentActive = !!consent &&
          Number(consent.opted_in) === 1 &&
          !!consent.consented_at &&
          !consent.revoked_at &&
          Number(consent.amount) === Number(subscription.amount) &&
          String(consent.currency).toUpperCase() === String(subscription.currency).toUpperCase() &&
          Number(consent.interval_months) === Number(subscription.interval_months);

        // Le dry-run refuse volontairement un mandat réel, même "authorized".
        // Seul le faux fournisseur local et son statut dédié sont acceptés.
        const [mandateRows] = await conn.query(
          `SELECT id, fournisseur, statut, authorized_at, revoked_at, expires_at
             FROM saas_subscription_mandates
            WHERE subscription_id = ? AND user_id = ?
            ORDER BY created_at DESC, id DESC
            LIMIT 1
            FOR UPDATE`,
          [subscription.id, subscription.user_id]
        );
        const mandate = mandateRows[0] || null;
        const mandateActive = !!mandate &&
          mandate.fournisseur === 'simulation' &&
          mandate.statut === 'sim_authorized' &&
          !!mandate.authorized_at &&
          !mandate.revoked_at &&
          (!mandate.expires_at || String(mandate.expires_at) > nowSql);

        const periodStart = String(subscription.current_period_end).slice(0, 10);
        const dueAt = toUtcIsoFromMysqlDateTime(String(subscription.next_renewal_at));
        const evaluation = evaluateRenewalSimulation({
          subscription: {
            id: subscription.id,
            statut: subscription.statut,
            auto_renew_enabled: subscription.auto_renew_enabled,
            consent_active: consentActive ? 1 : 0,
            mandate_status: mandateActive ? 'simulation_authorized' : null,
            next_renewal_at: dueAt,
            next_period_start: periodStart,
            amount: subscription.amount,
            currency: subscription.currency
          },
          now: nowIso,
          simulationEnabled: true
        });

        if (!evaluation.eligible ||
            !['starter', 'pro', 'entreprise'].includes(subscription.plan)) {
          await conn.commit();
          skipped++;
          continue;
        }

        const nextPeriod = nextMonthlyPeriod(periodStart, anchorDay);
        const periodIdempotencyKey = buildPeriodIdempotencyKey(subscription.id, periodStart);
        const [existingPeriods] = await conn.query(
          `SELECT id
             FROM saas_subscription_periods
            WHERE subscription_id = ? AND period_start = ?
            FOR UPDATE`,
          [subscription.id, periodStart]
        );
        if (existingPeriods.length) {
          // Une période déjà réservée (simulée ou réelle) ne doit jamais être dupliquée.
          await conn.commit();
          skipped++;
          continue;
        }

        const [[sequence]] = await conn.query(
          'SELECT COALESCE(MAX(sequence_number), 0) + 1 AS next_sequence FROM saas_subscription_periods WHERE subscription_id = ?',
          [subscription.id]
        );

        const [periodInsert] = await conn.query(
          `INSERT INTO saas_subscription_periods
             (subscription_id, sequence_number, period_start, period_end, amount, currency,
              statut, idempotency_key, due_at)
           VALUES (?, ?, ?, ?, ?, ?, 'simulation', ?, ?)`,
          [
            subscription.id,
            Number(sequence.next_sequence),
            periodStart,
            nextPeriod.periodEnd,
            evaluation.amount,
            evaluation.currency,
            periodIdempotencyKey,
            subscription.next_renewal_at
          ]
        );

        const attemptKey = buildSimulationAttemptKey(periodIdempotencyKey);
        await conn.query(
          `INSERT INTO saas_subscription_payment_attempts
             (subscription_id, period_id, mandate_id, fournisseur, attempt_number,
              idempotency_key, amount, currency, statut, result_code, simulated, completed_at)
           VALUES (?, ?, ?, 'simulation', 1, ?, ?, ?, 'simulated', 'DRY_RUN_READY', 1, UTC_TIMESTAMP())`,
          [
            subscription.id,
            periodInsert.insertId,
            mandate.id,
            attemptKey,
            evaluation.amount,
            evaluation.currency
          ]
        );

        await conn.query(
          `INSERT INTO saas_subscription_audit_events
             (subscription_id, user_id, event_type, actor_type, details_json)
           VALUES (?, ?, 'renewal_dry_run', 'system', ?)`,
          [
            subscription.id,
            subscription.user_id,
            JSON.stringify({
              mode: 'dry_run',
              period_start: periodStart,
              period_end: nextPeriod.periodEnd,
              amount: evaluation.amount,
              currency: evaluation.currency,
              idempotency_key: periodIdempotencyKey,
              charge_requested: false,
              provider_call_made: false,
              plan_change_requested: false
            })
          ]
        );

        // Ne pas prolonger l'abonnement ni recalculer sa prochaine échéance :
        // une simulation n'est pas un paiement confirmé.
        await conn.commit();
        simulated++;
      } catch (err) {
        await conn.rollback().catch(() => {});
        throw err;
      }
    }

    return {
      enabled: true,
      busy: false,
      candidates: candidates.length,
      simulated,
      skipped,
      limitReached: candidates.length === MAX_SUBSCRIPTIONS_PER_PASS
    };
  } finally {
    if (lockAcquired) {
      await conn.query('SELECT RELEASE_LOCK(?)', [LOCK_NAME]).catch(() => {});
    }
    conn.release();
  }
}

module.exports = {
  simulationIsEnabled,
  runSaasSubscriptionDryRun
};
