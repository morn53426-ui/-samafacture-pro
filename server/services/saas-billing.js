'use strict';

// Abonnements prépayés (1, 3, 6, 9 ou 12 mois, sans débit automatique).
// Les périodes sont des dates civiles à l'heure de Dakar (UTC+0) et current_period_end
// est exclusif : l'accès s'arrête au début de ce jour.
const crypto = require('node:crypto');
const { pool } = require('../config/db');
const { appendAuditEvent } = require('../utils/audit-ledger');
const { encryptEmailPayload } = require('../utils/email-outbox-crypto');
const { TRIAL_DAYS } = require('../utils/free-trial');
const { expireTrialIfDue } = require('./free-trial-lifecycle');

const PLANS = Object.freeze(['starter', 'pro', 'entreprise']);
const DURATIONS = Object.freeze([1, 3, 6, 9, 12]);
const PLAN_NAMES = Object.freeze({ starter: 'Standard', pro: 'Pro', entreprise: 'Entreprise' });

class BillingError extends Error {
  constructor(code, message, status = 409) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const isPrepaidCheckoutEnabled = () => process.env.SAAS_PREPAID_CHECKOUT_ENABLED === 'true';

const today = (now = new Date()) => now.toISOString().slice(0, 10);
const civil = value => (value instanceof Date ? value.toISOString() : String(value)).slice(0, 10);
const daysBetween = (from, to) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000);

/** Ajoute des mois civils en conservant le jour d'ancrage (31 janvier + 1 mois = 28/29 février). */
function addMonths(date, months, anchorDay) {
  const [year, month, day] = date.split('-').map(Number);
  const index = year * 12 + month - 1 + months;
  const y = Math.floor(index / 12);
  const m = index % 12;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(anchorDay || day, last))).toISOString().slice(0, 10);
}

async function inTransaction(task) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await task(conn);
    await conn.commit();
    return result;
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

function parseSetting(value) {
  if (value && typeof value === 'object') return value;
  try { return JSON.parse(value); } catch (_) { return null; }
}

async function readSettings(db = pool) {
  const [rows] = await db.query("SELECT setting_key, setting_value FROM sunupilot_admin_settings WHERE setting_key LIKE 'saas:%'");
  return new Map(rows.map(row => [row.setting_key, parseSetting(row.setting_value)]));
}

async function getTrialDays(db = pool) {
  const [rows] = await db.query("SELECT setting_value FROM sunupilot_admin_settings WHERE setting_key = 'saas:trial' LIMIT 1");
  const days = Number(parseSetting(rows[0]?.setting_value)?.days);
  return Number.isInteger(days) && days >= 1 && days <= 90 ? days : TRIAL_DAYS;
}

/** Formules et prix publiés. Aucun prix n'est inventé : sans tarif actif, la durée n'existe pas. */
async function getCatalogue() {
  const settings = await readSettings();
  const [prices] = await pool.query(
    "SELECT id, plan, interval_months, amount, currency FROM saas_subscription_price_versions " +
    "WHERE statut = 'active' AND currency = 'XOF' AND (valid_from IS NULL OR valid_from <= UTC_TIMESTAMP()) " +
    "AND (valid_until IS NULL OR valid_until > UTC_TIMESTAMP()) ORDER BY version DESC"
  );
  return PLANS.map(plan => {
    const config = settings.get('saas:plan:' + plan) || {};
    const durations = DURATIONS.map(months => {
      const price = prices.find(p => p.plan === plan && Number(p.interval_months) === months);
      const amount = Number(price?.amount);
      return price && Number.isSafeInteger(amount) && amount > 0
        ? { months, amount, currency: price.currency, price_version_id: Number(price.id) }
        : null;
    }).filter(Boolean);
    return {
      plan,
      nom: config.nom || PLAN_NAMES[plan],
      description: config.description || '',
      avantages: Array.isArray(config.avantages) ? config.avantages : [],
      limites: Array.isArray(config.limites) ? config.limites : [],
      actif: config.actif !== false,
      durations
    };
  });
}

async function activeSubscription(db, userId, lock = false) {
  const [rows] = await db.query(
    "SELECT * FROM saas_subscriptions WHERE user_id = ? AND statut = 'active' " +
    'ORDER BY current_period_end DESC, id DESC LIMIT 1' + (lock ? ' FOR UPDATE' : ''),
    [userId]
  );
  return rows[0] || null;
}

