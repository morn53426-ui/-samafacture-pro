const express = require('express');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const rateLimit = require('express-rate-limit');
const { requireAuth } = require('../middleware/auth');
const { pool } = require('../config/db');
const { deconnecterUtilisateur } = require('../realtime');
const { isSmtpConfigured } = require('../config/mailer');
const { getOffsiteConfig } = require('../services/backup-offsite');
const { BACKUP_DIR } = require('../config/backup');
const { getWriteEncryption } = require('../config/backup-keys');
const { isHeartbeatFresh, resolveHeartbeatFile, resolveMaxAgeMs } = require('../pdf-worker-health');
const { isRedisConfigured, isRedisReady } = require('../config/redis');
const { readSessionToken } = require('../utils/session-cookie');
const mfa = require('../utils/admin-mfa');
const { appendAuditEvent, verifyAuditChain } = require('../utils/audit-ledger');

const { METHODS: PAYMENT_METHODS, adminEnabledMethods } = require('../services/payment-methods');
const billing = require('../services/saas-billing');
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


// Centre de gestion Sunupilot : tous ces endpoints sont déjà protégés par
// requireAuth, requirePlatformAdmin, noStore, rate limit et requireAdminMfa.
const ADMIN_PAGES = [
  'assistant-ia.html','automatisations.html','crm.html','rapports.html',
  'produits.html','achats.html','factures-recurrentes.html','paiements-professionnels.html',
  'internationalisation.html','support.html','aide.html','groupe-entreprise.html'
];
const ADMIN_PAYMENT_PROVIDERS = Object.keys(PAYMENT_METHODS);

function adminJson(value) {
  if (value && typeof value === 'object') return value;
  if (typeof value !== 'string') return null;
  try { return JSON.parse(value); } catch (_) { return null; }
}
function adminNumber(value, allowZero = false) {
  const n = Number(value);
  return Number.isFinite(n) && (allowZero ? n >= 0 : n > 0) ? n : null;
}
function adminDate(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > 40) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString().slice(0,19).replace('T',' ');
}
async function saveAdminSetting(conn, key, value, actorId) {
  await conn.query(
    'INSERT INTO sunupilot_admin_settings (setting_key,setting_value,updated_by_user_id) VALUES (?,?,?) ' +
    'ON DUPLICATE KEY UPDATE setting_value=VALUES(setting_value),updated_by_user_id=VALUES(updated_by_user_id),updated_at=UTC_TIMESTAMP()',
    [key,JSON.stringify(value),actorId]
  );
}
async function readAdminSetting(key) {
  const [rows] = await pool.query('SELECT setting_value,updated_at FROM sunupilot_admin_settings WHERE setting_key=? LIMIT 1',[key]);
  return rows.length ? {value:adminJson(rows[0].setting_value),updated_at:rows[0].updated_at} : null;
}
async function auditAdminMutation(req, conn, eventType, entityType, entityId, metadata) {
  await appendAuditEvent({
    tenantId:null, actorUserId:Number(req.user.id), actorKind:'platform_admin',
    eventType, category:'administration', severity:'medium',
    entityType, entityId:String(entityId), outcome:'success',
    ipAddress:req.ip || null, userAgent:req.get('user-agent') || null,
    requestId:req.requestId || null, metadata:metadata || null
  },conn);
}

router.get('/management/overview', async(req,res,next)=>{
  try {
    const result=await withReadSnapshot(conn=>Promise.all([
      conn.query('SELECT COUNT(*) AS total,SUM(closed_at IS NULL) AS active,SUM(platform_blocked_at IS NOT NULL AND (platform_blocked_until IS NULL OR platform_blocked_until>UTC_TIMESTAMP())) AS blocked FROM users'),
      conn.query("SELECT COUNT(*) AS total,SUM(status='active') AS active FROM sunupilot_promotions"),
      conn.query("SELECT COUNT(*) AS total,SUM(status='active') AS active FROM sunupilot_promo_codes"),
      conn.query("SELECT COUNT(*) AS total FROM sunupilot_promo_redemptions WHERE status IN ('reserved','applied')"),
      conn.query("SELECT COALESCE(SUM(discount_amount),0) AS discount_total,currency FROM sunupilot_promo_redemptions WHERE status IN ('reserved','applied','refunded') GROUP BY currency")
    ]));
    res.json({users:result[0][0][0]||{},promotions:result[1][0][0]||{},codes:result[2][0][0]||{},redemptions:Number(result[3][0][0]?.total||0),discounts_by_currency:result[4][0]});
  } catch(err){next(err);}
});

// available_for_saas_checkout reflète exactement ce que le checkout acceptera.
async function paymentMethodState(provider){
  const prepaid=billing.isPrepaidCheckoutEnabled();
  const configured=Boolean(PAYMENT_METHODS[provider].configured());
  const enabled=(await adminEnabledMethods()).has(provider);
  const note=!prepaid?'Paiement en ligne désactivé sur le serveur.'
    :!configured?'Identifiants du prestataire absents sur le serveur.'
    :!enabled?'Désactivé par l’administrateur.':'Proposé aux clients.';
  return {provider,enabled,configured,available_for_saas_checkout:prepaid&&configured&&enabled,note};
}

router.get('/management/payment-methods',async(req,res,next)=>{
  try {
    const items=[];
    for(const provider of ADMIN_PAYMENT_PROVIDERS)items.push(await paymentMethodState(provider));
    res.json({items});
  }catch(err){next(err);}
});
router.patch('/management/payment-methods/:provider',async(req,res,next)=>{
  const provider=String(req.params.provider||'').toLowerCase();
  if(!ADMIN_PAYMENT_PROVIDERS.includes(provider))return res.status(404).json({error:'Moyen de paiement non administrable.'});
  if(typeof req.body?.enabled!=='boolean')return res.status(400).json({error:'Le champ enabled doit être booléen.'});
  try{
    const conn=await pool.getConnection();
    try{
      await conn.beginTransaction();
      await saveAdminSetting(conn,'payment:'+provider,{enabled:req.body.enabled},req.user.id);
      await auditAdminMutation(req,conn,'admin.payment_method.configured','payment_provider',provider,{enabled:req.body.enabled});
      await conn.commit();
      auditAdmin('payment_method_configured',req,{provider,enabled:req.body.enabled});
      res.json(await paymentMethodState(provider));
    }catch(err){await conn.rollback().catch(()=>{});throw err;}finally{conn.release();}
  }catch(err){next(err);}
});

