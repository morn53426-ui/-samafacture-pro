'use strict';

const { pool } = require('../config/db');
const { appendAuditEvent } = require('../utils/audit-ledger');

/**
 * Expire un essai arrivé à échéance dans la transaction déjà détenue par l'appelant.
 * Le verrou de compte et la condition de mise à jour garantissent une seule transition
 * et une seule preuve HMAC, même si plusieurs workers authentifient le compte à la fois.
 */
async function expireTrialWithinTransaction(connection, userId) {
  const id = Number(userId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new TypeError('Identifiant de compte invalide pour expirer un essai.');
  }

  const [rows] = await connection.query(
    `SELECT id, plan, trial_plan, trial_status,
            CASE
              WHEN trial_status = 'trialing'
               AND (trial_ends_at IS NULL OR trial_ends_at <= UTC_TIMESTAMP())
              THEN 1 ELSE 0
            END AS trial_expired
       FROM users
      WHERE id = ?
      LIMIT 1
      FOR UPDATE`,
    [id]
  );
  const account = rows[0];
  if (!account || Number(account.trial_expired) !== 1) return false;

  const [updated] = await connection.query(
    `UPDATE users
        SET plan = 'gratuit', trial_status = 'expired'
      WHERE id = ?
        AND trial_status = 'trialing'
        AND (trial_ends_at IS NULL OR trial_ends_at <= UTC_TIMESTAMP())`,
    [id]
  );

  if (updated.affectedRows === 1) {
    await appendAuditEvent({
      tenantId: id,
      actorUserId: null,
      actorKind: 'system',
      eventType: 'subscription.trial_expired',
      category: 'billing',
      severity: 'medium',
      entityType: 'subscription_trial',
      entityId: String(id),
      outcome: 'success',
      metadata: {
        previous_plan: account.plan,
        trial_plan: account.trial_plan || null,
        new_plan: 'gratuit',
        reason: 'period_elapsed'
      }
    }, connection);
  }

  return updated.affectedRows === 1;
}

/**
 * Variante autonome utilisée par le middleware d'authentification, avant l'entrée
 * dans les routes métier. Les chemins login/Google transmettent leur transaction
 * existante à expireTrialWithinTransaction pour éviter les transactions imbriquées.
 */
async function expireTrialIfDue(userId, database = pool) {
  const connection = await database.getConnection();
  try {
    await connection.beginTransaction();
    const expired = await expireTrialWithinTransaction(connection, userId);
    await connection.commit();
    return expired;
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = { expireTrialIfDue, expireTrialWithinTransaction };
