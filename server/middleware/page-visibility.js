'use strict';
const path = require('node:path');
const { pool } = require('../config/db');
const { requireAuth } = require('./auth');
const PAGES = new Set([
  'assistant-ia.html','automatisations.html','crm.html','rapports.html',
  'produits.html','achats.html','factures-recurrentes.html','paiements-professionnels.html',
  'internationalisation.html','support.html','aide.html','groupe-entreprise.html'
]);
const API_PAGES = [
  ['/api/assistant','assistant-ia.html'],
  ['/api/rapports/export-excel','rapports.html'],
  ['/api/pro/automations','automatisations.html'],
  ['/api/pro/crm','crm.html'],
  ['/api/pro/purchase-orders','achats.html'],
  ['/api/pro/suppliers','achats.html'],
  // Les entrepôts restent partagés par Achats, Devis et la création de factures.
  ['/api/pro/inventory','achats.html'],
  ['/api/factures-recurrentes','factures-recurrentes.html'],
  ['/api/pro/payment-gateways','paiements-professionnels.html'],
  ['/api/pro/localization','internationalisation.html'],
  ['/api/pro/company-group','groupe-entreprise.html']
];
const API_PAGE_PATTERNS = [
  [/^\\/api\\/pro\\/clients\\/\\d+\\/portal(?:\\/|$)/, 'crm.html'],
  [/^\\/api\\/pro\\/invoices\\/\\d+\\/checkout(?:\\/|$)/, 'paiements-professionnels.html']
];
function decodeSetting(value) {
  if (value && typeof value === 'object') return value;
  if (typeof value !== 'string') return null;
  try { return JSON.parse(value); } catch (_) { return null; }
}
function pageForRequest(req) {
  // Express ignore la casse des routes : le filtre doit faire de même.
  const requestPath = String(req.path || '').toLowerCase();
  if (requestPath.startsWith('/api/')) {
    const match = API_PAGES.find(([prefix]) => requestPath === prefix || requestPath.startsWith(prefix + '/'));
    if (match) return match[1];
    const patternMatch = API_PAGE_PATTERNS.find(([pattern]) => pattern.test(requestPath));
    return patternMatch ? patternMatch[1] : null;
  }
  const page = path.basename(requestPath);
  return PAGES.has(page) ? page : null;
}
async function pageVisibilityMiddleware(req, res, next) {
  const page = pageForRequest(req);
  if (!page) return next();
  try {
    const [rows] = await pool.query(
      'SELECT setting_value FROM sunupilot_admin_settings WHERE setting_key = ? LIMIT 1',
      ['page:' + page]
    );
    const setting = rows.length ? decodeSetting(rows[0].setting_value) : null;
    if (!setting || setting.visible !== false) return next();
    return requireAuth(req, res, () => {
      const admins = String(process.env.SUNUPILOT_ADMIN_USER_IDS || '')
        .split(',').map(value => value.trim()).filter(value => /^\d+$/.test(value));
      if (admins.includes(String(req.user && req.user.id))) return next();
      res.setHeader('Cache-Control', 'no-store');
      return res.status(404).json({
        error: 'Cette fonctionnalité est temporairement indisponible.',
        code: 'PAGE_HIDDEN'
      });
    });
  } catch (err) {
    return next(err);
  }
}
module.exports = pageVisibilityMiddleware;