async function recordEvent(conn, { userId, subscriptionId, eventType, actorId = null, details }) {
  await conn.query(
    'INSERT INTO saas_subscription_audit_events (subscription_id, user_id, event_type, actor_type, actor_user_id, details_json) VALUES (?, ?, ?, ?, ?, ?)',
    [subscriptionId, userId, eventType, actorId ? 'platform_admin' : 'system', actorId, JSON.stringify(details)]
  );
  await appendAuditEvent({
    tenantId: Number(userId), actorUserId: actorId, actorKind: actorId ? 'platform_admin' : 'system',
    eventType: 'subscription.' + eventType, category: 'billing', severity: 'medium',
    entityType: 'subscription', entityId: String(subscriptionId), outcome: 'success', metadata: details
  }, conn);
}

/**
 * Ouvre ou prolonge un abonnement. L'appelant détient déjà le verrou du compte.
 * Avant expiration : la durée s'ajoute à la date de fin. Après : elle part d'aujourd'hui.
 */
async function extendWithinTransaction(conn, { userId, plan, months, days, amount, priceVersionId = null, key, actorId = null, reason = null, eventType }) {
  const now = today();
  let sub = await activeSubscription(conn, userId, true);
  if (sub && civil(sub.current_period_end) <= now) {
    await conn.query("UPDATE saas_subscriptions SET statut = 'expired', ended_at = UTC_TIMESTAMP() WHERE id = ?", [sub.id]);
    sub = null;
  }
  if (sub && sub.plan !== plan) {
    throw new BillingError('CHANGEMENT_DE_FORMULE_NON_PRIS_EN_CHARGE',
      'Un abonnement ' + PLAN_NAMES[sub.plan] + ' est en cours jusqu’au ' + civil(sub.current_period_end) +
      '. Renouvelez la même formule, ou changez à son expiration pour ne perdre aucun jour payé.');
  }

  const start = sub ? civil(sub.current_period_end) : now;
  const anchor = sub ? Number(sub.billing_anchor_day) : Number(now.slice(8, 10));
  const end = days
    ? new Date(Date.parse(start + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10)
    : addMonths(start, months, anchor);
  const newAnchor = days ? Number(end.slice(8, 10)) : anchor;

  let subscriptionId = sub?.id;
  if (sub) {
    await conn.query(
      'UPDATE saas_subscriptions SET current_period_end = ?, billing_anchor_day = ?, amount = ?, interval_months = ? WHERE id = ?',
      [end, newAnchor, amount, months || 1, sub.id]
    );
  } else {
    const [created] = await conn.query(
      "INSERT INTO saas_subscriptions (user_id, price_version_id, plan, statut, amount, currency, interval_months, billing_anchor_day, current_period_start, current_period_end) " +
      "VALUES (?, ?, ?, 'active', ?, 'XOF', ?, ?, ?, ?)",
      [userId, priceVersionId, plan, amount, months || 1, newAnchor, start, end]
    );
    subscriptionId = created.insertId;
  }

  const [[{ next }]] = await conn.query(
    'SELECT COALESCE(MAX(sequence_number), 0) + 1 AS next FROM saas_subscription_periods WHERE subscription_id = ?', [subscriptionId]
  );
  const [period] = await conn.query(
    "INSERT INTO saas_subscription_periods (subscription_id, sequence_number, period_start, period_end, amount, currency, statut, idempotency_key, paid_at) " +
    "VALUES (?, ?, ?, ?, ?, 'XOF', ?, ?, UTC_TIMESTAMP())",
    [subscriptionId, next, start, end, amount, actorId ? 'granted' : 'paid', crypto.createHash('sha256').update(key).digest('hex')]
  );
  // Un essai en cours est clos : il ne doit plus pouvoir rétrograder un compte abonné.
  await conn.query("UPDATE users SET plan = ?, trial_status = IF(trial_status = 'trialing', 'converted', trial_status) WHERE id = ?", [plan, userId]);
  await recordEvent(conn, {
    userId, subscriptionId, actorId, eventType,
    details: { plan, months: months || null, days: days || null, amount, period_start: start, period_end: end, reason }
  });
  return { subscriptionId: Number(subscriptionId), periodId: Number(period.insertId), start, end };
}

/** Règlement d'un paiement prépayé confirmé par le prestataire. Idempotent. */
async function settlePrepaidPayment(paymentId, userId) {
  return inTransaction(async conn => {
    await conn.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [userId]);
    const [[payment]] = await conn.query('SELECT * FROM abonnement_paiements WHERE id = ? AND user_id = ? FOR UPDATE', [paymentId, userId]);
    if (!payment || !['en_attente', 'expiree'].includes(payment.statut)) return false;

    let extension;
    try {
      extension = await extendWithinTransaction(conn, {
        userId, plan: payment.plan, months: Number(payment.interval_months), amount: Number(payment.montant),
        priceVersionId: payment.price_version_id, key: 'prepaid:payment:' + payment.id, eventType: 'payment_settled'
      });
    } catch (error) {
      if (!(error instanceof BillingError)) throw error;
      // L'argent est reçu mais la période ne peut pas être ouverte : rapprochement manuel.
      await conn.query("UPDATE abonnement_paiements SET statut = 'a_rapprocher', paid_at = UTC_TIMESTAMP() WHERE id = ?", [payment.id]);
      await appendAuditEvent({
        tenantId: Number(userId), actorUserId: null, actorKind: 'system', eventType: 'subscription.payment_needs_review',
        category: 'billing', severity: 'high', entityType: 'subscription_payment', entityId: String(payment.id),
        outcome: 'failure', metadata: { code: error.code }
      }, conn);
      return true;
    }
    await conn.query("UPDATE abonnement_paiements SET statut = 'payee', paid_at = UTC_TIMESTAMP(), saas_period_id = ? WHERE id = ?", [extension.periodId, payment.id]);
    return true;
  });
}