router.get('/management/pages',async(req,res,next)=>{
  try{
    const [rows]=await pool.query("SELECT setting_key,setting_value,updated_at FROM sunupilot_admin_settings WHERE setting_key LIKE 'page:%'");
    const stored=new Map(rows.map(row=>[row.setting_key.slice(5),adminJson(row.setting_value)]));
    res.json({items:ADMIN_PAGES.map(page=>({page,visible:stored.get(page)?.visible!==false,updated_at:rows.find(row=>row.setting_key==='page:'+page)?.updated_at||null}))});
  }catch(err){next(err);}
});
router.patch('/management/pages/:page',async(req,res,next)=>{
  const page=String(req.params.page||'');
  if(!ADMIN_PAGES.includes(page))return res.status(404).json({error:'Page non administrable.'});
  if(typeof req.body?.visible!=='boolean')return res.status(400).json({error:'Le champ visible doit être booléen.'});
  try{
    const conn=await pool.getConnection();
    try{
      await conn.beginTransaction();
      await saveAdminSetting(conn,'page:'+page,{visible:req.body.visible},req.user.id);
      await auditAdminMutation(req,conn,'admin.page_visibility.changed','page',page,{visible:req.body.visible});
      await conn.commit();
      auditAdmin('page_visibility_changed',req,{page,visible:req.body.visible});
      res.json({page,visible:req.body.visible});
    }catch(err){await conn.rollback().catch(()=>{});throw err;}finally{conn.release();}
  }catch(err){next(err);}
});

router.get('/management/users',async(req,res,next)=>{
  const limit=Number(req.query.limit===undefined?50:req.query.limit);
  const offset=Number(req.query.offset===undefined?0:req.query.offset);
  if(!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(offset)||offset<0||offset>100000)return res.status(400).json({error:'Pagination invalide.'});
  const search=String(req.query.q||'').trim().slice(0,120);
  try{
    const [rows]=await pool.query(
      "SELECT id,nom,email,role,plan,created_at,closed_at,platform_blocked_at,platform_blocked_until,platform_block_reason,"+
      "CASE WHEN platform_blocked_at IS NOT NULL AND (platform_blocked_until IS NULL OR platform_blocked_until>UTC_TIMESTAMP()) THEN 1 ELSE 0 END AS blocked "+
      "FROM users WHERE (?='' OR nom LIKE ? OR email LIKE ? OR CAST(id AS CHAR)=?) ORDER BY id DESC LIMIT ? OFFSET ?",
      [search,'%'+search+'%','%'+search+'%',search,limit,offset]
    );
    res.json({items:rows,limit,offset});
  }catch(err){next(err);}
});
router.patch('/management/users/:id/block',async(req,res,next)=>{
  const targetId=Number(req.params.id),blocked=req.body?.blocked;
  if(!Number.isSafeInteger(targetId)||targetId<=0||typeof blocked!=='boolean')return res.status(400).json({error:'Identifiant ou état de blocage invalide.'});
  if(targetId===Number(req.user.id))return res.status(409).json({error:'Vous ne pouvez pas bloquer votre propre compte.',code:'ADMIN_SELF_BLOCK_DENIED'});
  const adminIds=String(process.env.SUNUPILOT_ADMIN_USER_IDS||'').split(',').map(v=>v.trim()).filter(v=>/^\d+$/.test(v));
  if(adminIds.includes(String(targetId)))return res.status(409).json({error:'Un administrateur plateforme ne peut pas être bloqué depuis cette interface.',code:'PLATFORM_ADMIN_BLOCK_DENIED'});
  const reason=String(req.body?.reason||'').trim().slice(0,500);
  if(blocked&&reason.length<5)return res.status(400).json({error:'Un motif d’au moins 5 caractères est obligatoire.'});
  let until=null;
  if(blocked&&req.body?.blocked_until){
    until=adminDate(req.body.blocked_until);
    if(until===undefined||until<=new Date().toISOString().slice(0,19).replace('T',' '))return res.status(400).json({error:'La date de fin du blocage doit être future et valide.'});
  }
  try{
    const conn=await pool.getConnection();
    try{
      await conn.beginTransaction();
      const [users]=await conn.query('SELECT id FROM users WHERE id=? FOR UPDATE',[targetId]);
      if(!users.length){await conn.rollback();return res.status(404).json({error:'Utilisateur introuvable.'});}
      await conn.query(
        "UPDATE users SET platform_blocked_at="+(blocked?'UTC_TIMESTAMP()':'NULL')+
        ",platform_blocked_until=?,platform_block_reason=?,token_version=token_version+1 WHERE id=?",
        [blocked?until:null,blocked?reason:null,targetId]
      );
      await auditAdminMutation(req,conn,blocked?'admin.user.blocked':'admin.user.unblocked','user',targetId,{blocked,reason:blocked?reason:null,blocked_until:blocked?until:null});
      await conn.commit();
      auditAdmin(blocked?'user_blocked':'user_unblocked',req,{target_user_id:targetId});
      if(blocked)deconnecterUtilisateur(targetId);
      res.json({user_id:targetId,blocked,blocked_until:blocked?until:null});
    }catch(err){await conn.rollback().catch(()=>{});throw err;}finally{conn.release();}
  }catch(err){next(err);}
});

function validateAdminPromotion(input){
  const name=String(input?.name||'').trim(),type=String(input?.discount_type||'');
  const rawValue=String(input?.discount_value??'').trim();
  const value=adminNumber(input?.discount_value);
  const percentPrecisionValid=type!=='percent'||/^\d+(?:\.\d{1,2})?$/.test(rawValue);
  if(!name||name.length>120)return {error:'Le nom de la campagne est obligatoire (120 caractères maximum).'};
  if(!['percent','fixed'].includes(type)||value===null||!percentPrecisionValid||
    (type==='percent'&&value>100)||(type==='fixed'&&!Number.isSafeInteger(value)))return {error:'Réduction invalide : pourcentage entre 1 et 100 avec deux décimales maximum, ou montant entier en FCFA.'};
  const currency=String(input.currency||'XOF').toUpperCase();
  const minimum=adminNumber(input.minimum_amount===undefined?0:input.minimum_amount,true);
  const maxDiscountProvided=input.maximum_discount!==undefined&&input.maximum_discount!==null&&input.maximum_discount!=='';
  const maximum=maxDiscountProvided?adminNumber(input.maximum_discount):null;
  const maxUses=input.max_uses==null||input.max_uses===''?null:Number(input.max_uses);
  const perUser=input.per_user_limit==null||input.per_user_limit===''?1:Number(input.per_user_limit);
  const plan=input.target_plan?String(input.target_plan):null;
  const targetUser=input.target_user_id==null||input.target_user_id===''?null:Number(input.target_user_id);
  const starts=adminDate(input.starts_at),ends=adminDate(input.ends_at);
  // Le XOF n'a pas de sous-unité : les seuils et plafonds exprimés en FCFA
  // doivent être des entiers, sinon l'interface pourrait afficher des fractions
  // que le calcul de remise tronquerait ensuite.
  if(currency!=='XOF'||minimum===null||!Number.isSafeInteger(minimum)||
    (maxDiscountProvided&&(maximum===null||!Number.isSafeInteger(maximum)))||
    (maxUses!==null&&(!Number.isInteger(maxUses)||maxUses<1||maxUses>10000000))||
    !Number.isInteger(perUser)||perUser<1||perUser>1000||
    (plan&&!['starter','pro','entreprise'].includes(plan))||
    (targetUser!==null&&(!Number.isSafeInteger(targetUser)||targetUser<=0))||
    starts===undefined||ends===undefined||(starts&&ends&&starts>=ends))return {error:'Devise, période, limite ou ciblage invalide.'};
  const status=['draft','active','disabled'].includes(input.status)?input.status:'draft';
  return {value:{name,description:input.description==null?null:String(input.description).trim().slice(0,500),type,value,currency,minimum,maximum,maxUses,perUser,plan,targetUser,newUsers:input.new_users_only===true,starts:starts||null,ends:ends||null,status}};
}

