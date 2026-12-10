const express = require('express');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { pool } = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const { resolveTenant, requirePermission, ROLE_PERMISSIONS } = require('../middleware/tenant');
const { sendMail, isSmtpConfigured } = require('../config/mailer');
const { encryptSecret, decryptSecret, queueWebhookEvent } = require('../utils/pro-webhooks');
const { waveConfigured, paydunyaConfigured, creerSessionWave, creerFacturePaydunya } = require('../config/payments');
const net = require('net');
const { SUPPORTED_COUNTRIES, SUPPORTED_CURRENCIES, SUPPORTED_TIMEZONES } = require('../config/localization');
const { localDateString } = require('../utils/local-date');
const { formatAmountWithCurrency, normalizeCurrency } = require('../utils/money-format');
const { isEnterprisePlan } = require('../utils/plans');
const { encryptEmailPayload, decryptEmailPayload } = require('../utils/email-outbox-crypto');
const { optionalText, optionalIsoDate } = require('../utils/optional-fields');
const { appendAuditEvent } = require('../utils/audit-ledger');
const { reserveInvoiceCheckout, findActiveInvoiceCheckout, findDraftInvoiceCreditNote } = require('../services/invoice-checkout-lifecycle');
const paymentWebhooksRoutes = require('./payment-webhooks');
const { reconcileInvoiceCheckoutsForInvoice, reconcileCheckoutByReference } = paymentWebhooksRoutes;

const router = express.Router();
router.use(requireAuth, resolveTenant, requirePermission);

const owner = (req) => Number(req.tenantId);
const actor = (req) => Number(req.actorId || req.user.id);
const idOk = (value) => /^\d+$/.test(String(value || '')) && Number(value) > 0;
const money = (value) => {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 999999999999) return null;
  return Math.round((amount + Number.EPSILON) * 100) / 100;
};

function paymentTreasuryAccount(method) {
  const normalized = String(method || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  const bankMethods = new Set([
    'wave', 'orange money', 'paydunya', 'virement bancaire', 'virement',
    'cheque', 'carte bancaire', 'carte'
  ]);
  if (bankMethods.has(normalized)) return '521';
  if (['especes', 'cash'].includes(normalized)) return '571';
  return null;
}

async function safeDateForUser(value, userId) {
  const valid = optionalIsoDate(value);
  if (valid) return valid;
  const [accounts] = await pool.query(
    'SELECT fuseau_horaire FROM users WHERE id = ? LIMIT 1',
    [userId]
  );
  return localDateString(accounts?.[0]?.fuseau_horaire || 'Africa/Dakar');
}
const randomRef = (prefix) => prefix + '-' + new Date().getFullYear() + '-' + crypto.randomBytes(4).toString('hex').toUpperCase();
const parseJson = (value, fallback) => {
  if (value && typeof value === 'object') return value;
  try { return JSON.parse(value); } catch (_) { return fallback; }
};

async function audit(req, action, entity, entityId, details) {
  try {
    await pool.query(
      'INSERT INTO pro_audit_logs (user_id, acteur_user_id, action, entite, entite_id, details_json, adresse_ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [owner(req), actor(req), action, entity, entityId == null ? null : String(entityId), details ? JSON.stringify(details) : null, req.ip || null]
    );
  } catch (err) {
    console.error('Écriture du journal professionnel impossible :', err.message);
  }
}

async function clientOwned(userId, clientId) {
  const [rows] = await pool.query('SELECT * FROM clients WHERE id = ? AND user_id = ? LIMIT 1', [clientId, userId]);
  return rows[0] || null;
}
async function invoiceOwned(userId, invoiceId) {
  const [rows] = await pool.query('SELECT * FROM factures WHERE id = ? AND user_id = ? LIMIT 1', [invoiceId, userId]);
  return rows[0] || null;
}


function parseCompanyGroupPagination(query) {
  const requested = query.page !== undefined || query.limit !== undefined;
  if (!requested) return null;
  const rawPage = query.page === undefined ? '1' : query.page;
  const rawLimit = query.limit === undefined ? '20' : query.limit;
  if (Array.isArray(rawPage) || Array.isArray(rawLimit) ||
      !/^\d+$/.test(String(rawPage)) || !/^\d+$/.test(String(rawLimit))) {
    return { error: 'Paramètres de pagination invalides.' };
  }
  const page = Number(rawPage);
  const limit = Number(rawLimit);
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000000 ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
    return { error: 'La page doit être positive et la limite comprise entre 1 et 50.' };
  }
  return { page, limit, offset: (page - 1) * limit };
}

function companyGroupPaginationMeta(total, pagination) {
  if (!pagination) return undefined;
  const totalPages = Math.ceil(total / pagination.limit);
  return {
    page: pagination.page,
    limit: pagination.limit,
    total,
    totalPages,
    from: total ? pagination.offset + 1 : 0,
    to: Math.min(pagination.offset + pagination.limit, total),
    hasPrevious: pagination.page > 1 && totalPages > 0,
    hasNext: pagination.page < totalPages
  };
}

async function assertEnterpriseGroupOwner(req, res) {
  // Le groupe appartient toujours au compte de connexion (actor), même si l'utilisateur
  // a actuellement sélectionné une filiale via X-SF-Company-Owner.
  const [rows] = await pool.query('SELECT plan FROM users WHERE id = ? LIMIT 1', [actor(req)]);
  if (!rows.length || !isEnterprisePlan(rows[0].plan)) {
    res.status(403).json({
      error: 'La gestion multi-sociétés est réservée à la formule Entreprise.',
      code: 'PLAN_ENTREPRISE_REQUIS'
    });
    return false;
  }
  return true;
}

/* ----------------------------- VENTES ---------------------------------- */
router.get('/orders', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      'SELECT o.*, c.nom AS client_nom FROM pro_commandes o JOIN clients c ON c.id = o.client_id AND c.user_id = o.user_id WHERE o.user_id = ? ORDER BY o.date_commande DESC, o.id DESC LIMIT 250',
      [owner(req)]
    );
    res.json({ commandes: rows.map(r => ({ ...r, lignes: parseJson(r.lignes_json, []) })) });
  } catch (err) { next(err); }
});

router.post('/orders', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req);
    const clientId = Number(req.body.client_id);
    const lignes = Array.isArray(req.body.lignes) ? req.body.lignes : [];
    if (!lignes.length || lignes.length > 100) return res.status(400).json({ error: 'Une commande doit contenir entre 1 et 100 lignes.' });

    let total = 0;
    const normalized = [];
    for (const line of lignes) {
      const designation = String(line.designation || '').trim().slice(0, 255);
      const quantite = Number(line.quantite);
      const prix = Number(line.prix_unitaire);
      if (!designation || !Number.isFinite(quantite) || quantite <= 0 || !Number.isFinite(prix) || prix < 0) {
        return res.status(400).json({ error: 'Chaque ligne doit avoir une désignation, une quantité positive et un prix valide.' });
      }
      const ligneTotal = Math.round(quantite * prix * 100) / 100;
      total += ligneTotal;
      normalized.push({ designation, quantite, prix_unitaire: prix, total: ligneTotal, produit_id: idOk(line.produit_id) ? Number(line.produit_id) : null });
    }
    total = Math.round(total * 100) / 100;

    conn = await pool.getConnection();
    await conn.beginTransaction();
    // Même verrou de compte que les réglages de devise et le quota des factures.
    // L'ordre est alors sérialisé avec un changement de devise : soit l'ordre est
    // enregistré avant (et bloque le changement), soit il lit la nouvelle devise.
    const [[company]] = await conn.query('SELECT devise FROM users WHERE id = ? FOR UPDATE', [uid]);
    if (!company) {
      await conn.rollback();
      return res.status(404).json({ error: 'Entreprise introuvable.' });
    }
    const baseCurrency = String(company.devise || 'FCFA').trim().toUpperCase();
    const currency = String(req.body.devise || baseCurrency).trim().toUpperCase();
    if (!SUPPORTED_CURRENCIES.includes(currency)) {
      await conn.rollback();
      return res.status(400).json({ error: 'Devise de commande non prise en charge.' });
    }
    if (currency !== baseCurrency) {
      await conn.rollback();
      return res.status(409).json({
        error: 'La devise du document doit correspondre à la devise de base de l’entreprise. Les conversions multi-devises ne sont pas encore activées.'
      });
    }
    const [clientRows] = await conn.query('SELECT id FROM clients WHERE id = ? AND user_id = ?', [clientId, uid]);
    if (!clientRows.length) {
      await conn.rollback();
      return res.status(400).json({ error: 'Client invalide pour cette entreprise.' });
    }

    const orderNumber = randomRef('CMD');
    const [result] = await conn.query(
      'INSERT INTO pro_commandes (user_id, client_id, numero, statut, date_commande, date_livraison_prevue, devise, total, lignes_json, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [uid, clientId, orderNumber, 'confirmee', await safeDateForUser(req.body.date_commande, uid), req.body.date_livraison_prevue || null, currency, total, JSON.stringify(normalized), String(req.body.notes || '').slice(0, 2000) || null]
    );
    await conn.commit();
    await audit(req, 'commande.creee', 'commande', result.insertId, { numero: orderNumber });
    res.status(201).json({ id: result.insertId, total, devise: currency, lignes: normalized });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

router.put('/orders/:id/status', async (req, res, next) => {
  try {
    const statuses = ['brouillon', 'confirmee', 'preparee', 'livree', 'annulee'];
    if (!statuses.includes(req.body.statut)) return res.status(400).json({ error: 'Statut de commande invalide.' });
    const [result] = await pool.query('UPDATE pro_commandes SET statut = ? WHERE id = ? AND user_id = ?', [req.body.statut, req.params.id, owner(req)]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Commande introuvable.' });
    await audit(req, 'commande.statut_modifie', 'commande', req.params.id, { statut: req.body.statut });
    res.json({ success: true });
  } catch (err) { next(err); }
});

router.post('/orders/:id/delivery-note', async (req, res, next) => {
  try {
    const uid = owner(req);
    const [rows] = await pool.query('SELECT * FROM pro_commandes WHERE id = ? AND user_id = ?', [req.params.id, uid]);
    const order = rows[0];
    if (!order) return res.status(404).json({ error: 'Commande introuvable.' });
    const [clientRows] = await pool.query('SELECT nom, adresse FROM clients WHERE id = ? AND user_id = ?', [order.client_id, uid]);
    const numero = randomRef('BL');
    const [result] = await pool.query(
      'INSERT INTO pro_bons_livraison (user_id, commande_id, numero, date_livraison, destinataire, adresse_livraison, lignes_json, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [uid, order.id, numero, await safeDateForUser(req.body.date_livraison, uid), clientRows[0]?.nom || null, req.body.adresse_livraison || clientRows[0]?.adresse || null, order.lignes_json, String(req.body.notes || '').slice(0, 2000) || null]
    );
    await pool.query('UPDATE pro_commandes SET statut = ? WHERE id = ? AND user_id = ?', ['preparee', order.id, uid]);
    await audit(req, 'bon_livraison.cree', 'bon_livraison', result.insertId, { commande_id: order.id, numero });
    res.status(201).json({ id: result.insertId, numero });
  } catch (err) { next(err); }
});

router.get('/delivery-notes', async (req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT b.*, c.nom AS client_nom FROM pro_bons_livraison b LEFT JOIN pro_commandes o ON o.id = b.commande_id AND o.user_id = b.user_id LEFT JOIN clients c ON c.id = o.client_id AND c.user_id = o.user_id WHERE b.user_id = ? ORDER BY b.date_livraison DESC, b.id DESC LIMIT 250', [owner(req)]);
    res.json({ bons_livraison: rows.map(r => ({ ...r, lignes: parseJson(r.lignes_json, []) })) });
  } catch (err) { next(err); }
});

router.get('/credit-notes', async (req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT a.*, f.numero AS facture_numero FROM pro_avoirs a JOIN factures f ON f.id = a.facture_id AND f.user_id = a.user_id WHERE a.user_id = ? ORDER BY a.date_emission DESC, a.id DESC LIMIT 250', [owner(req)]);
    res.json({ avoirs: rows });
  } catch (err) { next(err); }
});

router.post('/credit-notes', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req), invoiceId = Number(req.body.facture_id), amount = money(req.body.montant), motif = String(req.body.motif || '').trim().slice(0, 500);
    if (!amount || !motif) return res.status(400).json({ error: 'Montant positif et motif obligatoires.' });
    await reconcileInvoiceCheckoutsForInvoice(uid, invoiceId);
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [invoiceRows] = await conn.query('SELECT * FROM factures WHERE id = ? AND user_id = ? FOR UPDATE', [invoiceId, uid]);
    const invoice = invoiceRows[0];
    if (!invoice) { await conn.rollback(); return res.status(404).json({ error: 'Facture introuvable.' }); }
    const activeCheckout = await findActiveInvoiceCheckout(conn, uid, invoice.id);
    if (activeCheckout) {
      await conn.rollback();
      return res.status(409).json({
        error: 'Une session de paiement en ligne reste active. Terminez ou faites réconcilier cette session avant de créer un avoir.',
        code: 'CHECKOUT_DEJA_ACTIF'
      });
    }
    const [[sum]] = await conn.query("SELECT COALESCE(SUM(montant),0) AS total FROM pro_avoirs WHERE user_id = ? AND facture_id = ? AND statut != 'rejete'", [uid, invoiceId]);
    const available = Number(invoice.total) - Number(sum.total || 0);
    if (amount > available + 0.001) {
      await conn.rollback();
      return res.status(400).json({ error: 'Le montant de cet avoir dépasse le montant encore disponible sur la facture.' });
    }
    const numero = randomRef('AVR');
    const [result] = await conn.query('INSERT INTO pro_avoirs (user_id, facture_id, numero, date_emission, montant, motif) VALUES (?, ?, ?, ?, ?, ?)', [uid, invoiceId, numero, await safeDateForUser(req.body.date_emission, uid), amount, motif]);
    await appendAuditEvent({
      tenantId: uid,
      actorUserId: actor(req),
      eventType: 'credit_note.created',
      category: 'billing',
      severity: 'info',
      entityType: 'credit_note',
      entityId: String(result.insertId),
      outcome: 'success',
      ipAddress: req.ip || null,
      userAgent: req.get('user-agent') || null,
      requestId: req.requestId || null,
      metadata: {
        invoice_id: Number(invoice.id),
        invoice_number: String(invoice.numero || '').slice(0, 100),
        amount,
        currency: String(invoice.devise || 'FCFA').toUpperCase()
      }
    }, conn);
    await conn.commit();
    await audit(req, 'avoir.cree', 'avoir', result.insertId, { facture_id: invoiceId, montant: amount, numero });
    res.status(201).json({ id: result.insertId, numero, statut: 'brouillon', montant: amount });
  } catch (err) {
    if (conn) { try { await conn.rollback(); } catch (_) {} }
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

router.put('/credit-notes/:id/status', async (req, res, next) => {
  let conn;
  try {
    const statut = req.body.statut;
    if (!['valide', 'rejete'].includes(statut)) return res.status(400).json({ error: 'Statut invalide.' });
    const uid = owner(req);
    const [referenceRows] = await pool.query(
      'SELECT id, facture_id, montant FROM pro_avoirs WHERE id = ? AND user_id = ? LIMIT 1',
      [req.params.id, uid]
    );
    const reference = referenceRows[0];
    if (!reference) return res.status(404).json({ error: 'Avoir introuvable ou déjà traité.' });

    // Un avoir peut être rejeté même si le paiement est en cours, car cela libère
    // le montant réservé. Sa validation, elle, doit être sérialisée avec le checkout.
    if (statut === 'valide') {
      await reconcileInvoiceCheckoutsForInvoice(uid, reference.facture_id);
    }

    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [invoiceRows] = await conn.query(
      'SELECT id FROM factures WHERE id = ? AND user_id = ? FOR UPDATE',
      [reference.facture_id, uid]
    );
    if (!invoiceRows.length) {
      await conn.rollback();
      return res.status(404).json({ error: 'Facture introuvable.' });
    }

    if (statut === 'valide') {
      const activeCheckout = await findActiveInvoiceCheckout(conn, uid, reference.facture_id);
      if (activeCheckout) {
        await conn.rollback();
        return res.status(409).json({
          error: 'Une session de paiement en ligne reste active. Faites réconcilier cette session avant de valider l’avoir.',
          code: 'CHECKOUT_DEJA_ACTIF'
        });
      }
    }

    const [result] = await conn.query(
      "UPDATE pro_avoirs SET statut = ? WHERE id = ? AND user_id = ? AND statut = 'brouillon'",
      [statut, req.params.id, uid]
    );
    if (!result.affectedRows) {
      await conn.rollback();
      return res.status(404).json({ error: 'Avoir introuvable ou déjà traité.' });
    }
    await appendAuditEvent({
      tenantId: uid,
      actorUserId: actor(req),
      eventType: 'credit_note.status_changed',
      category: 'billing',
      severity: statut === 'rejete' ? 'medium' : 'info',
      entityType: 'credit_note',
      entityId: String(reference.id),
      outcome: statut === 'rejete' ? 'denied' : 'success',
      ipAddress: req.ip || null,
      userAgent: req.get('user-agent') || null,
      requestId: req.requestId || null,
      metadata: {
        status: statut,
        invoice_id: Number(reference.facture_id),
        amount: Number(reference.montant)
      }
    }, conn);
    await conn.commit();
    await audit(req, 'avoir.statut_modifie', 'avoir', req.params.id, { statut });
    res.json({ success: true, statut });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    next(err);
  } finally {
    if (conn) conn.release();
  }
});


/* ---------------------------- ACOMPTES ---------------------------------- */
router.get('/deposits', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      'SELECT a.*, f.numero AS facture_numero, c.nom AS client_nom FROM pro_acomptes a JOIN factures f ON f.id = a.facture_id AND f.user_id = a.user_id JOIN clients c ON c.id = f.client_id AND c.user_id = f.user_id WHERE a.user_id = ? ORDER BY a.date_emission DESC, a.id DESC LIMIT 250',
      [owner(req)]
    );
    res.json({ acomptes: rows });
  } catch (err) { next(err); }
});

router.post('/deposits', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req), invoiceId = Number(req.body.facture_id), amount = money(req.body.montant);
    if (!amount) return res.status(400).json({ error: 'Le montant de l’acompte doit être positif.' });
    await reconcileInvoiceCheckoutsForInvoice(uid, invoiceId);
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [invoiceRows] = await conn.query('SELECT * FROM factures WHERE id = ? AND user_id = ? FOR UPDATE', [invoiceId, uid]);
    const invoice = invoiceRows[0];
    if (!invoice || invoice.type !== 'facture' || invoice.statut === 'annulee') {
      await conn.rollback();
      return res.status(404).json({ error: 'Facture finale introuvable ou non éligible.' });
    }
    const activeCheckout = await findActiveInvoiceCheckout(conn, uid, invoice.id);
    if (activeCheckout) {
      await conn.rollback();
      return res.status(409).json({
        error: 'Une session de paiement en ligne reste active. Terminez ou faites réconcilier cette session avant de demander un acompte.',
        code: 'CHECKOUT_DEJA_ACTIF'
      });
    }
    const draftCreditNote = await findDraftInvoiceCreditNote(conn, uid, invoice.id);
    if (draftCreditNote) {
      await conn.rollback();
      return res.status(409).json({
        error: 'Un avoir reste en brouillon sur cette facture. Rejetez-le ou validez-le avant de demander un acompte.',
        code: 'AVOIR_EN_ATTENTE'
      });
    }
    const [[sum]] = await conn.query(
      "SELECT COALESCE(SUM(montant),0) AS total FROM pro_acomptes WHERE user_id = ? AND facture_id = ? AND statut != 'annule'",
      [uid, invoiceId]
    );
    const available = Number(invoice.total) - Number(invoice.montant_paye) - Number(sum.total || 0);
    if (amount > available + 0.001) {
      await conn.rollback();
      return res.status(400).json({ error: 'Le montant dépasse le solde qui peut encore être demandé en acompte.' });
    }
    const numero = randomRef('ACP');
    const [result] = await conn.query(
      'INSERT INTO pro_acomptes (user_id, facture_id, numero, date_emission, montant) VALUES (?, ?, ?, ?, ?)',
      [uid, invoiceId, numero, await safeDateForUser(req.body.date_emission, uid), amount]
    );
    await appendAuditEvent({
      tenantId: uid,
      actorUserId: actor(req),
      eventType: 'deposit.created',
      category: 'billing',
      severity: 'info',
      entityType: 'deposit',
      entityId: String(result.insertId),
      outcome: 'success',
      ipAddress: req.ip || null,
      userAgent: req.get('user-agent') || null,
      requestId: req.requestId || null,
      metadata: {
        invoice_id: Number(invoice.id),
        invoice_number: String(invoice.numero || '').slice(0, 100),
        amount,
        currency: String(invoice.devise || 'FCFA').toUpperCase()
      }
    }, conn);
    await conn.commit();
    await audit(req, 'acompte.cree', 'acompte', result.insertId, { facture_id: invoiceId, montant: amount });
    res.status(201).json({ id: result.insertId, numero, montant: amount, statut: 'a_encaisser' });
  } catch (err) {
    if (conn) { try { await conn.rollback(); } catch (_) {} }
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

router.post('/deposits/:id/receive', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req);
    const [depositReferenceRows] = await pool.query(
      'SELECT facture_id, statut FROM pro_acomptes WHERE id = ? AND user_id = ? LIMIT 1',
      [req.params.id, uid]
    );
    const depositReference = depositReferenceRows[0];
    if (!depositReference) return res.status(404).json({ error: 'Acompte introuvable.' });
    if (depositReference.statut !== 'encaisse') {
      await reconcileInvoiceCheckoutsForInvoice(uid, depositReference.facture_id);
    }
    conn = await pool.getConnection();
    const methode = String(req.body.methode || '').trim().slice(0, 50);
    const reference = String(req.body.reference || '').trim().slice(0, 190) || null;
    if (!methode) return res.status(400).json({ error: 'La méthode de règlement est obligatoire.' });
    await conn.beginTransaction();
    const [depositRows] = await conn.query('SELECT * FROM pro_acomptes WHERE id = ? AND user_id = ? FOR UPDATE', [req.params.id, uid]);
    const deposit = depositRows[0];
    if (!deposit) { await conn.rollback(); return res.status(404).json({ error: 'Acompte introuvable.' }); }
    if (deposit.statut === 'encaisse') { await conn.rollback(); return res.json({ success: true, idempotent_replay: true }); }
    if (deposit.statut !== 'a_encaisser') { await conn.rollback(); return res.status(409).json({ error: 'Cet acompte n’est plus encaissable.' }); }
    const [invoiceRows] = await conn.query('SELECT * FROM factures WHERE id = ? AND user_id = ? FOR UPDATE', [deposit.facture_id, uid]);
    const invoice = invoiceRows[0];
    if (!invoice || invoice.type !== 'facture' || invoice.statut === 'annulee') { await conn.rollback(); return res.status(409).json({ error: 'La facture liée n’est plus disponible.' }); }
    const activeCheckout = await findActiveInvoiceCheckout(conn, uid, invoice.id);
    if (activeCheckout) {
      await conn.rollback();
      return res.status(409).json({
        error: 'Une session de paiement en ligne reste active. Le règlement de cet acompte est bloqué pour éviter un double encaissement.',
        code: 'CHECKOUT_DEJA_ACTIF'
      });
    }
    const draftCreditNote = await findDraftInvoiceCreditNote(conn, uid, invoice.id);
    if (draftCreditNote) {
      await conn.rollback();
      return res.status(409).json({
        error: 'Un avoir reste en brouillon sur cette facture. Rejetez-le ou validez-le avant d’encaisser un acompte.',
        code: 'AVOIR_EN_ATTENTE'
      });
    }
    const remaining = Math.max(0, Number(invoice.total) - Number(invoice.montant_paye));
    if (Number(deposit.montant) > remaining + 0.001) { await conn.rollback(); return res.status(409).json({ error: 'Le solde de la facture est devenu inférieur au montant de cet acompte.' }); }
    const [paymentResult] = await conn.query(
      'INSERT INTO paiements (user_id, facture_id, montant, methode, reference) VALUES (?, ?, ?, ?, ?)',
      [uid, invoice.id, deposit.montant, methode, reference || ('ACOMPTE-' + deposit.numero)]
    );
    const paid = Number(invoice.montant_paye) + Number(deposit.montant);
    const status = paid >= Number(invoice.total) ? 'payee' : invoice.statut;
    await conn.query('UPDATE factures SET montant_paye = ?, statut = ? WHERE id = ? AND user_id = ?', [paid, status, invoice.id, uid]);
    await conn.query("UPDATE pro_acomptes SET statut = 'encaisse', methode = ?, reference_paiement = ?, encaisse_le = NOW() WHERE id = ? AND user_id = ?", [methode, reference, deposit.id, uid]);
    await appendAuditEvent({
      tenantId: uid,
      actorUserId: actor(req),
      eventType: 'payment.received',
      category: 'billing',
      severity: 'info',
      entityType: 'payment',
      entityId: String(paymentResult.insertId),
      outcome: 'success',
      ipAddress: req.ip || null,
      userAgent: req.get('user-agent') || null,
      requestId: req.requestId || null,
      metadata: {
        source: 'deposit',
        deposit_id: Number(deposit.id),
        invoice_id: Number(invoice.id),
        amount: Number(deposit.montant),
        currency: String(invoice.devise || 'FCFA').toUpperCase(),
        method: methode,
        invoice_status: status
      }
    }, conn);
    await appendAuditEvent({
      tenantId: uid,
      actorUserId: actor(req),
      eventType: 'deposit.received',
      category: 'billing',
      severity: 'info',
      entityType: 'deposit',
      entityId: String(deposit.id),
      outcome: 'success',
      ipAddress: req.ip || null,
      userAgent: req.get('user-agent') || null,
      requestId: req.requestId || null,
      metadata: {
        invoice_id: Number(invoice.id),
        payment_id: Number(paymentResult.insertId),
        amount: Number(deposit.montant),
        method: methode
      }
    }, conn);
    await conn.commit();
    await audit(req, 'acompte.encaisse', 'acompte', deposit.id, { facture_id: invoice.id, montant: deposit.montant, methode });
    queueWebhookEvent(uid, 'payment.received', { invoice_id: invoice.id, montant: Number(deposit.montant), methode, type: 'acompte' }).catch(err => console.warn('Webhook acompte ignoré :', err.message));
    res.json({ success: true, facture_id: invoice.id, montant_encaisse: Number(deposit.montant), solde_restant: Math.max(0, Number(invoice.total) - paid) });
  } catch (err) {
    try { await conn.rollback(); } catch (_) {}
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

/* --------------------------- CLIENTS ----------------------------------- */
router.get('/clients/:id/statement', async (req, res, next) => {
  try {
    const uid = owner(req), clientId = Number(req.params.id);
    const client = await clientOwned(uid, clientId);
    if (!client) return res.status(404).json({ error: 'Client introuvable.' });
    const [factures] = await pool.query('SELECT id, numero, date_emission, date_echeance, total, montant_paye, statut, type FROM factures WHERE user_id = ? AND client_id = ? ORDER BY date_emission DESC, id DESC', [uid, clientId]);
    const [paiements] = await pool.query(
      `SELECT p.id, p.facture_id, p.montant, p.methode, p.reference, p.date_paiement, f.numero FROM paiements p JOIN factures f ON f.id = p.facture_id WHERE p.user_id = ? AND f.user_id = ? AND f.client_id = ? AND f.type = 'facture' ORDER BY p.date_paiement DESC`,
      [uid, uid, clientId]
    );
    const [remboursements] = await pool.query(
      "SELECT r.id, r.paiement_id, r.montant, r.motif, r.reference_prestataire, r.traite_le, f.numero FROM pro_refund_requests r JOIN paiements p ON p.id = r.paiement_id AND p.user_id = r.user_id JOIN factures f ON f.id = p.facture_id AND f.user_id = p.user_id WHERE r.user_id = ? AND f.user_id = ? AND r.statut = 'rembourse' AND f.client_id = ? AND f.type = 'facture' ORDER BY r.traite_le DESC",
      [uid, uid, clientId]
    );
    const totalFacture = factures.filter(f => f.type === 'facture' && f.statut !== 'annulee').reduce((s, f) => s + Number(f.total), 0);
    const totalPaye = paiements.reduce((s, p) => s + Number(p.montant), 0);
    const totalRembourse = remboursements.reduce((s, r) => s + Number(r.montant), 0);
    res.json({ client, factures, paiements, remboursements, total_paye: totalPaye, total_rembourse: totalRembourse, solde: Math.round((totalFacture - totalPaye + totalRembourse) * 100) / 100 });
  } catch (err) { next(err); }
});

router.post('/clients/:id/remind', async (req, res, next) => {
  try {
    const uid = owner(req), clientId = Number(req.params.id), canal = req.body.canal || 'email';
    const client = await clientOwned(uid, clientId);
    if (!client) return res.status(404).json({ error: 'Client introuvable.' });
    const [rows] = await pool.query("SELECT numero, total, montant_paye, date_echeance, devise FROM factures WHERE user_id = ? AND client_id = ? AND type = 'facture' AND statut IN ('en_attente','en_retard') ORDER BY date_echeance ASC", [uid, clientId]);
    const dues = rows.filter(f => Number(f.total) > Number(f.montant_paye));
    if (!dues.length) return res.status(400).json({ error: 'Aucune facture impayée pour ce client.' });
    const byCurrency = new Map();
    for (const facture of dues) {
      const devise = normalizeCurrency(facture.devise);
      const groupe = byCurrency.get(devise) || { lignes: [], solde: 0 };
      const reste = Number(facture.total) - Number(facture.montant_paye);
      groupe.lignes.push(facture.numero + ' : ' + formatAmountWithCurrency(reste, devise));
      groupe.solde += reste;
      byCurrency.set(devise, groupe);
    }
    const details = Array.from(byCurrency.entries()).map(([devise, groupe]) =>
      'Factures en ' + devise + ' :\n' + groupe.lignes.join('\n') +
      '\nSolde total : ' + formatAmountWithCurrency(groupe.solde, devise)
    ).join('\n\n');
    const message = 'Bonjour ' + client.nom + ', petit rappel concernant vos factures en attente :\n' + details + '\n\nMerci.';
    if (canal === 'whatsapp') {
      const phone = String(client.whatsapp || client.telephone || '').replace(/[^0-9]/g, '');
      if (!phone) return res.status(400).json({ error: 'Aucun numéro WhatsApp disponible pour ce client.' });
      const url = 'https://wa.me/' + phone + '?text=' + encodeURIComponent(message);
      await audit(req, 'relance.whatsapp_preparee', 'client', clientId, { nb_factures: dues.length });
      return res.json({ canal, url, message, automatisation: false });
    }
    if (canal !== 'email') return res.status(400).json({ error: 'Canal de relance non pris en charge.' });
    if (!client.email) return res.status(400).json({ error: 'Ce client ne possède pas d’adresse email.' });
    const result = await sendMail({ to: client.email, subject: 'Rappel de factures en attente', text: message });
    await audit(req, 'relance.email', 'client', clientId, { nb_factures: dues.length });
    res.json({ canal, sent: result.sent, smtp_configured: result.sent, message: result.sent ? 'Relance envoyée.' : 'SMTP non configuré : email non envoyé, voir les logs du serveur.' });
  } catch (err) { next(err); }
});

/* -------------------------- PAIEMENTS ---------------------------------- */
router.get('/payments', async (req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT p.id, p.facture_id, p.montant, p.methode, p.reference, p.date_paiement, f.numero, c.nom AS client_nom FROM paiements p JOIN factures f ON f.id = p.facture_id AND f.user_id = p.user_id JOIN clients c ON c.id = f.client_id AND c.user_id = f.user_id WHERE p.user_id = ? ORDER BY p.date_paiement DESC LIMIT 300', [owner(req)]);
    const [refunds] = await pool.query('SELECT id, paiement_id, montant, motif, statut, created_at FROM pro_refund_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 100', [owner(req)]);
    res.json({ paiements: rows, remboursements: refunds });
  } catch (err) { next(err); }
});