async function expireSubscriptionIfDue(userId) {
  return inTransaction(async conn => {
    await conn.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [userId]);
    const sub = await activeSubscription(conn, userId, true);
    if (!sub || !sub.current_period_end || civil(sub.current_period_end) > today()) return false;
    await conn.query("UPDATE saas_subscriptions SET statut = 'expired', ended_at = UTC_TIMESTAMP() WHERE id = ?", [sub.id]);
    // Seule la formule ouverte par cet abonnement est retirée. Aucune donnée n'est supprimée.
    await conn.query("UPDATE users SET plan = 'gratuit' WHERE id = ? AND plan = ?", [userId, sub.plan]);
    await recordEvent(conn, { userId, subscriptionId: sub.id, eventType: 'expired', details: { plan: sub.plan, period_end: civil(sub.current_period_end) } });
    return true;
  });
}

// --- Notifications ---------------------------------------------------------

/** Un seul rappel pertinent par passage : on ne rattrape pas un J-7 quand il reste 2 jours. */
function reminderKind(daysLeft, scope) {
  if (daysLeft < -7 || daysLeft > 7) return null;
  if (daysLeft < 0) return 'after';
  if (daysLeft === 0) return 'j0';
  if (daysLeft === 1) return 'j1';
  if (daysLeft <= 3) return 'j3';
  return scope === 'trial' ? null : 'j7';
}

function reminderMessage({ scope, kind, end, nom, daysLeft }) {
  const what = scope === 'trial' ? 'votre essai gratuit' : 'votre abonnement';
  const date = new Intl.DateTimeFormat('fr-SN', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(end + 'T00:00:00Z'));
  const link = String(process.env.APP_URL || '').replace(/\/$/, '') + '/abonnement.html';
  let subject;
  let body;
  if (kind === 'after') {
    subject = 'Sunupilot : comment reprendre votre formule';
    body = 'La période de ' + what + ' est terminée depuis le ' + date + '. Vos données, clients et factures sont conservés. Pour retrouver les fonctionnalités payantes, choisissez une formule et une durée.';
  } else if (kind === 'j0') {
    subject = 'Sunupilot : ' + what + ' expire aujourd’hui';
    body = 'La période de ' + what + ' se termine aujourd’hui, le ' + date + '. Vos données sont conservées.';
  } else {
    subject = 'Sunupilot : ' + what + ' expire dans ' + daysLeft + ' jour' + (daysLeft > 1 ? 's' : '');
    body = 'La période de ' + what + ' se termine le ' + date + '. Un renouvellement avant cette date ajoute la nouvelle durée à la date actuelle : aucun jour payé n’est perdu.';
  }
  return { subject, text: 'Bonjour ' + (nom || '') + ',\n\n' + body + '\n\nFormules et renouvellement : ' + link + '\n\nAucun prélèvement automatique n’est effectué.\n' };
}

async function queueReminder({ userId, email, nom, scope, end }) {
  const daysLeft = daysBetween(today(), end);
  const kind = reminderKind(daysLeft, scope);
  if (!kind || !email) return false;
  return inTransaction(async conn => {
    const [inserted] = await conn.query(
      'INSERT IGNORE INTO saas_notifications (user_id, scope, kind, period_end) VALUES (?, ?, ?, ?)', [userId, scope, kind, end]
    );
    if (inserted.affectedRows !== 1) return false;
    await conn.query(
      "INSERT INTO email_outbox (owner_user_id, entity_type, entity_id, idempotency_key, payload_enc) VALUES (?, 'subscription_reminder', ?, ?, ?)",
      [userId, inserted.insertId,
        crypto.createHash('sha256').update('subscription_reminder:' + inserted.insertId).digest('hex'),
        encryptEmailPayload({ to: email, ...reminderMessage({ scope, kind, end, nom, daysLeft }) })]
    );
    return true;
  });
}