router.get('/management/promotions',async(req,res,next)=>{
  try{
    const [rows]=await pool.query(
      "SELECT p.id,p.name,p.description,p.discount_type,p.discount_value,p.currency,p.minimum_amount,p.maximum_discount,p.max_uses,p.per_user_limit,p.target_plan,p.target_user_id,p.new_users_only,p.starts_at,p.ends_at,p.status,p.created_at,"+
      "(SELECT COUNT(*) FROM sunupilot_promo_codes c WHERE c.promotion_id=p.id) AS code_count,"+
      "(SELECT COUNT(*) FROM sunupilot_promo_codes c WHERE c.promotion_id=p.id AND c.status='active') AS active_code_count,"+
      "(SELECT COUNT(*) FROM sunupilot_promo_redemptions r WHERE r.promotion_id=p.id) AS redemption_count,"+
      "(SELECT COALESCE(SUM(r.discount_amount),0) FROM sunupilot_promo_redemptions r WHERE r.promotion_id=p.id AND r.status IN ('reserved','applied','refunded')) AS discount_total "+
      "FROM sunupilot_promotions p ORDER BY p.created_at DESC LIMIT 100"
    );
    res.json({items:rows});
  }catch(err){next(err);}
});
router.post('/management/promotions',async(req,res,next)=>{
  const checked=validateAdminPromotion(req.body||{});
  if(checked.error)return res.status(400).json({error:checked.error});
  const p=checked.value;
  try{
    if(p.targetUser){
      const [users]=await pool.query('SELECT id FROM users WHERE id=? AND closed_at IS NULL',[p.targetUser]);
      if(!users.length)return res.status(400).json({error:'Utilisateur ciblé introuvable ou fermé.'});
    }
    const conn=await pool.getConnection();
    try{
      await conn.beginTransaction();
      const [created]=await conn.query(
        "INSERT INTO sunupilot_promotions (name,description,discount_type,discount_value,currency,minimum_amount,maximum_discount,max_uses,per_user_limit,target_plan,target_user_id,new_users_only,starts_at,ends_at,status,created_by_user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [p.name,p.description,p.type,p.value,p.currency,p.minimum,p.maximum,p.maxUses,p.perUser,p.plan,p.targetUser,p.newUsers?1:0,p.starts,p.ends,p.status,req.user.id]
      );
      await auditAdminMutation(req,conn,'admin.promotion.created','promotion',created.insertId,{discount_type:p.type,discount_value:p.value,currency:p.currency,status:p.status});
      await conn.commit();
      auditAdmin('promotion_created',req,{promotion_id:created.insertId});
      res.status(201).json({id:created.insertId,name:p.name,status:p.status});
    }catch(err){await conn.rollback().catch(()=>{});throw err;}finally{conn.release();}
  }catch(err){next(err);}
});
router.patch('/management/promotions/:id',async(req,res,next)=>{
  const id=Number(req.params.id),status=String(req.body?.status||'');
  if(!Number.isSafeInteger(id)||id<=0||!['draft','active','disabled'].includes(status))return res.status(400).json({error:'Identifiant ou statut invalide.'});
  try{
    const conn=await pool.getConnection();
    try{
      await conn.beginTransaction();
      const [updated]=await conn.query('UPDATE sunupilot_promotions SET status=? WHERE id=?',[status,id]);
      if(updated.affectedRows!==1){await conn.rollback();return res.status(404).json({error:'Promotion introuvable.'});}
      await auditAdminMutation(req,conn,'admin.promotion.status_changed','promotion',id,{status});
      await conn.commit();
      res.json({id,status});
    }catch(err){await conn.rollback().catch(()=>{});throw err;}finally{conn.release();}
  }catch(err){next(err);}
});
function generatePromoCode(prefix){return (prefix?prefix+'-':'')+crypto.randomBytes(5).toString('hex').toUpperCase();}
router.post('/management/promotions/:id/codes',async(req,res,next)=>{
  const promotionId=Number(req.params.id),count=Number(req.body?.count===undefined?1:req.body.count);
  const prefix=String(req.body?.prefix||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,12);
  const manual=req.body?.code==null?null:String(req.body.code).trim().toUpperCase();
  const reserved=req.body?.reserved_user_id==null||req.body.reserved_user_id===''?null:Number(req.body.reserved_user_id);
  const requestedMaxUses=req.body?.max_uses===undefined?1:(req.body.max_uses===''?null:Number(req.body.max_uses));
  if(!Number.isSafeInteger(promotionId)||promotionId<=0||!Number.isInteger(count)||count<1||count>100||
    (manual&&(!/^[A-Z0-9_-]{4,40}$/.test(manual)||count!==1))||
    (reserved!==null&&(!Number.isSafeInteger(reserved)||reserved<=0))||
    (requestedMaxUses!==null&&(!Number.isInteger(requestedMaxUses)||requestedMaxUses<1||requestedMaxUses>10000000)))return res.status(400).json({error:'Paramètres de génération de codes invalides.'});
  try{
    const conn=await pool.getConnection();
    try{
      await conn.beginTransaction();
      const [promos]=await conn.query('SELECT id,max_uses,per_user_limit FROM sunupilot_promotions WHERE id=? FOR UPDATE',[promotionId]);
      if(!promos.length){await conn.rollback();return res.status(404).json({error:'Promotion introuvable.'});}
      if(reserved){const [users]=await conn.query('SELECT id FROM users WHERE id=? AND closed_at IS NULL',[reserved]);if(!users.length){await conn.rollback();return res.status(400).json({error:'Utilisateur bénéficiaire introuvable ou fermé.'});}}
      const codes=[];
      for(let index=0;index<count;index++){
        let code=manual||generatePromoCode(prefix),inserted=false;
        for(let attempt=0;attempt<5&&!inserted;attempt++){
          try{
            await conn.query("INSERT INTO sunupilot_promo_codes (promotion_id,code,status,max_uses,per_user_limit,reserved_user_id,created_by_user_id) VALUES (?,?,'active',?,?,?,?)",
              [promotionId,code,requestedMaxUses===null?promos[0].max_uses:requestedMaxUses,promos[0].per_user_limit,reserved,req.user.id]);
            inserted=true;
          }catch(err){if(err.code!=='ER_DUP_ENTRY'||manual)throw err;code=generatePromoCode(prefix);}
        }
        if(!inserted)throw new Error('Impossible de générer un code unique.');
        codes.push(code);
      }
      await auditAdminMutation(req,conn,'admin.promo_codes.generated','promotion',promotionId,{count:codes.length,reserved_for_user:Boolean(reserved)});
      await conn.commit();
      auditAdmin('promo_codes_generated',req,{promotion_id:promotionId,count:codes.length});
      res.status(201).json({promotion_id:promotionId,codes});
    }catch(err){await conn.rollback().catch(()=>{});throw err;}finally{conn.release();}
  }catch(err){next(err);}
});
router.get('/management/promotions/:id/codes',async(req,res,next)=>{
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<=0)return res.status(400).json({error:'Promotion invalide.'});
  try{
    const [rows]=await pool.query("SELECT c.id,c.code,c.status,c.max_uses,c.per_user_limit,c.reserved_user_id,c.created_at,COUNT(r.id) AS redemption_count FROM sunupilot_promo_codes c LEFT JOIN sunupilot_promo_redemptions r ON r.promo_code_id=c.id WHERE c.promotion_id=? GROUP BY c.id ORDER BY c.created_at DESC LIMIT 200",[id]);
    res.json({items:rows});
  }catch(err){next(err);}
});
router.patch('/management/codes/:id',async(req,res,next)=>{
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<=0||typeof req.body?.enabled!=='boolean')return res.status(400).json({error:'Identifiant ou état du code invalide.'});
  try{
    const conn=await pool.getConnection();
    try{
      await conn.beginTransaction();
      const [updated]=await conn.query('UPDATE sunupilot_promo_codes SET status=? WHERE id=?',[req.body.enabled?'active':'disabled',id]);
      if(updated.affectedRows!==1){await conn.rollback();return res.status(404).json({error:'Code promo introuvable.'});}
      await auditAdminMutation(req,conn,'admin.promo_code.status_changed','promo_code',id,{enabled:req.body.enabled});
      await conn.commit();
      res.json({id,enabled:req.body.enabled});
    }catch(err){await conn.rollback().catch(()=>{});throw err;}finally{conn.release();}
  }catch(err){next(err);}
});