router.post('/payments/:id/refunds', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req), amount = money(req.body.montant), reason = String(req.body.motif || '').trim().slice(0, 500);
    if (!amount || !reason) return res.status(400).json({ error: 'Montant positif et motif obligatoires.' });
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [rows] = await conn.query('SELECT * FROM paiements WHERE id = ? AND user_id = ? FOR UPDATE', [req.params.id, uid]);
    const payment = rows[0];
    if (!payment) { await conn.rollback(); return res.status(404).json({ error: 'Paiement introuvable.' }); }
    const [[sum]] = await conn.query("SELECT COALESCE(SUM(montant),0) AS total FROM pro_refund_requests WHERE user_id = ? AND paiement_id = ? AND statut IN ('a_traiter','approuve','rembourse')", [uid, payment.id]);
    if (amount > Number(payment.montant) - Number(sum.total || 0) + 0.001) {
      await conn.rollback();
      return res.status(400).json({ error: 'Le montant dépasse le paiement non remboursé.' });
    }
    const [result] = await conn.query('INSERT INTO pro_refund_requests (user_id, paiement_id, montant, motif) VALUES (?, ?, ?, ?)', [uid, payment.id, amount, reason]);
    await appendAuditEvent({
      tenantId: uid,
      actorUserId: actor(req),
      eventType: 'refund.requested',
      category: 'billing',
      severity: 'info',
      entityType: 'refund',
      entityId: String(result.insertId),
      outcome: 'success',
      ipAddress: req.ip || null,
      userAgent: req.get('user-agent') || null,
      requestId: req.requestId || null,
      metadata: {
        payment_id: Number(payment.id),
        amount
      }
    }, conn);
    await conn.commit();
    await audit(req, 'remboursement.demande', 'paiement', payment.id, { montant: amount });
    res.status(201).json({ id: result.insertId, statut: 'a_traiter', message: 'Demande enregistrée. Le remboursement effectif doit être effectué auprès du prestataire de paiement.' });
  } catch (err) {
    if (conn) { try { await conn.rollback(); } catch (_) {} }
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

async function postRefundAccountingEntry(conn, uid, actorId, payment, invoice, refund, entryDate) {
  // Garantir qu'un remboursement déclaré réellement effectué possède toujours
  // l'encaissement d'origine au journal. Les deux mouvements sont dans la même
  // transaction : impossible de laisser le grand livre dans un état intermédiaire.
  let [paymentEntries] = await conn.query(
    `SELECT e.id, e.journal_id, j.code AS journal_code
     FROM pro_compta_ecritures e
     JOIN pro_compta_journaux j ON j.id = e.journal_id AND j.user_id = e.user_id
     WHERE e.user_id = ? AND e.source_type = 'paiement' AND e.source_id = ?
     LIMIT 1 FOR UPDATE`,
    [uid, payment.id]
  );
  if (!paymentEntries.length) {
    const treasuryAccount = paymentTreasuryAccount(payment.methode);
    if (!treasuryAccount) {
      const error = new Error('La méthode du paiement d’origine ne permet pas de déterminer le compte de trésorerie. Le remboursement est bloqué pour éviter une écriture comptable incorrecte.');
      error.status = 409;
      error.code = 'METHODE_PAIEMENT_NON_RECONNUE';
      throw error;
    }
    const bank = treasuryAccount === '521';
    await postSystemEntry(
      uid,
      actorId,
      'paiement',
      payment.id,
      String(payment.date_paiement || entryDate).slice(0, 10),
      'Encaissement facture ' + invoice.numero,
      bank ? 'BQ' : 'CA',
      [
        { code: bank ? '521' : '571', libelle: 'Règlement ' + invoice.numero, debit: Number(payment.montant), credit: 0, paiement_id: payment.id, facture_id: invoice.id },
        { code: '411', libelle: 'Lettrage client ' + invoice.numero, debit: 0, credit: Number(payment.montant), paiement_id: payment.id, facture_id: invoice.id }
      ],
      conn
    );
    [paymentEntries] = await conn.query(
      `SELECT e.id, e.journal_id, j.code AS journal_code
       FROM pro_compta_ecritures e
       JOIN pro_compta_journaux j ON j.id = e.journal_id AND j.user_id = e.user_id
       WHERE e.user_id = ? AND e.source_type = 'paiement' AND e.source_id = ?
       LIMIT 1 FOR UPDATE`,
      [uid, payment.id]
    );
  }
  const paymentEntry = paymentEntries[0];
  if (!paymentEntry) throw new Error('Impossible de retrouver l’écriture comptable du paiement d’origine.');

  const [originalLines] = await conn.query(
    `SELECT c.code, l.debit, l.credit
     FROM pro_compta_lignes l
     JOIN pro_compta_comptes c ON c.id = l.compte_id AND c.user_id = l.user_id
     WHERE l.user_id = ? AND l.ecriture_id = ?
     ORDER BY l.id`,
    [uid, paymentEntry.id]
  );
  const expectedAmount = Math.round(Number(payment.montant) * 100) / 100;
  const treasuryLine = originalLines.find(line =>
    ['521', '571'].includes(String(line.code)) &&
    Number(line.debit) > 0 && Number(line.credit) === 0
  );
  const customerLine = originalLines.find(line =>
    String(line.code) === '411' &&
    Number(line.credit) > 0 && Number(line.debit) === 0
  );
  if (originalLines.length !== 2 || !treasuryLine || !customerLine ||
      Math.abs(Number(treasuryLine.debit) - expectedAmount) > 0.01 ||
      Math.abs(Number(customerLine.credit) - expectedAmount) > 0.01 ||
      !['BQ', 'CA'].includes(paymentEntry.journal_code)) {
    const error = new Error('L’écriture d’origine ne présente pas les deux lignes attendues (trésorerie et client). Le remboursement est bloqué pour éviter une contrepassation incorrecte.');
    error.status = 409;
    error.code = 'ECRITURE_PAIEMENT_NON_REVERSIBLE';
    throw error;
  }

  const refundAmount = Math.round(Number(refund.montant) * 100) / 100;
  if (!Number.isFinite(refundAmount) || refundAmount <= 0 || refundAmount > expectedAmount + 0.001) {
    const error = new Error('Le montant du remboursement ne correspond pas à un montant valide du paiement d’origine.');
    error.status = 409;
    error.code = 'MONTANT_REMBOURSEMENT_INVALIDE';
    throw error;
  }

  return postSystemEntry(
    uid,
    actorId,
    'remboursement',
    refund.id,
    entryDate,
    'Remboursement facture ' + invoice.numero,
    paymentEntry.journal_code,
    [
      {
        code: customerLine.code,
        libelle: 'Annulation du lettrage client ' + invoice.numero,
        debit: refundAmount,
        credit: 0,
        paiement_id: payment.id,
        facture_id: invoice.id
      },
      {
        code: treasuryLine.code,
        libelle: 'Sortie de trésorerie — remboursement ' + (refund.reference_prestataire || refund.id),
        debit: 0,
        credit: refundAmount,
        paiement_id: payment.id,
        facture_id: invoice.id
      }
    ],
    conn
  );
}

router.put('/refunds/:id/status', async (req, res, next) => {
  let conn;
  try {
    const statut = req.body.statut;
    if (!['approuve', 'rejete', 'rembourse'].includes(statut)) return res.status(400).json({ error: 'Statut invalide.' });
    const reference = String(req.body.reference_prestataire || '').trim().slice(0, 190) || null;
    if (statut === 'rembourse' && !reference) return res.status(400).json({ error: 'La référence du remboursement réellement exécuté est obligatoire.' });

    if (statut === 'rembourse') {
      const [paymentReferenceRows] = await pool.query(
        `SELECT p.facture_id
           FROM pro_refund_requests r
           JOIN paiements p ON p.id = r.paiement_id AND p.user_id = r.user_id
          WHERE r.id = ? AND r.user_id = ? LIMIT 1`,
        [req.params.id, owner(req)]
      );
      if (paymentReferenceRows[0]) {
        await reconcileInvoiceCheckoutsForInvoice(owner(req), paymentReferenceRows[0].facture_id);
      }
    }

    if (statut !== 'rembourse') {
      conn = await pool.getConnection();
      await conn.beginTransaction();
      const [refundRows] = await conn.query(
        "SELECT * FROM pro_refund_requests WHERE id = ? AND user_id = ? AND statut = 'a_traiter' FOR UPDATE",
        [req.params.id, owner(req)]
      );
      const refund = refundRows[0];
      if (!refund) {
        await conn.rollback();
        return res.status(404).json({ error: 'Demande introuvable ou déjà traitée.' });
      }
      const [result] = await conn.query(
        'UPDATE pro_refund_requests SET statut = ?, traite_par = ?, traite_le = NOW() WHERE id = ? AND user_id = ? AND statut = ?',
        [statut, actor(req), refund.id, owner(req), 'a_traiter']
      );
      if (result.affectedRows !== 1) {
        await conn.rollback();
        return res.status(404).json({ error: 'Demande introuvable ou déjà traitée.' });
      }
      await appendAuditEvent({
        tenantId: owner(req),
        actorUserId: actor(req),
        eventType: 'refund.status_changed',
        category: 'billing',
        severity: statut === 'rejete' ? 'medium' : 'info',
        entityType: 'refund',
        entityId: String(refund.id),
        outcome: statut === 'rejete' ? 'denied' : 'success',
        ipAddress: req.ip || null,
        userAgent: req.get('user-agent') || null,
        requestId: req.requestId || null,
        metadata: {
          status: statut,
          payment_id: Number(refund.paiement_id),
          amount: Number(refund.montant)
        }
      }, conn);
      await conn.commit();
    } else {
      conn = await pool.getConnection();
      await conn.beginTransaction();
      const [refundRows] = await conn.query(
        'SELECT * FROM pro_refund_requests WHERE id = ? AND user_id = ? FOR UPDATE',
        [req.params.id, owner(req)]
      );
      const refund = refundRows[0];
      if (!refund || !['a_traiter', 'approuve'].includes(refund.statut)) {
        await conn.rollback();
        return res.status(404).json({ error: 'Demande introuvable ou déjà traitée.' });
      }
      const [paymentRows] = await conn.query(
        'SELECT * FROM paiements WHERE id = ? AND user_id = ? FOR UPDATE',
        [refund.paiement_id, owner(req)]
      );
      const payment = paymentRows[0];
      if (!payment) {
        await conn.rollback();
        return res.status(409).json({ error: 'Le paiement d’origine est introuvable.' });
      }
      const [invoiceRows] = await conn.query(
        'SELECT * FROM factures WHERE id = ? AND user_id = ? FOR UPDATE',
        [payment.facture_id, owner(req)]
      );
      const invoice = invoiceRows[0];
      if (!invoice || Number(invoice.montant_paye) + 0.001 < Number(refund.montant)) {
        await conn.rollback();
        return res.status(409).json({ error: 'Le montant remboursé dépasse les encaissements encore comptabilisés sur la facture.' });
      }
      const activeCheckout = await findActiveInvoiceCheckout(conn, owner(req), invoice.id);
      if (activeCheckout) {
        await conn.rollback();
        return res.status(409).json({
          error: 'Une session de paiement en ligne reste active. Confirmez son état auprès du prestataire avant de comptabiliser le remboursement.',
          code: 'CHECKOUT_DEJA_ACTIF'
        });
      }
      const remainingPaid = Math.max(0, Number(invoice.montant_paye) - Number(refund.montant));
      const [accountRows] = await conn.query(
        'SELECT fuseau_horaire FROM users WHERE id = ? LIMIT 1',
        [owner(req)]
      );
      const today = localDateString(accountRows?.[0]?.fuseau_horaire || 'Africa/Dakar');
      // Enregistrer la sortie de trésorerie dans le même journal et le même compte
      // que l'encaissement initial, avant d'affirmer que le remboursement est effectué.
      await postRefundAccountingEntry(conn, owner(req), actor(req), payment, invoice, refund, today);
      const newInvoiceStatus = invoice.statut === 'annulee'
        ? 'annulee'
        : (remainingPaid + 0.001 >= Number(invoice.total)
          ? 'payee'
          : (invoice.date_echeance && String(invoice.date_echeance) < today ? 'en_retard' : 'en_attente'));
      await conn.query(
        'UPDATE factures SET montant_paye = ?, statut = ? WHERE id = ? AND user_id = ?',
        [remainingPaid, newInvoiceStatus, invoice.id, owner(req)]
      );
      await conn.query(
        "UPDATE pro_refund_requests SET statut = 'rembourse', reference_prestataire = ?, traite_par = ?, traite_le = NOW() WHERE id = ? AND user_id = ?",
        [reference, actor(req), refund.id, owner(req)]
      );
      await appendAuditEvent({
        tenantId: owner(req),
        actorUserId: actor(req),
        eventType: 'refund.completed',
        category: 'billing',
        severity: 'medium',
        entityType: 'refund',
        entityId: String(refund.id),
        outcome: 'success',
        ipAddress: req.ip || null,
        userAgent: req.get('user-agent') || null,
        requestId: req.requestId || null,
        metadata: {
          payment_id: Number(payment.id),
          invoice_id: Number(invoice.id),
          amount: Number(refund.montant),
          invoice_balance_after: remainingPaid
        }
      }, conn);
      await conn.commit();
    }

    await audit(req, 'remboursement.statut_modifie', 'remboursement', req.params.id, { statut, reference });
    res.json({ success: true, statut, solde_facture_ajuste: statut === 'rembourse' });
  } catch (err) {
    if (conn) { try { await conn.rollback(); } catch (_) {} }
    if (err?.status === 409 && err.code) {
      return res.status(409).json({ error: err.message, code: err.code });
    }
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

router.get('/payment-links', async (req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT l.id, l.facture_id, l.montant, l.devise, l.statut, l.expire_at, l.created_at, f.numero FROM pro_payment_links l JOIN factures f ON f.id = l.facture_id AND f.user_id = l.user_id WHERE l.user_id = ? ORDER BY l.created_at DESC LIMIT 100', [owner(req)]);
    res.json({ liens: rows });
  } catch (err) { next(err); }
});

router.post('/payment-links', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req), invoiceId = Number(req.body.facture_id), amount = money(req.body.montant);
    if (!amount) return res.status(400).json({ error: 'Le montant du lien doit être positif.' });
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [invoiceRows] = await conn.query('SELECT * FROM factures WHERE id = ? AND user_id = ? FOR UPDATE', [invoiceId, uid]);
    const invoice = invoiceRows[0];
    if (!invoice) { await conn.rollback(); return res.status(404).json({ error: 'Facture introuvable.' }); }
    const remaining = Number(invoice.total) - Number(invoice.montant_paye);
    if (amount > remaining + 0.001 || remaining <= 0) {
      await conn.rollback();
      return res.status(400).json({ error: 'Le montant du lien dépasse le solde restant ou la facture est déjà réglée.' });
    }
    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const expires = req.body.expire_jours ? new Date(Date.now() + Math.min(90, Math.max(1, Number(req.body.expire_jours))) * 86400000) : null;
    const rawCurrency = req.body.devise;
    const devise = normalizeCurrency(
      rawCurrency === undefined || rawCurrency === null || String(rawCurrency).trim() === ''
        ? invoice.devise
        : rawCurrency
    );
    if (!SUPPORTED_CURRENCIES.includes(devise)) {
      await conn.rollback();
      return res.status(400).json({ error: 'Devise non prise en charge.' });
    }
    if (devise !== normalizeCurrency(invoice.devise)) {
      await conn.rollback();
      return res.status(409).json({ error: 'La devise du lien doit correspondre à celle de la facture.' });
    }
    const [result] = await conn.query('INSERT INTO pro_payment_links (user_id, facture_id, token_hash, montant, devise, expire_at) VALUES (?, ?, ?, ?, ?, ?)', [uid, invoiceId, tokenHash, amount, devise, expires]);
    await appendAuditEvent({
      tenantId: uid,
      actorUserId: actor(req),
      eventType: 'payment_link.created',
      category: 'billing',
      severity: 'info',
      entityType: 'payment_link',
      entityId: String(result.insertId),
      outcome: 'success',
      ipAddress: req.ip || null,
      userAgent: req.get('user-agent') || null,
      requestId: req.requestId || null,
      metadata: {
        invoice_id: Number(invoice.id),
        invoice_number: String(invoice.numero || '').slice(0, 100),
        amount,
        currency: devise,
        expires: Boolean(expires)
      }
    }, conn);
    await conn.commit();
    const base = (process.env.APP_URL || (req.protocol + '://' + req.get('host'))).replace(/\/$/, '');
    const url = base + '/paiement.html?token=' + token;
    const qr = await QRCode.toDataURL(url, { errorCorrectionLevel: 'M', margin: 1, width: 320 });
    await audit(req, 'lien_paiement.cree', 'facture', invoiceId, { montant: amount, link_id: result.insertId });
    res.status(201).json({ id: result.insertId, url, qr_code: qr, montant: amount, devise, mode: 'demande_de_paiement' });
  } catch (err) {
    if (conn) { try { await conn.rollback(); } catch (_) {} }
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

/* ---------------------- ÉTABLISSEMENTS / CAISSES ------------------------ */
router.get('/establishments', async (req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT * FROM pro_etablissements WHERE user_id = ? ORDER BY nom', [owner(req)]);
    res.json({ etablissements: rows });
  } catch (err) { next(err); }
});
router.post('/establishments', async (req, res, next) => {
  try {
    const nom = String(req.body.nom || '').trim().slice(0, 190);
    if (!nom) return res.status(400).json({ error: 'Le nom de l’établissement est obligatoire.' });
    const [result] = await pool.query('INSERT INTO pro_etablissements (user_id, nom, code, adresse, telephone, email, responsable) VALUES (?, ?, ?, ?, ?, ?, ?)', [owner(req), nom, String(req.body.code || '').trim().slice(0, 40) || null, String(req.body.adresse || '').slice(0, 255) || null, String(req.body.telephone || '').slice(0, 40) || null, String(req.body.email || '').slice(0, 190) || null, String(req.body.responsable || '').slice(0, 190) || null]);
    await audit(req, 'etablissement.cree', 'etablissement', result.insertId, { nom });
    res.status(201).json({ id: result.insertId, nom });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Ce code d’établissement existe déjà.' });
    next(err);
  }
});

router.get('/cash/registers', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      'SELECT c.*, e.nom AS etablissement_nom, c.solde_initial + COALESCE(SUM(CASE WHEN o.type = ? THEN o.montant WHEN o.type = ? THEN -o.montant ELSE 0 END),0) AS solde_actuel FROM pro_caisses c LEFT JOIN pro_etablissements e ON e.id = c.etablissement_id AND e.user_id = c.user_id LEFT JOIN pro_caisse_operations o ON o.caisse_id = c.id AND o.user_id = c.user_id WHERE c.user_id = ? GROUP BY c.id ORDER BY c.nom',
      ['entree', 'sortie', owner(req)]
    );
    res.json({ caisses: rows });
  } catch (err) { next(err); }
});
router.post('/cash/registers', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req);
    const nom = String(req.body.nom || '').trim().slice(0, 120);
    if (!nom) return res.status(400).json({ error: 'Le nom de la caisse est obligatoire.' });
    const initial = Number(req.body.solde_initial || 0);
    if (!Number.isFinite(initial) || initial < 0) return res.status(400).json({ error: 'Solde initial invalide.' });

    conn = await pool.getConnection();
    await conn.beginTransaction();
    // Le formulaire ne demande pas de devise : utiliser celle du compte verrouillé
    // évite de créer silencieusement une caisse FCFA pour une entreprise en EUR.
    const [[company]] = await conn.query(
      'SELECT devise FROM users WHERE id = ? FOR UPDATE',
      [uid]
    );
    if (!company) {
      await conn.rollback();
      return res.status(404).json({ error: 'Entreprise introuvable.' });
    }

    const baseCurrency = String(company.devise || 'FCFA').trim().toUpperCase();
    const currency = req.body.devise === undefined || req.body.devise === null || String(req.body.devise).trim() === ''
      ? baseCurrency
      : String(req.body.devise).trim().toUpperCase();
    if (!SUPPORTED_CURRENCIES.includes(currency)) {
      await conn.rollback();
      return res.status(400).json({ error: 'Devise de caisse non prise en charge.' });
    }

    let establishmentId = null;
    if (req.body.etablissement_id) {
      const [establishments] = await conn.query(
        'SELECT id FROM pro_etablissements WHERE id = ? AND user_id = ?',
        [req.body.etablissement_id, uid]
      );
      if (!establishments.length) {
        await conn.rollback();
        return res.status(400).json({ error: 'Établissement invalide.' });
      }
      establishmentId = establishments[0].id;
    }

    const [result] = await conn.query(
      'INSERT INTO pro_caisses (user_id, etablissement_id, nom, devise, solde_initial) VALUES (?, ?, ?, ?, ?)',
      [uid, establishmentId, nom, currency, initial]
    );
    await appendAuditEvent({
      tenantId: uid,
      actorUserId: actor(req),
      eventType: 'cash_register.created',
      category: 'finance',
      severity: 'info',
      entityType: 'cash_register',
      entityId: String(result.insertId),
      outcome: 'success',
      ipAddress: req.ip || null,
      userAgent: req.get('user-agent') || null,
      requestId: req.requestId || null,
      metadata: {
        name: nom,
        establishment_id: establishmentId,
        currency,
        opening_balance: initial
      }
    }, conn);
    await conn.commit();
    await audit(req, 'caisse.creee', 'caisse', result.insertId, { nom, devise: currency });
    res.status(201).json({ id: result.insertId, nom, devise: currency });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    next(err);
  } finally {
    if (conn) conn.release();
  }
});
router.post('/cash/registers/:id/operations', async (req, res, next) => {
  let conn;
  try {
    const type = req.body.type;
    const montant = money(req.body.montant);
    const motif = String(req.body.motif || '').trim().slice(0, 255);
    if (!['entree', 'sortie'].includes(type) || !montant || !motif) return res.status(400).json({ error: 'Type, montant positif et motif obligatoires.' });
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [rows] = await conn.query('SELECT id, solde_initial, devise FROM pro_caisses WHERE id = ? AND user_id = ? AND active = 1 FOR UPDATE', [req.params.id, owner(req)]);
    if (!rows.length) { await conn.rollback(); return res.status(404).json({ error: 'Caisse introuvable ou inactive.' }); }
    if (type === 'sortie') {
      const [[balance]] = await conn.query('SELECT ? + COALESCE(SUM(CASE WHEN type = ? THEN montant WHEN type = ? THEN -montant ELSE 0 END),0) AS solde FROM pro_caisse_operations WHERE caisse_id = ? AND user_id = ?', [rows[0].solde_initial, 'entree', 'sortie', req.params.id, owner(req)]);
      if (montant > Number(balance.solde || 0) + 0.001) {
        await conn.rollback();
        return res.status(400).json({ error: 'Solde de caisse insuffisant.' });
      }
    }
    const [result] = await conn.query('INSERT INTO pro_caisse_operations (user_id, caisse_id, type, montant, motif, reference) VALUES (?, ?, ?, ?, ?, ?)', [owner(req), req.params.id, type, montant, motif, String(req.body.reference || '').slice(0, 100) || null]);
    await appendAuditEvent({
      tenantId: owner(req),
      actorUserId: actor(req),
      eventType: 'cash_operation.created',
      category: 'finance',
      severity: type === 'sortie' ? 'medium' : 'info',
      entityType: 'cash_operation',
      entityId: String(result.insertId),
      outcome: 'success',
      ipAddress: req.ip || null,
      userAgent: req.get('user-agent') || null,
      requestId: req.requestId || null,
      metadata: {
        cash_register_id: Number(req.params.id),
        operation_type: type,
        amount: montant,
        currency: String(rows[0].devise || 'FCFA').toUpperCase()
      }
    }, conn);
    await conn.commit();
    await audit(req, 'caisse.operation', 'caisse', req.params.id, { operation_id: result.insertId, type, montant });
    res.status(201).json({ id: result.insertId });
  } catch (err) {
    if (conn) { try { await conn.rollback(); } catch (_) {} }
    next(err);
  } finally {
    if (conn) conn.release();
  }
});
router.get('/cash/operations', async (req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT o.*, c.nom AS caisse_nom FROM pro_caisse_operations o JOIN pro_caisses c ON c.id = o.caisse_id AND c.user_id = o.user_id WHERE o.user_id = ? ORDER BY o.operation_date DESC LIMIT 300', [owner(req)]);
    res.json({ operations: rows });
  } catch (err) { next(err); }
});

