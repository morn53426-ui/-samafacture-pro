const express = require('express');
const rateLimit = require('express-rate-limit');
const { requireAuth } = require('../middleware/auth');
const { pool } = require('../config/db');
const { readSessionToken } = require('../utils/session-cookie');
const mfa = require('../utils/admin-mfa');
const { appendAuditEvent } = require('../utils/audit-ledger');

const router = express.Router();

// Limite dédiée, appliquée avant l'authentification : freine les sondages répétés de la zone
// d'administration et protège les requêtes d'agrégation, plus coûteuses que le reste de l'API.
const adminLimiter = rateLimit({
  windowMs: 60 * 1000, limit: 60,
  standardHeaders: true, legacyHeaders: false,
  message: { error: 'Trop de requêtes sur la zone d\'administration. Réessayez dans une minute.' }
});

// Journal structuré des accès à l'administration (sans donnée métier ni donnée personnelle
// autre que l'identifiant du compte), exploitable par la supervision.
function auditAdmin(event, req, details) {
  try {
    console.info(JSON.stringify({
      audit: 'platform_admin',
      event,
      user_id: req.user && req.user.id ? Number(req.user.id) : null,
      path: req.path,
      at: new Date().toISOString(),
      ...details
    }));
  } catch (_) { /* un échec de journalisation ne doit jamais bloquer la réponse */ }
}

function noStore(req, res, next) {
  res.set('Cache-Control', 'no-store, max-age=0');
  res.set('Pragma', 'no-cache');
  res.set('X-Robots-Tag', 'noindex, nofollow');
  next();
}

// Exécute toutes les lectures sur une seule connexion, en transaction lecture seule : les
// chiffres d'une même réponse restent cohérents entre eux et le pool n'est jamais saturé.
async function withReadSnapshot(task) {
  const conn = await pool.getConnection();
  try {
    await conn.query('START TRANSACTION READ ONLY');
    try {
      return await task(conn);
    } finally {
      await conn.query('ROLLBACK').catch(() => {});
    }
  } finally {
    conn.release();
  }
}

function parseDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + 'T00:00:00.000Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

function resolvePeriod(query) {
  const today = new Date().toISOString().slice(0, 10);
  let from = query.from;
  let to = query.to;
  if (from === undefined && to === undefined) {
    const start = new Date(today + 'T00:00:00.000Z');
    start.setUTCDate(start.getUTCDate() - 29);
    from = start.toISOString().slice(0, 10);
    to = today;
  } else {
    from = parseDate(from);
    to = parseDate(to);
    if (!from || !to) return null;
  }
  const start = new Date(from + 'T00:00:00.000Z');
  const end = new Date(to + 'T00:00:00.000Z');
  const days = Math.floor((end - start) / 86400000) + 1;
  if (days < 1 || days > 366) return null;
  end.setUTCDate(end.getUTCDate() + 1);
  return {
    from, to, days,
    startAt: from + ' 00:00:00',
    endAt: end.toISOString().slice(0, 19).replace('T', ' '),
    bucket: days <= 31 ? '%Y-%m-%d' : '%Y-%m'
  };
}

function requirePlatformAdmin(req, res, next) {
  const ids = String(process.env.SUNUPILOT_ADMIN_USER_IDS || '')
    .split(',').map(value => value.trim()).filter(value => /^\d+$/.test(value));
  if (!ids.length) {
    return res.status(403).json({
      error: "L'accès administrateur n'est pas configuré sur ce serveur.",
      code: 'ADMIN_ACCESS_NOT_CONFIGURED'
    });
  }
  if (!ids.includes(String(req.user && req.user.id))) {
    // /access est interrogé par le tableau de bord de chaque utilisateur : on ne journalise
    // que les refus sur les routes de données, qui indiquent une tentative réelle.
    if (req.path !== '/access') auditAdmin('access_denied', req);
    return res.status(403).json({
      error: 'Accès réservé aux administrateurs de la plateforme.',
      code: 'ADMIN_ACCESS_DENIED'
    });
  }
  return next();
}