// Phases 11–20 : supervision, preuves, communication et rapports de plateforme.
// Ces routes sont réservées à l'administrateur plateforme après MFA.

function adminCsvCell(value) {
  let text = String(value == null ? '' : value);
  if (/^[\s]*[=+\-@]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

router.get('/management/audit-events', async (req, res, next) => {
  const page = Number(req.query.page === undefined ? 1 : req.query.page);
  const limit = Number(req.query.limit === undefined ? 25 : req.query.limit);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000 ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    return res.status(400).json({ error: 'Pagination invalide.', code: 'INVALID_AUDIT_PAGINATION' });
  }
  const offset = (page - 1) * limit;
  try {
    const [[count]] = await pool.query('SELECT COUNT(*) AS total FROM pro_audit_events WHERE tenant_scope_id = 0');
    const [rows] = await pool.query(
      'SELECT id, actor_user_id, actor_kind, event_type, category, severity, entity_type, entity_id, outcome, chain_sequence, created_at ' +
      'FROM pro_audit_events WHERE tenant_scope_id = 0 ORDER BY chain_sequence DESC LIMIT ? OFFSET ?',
      [limit, offset]
    );
    res.json({
      items: rows,
      pagination: { page, limit, total: Number(count.total), total_pages: Math.ceil(Number(count.total) / limit) },
      scope: 'platform_admin_only'
    });
  } catch (err) { next(err); }
});

router.get('/management/audit-events/integrity', async (req, res, next) => {
  try {
    const result = await verifyAuditChain(null);
    auditAdmin('platform_audit_integrity_checked', req, {
      valid: result.valid, checked: Number(result.checked || 0), reason: result.valid ? null : result.reason
    });
    res.json({
      valid: result.valid,
      checked: Number(result.checked || 0),
      reason: result.valid ? null : result.reason,
      failed_sequence: result.failedSequence || null
    });
  } catch (err) { next(err); }
});

router.get('/management/audit-events/export.csv', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      'SELECT id, created_at, actor_user_id, actor_kind, event_type, category, severity, entity_type, entity_id, outcome, chain_sequence ' +
      'FROM pro_audit_events WHERE tenant_scope_id = 0 ORDER BY chain_sequence DESC LIMIT 5000'
    );
    const headers = ['id','created_at_utc','actor_user_id','actor_kind','event_type','category','severity','entity_type','entity_id','outcome','chain_sequence'];
    const csv = '\uFEFF' + [
      headers.map(adminCsvCell).join(';'),
      ...rows.map(row => headers.map(key => adminCsvCell(key === 'created_at_utc' ? row.created_at : row[key])).join(';'))
    ].join('\r\n');
    await appendAuditEvent({
      tenantId: null, actorUserId: Number(req.user.id), actorKind: 'platform_admin',
      eventType: 'admin.platform_audit.exported', category: 'administration', severity: 'medium',
      entityType: 'audit_registry', entityId: 'platform', outcome: 'success',
      ipAddress: req.ip || null, userAgent: req.get('user-agent') || null, requestId: req.requestId || null,
      metadata: { format: 'csv', row_count: rows.length, truncated: rows.length === 5000 }
    });
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="sunupilot-audit-plateforme.csv"');
    res.set('X-Export-Row-Count', String(rows.length));
    res.set('X-Export-Truncated', rows.length === 5000 ? 'true' : 'false');
    res.send(csv);
  } catch (err) { next(err); }
});

router.get('/management/security-summary', async (req, res, next) => {
  try {
    const [[summary]] = await pool.query(
      'SELECT COUNT(*) AS total, ' +
      "SUM(status IN ('open','acknowledged','investigating')) AS active, " +
      "SUM(status IN ('open','acknowledged','investigating') AND severity = 'critical') AS critical, " +
      "SUM(status IN ('open','acknowledged','investigating') AND severity = 'high') AS high, " +
      "COUNT(DISTINCT CASE WHEN status IN ('open','acknowledged','investigating') AND tenant_scope_id > 0 THEN tenant_scope_id END) AS affected_tenants, " +
      'SUM(last_seen_at >= DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 24 HOUR)) AS seen_last_24h ' +
      'FROM pro_security_alerts'
    );
    const [byStatus] = await pool.query('SELECT status, COUNT(*) AS total FROM pro_security_alerts GROUP BY status');
    const [bySeverity] = await pool.query(
      "SELECT severity, COUNT(*) AS total FROM pro_security_alerts WHERE status IN ('open','acknowledged','investigating') GROUP BY severity"
    );
    res.json({
      total: Number(summary.total || 0), active: Number(summary.active || 0),
      critical: Number(summary.critical || 0), high: Number(summary.high || 0),
      affected_tenants: Number(summary.affected_tenants || 0),
      seen_last_24h: Number(summary.seen_last_24h || 0),
      by_status: Object.fromEntries(byStatus.map(row => [row.status, Number(row.total)])),
      active_by_severity: Object.fromEntries(bySeverity.map(row => [row.severity, Number(row.total)])),
      detail_access: 'tenant_scoped_only'
    });
  } catch (err) { next(err); }
});