/* ---------------------------- ÉQUIPE ----------------------------------- */
router.get('/team', async (req, res, next) => {
  try {
    const [members] = await pool.query('SELECT m.id, m.member_user_id, m.role, m.permissions_json, m.active, m.created_at, u.nom, u.email FROM pro_team_members m JOIN users u ON u.id = m.member_user_id WHERE m.owner_user_id = ? ORDER BY m.created_at DESC', [owner(req)]);
    const [invites] = await pool.query('SELECT id, email, role, statut, expire_at, created_at FROM pro_team_invitations WHERE user_id = ? ORDER BY created_at DESC LIMIT 100', [owner(req)]);
    const [roles] = await pool.query('SELECT id, nom, permissions_json, created_at FROM pro_team_roles WHERE user_id = ? ORDER BY nom', [owner(req)]);
    res.json({ membres: members.map(m => ({ ...m, permissions: parseJson(m.permissions_json, []) })), invitations: invites, roles: roles.map(r => ({ ...r, permissions: parseJson(r.permissions_json, []) })) });
  } catch (err) { next(err); }
});
router.post('/team/roles', async (req, res, next) => {
  try {
    const nom = String(req.body.nom || '').trim().slice(0, 100);
    const allowed = ['dashboard.read','clients.read','clients.write','products.read','products.write','invoices.read','invoices.write','payments.read','payments.write','expenses.read','expenses.write','reports.read','documents.read','documents.write','sales.read','sales.write','cash.read','cash.write','team.read','team.manage','integrations.read','integrations.manage','automations.read','automations.manage','purchasing.read','purchasing.write','inventory.read','inventory.write','accounting.read','accounting.write','crm.read','crm.write','localization.read','localization.write','audit.read'];
    const permissions = Array.isArray(req.body.permissions) ? [...new Set(req.body.permissions.filter(p => allowed.includes(p)))] : [];
    if (!nom || !permissions.length) return res.status(400).json({ error: 'Nom et au moins une permission valide obligatoires.' });
    const [result] = await pool.query('INSERT INTO pro_team_roles (user_id, nom, permissions_json) VALUES (?, ?, ?)', [owner(req), nom, JSON.stringify(permissions)]);
    await audit(req, 'equipe.role_cree', 'role', result.insertId, { nom, permissions });
    res.status(201).json({ id: result.insertId, nom, permissions });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Ce rôle existe déjà.' });
    next(err);
  }
});
router.post('/team/invitations', async (req, res, next) => {
  let conn;
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const role = String(req.body.role || 'employe').trim();
    const allowedRoles = ['administrateur','manager','comptable','commercial','caissier','employe','lecture_seule'];
    const allowedPermissions = ['dashboard.read','clients.read','clients.write','products.read','products.write','invoices.read','invoices.write','payments.read','payments.write','expenses.read','expenses.write','reports.read','documents.read','documents.write','sales.read','sales.write','cash.read','cash.write','team.read','team.manage','integrations.read','integrations.manage','automations.read','automations.manage','purchasing.read','purchasing.write','inventory.read','inventory.write','accounting.read','accounting.write','crm.read','crm.write','localization.read','localization.write','audit.read'];
    let permissions = ROLE_PERMISSIONS[role];
    if (role === 'personnalise') permissions = Array.isArray(req.body.permissions) ? [...new Set(req.body.permissions.filter(p => allowedPermissions.includes(p)))] : [];
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || (!allowedRoles.includes(role) && role !== 'personnalise')) {
      return res.status(400).json({ error: 'Adresse email ou rôle invalide.' });
    }
    if (!Array.isArray(permissions) || !permissions.length || permissions.length > 30) {
      return res.status(400).json({ error: 'Les permissions du rôle sont invalides.' });
    }

    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [[ownerAccount]] = await conn.query('SELECT id, email FROM users WHERE id = ? LIMIT 1 FOR UPDATE', [owner(req)]);
    if (!ownerAccount) {
      await conn.rollback();
      return res.status(404).json({ error: 'Compte propriétaire introuvable.' });
    }
    if (String(ownerAccount.email || '').toLowerCase() === email) {
      await conn.rollback();
      return res.status(400).json({ error: 'Vous ne pouvez pas vous inviter vous-même.' });
    }
    const [already] = await conn.query(
      'SELECT id FROM pro_team_members WHERE owner_user_id = ? AND active = 1 AND member_user_id IN (SELECT id FROM users WHERE LOWER(email) = LOWER(?)) LIMIT 1',
      [owner(req), email]
    );
    if (already.length) {
      await conn.rollback();
      return res.status(409).json({ error: 'Cet utilisateur est déjà membre de votre équipe.' });
    }
    const [pending] = await conn.query(
      "SELECT id FROM pro_team_invitations WHERE user_id = ? AND LOWER(email) = LOWER(?) AND statut = 'envoyee' AND expire_at > NOW() LIMIT 1 FOR UPDATE",
      [owner(req), email]
    );
    if (pending.length) {
      await conn.rollback();
      return res.status(409).json({ error: 'Une invitation active existe déjà pour cette adresse email.' });
    }

    const token = crypto.randomBytes(32).toString('hex');
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const expires = new Date(Date.now() + 7 * 86400000);
    const [result] = await conn.query(
      'INSERT INTO pro_team_invitations (user_id, email, role, permissions_json, token_hash, expire_at) VALUES (?, ?, ?, ?, ?, ?)',
      [owner(req), email, role, JSON.stringify(permissions), hash, expires]
    );
    const base = (process.env.APP_URL || (req.protocol + '://' + req.get('host'))).replace(/\/$/, '');
    const inviteUrl = base + '/invitation.html?type=team#token=' + encodeURIComponent(token);
    const subject = 'Invitation à rejoindre SamaFacture Pro';
    const text = 'Vous êtes invité à rejoindre un espace SamaFacture Pro. Connectez-vous ou créez un compte avec cette adresse email, puis ouvrez ce lien pour commencer la vérification : ' +
      inviteUrl + '\n\nLe rattachement à l’équipe ne sera effectué qu’après une confirmation supplémentaire envoyée à cette même adresse email. Ce lien expire dans 7 jours.';
    const payloadEnc = encryptEmailPayload({ to: email, subject, text, invitation_url: inviteUrl });
    const idempotencyKey = crypto.createHash('sha256').update('team-invitation:' + result.insertId).digest('hex');
    await conn.query(
      "INSERT INTO email_outbox (owner_user_id, entity_type, entity_id, idempotency_key, payload_enc, statut, tentatives, prochaine_tentative) " +
      "VALUES (?, 'team_invitation', ?, ?, ?, 'queued', 0, NOW())",
      [owner(req), result.insertId, idempotencyKey, payloadEnc]
    );
    await conn.query(
      'INSERT INTO pro_audit_logs (user_id, acteur_user_id, action, entite, entite_id, details_json, adresse_ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [owner(req), actor(req), 'equipe.invitation_creee', 'invitation', String(result.insertId), JSON.stringify({ email, role, email_queued: true }), req.ip || null]
    );
    await conn.commit();
    res.status(201).json({
      id: result.insertId, email, role, email_en_file: true, email_statut: 'queued',
      message: 'Invitation créée. Le lien a été placé dans la file d’envoi sécurisée.'
    });
  } catch (err) {
    if (conn) { try { await conn.rollback(); } catch (_) {} }
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Une invitation ou un membre existe déjà pour cette adresse email.' });
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

router.post('/team/invitations/accept', async (req, res, next) => {
  let conn;
  try {
    const token = String(req.body.token || '');
    if (!/^[a-f0-9]{64}$/i.test(token)) return res.status(400).json({ error: 'Jeton d’invitation invalide.' });
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [[currentAccount]] = await conn.query(
      'SELECT id, email FROM users WHERE id = ? LIMIT 1 FOR UPDATE', [actor(req)]
    );
    if (!currentAccount?.email) {
      await conn.rollback();
      return res.status(403).json({ error: 'Le compte connecté doit disposer d’une adresse email.' });
    }
    const [invites] = await conn.query(
      "SELECT * FROM pro_team_invitations WHERE token_hash = ? AND statut = 'envoyee' AND expire_at > NOW() LIMIT 1 FOR UPDATE",
      [tokenHash]
    );
    const invite = invites[0];
    if (!invite) {
      await conn.rollback();
      return res.status(404).json({ error: 'Invitation expirée, révoquée ou déjà utilisée.' });
    }
    if (Number(invite.user_id) === actor(req)) {
      await conn.rollback();
      return res.status(400).json({ error: 'Le propriétaire ne peut pas accepter sa propre invitation.' });
    }
    if (String(invite.email).toLowerCase() !== String(currentAccount.email).toLowerCase()) {
      await conn.rollback();
      return res.status(403).json({ error: 'Connectez-vous avec l’adresse email qui a reçu cette invitation.' });
    }
    const [[alreadyMember]] = await conn.query(
      'SELECT id FROM pro_team_members WHERE owner_user_id = ? AND member_user_id = ? AND active = 1 LIMIT 1 FOR UPDATE',
      [invite.user_id, actor(req)]
    );
    if (alreadyMember) {
      await conn.rollback();
      return res.status(409).json({ error: 'Vous êtes déjà membre de cette équipe.' });
    }
    const [[existingProof]] = await conn.query(
      "SELECT id, used_at, (expires_at > NOW()) AS is_active, (sent_at > DATE_SUB(NOW(), INTERVAL 1 MINUTE)) AS recently_sent " +
      "FROM pro_team_invitation_verifications WHERE invitation_id = ? LIMIT 1 FOR UPDATE",
      [invite.id]
    );
    if (existingProof && !existingProof.used_at && Number(existingProof.is_active) === 1 &&
        Number(existingProof.recently_sent) === 1) {
      const [[outbox]] = await conn.query(
        "SELECT statut FROM email_outbox WHERE entity_type = 'team_invitation_verification' AND entity_id = ? LIMIT 1",
        [existingProof.id]
      );
      await conn.commit();
      res.set('Cache-Control', 'no-store, private');
      res.set('Pragma', 'no-cache');
      res.set('Expires', '0');
      return res.status(202).json({
        verification_required: true, email_en_file: true, email_statut: outbox?.statut || 'queued',
        message: 'Un lien de confirmation a déjà été demandé récemment. Consultez la boîte de réception de cette adresse avant de demander un nouvel envoi.'
      });
    }

    const verificationToken = crypto.randomBytes(32).toString('hex');
    const verificationHash = crypto.createHash('sha256').update(verificationToken).digest('hex');
    const expires = new Date(Date.now() + 20 * 60 * 1000);
    await conn.query(
      "INSERT INTO pro_team_invitation_verifications (invitation_id, member_user_id, token_hash, expires_at, sent_at, used_at) " +
      "VALUES (?, ?, ?, ?, NOW(), NULL) ON DUPLICATE KEY UPDATE member_user_id = VALUES(member_user_id), " +
      "token_hash = VALUES(token_hash), expires_at = VALUES(expires_at), sent_at = NOW(), used_at = NULL",
      [invite.id, actor(req), verificationHash, expires]
    );
    const [[proof]] = await conn.query(
      'SELECT id FROM pro_team_invitation_verifications WHERE invitation_id = ? LIMIT 1', [invite.id]
    );
    const base = (process.env.APP_URL || (req.protocol + '://' + req.get('host'))).replace(/\/$/, '');
    const verificationUrl = base + '/invitation.html?type=team#token=' +
      encodeURIComponent(token) + '&verification_token=' + encodeURIComponent(verificationToken);
    const subject = 'Confirmez votre adresse email pour rejoindre SamaFacture Pro';
    const text = 'Une demande a été faite pour rejoindre une équipe SamaFacture Pro. Pour confirmer que vous contrôlez cette adresse email et autoriser le rattachement, ouvrez ce lien valable 20 minutes : ' +
      verificationUrl + '\n\nSi vous n’êtes pas à l’origine de cette demande, ignorez ce message. Aucun accès à l’équipe ne sera accordé sans cette confirmation.';
    const payloadEnc = encryptEmailPayload({ to: invite.email, subject, text, verification_url: verificationUrl });
    const idempotencyKey = crypto.createHash('sha256').update('team-invitation-verification:' + proof.id).digest('hex');
    await conn.query(
      "INSERT INTO email_outbox (owner_user_id, entity_type, entity_id, idempotency_key, payload_enc, statut, tentatives, prochaine_tentative) " +
      "VALUES (?, 'team_invitation_verification', ?, ?, ?, 'queued', 0, NOW()) " +
      "ON DUPLICATE KEY UPDATE payload_enc = VALUES(payload_enc), statut = 'queued', tentatives = 0, " +
      "prochaine_tentative = NOW(), verrouille_le = NULL, lock_token = NULL, dernier_code_erreur = NULL, envoye_le = NULL, updated_at = NOW()",
      [invite.user_id, proof.id, idempotencyKey, payloadEnc]
    );
    await conn.query(
      'INSERT INTO pro_audit_logs (user_id, acteur_user_id, action, entite, entite_id, details_json, adresse_ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [invite.user_id, actor(req), 'equipe.invitation_verification_demandee', 'invitation', String(invite.id), JSON.stringify({ email_verified: false }), req.ip || null]
    );
    await conn.commit();
    res.set('Cache-Control', 'no-store, private');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
    return res.status(202).json({
      verification_required: true, email_en_file: true, email_statut: 'queued',
      message: 'Un lien de confirmation a été placé dans la file d’envoi sécurisée. L’accès à l’équipe ne sera accordé qu’après ouverture de ce lien depuis la boîte email invitée.'
    });
  } catch (err) {
    if (conn) { try { await conn.rollback(); } catch (_) {} }
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Cette invitation ne peut plus être acceptée.' });
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

router.post('/team/invitations/accept/verify', async (req, res, next) => {
  let conn;
  try {
    const token = String(req.body.token || '');
    const verificationToken = String(req.body.verification_token || '');
    if (!/^[a-f0-9]{64}$/i.test(token) || !/^[a-f0-9]{64}$/i.test(verificationToken)) {
      return res.status(400).json({ error: 'Lien de vérification invalide.' });
    }
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const verificationHash = crypto.createHash('sha256').update(verificationToken).digest('hex');
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [[currentAccount]] = await conn.query(
      'SELECT id, email FROM users WHERE id = ? LIMIT 1 FOR UPDATE', [actor(req)]
    );
    if (!currentAccount?.email) {
      await conn.rollback();
      return res.status(403).json({ error: 'Le compte connecté doit disposer d’une adresse email.' });
    }
    const [invites] = await conn.query(
      "SELECT * FROM pro_team_invitations WHERE token_hash = ? AND statut = 'envoyee' AND expire_at > NOW() LIMIT 1 FOR UPDATE",
      [tokenHash]
    );
    const invite = invites[0];
    if (!invite) {
      await conn.rollback();
      return res.status(404).json({ error: 'Invitation expirée, révoquée ou déjà utilisée.' });
    }
    if (Number(invite.user_id) === actor(req)) {
      await conn.rollback();
      return res.status(400).json({ error: 'Le propriétaire ne peut pas accepter sa propre invitation.' });
    }
    if (String(invite.email).toLowerCase() !== String(currentAccount.email).toLowerCase()) {
      await conn.rollback();
      return res.status(403).json({ error: 'Connectez-vous avec le compte associé à l’adresse email invitée.' });
    }
    const [[alreadyMember]] = await conn.query(
      'SELECT id FROM pro_team_members WHERE owner_user_id = ? AND member_user_id = ? AND active = 1 LIMIT 1 FOR UPDATE',
      [invite.user_id, actor(req)]
    );
    if (alreadyMember) {
      await conn.rollback();
      return res.status(409).json({ error: 'Vous êtes déjà membre de cette équipe.' });
    }
    const [proofs] = await conn.query(
      "SELECT id FROM pro_team_invitation_verifications WHERE invitation_id = ? AND member_user_id = ? AND token_hash = ? AND used_at IS NULL AND expires_at > NOW() LIMIT 1 FOR UPDATE",
      [invite.id, actor(req), verificationHash]
    );
    const proof = proofs[0];
    if (!proof) {
      await conn.rollback();
      return res.status(404).json({ error: 'Le lien de confirmation est expiré, invalide ou déjà utilisé. Recommencez depuis votre invitation.' });
    }
    const [used] = await conn.query(
      "UPDATE pro_team_invitation_verifications SET used_at = NOW() WHERE id = ? AND member_user_id = ? AND token_hash = ? AND used_at IS NULL AND expires_at > NOW()",
      [proof.id, actor(req), verificationHash]
    );
    if (used.affectedRows !== 1) {
      await conn.rollback();
      return res.status(409).json({ error: 'Ce lien de confirmation a déjà été utilisé.' });
    }
    const permissionsJson = typeof invite.permissions_json === 'string'
      ? invite.permissions_json
      : JSON.stringify(invite.permissions_json || []);
    await conn.query(
      'INSERT INTO pro_team_members (owner_user_id, member_user_id, role, permissions_json) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE role = VALUES(role), permissions_json = VALUES(permissions_json), active = 1',
      [invite.user_id, actor(req), invite.role, permissionsJson]
    );
    const [accepted] = await conn.query(
      "UPDATE pro_team_invitations SET statut = 'acceptee', accepted_user_id = ?, accepted_at = NOW() WHERE id = ? AND user_id = ? AND statut = 'envoyee'",
      [actor(req), invite.id, invite.user_id]
    );
    if (accepted.affectedRows !== 1) {
      await conn.rollback();
      return res.status(409).json({ error: 'Cette invitation a déjà été acceptée.' });
    }
    await conn.query(
      "UPDATE email_outbox SET statut = 'cancelled', verrouille_le = NULL, lock_token = NULL, dernier_code_erreur = 'invitation_accepted', updated_at = NOW() " +
      "WHERE owner_user_id = ? AND ((entity_type = 'team_invitation' AND entity_id = ?) OR (entity_type = 'team_invitation_verification' AND entity_id = ?)) AND statut IN ('queued', 'retry')",
      [invite.user_id, invite.id, proof.id]
    );
    await conn.query(
      'INSERT INTO pro_audit_logs (user_id, acteur_user_id, action, entite, entite_id, details_json, adresse_ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [invite.user_id, actor(req), 'equipe.invitation_acceptee', 'invitation', String(invite.id), JSON.stringify({ owner_user_id: invite.user_id, email_verified: true }), req.ip || null]
    );
    await conn.commit();
    res.set('Cache-Control', 'no-store, private');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
    res.json({
      success: true,
      entreprise_id: invite.user_id,
      message: 'Adresse email confirmée. Invitation acceptée. Reconnectez-vous pour ouvrir l’espace de cette entreprise.'
    });
  } catch (err) {
    if (conn) { try { await conn.rollback(); } catch (_) {} }
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Vous êtes déjà membre de cette équipe.' });
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

router.delete('/team/:memberId', async (req, res, next) => {
  try {
    if (!idOk(req.params.memberId)) return res.status(400).json({ error: 'Identifiant de membre invalide.' });
    const [result] = await pool.query('UPDATE pro_team_members SET active = 0 WHERE id = ? AND owner_user_id = ?', [req.params.memberId, owner(req)]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Membre introuvable.' });
    await audit(req, 'equipe.membre_desactive', 'membre', req.params.memberId, {});
    res.json({ success: true });
  } catch (err) { next(err); }
});
router.get('/team/companies', async (req, res, next) => {
  try {
    const [teamRows] = await pool.query(
      'SELECT m.owner_user_id AS id, u.entreprise_nom, u.nom, m.role, \'equipe\' AS source FROM pro_team_members m JOIN users u ON u.id = m.owner_user_id WHERE m.member_user_id = ? AND m.active = 1',
      [actor(req)]
    );
    const [groupRows] = await pool.query(
      `SELECT gc.company_owner_id AS id, u.entreprise_nom, u.nom,
              'administrateur' AS role, 'groupe' AS source,
              gc.is_primary, gc.linked_at
       FROM pro_company_group_companies gc
       JOIN pro_company_groups g ON g.id = gc.group_id
       JOIN users u ON u.id = gc.company_owner_id
       WHERE g.owner_user_id = ?
       ORDER BY gc.is_primary DESC, u.entreprise_nom ASC`,
      [actor(req)]
    );
    const byId = new Map();
    for (const item of [...teamRows, ...groupRows]) byId.set(Number(item.id), item);
    res.json({
      entreprises: [...byId.values()],
      entreprise_active: owner(req),
      permissions: req.permissions || []
    });
  } catch (err) { next(err); }
});


/* ---------------------- GROUPE MULTI-SOCIÉTÉS (ENTREPRISE) ------------- */

router.get('/company-group/membership', async (req, res, next) => {
  try {
    const [[membership]] = await pool.query(
      `SELECT g.id AS group_id, g.nom AS group_name, g.owner_user_id,
              owner.entreprise_nom AS group_owner_company,
              owner.plan AS group_plan,
              gc.is_primary
       FROM pro_company_group_companies gc
       JOIN pro_company_groups g ON g.id = gc.group_id
       JOIN users owner ON owner.id = g.owner_user_id
       WHERE gc.company_owner_id = ?
       LIMIT 1`,
      [actor(req)]
    );
    if (!membership) return res.json({ membre: false });
    res.json({
      membre: true,
      groupe: {
        id: Number(membership.group_id),
        nom: membership.group_name,
        entreprise_proprietaire: membership.group_owner_company,
        actif: isEnterprisePlan(membership.group_plan)
      },
      societe_principale: Number(membership.is_primary) === 1,
      peut_quitter: Number(membership.is_primary) !== 1
    });
  } catch (err) { next(err); }
});

router.get('/company-group', async (req, res, next) => {
  try {
    if (!await assertEnterpriseGroupOwner(req, res)) return;
    const pagination = parseCompanyGroupPagination(req.query);
    if (pagination?.error) return res.status(400).json({ error: pagination.error });
    const [groups] = await pool.query(
      'SELECT id, owner_user_id, nom, created_at, updated_at FROM pro_company_groups WHERE owner_user_id = ? LIMIT 1',
      [actor(req)]
    );
    if (!groups.length) {
      return res.json({
        groupe: null, societes: [], invitations: [],
        ...(pagination ? { pagination: companyGroupPaginationMeta(0, pagination) } : {})
      });
    }
    const group = groups[0];
    const [[companyCount]] = await pool.query(
      'SELECT COUNT(*) AS total FROM pro_company_group_companies WHERE group_id = ?',
      [group.id]
    );
    const companyTotal = Number(companyCount.total || 0);
    const companySql = `
      SELECT gc.id AS liaison_id, gc.company_owner_id AS id, gc.is_primary, gc.linked_at,
             u.nom AS contact_nom, u.email, u.entreprise_nom, u.entreprise_ninea,
             u.entreprise_rccm, u.pays_code, u.devise
      FROM pro_company_group_companies gc
      JOIN users u ON u.id = gc.company_owner_id
      WHERE gc.group_id = ?
      ORDER BY gc.is_primary DESC, u.entreprise_nom ASC, gc.company_owner_id ASC`;
    const companyParams = [group.id];
    const companyQuery = pagination
      ? companySql + ' LIMIT ? OFFSET ?'
      : companySql;
    if (pagination) companyParams.push(pagination.limit, pagination.offset);
    const [companies] = await pool.query(companyQuery, companyParams);
    const [invitations] = await pool.query(
      `SELECT i.id, i.invited_email, i.statut, i.expire_at, i.created_at,
              e.statut AS email_statut, e.tentatives AS tentatives_email,
              e.envoye_le AS email_envoye_le, e.dernier_code_erreur AS email_code_erreur
       FROM pro_company_group_invitations i
       LEFT JOIN email_outbox e
         ON e.entity_type = 'company_group_invitation' AND e.entity_id = i.id
       WHERE i.group_id = ? AND i.statut = 'envoyee' AND i.expire_at > NOW()
       ORDER BY i.created_at DESC LIMIT 100`,
      [group.id]
    );
    res.json({
      groupe: group,
      societes: companies,
      invitations,
      ...(pagination ? { pagination: companyGroupPaginationMeta(companyTotal, pagination) } : {})
    });
  } catch (err) { next(err); }
});

router.post('/company-group', async (req, res, next) => {
  let conn;
  try {
    if (!await assertEnterpriseGroupOwner(req, res)) return;
    const nom = String(req.body.nom || '').trim().slice(0, 190);
    if (!nom) return res.status(400).json({ error: 'Le nom du groupe est obligatoire.' });
    const [[existing]] = await pool.query(
      'SELECT id FROM pro_company_groups WHERE owner_user_id = ? LIMIT 1',
      [actor(req)]
    );
    if (existing) return res.status(409).json({ error: 'Un groupe de sociétés existe déjà pour ce compte.' });

    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [groupResult] = await conn.query(
      'INSERT INTO pro_company_groups (owner_user_id, nom) VALUES (?, ?)',
      [actor(req), nom]
    );
    await conn.query(
      'INSERT INTO pro_company_group_companies (group_id, company_owner_id, is_primary) VALUES (?, ?, 1)',
      [groupResult.insertId, actor(req)]
    );
    await conn.query(
      'INSERT INTO pro_audit_logs (user_id, acteur_user_id, action, entite, entite_id, details_json, adresse_ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [actor(req), actor(req), 'groupe.societes.cree', 'groupe_societes', String(groupResult.insertId), JSON.stringify({ nom }), req.ip || null]
    );
    await conn.commit();
    res.status(201).json({ id: groupResult.insertId, nom, societe_principale_id: actor(req) });
  } catch (err) {
    if (conn) { try { await conn.rollback(); } catch (_) {} }
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Un groupe de sociétés existe déjà pour ce compte ou cette société.' });
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

router.post('/company-group/invitations', async (req, res, next) => {
  let conn;
  try {
    if (!await assertEnterpriseGroupOwner(req, res)) return;
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Adresse email invalide.' });
    }
    if (email === String(req.user.email || '').toLowerCase()) {
      return res.status(400).json({ error: 'La société principale appartient déjà à ce groupe.' });
    }

    conn = await pool.getConnection();
    await conn.beginTransaction();

    // Verrouille la ligne du groupe : toutes les créations d'invitations du même
    // groupe passent ainsi l'une après l'autre, y compris entre plusieurs workers.
    const [[group]] = await conn.query(
      'SELECT id, nom FROM pro_company_groups WHERE owner_user_id = ? LIMIT 1 FOR UPDATE',
      [actor(req)]
    );
    if (!group) {
      await conn.rollback();
      return res.status(409).json({ error: 'Créez d’abord le groupe de sociétés.' });
    }

    const [[recipient]] = await conn.query('SELECT id FROM users WHERE email = ? LIMIT 1', [email]);
    if (recipient) {
      const [[alreadyLinked]] = await conn.query(
        'SELECT id FROM pro_company_group_companies WHERE company_owner_id = ? LIMIT 1',
        [recipient.id]
      );
      if (alreadyLinked) {
        await conn.rollback();
        return res.status(409).json({ error: 'Ce compte société appartient déjà à un groupe.' });
      }
    }

    const [[pending]] = await conn.query(
      'SELECT id FROM pro_company_group_invitations WHERE group_id = ? AND invited_email = ? AND statut = ? AND expire_at > NOW() LIMIT 1 FOR UPDATE',
      [group.id, email, 'envoyee']
    );
    if (pending) {
      await conn.rollback();
      return res.status(409).json({ error: 'Une invitation active existe déjà pour cette adresse.' });
    }

    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const expires = new Date(Date.now() + 7 * 86400000);
    const base = (process.env.APP_URL || (req.protocol + '://' + req.get('host'))).replace(/\/$/, '');
    const invitationUrl = base + '/invitation.html?type=company-group&token=' + token;
    const subject = 'Invitation à rejoindre un groupe de sociétés SamaFacture Pro';
    const text = 'Le groupe « ' + group.nom + ' » vous invite à rattacher votre société à son espace de gestion. Acceptez uniquement si vous autorisez explicitement le propriétaire du groupe à accéder à votre société : ' + invitationUrl;

    const [result] = await conn.query(
      'INSERT INTO pro_company_group_invitations (group_id, invited_email, token_hash, expire_at) VALUES (?, ?, ?, ?)',
      [group.id, email, tokenHash, expires]
    );

    // L'invitation et son email chiffré sont enregistrés dans la même transaction :
    // aucun lien/jeton brut ne reste en clair dans la base ou les journaux.
    const payloadEnc = encryptEmailPayload({ to: email, subject, text, invitation_url: invitationUrl });
    const idempotencyKey = crypto.createHash('sha256')
      .update('company-group-invitation:' + result.insertId)
      .digest('hex');
    await conn.query(
      `INSERT INTO email_outbox
       (owner_user_id, entity_type, entity_id, idempotency_key, payload_enc, statut, prochaine_tentative)
       VALUES (?, 'company_group_invitation', ?, ?, ?, 'queued', NOW())`,
      [actor(req), result.insertId, idempotencyKey, payloadEnc]
    );
    await conn.commit();

    await audit(req, 'groupe.societes.invitation_creee', 'invitation_groupe', result.insertId, { email });
    // Le jeton brut n'est retourné qu'au propriétaire et ne doit jamais être mis en cache.
    res.set('Cache-Control', 'no-store, private');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
    res.status(201).json({
      id: result.insertId,
      email,
      invitation_url: invitationUrl,
      email_envoye: false,
      email_en_file: true,
      email_statut: 'queued',
      avertissement: 'Email placé dans la file d’envoi sécurisée. Il sera envoyé en arrière-plan et réessayé automatiquement en cas d’indisponibilité temporaire du serveur SMTP.',
      expire_le: expires
    });
  } catch (err) {
    if (conn) { try { await conn.rollback(); } catch (_) {} }
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

router.get('/company-group/invitations/:invitationId/link', async (req, res, next) => {
  try {
    if (!await assertEnterpriseGroupOwner(req, res)) return;
    if (!idOk(req.params.invitationId)) {
      return res.status(400).json({ error: 'Identifiant d’invitation invalide.' });
    }

    const [[invitation]] = await pool.query(
      `SELECT i.id, i.invited_email, i.token_hash, e.payload_enc
       FROM pro_company_group_invitations i
       JOIN pro_company_groups g ON g.id = i.group_id
       JOIN email_outbox e
         ON e.entity_type = 'company_group_invitation' AND e.entity_id = i.id
       WHERE i.id = ? AND g.owner_user_id = ?
         AND i.statut = 'envoyee' AND i.expire_at > NOW()
       LIMIT 1`,
      [req.params.invitationId, actor(req)]
    );
    if (!invitation) {
      return res.status(404).json({ error: 'Invitation active introuvable ou expirée.' });
    }

    const payload = decryptEmailPayload(invitation.payload_enc);
    if (String(payload.to).toLowerCase() !== String(invitation.invited_email).toLowerCase()) {
      return res.status(409).json({
        error: 'Le lien de cette invitation ne peut pas être récupéré.',
        code: 'LIEN_INVITATION_INDISPONIBLE'
      });
    }
    const fallbackLink = typeof payload.text === 'string'
      ? payload.text.match(/https?:\/\/[^\s]+/)?.[0]
      : null;
    const invitationUrl = String(payload.invitation_url || fallbackLink || '');
    let parsed;
    try { parsed = new URL(invitationUrl); } catch {
      return res.status(409).json({
        error: 'Le lien de cette invitation ne peut pas être récupéré.',
        code: 'LIEN_INVITATION_INDISPONIBLE'
      });
    }
    const token = parsed.searchParams.get('token') || '';
    if (!['http:', 'https:'].includes(parsed.protocol) ||
        parsed.username || parsed.password ||
        parsed.pathname !== '/invitation.html' ||
        parsed.searchParams.get('type') !== 'company-group' ||
        !/^[a-f0-9]{64}$/i.test(token)) {
      return res.status(409).json({
        error: 'Le lien de cette invitation ne peut pas être récupéré.',
        code: 'LIEN_INVITATION_INDISPONIBLE'
      });
    }
    const tokenHash = crypto.createHash('sha256').update(token).digest();
    const expectedHash = Buffer.from(invitation.token_hash, 'hex');
    if (expectedHash.length !== tokenHash.length || !crypto.timingSafeEqual(expectedHash, tokenHash)) {
      return res.status(409).json({
        error: 'Le lien de cette invitation ne peut pas être récupéré.',
        code: 'LIEN_INVITATION_INDISPONIBLE'
      });
    }

    await audit(req, 'groupe.societes.lien_invitation_recupere', 'invitation_groupe', invitation.id, {
      email: invitation.invited_email
    });
    // Le lien contient un jeton d'acceptation : désactive explicitement tout cache HTTP.
    res.set('Cache-Control', 'no-store, private');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
    res.json({ id: invitation.id, email: invitation.invited_email, invitation_url: invitationUrl });
  } catch (err) { next(err); }
});

router.post('/company-group/invitations/:invitationId/retry-email', async (req, res, next) => {
  let conn;
  try {
    if (!await assertEnterpriseGroupOwner(req, res)) return;
    if (!idOk(req.params.invitationId)) {
      return res.status(400).json({ error: 'Identifiant d’invitation invalide.' });
    }

    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [[group]] = await conn.query(
      'SELECT id FROM pro_company_groups WHERE owner_user_id = ? LIMIT 1 FOR UPDATE',
      [actor(req)]
    );
    if (!group) {
      await conn.rollback();
      return res.status(404).json({ error: 'Groupe de sociétés introuvable.' });
    }

    const [[invitation]] = await conn.query(
      `SELECT i.id, i.invited_email, e.id AS email_id, e.statut AS email_statut
       FROM pro_company_group_invitations i
       JOIN email_outbox e
         ON e.entity_type = 'company_group_invitation' AND e.entity_id = i.id
       WHERE i.id = ? AND i.group_id = ?
         AND i.statut = 'envoyee' AND i.expire_at > NOW()
       LIMIT 1 FOR UPDATE`,
      [req.params.invitationId, group.id]
    );
    if (!invitation) {
      await conn.rollback();
      return res.status(404).json({ error: 'Invitation active introuvable ou expirée.' });
    }
    if (invitation.email_statut !== 'failed') {
      await conn.rollback();
      return res.status(409).json({
        error: 'Seul un email définitivement échoué peut être relancé.',
        code: 'EMAIL_NON_RELANCABLE',
        email_statut: invitation.email_statut
      });
    }

    const [updated] = await conn.query(
      `UPDATE email_outbox
       SET statut = 'queued', tentatives = 0, prochaine_tentative = NOW(),
           verrouille_le = NULL, lock_token = NULL, dernier_code_erreur = NULL,
           updated_at = NOW()
       WHERE id = ? AND owner_user_id = ? AND statut = 'failed'`,
      [invitation.email_id, actor(req)]
    );
    if (updated.affectedRows !== 1) {
      await conn.rollback();
      return res.status(409).json({ error: 'Cet email ne peut plus être relancé.' });
    }
    await conn.commit();
    await audit(req, 'groupe.societes.email_invitation_relance', 'invitation_groupe', invitation.id, {
      email: invitation.invited_email
    });
    res.status(202).json({
      success: true,
      email_statut: 'queued',
      message: 'Email remis dans la file d’envoi sécurisée.'
    });
  } catch (err) {
    if (conn) { try { await conn.rollback(); } catch (_) {} }
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

router.post('/company-group/invitations/accept', async (req, res, next) => {
  let conn;
  try {
    if (actor(req) !== owner(req) || req.companyMembership) {
      return res.status(403).json({ error: 'Connectez-vous au compte propriétaire de la société à rattacher.' });
    }
    const token = String(req.body.token || '');
    if (!/^[a-f0-9]{64}$/i.test(token)) return res.status(400).json({ error: 'Jeton d’invitation invalide.' });
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [[currentAccount]] = await conn.query(
      'SELECT email FROM users WHERE id = ? LIMIT 1 FOR UPDATE',
      [actor(req)]
    );
    if (!currentAccount?.email) {
      await conn.rollback();
      return res.status(403).json({ error: 'Le compte connecté doit disposer d’une adresse email.' });
    }
    const [invites] = await conn.query(
      "SELECT i.id, i.group_id, i.invited_email, i.statut, i.expire_at, g.owner_user_id, g.nom AS group_name, u.plan AS owner_plan\n" +
      "FROM pro_company_group_invitations i JOIN pro_company_groups g ON g.id = i.group_id JOIN users u ON u.id = g.owner_user_id\n" +
      "WHERE i.token_hash = ? AND i.statut = 'envoyee' AND i.expire_at > NOW() LIMIT 1 FOR UPDATE",
      [tokenHash]
    );
    const invite = invites[0];
    if (!invite) {
      await conn.rollback();
      return res.status(404).json({ error: 'Invitation expirée, révoquée ou déjà utilisée.' });
    }
    if (String(invite.invited_email).toLowerCase() !== String(currentAccount.email).toLowerCase()) {
      await conn.rollback();
      return res.status(403).json({ error: 'Connectez-vous avec l’adresse email qui a reçu cette invitation.' });
    }
    if (!isEnterprisePlan(invite.owner_plan)) {
      await conn.rollback();
      return res.status(409).json({ error: 'Le compte propriétaire du groupe n’a plus la formule Entreprise active.' });
    }
    if (Number(invite.owner_user_id) === actor(req)) {
      await conn.rollback();
      return res.status(400).json({ error: 'La société principale ne peut pas être ajoutée une seconde fois.' });
    }
    const [[alreadyLinked]] = await conn.query(
      'SELECT id FROM pro_company_group_companies WHERE company_owner_id = ? LIMIT 1 FOR UPDATE',
      [actor(req)]
    );
    if (alreadyLinked) {
      await conn.rollback();
      return res.status(409).json({ error: 'Cette société est déjà rattachée à un groupe.' });
    }

    const [[existingProof]] = await conn.query(
      "SELECT id, used_at, (expires_at > NOW()) AS is_active, (sent_at > DATE_SUB(NOW(), INTERVAL 1 MINUTE)) AS recently_sent " +
      "FROM pro_company_group_invitation_verifications WHERE invitation_id = ? LIMIT 1 FOR UPDATE",
      [invite.id]
    );
    if (existingProof && !existingProof.used_at && Number(existingProof.is_active) === 1 &&
        Number(existingProof.recently_sent) === 1) {
      const [[outbox]] = await conn.query(
        "SELECT statut FROM email_outbox WHERE entity_type = 'company_group_invitation_verification' AND entity_id = ? LIMIT 1",
        [existingProof.id]
      );
      await conn.commit();
      res.set('Cache-Control', 'no-store, private');
      res.set('Pragma', 'no-cache');
      res.set('Expires', '0');
      return res.status(202).json({
        verification_required: true,
        email_en_file: true,
        email_statut: outbox?.statut || 'queued',
        message: 'Un lien de vérification a déjà été demandé récemment. Consultez la boîte de réception de l’adresse invitée avant de demander un nouvel envoi.'
      });
    }

    const verificationToken = crypto.randomBytes(32).toString('hex');
    const verificationHash = crypto.createHash('sha256').update(verificationToken).digest('hex');
    const expires = new Date(Date.now() + 20 * 60 * 1000);
    await conn.query(
      "INSERT INTO pro_company_group_invitation_verifications (invitation_id, company_owner_id, token_hash, expires_at, sent_at, used_at) " +
      "VALUES (?, ?, ?, ?, NOW(), NULL) ON DUPLICATE KEY UPDATE company_owner_id = VALUES(company_owner_id), " +
      "token_hash = VALUES(token_hash), expires_at = VALUES(expires_at), sent_at = NOW(), used_at = NULL",
      [invite.id, actor(req), verificationHash, expires]
    );
    const [[proof]] = await conn.query(
      'SELECT id FROM pro_company_group_invitation_verifications WHERE invitation_id = ? LIMIT 1',
      [invite.id]
    );
    const base = (process.env.APP_URL || (req.protocol + '://' + req.get('host'))).replace(/\/$/, '');
    const verificationUrl = base + '/invitation.html?type=company-group#token=' +
      encodeURIComponent(token) + '&verification_token=' + encodeURIComponent(verificationToken);
    const subject = 'Confirmez votre adresse email pour rejoindre le groupe SamaFacture Pro';
    const text = 'Une demande a été faite pour rattacher votre société au groupe « ' + invite.group_name +
      ' ». Pour confirmer que vous contrôlez cette adresse email et autoriser le rattachement, ouvrez ce lien valable 20 minutes : ' +
      verificationUrl + '\n\nSi vous n’êtes pas à l’origine de cette demande, ignorez ce message. Votre société ne sera pas rattachée sans cette confirmation.';
    const payloadEnc = encryptEmailPayload({
      to: invite.invited_email,
      subject,
      text,
      verification_url: verificationUrl
    });
    const idempotencyKey = crypto.createHash('sha256')
      .update('company-group-invitation-verification:' + proof.id)
      .digest('hex');
    await conn.query(
      "INSERT INTO email_outbox (owner_user_id, entity_type, entity_id, idempotency_key, payload_enc, statut, tentatives, prochaine_tentative) " +
      "VALUES (?, 'company_group_invitation_verification', ?, ?, ?, 'queued', 0, NOW()) " +
      "ON DUPLICATE KEY UPDATE payload_enc = VALUES(payload_enc), statut = 'queued', tentatives = 0, " +
      "prochaine_tentative = NOW(), verrouille_le = NULL, lock_token = NULL, dernier_code_erreur = NULL, envoye_le = NULL, updated_at = NOW()",
      [invite.owner_user_id, proof.id, idempotencyKey, payloadEnc]
    );
    await conn.commit();

    await audit(req, 'groupe.societes.verification_email_demandee', 'invitation_groupe', invite.id, {
      company_owner_id: actor(req)
    });
    res.set('Cache-Control', 'no-store, private');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
    return res.status(202).json({
      verification_required: true,
      email_en_file: true,
      email_statut: 'queued',
      message: 'Un lien de confirmation a été placé dans la file d’envoi sécurisée à l’adresse invitée. Le rattachement ne sera effectué qu’après ouverture de ce lien depuis cette boîte email.'
    });
  } catch (err) {
    if (conn) { try { await conn.rollback(); } catch (_) {} }
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Cette société appartient déjà à un groupe.' });
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

router.post('/company-group/invitations/accept/verify', async (req, res, next) => {
  let conn;
  try {
    if (actor(req) !== owner(req) || req.companyMembership) {
      return res.status(403).json({ error: 'Connectez-vous au compte propriétaire de la société à rattacher.' });
    }
    const token = String(req.body.token || '');
    const verificationToken = String(req.body.verification_token || '');
    if (!/^[a-f0-9]{64}$/i.test(token) || !/^[a-f0-9]{64}$/i.test(verificationToken)) {
      return res.status(400).json({ error: 'Lien de vérification invalide.' });
    }
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const verificationHash = crypto.createHash('sha256').update(verificationToken).digest('hex');
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [[currentAccount]] = await conn.query(
      'SELECT email FROM users WHERE id = ? LIMIT 1 FOR UPDATE',
      [actor(req)]
    );
    if (!currentAccount?.email) {
      await conn.rollback();
      return res.status(403).json({ error: 'Le compte connecté doit disposer d’une adresse email.' });
    }
    const [invites] = await conn.query(
      "SELECT i.id, i.group_id, i.invited_email, i.statut, i.expire_at, g.owner_user_id, g.nom AS group_name, u.plan AS owner_plan\n" +
      "FROM pro_company_group_invitations i JOIN pro_company_groups g ON g.id = i.group_id JOIN users u ON u.id = g.owner_user_id\n" +
      "WHERE i.token_hash = ? AND i.statut = 'envoyee' AND i.expire_at > NOW() LIMIT 1 FOR UPDATE",
      [tokenHash]
    );
    const invite = invites[0];
    if (!invite) {
      await conn.rollback();
      return res.status(404).json({ error: 'Invitation expirée, révoquée ou déjà utilisée.' });
    }
    if (String(invite.invited_email).toLowerCase() !== String(currentAccount.email).toLowerCase()) {
      await conn.rollback();
      return res.status(403).json({ error: 'Connectez-vous avec le compte associé à l’adresse email invitée.' });
    }
    if (!isEnterprisePlan(invite.owner_plan)) {
      await conn.rollback();
      return res.status(409).json({ error: 'Le compte propriétaire du groupe n’a plus la formule Entreprise active.' });
    }
    if (Number(invite.owner_user_id) === actor(req)) {
      await conn.rollback();
      return res.status(400).json({ error: 'La société principale ne peut pas être ajoutée une seconde fois.' });
    }
    const [[alreadyLinked]] = await conn.query(
      'SELECT id FROM pro_company_group_companies WHERE company_owner_id = ? LIMIT 1 FOR UPDATE',
      [actor(req)]
    );
    if (alreadyLinked) {
      await conn.rollback();
      return res.status(409).json({ error: 'Cette société est déjà rattachée à un groupe.' });
    }
    const [companies] = await conn.query('SELECT id FROM users WHERE id = ? LIMIT 1', [actor(req)]);
    if (!companies.length) {
      await conn.rollback();
      return res.status(404).json({ error: 'Compte société introuvable.' });
    }
    const [proofs] = await conn.query(
      "SELECT id FROM pro_company_group_invitation_verifications " +
      "WHERE invitation_id = ? AND company_owner_id = ? AND token_hash = ? AND used_at IS NULL AND expires_at > NOW() " +
      "LIMIT 1 FOR UPDATE",
      [invite.id, actor(req), verificationHash]
    );
    const proof = proofs[0];
    if (!proof) {
      await conn.rollback();
      return res.status(404).json({ error: 'Le lien de confirmation est expiré, invalide ou déjà utilisé. Demandez un nouveau lien depuis l’invitation.' });
    }

    const [used] = await conn.query(
      "UPDATE pro_company_group_invitation_verifications SET used_at = NOW() " +
      "WHERE id = ? AND company_owner_id = ? AND token_hash = ? AND used_at IS NULL AND expires_at > NOW()",
      [proof.id, actor(req), verificationHash]
    );
    if (used.affectedRows !== 1) {
      await conn.rollback();
      return res.status(409).json({ error: 'Ce lien de confirmation a déjà été utilisé.' });
    }
    await conn.query(
      'INSERT INTO pro_company_group_companies (group_id, company_owner_id, is_primary) VALUES (?, ?, 0)',
      [invite.group_id, actor(req)]
    );
    await conn.query(
      "UPDATE pro_company_group_invitations SET statut = 'acceptee', accepted_company_owner_id = ?, accepted_at = NOW() WHERE id = ? AND group_id = ? AND statut = 'envoyee'",
      [actor(req), invite.id, invite.group_id]
    );
    await conn.query(
      "UPDATE email_outbox SET statut = 'cancelled', verrouille_le = NULL, lock_token = NULL, " +
      "dernier_code_erreur = 'invitation_accepted', updated_at = NOW() " +
      "WHERE owner_user_id = ? AND entity_type IN ('company_group_invitation', 'company_group_invitation_verification') " +
      "AND ((entity_type = 'company_group_invitation' AND entity_id = ?) " +
      "OR (entity_type = 'company_group_invitation_verification' AND entity_id = ?)) AND statut IN ('queued', 'retry')",
      [invite.owner_user_id, invite.id, proof.id]
    );
    await conn.query(
      'INSERT INTO pro_audit_logs (user_id, acteur_user_id, action, entite, entite_id, details_json, adresse_ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [invite.owner_user_id, actor(req), 'groupe.societe.invitation_acceptee', 'societe', String(actor(req)), JSON.stringify({ group_id: invite.group_id, group_name: invite.group_name, email_verified: true }), req.ip || null]
    );
    await conn.commit();

    res.set('Cache-Control', 'no-store, private');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
    res.json({
      success: true,
      groupe_id: invite.group_id,
      entreprise_id: Number(invite.owner_user_id),
      message: 'Adresse email confirmée. Votre société a rejoint le groupe. Le propriétaire du groupe peut maintenant ouvrir cet espace avec les droits administrateur.'
    });
  } catch (err) {
    if (conn) { try { await conn.rollback(); } catch (_) {} }
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Cette société appartient déjà à un groupe.' });
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

router.delete('/company-group/companies/:companyOwnerId', async (req, res, next) => {
  try {
    if (!await assertEnterpriseGroupOwner(req, res)) return;
    if (!idOk(req.params.companyOwnerId)) return res.status(400).json({ error: 'Identifiant de société invalide.' });
    const companyOwnerId = Number(req.params.companyOwnerId);
    if (companyOwnerId === actor(req)) return res.status(400).json({ error: 'La société principale ne peut pas être retirée du groupe.' });
    const [[group]] = await pool.query(
      'SELECT id FROM pro_company_groups WHERE owner_user_id = ? LIMIT 1',
      [actor(req)]
    );
    if (!group) return res.status(404).json({ error: 'Groupe de sociétés introuvable.' });
    const [result] = await pool.query(
      'DELETE FROM pro_company_group_companies WHERE group_id = ? AND company_owner_id = ? AND is_primary = 0',
      [group.id, companyOwnerId]
    );
    if (!result.affectedRows) return res.status(404).json({ error: 'Société rattachée introuvable.' });
    await pool.query(
      'INSERT INTO pro_audit_logs (user_id, acteur_user_id, action, entite, entite_id, details_json, adresse_ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [actor(req), actor(req), 'groupe.societe.retiree', 'societe', String(companyOwnerId), JSON.stringify({ group_id: group.id }), req.ip || null]
    );
    res.json({ success: true });
  } catch (err) { next(err); }
});


router.delete('/company-group/leave', async (req, res, next) => {
  try {
    // Cette action est exécutée par le propriétaire de la société qui avait accepté
    // l'invitation ; elle retire uniquement cette société non principale de son groupe.
    if (actor(req) !== Number(req.user.id)) return res.status(403).json({ error: 'Compte propriétaire requis.' });
    const [[link]] = await pool.query(
      `SELECT gc.id, gc.group_id, gc.is_primary, g.owner_user_id
       FROM pro_company_group_companies gc
       JOIN pro_company_groups g ON g.id = gc.group_id
       WHERE gc.company_owner_id = ?
       LIMIT 1`,
      [actor(req)]
    );
    if (!link) return res.status(404).json({ error: 'Cette société ne fait partie d’aucun groupe.' });
    if (Number(link.is_primary) === 1 || Number(link.owner_user_id) === actor(req)) {
      return res.status(409).json({ error: 'La société principale ne peut pas quitter son propre groupe. Supprimez le groupe depuis sa gestion.' });
    }
    const [result] = await pool.query(
      'DELETE FROM pro_company_group_companies WHERE id = ? AND company_owner_id = ? AND is_primary = 0',
      [link.id, actor(req)]
    );
    if (!result.affectedRows) return res.status(404).json({ error: 'Rattachement introuvable.' });
    await pool.query(
      'INSERT INTO pro_audit_logs (user_id, acteur_user_id, action, entite, entite_id, details_json, adresse_ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [link.owner_user_id, actor(req), 'groupe.societe.quitte', 'societe', String(actor(req)), JSON.stringify({ group_id: link.group_id }), req.ip || null]
    );
    res.json({ success: true, message: 'Votre société a quitté le groupe. Ses données restent dans son compte indépendant.' });
  } catch (err) { next(err); }
});

router.delete('/company-group/invitations/:invitationId', async (req, res, next) => {
  let conn;
  try {
    if (!await assertEnterpriseGroupOwner(req, res)) return;
    if (!idOk(req.params.invitationId)) return res.status(400).json({ error: 'Identifiant d’invitation invalide.' });
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [[group]] = await conn.query(
      'SELECT id FROM pro_company_groups WHERE owner_user_id = ? LIMIT 1 FOR UPDATE',
      [actor(req)]
    );
    if (!group) {
      await conn.rollback();
      return res.status(404).json({ error: 'Groupe de sociétés introuvable.' });
    }
    const [[invitation]] = await conn.query(
      "SELECT id FROM pro_company_group_invitations WHERE id = ? AND group_id = ? AND statut = 'envoyee' LIMIT 1 FOR UPDATE",
      [req.params.invitationId, group.id]
    );
    if (!invitation) {
      await conn.rollback();
      return res.status(404).json({ error: 'Invitation active introuvable.' });
    }

    await conn.query(
      "UPDATE pro_company_group_invitations SET statut = 'revoquee' WHERE id = ? AND group_id = ? AND statut = 'envoyee'",
      [invitation.id, group.id]
    );
    // Annule seulement les messages qui n'ont pas encore été réclamés.
    // Un message déjà en cours de remise SMTP peut être impossible à rappeler.
    const [cancelled] = await conn.query(
      "UPDATE email_outbox SET statut = 'cancelled', verrouille_le = NULL, lock_token = NULL, dernier_code_erreur = 'invitation_revoked', updated_at = NOW() WHERE owner_user_id = ? AND entity_type = 'company_group_invitation' AND entity_id = ? AND statut IN ('queued', 'retry')",
      [actor(req), invitation.id]
    );
    const [[emailState]] = await conn.query(
      "SELECT statut FROM email_outbox WHERE entity_type = 'company_group_invitation' AND entity_id = ? LIMIT 1",
      [invitation.id]
    );
    await conn.commit();
    res.json({
      success: true,
      email_annule: Number(cancelled.affectedRows) > 0,
      email_en_cours: emailState?.statut === 'processing',
      email_deja_envoye: emailState?.statut === 'sent'
    });
  } catch (err) {
    if (conn) { try { await conn.rollback(); } catch (_) {} }
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

router.get('/company-group/dashboard', async (req, res, next) => {
  try {
    if (!await assertEnterpriseGroupOwner(req, res)) return;
    const pagination = parseCompanyGroupPagination(req.query);
    if (pagination?.error) return res.status(400).json({ error: pagination.error });
    const [[group]] = await pool.query(
      'SELECT id, nom FROM pro_company_groups WHERE owner_user_id = ? LIMIT 1',
      [actor(req)]
    );
    if (!group) return res.status(404).json({ error: 'Groupe de sociétés introuvable.' });

    const [companies] = await pool.query(
      `SELECT gc.company_owner_id AS id, gc.is_primary, u.entreprise_nom, u.nom AS contact_nom,
              u.pays_code, u.devise, u.fuseau_horaire
       FROM pro_company_group_companies gc
       JOIN users u ON u.id = gc.company_owner_id
       WHERE gc.group_id = ?
       ORDER BY gc.is_primary DESC, u.entreprise_nom ASC, gc.company_owner_id ASC`,
      [group.id]
    );
    const ids = companies.map(company => Number(company.id));
    const paginationMeta = companyGroupPaginationMeta(ids.length, pagination);
    if (!ids.length) {
      return res.json({
        groupe: group, societes: [], factures_par_devise: [], depenses_par_devise: [],
        stocks_par_devise: [], caisses_par_devise: [], performance_mensuelle: [], alertes: [],
        ...(pagination ? { pagination: paginationMeta } : {})
      });
    }

    const slots = ids.map(() => '?').join(', ');
    const dateCase = 'CASE f.user_id ' + companies.map(() => 'WHEN ? THEN ?').join(' ') + " ELSE '9999-12-31' END";
    const dateCaseParams = companies.flatMap(company => [
      Number(company.id),
      localDateString(company.fuseau_horaire || 'Africa/Dakar')
    ]);

    const [invoiceRows] = await pool.query(
      `SELECT f.user_id, f.devise, COUNT(*) AS nombre_factures,
              COALESCE(SUM(f.total),0) AS total_facture,
              COALESCE(SUM(f.montant_paye),0) AS total_encaisse,
              COALESCE(SUM(GREATEST(f.total - f.montant_paye,0)),0) AS total_impaye,
              SUM(CASE WHEN GREATEST(f.total - f.montant_paye,0) > 0.01 THEN 1 ELSE 0 END) AS nombre_impayees,
              COALESCE(SUM(CASE
                WHEN GREATEST(f.total - f.montant_paye,0) > 0.01
                 AND (f.statut = 'en_retard' OR (f.date_echeance IS NOT NULL AND f.date_echeance < ${dateCase}))
                THEN GREATEST(f.total - f.montant_paye,0) ELSE 0 END),0) AS total_en_retard,
              SUM(CASE
                WHEN GREATEST(f.total - f.montant_paye,0) > 0.01
                 AND (f.statut = 'en_retard' OR (f.date_echeance IS NOT NULL AND f.date_echeance < ${dateCase}))
                THEN 1 ELSE 0 END) AS nombre_en_retard
       FROM factures f
       WHERE f.user_id IN (${slots}) AND f.type = 'facture' AND f.statut <> 'annulee'
       GROUP BY f.user_id, f.devise`,
      [...dateCaseParams, ...dateCaseParams, ...ids]
    );

    const [expenseRows] = await pool.query(
      `SELECT d.user_id, u.devise, COUNT(*) AS nombre_depenses,
              COALESCE(SUM(d.montant),0) AS total_depenses
       FROM depenses d
       JOIN users u ON u.id = d.user_id
       WHERE d.user_id IN (${slots})
       GROUP BY d.user_id, u.devise`,
      ids
    );

    const [stockRows] = await pool.query(
      `SELECT p.user_id, u.devise, COUNT(*) AS nombre_produits,
              SUM(CASE WHEN COALESCE(s.quantite,p.stock,0) <= 0 THEN 1 ELSE 0 END) AS ruptures_stock,
              SUM(CASE WHEN COALESCE(s.quantite,p.stock,0) > 0
                         AND COALESCE(s.quantite,p.stock,0) <= COALESCE(p.stock_minimum,0)
                       THEN 1 ELSE 0 END) AS stocks_faibles,
              COALESCE(SUM(CASE WHEN p.prix_achat > 0
                THEN COALESCE(s.quantite,p.stock,0) * p.prix_achat ELSE 0 END),0) AS valeur_stock_estimee,
              SUM(CASE WHEN COALESCE(s.quantite,p.stock,0) > 0 AND COALESCE(p.prix_achat,0) <= 0
                       THEN 1 ELSE 0 END) AS produits_sans_cout
       FROM produits p
       JOIN users u ON u.id = p.user_id
       LEFT JOIN (
         SELECT user_id, produit_id, SUM(quantite) AS quantite
         FROM pro_stocks_entrepots
         WHERE user_id IN (${slots})
         GROUP BY user_id, produit_id
       ) s ON s.user_id = p.user_id AND s.produit_id = p.id
       WHERE p.user_id IN (${slots}) AND COALESCE(p.type_catalogue, 'non_classe') <> 'service'
       GROUP BY p.user_id, u.devise`,
      [...ids, ...ids]
    );

    const [cashRows] = await pool.query(
      `SELECT c.user_id, c.devise, COUNT(*) AS nombre_caisses,
              COALESCE(SUM(c.solde_initial + COALESCE(o.solde_operations,0)),0) AS solde_total
       FROM pro_caisses c
       LEFT JOIN (
         SELECT user_id, caisse_id,
                SUM(CASE WHEN type = 'entree' THEN montant WHEN type = 'sortie' THEN -montant ELSE 0 END) AS solde_operations
         FROM pro_caisse_operations
         WHERE user_id IN (${slots})
         GROUP BY user_id, caisse_id
       ) o ON o.user_id = c.user_id AND o.caisse_id = c.id
       WHERE c.user_id IN (${slots}) AND c.active = 1
       GROUP BY c.user_id, c.devise`,
      [...ids, ...ids]
    );

    const [performanceRows] = await pool.query(
      `SELECT user_id, devise, DATE_FORMAT(date_emission,'%Y-%m') AS mois,
              COUNT(*) AS nombre_factures, COALESCE(SUM(total),0) AS total_facture
       FROM factures
       WHERE user_id IN (${slots}) AND type = 'facture' AND statut <> 'annulee'
         AND date_emission >= DATE_SUB(CURDATE(), INTERVAL 5 MONTH)
       GROUP BY user_id, devise, mois
       ORDER BY mois ASC`,
      ids
    );

    const addCurrency = (map, row, factory, apply) => {
      const currency = row.devise || 'INCONNUE';
      const item = map.get(currency) || factory(currency);
      apply(item, row);
      map.set(currency, item);
    };

    const invoiceCurrencies = new Map();
    for (const row of invoiceRows) {
      addCurrency(invoiceCurrencies, row,
        devise => ({ devise, nombre_factures: 0, total_facture: 0, total_encaisse: 0, total_impaye: 0, nombre_impayees: 0, total_en_retard: 0, nombre_en_retard: 0 }),
        (item, value) => {
          for (const field of ['nombre_factures','total_facture','total_encaisse','total_impaye','nombre_impayees','total_en_retard','nombre_en_retard']) {
            item[field] += Number(value[field] || 0);
          }
        }
      );
    }

    const expenseCurrencies = new Map();
    for (const row of expenseRows) {
      addCurrency(expenseCurrencies, row,
        devise => ({ devise, nombre_depenses: 0, total_depenses: 0 }),
        (item, value) => {
          item.nombre_depenses += Number(value.nombre_depenses || 0);
          item.total_depenses += Number(value.total_depenses || 0);
        }
      );
    }

    const stockCurrencies = new Map();
    for (const row of stockRows) {
      addCurrency(stockCurrencies, row,
        devise => ({ devise, nombre_produits: 0, ruptures_stock: 0, stocks_faibles: 0, valeur_stock_estimee: 0, produits_sans_cout: 0 }),
        (item, value) => {
          for (const field of ['nombre_produits','ruptures_stock','stocks_faibles','valeur_stock_estimee','produits_sans_cout']) {
            item[field] += Number(value[field] || 0);
          }
        }
      );
    }

    const cashCurrencies = new Map();
    for (const row of cashRows) {
      addCurrency(cashCurrencies, row,
        devise => ({ devise, nombre_caisses: 0, solde_total: 0 }),
        (item, value) => {
          item.nombre_caisses += Number(value.nombre_caisses || 0);
          item.solde_total += Number(value.solde_total || 0);
        }
      );
    }

    const companyById = new Map(companies.map(company => [Number(company.id), company]));
    const companiesForResponse = pagination
      ? companies.slice(pagination.offset, pagination.offset + pagination.limit)
      : companies;
    const companiesWithTotals = companiesForResponse.map(company => {
      const companyId = Number(company.id);
      return {
        ...company,
        factures: invoiceRows.filter(row => Number(row.user_id) === companyId).map(row => ({
          devise: row.devise, nombre: Number(row.nombre_factures), total: Number(row.total_facture),
          encaisse: Number(row.total_encaisse), impaye: Number(row.total_impaye),
          nombre_impayees: Number(row.nombre_impayees), en_retard: Number(row.total_en_retard),
          nombre_en_retard: Number(row.nombre_en_retard)
        })),
        depenses: expenseRows.filter(row => Number(row.user_id) === companyId).map(row => ({
          devise: row.devise, nombre: Number(row.nombre_depenses), total: Number(row.total_depenses)
        })),
        stock: stockRows.filter(row => Number(row.user_id) === companyId).map(row => ({
          devise: row.devise, nombre_produits: Number(row.nombre_produits),
          ruptures: Number(row.ruptures_stock), stocks_faibles: Number(row.stocks_faibles),
          valeur_estimee: Number(row.valeur_stock_estimee), produits_sans_cout: Number(row.produits_sans_cout)
        })),
        caisses: cashRows.filter(row => Number(row.user_id) === companyId).map(row => ({
          devise: row.devise, nombre: Number(row.nombre_caisses), solde: Number(row.solde_total)
        })),
        performance: performanceRows.filter(row => Number(row.user_id) === companyId).map(row => ({
          devise: row.devise, mois: row.mois, nombre_factures: Number(row.nombre_factures),
          total_facture: Number(row.total_facture)
        }))
      };
    });

    const alertes = [];
    for (const row of invoiceRows) {
      if (Number(row.nombre_en_retard || 0) > 0) {
        const company = companyById.get(Number(row.user_id));
        alertes.push({
          type: 'factures_en_retard',
          societe_id: Number(row.user_id),
          societe: company?.entreprise_nom || company?.contact_nom || 'Société',
          devise: row.devise || company?.devise || 'INCONNUE',
          nombre: Number(row.nombre_en_retard),
          montant: Number(row.total_en_retard),
          societe_is_primary: Number(company?.is_primary) === 1
        });
      }
    }
    for (const row of stockRows) {
      const lowStock = Number(row.ruptures_stock || 0) + Number(row.stocks_faibles || 0);
      if (lowStock > 0) {
        const company = companyById.get(Number(row.user_id));
        alertes.push({
          type: 'stocks_a_surveiller',
          societe_id: Number(row.user_id),
          societe: company?.entreprise_nom || company?.contact_nom || 'Société',
          devise: row.devise || company?.devise || 'INCONNUE',
          ruptures: Number(row.ruptures_stock || 0),
          stocks_faibles: Number(row.stocks_faibles || 0),
          societe_is_primary: Number(company?.is_primary) === 1
        });
      }
    }

    res.json({
      groupe: group,
      societes: companiesWithTotals,
      factures_par_devise: [...invoiceCurrencies.values()],
      depenses_par_devise: [...expenseCurrencies.values()],
      stocks_par_devise: [...stockCurrencies.values()],
      caisses_par_devise: [...cashCurrencies.values()],
      performance_mensuelle: performanceRows.map(row => ({
        devise: row.devise || 'INCONNUE', mois: row.mois,
        nombre_factures: Number(row.nombre_factures), total_facture: Number(row.total_facture)
      })),
      alertes,
      ...(pagination ? { pagination: paginationMeta } : {}),
      note: 'Les montants sont regroupés par devise ; les soldes affichés concernent uniquement les caisses actives enregistrées dans SamaFacture. La valorisation du stock utilise les prix d’achat renseignés. Aucune conversion de change ou consolidation comptable OHADA n’est réalisée.'
    });
  } catch (err) { next(err); }
});

/* ---------------------------- DOCUMENTS -------------------------------- */
router.get('/documents', async (req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT id, facture_id, client_id, nom_fichier, mime_type, taille_octets, signature_nom, signature_hash, signed_at, created_at FROM pro_documents WHERE user_id = ? ORDER BY created_at DESC LIMIT 300', [owner(req)]);
    res.json({ documents: rows });
  } catch (err) { next(err); }
});
router.post('/documents', async (req, res, next) => {
  try {
    const uid = owner(req), name = String(req.body.nom_fichier || '').trim().slice(0, 255);
    const mime = String(req.body.mime_type || '').toLowerCase();
    const allowed = ['application/pdf','image/jpeg','image/png'];
    const raw = String(req.body.contenu_base64 || '').replace(/^data:[^,]+,/, '');
    if (!name || !allowed.includes(mime) || !raw) return res.status(400).json({ error: 'Nom, type PDF/JPEG/PNG et contenu requis.' });
    const content = Buffer.from(raw, 'base64');
    if (!content.length || content.length > 5 * 1024 * 1024) return res.status(400).json({ error: 'Le document doit peser moins de 5 Mo.' });
    const isPdf = mime === 'application/pdf' && content.subarray(0, 5).toString('ascii') === '%PDF-';
    const isPng = mime === 'image/png' && content.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
    const isJpeg = mime === 'image/jpeg' && content.length >= 3 && content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff;
    if (!isPdf && !isPng && !isJpeg) return res.status(400).json({ error: 'Le contenu du fichier ne correspond pas à son type PDF/JPEG/PNG déclaré.' });
    if (req.body.facture_id && !await invoiceOwned(uid, Number(req.body.facture_id))) return res.status(404).json({ error: 'Facture introuvable.' });
    if (req.body.client_id && !await clientOwned(uid, Number(req.body.client_id))) return res.status(404).json({ error: 'Client introuvable.' });
    const [result] = await pool.query('INSERT INTO pro_documents (user_id, facture_id, client_id, nom_fichier, mime_type, taille_octets, contenu) VALUES (?, ?, ?, ?, ?, ?, ?)', [uid, req.body.facture_id || null, req.body.client_id || null, name, mime, content.length, content]);
    await audit(req, 'document.archive', 'document', result.insertId, { nom_fichier: name, taille: content.length });
    res.status(201).json({ id: result.insertId, nom_fichier: name, taille_octets: content.length });
  } catch (err) { next(err); }
});
router.get('/documents/:id/download', async (req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT nom_fichier, mime_type, contenu FROM pro_documents WHERE id = ? AND user_id = ?', [req.params.id, owner(req)]);
    if (!rows.length) return res.status(404).json({ error: 'Document introuvable.' });
    res.setHeader('Content-Type', rows[0].mime_type);
    res.setHeader('Content-Disposition', 'attachment; filename="' + rows[0].nom_fichier.replace(/["\\\r\n]/g, '_') + '"');
    res.send(rows[0].contenu);
  } catch (err) { next(err); }
});
router.post('/documents/:id/signature', async (req, res, next) => {
  try {
    const nom = String(req.body.nom || '').trim().slice(0, 190);
    const data = String(req.body.signature_data || '');
    if (!nom || !/^data:image\/(png|jpeg);base64,/.test(data) || data.length > 700000) return res.status(400).json({ error: 'Nom du signataire et signature PNG/JPEG valides requis.' });
    const signatureBytes = Buffer.from(data.slice(data.indexOf(',') + 1), 'base64');
    const signaturePng = data.startsWith('data:image/png;') && signatureBytes.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
    const signatureJpeg = data.startsWith('data:image/jpeg;') && signatureBytes.length >= 3 && signatureBytes[0] === 0xff && signatureBytes[1] === 0xd8 && signatureBytes[2] === 0xff;
    if (!signaturePng && !signatureJpeg) return res.status(400).json({ error: 'La signature image ne possède pas un contenu PNG/JPEG valide.' });
    const hash = crypto.createHash('sha256').update(data).digest('hex');
    const [result] = await pool.query('UPDATE pro_documents SET signature_nom = ?, signature_data = ?, signature_hash = ?, signed_at = NOW() WHERE id = ? AND user_id = ?', [nom, data, hash, req.params.id, owner(req)]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Document introuvable.' });
    await audit(req, 'document.signe', 'document', req.params.id, { signataire: nom, signature_hash: hash });
    res.json({ success: true, signature_hash: hash, signed_at: new Date().toISOString(), niveau: 'signature interne simple — ne constitue pas une signature qualifiée' });
  } catch (err) { next(err); }
});

/* ---------------------- RAPPORTS / ANALYSES ----------------------------- */
router.get('/reports/margins', async (req, res, next) => {
  try {
    const params = [owner(req)];
    let dateClause = '';
    if (req.query.from && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from)) { dateClause += ' AND f.date_emission >= ?'; params.push(req.query.from); }
    if (req.query.to && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to)) { dateClause += ' AND f.date_emission <= ?'; params.push(req.query.to); }
    const [rows] = await pool.query(
      'SELECT fl.produit_id, fl.designation, SUM(fl.quantite) AS quantite, SUM(fl.quantite * fl.prix_unitaire) AS chiffre_affaires_ht, SUM(fl.quantite * COALESCE(p.prix_achat,0)) AS cout_estime, SUM(fl.quantite * (fl.prix_unitaire - COALESCE(p.prix_achat,0))) AS marge_estimee, SUM(CASE WHEN p.id IS NULL OR p.prix_achat = 0 THEN 1 ELSE 0 END) AS lignes_sans_cout FROM facture_lignes fl JOIN factures f ON f.id = fl.facture_id LEFT JOIN produits p ON p.id = fl.produit_id AND p.user_id = f.user_id WHERE f.user_id = ? AND f.type = ? AND f.statut != ?' + dateClause + ' GROUP BY fl.produit_id, fl.designation ORDER BY marge_estimee DESC LIMIT 250',
      [...params, 'facture', 'annulee']
    );
    const data = rows.map(r => ({ ...r, marge_estimee: Number(r.marge_estimee || 0), chiffre_affaires_ht: Number(r.chiffre_affaires_ht || 0), cout_estime: Number(r.cout_estime || 0), marge_pourcent: Number(r.chiffre_affaires_ht) > 0 ? Number(r.marge_estimee) / Number(r.chiffre_affaires_ht) * 100 : null }));
    res.json({ marges: data, avertissement: 'Les marges sont estimatives : renseignez le prix d’achat de chaque produit. Les frais indirects et coûts de service ne sont pas inclus.' });
  } catch (err) { next(err); }
});

router.get('/reports/forecast', async (req, res, next) => {
  try {
    const userId = owner(req);
    const [accounts] = await pool.query(
      'SELECT fuseau_horaire FROM users WHERE id = ? LIMIT 1',
      [userId]
    );
    const localToday = localDateString(accounts?.[0]?.fuseau_horaire || 'Africa/Dakar');
    const [rows] = await pool.query(
      "SELECT DATE_FORMAT(p.date_paiement, '%Y-%m') AS mois, SUM(p.montant) AS encaissements, COUNT(*) AS nb_paiements FROM paiements p JOIN factures f ON f.id = p.facture_id AND f.user_id = p.user_id WHERE p.user_id = ? AND f.type = 'facture' AND f.statut != 'annulee' AND p.date_paiement >= DATE_SUB(?, INTERVAL 6 MONTH) GROUP BY mois ORDER BY mois",
      [userId, localToday]
    );
    const monthlyAverage = rows.length ? rows.reduce((s, r) => s + Number(r.encaissements || 0), 0) / 6 : 0;
    const [yearPart, monthPart] = localToday.slice(0, 7).split('-').map(Number);
    const forecast = [1, 2, 3].map(i => {
      const monthIndex = yearPart * 12 + monthPart - 1 + i;
      const year = Math.floor(monthIndex / 12);
      const month = String(monthIndex % 12 + 1).padStart(2, '0');
      return { mois: year + '-' + month, encaissements_estimes: Math.round(monthlyAverage * 100) / 100 };
    });
    res.json({ historique: rows, moyenne_mensuelle_6_mois: monthlyAverage, previsions: forecast, methode: 'Moyenne simple des encaissements des six derniers mois, sans saisonnalité ni correction statistique.' });
  } catch (err) { next(err); }
});
router.get('/reports/custom', async (req, res, next) => {
  try {
    const group = ['day','month','client'].includes(req.query.group_by) ? req.query.group_by : 'month';
    const dateExpr = group === 'day' ? 'f.date_emission' : group === 'client' ? 'c.nom' : "DATE_FORMAT(f.date_emission, '%Y-%m')";
    const params = [owner(req), 'facture'];
    let where = '';
    if (req.query.from && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from)) { where += ' AND f.date_emission >= ?'; params.push(req.query.from); }
    if (req.query.to && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to)) { where += ' AND f.date_emission <= ?'; params.push(req.query.to); }
    if (idOk(req.query.client_id)) { where += ' AND f.client_id = ?'; params.push(Number(req.query.client_id)); }
    const [rows] = await pool.query('SELECT ' + dateExpr + ' AS label, COUNT(*) AS nb_factures, SUM(f.total) AS total, SUM(f.montant_paye) AS encaisse FROM factures f JOIN clients c ON c.id = f.client_id AND c.user_id = f.user_id WHERE f.user_id = ? AND f.type = ? AND f.statut != ?' + where + ' GROUP BY label ORDER BY label', [params[0], params[1], 'annulee', ...params.slice(2)]);
    res.json({ groupe: group, rows });
  } catch (err) { next(err); }
});

/* -------------------------- AUTOMATISATIONS ----------------------------- */
router.get('/automations', async (req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT * FROM pro_automations WHERE user_id = ? ORDER BY created_at DESC', [owner(req)]);
    res.json({ automatisations: rows.map(r => ({ ...r, configuration: parseJson(r.configuration_json, {}) })) });
  } catch (err) { next(err); }
});
router.post('/automations', async (req, res, next) => {
  try {
    const type = String(req.body.type || '');
    const allowed = ['relance_impayes_email','relance_impayes_whatsapp','relance_devis_email','alerte_stock_email'];
    const nom = String(req.body.nom || '').trim().slice(0, 150);
    const config = req.body.configuration && typeof req.body.configuration === 'object' ? req.body.configuration : {};
    if (!allowed.includes(type) || !nom) return res.status(400).json({ error: 'Type ou nom d’automatisation invalide.' });
    if (type === 'relance_impayes_whatsapp') return res.status(501).json({ error: 'L’envoi WhatsApp automatique exige un fournisseur WhatsApp Business configuré. Le canal email reste disponible.' });

    let normalized;
    if (type === 'relance_impayes_email') {
      normalized = {
        jours_retard: Math.min(120, Math.max(1, Number(config.jours_retard) || 7)),
        frequence_jours: Math.min(90, Math.max(1, Number(config.frequence_jours) || 7)),
        canal: 'email'
      };
    } else if (type === 'relance_devis_email') {
      normalized = {
        jours_avant_expiration: Math.min(30, Math.max(0, Number(config.jours_avant_expiration ?? 5))),
        frequence_jours: Math.min(90, Math.max(1, Number(config.frequence_jours) || 3)),
        canal: 'email'
      };
    } else {
      normalized = {
        frequence_jours: Math.min(30, Math.max(1, Number(config.frequence_jours) || 1)),
        canal: 'email',
        utiliser_seuils_produits: true
      };
    }
    const [result] = await pool.query(
      'INSERT INTO pro_automations (user_id, type, nom, configuration_json, prochaine_execution) VALUES (?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL 1 HOUR))',
      [owner(req), type, nom, JSON.stringify(normalized)]
    );
    await audit(req, 'automatisation.creee', 'automatisation', result.insertId, { type, configuration: normalized });
    res.status(201).json({ id: result.insertId, type, prochaine_execution: 'dans environ une heure' });
  } catch (err) { next(err); }
});
router.put('/automations/:id', async (req, res, next) => {
  try {
    const active = req.body.actif ? 1 : 0;
    const [result] = await pool.query('UPDATE pro_automations SET actif = ?, prochaine_execution = CASE WHEN ? = 1 THEN COALESCE(prochaine_execution, DATE_ADD(NOW(), INTERVAL 1 HOUR)) ELSE NULL END WHERE id = ? AND user_id = ?', [active, active, req.params.id, owner(req)]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Automatisation introuvable.' });
    await audit(req, 'automatisation.modifiee', 'automatisation', req.params.id, { actif: !!active });
    res.json({ success: true, actif: !!active });
  } catch (err) { next(err); }
});
router.delete('/automations/:id', async (req, res, next) => {
  try {
    const [result] = await pool.query('DELETE FROM pro_automations WHERE id = ? AND user_id = ?', [req.params.id, owner(req)]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Automatisation introuvable.' });
    await audit(req, 'automatisation.supprimee', 'automatisation', req.params.id, {});
    res.json({ success: true });
  } catch (err) { next(err); }
});

/* ------------------------- INTÉGRATIONS --------------------------------- */
router.get('/integrations/api-keys', async (req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT id, nom, scopes_json, derniere_utilisation, expire_at, revoked_at, created_at FROM pro_api_keys WHERE user_id = ? ORDER BY created_at DESC', [owner(req)]);
    res.json({ cles: rows.map(r => ({ ...r, scopes: parseJson(r.scopes_json, []) })) });
  } catch (err) { next(err); }
});
router.post('/integrations/api-keys', async (req, res, next) => {
  try {
    const nom = String(req.body.nom || '').trim().slice(0, 120);
    const available = ['clients:read','products:read','invoices:read','invoices:write'];
    const scopes = Array.isArray(req.body.scopes) ? [...new Set(req.body.scopes.filter(s => available.includes(s)))] : ['invoices:read'];
    if (!nom || !scopes.length) return res.status(400).json({ error: 'Nom et permissions API valides requis.' });
    const token = 'sf_live_' + crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const expires = req.body.expire_jours ? new Date(Date.now() + Math.min(365, Math.max(1, Number(req.body.expire_jours))) * 86400000) : null;
    const [result] = await pool.query('INSERT INTO pro_api_keys (user_id, nom, token_hash, scopes_json, expire_at) VALUES (?, ?, ?, ?, ?)', [owner(req), nom, tokenHash, JSON.stringify(scopes), expires]);
    await audit(req, 'api.cle_creee', 'api_key', result.insertId, { nom, scopes });
    res.status(201).json({ id: result.insertId, nom, token, scopes, warning: 'Copiez cette clé maintenant : elle ne sera plus affichée.' });
  } catch (err) { next(err); }
});
router.delete('/integrations/api-keys/:id', async (req, res, next) => {
  try {
    const [result] = await pool.query('UPDATE pro_api_keys SET revoked_at = NOW() WHERE id = ? AND user_id = ? AND revoked_at IS NULL', [req.params.id, owner(req)]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Clé API introuvable ou déjà révoquée.' });
    await audit(req, 'api.cle_revoquee', 'api_key', req.params.id, {});
    res.json({ success: true });
  } catch (err) { next(err); }
});

router.get('/integrations/webhooks', async (req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT id, url, evenements_json, actif, created_at FROM pro_webhooks WHERE user_id = ? ORDER BY created_at DESC', [owner(req)]);
    res.json({ webhooks: rows.map(r => ({ ...r, evenements: parseJson(r.evenements_json, []) })) });
  } catch (err) { next(err); }
});
router.post('/integrations/webhooks', async (req, res, next) => {
  try {
    const url = String(req.body.url || '').trim();
    let parsed;
    try { parsed = new URL(url); } catch (_) { return res.status(400).json({ error: 'URL de webhook invalide.' }); }
    if (parsed.protocol !== 'https:' || (parsed.port && parsed.port !== '443')) return res.status(400).json({ error: 'Les webhooks doivent utiliser HTTPS sur le port standard.' });
    const host = parsed.hostname.toLowerCase();
    const literalIp = net.isIP(host);
    const privateIpv4 = literalIp === 4 && (/^(10|127|0)\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host));
    const privateIpv6 = literalIp === 6 && (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80'));
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || privateIpv4 || privateIpv6) {
      return res.status(400).json({ error: 'Les webhooks ne peuvent pas cibler un hôte local ou une adresse IP privée.' });
    }
    const allowedEvents = ['invoice.created','payment.received','client.created'];
    const events = Array.isArray(req.body.evenements) ? [...new Set(req.body.evenements.filter(x => allowedEvents.includes(x)))] : [];
    if (!events.length) return res.status(400).json({ error: 'Sélectionnez au moins un événement valide.' });
    const secret = crypto.randomBytes(32).toString('hex');
    const [result] = await pool.query('INSERT INTO pro_webhooks (user_id, url, secret_enc, evenements_json) VALUES (?, ?, ?, ?)', [owner(req), url, encryptSecret(secret), JSON.stringify(events)]);
    await audit(req, 'webhook.cree', 'webhook', result.insertId, { url, events });
    res.status(201).json({ id: result.insertId, url, evenements: events, secret, warning: 'Conservez le secret : il ne sera pas réaffiché.' });
  } catch (err) { next(err); }
});
router.delete('/integrations/webhooks/:id', async (req, res, next) => {
  try {
    const [result] = await pool.query('DELETE FROM pro_webhooks WHERE id = ? AND user_id = ?', [req.params.id, owner(req)]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Webhook introuvable.' });
    await audit(req, 'webhook.supprime', 'webhook', req.params.id, {});
    res.json({ success: true });
  } catch (err) { next(err); }
});
router.post('/integrations/webhooks/:id/test', async (req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT id FROM pro_webhooks WHERE id = ? AND user_id = ? AND actif = 1', [req.params.id, owner(req)]);
    if (!rows.length) return res.status(404).json({ error: 'Webhook introuvable ou inactif.' });
    const [result] = await pool.query('INSERT INTO pro_webhook_deliveries (user_id, webhook_id, evenement, payload_json, prochaine_tentative) VALUES (?, ?, ?, ?, NOW())', [owner(req), req.params.id, 'test.ping', JSON.stringify({ test: true, date: new Date().toISOString() })]);
    res.status(202).json({ success: true, delivery_id: result.insertId, message: 'Test placé dans la file de livraison.' });
  } catch (err) { next(err); }
});

router.get('/audit', async (req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT id, acteur_user_id, action, entite, entite_id, details_json, adresse_ip, created_at FROM pro_audit_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 300', [owner(req)]);
    res.json({ journal: rows.map(r => ({ ...r, details: parseJson(r.details_json, null) })) });
  } catch (err) { next(err); }
});


/* ---------------- PAIEMENTS EN LIGNE DES FACTURES ---------------------- */
async function lireGateway(uid, provider) {
  const [rows] = await pool.query(
    'SELECT credentials_enc, mode, actif FROM pro_payment_gateways WHERE user_id = ? AND fournisseur = ? LIMIT 1',
    [uid, provider]
  );
  if (!rows.length || !rows[0].actif) return null;
  return { ...JSON.parse(decryptSecret(rows[0].credentials_enc)), PAYDUNYA_MODE: rows[0].mode || 'test' };
}

router.get('/payment-gateways', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      'SELECT fournisseur, mode, actif, updated_at FROM pro_payment_gateways WHERE user_id = ? ORDER BY fournisseur',
      [owner(req)]
    );
    res.json({
      gateways: rows.map(row => ({ ...row, configured: true })),
      encryption_ready: Boolean(process.env.DATA_ENCRYPTION_KEY),
      warning: 'Chaque entreprise doit utiliser ses propres identifiants marchands. Les clés d’abonnement SamaFacture ne sont jamais réutilisées pour encaisser les factures clients.'
    });
  } catch (err) { next(err); }
});

router.put('/payment-gateways/:provider', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req), provider = String(req.params.provider || '').toLowerCase();
    if (!['wave', 'paydunya'].includes(provider)) return res.status(400).json({ error: 'Prestataire non pris en charge.' });
    if (!process.env.DATA_ENCRYPTION_KEY) return res.status(503).json({ error: 'DATA_ENCRYPTION_KEY doit être configurée avant d’enregistrer des clés marchandes.' });

    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [existingRows] = await conn.query(
      'SELECT credentials_enc, mode FROM pro_payment_gateways WHERE user_id = ? AND fournisseur = ? LIMIT 1 FOR UPDATE',
      [uid, provider]
    );
    const isUpdate = existingRows.length > 0;
    const credentials = isUpdate ? JSON.parse(decryptSecret(existingRows[0].credentials_enc)) : {};
    const credentialFieldsUpdated = [];
    const rejectConfiguration = async (status, error) => {
      await conn.rollback();
      conn.release();
      conn = null;
      return res.status(status).json({ error });
    };

    if (provider === 'wave') {
      const apiKey = String(req.body.api_key || '').trim();
      const signingSecret = String(req.body.signing_secret || '').trim();
      if (apiKey) {
        credentials.WAVE_API_KEY = apiKey;
        credentialFieldsUpdated.push('api_key');
      }
      if (signingSecret) {
        credentials.WAVE_SIGNING_SECRET = signingSecret;
        credentialFieldsUpdated.push('signing_secret');
      }
      if (!credentials.WAVE_API_KEY || !credentials.WAVE_SIGNING_SECRET) {
        return await rejectConfiguration(400, 'La clé API Wave et le secret de signature de webhook sont obligatoires.');
      }
      if (credentials.WAVE_API_KEY.length < 12 || credentials.WAVE_SIGNING_SECRET.length < 12) {
        return await rejectConfiguration(400, 'Les identifiants Wave semblent incomplets.');
      }
    } else {
      const master = String(req.body.master_key || '').trim();
      const privateKey = String(req.body.private_key || '').trim();
      const token = String(req.body.token || '').trim();
      if (master) {
        credentials.PAYDUNYA_MASTER_KEY = master;
        credentialFieldsUpdated.push('master_key');
      }
      if (privateKey) {
        credentials.PAYDUNYA_PRIVATE_KEY = privateKey;
        credentialFieldsUpdated.push('private_key');
      }
      if (token) {
        credentials.PAYDUNYA_TOKEN = token;
        credentialFieldsUpdated.push('token');
      }
      if (!credentials.PAYDUNYA_MASTER_KEY || !credentials.PAYDUNYA_PRIVATE_KEY || !credentials.PAYDUNYA_TOKEN) {
        return await rejectConfiguration(400, 'Les trois clés PayDunya sont obligatoires.');
      }
      if ([credentials.PAYDUNYA_MASTER_KEY, credentials.PAYDUNYA_PRIVATE_KEY, credentials.PAYDUNYA_TOKEN].some(value => String(value).length < 8)) {
        return await rejectConfiguration(400, 'Les identifiants PayDunya semblent incomplets.');
      }
    }

    const mode = provider === 'paydunya' ? String(req.body.mode || existingRows[0]?.mode || 'test') : 'live';
    if (provider === 'paydunya' && !['test', 'live'].includes(mode)) {
      return await rejectConfiguration(400, 'Mode PayDunya invalide.');
    }
    await conn.query(
      'INSERT INTO pro_payment_gateways (user_id, fournisseur, credentials_enc, mode, actif) VALUES (?, ?, ?, ?, 1) ON DUPLICATE KEY UPDATE credentials_enc = VALUES(credentials_enc), mode = VALUES(mode), actif = 1',
      [uid, provider, encryptSecret(JSON.stringify(credentials)), mode]
    );
    await appendAuditEvent({
      tenantId: uid,
      actorUserId: actor(req),
      actorKind: 'user',
      eventType: 'payment_gateway.configured',
      category: 'billing',
      severity: 'medium',
      entityType: 'payment_gateway',
      entityId: provider,
      outcome: 'success',
      metadata: {
        provider,
        mode,
        operation: isUpdate ? 'updated' : 'created',
        active: true,
        credential_fields_updated: credentialFieldsUpdated
      }
    }, conn);
    await conn.commit();
    conn.release();
    conn = null;

    await audit(req, 'paiement.prestataire_configure', 'prestataire', provider, { mode });
    res.json({ success: true, fournisseur: provider, mode, credentials_masked: true });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

router.post('/invoices/:invoiceId/checkout', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req), provider = String(req.body.fournisseur || '').toLowerCase();
    if (!['wave', 'paydunya'].includes(provider)) return res.status(400).json({ error: 'Choisissez Wave ou PayDunya.' });
    const credentials = await lireGateway(uid, provider);
    if (!credentials || (provider === 'wave' ? !waveConfigured(credentials) : !paydunyaConfigured(credentials))) {
      return res.status(409).json({ error: 'Ce prestataire n’est pas configuré pour cette entreprise. Renseignez d’abord ses clés marchandes.' });
    }

    const base = String(process.env.APP_URL || '').replace(/\/$/, '');
    if (!base || !base.startsWith('https://')) return res.status(503).json({ error: 'APP_URL doit être une URL publique HTTPS pour activer le paiement en ligne.' });

    // Toute lecture préalable qui peut échouer est terminée avant la réservation.
    const company = provider === 'paydunya'
      ? (await pool.query('SELECT entreprise_nom FROM users WHERE id = ? LIMIT 1', [uid]))[0][0]
      : null;

    // Une ancienne session échue n'est libérée qu'après vérification auprès du provider.
    await reconcileInvoiceCheckoutsForInvoice(uid, req.params.invoiceId);

    const reference = crypto.randomBytes(32).toString('hex');
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const reservation = await reserveInvoiceCheckout(conn, {
      userId: uid,
      invoiceId: req.params.invoiceId,
      provider,
      reference
    });
    await conn.commit();
    conn.release();
    conn = null;

    const { invoice, checkoutId, remaining, expiresInMinutes } = reservation;
    const returnUrl = base + '/paiement-retour.html?reference=' + encodeURIComponent(reference);
    let checkoutUrl, providerRef;
    try {
      if (provider === 'wave') {
        const session = await creerSessionWave({
          amount: remaining, reference, successUrl: returnUrl, errorUrl: returnUrl, credentials
        });
        checkoutUrl = session.checkoutUrl;
        providerRef = session.sessionId;
      } else {
        const created = await creerFacturePaydunya({
          amount: remaining,
          description: 'Facture ' + invoice.numero,
          reference,
          storeName: company?.entreprise_nom || 'SamaFacture Pro',
          returnUrl,
          cancelUrl: returnUrl,
          callbackUrl: base + '/api/payment-webhooks/paydunya',
          credentials
        });
        checkoutUrl = created.checkoutUrl;
        providerRef = created.token;
      }
      if (!checkoutUrl || !providerRef) throw new Error('Le prestataire n’a pas retourné une session de paiement valide.');

      const [updated] = await pool.query(
        "UPDATE pro_invoice_checkouts SET reference_prestataire = ?, checkout_url = ?, statut = 'en_attente' WHERE id = ? AND user_id = ? AND statut = 'creation'",
        [String(providerRef), checkoutUrl, checkoutId, uid]
      );
      if (!updated.affectedRows) {
        const [[current]] = await pool.query(
          'SELECT statut FROM pro_invoice_checkouts WHERE id = ? AND user_id = ?',
          [checkoutId, uid]
        );
        // Un webhook peut avoir confirmé le paiement pendant que la réponse API était traitée.
        if (!current || !['payee', 'en_attente'].includes(current.statut)) {
          return res.status(409).json({
            error: 'La session a changé d’état pendant sa création. Actualisez le statut avant toute nouvelle tentative.',
            code: 'CHECKOUT_ETAT_MODIFIE'
          });
        }
      }

      await audit(req, 'paiement.checkout_cree', 'facture', invoice.id, { fournisseur: provider, montant: remaining, reference_interne: reference });
      res.status(201).json({ checkout_url: checkoutUrl, reference, fournisseur: provider, montant: remaining, devise: 'XOF', expires_in_minutes: expiresInMinutes });
    } catch (providerError) {
      // Ne libérer la réservation que pour un rejet explicite du provider.
      // Un timeout ou un 5xx peut survenir après création de la session distante :
      // dans ce cas, garder l'état "creation" permet à la réconciliation de la retrouver.
      if (providerError.providerRejected === true) {
        await pool.query(
          "UPDATE pro_invoice_checkouts SET statut = 'echec' WHERE id = ? AND user_id = ? AND statut = 'creation'",
          [checkoutId, uid]
        );
      }
      throw providerError;
    }
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    if (err?.status && err?.code) return res.status(err.status).json({ error: err.message, code: err.code });
    if (/Impossible|prestataire|Wave|PayDunya|session/i.test(err.message || '')) return res.status(502).json({ error: err.message });
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

router.get('/checkouts/:reference/status', async (req, res, next) => {
  try {
    await reconcileCheckoutByReference(req.params.reference, owner(req));
    const [rows] = await pool.query(
      'SELECT c.statut, c.montant, c.devise, c.fournisseur, c.created_at, c.paid_at, f.numero AS facture_numero FROM pro_invoice_checkouts c JOIN factures f ON f.id = c.facture_id AND f.user_id = c.user_id WHERE c.reference_interne = ? AND c.user_id = ? LIMIT 1',
      [req.params.reference, owner(req)]
    );
    if (!rows.length) return res.status(404).json({ error: 'Session de paiement introuvable.' });
    res.set('Cache-Control', 'no-store');
    res.json({ checkout: rows[0] });
  } catch (err) { next(err); }
});

/* ------------------------- FOURNISSEURS & ACHATS ------------------------ */
async function ensureDefaultWarehouse(uid) {
  const userId = Number(uid);
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    throw new Error('Identifiant utilisateur invalide pour initialiser le magasin principal.');
  }

  // Plusieurs requêtes métier peuvent demander le magasin principal en même temps.
  // Le verrou nommé MySQL sérialise le backfill par entreprise, sur tous les workers.
  const lockName = 'sunupilot:default-warehouse:' + userId;
  const conn = await pool.getConnection();
  let lockAcquired = false;
  let transactionStarted = false;
  try {
    const [[lock]] = await conn.query('SELECT GET_LOCK(?, 10) AS acquired', [lockName]);
    if (Number(lock?.acquired) !== 1) {
      throw new Error('Impossible de verrouiller l’initialisation du magasin principal. Réessayez.');
    }
    lockAcquired = true;

    await conn.beginTransaction();
    transactionStarted = true;
    await conn.query(
      "INSERT IGNORE INTO pro_entrepots (user_id, code, nom, par_defaut) VALUES (?, 'PRINCIPAL', 'Magasin principal', 1)",
      [userId]
    );
    const [[warehouse]] = await conn.query(
      'SELECT id, backfill_stock_termine FROM pro_entrepots WHERE user_id = ? AND code = ? LIMIT 1 FOR UPDATE',
      [userId, 'PRINCIPAL']
    );
    if (!warehouse) throw new Error('Impossible de retrouver le magasin principal après son initialisation.');

    // Un autre parcours (ex. facture récurrente) peut avoir créé le magasin avant cet appel.
    // Le marqueur représente l'état réel du backfill, et non le résultat de INSERT IGNORE.
    // Le verrou nommé + la transaction rendent la reprise unique, atomique et réessayable.
    if (Number(warehouse.backfill_stock_termine) !== 1) {
      await conn.query(
        `INSERT IGNORE INTO pro_stocks_entrepots (user_id, entrepot_id, produit_id, quantite)
         SELECT p.user_id, ?, p.id, GREATEST(0, p.stock - COALESCE(existing.total, 0))
         FROM produits p
         LEFT JOIN (
           SELECT produit_id, SUM(quantite) AS total
           FROM pro_stocks_entrepots
           WHERE user_id = ?
           GROUP BY produit_id
         ) existing ON existing.produit_id = p.id
         WHERE p.user_id = ?
           AND COALESCE(p.type_catalogue, 'non_classe') <> 'service'`,
        [warehouse.id, userId, userId]
      );
      await conn.query(
        'UPDATE pro_entrepots SET backfill_stock_termine = 1 WHERE id = ? AND user_id = ?',
        [warehouse.id, userId]
      );
    }

    await conn.commit();
    transactionStarted = false;
    return Number(warehouse.id);
  } catch (err) {
    if (transactionStarted) {
      try { await conn.rollback(); } catch (_) { /* Conserver l'erreur initiale. */ }
    }
    throw err;
  } finally {
    let discardConnection = false;
    if (lockAcquired) {
      try {
        await conn.query('SELECT RELEASE_LOCK(?)', [lockName]);
      } catch (_) {
        // Détruire la connexion force MySQL à libérer tout verrou nommé restant.
        discardConnection = true;
      }
    }
    if (discardConnection) conn.destroy();
    else conn.release();
  }
}

router.get('/suppliers', async (req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT id, nom, email, telephone, adresse, ninea, notes, actif, created_at FROM pro_fournisseurs WHERE user_id = ? ORDER BY nom LIMIT 500', [owner(req)]);
    res.json({ fournisseurs: rows });
  } catch (err) { next(err); }
});

router.post('/suppliers', async (req, res, next) => {
  try {
    const nom = String(req.body.nom || '').trim().slice(0, 190);
    if (!nom) return res.status(400).json({ error: 'Le nom du fournisseur est obligatoire.' });
    const [result] = await pool.query(
      'INSERT INTO pro_fournisseurs (user_id, nom, email, telephone, adresse, ninea, notes) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [owner(req), nom, optionalText(req.body.email, 190), optionalText(req.body.telephone, 40), optionalText(req.body.adresse, 255), optionalText(req.body.ninea, 60), optionalText(req.body.notes, 5000)]
    );
    await audit(req, 'achat.fournisseur_cree', 'fournisseur', result.insertId, { nom });
    res.status(201).json({ id: result.insertId, nom });
  } catch (err) { next(err); }
});

router.put('/suppliers/:id', async (req, res, next) => {
  try {
    const nom = String(req.body.nom || '').trim().slice(0, 190);
    if (!nom) return res.status(400).json({ error: 'Le nom du fournisseur est obligatoire.' });
    const [result] = await pool.query(
      'UPDATE pro_fournisseurs SET nom = ?, email = ?, telephone = ?, adresse = ?, ninea = ?, notes = ?, actif = ? WHERE id = ? AND user_id = ?',
      [nom, optionalText(req.body.email, 190), optionalText(req.body.telephone, 40), optionalText(req.body.adresse, 255), optionalText(req.body.ninea, 60), optionalText(req.body.notes, 5000), req.body.actif === false ? 0 : 1, req.params.id, owner(req)]
    );
    if (!result.affectedRows) return res.status(404).json({ error: 'Fournisseur introuvable.' });
    res.json({ success: true });
  } catch (err) { next(err); }
});

router.get('/warehouses', async (req, res, next) => {
  try {
    await ensureDefaultWarehouse(owner(req));
    const [rows] = await pool.query('SELECT id, code, nom, adresse, par_defaut, actif FROM pro_entrepots WHERE user_id = ? ORDER BY par_defaut DESC, nom', [owner(req)]);
    res.json({ entrepots: rows });
  } catch (err) { next(err); }
});

router.post('/warehouses', async (req, res, next) => {
  try {
    await ensureDefaultWarehouse(owner(req));
    const code = String(req.body.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 30);
    const nom = String(req.body.nom || '').trim().slice(0, 120);
    if (!code || !nom) return res.status(400).json({ error: 'Code et nom de l’entrepôt obligatoires.' });
    const [result] = await pool.query(
      'INSERT INTO pro_entrepots (user_id, code, nom, adresse, par_defaut) VALUES (?, ?, ?, ?, 0)',
      [owner(req), code, nom, optionalText(req.body.adresse, 255)]
    );
    res.status(201).json({ id: result.insertId, code, nom });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Ce code d’entrepôt existe déjà.' });
    next(err);
  }
});

router.get('/purchase-orders', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      'SELECT o.*, s.nom AS fournisseur_nom FROM pro_commandes_fournisseurs o JOIN pro_fournisseurs s ON s.id = o.fournisseur_id AND s.user_id = o.user_id WHERE o.user_id = ? ORDER BY o.date_commande DESC, o.id DESC LIMIT 250',
      [owner(req)]
    );
    res.json({ commandes: rows });
  } catch (err) { next(err); }
});

router.get('/purchase-orders/:id', async (req, res, next) => {
  try {
    const [orders] = await pool.query(
      'SELECT o.*, s.nom AS fournisseur_nom FROM pro_commandes_fournisseurs o JOIN pro_fournisseurs s ON s.id = o.fournisseur_id AND s.user_id = o.user_id WHERE o.id = ? AND o.user_id = ?',
      [req.params.id, owner(req)]
    );
    if (!orders.length) return res.status(404).json({ error: 'Commande fournisseur introuvable.' });
    const [lines] = await pool.query('SELECT * FROM pro_commandes_fournisseurs_lignes WHERE commande_id = ? AND user_id = ? ORDER BY id', [req.params.id, owner(req)]);
    res.json({ commande: orders[0], lignes: lines });
  } catch (err) { next(err); }
});

router.post('/purchase-orders', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req), supplierId = Number(req.body.fournisseur_id), lines = Array.isArray(req.body.lignes) ? req.body.lignes : [];
    if (!idOk(supplierId) || !lines.length || lines.length > 100) return res.status(400).json({ error: 'Fournisseur et 1 à 100 lignes obligatoires.' });
    let totalHt = 0, totalTax = 0;
    const normalized = [];
    const productIds = [];
    for (const line of lines) {
      const designation = String(line.designation || '').trim().slice(0, 255);
      const rawProductId = line.produit_id;
      const productId = rawProductId === undefined || rawProductId === null || rawProductId === '' ? null : Number(rawProductId);
      if (productId !== null && (!Number.isSafeInteger(productId) || productId <= 0)) {
        return res.status(400).json({ error: 'Le produit associé à une ligne de commande est invalide.' });
      }
      if (productId !== null) productIds.push(productId);
      const qty = Math.round(Number(line.quantite) * 1000) / 1000, price = Math.round(Number(line.prix_unitaire) * 100) / 100, tax = Math.round(Number(line.tva || 0) * 100) / 100;
      if (!designation || !Number.isFinite(qty) || qty <= 0 || qty > 10000000 || !Number.isFinite(price) || price < 0 || !Number.isFinite(tax) || tax < 0 || tax > 100) {
        return res.status(400).json({ error: 'Chaque ligne doit avoir une désignation, une quantité, un prix et une TVA valides.' });
      }
      const ht = Math.round(qty * price * 100) / 100;
      const vat = Math.round(ht * tax) / 100;
      totalHt += ht; totalTax += vat;
      normalized.push({ produit_id: productId, designation, qty, price, tax, total: ht + vat });
    }
    totalHt = Math.round(totalHt * 100) / 100;
    totalTax = Math.round(totalTax * 100) / 100;
    const uniqueProductIds = [...new Set(productIds)].sort((a, b) => a - b);
    const numero = randomRef('ACH');
    conn = await pool.getConnection();
    await conn.beginTransaction();
    // Verrou partagé avec les paramètres de devise : un changement de devise ne
    // peut pas passer entre la lecture du compte et l'insertion de l'achat.
    const [[company]] = await conn.query('SELECT devise FROM users WHERE id = ? FOR UPDATE', [uid]);
    if (!company) {
      await conn.rollback();
      return res.status(404).json({ error: 'Entreprise introuvable.' });
    }
    const companyCurrency = String(company.devise || 'FCFA').toUpperCase();
    const orderCurrency = String(req.body.devise || companyCurrency).toUpperCase();
    if (!SUPPORTED_CURRENCIES.includes(orderCurrency)) {
      await conn.rollback();
      return res.status(400).json({ error: 'Devise de commande fournisseur non prise en charge.' });
    }
    if (orderCurrency !== companyCurrency) {
      await conn.rollback();
      return res.status(409).json({ error: 'La devise de la commande doit correspondre à la devise de base de l’entreprise. Les conversions ne sont pas encore activées.' });
    }
    const [[supplier]] = await conn.query('SELECT id FROM pro_fournisseurs WHERE id = ? AND user_id = ? AND actif = 1', [supplierId, uid]);
    if (!supplier) {
      await conn.rollback();
      return res.status(400).json({ error: 'Fournisseur inconnu ou inactif.' });
    }
    if (uniqueProductIds.length) {
      const [owned] = await conn.query(
        `SELECT id, type_catalogue FROM produits
         WHERE user_id = ? AND id IN (${uniqueProductIds.map(() => '?').join(',')})
         ORDER BY id FOR UPDATE`,
        [uid, ...uniqueProductIds]
      );
      const ownedById = new Map(owned.map(row => [Number(row.id), row]));
      if (uniqueProductIds.some(id => !ownedById.has(id))) {
        await conn.rollback();
        return res.status(400).json({ error: 'Un produit référencé n’appartient pas à cette entreprise.' });
      }
      if (uniqueProductIds.some(id => ownedById.get(id).type_catalogue === 'service')) {
        await conn.rollback();
        return res.status(400).json({ error: 'Les services ne peuvent pas être commandés via Achats & stocks.' });
      }
    }
    const [created] = await conn.query(
      "INSERT INTO pro_commandes_fournisseurs (user_id, fournisseur_id, numero, statut, date_commande, date_livraison_prevue, devise, total_ht, total_tva, total_ttc, notes) VALUES (?, ?, ?, 'confirmee', ?, ?, ?, ?, ?, ?, ?)",
      [uid, supplierId, numero, await safeDateForUser(req.body.date_commande, uid), req.body.date_livraison_prevue || null, orderCurrency, totalHt, totalTax, totalHt + totalTax, optionalText(req.body.notes, 5000)]
    );
    for (const line of normalized) {
      await conn.query(
        'INSERT INTO pro_commandes_fournisseurs_lignes (user_id, commande_id, produit_id, designation, quantite, prix_unitaire, tva, total_ligne) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [uid, created.insertId, line.produit_id, line.designation, line.qty, line.price, line.tax, line.total]
      );
    }
    await conn.commit();
    await audit(req, 'achat.commande_creee', 'commande_fournisseur', created.insertId, { numero, montant: totalHt + totalTax });
    res.status(201).json({ id: created.insertId, numero, total_ht: totalHt, total_tva: totalTax, total_ttc: totalHt + totalTax, statut: 'confirmee' });
  } catch (err) {
    if (conn) await conn.rollback();
    next(err);
  } finally { if (conn) conn.release(); }
});

router.post('/purchase-orders/:id/cancel', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req);
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [orderRows] = await conn.query(
      'SELECT * FROM pro_commandes_fournisseurs WHERE id = ? AND user_id = ? FOR UPDATE',
      [req.params.id, uid]
    );
    const order = orderRows[0];
    if (!order) {
      await conn.rollback();
      return res.status(404).json({ error: 'Commande fournisseur introuvable.' });
    }
    if (order.statut === 'annulee') {
      await conn.rollback();
      return res.status(409).json({ error: 'Cette commande fournisseur est déjà annulée.' });
    }
    const [[progress]] = await conn.query(
      `SELECT COUNT(*) AS lignes,
              COALESCE(SUM(quantite), 0) AS commandee,
              COALESCE(SUM(quantite_recue), 0) AS recue
         FROM pro_commandes_fournisseurs_lignes
        WHERE commande_id = ? AND user_id = ?`,
      [order.id, uid]
    );
    const orderedQuantity = Number(progress.commandee || 0);
    const receivedQuantity = Number(progress.recue || 0);
    if (Number(progress.lignes || 0) === 0 || order.statut === 'recue' ||
        (orderedQuantity > 0 && receivedQuantity + 0.0001 >= orderedQuantity)) {
      await conn.rollback();
      return res.status(409).json({ error: 'Une commande intégralement réceptionnée ne peut pas être annulée.' });
    }
    const remainingQuantity = Math.max(0, Math.round((orderedQuantity - receivedQuantity) * 1000) / 1000);
    await conn.query(
      "UPDATE pro_commandes_fournisseurs SET statut = 'annulee' WHERE id = ? AND user_id = ?",
      [order.id, uid]
    );
    await conn.commit();
    await audit(req, 'achat.commande_annulee', 'commande_fournisseur', order.id, {
      reference: order.numero,
      quantite_recue_conservee: Math.round(receivedQuantity * 1000) / 1000,
      quantite_restante_annulee: remainingQuantity
    });
    res.json({
      id: order.id,
      numero: order.numero,
      statut: 'annulee',
      quantite_recue_conservee: Math.round(receivedQuantity * 1000) / 1000,
      quantite_restante_annulee: remainingQuantity
    });
  } catch (err) {
    if (conn) await conn.rollback();
    next(err);
  } finally { if (conn) conn.release(); }
});
router.put('/purchase-orders/:id/lines/:lineId/product', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req);
    const orderId = Number(req.params.id), lineId = Number(req.params.lineId), productId = Number(req.body.produit_id);
    if (![orderId, lineId, productId].every(value => Number.isSafeInteger(value) && value > 0)) {
      return res.status(400).json({ error: 'Commande, ligne et produit doivent être valides.' });
    }

    // Vérifier l'accès au document avant de regarder le produit demandé.
    // Cela préserve le 404 tenant-scoped pour une commande/ligne étrangère ou absente,
    // sans changer l'ordre des verrous exclusifs dans la transaction (produit, commande, ligne).
    const [visibleOrders] = await pool.query(
      'SELECT id FROM pro_commandes_fournisseurs WHERE id = ? AND user_id = ? LIMIT 1',
      [orderId, uid]
    );
    if (!visibleOrders.length) return res.status(404).json({ error: 'Commande fournisseur introuvable.' });
    const [visibleLines] = await pool.query(
      'SELECT id FROM pro_commandes_fournisseurs_lignes WHERE id = ? AND commande_id = ? AND user_id = ? LIMIT 1',
      [lineId, orderId, uid]
    );
    if (!visibleLines.length) return res.status(404).json({ error: 'Ligne de commande introuvable.' });

    conn = await pool.getConnection();
    await conn.beginTransaction();
    // Ordre partagé avec DELETE /produits : produit, commande, puis ligne.
    // Le verrou produit précède la lecture verrouillée de la ligne liée pour éviter
    // qu'une suppression ne détienne le produit en attendant cette même ligne.
    const [products] = await conn.query(
      'SELECT id, type_catalogue FROM produits WHERE id = ? AND user_id = ? FOR UPDATE',
      [productId, uid]
    );
    if (!products.length) {
      await conn.rollback();
      return res.status(400).json({ error: 'Le produit sélectionné n’appartient pas à cette entreprise.' });
    }
    if (products[0].type_catalogue === 'service') {
      await conn.rollback();
      return res.status(400).json({ error: 'Un service ne peut pas être associé à une réception de stock physique.' });
    }
    const [orders] = await conn.query(
      'SELECT id, statut FROM pro_commandes_fournisseurs WHERE id = ? AND user_id = ? FOR UPDATE',
      [orderId, uid]
    );
    const order = orders[0];
    if (!order) {
      await conn.rollback();
      return res.status(404).json({ error: 'Commande fournisseur introuvable.' });
    }
    if (order.statut === 'annulee' || order.statut === 'recue') {
      await conn.rollback();
      return res.status(409).json({ error: 'Cette commande ne peut plus être modifiée.' });
    }
    const [lines] = await conn.query(
      'SELECT id, quantite_recue FROM pro_commandes_fournisseurs_lignes WHERE id = ? AND commande_id = ? AND user_id = ? FOR UPDATE',
      [lineId, orderId, uid]
    );
    const line = lines[0];
    if (!line) {
      await conn.rollback();
      return res.status(404).json({ error: 'Ligne de commande introuvable.' });
    }
    if (Number(line.quantite_recue) > 0) {
      await conn.rollback();
      return res.status(409).json({ error: 'Le produit d’une ligne déjà réceptionnée ne peut plus être modifié.' });
    }
    await conn.query(
      'UPDATE pro_commandes_fournisseurs_lignes SET produit_id = ? WHERE id = ? AND commande_id = ? AND user_id = ?',
      [productId, lineId, orderId, uid]
    );
    await conn.commit();
    await audit(req, 'achat.ligne_produit_associe', 'commande_fournisseur', orderId, { ligne_id: lineId, produit_id: productId });
    res.json({ success: true, commande_id: orderId, ligne_id: lineId, produit_id: productId });
  } catch (err) {
    if (conn) await conn.rollback();
    next(err);
  } finally { if (conn) conn.release(); }
});
router.post('/purchase-orders/:id/receive', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req), defaultWarehouseId = await ensureDefaultWarehouse(uid);
    const lines = Array.isArray(req.body.lignes) ? req.body.lignes : [];
    const warehouseId = Number(req.body.entrepot_id) || defaultWarehouseId;
    if (!lines.length || lines.length > 100) return res.status(400).json({ error: 'Indiquez au moins une ligne à réceptionner.' });
    const normalizedLines = lines.map(line => ({
      ligne_id: Number(line.ligne_id),
      quantite: Math.round(Number(line.quantite) * 1000) / 1000
    }));
    if (normalizedLines.some(line => !Number.isSafeInteger(line.ligne_id) || line.ligne_id <= 0 ||
        !Number.isFinite(line.quantite) || line.quantite <= 0)) {
      return res.status(400).json({ error: 'Chaque ligne doit avoir un identifiant et une quantité reçue valides.' });
    }
    if (new Set(normalizedLines.map(line => line.ligne_id)).size !== normalizedLines.length) return res.status(400).json({ error: 'Une même ligne de commande ne peut être réceptionnée qu’une fois par opération.' });
    const operationId = String(req.body.operation_id || '').trim();
    if (operationId && !/^[a-zA-Z0-9_-]{16,64}$/.test(operationId)) {
      return res.status(400).json({ error: 'Identifiant d’opération de réception invalide.' });
    }
    const reference = operationId ? 'REC-' + operationId : randomRef('REC');

    // Prélecture non verrouillante pour connaître les produits des lignes demandées.
    // Les verrous exclusifs sont pris ensuite dans l'ordre croissant des produits,
    // avant la commande et les lignes, comme pour la suppression du catalogue.
    const requestedLineIds = normalizedLines.map(line => line.ligne_id).sort((a, b) => a - b);
    const [preflightLines] = await pool.query(
      `SELECT id, produit_id FROM pro_commandes_fournisseurs_lignes
        WHERE commande_id = ? AND user_id = ?
          AND id IN (${requestedLineIds.map(() => '?').join(',')})
        ORDER BY id`,
      [req.params.id, uid, ...requestedLineIds]
    );
    const preflightProductIds = [...new Set(preflightLines
      .map(line => Number(line.produit_id))
      .filter(id => Number.isSafeInteger(id) && id > 0)
    )].sort((a, b) => a - b);

    conn = await pool.getConnection();
    await conn.beginTransaction();
    const lockedProductsById = new Map();
    if (preflightProductIds.length) {
      const [lockedProducts] = await conn.query(
        `SELECT id, type_catalogue FROM produits
          WHERE user_id = ? AND id IN (${preflightProductIds.map(() => '?').join(',')})
          ORDER BY id FOR UPDATE`,
        [uid, ...preflightProductIds]
      );
      for (const product of lockedProducts) lockedProductsById.set(Number(product.id), product);
    }

    const [orderRows] = await conn.query('SELECT * FROM pro_commandes_fournisseurs WHERE id = ? AND user_id = ? FOR UPDATE', [req.params.id, uid]);
    const order = orderRows[0];
    if (!order) { await conn.rollback(); return res.status(404).json({ error: 'Commande fournisseur introuvable.' }); }
    const [existingReceipts] = await conn.query(
      'SELECT id, commande_id FROM pro_receptions_achats WHERE user_id = ? AND reference = ? FOR UPDATE',
      [uid, reference]
    );
    if (existingReceipts.length) {
      const existing = existingReceipts[0];
      if (Number(existing.commande_id) !== Number(order.id)) {
        await conn.rollback();
        return res.status(409).json({ error: 'Cet identifiant de réception est déjà utilisé pour une autre commande.' });
      }
      const [savedLines] = await conn.query(
        'SELECT commande_ligne_id, quantite FROM pro_receptions_achats_lignes WHERE reception_id = ? AND user_id = ? ORDER BY commande_ligne_id',
        [existing.id, uid]
      );
      const requested = normalizedLines.slice().sort((a, b) => a.ligne_id - b.ligne_id);
      const saved = savedLines.map(line => ({ ligne_id: Number(line.commande_ligne_id), quantite: Number(line.quantite) }))
        .sort((a, b) => a.ligne_id - b.ligne_id);
      const samePayload = requested.length === saved.length && requested.every((line, index) =>
        line.ligne_id === saved[index].ligne_id && Math.abs(line.quantite - saved[index].quantite) <= 0.0001
      );
      if (!samePayload) {
        await conn.rollback();
        return res.status(409).json({ error: 'Cet identifiant de réception a déjà été utilisé avec des quantités différentes.' });
      }
      await conn.rollback();
      return res.status(200).json({ reception_id: existing.id, reference, statut: order.statut, repeated: true });
    }
    if (order.statut === 'annulee' || order.statut === 'recue') {
      await conn.rollback();
      return res.status(409).json({ error: 'Commande annulée ou déjà intégralement réceptionnée.' });
    }
    const [warehouseRows] = await conn.query('SELECT id, nom FROM pro_entrepots WHERE id = ? AND user_id = ? AND actif = 1', [warehouseId, uid]);
    if (!warehouseRows.length) { await conn.rollback(); return res.status(400).json({ error: 'Entrepôt invalide.' }); }
    const [orderLines] = await conn.query('SELECT * FROM pro_commandes_fournisseurs_lignes WHERE commande_id = ? AND user_id = ? ORDER BY id FOR UPDATE', [order.id, uid]);
    const linesById = new Map(orderLines.map(line => [Number(line.id), line]));
    const itemsToReceive = [];
    for (const received of normalizedLines) {
      const line = linesById.get(received.ligne_id);
      const qty = received.quantite;
      if (!line || !Number.isFinite(qty) || qty <= 0 || qty > Number(line.quantite) - Number(line.quantite_recue) + 0.0001) {
        throw new Error('Quantité reçue invalide ou supérieure au reliquat de commande.');
      }
      if (!line.produit_id) throw new Error('La ligne "' + line.designation + '" doit être associée à un produit du catalogue avant de mettre à jour le stock.');
      const product = lockedProductsById.get(Number(line.produit_id));
      if (!product) {
        await conn.rollback();
        return res.status(409).json({ error: 'L’association produit de cette commande a changé pendant la réception. Rechargez la commande et réessayez.' });
      }
      if (product.type_catalogue === 'service') throw new Error('Un service ne peut pas être réceptionné dans le stock physique.');
      itemsToReceive.push({ line, qty });
    }

    const [receipt] = await conn.query(
      'INSERT INTO pro_receptions_achats (user_id, commande_id, entrepot_id, reference, date_reception, acteur_user_id) VALUES (?, ?, ?, ?, ?, ?)',
      [uid, order.id, warehouseId, reference, await safeDateForUser(req.body.date_reception, uid), actor(req)]
    );
    for (const { line, qty } of itemsToReceive) {
      await conn.query(
        'INSERT INTO pro_stocks_entrepots (user_id, entrepot_id, produit_id, quantite) VALUES (?, ?, ?, 0) ON DUPLICATE KEY UPDATE id = id',
        [uid, warehouseId, line.produit_id]
      );
      await conn.query('UPDATE pro_stocks_entrepots SET quantite = quantite + ? WHERE user_id = ? AND entrepot_id = ? AND produit_id = ?', [qty, uid, warehouseId, line.produit_id]);
      await conn.query('UPDATE pro_commandes_fournisseurs_lignes SET quantite_recue = quantite_recue + ? WHERE id = ? AND user_id = ?', [qty, line.id, uid]);
      await conn.query(
        'INSERT INTO pro_receptions_achats_lignes (user_id, reception_id, commande_ligne_id, produit_id, quantite, prix_unitaire) VALUES (?, ?, ?, ?, ?, ?)',
        [uid, receipt.insertId, line.id, line.produit_id, qty, line.prix_unitaire]
      );
      await conn.query(
        "INSERT INTO pro_mouvements_stock (user_id, produit_id, produit_nom, entrepot_id, entrepot_nom, type, quantite, cout_unitaire, reference, motif, acteur_user_id) VALUES (?, ?, ?, ?, ?, 'reception_achat', ?, ?, ?, ?, ?)",
        [uid, line.produit_id, line.designation, warehouseId, warehouseRows[0].nom, qty, line.prix_unitaire, reference, 'Réception ' + order.numero, actor(req)]
      );
    }
    const [[progress]] = await conn.query('SELECT SUM(quantite_recue) AS recu, SUM(quantite) AS commande FROM pro_commandes_fournisseurs_lignes WHERE commande_id = ? AND user_id = ?', [order.id, uid]);
    const status = Number(progress.recu) + 0.0001 >= Number(progress.commande) ? 'recue' : 'partiellement_recue';
    await conn.query('UPDATE pro_commandes_fournisseurs SET statut = ? WHERE id = ? AND user_id = ?', [status, order.id, uid]);
    // Ne recalculer que les produits effectivement réceptionnés : ils sont déjà
    // verrouillés dans l'ordre croissant avant la commande et ses lignes. Une mise à
    // jour de tout le catalogue pourrait reprendre un verrou sur un autre produit
    // après celui de la commande et recréer un cycle avec une association concurrente.
    const receivedProductIds = [...new Set(itemsToReceive
      .map(({ line }) => Number(line.produit_id))
      .filter(id => Number.isSafeInteger(id) && id > 0)
    )].sort((a, b) => a - b);
    if (receivedProductIds.length) {
      await conn.query(
        `UPDATE produits p
            SET p.stock = (
              SELECT COALESCE(SUM(s.quantite), 0)
                FROM pro_stocks_entrepots s
               WHERE s.user_id = p.user_id AND s.produit_id = p.id
            )
          WHERE p.user_id = ? AND p.id IN (${receivedProductIds.map(() => '?').join(',')})`,
        [uid, ...receivedProductIds]
      );
    }
    await conn.commit();
    await audit(req, 'achat.reception', 'commande_fournisseur', order.id, { reference, statut: status });
    res.status(201).json({ reception_id: receipt.insertId, reference, statut: status, repeated: false });
  } catch (err) {
    if (conn) await conn.rollback();
    if (/Quantité reçue|associée à un produit|Produit supprimé|service ne peut pas être réceptionné/.test(err.message || '')) return res.status(400).json({ error: err.message });
    next(err);
  } finally { if (conn) conn.release(); }
});

router.get('/inventory/stock', async (req, res, next) => {
  try {
    await ensureDefaultWarehouse(owner(req));
    const [rows] = await pool.query(
      `SELECT p.id AS produit_id, p.nom, p.reference, p.prix_achat, p.prix_ht, COALESCE(SUM(s.quantite),0) AS quantite, COUNT(DISTINCT s.entrepot_id) AS nb_entrepots FROM produits p LEFT JOIN pro_stocks_entrepots s ON s.produit_id = p.id AND s.user_id = p.user_id WHERE p.user_id = ? AND COALESCE(p.type_catalogue, 'non_classe') <> 'service' GROUP BY p.id ORDER BY p.nom`,
      [owner(req)]
    );
    res.json({ stocks: rows });
  } catch (err) { next(err); }
});

router.get('/inventory/movements', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      'SELECT m.*, COALESCE(m.produit_nom, p.nom) AS produit_nom, COALESCE(m.entrepot_nom, w.nom) AS entrepot_nom FROM pro_mouvements_stock m LEFT JOIN produits p ON p.id = m.produit_id AND p.user_id = m.user_id LEFT JOIN pro_entrepots w ON w.id = m.entrepot_id AND w.user_id = m.user_id WHERE m.user_id = ? ORDER BY m.created_at DESC, m.id DESC LIMIT 300',
      [owner(req)]
    );
    res.json({ mouvements: rows });
  } catch (err) { next(err); }
});