// users.role est un rôle métier d'entreprise, jamais un rôle d'administration plateforme.
router.use(noStore, adminLimiter, requireAuth, requirePlatformAdmin);

function jetonSession(req) {
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7) : readSessionToken(req.cookies);
}
// Désactivable hors production uniquement (tests) : jamais en production.
const mfaDesactivee = () => process.env.NODE_ENV !== 'production' && process.env.SUNUPILOT_ADMIN_MFA === 'off';

function requireAdminMfa(req, res, next) {
  if (mfaDesactivee()) return next();
  const preuve = req.cookies && req.cookies[mfa.COOKIE];
  if (mfa.preuveValide(preuve, req.user.id, jetonSession(req))) return next();
  auditAdmin('mfa_required', req);
  return res.status(403).json({
    error: 'Confirmez votre identité avec votre code de double authentification.',
    code: 'ADMIN_MFA_REQUIRED'
  });
}

function poserPreuve(req, res) {
  res.cookie(mfa.COOKIE, mfa.emettrePreuve(req.user.id, jetonSession(req)), {
    httpOnly: true, sameSite: 'strict', path: '/api/admin',
    secure: process.env.NODE_ENV === 'production', maxAge: mfa.DUREE_PREUVE_MS
  });
}

const mfaLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 10,
  standardHeaders: true, legacyHeaders: false,
  keyGenerator: req => `admin-mfa:${req.user.id}`,
  message: { error: 'Trop de tentatives. Réessayez dans quelques minutes.' }
});

async function etatMfa(userId) {
  const [[u]] = await pool.query('SELECT email, admin_totp_secret_enc, admin_totp_enabled_at FROM users WHERE id = ?', [userId]);
  return u;
}

router.get('/access', async (req, res, next) => {
  try {
    const u = await etatMfa(req.user.id);
    const preuve = req.cookies && req.cookies[mfa.COOKIE];
    res.json({
      authorized: true,
      mfa_required: !mfaDesactivee(),
      mfa_enrolled: Boolean(u.admin_totp_enabled_at),
      mfa_verified: mfaDesactivee() || mfa.preuveValide(preuve, req.user.id, jetonSession(req))
    });
  } catch (err) { next(err); }
});

// Étape 1 : génère un secret en attente (rien n'est actif tant que le code n'est pas confirmé).
router.post('/mfa/setup', mfaLimiter, async (req, res, next) => {
  try {
    const u = await etatMfa(req.user.id);
    if (u.admin_totp_enabled_at) return res.status(409).json({ error: 'La double authentification est déjà activée.' });
    const secret = mfa.genererSecret();
    await pool.query('UPDATE users SET admin_totp_secret_enc = ?, admin_totp_last_step = NULL WHERE id = ? AND admin_totp_enabled_at IS NULL',
      [mfa.chiffrerSecret(secret), req.user.id]);
    res.json({ secret, otpauth_uri: mfa.uriOtpauth(secret, u.email) });
  } catch (err) { next(err); }
});

// Étape 2 : confirme avec un premier code, active et ouvre la session de contrôle.
router.post('/mfa/enable', mfaLimiter, async (req, res, next) => {
  try {
    const u = await etatMfa(req.user.id);
    if (u.admin_totp_enabled_at) return res.status(409).json({ error: 'La double authentification est déjà activée.' });
    if (!u.admin_totp_secret_enc) return res.status(400).json({ error: 'Commencez par générer un secret.' });
    const pas = mfa.verifierCode(mfa.dechiffrerSecret(u.admin_totp_secret_enc), req.body && req.body.code);
    if (pas === null) { auditAdmin('mfa_enable_failed', req); return res.status(400).json({ error: 'Code incorrect.' }); }
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [r] = await conn.query('UPDATE users SET admin_totp_enabled_at = UTC_TIMESTAMP(), admin_totp_last_step = ? WHERE id = ? AND admin_totp_enabled_at IS NULL', [pas, req.user.id]);
      if (r.affectedRows !== 1) { await conn.rollback(); return res.status(409).json({ error: 'La double authentification est déjà activée.' }); }
      await appendAuditEvent({
        tenantId: Number(req.user.id), actorUserId: Number(req.user.id), actorKind: 'platform_admin',
        eventType: 'admin.mfa.enabled', category: 'security', severity: 'high',
        entityType: 'account', entityId: String(req.user.id), outcome: 'success',
        ipAddress: req.ip || null, userAgent: req.get('user-agent') || null
      }, conn);
      await conn.commit();
    } catch (err) { await conn.rollback().catch(() => {}); throw err; } finally { conn.release(); }
    poserPreuve(req, res);
    res.json({ enabled: true });
  } catch (err) { next(err); }
});