router.get('/management/system-health', async (req, res, next) => {
  let timeoutHandle;
  try {
    let database = 'up';
    try {
      await Promise.race([
        pool.query('SELECT 1'),
        new Promise((_, reject) => { timeoutHandle = setTimeout(() => reject(new Error('health_timeout')), 2500); })
      ]);
    } catch (_) { database = 'down'; }
    finally { if (timeoutHandle) clearTimeout(timeoutHandle); }
    const redisConfigured = isRedisConfigured();
    const redis = !redisConfigured ? 'not_configured' : (isRedisReady() ? 'up' : 'down');
    let pdfWorker = 'unknown';
    const pdfWorkerMaxAgeMs = resolveMaxAgeMs();
    if (String(process.env.PDF_WORKER_HEARTBEAT_FILE || '').trim()) {
      pdfWorker = await isHeartbeatFresh({ file: resolveHeartbeatFile(), maxAgeMs: pdfWorkerMaxAgeMs })
        ? 'up' : 'stale_or_unreachable';
    }
    const memory = process.memoryUsage();
    res.json({
      status: database === 'up' && (redis === 'up' || redis === 'not_configured') && pdfWorker !== 'stale_or_unreachable' ? 'operational' : 'degraded',
      database, redis, pdf_worker: pdfWorker,
      pdf_worker_heartbeat_max_age_ms: pdfWorkerMaxAgeMs,
      uptime_seconds: Math.floor(process.uptime()),
      memory: { rss_bytes: memory.rss, heap_used_bytes: memory.heapUsed, heap_total_bytes: memory.heapTotal },
      checked_at: new Date().toISOString()
    });
  } catch (err) { next(err); }
});

router.get('/management/backup-status', async (req, res, next) => {
  try {
    const names = await fs.readdir(BACKUP_DIR).catch(() => []);
    const archives = names.filter(name => /^samafacture-[A-Za-z0-9._-]+\.sql\.gz(?:\.enc)?$/.test(name));
    const files = await Promise.all(archives.map(async name => {
      const stat = await fs.lstat(require('node:path').join(BACKUP_DIR, name)).catch(() => null);
      return stat && stat.isFile() ? {
        name, size_bytes: stat.size, modified_at: stat.mtime.toISOString(),
        encrypted: name.endsWith('.sql.gz.enc'), modified_ms: stat.mtimeMs
      } : null;
    }));
    const validFiles = files.filter(Boolean).sort((a, b) => b.modified_ms - a.modified_ms);
    let offsite = { enabled: false, configuration_valid: true, verification: 'not_checked' };
    try {
      const config = getOffsiteConfig();
      offsite = { enabled: config.enabled === true, configuration_valid: true, verification: 'not_checked' };
    } catch (_) {
      offsite = {
        enabled: String(process.env.BACKUP_OFFSITE_ENABLED || '').toLowerCase() === 'true',
        configuration_valid: false, verification: 'not_checked'
      };
    }
    const latest = validFiles[0] || null;
    res.json({
      local: {
        enabled: String(process.env.BACKUP_ENABLED || 'true').toLowerCase() !== 'false',
        archive_count: validFiles.length,
        total_size_bytes: validFiles.reduce((total, file) => total + file.size_bytes, 0),
        latest: latest ? {
          name: latest.name, size_bytes: latest.size_bytes, modified_at: latest.modified_at,
          encrypted: latest.encrypted, age_hours: Math.max(0, (Date.now() - latest.modified_ms) / 3600000)
        } : null
      },
      offsite,
      note: offsite.enabled
        ? 'Configuration détectée ; la fraîcheur et l’intégrité distantes ne sont pas vérifiées par cette vue.'
        : 'Aucune preuve de réplication distante n’est disponible dans cette vue.'
    });
  } catch (err) { next(err); }
});

router.get('/management/email-status', (req, res) => {
  const port = Number(process.env.SMTP_PORT) || 587;
  res.json({
    configured: isSmtpConfigured(), port, secure_transport: port === 465,
    sender_configured: Boolean(String(process.env.SMTP_FROM || '').trim() || String(process.env.SMTP_USER || '').trim()),
    delivery_test: 'not_run',
    note: 'Aucun email de test n’est envoyé depuis le centre administrateur.'
  });
});

router.get('/management/subscription-overview', async (req, res, next) => {
  try {
    const [subscriptions] = await pool.query(
      'SELECT plan, statut, COUNT(*) AS total, SUM(auto_renew_enabled = 1) AS auto_renew_enabled, ' +
      'SUM(next_renewal_at >= UTC_TIMESTAMP() AND next_renewal_at < DATE_ADD(UTC_TIMESTAMP(), INTERVAL 7 DAY)) AS renewals_next_7_days ' +
      'FROM saas_subscriptions GROUP BY plan, statut ORDER BY plan, statut'
    );
    const [mandates] = await pool.query(
      'SELECT fournisseur, statut, COUNT(*) AS total FROM saas_subscription_mandates GROUP BY fournisseur, statut ORDER BY fournisseur, statut'
    );
    const [attempts] = await pool.query(
      'SELECT fournisseur, statut, simulated, COUNT(*) AS total FROM saas_subscription_payment_attempts GROUP BY fournisseur, statut, simulated ORDER BY fournisseur, statut, simulated'
    );
    const [[prices]] = await pool.query(
      "SELECT COUNT(*) AS total FROM saas_subscription_price_versions WHERE statut = 'active' " +
      'AND (valid_from IS NULL OR valid_from <= UTC_TIMESTAMP()) AND (valid_until IS NULL OR valid_until > UTC_TIMESTAMP())'
    );
    res.json({
      subscriptions: subscriptions.map(row => ({
        plan: row.plan, status: row.statut, total: Number(row.total),
        auto_renew_enabled: Number(row.auto_renew_enabled || 0),
        renewals_next_7_days: Number(row.renewals_next_7_days || 0)
      })),
      mandates: mandates.map(row => ({ provider: row.fournisseur, status: row.statut, total: Number(row.total) })),
      payment_attempts: attempts.map(row => ({
        provider: row.fournisseur, status: row.statut, simulated: Number(row.simulated) === 1, total: Number(row.total)
      })),
      active_public_prices: Number(prices.total || 0), live_payment_action: 'disabled'
    });
  } catch (err) { next(err); }
});