router.post('/inventory/adjustments', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req), productId = Number(req.body.produit_id), warehouseId = Number(req.body.entrepot_id) || await ensureDefaultWarehouse(uid);
    const delta = Math.round(Number(req.body.quantite) * 1000) / 1000, reason = String(req.body.motif || '').trim().slice(0, 255);
    if (!idOk(productId) || !Number.isFinite(delta) || !delta || Math.abs(delta) > 10000000 || !reason) return res.status(400).json({ error: 'Produit, quantité non nulle et motif obligatoires.' });
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [products] = await conn.query('SELECT id, nom, prix_achat, type_catalogue FROM produits WHERE id = ? AND user_id = ? FOR UPDATE', [productId, uid]);
    const [warehouses] = await conn.query('SELECT id, nom FROM pro_entrepots WHERE id = ? AND user_id = ? AND actif = 1', [warehouseId, uid]);
    if (!products.length || !warehouses.length) { await conn.rollback(); return res.status(404).json({ error: 'Produit ou entrepôt introuvable.' }); }
    if (products[0].type_catalogue === 'service') { await conn.rollback(); return res.status(409).json({ error: 'Un service ne peut pas recevoir de mouvement de stock.' }); }
    await conn.query('INSERT INTO pro_stocks_entrepots (user_id, entrepot_id, produit_id, quantite) VALUES (?, ?, ?, 0) ON DUPLICATE KEY UPDATE id = id', [uid, warehouseId, productId]);
    const [[stock]] = await conn.query('SELECT quantite FROM pro_stocks_entrepots WHERE user_id = ? AND entrepot_id = ? AND produit_id = ? FOR UPDATE', [uid, warehouseId, productId]);
    const next = Math.round((Number(stock.quantite) + delta) * 1000) / 1000;
    if (next < 0) { await conn.rollback(); return res.status(409).json({ error: 'Le stock de cet entrepôt ne peut pas devenir négatif.' }); }
    await conn.query('UPDATE pro_stocks_entrepots SET quantite = ? WHERE user_id = ? AND entrepot_id = ? AND produit_id = ?', [next, uid, warehouseId, productId]);
    await conn.query(
      "INSERT INTO pro_mouvements_stock (user_id, produit_id, produit_nom, entrepot_id, entrepot_nom, type, quantite, cout_unitaire, motif, acteur_user_id) VALUES (?, ?, ?, ?, ?, 'ajustement', ?, ?, ?, ?)",
      [uid, productId, products[0].nom, warehouseId, warehouses[0].nom, delta, products[0].prix_achat, reason, actor(req)]
    );
    await conn.query(
      'UPDATE produits p SET p.stock = (SELECT COALESCE(SUM(s.quantite),0) FROM pro_stocks_entrepots s WHERE s.user_id = p.user_id AND s.produit_id = p.id) WHERE p.id = ? AND p.user_id = ?',
      [productId, uid]
    );
    await conn.commit();
    await audit(req, 'stock.ajustement', 'produit', productId, { entrepot_id: warehouseId, variation: delta, motif: reason });
    res.json({ success: true, stock_entrepot: next });
  } catch (err) {
    if (conn) await conn.rollback();
    next(err);
  } finally { if (conn) conn.release(); }
});