// Connexion de contrôle : un code ne sert qu'une fois (pas strictement croissant).
router.post('/mfa/verify', mfaLimiter, async (req, res, next) => {
  try {
    const u = await etatMfa(req.user.id);
    if (!u.admin_totp_enabled_at) return res.status(400).json({ error: 'La double authentification n’est pas encore activée.', code: 'ADMIN_MFA_NOT_ENROLLED' });
    const pas = mfa.verifierCode(mfa.dechiffrerSecret(u.admin_totp_secret_enc), req.body && req.body.code);
    let ok = false;
    if (pas !== null) {
      const [r] = await pool.query('UPDATE users SET admin_totp_last_step = ? WHERE id = ? AND (admin_totp_last_step IS NULL OR admin_totp_last_step < ?)', [pas, req.user.id, pas]);
      ok = r.affectedRows === 1;
    }
    if (!ok) { auditAdmin('mfa_verify_failed', req); return res.status(400).json({ error: 'Code incorrect ou déjà utilisé.' }); }
    poserPreuve(req, res);
    auditAdmin('mfa_verified', req);
    res.json({ verified: true });
  } catch (err) { next(err); }
});

// Toutes les routes de données ci-dessous exigent la preuve de double authentification.
router.use(requireAdminMfa);

/**
 * @openapi
 * /admin/payment-reconciliation:
 *   get:
 *     summary: Liste les paiements legacy confirmés à rapprocher
 *     description: Lecture seule, réservée à la liste blanche des administrateurs plateforme. Aucun forfait n'est activé ou modifié.
 *     tags: [Administration]
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 50 }
 *       - in: query
 *         name: before_id
 *         schema: { type: integer, minimum: 1 }
 *     responses:
 *       200: { description: Page de paiements en rapprochement, triée du plus récent au plus ancien. }
 *       400: { description: Pagination invalide. }
 *       403: { description: Accès administrateur refusé. }
 */
