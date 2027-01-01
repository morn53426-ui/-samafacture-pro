const express = require('express');
const crypto = require('crypto');
const { genererNumeroFactureApi } = require('../utils/api-invoice-number');
const { pool } = require('../config/db');
const { appendAuditEvent } = require('../utils/audit-ledger');
const { computeTotals, insererLignesFacture, ajusterStockFacture } = require('./factures');
const { reserveMonthlyInvoiceQuota } = require('../utils/invoice-quota');
const { queueWebhookEvent } = require('../utils/pro-webhooks');
const { addInvoiceBalances } = require('../utils/invoice-balance');
const { localDateString } = require('../utils/local-date');
const { lockTenantProductIds, detachMissingProductIds } = require('../utils/product-locking');
const { generateVerificationCode } = require('../services/public-document-tokens');
const { captureInvoiceDocumentSnapshot } = require('../services/invoice-document-snapshot');
const { resolveInvoiceStatus } = require('../services/invoice-status');
const { parseAfficherTamponNonPaye } = require('../utils/invoice-stamp-option');

const router = express.Router();

async function authenticateApiKey(req, res, next) {
  try {
    const raw = req.get('X-SamaFacture-Key') || (req.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (!raw || !/^sf_live_[a-f0-9]{64}$/i.test(raw)) return res.status(401).json({ error: 'Clé API manquante ou invalide.' });
    const hash = crypto.createHash('sha256').update(raw).digest('hex');
    const [rows] = await pool.query(
      'SELECT k.id, k.user_id, k.scopes_json, u.closed_at, u.platform_block_reason, u.platform_blocked_until, ' +
      'CASE WHEN u.platform_blocked_at IS NOT NULL AND (u.platform_blocked_until IS NULL OR u.platform_blocked_until > UTC_TIMESTAMP()) THEN 1 ELSE 0 END AS platform_blocked ' +
      'FROM pro_api_keys k JOIN users u ON u.id = k.user_id ' +
      'WHERE k.token_hash = ? AND k.revoked_at IS NULL AND (k.expire_at IS NULL OR k.expire_at > NOW()) LIMIT 1',
      [hash]
    );
    if (!rows.length) return res.status(401).json({ error: 'Clé API inconnue, expirée ou révoquée.' });
    // Les clés API sont une authentification indépendante des JWT : elles doivent
    // appliquer les mêmes suspensions plateforme et fermetures de compte.
    if (rows[0].closed_at) {
      return res.status(403).json({ error: 'Ce compte est fermé.', code: 'COMPTE_FERME' });
    }
    if (Number(rows[0].platform_blocked) === 1) {
      return res.status(403).json({
        error: rows[0].platform_block_reason || 'Ce compte est temporairement bloqué par l’administration.',
        code: 'COMPTE_BLOQUE',
        blocked_until: rows[0].platform_blocked_until || null
      });
    }
    let scopes;
    try {
      scopes = Array.isArray(rows[0].scopes_json)
        ? rows[0].scopes_json
        : JSON.parse(rows[0].scopes_json || '[]');
    } catch (_) {
      return res.status(401).json({ error: 'Clé API invalide : permissions illisibles.' });
    }
    if (!Array.isArray(scopes) || !scopes.every(scope => typeof scope === 'string')) {
      return res.status(401).json({ error: 'Clé API invalide : permissions mal formées.' });
    }
    req.apiKeyId = Number(rows[0].id);
    req.apiUserId = Number(rows[0].user_id);
    req.apiScopes = scopes;
    await pool.query('UPDATE pro_api_keys SET derniere_utilisation = NOW() WHERE id = ?', [req.apiKeyId]);
    next();
  } catch (err) { next(err); }
}

function parseIsoDateOnly(value) {
  const text = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const parsed = new Date(text + 'T00:00:00.000Z');
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== text ? null : text;
}


function canonicalizeForIdempotency(value) {
  if (Array.isArray(value)) return value.map(canonicalizeForIdempotency);
  if (value && typeof value === 'object') {
    const normalized = Object.create(null);
    for (const key of Object.keys(value).sort()) {
      normalized[key] = canonicalizeForIdempotency(value[key]);
    }
    return normalized;
  }
  return value;
}

function hashInvoiceRequest(body) {
  const payload = JSON.stringify({
    method: 'POST',
    path: '/api/v1/invoices',
    body: canonicalizeForIdempotency(body || {})
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

// Une clé déjà utilisée n'est rejouée que si l'empreinte du corps correspond.
// Les factures historiques sans empreinte sont refusées explicitement.
function respondWithIdempotentInvoice(res, existingRows, requestHash) {
  if (!existingRows.length) return false;
  const invoice = existingRows[0];
  const storedHash = String(invoice.idempotency_request_hash || '').toLowerCase();

  if (!/^[a-f0-9]{64}$/.test(storedHash)) {
    res.status(409).json({
      error: 'Cette clé a déjà été utilisée avant la vérification du contenu. Vérifiez la facture existante et utilisez une nouvelle clé pour toute nouvelle opération.',
      code: 'IDEMPOTENCY_KEY_FINGERPRINT_UNAVAILABLE'
    });
    return true;
  }

  if (storedHash !== requestHash) {
    res.status(409).json({
      error: 'Cette Idempotency-Key a déjà été utilisée avec un contenu différent.',
      code: 'IDEMPOTENCY_KEY_CONFLICT'
    });
    return true;
  }

  res.status(200).json({
    facture: {
      id: invoice.id,
      numero: invoice.numero,
      total: invoice.total,
      statut: invoice.statut,
      devise: invoice.devise
    },
    idempotent_replay: true
  });
  return true;
}

function requireScope(scope) {
  return (req, res, next) => {
    if (req.apiScopes.includes(scope)) return next();
    return res.status(403).json({ error: 'Cette clé API ne possède pas la permission ' + scope + '.' });
  };
}

router.use(authenticateApiKey);

router.get('/health', (req, res) => res.json({ status: 'ok', api: 'SamaFacture Pro v1' }));

router.get('/clients', requireScope('clients:read'), async (req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT id, nom, email, telephone, whatsapp, adresse, created_at FROM clients WHERE user_id = ? ORDER BY nom LIMIT 500', [req.apiUserId]);
    res.json({ data: rows });
  } catch (err) { next(err); }
});

router.get('/products', requireScope('products:read'), async (req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT id, nom, reference, prix_ht, tva, stock, categorie, description FROM produits WHERE user_id = ? ORDER BY nom LIMIT 500', [req.apiUserId]);
    res.json({ data: rows });
  } catch (err) { next(err); }
});

router.get('/invoices', requireScope('invoices:read'), async (req, res, next) => {
  try {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const [rows] = await pool.query(
      'SELECT f.id, f.numero, f.type, f.date_emission, f.date_echeance, f.statut, f.total, f.montant_paye, f.devise, c.nom AS client_nom, u.fuseau_horaire AS company_timezone FROM factures f JOIN clients c ON c.id = f.client_id AND c.user_id = f.user_id JOIN users u ON u.id = f.user_id WHERE f.user_id = ? ORDER BY f.date_emission DESC, f.id DESC LIMIT ?',
      [req.apiUserId, limit]
    );
    const rowsWithBalances = await addInvoiceBalances(pool, req.apiUserId, rows);
    res.json({ data: rowsWithBalances.map(row => {
      const item = { ...row, statut: resolveInvoiceStatus(row, localDateString(row.company_timezone || 'Africa/Dakar')) };
      delete item.company_timezone;
      return item;
    }) });
  } catch (err) { next(err); }
});

router.post('/invoices', requireScope('invoices:write'), async (req, res, next) => {
  let conn;
  let idempotencyKey = null;
  let idempotencyRequestHash = null;
  try {
    const uid = req.apiUserId;
    const [[company]] = await pool.query('SELECT devise, fuseau_horaire FROM users WHERE id = ? LIMIT 1', [uid]);
    if (!company) return res.status(401).json({ error: 'Compte associé à la clé API introuvable.' });
    let companyCurrency = String(company.devise || 'FCFA').toUpperCase();
    const hasExplicitEmissionDate = req.body.date_emission !== undefined && req.body.date_emission !== null && req.body.date_emission !== '';
    let dateEmission = hasExplicitEmissionDate
      ? parseIsoDateOnly(req.body.date_emission)
      : localDateString(company.fuseau_horaire || 'Africa/Dakar');
    const dateEcheance = req.body.date_echeance === undefined || req.body.date_echeance === null || req.body.date_echeance === ''
      ? null
      : parseIsoDateOnly(req.body.date_echeance);
    if (!dateEmission || (req.body.date_echeance && !dateEcheance)) {
      return res.status(400).json({ error: 'Date d’émission ou date d’échéance invalide (format attendu : AAAA-MM-JJ).' });
    }
    const clientId = Number(req.body.client_id);
    const [clients] = await pool.query('SELECT id FROM clients WHERE id = ? AND user_id = ?', [clientId, uid]);
    if (!clients.length) return res.status(400).json({ error: 'Client invalide pour cette clé API.' });
    idempotencyKey = String(req.get('Idempotency-Key') || '').trim() || null;
    if (idempotencyKey && (idempotencyKey.length < 8 || idempotencyKey.length > 100)) return res.status(400).json({ error: 'Idempotency-Key invalide (8 à 100 caractères).' });
    if (idempotencyKey) {
      idempotencyRequestHash = hashInvoiceRequest(req.body);
      const [existing] = await pool.query(
        'SELECT id, numero, total, statut, devise, idempotency_request_hash FROM factures WHERE user_id = ? AND idempotency_key = ? LIMIT 1',
        [uid, idempotencyKey]
      );
      if (respondWithIdempotentInvoice(res, existing, idempotencyRequestHash)) return;
    }
    const optionTampon = parseAfficherTamponNonPaye(req.body.afficher_tampon_non_paye);
    if (!optionTampon.ok) return res.status(400).json({ error: optionTampon.error });
    const inputLines = Array.isArray(req.body.lignes) ? req.body.lignes : [];
    if (!inputLines.length || inputLines.length > 100) return res.status(400).json({ error: 'Une facture doit contenir entre 1 et 100 lignes.' });
    if (inputLines.some(line => !line || typeof line !== 'object' || Array.isArray(line))) {
      return res.status(400).json({ error: 'Chaque ligne de facture doit être un objet valide.' });
    }
    const productIds = [...new Set(inputLines.map(l => Number(l.produit_id)).filter(n => Number.isInteger(n) && n > 0))];
    let validProducts = new Set();
    if (productIds.length) {
      const placeholders = productIds.map(() => '?').join(',');
      const [products] = await pool.query('SELECT id FROM produits WHERE user_id = ? AND id IN (' + placeholders + ')', [uid, ...productIds]);
      validProducts = new Set(products.map(p => Number(p.id)));
    }
    const lines = inputLines.map(l => ({ ...l, produit_id: validProducts.has(Number(l.produit_id)) ? Number(l.produit_id) : null }));
    // Une remise ou des frais invalides sont une erreur de saisie (400), pas une panne :
    // computeTotals lève une Error générique que next(err) transformait en 500, alors que
    // la route interne /factures renvoie bien 400 pour les mêmes entrées.
    let totals;
    try {
      totals = computeTotals(lines, req.body.remise, req.body.frais_livraison);
    } catch (validationError) {
      return res.status(400).json({ error: validationError.message || 'Les montants de la facture sont invalides.' });
    }
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const quota = await reserveMonthlyInvoiceQuota(conn, uid);
    if (!quota.allowed) {
      // Conserver le registre reconstitué, même si la facture est refusée.
      await conn.commit();
      return res.status(403).json({
        error: `Le quota mensuel de ${quota.limit} factures gratuites est atteint.`,
        code: 'QUOTA_DEPASSE'
      });
    }
    // reserveMonthlyInvoiceQuota verrouille déjà users ; relire la devise et le
    // fuseau depuis cette transaction pour ne pas écrire avec une valeur pré-verrou.
    const [[lockedCompany]] = await conn.query(
      'SELECT devise, fuseau_horaire FROM users WHERE id = ? FOR UPDATE',
      [uid]
    );
    if (!lockedCompany) {
      await conn.rollback();
      return res.status(401).json({ error: 'Compte associé à la clé API introuvable.' });
    }
    // Même verrou de produit que DELETE /produits : préserver l'historique si
    // la facture gagne la course, ou détacher la ligne si la suppression gagne.
    const lockedProductIds = await lockTenantProductIds(
      conn, uid, totals.computedLignes.map(line => line.produit_id)
    );
    detachMissingProductIds(totals.computedLignes, lockedProductIds);

    companyCurrency = String(lockedCompany.devise || 'FCFA').toUpperCase();
    if (!hasExplicitEmissionDate) {
      dateEmission = localDateString(lockedCompany.fuseau_horaire || 'Africa/Dakar');
    }
    const numero = genererNumeroFactureApi(dateEmission.slice(0, 4));
    const [result] = await conn.query(
      'INSERT INTO factures (user_id, client_id, numero, type, date_emission, date_echeance, devise, statut, remise, frais_livraison, commentaires, afficher_tampon_non_paye, sous_total, total_tva, total, verification_code, idempotency_key, idempotency_request_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [uid, clientId, numero, 'facture', dateEmission, dateEcheance, companyCurrency, 'en_attente', totals.remise, totals.frais_livraison, String(req.body.commentaires || '').slice(0, 2000) || null, optionTampon.value, totals.sous_total, totals.total_tva, totals.total, generateVerificationCode(), idempotencyKey, idempotencyRequestHash]
    );
    await insererLignesFacture(conn, result.insertId, totals.computedLignes);
    await captureInvoiceDocumentSnapshot(conn, uid, result.insertId);
    await ajusterStockFacture(conn, result.insertId, uid, -1);
    await appendAuditEvent({
      tenantId: Number(uid),
      actorUserId: null,
      actorKind: 'system',
      eventType: 'invoice.created',
      category: 'billing',
      entityType: 'invoice',
      entityId: result.insertId,
      outcome: 'success',
      ipAddress: req.ip || null,
      userAgent: req.get('user-agent') || null,
      requestId: req.requestId || null,
      metadata: {
        origin: 'public_api',
        integration_id: Number(req.apiKeyId),
        invoice_number: numero,
        currency: companyCurrency,
        total: Number(totals.total),
        line_count: totals.computedLignes.length
      }
    }, conn);
    await conn.commit();
    await queueWebhookEvent(uid, 'invoice.created', { invoice_id: result.insertId, numero, total: totals.total }).catch(e => console.warn('Webhook queue failed:', e.message));
    res.status(201).json({ facture: { id: result.insertId, numero, total: totals.total, devise: companyCurrency, statut: 'en_attente' } });
  } catch (err) {
    if (conn) { try { await conn.rollback(); } catch (_) {} }
    if (err.code === 'ER_DUP_ENTRY' && idempotencyKey) {
      const [existing] = await pool.query(
        'SELECT id, numero, total, statut, devise, idempotency_request_hash FROM factures WHERE user_id = ? AND idempotency_key = ? LIMIT 1',
        [req.apiUserId, idempotencyKey]
      );
      if (respondWithIdempotentInvoice(res, existing, idempotencyRequestHash)) return;
    }
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