router.post('/inventory/transfers', async (req, res, next) => {
  let conn;
  try {
    await ensureDefaultWarehouse(owner(req));
    const uid = owner(req), productId = Number(req.body.produit_id), fromId = Number(req.body.entrepot_source_id), toId = Number(req.body.entrepot_destination_id), qty = Math.round(Number(req.body.quantite) * 1000) / 1000;
    if (!idOk(productId) || !idOk(fromId) || !idOk(toId) || fromId === toId || !Number.isFinite(qty) || qty <= 0 || qty > 10000000) return res.status(400).json({ error: 'Produit, deux entrepôts différents et quantité positive obligatoires.' });
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [productRows] = await conn.query('SELECT id, nom, prix_achat, type_catalogue FROM produits WHERE id = ? AND user_id = ? FOR UPDATE', [productId, uid]);
    const [warehouseRows] = await conn.query('SELECT id, nom FROM pro_entrepots WHERE id IN (?, ?) AND user_id = ? AND actif = 1', [fromId, toId, uid]);
    if (!productRows.length || warehouseRows.length !== 2) { await conn.rollback(); return res.status(404).json({ error: 'Produit ou entrepôt introuvable.' }); }
    if (productRows[0].type_catalogue === 'service') { await conn.rollback(); return res.status(409).json({ error: 'Un service ne peut pas être transféré entre entrepôts.' }); }
    await conn.query('INSERT INTO pro_stocks_entrepots (user_id, entrepot_id, produit_id, quantite) VALUES (?, ?, ?, 0), (?, ?, ?, 0) ON DUPLICATE KEY UPDATE id = id', [uid, fromId, productId, uid, toId, productId]);
    const [stocks] = await conn.query('SELECT entrepot_id, quantite FROM pro_stocks_entrepots WHERE user_id = ? AND produit_id = ? AND entrepot_id IN (?, ?) FOR UPDATE', [uid, productId, fromId, toId]);
    const source = stocks.find(row => Number(row.entrepot_id) === fromId);
    if (!source || Number(source.quantite) < qty) { await conn.rollback(); return res.status(409).json({ error: 'Stock insuffisant dans l’entrepôt source.' }); }
    const reference = randomRef('TRF');
    await conn.query('UPDATE pro_stocks_entrepots SET quantite = quantite - ? WHERE user_id = ? AND entrepot_id = ? AND produit_id = ?', [qty, uid, fromId, productId]);
    await conn.query('UPDATE pro_stocks_entrepots SET quantite = quantite + ? WHERE user_id = ? AND entrepot_id = ? AND produit_id = ?', [qty, uid, toId, productId]);
    await conn.query(
      "INSERT INTO pro_mouvements_stock (user_id, produit_id, produit_nom, entrepot_id, entrepot_nom, type, quantite, cout_unitaire, reference, motif, acteur_user_id) VALUES (?, ?, ?, ?, ?, 'transfert_sortant', ?, ?, ?, ?, ?), (?, ?, ?, ?, ?, 'transfert_entrant', ?, ?, ?, ?, ?)",
      [uid, productId, productRows[0].nom, fromId, warehouseRows.find(w => Number(w.id) === fromId).nom, -qty, productRows[0].prix_achat, reference, 'Transfert vers entrepôt #' + toId, actor(req),
       uid, productId, productRows[0].nom, toId, warehouseRows.find(w => Number(w.id) === toId).nom, qty, productRows[0].prix_achat, reference, 'Transfert depuis entrepôt #' + fromId, actor(req)]
    );
    await conn.commit();
    res.json({ success: true, reference });
  } catch (err) {
    if (conn) await conn.rollback();
    next(err);
  } finally { if (conn) conn.release(); }
});