router.get('/payment-reconciliation', async (req, res, next) => {
  try {
    const rawLimit = req.query.limit === undefined ? '50' : req.query.limit;
    const rawBeforeId = req.query.before_id;
    if (typeof rawLimit !== 'string' || !/^\d+$/.test(rawLimit)) {
      return res.status(400).json({ error: 'Limite invalide.', code: 'INVALID_LIMIT' });
    }
    const limit = Number(rawLimit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      return res.status(400).json({ error: 'La limite doit être comprise entre 1 et 100.', code: 'INVALID_LIMIT' });
    }

    let beforeId = null;
    if (rawBeforeId !== undefined) {
      if (typeof rawBeforeId !== 'string' || !/^\d+$/.test(rawBeforeId)) {
        return res.status(400).json({ error: 'Curseur invalide.', code: 'INVALID_CURSOR' });
      }
      beforeId = Number(rawBeforeId);
      if (!Number.isSafeInteger(beforeId) || beforeId < 1) {
        return res.status(400).json({ error: 'Curseur invalide.', code: 'INVALID_CURSOR' });
      }
    }

    const result = await withReadSnapshot(async conn => {
      const [[countRow]] = await conn.query(
        "SELECT COUNT(*) AS total FROM abonnement_paiements WHERE statut = 'a_rapprocher'"
      );
      const pageSql = beforeId === null
        ? "SELECT id AS payment_id, user_id, internal_reference AS reference, fournisseur AS provider, " +
          "plan, montant AS amount, devise AS currency, saas_payment_attempt_id, created_at, paid_at " +
          "FROM abonnement_paiements WHERE statut = 'a_rapprocher' ORDER BY id DESC LIMIT ?"
        : "SELECT id AS payment_id, user_id, internal_reference AS reference, fournisseur AS provider, " +
          "plan, montant AS amount, devise AS currency, saas_payment_attempt_id, created_at, paid_at " +
          "FROM abonnement_paiements WHERE statut = 'a_rapprocher' AND id < ? ORDER BY id DESC LIMIT ?";
      const pageValues = beforeId === null ? [limit + 1] : [beforeId, limit + 1];
      const [rows] = await conn.query(pageSql, pageValues);
      const hasMore = rows.length > limit;
      const items = rows.slice(0, limit);
      return {
        total: Number(countRow.total || 0),
        items,
        has_more: hasMore,
        next_before_id: hasMore && items.length ? Number(items[items.length - 1].payment_id) : null
      };
    });

    auditAdmin('payment_reconciliation_queue_read', req, {
      returned: result.items.length,
      total: result.total,
      limit
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/overview', async (req, res, next) => {
  try {
    const period = resolvePeriod(req.query || {});
    if (!period) {
      return res.status(400).json({
        error: 'Période invalide. Utilisez deux dates YYYY-MM-DD espacées de 1 à 366 jours.'
      });
    }
    auditAdmin('overview_read', req, { from: period.from, to: period.to });
    const dates = [period.startAt, period.endAt];
    const fmt = period.bucket;
    const trafficSql = "SELECT DATE_FORMAT(created_at, '" + fmt + "') AS bucket, COUNT(*) AS page_views, COUNT(DISTINCT visitor_hash) AS estimated_sessions FROM sunupilot_analytics_pageviews WHERE created_at >= ? AND created_at < ? GROUP BY DATE_FORMAT(created_at, '" + fmt + "') ORDER BY bucket";
    const signupSql = "SELECT DATE_FORMAT(created_at, '" + fmt + "') AS bucket, COUNT(*) AS new_accounts FROM users WHERE created_at >= ? AND created_at < ? GROUP BY DATE_FORMAT(created_at, '" + fmt + "') ORDER BY bucket";
    const revenueSql = "SELECT DATE_FORMAT(COALESCE(paid_at, created_at), '" + fmt + "') AS bucket, devise AS currency, COUNT(*) AS confirmed_payments, SUM(montant) AS amount FROM abonnement_paiements WHERE statut = 'payee' AND COALESCE(paid_at, created_at) >= ? AND COALESCE(paid_at, created_at) < ? GROUP BY DATE_FORMAT(COALESCE(paid_at, created_at), '" + fmt + "'), devise ORDER BY bucket, devise";

    // mysql2 met en file les requêtes d'une même connexion : exécution séquentielle, un seul slot du pool.
    const results = await withReadSnapshot(conn => Promise.all([
      conn.query('SELECT COUNT(*) AS page_views, COUNT(DISTINCT visitor_hash) AS estimated_sessions FROM sunupilot_analytics_pageviews WHERE created_at >= ? AND created_at < ?', dates),
      conn.query("SELECT COUNT(*) AS registered_accounts, SUM(created_at >= ? AND created_at < ?) AS new_accounts, SUM(trial_status = 'trialing' AND trial_ends_at > UTC_TIMESTAMP()) AS active_trials, SUM(plan IN ('starter', 'standard', 'pro', 'entreprise')) AS accounts_with_paid_plan FROM users", dates),
      conn.query("SELECT plan, COUNT(*) AS accounts FROM users GROUP BY plan ORDER BY FIELD(plan, 'gratuit', 'starter', 'pro', 'entreprise'), plan"),
      conn.query("SELECT COUNT(*) AS active_saas_subscriptions FROM saas_subscriptions WHERE statut = 'active' AND (current_period_end IS NULL OR current_period_end >= UTC_DATE())"),
      conn.query("SELECT COUNT(DISTINCT user_id) AS accounts_with_confirmed_subscription_payment FROM abonnement_paiements WHERE statut = 'payee'"),
      conn.query("SELECT plan, COUNT(*) AS subscriptions FROM saas_subscriptions WHERE statut = 'active' AND (current_period_end IS NULL OR current_period_end >= UTC_DATE()) GROUP BY plan ORDER BY plan"),
      conn.query("SELECT devise AS currency, COUNT(*) AS confirmed_payments, SUM(montant) AS amount FROM abonnement_paiements WHERE statut = 'payee' AND COALESCE(paid_at, created_at) >= ? AND COALESCE(paid_at, created_at) < ? GROUP BY devise ORDER BY devise", dates),
      conn.query("SELECT devise AS currency, COUNT(*) AS confirmed_payments, SUM(montant) AS amount FROM abonnement_paiements WHERE statut = 'payee' GROUP BY devise ORDER BY devise"),
      conn.query(trafficSql, dates),
      conn.query(signupSql, dates),
      conn.query(revenueSql, dates),
      conn.query("SELECT page_path, COUNT(*) AS page_views, COUNT(DISTINCT visitor_hash) AS estimated_sessions FROM sunupilot_analytics_pageviews WHERE created_at >= ? AND created_at < ? GROUP BY page_path ORDER BY page_views DESC, page_path LIMIT 10", dates),
      conn.query("SELECT plan, devise AS currency, COUNT(*) AS confirmed_payments, SUM(montant) AS amount FROM abonnement_paiements WHERE statut = 'payee' AND COALESCE(paid_at, created_at) >= ? AND COALESCE(paid_at, created_at) < ? GROUP BY plan, devise ORDER BY devise, plan", dates)
    ]));
    const rows = results.map(result => result[0]);
    const traffic = rows[0][0] || {};
    const users = rows[1][0] || {};
    const saas = rows[3][0] || {};
    const confirmedPayers = rows[4][0] || {};
    return res.json({
      period: { from: period.from, to: period.to, days: period.days, bucket: period.bucket },
      summary: {
        page_views: Number(traffic.page_views || 0),
        estimated_sessions: Number(traffic.estimated_sessions || 0),
        registered_accounts: Number(users.registered_accounts || 0),
        new_accounts: Number(users.new_accounts || 0),
        active_trials: Number(users.active_trials || 0),
        accounts_with_paid_plan: Number(users.accounts_with_paid_plan || 0),
        active_saas_subscriptions: Number(saas.active_saas_subscriptions || 0),
        accounts_with_confirmed_subscription_payment: Number(confirmedPayers.accounts_with_confirmed_subscription_payment || 0)
      },
      plans: {
        accounts_by_plan: rows[2],
        active_saas_subscriptions_by_plan: rows[5]
      },
      revenue: {
        period_by_currency: rows[6],
        all_time_by_currency: rows[7],
        trend: rows[10],
        by_plan_by_currency: rows[12],
        recurring_metrics_available: false,
        recurring_metrics_note: "MRR et ARR ne sont pas calculés : aucun catalogue de prix approuvé ni cycle de renouvellement SaaS actif n'est actuellement confirmé."
      },
      traffic: { trend: rows[8], top_pages: rows[11] },
      signups: { trend: rows[9] },
      definitions: {
        estimated_sessions: "Identifiant aléatoire conservé dans sessionStorage pour un onglet ; ce n'est pas un décompte certifié de personnes physiques.",
        accounts_with_paid_plan: "Comptes avec Starter, Pro ou Entreprise dans le champ plan ; ce compteur ne prouve pas un paiement encaissé.",
        subscription_revenue: "Paiements abonnement_paiements au statut payee ; paiements des factures clients et tentatives simulées exclus."
      }
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
