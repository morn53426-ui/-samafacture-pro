'use strict';

const { pool } = require('../config/db');
const { appendAuditEvent } = require('../utils/audit-ledger');

/**
 * Expire un essai arrivé à échéance et signe la transition dans la même transaction.
 * Le verrou FOR UPDATE et la condition sur trial_status rendent l'opération idempotente.
 */
async function expireTrialIfDue(userId, database = pool) {
  const id = Number(userId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new TypeError('Identifiant de compte invalide pour expirer un essai.');
  }

  const conn = await database.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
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
    if (!account || Number(account.trial_expired) !== 1) {
      await conn.commit();
      return false;
    }

    const [updated] = await conn.query(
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
      }, conn);
    }

    await conn.commit();
    return updated.affectedRows === 1;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { expireTrialIfDue };