router.get('/inventory/valuation', async (req, res, next) => {
  try {
    await ensureDefaultWarehouse(owner(req));
    const [rows] = await pool.query(
      `SELECT p.id, p.nom, p.reference, p.prix_achat, COALESCE(SUM(s.quantite),0) AS quantite, COALESCE(SUM(s.quantite * p.prix_achat),0) AS valeur FROM produits p LEFT JOIN pro_stocks_entrepots s ON s.produit_id = p.id AND s.user_id = p.user_id WHERE p.user_id = ? AND COALESCE(p.type_catalogue, 'non_classe') <> 'service' GROUP BY p.id ORDER BY p.nom`,
      [owner(req)]
    );
    const total = rows.reduce((sum, row) => sum + Number(row.valeur), 0);
    const [[company]] = await pool.query('SELECT devise FROM users WHERE id = ? LIMIT 1', [owner(req)]);
    res.json({ valorisation: rows, valeur_totale: Math.round(total * 100) / 100, devise: company?.devise || 'FCFA' });
  } catch (err) { next(err); }
});

/* --------------------------- COMPTABILITE OHADA ------------------------- */
const OHADA_STARTER_ACCOUNTS = [
  ['101','Capital social',1,'credit',0],['12','Résultat net de l’exercice',1,'credit',0],
  ['21','Immobilisations corporelles',2,'debit',0],['28','Amortissements',2,'credit',0],
  ['31','Stocks de marchandises',3,'debit',0],['37','Stocks de produits',3,'debit',0],
  ['401','Fournisseurs',4,'credit',1],['411','Clients',4,'debit',1],['421','Personnel, rémunérations dues',4,'credit',1],
  ['443','État, TVA facturée',4,'credit',0],['445','État, TVA récupérable',4,'debit',0],
  ['521','Banques',5,'debit',0],['571','Caisse',5,'debit',0],
  ['601','Achats de marchandises',6,'debit',0],['604','Achats de matières et fournitures',6,'debit',0],
  ['6181','Voyages et déplacements',6,'debit',0],['622','Locations et charges locatives',6,'debit',0],['625','Primes d’assurance',6,'debit',0],['641','Rémunérations du personnel',6,'debit',0],
  ['638','Autres charges externes',6,'debit',0],['661','Charges d’intérêts',6,'debit',0],['701','Ventes de marchandises',7,'credit',0],
  ['702','Ventes de produits finis',7,'credit',0],['703','Ventes de produits intermédiaires',7,'credit',0],
  ['704','Ventes de produits résiduels',7,'credit',0],['705','Travaux facturés',7,'credit',0],
  ['706','Services vendus',7,'credit',0],['707','Produits accessoires',7,'credit',0],['758','Produits divers',7,'credit',0]
];