router.get('/management/analytics', async (req, res, next) => {
  try {
    const [registrations] = await pool.query(
      "SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS day, COUNT(*) AS registrations " +
      "FROM users WHERE created_at >= DATE_SUB(UTC_DATE(), INTERVAL 29 DAY) GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d') ORDER BY day"
    );
    const [trials] = await pool.query(
      "SELECT DATE_FORMAT(trial_started_at, '%Y-%m-%d') AS day, COUNT(*) AS trial_starts " +
      'FROM users WHERE trial_started_at IS NOT NULL AND trial_started_at >= DATE_SUB(UTC_DATE(), INTERVAL 29 DAY) ' +
      "GROUP BY DATE_FORMAT(trial_started_at, '%Y-%m-%d') ORDER BY day"
    );
    const [[summary]] = await pool.query(
      "SELECT COUNT(*) AS total_users, SUM(trial_status = 'trialing' AND trial_ends_at > UTC_TIMESTAMP()) AS active_trials, " +
      "SUM(trial_status = 'expired') AS expired_trials FROM users"
    );
    res.json({
      registrations: registrations.map(row => ({ day: row.day, total: Number(row.registrations) })),
      trial_starts: trials.map(row => ({ day: row.day, total: Number(row.trial_starts) })),
      summary: {
        total_users: Number(summary.total_users || 0), active_trials: Number(summary.active_trials || 0),
        expired_trials: Number(summary.expired_trials || 0)
      },
      period_days: 30, timezone: 'UTC'
    });
  } catch (err) { next(err); }
});

router.get('/management/promotions/export.csv', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      'SELECT p.id, p.name, p.discount_type, p.discount_value, p.currency, p.status, p.starts_at, p.ends_at, p.created_at, ' +
      '(SELECT COUNT(*) FROM sunupilot_promo_codes c WHERE c.promotion_id = p.id) AS codes, ' +
      '(SELECT COUNT(*) FROM sunupilot_promo_redemptions r WHERE r.promotion_id = p.id) AS redemptions, ' +
      "(SELECT COALESCE(SUM(r.discount_amount),0) FROM sunupilot_promo_redemptions r WHERE r.promotion_id = p.id AND r.status IN ('reserved','applied','refunded')) AS discount_total " +
      'FROM sunupilot_promotions p ORDER BY p.created_at DESC LIMIT 1000'
    );
    const headers = ['id','name','discount_type','discount_value','currency','status','starts_at','ends_at','created_at_utc','codes','redemptions','discount_total'];
    const csv = '\uFEFF' + [
      headers.map(adminCsvCell).join(';'),
      ...rows.map(row => headers.map(key => adminCsvCell(key === 'created_at_utc' ? row.created_at : row[key])).join(';'))
    ].join('\r\n');
    auditAdmin('promotion_report_exported', req, { rows: rows.length, format: 'csv' });
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="sunupilot-promotions.csv"');
    res.set('X-Export-Row-Count', String(rows.length));
    res.send(csv);
  } catch (err) { next(err); }
});

function validatePlatformNotice(input) {
  const title = String(input?.title || '').trim();
  const message = String(input?.message || '').trim();
  const severity = String(input?.severity || 'info');
  if (!title || title.length > 120 || !message || message.length > 600) {
    return { error: 'Le titre (120 caractères) et le message (600 caractères) sont obligatoires.' };
  }
  if (!['info','warning','maintenance'].includes(severity)) return { error: 'Le type d’annonce est invalide.' };
  const startsAt = adminDate(input?.starts_at);
  const endsAt = adminDate(input?.ends_at);
  if (startsAt === undefined || endsAt === undefined ||
      (startsAt && endsAt && startsAt >= endsAt) ||
      (input?.enabled !== undefined && typeof input.enabled !== 'boolean')) {
    return { error: 'La période ou l’état de l’annonce est invalide.' };
  }
  return {
    value: {
      id: crypto.randomUUID(), title, message, severity, enabled: input.enabled === true,
      starts_at: startsAt || null, ends_at: endsAt || null, updated_at: new Date().toISOString()
    }
  };
}

router.get('/management/platform-notice', async (req, res, next) => {
  try {
    const setting = await readAdminSetting('platform:notice');
    res.json({ notice: setting?.value || null });
  } catch (err) { next(err); }
});

router.put('/management/platform-notice', async (req, res, next) => {
  const checked = validatePlatformNotice(req.body || {});
  if (checked.error) return res.status(400).json({ error: checked.error });
  try {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await saveAdminSetting(conn, 'platform:notice', checked.value, req.user.id);
      await auditAdminMutation(req, conn, 'admin.platform_notice.updated', 'platform_notice', checked.value.id, {
        enabled: checked.value.enabled, severity: checked.value.severity
      });
      await conn.commit();
      auditAdmin('platform_notice_updated', req, { enabled: checked.value.enabled, severity: checked.value.severity });
      res.json({ notice: checked.value });
    } catch (err) { await conn.rollback().catch(() => {}); throw err; }
    finally { conn.release(); }
  } catch (err) { next(err); }
});

router.get('/management/diagnostics', async (req, res, next) => {
  try {
    const checks = await Promise.all([
      pool.query('SELECT 1').then(() => ({ name: 'database', status: 'up' })).catch(() => ({ name: 'database', status: 'down' })),
      Promise.resolve().then(() => ({
        name: 'redis',
        status: !isRedisConfigured() ? 'not_configured' : (isRedisReady() ? 'up' : 'down')
      })),
      Promise.resolve().then(() => ({ name: 'smtp', status: isSmtpConfigured() ? 'configured' : 'not_configured' })),
      Promise.resolve().then(() => ({ name: 'offsite_backup', status: getOffsiteConfig().enabled ? 'configured' : 'not_configured' }))
        .catch(() => ({ name: 'offsite_backup', status: 'configuration_error' }))
    ]);
    res.json({
      read_only: true, checks, checked_at: new Date().toISOString(),
      note: 'Aucun email, paiement, dump ou appel de modification n’est lancé par ce diagnostic.'
    });
  } catch (err) { next(err); }
});



