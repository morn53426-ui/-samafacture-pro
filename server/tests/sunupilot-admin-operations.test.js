'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const publicRoot = path.join(root, '..', 'public');
const readServer = file => fs.readFileSync(path.join(root, file), 'utf8');
const readPublic = file => fs.readFileSync(path.join(publicRoot, file), 'utf8');

const admin = readServer('routes/admin.js');
const publicRoutes = readServer('routes/public.js');
const api = readPublic('js/api.js');
const sidebar = readPublic('js/sidebar.js');
const dashboard = readPublic('js/admin.js');
const adminHtml = readPublic('admin.html');
const serviceWorker = readPublic('sw.js');

describe('SUNUPILOT — phases 11 à 20 du centre de supervision', () => {
  test('toutes les routes de supervision héritent de la liste blanche et du MFA', () => {
    const platformGuard = admin.indexOf('router.use(noStore, adminLimiter, requireAuth, requirePlatformAdmin);');
    const mfaGuard = admin.indexOf('router.use(requireAdminMfa);');
    const operationsStart = admin.indexOf("router.get('/management/audit-events'");
    assert.ok(platformGuard >= 0, 'la allowlist administrateur doit être appliquée');
    assert.ok(mfaGuard > platformGuard, 'la double authentification doit être appliquée après la allowlist');
    assert.ok(operationsStart > mfaGuard, 'les routes de supervision doivent être déclarées après le MFA');
  });

  test('le registre HMAC de portée plateforme est vérifiable et exportable avec des limites', () => {
    assert.ok(admin.includes("router.get('/management/audit-events'"));
    assert.ok(admin.includes("router.get('/management/audit-events/integrity'"));
    assert.ok(admin.includes('verifyAuditChain(null)'));
    assert.ok(admin.includes("router.get('/management/audit-events/export.csv'"));
    assert.ok(admin.includes('LIMIT 5000'));
    assert.ok(admin.includes('admin.platform_audit.exported'));
    assert.ok(admin.includes('function adminCsvCell'));
    assert.ok(admin.includes("text = \"'\" + text"), 'les cellules CSV interprétables comme formule doivent être neutralisées');
  });

  test('les alertes de sécurité sont agrégées sans exposer les dossiers d’autres tenants', () => {
    const start = admin.indexOf("router.get('/management/security-summary'");
    const end = admin.indexOf("router.get('/management/system-health'", start);
    const block = admin.slice(start, end);
    assert.ok(start >= 0 && end > start);
    assert.ok(block.includes('COUNT(*) AS total'));
    assert.ok(block.includes('tenant_scope_id > 0'));
    assert.ok(block.includes("detail_access: 'tenant_scoped_only'"));
    assert.ok(!block.includes('SELECT *'));
    assert.ok(!block.includes('details_json'));
  });

  test('la santé technique ne lance que des sondes légères et qualifie le worker PDF', () => {
    const start = admin.indexOf("router.get('/management/system-health'");
    const end = admin.indexOf("router.get('/management/backup-status'", start);
    const block = admin.slice(start, end);
    assert.ok(block.includes("pool.query('SELECT 1')"));
    assert.ok(block.includes('isRedisConfigured()'));
    assert.ok(block.includes('isRedisReady()'));
    assert.ok(block.includes('PDF_WORKER_HEARTBEAT_FILE'));
    assert.ok(block.includes("pdfWorker !== 'stale_or_unreachable'"));
    assert.ok(!block.includes('UPDATE '));
  });

  test('les sauvegardes sont inventoriées localement sans suivre de symlink ni prétendre vérifier S3', () => {
    const start = admin.indexOf("router.get('/management/backup-status'");
    const end = admin.indexOf("router.get('/management/email-status'", start);
    const block = admin.slice(start, end);
    assert.ok(block.includes('fs.readdir(BACKUP_DIR)'));
    assert.ok(block.includes('fs.lstat('));
    assert.ok(block.includes("verification: 'not_checked'"));
    assert.ok(block.includes('la fraîcheur et l’intégrité distantes ne sont pas vérifiées'));
    assert.ok(!block.includes('downloadOffsite'));
    assert.ok(!block.includes('restoreBackup'));
  });

  test('SMTP, abonnements et diagnostics restent strictement en lecture seule', () => {
    const emailStart = admin.indexOf("router.get('/management/email-status'");
    const subscriptionStart = admin.indexOf("router.get('/management/subscription-overview'", emailStart);
    const analyticsStart = admin.indexOf("router.get('/management/analytics'", subscriptionStart);
    const diagnosticsStart = admin.indexOf("router.get('/management/diagnostics'", analyticsStart);
    const email = admin.slice(emailStart, subscriptionStart);
    const subscription = admin.slice(subscriptionStart, analyticsStart);
    const diagnostics = admin.slice(diagnosticsStart, admin.indexOf('module.exports = router;', diagnosticsStart));
    assert.ok(email.includes('isSmtpConfigured()'));
    assert.ok(email.includes("delivery_test: 'not_run'"));
    assert.ok(!email.includes('sendMail('));
    assert.ok(subscription.includes('saas_subscriptions'));
    assert.ok(subscription.includes('saas_subscription_mandates'));
    assert.ok(subscription.includes('saas_subscription_payment_attempts'));
    assert.ok(subscription.includes("live_payment_action: 'disabled'"));
    assert.ok(diagnostics.includes('read_only: true'));
    assert.ok(diagnostics.includes('Aucun email, paiement, dump ou appel de modification'));
  });

  test('les indicateurs d’acquisition sont agrégés sur une fenêtre UTC de 30 jours', () => {
    const start = admin.indexOf("router.get('/management/analytics'");
    const end = admin.indexOf("router.get('/management/promotions/export.csv'", start);
    const block = admin.slice(start, end);
    assert.ok(block.includes('DATE_SUB(UTC_DATE(), INTERVAL 29 DAY)'));
    assert.ok(block.includes('GROUP BY DATE_FORMAT(created_at'));
    assert.ok(block.includes('GROUP BY DATE_FORMAT(trial_started_at'));
    assert.ok(block.includes("period_days: 30, timezone: 'UTC'"));
    assert.ok(!block.includes('email'));
  });

  test('les exports sont bornés et les champs CSV sont protégés contre les formules', () => {
    const start = admin.indexOf("router.get('/management/promotions/export.csv'");
    const end = admin.indexOf('function validatePlatformNotice', start);
    const block = admin.slice(start, end);
    assert.ok(block.includes('LIMIT 1000'));
    assert.ok(block.includes('adminCsvCell'));
    assert.ok(block.includes('redemptions'));
    assert.ok(block.includes('discount_total'));
    assert.ok(!block.includes('c.code'));
  });

  test('une annonce de plateforme est validée et servie sans cache HTTP', () => {
    const adminStart = admin.indexOf('function validatePlatformNotice');
    const publicStart = publicRoutes.indexOf("router.get('/platform-notice'");
    const publicBlock = publicRoutes.slice(publicStart);
    assert.ok(adminStart >= 0);
    assert.ok(admin.includes("router.put('/management/platform-notice'"));
    assert.ok(admin.includes("saveAdminSetting(conn, 'platform:notice'"));
    assert.ok(admin.includes('admin.platform_notice.updated'));
    assert.ok(publicStart >= 0);
    assert.ok(publicBlock.includes("res.set('Cache-Control', 'no-store')"));
    assert.ok(publicBlock.includes("String(value.title || '').slice(0, 120)"));
    assert.ok(publicBlock.includes("String(value.message || '').slice(0, 600)"));
  });

  test('le front rend l’annonce avec textContent et contourne le cache hors ligne', () => {
    const bannerStart = sidebar.indexOf('async function loadPlatformNoticeBanner()');
    const bannerEnd = sidebar.indexOf('function toggleSidebar()', bannerStart);
    const banner = sidebar.slice(bannerStart, bannerEnd);
    assert.ok(banner.includes('message.textContent = String(notice.message)'));
    assert.ok(banner.includes('heading.textContent = String(notice.title)'));
    assert.ok(!banner.includes('innerHTML'));
    assert.ok(banner.includes('sessionStorage'));
    assert.ok(api.includes("path === '/public/platform-notice'"));
    assert.ok(api.includes('const bypassReadCache = adminPrivateRead'));
    assert.ok(api.includes('if (bypassReadCache) fetchOptions.cache ='));
    assert.ok(api.includes('if (bypassReadCache) return null'));
  });

  test('le tableau de bord expose les contrôles des phases 11 à 20 et la PWA embarque les styles', () => {
    for (const id of [
      'ops-security-active', 'ops-system-status', 'ops-backup-count',
      'ops-audit-events', 'ops-subscriptions-table', 'ops-analytics-table',
      'management-platform-notice-form', 'ops-diagnostics'
    ]) assert.ok(adminHtml.includes(id), id);
    assert.ok(dashboard.includes('loadManagementOperations'));
    assert.ok(dashboard.includes('/admin/management/audit-events/integrity'));
    assert.ok(dashboard.includes('/admin/management/subscription-overview'));
    assert.match(serviceWorker, /const CACHE_NAME = ['"]sunupilot-shell-v\d+['"]/);
    assert.ok(serviceWorker.includes("'/css/abonnement-promo.css'"));
  });

  test('le rapport de préparation au lancement applique les prérequis techniques et manuels', () => {
    const start = admin.indexOf("router.get('/management/go-live-readiness'");
    const end = admin.indexOf('module.exports = router;', start);
    const block = admin.slice(start, end);
    assert.ok(start >= 0 && end > start);
    assert.ok(block.includes('schemaVersion >= 38'));
    assert.ok(block.includes('jwtPlaceholder'));
    assert.ok(block.includes('backupKeyReady = Boolean(getWriteEncryption())'));
    assert.ok(block.includes("parsed.protocol === 'capacitor:'"));
    assert.ok(block.includes('auditKeyConfigured && Boolean(auditIntegrity && auditIntegrity.valid === true)'));
    assert.ok(block.includes('verifyAuditChain(null)'));
    assert.ok(block.includes("addCheck('restore_drill'"));
    assert.ok(block.includes("addCheck('saas_checkout'"));
    assert.ok(block.includes("fs.lstat(require('node:path').join(BACKUP_DIR, name))"));
    assert.ok(block.includes("overall = blockers ? 'blocked' : (warnings || manual ? 'needs_review' : 'ready')"));
    assert.ok(block.includes("res.set('Cache-Control', 'no-store, max-age=0')"));
  });

});