const ACCOUNTING_SALE_MAPPING_KEYS = Object.freeze([
  'produit', 'service', 'non_classe', 'saisie_libre', 'frais_livraison'
]);

function normalizeAccountingCategoryKey(value) {
  return String(value == null ? '' : value)
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .slice(0, 100);
}

function accountingMappingError(message, code = 'CORRESPONDANCE_COMPTABLE_MANQUANTE') {
  const error = new Error(message);
  error.status = 409;
  error.code = code;
  return error;
}

async function findAccountingCorrespondence(uid, sourceType, sourceKey, conn = pool) {
  const [rows] = await conn.query(
    'SELECT m.id, m.compte_id, m.type_source, m.cle_source, c.code, c.libelle, c.classe, c.actif FROM pro_compta_correspondances m JOIN pro_compta_comptes c ON c.id = m.compte_id AND c.user_id = m.user_id WHERE m.user_id = ? AND m.type_source = ? AND m.cle_source = ? LIMIT 1',
    [uid, sourceType, sourceKey]
  );
  return rows[0] || null;
}

async function requireAccountingCorrespondence(uid, sourceType, sourceKey, conn = pool) {
  const mapping = await findAccountingCorrespondence(uid, sourceType, sourceKey, conn);
  if (!mapping) {
    throw accountingMappingError(
      'Aucune correspondance comptable n’est configurée pour ' + sourceType + ' / ' + sourceKey + '.',
      'CORRESPONDANCE_COMPTABLE_MANQUANTE'
    );
  }
  const expectedClass = sourceType === 'vente' ? 7 : 6;
  if (Number(mapping.actif) !== 1) {
    throw accountingMappingError(
      'Le compte ' + mapping.code + ' affecté à ' + sourceKey + ' est inactif. Choisissez un compte actif.',
      'COMPTE_CORRESPONDANCE_INACTIF'
    );
  }
  if (Number(mapping.classe) !== expectedClass) {
    throw accountingMappingError(
      'Le compte affecté à ' + sourceKey + ' doit appartenir à la classe ' + expectedClass + '.',
      'CLASSE_COMPTE_CORRESPONDANCE_INVALIDE'
    );
  }
  return mapping;
}

async function requireExpenseCorrespondence(uid, category, conn = pool) {
  const key = normalizeAccountingCategoryKey(category);
  if (key) {
    const specific = await findAccountingCorrespondence(uid, 'depense', key, conn);
    if (specific) {
      if (Number(specific.actif) !== 1 || Number(specific.classe) !== 6) {
        throw accountingMappingError(
          'Le compte affecté à la catégorie « ' + key + ' » est inactif ou n’appartient plus à la classe 6.',
          'CORRESPONDANCE_DEPENSE_INVALIDE'
        );
      }
      return specific;
    }
  }
  return requireAccountingCorrespondence(uid, 'depense', '__default__', conn);
}

function amountToCents(value, field) {
  const number = Number(value || 0);
  if (!Number.isFinite(number) || number < 0 || number > 999999999999) {
    throw accountingMappingError('Montant invalide pour ' + field + '.', 'MONTANT_COMPTABLE_INVALIDE');
  }
  return BigInt(Math.round(number * 100));
}

function invoiceLineToCents(quantity, unitPrice) {
  const qty = Number(quantity), price = Number(unitPrice);
  if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price < 0) {
    throw accountingMappingError('Une ligne de facture possède une quantité ou un prix invalide.', 'LIGNE_FACTURE_INVALIDE');
  }
  const qtyHundredths = BigInt(Math.round(qty * 100));
  const priceCents = BigInt(Math.round(price * 100));
  return (qtyHundredths * priceCents + 50n) / 100n;
}

function allocateCentsProportionally(totalCents, groups) {
  const totalWeight = groups.reduce((sum, group) => sum + group.weight, 0n);
  if (totalCents === 0n) return groups.map(() => 0n);
  if (totalWeight <= 0n || totalCents < 0n || totalCents > totalWeight) {
    throw accountingMappingError('La remise ne peut pas être répartie sur les lignes de vente.', 'REMISE_FACTURE_INVALIDE');
  }
  const allocations = groups.map((group, index) => {
    const numerator = totalCents * group.weight;
    return { index, cents: numerator / totalWeight, remainder: numerator % totalWeight };
  });
  let remaining = totalCents - allocations.reduce((sum, allocation) => sum + allocation.cents, 0n);
  const order = [...allocations].sort((a, b) => {
    if (a.remainder === b.remainder) return a.index - b.index;
    return a.remainder > b.remainder ? -1 : 1;
  });
  for (const allocation of order) {
    if (remaining <= 0n) break;
    allocation.cents += 1n;
    remaining -= 1n;
  }
  if (remaining !== 0n) throw accountingMappingError('Répartition de remise incomplète.', 'REMISE_FACTURE_INVALIDE');
  return allocations.map(allocation => allocation.cents);
}

async function buildInvoiceAccountingLines(uid, invoice, conn) {
  const [invoiceRows] = await conn.query(
    'SELECT fl.id, fl.produit_id, fl.quantite, fl.prix_unitaire, p.type_catalogue FROM facture_lignes fl LEFT JOIN produits p ON p.id = fl.produit_id AND p.user_id = ? WHERE fl.facture_id = ? ORDER BY fl.id',
    [uid, invoice.id]
  );
  if (!invoiceRows.length) {
    throw accountingMappingError('La facture ne contient aucune ligne comptabilisable.', 'FACTURE_SANS_LIGNE');
  }

  const groups = new Map();
  for (const row of invoiceRows) {
    if (row.produit_id && row.type_catalogue == null) {
      throw accountingMappingError(
        'Une ligne référence un produit qui n’appartient pas à cette entreprise. Comptabilisation refusée.',
        'PRODUIT_FACTURE_NON_AUTORISE'
      );
    }
    const currentType = String(row.type_catalogue || 'non_classe');
    const sourceKey = row.produit_id
      ? (['produit', 'service'].includes(currentType) ? currentType : 'non_classe')
      : 'saisie_libre';
    const cents = invoiceLineToCents(row.quantite, row.prix_unitaire);
    // Une ligne sans montant HT n'apporte aucun produit ; elle ne doit pas forcer
    // une classification commerciale (ex. facture avec seuls frais de livraison).
    if (cents === 0n) continue;
    const mapping = await requireAccountingCorrespondence(uid, 'vente', sourceKey, conn);
    const groupKey = String(mapping.compte_id);
    const group = groups.get(groupKey) || {
      compte_id: Number(mapping.compte_id),
      code: mapping.code,
      libelle: mapping.libelle,
      weight: 0n
    };
    group.weight += cents;
    groups.set(groupKey, group);
  }

  const grouped = [...groups.values()];
  const lineSubtotal = grouped.reduce((sum, group) => sum + group.weight, 0n);
  const invoiceSubtotal = amountToCents(invoice.sous_total, 'sous-total facture');
  if (lineSubtotal !== invoiceSubtotal) {
    throw accountingMappingError(
      'Le total HT des lignes ne correspond pas au sous-total enregistré. Vérifiez la facture avant comptabilisation.',
      'SOUS_TOTAL_FACTURE_INCOHERENT'
    );
  }
  const discount = amountToCents(invoice.remise, 'remise facture');
  const shipping = amountToCents(invoice.frais_livraison, 'frais de livraison');
  const tax = amountToCents(invoice.total_tva, 'TVA facture');
  const total = amountToCents(invoice.total, 'total facture');
  if (discount > invoiceSubtotal || invoiceSubtotal - discount + shipping + tax !== total) {
    throw accountingMappingError(
      'Les totaux HT, remise, livraison, TVA et TTC de la facture sont incohérents.',
      'TOTAUX_FACTURE_INCOHERENTS'
    );
  }

  if (total === 0n) {
    throw accountingMappingError(
      'Cette facture a un total nul ; une écriture automatique équilibrée ne peut pas être créée avec les correspondances actuelles. Vérifiez la remise et les frais avant validation comptable.',
      'FACTURE_TOTAL_NUL'
    );
  }
  const allocations = allocateCentsProportionally(discount, grouped);
  const lines = [{
    code: '411',
    libelle: 'Client ' + invoice.numero,
    debit: Number(total) / 100,
    credit: 0,
    facture_id: invoice.id
  }];
  for (let index = 0; index < grouped.length; index++) {
    const netCents = grouped[index].weight - allocations[index];
    if (netCents <= 0n) continue;
    lines.push({
      code: grouped[index].code,
      libelle: 'Vente ' + grouped[index].libelle + ' — facture ' + invoice.numero,
      debit: 0,
      credit: Number(netCents) / 100,
      facture_id: invoice.id
    });
  }
  if (tax > 0n) {
    lines.push({
      code: '443',
      libelle: 'TVA facture ' + invoice.numero,
      debit: 0,
      credit: Number(tax) / 100,
      facture_id: invoice.id
    });
  }
  if (shipping > 0n) {
    const shippingMapping = await requireAccountingCorrespondence(uid, 'vente', 'frais_livraison', conn);
    lines.push({
      code: shippingMapping.code,
      libelle: 'Frais de livraison facture ' + invoice.numero,
      debit: 0,
      credit: Number(shipping) / 100,
      facture_id: invoice.id
    });
  }
  return lines;
}

async function ensureAccountingDefaults(uid, conn = pool) {
  for (const [code, label, classe, nature, lettrable] of OHADA_STARTER_ACCOUNTS) {
    await conn.query(
      'INSERT IGNORE INTO pro_compta_comptes (user_id, code, libelle, classe, nature, lettrable) VALUES (?, ?, ?, ?, ?, ?)',
      [uid, code, label, classe, nature, lettrable]
    );
  }
  const journals = [['VE','Ventes','vente'],['AC','Achats','achat'],['BQ','Banque','banque'],['CA','Caisse','caisse'],['OD','Opérations diverses','od']];
  for (const [code, label, type] of journals) {
    await conn.query('INSERT IGNORE INTO pro_compta_journaux (user_id, code, libelle, type) VALUES (?, ?, ?, ?)', [uid, code, label, type]);
  }

  // Correspondances initiales compatibles avec le comportement historique.
  // INSERT IGNORE ne remplace jamais les choix personnalisés de l'entreprise.
  const defaultMappings = [
    ['vente', 'produit', '701'],
    ['vente', 'service', '706'],
    ['vente', 'frais_livraison', '707'],
    ['depense', '__default__', '638']
  ];
  for (const [sourceType, sourceKey, accountCode] of defaultMappings) {
    const account = await accountId(uid, accountCode, conn);
    await conn.query(
      'INSERT IGNORE INTO pro_compta_correspondances (user_id, type_source, cle_source, compte_id) VALUES (?, ?, ?, ?)',
      [uid, sourceType, sourceKey, account]
    );
  }
}

async function accountId(uid, code, conn = pool) {
  const [rows] = await conn.query('SELECT id FROM pro_compta_comptes WHERE user_id = ? AND code = ? AND actif = 1 LIMIT 1', [uid, code]);
  if (!rows.length) throw new Error('Compte comptable ' + code + ' introuvable.');
  return Number(rows[0].id);
}

async function journalId(uid, code, conn = pool) {
  const [rows] = await conn.query('SELECT id FROM pro_compta_journaux WHERE user_id = ? AND code = ? AND actif = 1 LIMIT 1', [uid, code]);
  if (!rows.length) throw new Error('Journal ' + code + ' introuvable.');
  return Number(rows[0].id);
}

async function postSystemEntry(uid, actorId, sourceType, sourceId, date, label, journalCode, lines, existingConnection = null) {
  const ownsConnection = !existingConnection;
  const conn = existingConnection || await pool.getConnection();
  try {
    await ensureAccountingDefaults(uid, conn);
    if (ownsConnection) await conn.beginTransaction();

    if (sourceType === 'facture') {
      // Verrou commun avec DELETE /factures/:id : aucun posting ne peut se créer
      // après une vérification d'absence d'historique suivie d'une suppression.
      const [invoiceRows] = await conn.query(
        "SELECT id FROM factures WHERE id = ? AND user_id = ? AND type = 'facture' AND statut <> 'annulee' FOR UPDATE",
        [sourceId, uid]
      );
      if (!invoiceRows.length) {
        const err = new Error('Facture introuvable, supprimée ou annulée.');
        err.code = 'FACTURE_NON_COMPTABILISABLE';
        throw err;
      }
    }
    if (sourceType === 'depense') {
      // Verrou commun avec PUT/DELETE /depenses et contrôle de cohérence de la source.
      const [expenseRows] = await conn.query(
        'SELECT id, montant, date_depense, libelle, categorie FROM depenses WHERE id = ? AND user_id = ? FOR UPDATE',
        [sourceId, uid]
      );
      const expense = expenseRows[0];
      if (!expense) {
        const err = new Error('Dépense introuvable ou supprimée.');
        err.code = 'DEPENSE_NON_COMPTABILISABLE';
        throw err;
      }
      const expectedAmount = Number(expense.montant);
      const debitAmount = lines.reduce((sum, line) => sum + Number(line.debit || 0), 0);
      const creditAmount = lines.reduce((sum, line) => sum + Number(line.credit || 0), 0);
      const expectedLabel = expense.categorie || expense.libelle;
      if (Math.abs(debitAmount - expectedAmount) > 0.01 ||
          Math.abs(creditAmount - expectedAmount) > 0.01 ||
          String(date).slice(0, 10) !== String(expense.date_depense).slice(0, 10) ||
          label !== 'Dépense ' + expense.libelle ||
          lines[0]?.libelle !== expectedLabel) {
        const err = new Error('La dépense a été modifiée avant sa comptabilisation; relancez la comptabilisation.');
        err.code = 'DEPENSE_MODIFIEE';
        throw err;
      }
    }

    const [existing] = await conn.query(
      'SELECT id, numero FROM pro_compta_ecritures WHERE user_id = ? AND source_type = ? AND source_id = ? LIMIT 1 FOR UPDATE',
      [uid, sourceType, sourceId]
    );
    if (existing.length) {
      if (ownsConnection) await conn.commit();
      return { id: existing[0].id, numero: existing[0].numero, duplicate: true };
    }

    const journal = await journalId(uid, journalCode, conn);
    let debit = 0, credit = 0;
    for (const line of lines) {
      if (line.debit < 0 || line.credit < 0 || (line.debit > 0 && line.credit > 0) || (!line.debit && !line.credit)) {
        throw new Error('Ligne comptable invalide.');
      }
      debit += line.debit;
      credit += line.credit;
    }
    debit = Math.round(debit * 100) / 100;
    credit = Math.round(credit * 100) / 100;
    if (Math.abs(debit - credit) > 0.01) throw new Error('Écriture déséquilibrée.');

    const numero = randomRef('ECR');
    const [entry] = await conn.query(
      "INSERT INTO pro_compta_ecritures (user_id, journal_id, numero, date_ecriture, reference, libelle, source_type, source_id, statut, total_debit, total_credit, acteur_user_id, validee_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'validee', ?, ?, ?, NOW())",
      [uid, journal, numero, date, String(sourceId), label.slice(0,255), sourceType, sourceId, debit, credit, actorId]
    );
    for (const line of lines) {
      const account = await accountId(uid, line.code, conn);
      await conn.query(
        'INSERT INTO pro_compta_lignes (user_id, ecriture_id, compte_id, libelle, debit, credit, tiers, facture_id, paiement_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [uid, entry.insertId, account, line.libelle || label, line.debit || 0, line.credit || 0, line.tiers || null, line.facture_id || null, line.paiement_id || null]
      );
    }
    if (ownsConnection) await conn.commit();
    return { id: entry.insertId, numero, duplicate: false };
  } catch (err) {
    if (ownsConnection) await conn.rollback().catch(() => {});
    if (err.code === 'ER_DUP_ENTRY') {
      const lookup = ownsConnection ? pool : conn;
      const [rows] = await lookup.query(
        'SELECT id, numero FROM pro_compta_ecritures WHERE user_id = ? AND source_type = ? AND source_id = ? LIMIT 1',
        [uid, sourceType, sourceId]
      );
      if (rows.length) return { id: rows[0].id, numero: rows[0].numero, duplicate: true };
    }
    throw err;
  } finally {
    if (ownsConnection) conn.release();
  }
}

router.get('/accounting/config', async (req, res, next) => {
  try {
    await ensureAccountingDefaults(owner(req));
    const [accountsResult, journalsResult] = await Promise.all([
      pool.query('SELECT id, code, libelle, classe, nature, lettrable, actif FROM pro_compta_comptes WHERE user_id = ? ORDER BY code', [owner(req)]),
      pool.query('SELECT id, code, libelle, type, actif FROM pro_compta_journaux WHERE user_id = ? ORDER BY code', [owner(req)])
    ]);
    res.json({ comptes: accountsResult[0], journaux: journalsResult[0], standard: 'SYSCOHADA — plan de démarrage à valider avec un expert-comptable local' });
  } catch (err) { next(err); }
});


router.get('/accounting/mappings', async (req, res, next) => {
  try {
    const uid = owner(req);
    await ensureAccountingDefaults(uid);
    const [mappingRows, categoryRows] = await Promise.all([
      pool.query(
        'SELECT m.type_source, m.cle_source, m.compte_id, c.code, c.libelle, c.classe, c.actif FROM pro_compta_correspondances m JOIN pro_compta_comptes c ON c.id = m.compte_id AND c.user_id = m.user_id WHERE m.user_id = ? ORDER BY m.type_source, m.cle_source',
        [uid]
      ),
      pool.query(
        "SELECT DISTINCT TRIM(categorie) AS categorie FROM depenses WHERE user_id = ? AND categorie IS NOT NULL AND TRIM(categorie) <> '' ORDER BY categorie",
        [uid]
      )
    ]);
    const mappings = mappingRows[0];
    const fallback = mappings.find(row => row.type_source === 'depense' && row.cle_source === '__default__');
    const categories = categoryRows[0].map(row => {
      const key = normalizeAccountingCategoryKey(row.categorie);
      const specific = mappings.find(mapping => mapping.type_source === 'depense' && mapping.cle_source === key);
      const effective = specific || fallback || null;
      return {
        categorie: row.categorie,
        cle_source: key,
        personnalisee: Boolean(specific),
        compte_id: effective?.compte_id ?? null,
        code: effective?.code ?? null,
        libelle: effective?.libelle ?? null
      };
    });
    res.json({ correspondances: mappings, categories_depenses: categories });
  } catch (err) { next(err); }
});

router.put('/accounting/mappings', async (req, res, next) => {
  try {
    const uid = owner(req);
    const sourceType = String(req.body.type_source || '').trim().toLowerCase();
    const rawKey = String(req.body.cle_source ?? '');
    let sourceKey;
    if (sourceType === 'vente') {
      sourceKey = rawKey.trim().toLowerCase();
      if (!ACCOUNTING_SALE_MAPPING_KEYS.includes(sourceKey)) {
        return res.status(400).json({ error: 'Type de vente invalide.', code: 'TYPE_CORRESPONDANCE_INVALIDE' });
      }
    } else if (sourceType === 'depense') {
      const normalizedCategory = String(rawKey).normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
      if (rawKey === '__default__') {
        sourceKey = '__default__';
      } else if (!normalizedCategory || normalizedCategory.length > 100) {
        return res.status(400).json({ error: 'Indiquez une catégorie de dépense valide (100 caractères maximum).', code: 'CATEGORIE_CORRESPONDANCE_INVALIDE' });
      } else {
        sourceKey = normalizedCategory;
      }
    } else {
      return res.status(400).json({ error: 'La source doit être vente ou dépense.', code: 'SOURCE_CORRESPONDANCE_INVALIDE' });
    }

    const accountIdValue = Number(req.body.compte_id);
    if (!idOk(accountIdValue)) return res.status(400).json({ error: 'Compte comptable invalide.' });
    const expectedClass = sourceType === 'vente' ? 7 : 6;
    const [accountRows] = await pool.query(
      'SELECT id, code, libelle, classe FROM pro_compta_comptes WHERE id = ? AND user_id = ? AND actif = 1 LIMIT 1',
      [accountIdValue, uid]
    );
    const account = accountRows[0];
    if (!account) return res.status(404).json({ error: 'Compte actif introuvable dans cette entreprise.' });
    if (Number(account.classe) !== expectedClass) {
      return res.status(400).json({
        error: 'Une vente doit être affectée à un compte de classe 7 et une dépense à un compte de classe 6.',
        code: 'CLASSE_COMPTE_CORRESPONDANCE_INVALIDE'
      });
    }

    await pool.query(
      'INSERT INTO pro_compta_correspondances (user_id, type_source, cle_source, compte_id) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE compte_id = VALUES(compte_id)',
      [uid, sourceType, sourceKey, accountIdValue]
    );
    await audit(req, 'comptabilite.correspondance_modifiee', 'compte', accountIdValue, {
      type_source: sourceType,
      cle_source: sourceKey,
      code_compte: account.code
    });
    res.json({ success: true, correspondance: { type_source: sourceType, cle_source: sourceKey, compte_id: account.id, code: account.code, libelle: account.libelle } });
  } catch (err) { next(err); }
});

router.post('/accounting/accounts', async (req, res, next) => {
  try {
    const code = String(req.body.code || '').trim().slice(0,20), libelle = String(req.body.libelle || '').trim().slice(0,190);
    const classe = Number(req.body.classe), nature = String(req.body.nature || 'debit');
    if (!/^\d{1,8}$/.test(code) || !libelle || !Number.isInteger(classe) || classe < 1 || classe > 8 || !['debit','credit'].includes(nature)) return res.status(400).json({ error: 'Code, libellé, classe 1 à 8 et nature débit/crédit requis.' });
    const [result] = await pool.query('INSERT INTO pro_compta_comptes (user_id, code, libelle, classe, nature, lettrable) VALUES (?, ?, ?, ?, ?, ?)', [owner(req), code, libelle, classe, nature, req.body.lettrable ? 1 : 0]);
    res.status(201).json({ id: result.insertId, code, libelle });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Ce numéro de compte existe déjà.' });
    next(err);
  }
});