/** Faux si l'échéance annoncée n'est plus d'actualité (renouvellement, paiement, compte fermé). */
async function isReminderStillRelevant(notificationId) {
  const [[notification]] = await pool.query(
    'SELECT n.user_id, n.scope, n.period_end, u.closed_at, u.trial_status, ' +
    'CASE WHEN u.trial_ends_at IS NOT NULL AND u.trial_ends_at <= UTC_TIMESTAMP() THEN 1 ELSE 0 END AS trial_period_elapsed ' +
    'FROM saas_notifications n JOIN users u ON u.id = n.user_id WHERE n.id = ?',
    [notificationId]
  );
  if (!notification || notification.closed_at) return false;

  if (notification.scope === 'trial') {
    // Un essai volontairement abandonné passe aussi à "expired", mais sa date
    // de fin est encore future. Ne pas envoyer après ce choix explicite.
    if (!['trialing', 'expired'].includes(notification.trial_status)) return false;
    if (notification.trial_status === 'expired' && Number(notification.trial_period_elapsed) !== 1) return false;

    // La création d'un abonnement convertit l'essai. Ce contrôle protège aussi
    // les données historiques incohérentes où le statut d'essai serait en retard.
    const [[{ subscriptions }]] = await pool.query(
      'SELECT COUNT(*) AS subscriptions FROM saas_subscriptions WHERE user_id = ?',
      [notification.user_id]
    );
    return Number(subscriptions) === 0;
  }

  if (notification.scope !== 'subscription') return false;

  // Le rappel doit encore correspondre à une période existante et non annulée.
  // Une annulation administrative ne doit pas laisser partir un ancien email.
  const [[periods]] = await pool.query(
    "SELECT " +
    "SUM(CASE WHEN current_period_end = ? AND statut IN ('active', 'expired') THEN 1 ELSE 0 END) AS matching_period, " +
    "SUM(CASE WHEN statut = 'active' AND current_period_end > ? THEN 1 ELSE 0 END) AS later " +
    'FROM saas_subscriptions WHERE user_id = ?',
    [notification.period_end, notification.period_end, notification.user_id]
  );
  return Number(periods?.matching_period || 0) > 0 && Number(periods?.later || 0) === 0;
}

async function queueDueReminders() {
  const [subscriptions] = await pool.query(
    "SELECT s.user_id, u.email, u.nom, MAX(s.current_period_end) AS end FROM saas_subscriptions s JOIN users u ON u.id = s.user_id " +
    "WHERE u.closed_at IS NULL AND s.statut IN ('active','expired') GROUP BY s.user_id, u.email, u.nom " +
    'HAVING end BETWEEN DATE_SUB(UTC_DATE(), INTERVAL 7 DAY) AND DATE_ADD(UTC_DATE(), INTERVAL 7 DAY)'
  );
  const [trials] = await pool.query(
    "SELECT u.id AS user_id, u.email, u.nom, DATE(u.trial_ends_at) AS end FROM users u " +
    "WHERE u.closed_at IS NULL AND u.trial_status IN ('trialing','expired') " +
    'AND u.trial_ends_at >= DATE_SUB(UTC_DATE(), INTERVAL 7 DAY) AND u.trial_ends_at < DATE_ADD(UTC_DATE(), INTERVAL 4 DAY) ' +
    'AND NOT EXISTS (SELECT 1 FROM saas_subscriptions s WHERE s.user_id = u.id) ' +
    "AND NOT EXISTS (SELECT 1 FROM pro_audit_events a WHERE a.tenant_id = u.id AND a.event_type = 'subscription.trial_cancelled')"
  );
  let queued = 0;
  for (const [scope, rows] of [['subscription', subscriptions], ['trial', trials]]) {
    for (const row of rows) {
      if (await queueReminder({ userId: row.user_id, email: row.email, nom: row.nom, scope, end: civil(row.end) })) queued++;
    }
  }
  return queued;
}

/** Passage planifié : expire les essais et abonnements échus puis prépare les e-mails. */
async function runSubscriptionMaintenance() {
  const [trials] = await pool.query("SELECT id FROM users WHERE trial_status = 'trialing' AND trial_ends_at <= UTC_TIMESTAMP()");
  for (const { id } of trials) await expireTrialIfDue(id);
  const [subs] = await pool.query("SELECT DISTINCT user_id FROM saas_subscriptions WHERE statut = 'active' AND current_period_end <= UTC_DATE()");
  for (const { user_id: id } of subs) await expireSubscriptionIfDue(id);
  return { queued: await queueDueReminders() };
}

module.exports = {
  PLANS, DURATIONS, BillingError, isPrepaidCheckoutEnabled, addMonths, civil, today, reminderKind, inTransaction,
  getTrialDays, getCatalogue, activeSubscription, extendWithinTransaction, recordEvent, settlePrepaidPayment,
  expireSubscriptionIfDue, queueDueReminders, isReminderStillRelevant, runSubscriptionMaintenance
};