// Phase 20 — bilan de préparation à la mise en ligne.
// Contrôles strictement en lecture seule : ne démarre aucun paiement, email, dump ou restauration.
router.get('/management/go-live-readiness', async (req, res, next) => {
  const production = process.env.NODE_ENV === 'production';
  const checks = [];
  const addCheck = (id, label, status, detail, action = null) => {
    checks.push({ id, label, status, detail, action });
  };
  try {
    const adminIds = String(process.env.SUNUPILOT_ADMIN_USER_IDS || '')
      .split(',').map(value => value.trim()).filter(value => /^\d+$/.test(value));
    const uniqueAdminIds = [...new Set(adminIds)];
    const [[database]] = await pool.query('SELECT 1 AS ok');
    addCheck('database', 'Connexion à la base de données', Number(database.ok) === 1 ? 'pass' : 'blocker',
      'La base répond à une requête de contrôle sans modification.');

    let schemaVersion = 0;
    try {
      const [[meta]] = await pool.query('SELECT version FROM _samafacture_schema_meta WHERE id = 1');
      schemaVersion = Number(meta?.version || 0);
      addCheck('schema', 'Version du schéma', schemaVersion >= 39 ? 'pass' : 'blocker',
        schemaVersion >= 39 ? 'Schéma ' + schemaVersion + ' détecté.' : 'Schéma ' + schemaVersion + ' ; migration 39 ou supérieure requise.');
    } catch (_) {
      addCheck('schema', 'Version du schéma', 'blocker', 'La table de version du schéma est absente ou illisible.');
    }

    const appUrl = String(process.env.APP_URL || '').trim();
    let publicHttps = false;
    try {
      const parsed = new URL(appUrl);
      const host = parsed.hostname.toLowerCase();
      const localHost = host === 'localhost' || host.endsWith('.localhost') ||
        host === '127.0.0.1' || host === '0.0.0.0' || host === '::1' || host === '[::1]';
      publicHttps = parsed.protocol === 'https:' && !localHost;
    } catch (_) {}
    addCheck('public_url', 'URL publique HTTPS', publicHttps ? 'pass' : (production ? 'blocker' : 'warning'),
      publicHttps ? 'APP_URL utilise un domaine HTTPS hors hôte local ; certificat et accès externe à vérifier séparément.' :
        'Configurer APP_URL avec un domaine public HTTPS avant la production.');

    const jwtValue = String(process.env.JWT_SECRET || '');
    const jwtPlaceholder = ['change_this_secret_in_production', 'changeme', 'change-me', 'replace-me']
      .includes(jwtValue.trim().toLowerCase());
    const jwtReady = Buffer.byteLength(jwtValue, 'utf8') >= 32 && !jwtPlaceholder;
    addCheck('jwt_secret', 'Secret JWT', jwtReady ? 'pass' : (production ? 'blocker' : 'warning'),
      jwtReady ? 'Présence et longueur minimale vérifiées ; la valeur du secret n’est jamais affichée.' : 'JWT_SECRET absent ou trop court.');
    const dataKeyReady = /^[a-fA-F0-9]{64}$/.test(String(process.env.DATA_ENCRYPTION_KEY || ''));
    addCheck('data_encryption', 'Clé de chiffrement des données', dataKeyReady ? 'pass' : (production ? 'blocker' : 'warning'),
      dataKeyReady ? 'Clé de 32 octets détectée ; aucune valeur de clé n’est exposée.' : 'DATA_ENCRYPTION_KEY doit contenir 64 caractères hexadécimaux.');
    let backupKeyReady = false;
    try { backupKeyReady = Boolean(getWriteEncryption()); } catch (_) {}
    addCheck('backup_encryption', 'Clé de chiffrement des sauvegardes', backupKeyReady ? 'pass' : (production ? 'blocker' : 'warning'),
      backupKeyReady ? 'Une clé d’écriture de sauvegarde est disponible ; aucune valeur de clé n’est exposée.' : 'Clé de sauvegarde absente ou invalide.');

    // Ne jamais déduire une allowlist CORS à partir d'APP_URL : en production,
    // le middleware CORS n'autorise aucune origine cross-origin si ALLOWED_ORIGINS est absent.
    const originList = String(process.env.ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean);
    let originReady = false;
    try {
      const publicOrigin = new URL(appUrl).origin;
      const originIsAllowed = value => {
        const parsed = new URL(value);
        // CORS compare la valeur brute de l'en-tête Origin : seuls des origins
        // canoniques sans chemin, query, fragment ou identifiants peuvent passer.
        if (parsed.protocol === 'https:') return parsed.origin === value;
        if (parsed.protocol === 'capacitor:') return value === 'capacitor://localhost';
        return !production && parsed.protocol === 'http:' &&
          parsed.origin === value &&
          ['localhost', '127.0.0.1', '::1', '[::1]'].includes(parsed.hostname.toLowerCase());
      };
      originReady = originList.length > 0 &&
        originList.includes(publicOrigin) &&
        originList.every(originIsAllowed);
    } catch (_) {}
    const corsDetail = originReady
      ? 'L’origine APP_URL est explicitement autorisée ; HTTPS web et origine Capacitor locale sont acceptés.'
      : (!originList.length
        ? 'ALLOWED_ORIGINS est absent ; configurez explicitement APP_URL et les origines natives nécessaires.'
        : 'ALLOWED_ORIGINS doit inclure exactement APP_URL et ne contenir que HTTPS ou les origines natives Capacitor autorisées.');
    addCheck('cors', 'Origines CORS', originReady ? 'pass' : (production ? 'blocker' : 'warning'), corsDetail);

    if (!uniqueAdminIds.length) {
      addCheck('admin_allowlist', 'Liste blanche des administrateurs', 'blocker',
        'SUNUPILOT_ADMIN_USER_IDS est vide ou invalide.');
      addCheck('admin_mfa', 'Double authentification administrateur', 'blocker',
        'Impossible de vérifier le TOTP sans administrateur configuré.');
    } else {
      const placeholders = uniqueAdminIds.map(() => '?').join(',');
      const [admins] = await pool.query(
        'SELECT id, admin_totp_enabled_at FROM users WHERE id IN (' + placeholders + ')',
        uniqueAdminIds
      );
      const configuredIds = new Set(admins.map(row => String(row.id)));
      const missingIds = uniqueAdminIds.filter(id => !configuredIds.has(id));
      addCheck('admin_allowlist', 'Liste blanche des administrateurs',
        missingIds.length === 0 ? 'pass' : 'blocker',
        missingIds.length === 0 ? uniqueAdminIds.length + ' compte(s) administrateur(s) configuré(s).' :
          'Au moins un identifiant de la liste blanche ne correspond pas à un compte existant.');
      const mfaEnabled = admins.filter(row => row.admin_totp_enabled_at).length;
      const mfaComplete = admins.length === uniqueAdminIds.length && mfaEnabled === uniqueAdminIds.length;
      addCheck('admin_mfa', 'Double authentification administrateur',
        mfaComplete ? 'pass' : (production ? 'blocker' : 'warning'),
        mfaComplete ? 'TOTP activé pour tous les administrateurs de la liste blanche.' :
          mfaEnabled + ' sur ' + uniqueAdminIds.length + ' administrateur(s) avec TOTP activé.');
    }

    let auditKeyMaterial = '';
    const auditKeyVersion = Number(process.env.AUDIT_LOG_HMAC_KEY_VERSION || 1);
    let auditKeyring = {};
    let auditKeyringValid = true;
    if (process.env.AUDIT_LOG_HMAC_KEYRING) {
      try {
        auditKeyring = JSON.parse(process.env.AUDIT_LOG_HMAC_KEYRING);
        auditKeyringValid = Boolean(auditKeyring && typeof auditKeyring === 'object' && !Array.isArray(auditKeyring));
      } catch (_) { auditKeyringValid = false; }
    }
    if (auditKeyringValid) auditKeyMaterial = auditKeyring[String(auditKeyVersion)];
    if (!auditKeyMaterial && auditKeyVersion === Number(process.env.AUDIT_LOG_HMAC_KEY_VERSION || 1)) {
      auditKeyMaterial = process.env.AUDIT_LOG_HMAC_KEY || process.env.DATA_ENCRYPTION_KEY || '';
    }
    if (!auditKeyMaterial && !production && auditKeyVersion === 1) auditKeyMaterial = process.env.JWT_SECRET || '';
    const auditKeyConfigured = auditKeyringValid &&
      Number.isInteger(auditKeyVersion) && auditKeyVersion >= 1 && auditKeyVersion <= 65535 &&
      typeof auditKeyMaterial === 'string' && Buffer.byteLength(auditKeyMaterial, 'utf8') >= 32;
    let auditIntegrity = null;
    try { auditIntegrity = await verifyAuditChain(null); } catch (_) {}
    const auditHmacReady = auditKeyConfigured && Boolean(auditIntegrity && auditIntegrity.valid === true);
    addCheck('audit_hmac', 'Intégrité du journal HMAC',
      auditHmacReady ? 'pass' : (production ? 'blocker' : 'warning'),
      auditHmacReady
        ? Number(auditIntegrity.checked || 0) + ' événement(s) vérifié(s), chaîne HMAC signée et intègre.'
        : 'Clé HMAC absente ou invalide, ou chaîne non vérifiable ; vérifier les clés et le registre.');

    const redisConfigured = isRedisConfigured();
    const redisReady = redisConfigured && isRedisReady();
    addCheck('redis', 'Redis', redisReady ? 'pass' : (redisConfigured ? 'blocker' : 'warning'),
      redisReady ? 'Redis configuré et connecté.' : (redisConfigured ? 'Redis configuré mais non joignable.' : 'Redis non configuré ; vérifier les fonctionnalités qui en dépendent.'));

    let pdfWorkerStatus = 'unknown';
    if (String(process.env.PDF_WORKER_HEARTBEAT_FILE || '').trim()) {
      pdfWorkerStatus = await isHeartbeatFresh({ file: resolveHeartbeatFile(), maxAgeMs: resolveMaxAgeMs() }) ? 'up' : 'stale';
    }
    addCheck('pdf_worker', 'Worker PDF', pdfWorkerStatus === 'up' ? 'pass' : (pdfWorkerStatus === 'stale' ? 'blocker' : 'warning'),
      pdfWorkerStatus === 'up' ? 'Battement de cœur récent.' :
        (pdfWorkerStatus === 'stale' ? 'Le battement de cœur du worker PDF est absent ou trop ancien.' :
          'Chemin de heartbeat non configuré ; état du worker non vérifié depuis ce processus.'));

    const smtpReady = isSmtpConfigured();
    addCheck('smtp', 'Configuration SMTP', smtpReady ? 'pass' : 'warning',
      smtpReady ? 'Paramètres SMTP présents ; aucun email de test n’a été envoyé.' : 'SMTP non configuré ; les emails transactionnels ne sont pas garantis.');

    const backupNames = await fs.readdir(BACKUP_DIR).catch(() => []);
    const backupFiles = await Promise.all(backupNames
      .filter(name => /^samafacture-[A-Za-z0-9._-]+\.sql\.gz(?:\.enc)?$/.test(name))
      .map(async name => {
        const stat = await fs.lstat(require('node:path').join(BACKUP_DIR, name)).catch(() => null);
        return stat && stat.isFile() ? { name, mtime: stat.mtimeMs, encrypted: name.endsWith('.sql.gz.enc') } : null;
      }));
    const archives = backupFiles.filter(Boolean).sort((a, b) => b.mtime - a.mtime);
    const latestBackup = archives[0] || null;
    const backupFresh = latestBackup && (Date.now() - latestBackup.mtime) <= 24 * 60 * 60 * 1000;
    const backupOk = Boolean(latestBackup && latestBackup.encrypted && backupFresh);
    addCheck('local_backup', 'Sauvegarde locale récente et chiffrée',
      backupOk ? 'pass' : (production ? 'blocker' : 'warning'),
      !latestBackup ? 'Aucune archive locale détectée.' :
        (!latestBackup.encrypted ? 'La dernière archive n’est pas chiffrée.' :
          (!backupFresh ? 'La dernière archive date de plus de 24 heures.' :
            'Dernière archive chiffrée créée il y a moins de 24 heures.')));

    let offsiteEnabled = false;
    let offsiteConfigured = false;
    try {
      const offsite = getOffsiteConfig();
      offsiteEnabled = offsite.enabled === true;
      offsiteConfigured = true;
    } catch (_) {}
    addCheck('offsite_backup', 'Réplication hors site',
      offsiteEnabled && offsiteConfigured ? 'manual' : (production ? 'blocker' : 'warning'),
      offsiteEnabled && offsiteConfigured
        ? 'Configuration détectée. La fraîcheur distante et la restauration doivent être vérifiées depuis un hôte indépendant.'
        : 'Stockage hors site non configuré ou configuration invalide.',
      'Configurer un bucket indépendant, vérifier l’archive distante et exécuter une restauration dans une base isolée.');

    addCheck('restore_drill', 'Test réel de restauration',
      'manual',
      'Ce tableau ne restaure aucune sauvegarde. Aucune preuve de restauration réelle n’est déduite des tests simulés.',
      'Restaurer une sauvegarde récente dans une base temporaire séparée et consigner RPO/RTO.');

    addCheck('saas_checkout', 'Encaissement des abonnements SaaS',
      'warning',
      'Le checkout récurrent reste désactivé par sécurité ; aucun paiement réel ne peut être déclenché depuis le centre admin.',
      'Valider les mandats, webhooks signés, règles de renouvellement et tests fournisseur avant d’activer les encaissements.');

    const blockers = checks.filter(check => check.status === 'blocker').length;
    const warnings = checks.filter(check => check.status === 'warning').length;
    const manual = checks.filter(check => check.status === 'manual').length;
    const overall = blockers ? 'blocked' : (warnings || manual ? 'needs_review' : 'ready');
    auditAdmin('platform_go_live_readiness_checked', req, {
      overall, blockers, warnings, manual, schema_version: schemaVersion
    });
    res.set('Cache-Control', 'no-store, max-age=0');
    res.json({
      read_only: true,
      environment: production ? 'production' : (process.env.NODE_ENV || 'development'),
      overall,
      blockers, warnings, manual,
      checks,
      checked_at: new Date().toISOString(),
      note: 'Rapport indicatif. Les validations manuelles restent obligatoires ; aucune action financière, sauvegarde ou restauration n’est lancée.'
    });
  } catch (err) { next(err); }
});

// Formules, tarifs, abonnements et rappels : mêmes contrôles (session, administrateur, MFA).
router.use('/saas', require('./admin-saas'));

module.exports = router;