router.post('/accounting/entries', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req), lines = Array.isArray(req.body.lignes) ? req.body.lignes : [];
    const label = String(req.body.libelle || '').trim().slice(0,255);
    const date = optionalIsoDate(req.body.date_ecriture);
    if (!idOk(req.body.journal_id) || !label || date === undefined || !date || lines.length < 2 || lines.length > 100) return res.status(400).json({ error: 'Journal, date, libellé et au moins deux lignes sont obligatoires.' });
    let debit = 0, credit = 0;
    const clean = [];
    for (const line of lines) {
      const account = Number(line.compte_id);
      const d = Math.round(Number(line.debit || 0) * 100) / 100;
      const c = Math.round(Number(line.credit || 0) * 100) / 100;
      if (!idOk(account) || !Number.isFinite(d) || !Number.isFinite(c) || d < 0 || c < 0 || (d > 0 && c > 0) || (d === 0 && c === 0)) return res.status(400).json({ error: 'Chaque ligne doit avoir un compte et un seul montant débit ou crédit positif (au centime).' });
      debit += d; credit += c;
      clean.push({ account, d, c, label: String(line.libelle || label).slice(0,255), tiers: optionalText(line.tiers,190) });
    }
    debit = Math.round(debit * 100) / 100; credit = Math.round(credit * 100) / 100;
    if (Math.abs(debit - credit) > 0.01) return res.status(400).json({ error: 'Écriture déséquilibrée : total débit et crédit doivent être identiques.' });
    conn = await pool.getConnection();
    await conn.beginTransaction();
    // Les écritures manuelles sont elles aussi un historique qui fige la devise.
    const [[account]] = await conn.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [uid]);
    if (!account) { await conn.rollback(); return res.status(404).json({ error: 'Entreprise introuvable.' }); }
    const [journalRows] = await conn.query('SELECT id FROM pro_compta_journaux WHERE id = ? AND user_id = ? AND actif = 1', [req.body.journal_id, uid]);
    if (!journalRows.length) { await conn.rollback(); return res.status(400).json({ error: 'Journal invalide.' }); }
    const ids = [...new Set(clean.map(line => line.account))];
    const [accounts] = await conn.query(`SELECT id FROM pro_compta_comptes WHERE user_id = ? AND actif = 1 AND id IN (${ids.map(() => '?').join(',')})`, [uid, ...ids]);
    if (accounts.length !== ids.length) { await conn.rollback(); return res.status(400).json({ error: 'Un compte comptable ne appartient pas à cette entreprise ou est inactif.' }); }
    const numero = randomRef('ECR');
    const [entry] = await conn.query(
      "INSERT INTO pro_compta_ecritures (user_id, journal_id, numero, date_ecriture, reference, libelle, statut, total_debit, total_credit, acteur_user_id, validee_le) VALUES (?, ?, ?, ?, ?, ?, 'validee', ?, ?, ?, NOW())",
      [uid, req.body.journal_id, numero, date, optionalText(req.body.reference,120), label, debit, credit, actor(req)]
    );
    for (const line of clean) {
      await conn.query('INSERT INTO pro_compta_lignes (user_id, ecriture_id, compte_id, libelle, debit, credit, tiers) VALUES (?, ?, ?, ?, ?, ?, ?)', [uid, entry.insertId, line.account, line.label, line.d, line.c, line.tiers]);
    }
    await conn.commit();
    await audit(req, 'comptabilite.ecriture_validee', 'ecriture', entry.insertId, { numero, debit, credit });
    res.status(201).json({ id: entry.insertId, numero, statut: 'validee', total_debit: debit, total_credit: credit });
  } catch (err) {
    if (conn) await conn.rollback();
    next(err);
  } finally { if (conn) conn.release(); }
});

router.get('/accounting/entries', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      'SELECT e.id, e.numero, e.date_ecriture, e.reference, e.libelle, e.total_debit, e.total_credit, j.code AS journal_code, j.libelle AS journal_libelle FROM pro_compta_ecritures e JOIN pro_compta_journaux j ON j.id = e.journal_id AND j.user_id = e.user_id WHERE e.user_id = ? AND e.statut = \'validee\' ORDER BY e.date_ecriture DESC, e.id DESC LIMIT 200',
      [owner(req)]
    );
    res.json({ ecritures: rows });
  } catch (err) { next(err); }
});

router.get('/accounting/trial-balance', async (req, res, next) => {
  try {
    await ensureAccountingDefaults(owner(req));
    const from = optionalIsoDate(req.query.from), to = optionalIsoDate(req.query.to);
    if (from === undefined || to === undefined) return res.status(400).json({ error: 'Période invalide.' });
    let filters = ' AND e.statut = ?'; const params = [owner(req), 'validee'];
    if (from) { filters += ' AND e.date_ecriture >= ?'; params.push(from); }
    if (to) { filters += ' AND e.date_ecriture <= ?'; params.push(to); }
    const [rows] = await pool.query(
      `SELECT c.id, c.code, c.libelle, c.classe,
        COALESCE(SUM(CASE WHEN e.id IS NOT NULL THEN l.debit ELSE 0 END),0) AS total_debit,
        COALESCE(SUM(CASE WHEN e.id IS NOT NULL THEN l.credit ELSE 0 END),0) AS total_credit,
        COALESCE(SUM(CASE WHEN e.id IS NOT NULL THEN l.debit-l.credit ELSE 0 END),0) AS solde
       FROM pro_compta_comptes c
       LEFT JOIN pro_compta_lignes l ON l.compte_id = c.id AND l.user_id = c.user_id
       LEFT JOIN pro_compta_ecritures e ON e.id = l.ecriture_id AND e.user_id = c.user_id ${filters}
       WHERE c.user_id = ? GROUP BY c.id ORDER BY c.code`,
      [...params.slice(1), owner(req)]
    );
    const totalDebit = rows.reduce((sum,row)=>sum+Number(row.total_debit),0);
    const totalCredit = rows.reduce((sum,row)=>sum+Number(row.total_credit),0);
    res.json({ balance: rows, total_debit: totalDebit, total_credit: totalCredit, equilibree: Math.abs(totalDebit-totalCredit) <= 0.01, periode: { from: from || null, to: to || null } });
  } catch (err) { next(err); }
});

router.get('/accounting/ledger', async (req, res, next) => {
  try {
    const accountIdValue = Number(req.query.compte_id);
    if (!idOk(accountIdValue)) return res.status(400).json({ error: 'compte_id obligatoire.' });
    const [accountRows] = await pool.query('SELECT id, code, libelle FROM pro_compta_comptes WHERE id = ? AND user_id = ?', [accountIdValue, owner(req)]);
    if (!accountRows.length) return res.status(404).json({ error: 'Compte introuvable.' });
    const from = optionalIsoDate(req.query.from), to = optionalIsoDate(req.query.to);
    if (from === undefined || to === undefined) return res.status(400).json({ error: 'Période invalide.' });
    const filters = [], params = [owner(req), accountIdValue];
    if (from) { filters.push('e.date_ecriture >= ?'); params.push(from); }
    if (to) { filters.push('e.date_ecriture <= ?'); params.push(to); }
    const [rows] = await pool.query(
      `SELECT e.date_ecriture, e.numero, e.reference, e.libelle AS ecriture_libelle, l.libelle, l.debit, l.credit, l.tiers FROM pro_compta_lignes l JOIN pro_compta_ecritures e ON e.id = l.ecriture_id AND e.user_id = l.user_id WHERE l.user_id = ? AND l.compte_id = ? AND e.statut = 'validee' ${filters.length ? 'AND '+filters.join(' AND ') : ''} ORDER BY e.date_ecriture, e.id, l.id`,
      params
    );
    let running = 0;
    const entries = rows.map(row => { running += Number(row.debit) - Number(row.credit); return { ...row, solde_progressif: Math.round(running*100)/100 }; });
    res.json({ compte: accountRows[0], ecritures: entries, solde_periode: Math.round(running*100)/100 });
  } catch (err) { next(err); }
});

router.post('/accounting/post-invoice/:id', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req);
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [rows] = await conn.query(
      "SELECT * FROM factures WHERE id = ? AND user_id = ? AND type = 'facture' AND statut <> 'annulee' FOR UPDATE",
      [req.params.id, uid]
    );
    const invoice = rows[0];
    if (!invoice) {
      await conn.rollback();
      return res.status(404).json({ error: 'Facture non trouvée ou annulée.' });
    }

    // Une écriture validée doit rester idempotente même si une correspondance a
    // été modifiée ou si son compte est ensuite désactivé. Ne pas recalculer la pièce.
    const [existingEntries] = await conn.query(
      "SELECT id, numero FROM pro_compta_ecritures WHERE user_id = ? AND source_type = 'facture' AND source_id = ? LIMIT 1 FOR UPDATE",
      [uid, invoice.id]
    );
    if (existingEntries.length) {
      await conn.commit();
      return res.status(200).json({
        id: existingEntries[0].id,
        numero: existingEntries[0].numero,
        duplicate: true
      });
    }

    await ensureAccountingDefaults(uid, conn);
    const lines = await buildInvoiceAccountingLines(uid, invoice, conn);
    const result = await postSystemEntry(
      uid,
      actor(req),
      'facture',
      invoice.id,
      invoice.date_emission,
      'Comptabilisation facture ' + invoice.numero,
      'VE',
      lines,
      conn
    );
    await conn.commit();
    res.status(result.duplicate ? 200 : 201).json(result);
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    if (err.code === 'FACTURE_NON_COMPTABILISABLE') return res.status(409).json({ error: 'La facture a été supprimée ou annulée avant sa comptabilisation.' });
    if (err.status === 409 && err.code) return res.status(409).json({ error: err.message, code: err.code });
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

router.post('/accounting/post-payment/:id', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req);
    // Le même verrou paiement est utilisé par le traitement des remboursements :
    // les deux opérations ne peuvent pas créer des écritures concurrentes divergentes.
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [rows] = await conn.query(
      'SELECT * FROM paiements WHERE id = ? AND user_id = ? FOR UPDATE',
      [req.params.id, uid]
    );
    const payment = rows[0];
    if (!payment) {
      await conn.rollback();
      return res.status(404).json({ error: 'Paiement introuvable.' });
    }
    // Lire le numéro de facture sans verrouiller celle-ci : le traitement du
    // remboursement suit le même ordre de verrous (paiement, puis facture).
    const [invoiceRows] = await conn.query(
      'SELECT numero FROM factures WHERE id = ? AND user_id = ? LIMIT 1',
      [payment.facture_id, uid]
    );
    if (!invoiceRows.length) {
      await conn.rollback();
      return res.status(404).json({ error: 'Facture du paiement introuvable.' });
    }
    const invoiceNumber = invoiceRows[0].numero;
    const treasuryAccount = paymentTreasuryAccount(payment.methode);
    if (!treasuryAccount) {
      await conn.rollback();
      return res.status(409).json({
        error: 'La méthode de paiement ne permet pas de déterminer le compte de trésorerie.',
        code: 'METHODE_PAIEMENT_NON_RECONNUE'
      });
    }
    const bank = treasuryAccount === '521';
    const result = await postSystemEntry(
      uid,
      actor(req),
      'paiement',
      payment.id,
      String(payment.date_paiement).slice(0, 10),
      'Encaissement facture ' + invoiceNumber,
      bank ? 'BQ' : 'CA',
      [
        { code: bank ? '521' : '571', libelle: 'Règlement ' + invoiceNumber, debit: Number(payment.montant), credit: 0, paiement_id: payment.id },
        { code: '411', libelle: 'Lettrage client ' + invoiceNumber, debit: 0, credit: Number(payment.montant), paiement_id: payment.id }
      ],
      conn
    );
    await conn.commit();
    res.status(result.duplicate ? 200 : 201).json(result);
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

router.post('/accounting/post-expense/:id', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req);
    conn = await pool.getConnection();
    await conn.beginTransaction();
    // Le verrou commun avec PUT/DELETE empêche une modification concurrente
    // entre la lecture du mode de règlement et la création de l'écriture.
    const [rows] = await conn.query(
      'SELECT * FROM depenses WHERE id = ? AND user_id = ? FOR UPDATE',
      [req.params.id, uid]
    );
    const expense = rows[0];
    if (!expense) {
      await conn.rollback();
      return res.status(404).json({ error: 'Dépense introuvable.' });
    }

    // Une écriture déjà validée n'est jamais recalculée selon une correspondance
    // modifiée ou un compte devenu inactif : le rejeu renvoie l'écriture d'origine.
    const [existingEntries] = await conn.query(
      "SELECT id, numero FROM pro_compta_ecritures WHERE user_id = ? AND source_type = 'depense' AND source_id = ? LIMIT 1 FOR UPDATE",
      [uid, expense.id]
    );
    if (existingEntries.length) {
      await conn.commit();
      return res.status(200).json({
        id: existingEntries[0].id,
        numero: existingEntries[0].numero,
        duplicate: true
      });
    }

    const amount = Number(expense.montant);
    if (!Number.isFinite(amount) || amount <= 0) {
      await conn.rollback();
      return res.status(409).json({ error: 'Le montant de la dépense doit être positif avant comptabilisation.' });
    }
    await ensureAccountingDefaults(uid, conn);
    const expenseMapping = await requireExpenseCorrespondence(uid, expense.categorie, conn);
    const bank = expense.mode_reglement === 'banque';
    const result = await postSystemEntry(
      uid,
      actor(req),
      'depense',
      expense.id,
      expense.date_depense,
      'Dépense ' + expense.libelle,
      bank ? 'BQ' : 'CA',
      [
        { code: expenseMapping.code, libelle: expense.categorie || expense.libelle, debit: amount, credit: 0 },
        { code: bank ? '521' : '571', libelle: bank ? 'Règlement bancaire dépense' : 'Règlement caisse dépense', debit: 0, credit: amount }
      ],
      conn
    );
    await conn.commit();
    res.status(result.duplicate ? 200 : 201).json(result);
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    if (err.code === 'DEPENSE_NON_COMPTABILISABLE') return res.status(404).json({ error: 'Dépense supprimée avant comptabilisation.' });
    if (err.code === 'DEPENSE_MODIFIEE') return res.status(409).json({ error: 'La dépense a changé; actualisez puis relancez la comptabilisation.' });
    if (err.status === 409 && err.code) return res.status(409).json({ error: err.message, code: err.code });
    next(err);
  } finally {
    if (conn) conn.release();
  }
});


/* ----------------------- PORTAIL CLIENT & CRM -------------------------- */
function htmlEscape(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

router.get('/clients/:id/portal', async (req, res, next) => {
  try {
    const uid = owner(req);
    const [clients] = await pool.query('SELECT id, nom, email FROM clients WHERE id = ? AND user_id = ?', [req.params.id, uid]);
    if (!clients.length) return res.status(404).json({ error: 'Client introuvable.' });
    const [rows] = await pool.query(
      'SELECT id, expires_at, last_access_at, created_at FROM pro_customer_portal_access WHERE user_id = ? AND client_id = ? AND revoked_at IS NULL AND expires_at > NOW() ORDER BY created_at DESC LIMIT 1',
      [uid, req.params.id]
    );
    res.json({ client: clients[0], portail_actif: !!rows.length, acces: rows[0] || null });
  } catch (err) { next(err); }
});

router.post('/clients/:id/portal', async (req, res, next) => {
  const conn = await pool.getConnection();
  try {
    const uid = owner(req);
    await conn.beginTransaction();
    const [clients] = await conn.query('SELECT id, nom, email FROM clients WHERE id = ? AND user_id = ? FOR UPDATE', [req.params.id, uid]);
    const client = clients[0];
    if (!client) { await conn.rollback(); return res.status(404).json({ error: 'Client introuvable.' }); }
    if (!client.email) { await conn.rollback(); return res.status(400).json({ error: 'Ajoutez une adresse email au client avant de lui envoyer son portail.' }); }
    const baseUrl = String(process.env.APP_URL || '').replace(/\/$/, '');
    if (!baseUrl || !/^https:\/\//i.test(baseUrl)) {
      if (process.env.NODE_ENV === 'production') {
        await conn.rollback();
        return res.status(503).json({ error: 'APP_URL doit être une URL HTTPS publique avant de partager un portail client.' });
      }
    }
    const token = crypto.randomBytes(32).toString('hex');
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const expiresAt = new Date(Date.now() + 30 * 86400000);
    await conn.query(
      'UPDATE pro_customer_portal_access SET revoked_at = NOW() WHERE user_id = ? AND client_id = ? AND revoked_at IS NULL',
      [uid, client.id]
    );
    const [created] = await conn.query(
      'INSERT INTO pro_customer_portal_access (user_id, client_id, token_hash, expires_at) VALUES (?, ?, ?, ?)',
      [uid, client.id, hash, expiresAt]
    );
    const [[company]] = await conn.query('SELECT entreprise_nom FROM users WHERE id = ?', [uid]);
    await conn.commit();

    const url = baseUrl + '/portail-client.html#token=' + token;
    // Ne jamais écrire le lien secret dans les logs quand le SMTP est absent.
    // Le lien est remis à l'utilisateur uniquement dans la réponse HTTP (une seule fois).
    const smtpReady = isSmtpConfigured();
    let mail = { sent: false };
    let mailFailure = false;
    if (smtpReady) {
      try {
        mail = await sendMail({
          to: client.email,
          subject: 'Votre espace client sécurisé — ' + (company.entreprise_nom || 'SamaFacture Pro'),
          text: 'Bonjour ' + client.nom + ',\\n\\nVotre entreprise ' + (company.entreprise_nom || '') +
            ' vous donne accès à un espace sécurisé pour consulter vos factures, devis et paiements :\\n' +
            url + '\\n\\nCe lien est personnel, valable 30 jours et peut être révoqué par l’entreprise. Ne le transférez pas.\\n',
          html: '<p>Bonjour ' + htmlEscape(client.nom) + ',</p><p>Votre espace client sécurisé est prêt.</p><p><a href="' +
            htmlEscape(url) + '">Consulter mes factures et devis</a></p><p>Ce lien est personnel, valable 30 jours et révocable.</p>'
        });
      } catch (mailError) {
        mailFailure = true;
        console.warn('Invitation portail client non envoyée :', mailError.message);
      }
    }
    await audit(req, 'portail.client_invite', 'client', client.id, { access_id: created.insertId, email: client.email });
    res.status(201).json({
      success: true, email: client.email, sent: !!mail.sent, url,
      expires_at: expiresAt.toISOString(),
      warning: mail.sent ? 'Invitation envoyée. Le lien ne sera plus réaffiché.' : (mailFailure ? 'L’envoi email a échoué. Le lien est affiché une seule fois pour copie manuelle.' : (!smtpReady ? 'SMTP non configuré : lien affiché une seule fois pour copie manuelle.' : 'L’envoi email n’a pas été confirmé. Le lien est affiché une seule fois pour copie manuelle.'))
    });
  } catch (err) {
    try { await conn.rollback(); } catch (_) {}
    next(err);
  } finally { conn.release(); }
});

router.delete('/clients/:id/portal', async (req, res, next) => {
  try {
    const uid = owner(req);
    const [result] = await pool.query(
      'UPDATE pro_customer_portal_access SET revoked_at = NOW() WHERE user_id = ? AND client_id = ? AND revoked_at IS NULL',
      [uid, req.params.id]
    );
    await audit(req, 'portail.client_revoque', 'client', req.params.id, { acces_revoques: result.affectedRows });
    res.json({ success: true, acces_revoques: result.affectedRows });
  } catch (err) { next(err); }
});

router.get('/crm/overview', async (req, res, next) => {
  try {
    const uid = owner(req);
    const [[stats]] = await pool.query(
      `SELECT COUNT(*) AS total_activites,
        SUM(CASE WHEN statut = 'a_faire' THEN 1 ELSE 0 END) AS taches_ouvertes,
        SUM(CASE WHEN statut = 'a_faire' AND due_at IS NOT NULL AND due_at < NOW() THEN 1 ELSE 0 END) AS taches_en_retard
       FROM pro_crm_activities WHERE user_id = ?`,
      [uid]
    );
    const [upcoming] = await pool.query(
      `SELECT a.id, a.client_id, c.nom AS client_nom, a.type, a.titre, a.due_at, a.statut
       FROM pro_crm_activities a JOIN clients c ON c.id = a.client_id AND c.user_id = a.user_id
       WHERE a.user_id = ? AND a.statut = 'a_faire'
       ORDER BY a.due_at IS NULL, a.due_at ASC, a.id DESC LIMIT 20`,
      [uid]
    );
    res.json({ statistiques: stats, prochaines_taches: upcoming });
  } catch (err) { next(err); }
});

router.get('/crm/activities', async (req, res, next) => {
  try {
    const uid = owner(req), params = [uid];
    let where = 'a.user_id = ?';
    if (req.query.client_id) { where += ' AND a.client_id = ?'; params.push(Number(req.query.client_id)); }
    if (req.query.statut && ['a_faire','terminee','annulee'].includes(req.query.statut)) { where += ' AND a.statut = ?'; params.push(req.query.statut); }
    const limit = Math.min(300, Math.max(1, Number(req.query.limite) || 100));
    const [rows] = await pool.query(
      `SELECT a.id, a.client_id, c.nom AS client_nom, a.acteur_user_id, a.type, a.titre,
              a.description, a.statut, a.due_at, a.completed_at, a.created_at, a.updated_at
       FROM pro_crm_activities a JOIN clients c ON c.id = a.client_id AND c.user_id = a.user_id
       WHERE ${where} ORDER BY COALESCE(a.due_at, a.created_at) DESC, a.id DESC LIMIT ?`,
      [...params, limit]
    );
    res.json({ activites: rows });
  } catch (err) { next(err); }
});

router.post('/crm/activities', async (req, res, next) => {
  try {
    const uid = owner(req), clientId = Number(req.body.client_id);
    const types = ['note','appel','reunion','email','tache','relance'];
    const type = String(req.body.type || 'note');
    const titre = String(req.body.titre || '').trim().slice(0, 190);
    const description = optionalText(req.body.description, 10000);
    const dueAt = req.body.due_at ? new Date(req.body.due_at) : null;
    if (!idOk(clientId) || !types.includes(type) || !titre || (dueAt && Number.isNaN(dueAt.getTime()))) {
      return res.status(400).json({ error: 'Client, type, titre et date de rappel valide sont requis.' });
    }
    const [clients] = await pool.query('SELECT id FROM clients WHERE id = ? AND user_id = ?', [clientId, uid]);
    if (!clients.length) return res.status(404).json({ error: 'Client introuvable dans cette entreprise.' });
    const statut = type === 'tache' || dueAt ? 'a_faire' : 'terminee';
    const [result] = await pool.query(
      'INSERT INTO pro_crm_activities (user_id, client_id, acteur_user_id, type, titre, description, statut, due_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [uid, clientId, actor(req), type, titre, description, statut, dueAt, statut === 'terminee' ? new Date() : null]
    );
    await audit(req, 'crm.activite_creee', 'client', clientId, { activite_id: result.insertId, type });
    res.status(201).json({ id: result.insertId, client_id: clientId, type, titre, statut });
  } catch (err) { next(err); }
});

router.put('/crm/activities/:id', async (req, res, next) => {
  try {
    const uid = owner(req);
    const [rows] = await pool.query('SELECT id, statut FROM pro_crm_activities WHERE id = ? AND user_id = ?', [req.params.id, uid]);
    if (!rows.length) return res.status(404).json({ error: 'Activité CRM introuvable.' });
    const current = rows[0], status = req.body.statut;
    if (status !== undefined && !['a_faire','terminee','annulee'].includes(status)) return res.status(400).json({ error: 'Statut CRM invalide.' });
    const title = req.body.titre === undefined ? null : String(req.body.titre).trim().slice(0, 190);
    if (title !== null && !title) return res.status(400).json({ error: 'Le titre ne peut pas être vide.' });
    const dueAt = req.body.due_at === undefined ? null : (req.body.due_at ? new Date(req.body.due_at) : null);
    if (dueAt && Number.isNaN(dueAt.getTime())) return res.status(400).json({ error: 'Date de rappel invalide.' });
    await pool.query(
      `UPDATE pro_crm_activities SET
       titre = COALESCE(?, titre),
       description = CASE WHEN ? = 1 THEN ? ELSE description END,
       statut = COALESCE(?, statut),
       completed_at = CASE WHEN COALESCE(?, statut) = 'terminee' THEN COALESCE(completed_at, NOW()) WHEN COALESCE(?, statut) <> 'terminee' THEN NULL ELSE completed_at END,
       due_at = CASE WHEN ? = 1 THEN ? ELSE due_at END
       WHERE id = ? AND user_id = ?`,
      [title, req.body.description !== undefined ? 1 : 0, optionalText(req.body.description,10000),
       status || null, status || null, status || null,
       req.body.due_at !== undefined ? 1 : 0, dueAt,
       req.params.id, uid]
    );
    await audit(req, 'crm.activite_modifiee', 'activite', req.params.id, { statut: status || current.statut });
    res.json({ success: true });
  } catch (err) { next(err); }
});

/* ---------------------- CONTEXTE ENTREPRISE ---------------------------- */
router.get('/company-context', async (req, res, next) => {
  try {
    const [[company]] = await pool.query(
      'SELECT devise, fuseau_horaire FROM users WHERE id = ? LIMIT 1',
      [owner(req)]
    );
    if (!company) return res.status(404).json({ error: 'Entreprise introuvable.' });
    res.set('Cache-Control', 'private, no-store');
    res.json({ devise: String(company.devise || 'FCFA').toUpperCase(), fuseau_horaire: company.fuseau_horaire || 'Africa/Dakar' });
  } catch (err) { next(err); }
});

/* ---------------------- PARAMÈTRES INTERNATIONAUX ---------------------- */
router.get('/localization', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      'SELECT pays_code, langue, locale, devise, fuseau_horaire, format_date, regime_fiscal FROM users WHERE id = ?',
      [owner(req)]
    );
    if (!rows.length) return res.status(404).json({ error: 'Entreprise introuvable.' });
    res.json({
      parametres: rows[0],
      options: { pays: SUPPORTED_COUNTRIES, langues: ['fr','en'], devises: SUPPORTED_CURRENCIES, fuseaux: SUPPORTED_TIMEZONES, formats_date: ['dd/MM/yyyy','yyyy-MM-dd','MM/dd/yyyy'], regimes_fiscaux: ['standard','simplifie','franchise','autre'] }
    });
  } catch (err) { next(err); }
});

router.put('/localization', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req);
    const body = req.body || {};
    conn = await pool.getConnection();
    await conn.beginTransaction();

    // Le changement de devise partage le verrou de compte utilisé par les
    // créations de commandes, d'achats et de factures.
    const [[company]] = await conn.query(
      'SELECT devise FROM users WHERE id = ? FOR UPDATE',
      [uid]
    );
    if (!company) {
      await conn.rollback();
      return res.status(404).json({ error: 'Entreprise introuvable.' });
    }

    const currentCurrency = String(company.devise || 'FCFA').toUpperCase();
    const country = String(body.pays_code || 'SN').toUpperCase();
    const language = String(body.langue || 'fr').toLowerCase();
    const currency = body.devise === undefined || body.devise === null || String(body.devise).trim() === ''
      ? currentCurrency
      : String(body.devise).trim().toUpperCase();
    const timezone = String(body.fuseau_horaire || 'Africa/Dakar');
    const dateFormat = String(body.format_date || 'dd/MM/yyyy');
    const taxRegime = String(body.regime_fiscal || 'standard');
    if (!SUPPORTED_COUNTRIES.includes(country) || !['fr','en'].includes(language) ||
        !SUPPORTED_CURRENCIES.includes(currency) || !SUPPORTED_TIMEZONES.includes(timezone) ||
        !['dd/MM/yyyy','yyyy-MM-dd','MM/dd/yyyy'].includes(dateFormat) ||
        !['standard','simplifie','franchise','autre'].includes(taxRegime)) {
      await conn.rollback();
      return res.status(400).json({ error: 'Un paramètre pays, langue, devise, fuseau horaire ou fiscalité est invalide.' });
    }
    const locale = language + '-' + country;

    if (currency !== currentCurrency) {
      const [[history]] = await conn.query(
        'SELECT (SELECT COUNT(*) FROM factures WHERE user_id = ?) AS factures, (SELECT COUNT(*) FROM depenses WHERE user_id = ?) AS depenses, (SELECT COUNT(*) FROM paiements WHERE user_id = ?) AS paiements, (SELECT COUNT(*) FROM pro_commandes_fournisseurs WHERE user_id = ?) AS achats, (SELECT COUNT(*) FROM pro_commandes WHERE user_id = ?) AS commandes, (SELECT COUNT(*) FROM pro_bons_livraison WHERE user_id = ?) AS livraisons, (SELECT COUNT(*) FROM pro_mouvements_stock WHERE user_id = ?) AS mouvements_stock, (SELECT COUNT(*) FROM pro_compta_ecritures WHERE user_id = ?) AS ecritures, (SELECT COUNT(*) FROM produits WHERE user_id = ?) AS produits, (SELECT COUNT(*) FROM factures_recurrentes WHERE user_id = ?) AS modeles_recurrents',
        [uid, uid, uid, uid, uid, uid, uid, uid, uid, uid]
      );
      const hasBusinessHistory = Object.values(history || {}).some(value => Number(value) > 0);
      if (hasBusinessHistory) {
        await conn.rollback();
        return res.status(409).json({
          error: 'La devise de base ne peut plus être modifiée après l’enregistrement de documents, produits tarifés, modèles récurrents ou mouvements financiers. Les anciennes écritures ne sont pas converties automatiquement.'
        });
      }
    }

    await conn.query(
      'UPDATE users SET pays_code = ?, langue = ?, locale = ?, devise = ?, fuseau_horaire = ?, format_date = ?, regime_fiscal = ? WHERE id = ?',
      [country, language, locale, currency, timezone, dateFormat, taxRegime, uid]
    );
    await conn.commit();
    await audit(req, 'entreprise.localisation_modifiee', 'entreprise', uid, { country, language, currency, timezone, dateFormat, taxRegime });
    res.json({ success: true, parametres: { pays_code: country, langue: language, locale, devise: currency, fuseau_horaire: timezone, format_date: dateFormat, regime_fiscal: taxRegime } });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
