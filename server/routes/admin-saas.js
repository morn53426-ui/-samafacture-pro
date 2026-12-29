'use strict';

// Monté sous /api/admin/saas, derrière l'authentification, la liste d'administrateurs et la MFA.
const express = require('express');
const { pool } = require('../config/db');
const billing = require('../services/saas-billing');
const { appendAuditEvent } = require('../utils/audit-ledger');

const router = express.Router();

const route = handler => async (req, res, next) => {
  try {
    await handler(req, res);
  } catch (err) {
    if (err instanceof billing.BillingError) return res.status(err.status).json({ error: err.message, code: err.code });
    next(err);
  }
};
const invalid = message => new billing.BillingError('SAISIE_INVALIDE', message, 400);

function planParam(value) {
  if (!billing.PLANS.includes(value)) throw invalid('Formule inconnue.');
  return value;
}

function positiveId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw invalid('Identifiant invalide.');
  return id;
}

function audit(req, conn, eventType, entityType, entityId, metadata) {
  return appendAuditEvent({
    tenantId: null, actorUserId: Number(req.user.id), actorKind: 'platform_admin', eventType,
    category: 'administration', severity: 'medium', entityType, entityId: String(entityId), outcome: 'success',
    ipAddress: req.ip || null, userAgent: req.get('user-agent') || null, requestId: req.requestId || null, metadata
  }, conn);
}

function saveSetting(conn, key, value, actorId) {
  return conn.query(
    'INSERT INTO sunupilot_admin_settings (setting_key, setting_value, updated_by_user_id) VALUES (?, ?, ?) ' +
    'ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by_user_id = VALUES(updated_by_user_id), updated_at = UTC_TIMESTAMP()',
    [key, JSON.stringify(value), actorId]
  );
}

router.get('/catalogue', route(async (req, res) => {
  res.json({
    formules: await billing.getCatalogue(), durees: billing.DURATIONS,
    jours_essai: await billing.getTrialDays(), checkout_active: billing.isPrepaidCheckoutEnabled()
  });
}));

router.put('/formules/:plan', route(async (req, res) => {
  const plan = planParam(req.params.plan);
  const { nom, description = '', avantages = [], limites = [], actif = true } = req.body || {};
  const list = value => Array.isArray(value) && value.length <= 20 && value.every(v => typeof v === 'string' && v.trim() && v.length <= 160);
  if (typeof nom !== 'string' || !nom.trim() || nom.length > 40 || typeof description !== 'string' || description.length > 240 ||
      !list(avantages) || !list(limites) || typeof actif !== 'boolean') throw invalid('Formule invalide.');
  const value = { nom: nom.trim(), description: description.trim(), avantages, limites, actif };
  await billing.inTransaction(async conn => {
    await saveSetting(conn, 'saas:plan:' + plan, value, req.user.id);
    await audit(req, conn, 'admin.saas_plan.configured', 'saas_plan', plan, { actif });
  });
  res.json({ plan, ...value });
}));

// Publie un tarif (nouvelle version) ou, avec amount = null, retire la durée de la vente.
router.put('/tarifs/:plan/:months', route(async (req, res) => {
  const plan = planParam(req.params.plan);
  const months = Number(req.params.months);
  const amount = req.body?.amount;
  if (!billing.DURATIONS.includes(months)) throw invalid('Durée invalide.');
  if (amount !== null && (!Number.isSafeInteger(amount) || amount <= 0 || amount > 100000000)) throw invalid('Le prix doit être un nombre entier de FCFA.');
  await billing.inTransaction(async conn => {
    const [versions] = await conn.query('SELECT version FROM saas_subscription_price_versions WHERE plan = ? ORDER BY version DESC LIMIT 1 FOR UPDATE', [plan]);
    await conn.query("UPDATE saas_subscription_price_versions SET statut = 'archived', valid_until = UTC_TIMESTAMP() WHERE plan = ? AND interval_months = ? AND statut = 'active'", [plan, months]);
    if (amount !== null) {
      await conn.query(
        "INSERT INTO saas_subscription_price_versions (plan, version, interval_months, amount, currency, statut) VALUES (?, ?, ?, ?, 'XOF', 'active')",
        [plan, Number(versions[0]?.version || 0) + 1, months, amount]
      );
    }
    await audit(req, conn, 'admin.saas_price.changed', 'saas_plan', plan, { months, amount });
  });
  res.json({ plan, months, amount });
}));

router.put('/essai', route(async (req, res) => {
  const days = req.body?.days;
  if (!Number.isInteger(days) || days < 1 || days > 90) throw invalid('La durée d’essai doit être comprise entre 1 et 90 jours.');
  await billing.inTransaction(async conn => {
    await saveSetting(conn, 'saas:trial', { days }, req.user.id);
    await audit(req, conn, 'admin.saas_trial.changed', 'saas_trial', 'duration', { days });
  });
  res.json({ days });
}));

const FILTERS = Object.freeze({
  tous: '1 = 1',
  actifs: "s.statut = 'active' AND s.current_period_end > UTC_DATE()",
  expires: "(s.statut = 'expired' OR (s.statut = 'active' AND s.current_period_end <= UTC_DATE()))",
  annules: "s.statut = 'cancelled'",
  bientot: "s.statut = 'active' AND s.current_period_end > UTC_DATE() AND s.current_period_end <= DATE_ADD(UTC_DATE(), INTERVAL 7 DAY)"
});

router.get('/abonnements', route(async (req, res) => {
  const filter = FILTERS[req.query.filtre || 'tous'];
  if (!filter) throw invalid('Filtre inconnu.');
  const [items] = await pool.query(
    'SELECT s.id, s.user_id, u.email, u.entreprise_nom, s.plan, s.statut, s.amount, s.currency, s.interval_months, s.current_period_start, s.current_period_end ' +
    'FROM saas_subscriptions s JOIN users u ON u.id = s.user_id WHERE ' + filter + ' ORDER BY s.current_period_end, s.id LIMIT 200'
  );
  const [trials] = req.query.filtre === 'bientot' ? await pool.query(
    "SELECT id AS user_id, email, entreprise_nom, trial_plan AS plan, trial_ends_at FROM users WHERE trial_status = 'trialing' " +
    'AND trial_ends_at > UTC_TIMESTAMP() AND trial_ends_at <= DATE_ADD(UTC_TIMESTAMP(), INTERVAL 7 DAY) ORDER BY trial_ends_at LIMIT 200'
  ) : [[]];
  res.json({ items, essais: trials });
}));

router.get('/paiements', route(async (req, res) => {
  const [items] = await pool.query(
    'SELECT p.id, p.user_id, u.email, p.plan, p.interval_months, p.montant, p.devise, p.fournisseur, p.statut, p.created_at, p.paid_at ' +
    'FROM abonnement_paiements p JOIN users u ON u.id = p.user_id ORDER BY p.id DESC LIMIT 200'
  );
  res.json({ items });
}));

router.get('/notifications', route(async (req, res) => {
  const [items] = await pool.query(
    'SELECT n.id, n.user_id, u.email, n.scope, n.kind, n.period_end, n.created_at, o.statut, o.tentatives, o.envoye_le, o.dernier_code_erreur ' +
    "FROM saas_notifications n JOIN users u ON u.id = n.user_id LEFT JOIN email_outbox o ON o.entity_type = 'subscription_reminder' AND o.entity_id = n.id " +
    'ORDER BY n.id DESC LIMIT 200'
  );
  res.json({ items });
}));

// Accorde ou prolonge : { user_id, plan, months | days, reason, request_id }. request_id empêche le double envoi.
router.post('/accorder', route(async (req, res) => {
  const userId = positiveId(req.body?.user_id);
  const plan = planParam(req.body?.plan);
  const { months, days, reason, request_id: requestId } = req.body;
  const byMonths = billing.DURATIONS.includes(months) && days === undefined;
  const byDays = Number.isInteger(days) && days >= 1 && days <= 366 && months === undefined;
  if (!byMonths && !byDays) throw invalid('Indiquez soit une durée en mois (1, 3, 6, 9, 12), soit un nombre de jours (1 à 366).');
  if (typeof reason !== 'string' || reason.trim().length < 5 || reason.length > 300) throw invalid('Un motif (5 à 300 caractères) est obligatoire.');
  if (typeof requestId !== 'string' || !/^[A-Za-z0-9-]{8,80}$/.test(requestId)) throw invalid('Identifiant de demande invalide.');
  try {
    const result = await billing.inTransaction(async conn => {
      const [[user]] = await conn.query('SELECT id, closed_at FROM users WHERE id = ? FOR UPDATE', [userId]);
      if (!user || user.closed_at) throw new billing.BillingError('COMPTE_INTROUVABLE', 'Compte introuvable ou fermé.', 404);
      const extension = await billing.extendWithinTransaction(conn, {
        userId, plan, months, days, amount: 0, key: 'admin:grant:' + requestId,
        actorId: Number(req.user.id), reason: reason.trim(), eventType: 'granted'
      });
      await audit(req, conn, 'admin.saas_subscription.granted', 'account', userId, { plan, months: months || null, days: days || null, reason: reason.trim() });
      return extension;
    });
    res.status(201).json(result);
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw new billing.BillingError('DEMANDE_DEJA_TRAITEE', 'Cette demande a déjà été enregistrée.');
    throw err;
  }
}));

router.post('/abonnements/:id/annuler', route(async (req, res) => {
  const id = positiveId(req.params.id);
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 5 || reason.length > 300) throw invalid('Un motif (5 à 300 caractères) est obligatoire.');
  const [[found]] = await pool.query('SELECT user_id FROM saas_subscriptions WHERE id = ?', [id]);
  if (!found) throw new billing.BillingError('ABONNEMENT_INTROUVABLE', 'Abonnement introuvable.', 404);
  await billing.inTransaction(async conn => {
    await conn.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [found.user_id]);
    const [[sub]] = await conn.query('SELECT * FROM saas_subscriptions WHERE id = ? FOR UPDATE', [id]);
    if (sub.statut !== 'active') throw new billing.BillingError('ABONNEMENT_INACTIF', 'Cet abonnement n’est plus actif.');
    await conn.query("UPDATE saas_subscriptions SET statut = 'cancelled', cancelled_at = UTC_TIMESTAMP() WHERE id = ?", [id]);
    await conn.query("UPDATE users SET plan = 'gratuit' WHERE id = ? AND plan = ?", [sub.user_id, sub.plan]);
    await billing.recordEvent(conn, { userId: sub.user_id, subscriptionId: id, actorId: Number(req.user.id), eventType: 'cancelled', details: { reason } });
    await audit(req, conn, 'admin.saas_subscription.cancelled', 'subscription', id, { reason });
  });
  res.json({ id, statut: 'cancelled' });
}));

module.exports = router;
