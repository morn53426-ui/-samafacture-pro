const express = require('express');
const { pool } = require('../config/db');
const { appendAuditEvent } = require('../utils/audit-ledger');
const { requireAuth } = require('../middleware/auth');
const { resolveTenant, requirePermission } = require('../middleware/tenant');
const { positiveNumber, percentage } = require('../utils/validation');
const { computeTotals, insererLignesFacture, ajusterStockFacture, resoudreEntrepotFacture } = require('./factures');
const { reserveMonthlyInvoiceQuota } = require('../utils/invoice-quota');
const { localDateString } = require('../utils/local-date');
const { lockTenantProductIds, detachMissingProductIds } = require('../utils/product-locking');
const { enqueueEmail } = require('../email-outbox');
const { escapeHtmlEmail, sanitizeEmailHeader } = require('../utils/email-escape');
const { formatAmountWithCurrency } = require('../utils/money-format');
const { issueInvoiceAccess, buildConsultationUrl } = require('../services/invoice-access');

const router = express.Router();
function parseBooleanInput(value, fieldName, fallback) {
  if (value === undefined) return fallback;
  if (value === null) return false;
  if (value === true || value === 1) return true;
  if (value === false || value === 0) return false;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') return true;
    if (normalized === 'false' || normalized === '0' || normalized === '') return false;
  }
  throw new TypeError(fieldName + ' doit être un booléen (true/false).');
}

router.use(requireAuth, resolveTenant, requirePermission);

function parseDateOnly(value) {
  const iso = value instanceof Date
    ? value.toISOString().slice(0, 10)
    : String(value ?? '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) throw new TypeError('La date doit respecter le format AAAA-MM-JJ.');
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const normalized = new Date(Date.UTC(year, month - 1, day));
  if (year < 1000 || year > 9999 ||
      normalized.getUTCFullYear() !== year ||
      normalized.getUTCMonth() + 1 !== month ||
      normalized.getUTCDate() !== day) {
    throw new TypeError('La date de facturation est invalide.');
  }
  return { iso, year, month, day };
}

function addInterval(date, frequence, jourAncre) {
  const current = parseDateOnly(date);
  if (frequence === 'hebdomadaire') {
    const next = new Date(Date.UTC(current.year, current.month - 1, current.day + 7));
    return next.toISOString().slice(0, 10);
  }

  const anchor = Number.isInteger(Number(jourAncre)) && Number(jourAncre) >= 1 && Number(jourAncre) <= 31
    ? Number(jourAncre)
    : current.day;
  const monthIndex = current.year * 12 + current.month - 1 +
    (frequence === 'annuelle' ? 12 : 1);
  const nextYear = Math.floor(monthIndex / 12);
  const nextMonth = monthIndex % 12 + 1;
  const lastDay = new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate();
  const nextDay = Math.min(anchor, lastDay);
  return new Date(Date.UTC(nextYear, nextMonth - 1, nextDay)).toISOString().slice(0, 10);
}

/**
 * @openapi
 * /factures-recurrentes:
 *   get:
 *     summary: Liste les factures récurrentes (abonnements clients), triées par prochaine échéance
 *     tags: [Factures récurrentes]
 *     responses:
 *       200:
 *         description: Liste.
 *         content:
 *           application/json:
 *             schema: { type: object, properties: { recurrentes: { type: array, items: { $ref: '#/components/schemas/FactureRecurrente' } } } }
 */
router.get('/', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT r.*, c.nom as client_nom FROM factures_recurrentes r
       JOIN clients c ON c.id = r.client_id AND c.user_id = r.user_id
       WHERE r.user_id = ? ORDER BY r.prochaine_date ASC`,
      [req.tenantId]
    );
    res.json({ recurrentes: rows.map(r => ({ ...r, lignes: JSON.parse(r.lignes_json) })) });
  } catch (err) { next(err); }
});

/**
 * @openapi
 * /factures-recurrentes:
 *   post:
 *     summary: Crée une facture récurrente (génération automatique périodique — voir le planificateur du serveur)
 *     tags: [Factures récurrentes]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [client_id, libelle, lignes]
 *             properties:
 *               client_id: { type: integer }
 *               libelle: { type: string }
 *               frequence: { type: string, enum: [hebdomadaire, mensuelle, annuelle], default: mensuelle }
 *               prochaine_date: { type: string, format: date }
 *               remise: { type: number, default: 0 }
 *               frais_livraison: { type: number, default: 0 }
 *               mode_paiement: { type: string, nullable: true }
 *               commentaires: { type: string, nullable: true }
 *               envoi_auto_email: { type: boolean, default: false }
 *               lignes: { type: array, items: { $ref: '#/components/schemas/LigneFacture' } }
 *     responses:
 *       201: { description: "Créée.", content: { application/json: { schema: { type: object, properties: { recurrente: { $ref: '#/components/schemas/FactureRecurrente' } } } } } }
 *       400: { description: "Champs manquants ou client invalide.", content: { application/json: { schema: { $ref: '#/components/schemas/Erreur' } } } }
 */
router.post('/', async (req, res, next) => {
  let conn;
  try {
    const { client_id, libelle, frequence, prochaine_date, remise, frais_livraison, mode_paiement, commentaires, lignes, envoi_auto_email } = req.body;

    let envoiAutoEmail;
    try {
      envoiAutoEmail = parseBooleanInput(envoi_auto_email, 'envoi_auto_email', false);
    } catch (booleanErr) {
      return res.status(400).json({ error: booleanErr.message });
    }

    if (!client_id || !libelle || !Array.isArray(lignes) || lignes.length === 0) {
      return res.status(400).json({ error: 'Client, libellé et au moins une ligne sont requis.' });
    }
    const [clientRows] = await pool.query('SELECT id FROM clients WHERE id = ? AND user_id = ?', [client_id, req.tenantId]);
    if (!clientRows.length) return res.status(400).json({ error: 'Client invalide.' });

    const freqValides = ['hebdomadaire', 'mensuelle', 'annuelle'];
    if (frequence !== undefined && !freqValides.includes(frequence)) {
      return res.status(400).json({ error: 'Fréquence de facturation invalide.' });
    }
    const freq = frequence || 'mensuelle';

    let prochaineDate;
    try {
      let premiereDate = prochaine_date;
      if (!premiereDate) {
        const [[company]] = await pool.query(
          'SELECT fuseau_horaire FROM users WHERE id = ?',
          [req.tenantId]
        );
        premiereDate = localDateString(company?.fuseau_horaire || 'Africa/Dakar');
      }
      prochaineDate = parseDateOnly(premiereDate).iso;
    } catch (dateErr) {
      return res.status(400).json({ error: dateErr.message });
    }
    const jourAncre = parseDateOnly(prochaineDate).day;

    if (lignes.some(ligne => !ligne || typeof ligne !== 'object' || Array.isArray(ligne))) {
      return res.status(400).json({ error: 'Chaque ligne doit être un objet de facture valide.' });
    }

    // Comme pour la création manuelle, ne conserver le lien catalogue que si le produit
    // appartient bien à l'entreprise courante. Les lignes libres restent facturables.
    const requestedProductIds = [...new Set(lignes
      .map(ligne => Number(ligne.produit_id))
      .filter(id => Number.isSafeInteger(id) && id > 0)
    )];
    const ownedProductIds = new Set();
    if (requestedProductIds.length) {
      const [ownedProducts] = await pool.query(
        `SELECT id FROM produits WHERE user_id = ? AND id IN (${requestedProductIds.map(() => '?').join(',')})`,
        [req.tenantId, ...requestedProductIds]
      );
      for (const product of ownedProducts) ownedProductIds.add(Number(product.id));
    }

    const lignesClean = lignes.map(l => {
      const productId = Number(l.produit_id);
      return {
        produit_id: l.produit_id && Number.isSafeInteger(productId) && ownedProductIds.has(productId)
          ? productId
          : null,
        designation: String(l.designation || '').slice(0, 255),
        quantite: positiveNumber(l.quantite, 1),
        prix_unitaire: positiveNumber(l.prix_unitaire, 0),
        tva: percentage(l.tva, 0)
      };
    });

    conn = await pool.getConnection();
    await conn.beginTransaction();
    // Un modèle récurrent fait partie de l'historique qui fige la devise du compte.
    // Son insertion doit donc partager le même verrou que les réglages de localisation.
    const [[account]] = await conn.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [req.tenantId]);
    if (!account) {
      await conn.rollback();
      return res.status(404).json({ error: 'Entreprise introuvable.' });
    }
    const [result] = await conn.query(
      `INSERT INTO factures_recurrentes (user_id, client_id, libelle, frequence, prochaine_date, jour_ancre, remise, frais_livraison, mode_paiement, commentaires, lignes_json, envoi_auto_email)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.tenantId, client_id, libelle, freq, prochaineDate, jourAncre,
        positiveNumber(remise, 0), positiveNumber(frais_livraison, 0), mode_paiement || null, commentaires || null,
        JSON.stringify(lignesClean), envoiAutoEmail ? 1 : 0
      ]
    );
    const [rows] = await conn.query('SELECT * FROM factures_recurrentes WHERE id = ? AND user_id = ?', [result.insertId, req.tenantId]);
    await appendAuditEvent({
      tenantId: Number(req.tenantId),
      actorUserId: Number(req.actorId || req.user.id),
      eventType: 'invoice_recurring.created',
      category: 'billing',
      entityType: 'invoice_recurring',
      entityId: result.insertId,
      outcome: 'success',
      ipAddress: req.ip || null,
      userAgent: req.get('user-agent') || null,
      requestId: req.requestId || null,
      metadata: {
        frequency: freq,
        next_due_date: prochaineDate,
        anchor_day: jourAncre,
        line_count: lignesClean.length,
        automatic_delivery_enabled: Boolean(envoiAutoEmail)
      }
    }, conn);
    await conn.commit();
    res.status(201).json({ recurrente: { ...rows[0], lignes: lignesClean } });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

/**
 * @openapi
 * /factures-recurrentes/{id}:
 *   put:
 *     summary: Met à jour une facture récurrente (peut aussi servir à l'activer/désactiver via "actif")
 *     tags: [Factures récurrentes]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               libelle: { type: string }
 *               frequence: { type: string, enum: [hebdomadaire, mensuelle, annuelle] }
 *               prochaine_date: { type: string, format: date }
 *               remise: { type: number }
 *               frais_livraison: { type: number }
 *               mode_paiement: { type: string, nullable: true }
 *               commentaires: { type: string, nullable: true }
 *               actif: { type: boolean }
 *               envoi_auto_email: { type: boolean }
 *     responses:
 *       200: { description: "Mise à jour.", content: { application/json: { schema: { type: object, properties: { recurrente: { $ref: '#/components/schemas/FactureRecurrente' } } } } } }
 *       404: { description: "Introuvable.", content: { application/json: { schema: { $ref: '#/components/schemas/Erreur' } } } }
 */
router.put('/:id', async (req, res, next) => {
  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [existingRows] = await conn.query(
      'SELECT * FROM factures_recurrentes WHERE id = ? AND user_id = ? FOR UPDATE',
      [req.params.id, req.tenantId]
    );
    const existing = existingRows[0];
    if (!existing) {
      await conn.rollback();
      return res.status(404).json({ error: 'Facture récurrente introuvable.' });
    }

    const { libelle, frequence, prochaine_date, remise, frais_livraison, mode_paiement, commentaires, actif, envoi_auto_email } = req.body;

    let actifValue;
    let envoiAutoEmailValue;
    try {
      actifValue = parseBooleanInput(actif, 'actif', Number(existing.actif) === 1);
      envoiAutoEmailValue = parseBooleanInput(
        envoi_auto_email,
        'envoi_auto_email',
        Number(existing.envoi_auto_email) === 1
      );
    } catch (booleanErr) {
      await conn.rollback();
      return res.status(400).json({ error: booleanErr.message });
    }
    const freqValides = ['hebdomadaire', 'mensuelle', 'annuelle'];
    if (libelle !== undefined && !libelle) {
      await conn.rollback();
      return res.status(400).json({ error: 'Le libellé est obligatoire.' });
    }
    if (frequence !== undefined && !freqValides.includes(frequence)) {
      await conn.rollback();
      return res.status(400).json({ error: 'Fréquence de facturation invalide.' });
    }

    let prochaineDate;
    try {
      prochaineDate = prochaine_date !== undefined
        ? parseDateOnly(prochaine_date).iso
        : parseDateOnly(existing.prochaine_date).iso;
    } catch (dateErr) {
      await conn.rollback();
      return res.status(400).json({ error: dateErr.message });
    }
    const jourAncre = prochaine_date !== undefined
      ? parseDateOnly(prochaineDate).day
      : (Number(existing.jour_ancre) || parseDateOnly(prochaineDate).day);

    const nextValues = {
      libelle: libelle ?? existing.libelle,
      frequence: frequence ?? existing.frequence,
      prochaine_date: prochaineDate,
      jour_ancre: jourAncre,
      remise: remise !== undefined ? positiveNumber(remise, existing.remise) : existing.remise,
      frais_livraison: frais_livraison !== undefined ? positiveNumber(frais_livraison, existing.frais_livraison) : existing.frais_livraison,
      mode_paiement: mode_paiement ?? existing.mode_paiement,
      commentaires: commentaires ?? existing.commentaires,
      actif: actifValue ? 1 : 0,
      envoi_auto_email: envoiAutoEmailValue ? 1 : 0
    };
    const changedFields = [];
    if (nextValues.libelle !== existing.libelle) changedFields.push('label');
    if (nextValues.frequence !== existing.frequence) changedFields.push('frequency');
    if (String(nextValues.prochaine_date).slice(0, 10) !== String(existing.prochaine_date).slice(0, 10)) changedFields.push('next_due_date');
    if (Number(nextValues.jour_ancre) !== Number(existing.jour_ancre)) changedFields.push('anchor_day');
    if (Number(nextValues.remise) !== Number(existing.remise)) changedFields.push('discount');
    if (Number(nextValues.frais_livraison) !== Number(existing.frais_livraison)) changedFields.push('delivery_fee');
    if (nextValues.mode_paiement !== existing.mode_paiement) changedFields.push('payment_method');
    if (nextValues.commentaires !== existing.commentaires) changedFields.push('comments');
    if (Number(nextValues.actif) !== Number(existing.actif)) changedFields.push('active');
    if (Number(nextValues.envoi_auto_email) !== Number(existing.envoi_auto_email)) changedFields.push('automatic_delivery');

    await conn.query(
      `UPDATE factures_recurrentes SET libelle=?, frequence=?, prochaine_date=?, jour_ancre=?, remise=?, frais_livraison=?, mode_paiement=?, commentaires=?, actif=?, envoi_auto_email=?
       WHERE id = ? AND user_id = ?`,
      [
        nextValues.libelle,
        nextValues.frequence,
        nextValues.prochaine_date,
        nextValues.jour_ancre,
        nextValues.remise,
        nextValues.frais_livraison,
        nextValues.mode_paiement,
        nextValues.commentaires,
        nextValues.actif,
        nextValues.envoi_auto_email,
        existing.id,
        req.tenantId
      ]
    );

    const [rows] = await conn.query(
      'SELECT * FROM factures_recurrentes WHERE id = ? AND user_id = ?',
      [existing.id, req.tenantId]
    );
    if (changedFields.length) {
      await appendAuditEvent({
        tenantId: Number(req.tenantId),
        actorUserId: Number(req.actorId || req.user.id),
        eventType: 'invoice_recurring.updated',
        category: 'billing',
        entityType: 'invoice_recurring',
        entityId: existing.id,
        outcome: 'success',
        ipAddress: req.ip || null,
        userAgent: req.get('user-agent') || null,
        requestId: req.requestId || null,
        metadata: {
          changed_fields: changedFields,
          frequency: nextValues.frequence,
          active: Boolean(nextValues.actif),
          automatic_delivery_enabled: Boolean(nextValues.envoi_auto_email)
        }
      }, conn);
    }
    await conn.commit();
    res.json({ recurrente: { ...rows[0], lignes: JSON.parse(rows[0].lignes_json) } });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    next(err);
  } finally {
    if (conn) conn.release();
  }
});
/**
 * @openapi
 * /factures-recurrentes/{id}:
 *   delete:
 *     summary: Supprime une facture récurrente (ne supprime pas les factures déjà générées)
 *     tags: [Factures récurrentes]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: "Supprimée." }
 *       404: { description: "Introuvable.", content: { application/json: { schema: { $ref: '#/components/schemas/Erreur' } } } }
 */
router.delete('/:id', async (req, res, next) => {
  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [existingRows] = await conn.query(
      'SELECT id, frequence, actif, factures_generees FROM factures_recurrentes WHERE id = ? AND user_id = ? FOR UPDATE',
      [req.params.id, req.tenantId]
    );
    const existing = existingRows[0];
    if (!existing) {
      await conn.rollback();
      return res.status(404).json({ error: 'Facture récurrente introuvable.' });
    }
    await conn.query(
      'DELETE FROM factures_recurrentes WHERE id = ? AND user_id = ?',
      [existing.id, req.tenantId]
    );
    await appendAuditEvent({
      tenantId: Number(req.tenantId),
      actorUserId: Number(req.actorId || req.user.id),
      eventType: 'invoice_recurring.deleted',
      category: 'billing',
      severity: 'medium',
      entityType: 'invoice_recurring',
      entityId: existing.id,
      outcome: 'success',
      ipAddress: req.ip || null,
      userAgent: req.get('user-agent') || null,
      requestId: req.requestId || null,
      metadata: {
        deleted: true,
        previous_frequency: existing.frequence,
        previously_active: Number(existing.actif) === 1,
        generated_invoice_count: Number(existing.factures_generees) || 0
      }
    }, conn);
    await conn.commit();
    res.json({ success: true });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    next(err);
  } finally {
    if (conn) conn.release();
  }
});
/**
 * @openapi
 * /factures-recurrentes/{id}/generer:
 *   post:
 *     summary: Génère immédiatement une facture à partir du modèle récurrent, sans attendre la prochaine échéance automatique
 *     tags: [Factures récurrentes]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       201: { description: "Facture générée.", content: { application/json: { schema: { type: object, properties: { facture: { $ref: '#/components/schemas/Facture' } } } } } }
 *       404: { description: "Introuvable.", content: { application/json: { schema: { $ref: '#/components/schemas/Erreur' } } } }
 */
router.post('/:id/generer', async (req, res, next) => {
  try {
    const facture = await genererFactureDepuisModele(req.params.id, req.tenantId, {
      onlyIfDue: false,
      actorUserId: Number(req.actorId || req.user.id)
    });
    if (!facture) return res.status(404).json({ error: 'Facture récurrente introuvable.' });
    res.status(201).json({ facture });
  } catch (err) {
    if (err?.code === 'QUOTA_DEPASSE') return res.status(403).json({ error: err.message, code: 'QUOTA_DEPASSE' });
    if (err?.code === 'CLIENT_TENANT_MISMATCH') {
      return res.status(409).json({ error: err.message, code: 'CLIENT_TENANT_MISMATCH' });
    }
    next(err);
  }
});

/**
 * Transforme un modèle de facture récurrente en une vraie facture, réutilisant la même
 * logique de numérotation atomique que la création manuelle. Exportée pour être appelée
 * aussi bien depuis la route "générer maintenant" que depuis le vérificateur périodique.
 */
async function mettreEnFileEmailFactureRecurrente(conn, factureId, userId) {
  const [rows] = await conn.query(
    `SELECT f.id, f.numero, f.total, f.devise,
            c.nom AS client_nom, c.email AS client_email,
            u.entreprise_nom, u.nom AS user_nom
     FROM factures f
     JOIN clients c ON c.id = f.client_id AND c.user_id = f.user_id
     JOIN users u ON u.id = f.user_id
     WHERE f.id = ? AND f.user_id = ? AND f.type = 'facture'
     FOR UPDATE`,
    [factureId, userId]
  );
  const facture = rows[0];
  if (!facture || !facture.client_email) return false;

  // Lien privé (jeton dédié, expirable, révocable) : jamais le code public du QR code.
  const access = await issueInvoiceAccess({ factureId, userId, db: conn });
  const baseUrl = (process.env.APP_URL || 'http://localhost:4000').replace(/\/$/, '');
  const consultUrl = buildConsultationUrl(baseUrl, facture.id, access.token);
  const emetteur = facture.entreprise_nom || facture.user_nom;
  const safeClientNom = escapeHtmlEmail(facture.client_nom);
  const safeEmetteur = escapeHtmlEmail(emetteur);
  const safeNumero = escapeHtmlEmail(facture.numero);
  const safeConsultUrl = escapeHtmlEmail(consultUrl);
  const montantFormate = formatAmountWithCurrency(facture.total, facture.devise);
  const safeMontantFormate = escapeHtmlEmail(montantFormate);
  const payload = {
    to: facture.client_email,
    subject: sanitizeEmailHeader(emetteur + ' vous a envoyé une facture — ' + facture.numero),
    text: 'Bonjour ' + facture.client_nom + ',\n\n' + emetteur +
      ' vous a envoyé une facture d\'un montant de ' + montantFormate +
      '.\n\nConsultez-la en ligne : ' + consultUrl + '\n\nMerci de votre confiance.',
    html: '<p>Bonjour ' + safeClientNom + ',</p><p><strong>' + safeEmetteur +
      '</strong> vous a envoyé une facture (' + safeNumero + ') d\'un montant de <strong>' +
      safeMontantFormate + '</strong>.</p><p><a href="' + safeConsultUrl +
      '" style="display:inline-block;padding:10px 18px;background:#0FA980;color:#fff;border-radius:8px;text-decoration:none;">Consulter la facture</a></p><p>Ou copiez ce lien : ' +
      safeConsultUrl + '</p>',
    // Le PDF est régénéré par le worker au moment de l'envoi : on évite de stocker
    // un gros binaire dans l'outbox et on conserve un payload JSON chiffré.
    invoice_pdf_id: Number(factureId)
  };
  return enqueueEmail(conn, {
    ownerUserId: userId,
    entityType: 'recurring_invoice',
    entityId: factureId,
    payload
  });
}

async function genererFactureDepuisModele(id, userId, { onlyIfDue = false, actorUserId = null } = {}) {
  const conn = await pool.getConnection();
  let transactionCommitted = false;
  try {
    await conn.beginTransaction();
    // Même ordre de verrouillage que les autres créations : compte, puis modèle.
    const [[company]] = await conn.query('SELECT devise, fuseau_horaire FROM users WHERE id = ? FOR UPDATE', [userId]);

    // SELECT ... FOR UPDATE sérialise les générations du même modèle. Le scheduler
    // recontrôle l'échéance après le verrou (onlyIfDue) et saute une échéance déjà traitée.
    // Une action manuelle explicite peut toujours créer une facture supplémentaire.
    const [rows] = await conn.query('SELECT * FROM factures_recurrentes WHERE id = ? AND user_id = ? FOR UPDATE', [id, userId]);
    const modele = rows[0];
    if (!modele) {
      await conn.rollback();
      return null;
    }

    // Défense en profondeur : un modèle historique mal rattaché ne doit jamais
    // générer de facture pour le client d'une autre entreprise.
    const [clientRows] = await conn.query(
      'SELECT id FROM clients WHERE id = ? AND user_id = ? FOR UPDATE',
      [modele.client_id, userId]
    );
    if (!clientRows.length) {
      const error = new Error('Le client associé au modèle récurrent n’appartient plus à cette entreprise.');
      error.code = 'CLIENT_TENANT_MISMATCH';
      throw error;
    }
    if (onlyIfDue && Number(modele.actif) !== 1) {
      await conn.rollback();
      return null;
    }

    // Un passage du scheduler peut avoir sélectionné ce modèle avant qu'une génération
    // manuelle ou un autre passage n'obtienne le verrou et n'avance l'échéance. Recontrôler
    // la date sous verrou évite de générer une seconde facture pour la même échéance.
    const companyLocalDate = localDateString(company?.fuseau_horaire || 'Africa/Dakar');
    const modeleNextDate = parseDateOnly(modele.prochaine_date).iso;
    const scheduledDateDue = Number(modele.actif) === 1 && modeleNextDate <= companyLocalDate;
    if (onlyIfDue && !scheduledDateDue) {
      await conn.rollback();
      return null;
    }

    const quota = await reserveMonthlyInvoiceQuota(conn, userId);
    if (!quota.allowed) {
      // Le compteur reconstitué est une donnée de quota, pas la facture refusée.
      await conn.commit();
      transactionCommitted = true;
      const error = new Error(`Le plan Gratuit est limité à ${quota.limit} factures par mois.`);
      error.code = 'QUOTA_DEPASSE';
      throw error;
    }

    const documentCurrency = String(company?.devise || 'FCFA').toUpperCase();
    const documentDate = companyLocalDate;

    const lignes = JSON.parse(modele.lignes_json);
    // Même règle de calcul qu'une facture créée manuellement (voir routes/factures.js) :
    // la remise est répartie au prorata de chaque ligne avant le calcul de la TVA. Avant
    // cette correction, cette fonction dupliquait le calcul en appliquant la TVA sur le HT
    // brut (sans tenir compte de la remise), ce qui surestimait la TVA des factures
    // générées automatiquement dès qu'un modèle récurrent avait une remise configurée.
    const { computedLignes, sous_total, total_tva, total, remise: remiseAppliquee } = computeTotals(lignes, modele.remise, modele.frais_livraison);

    // Un produit supprimé depuis la création du modèle devient une ligne libre ;
    // la désignation, la quantité et le prix restent conservés.
    const lockedProductIds = await lockTenantProductIds(
      conn, userId, computedLignes.map(line => line.produit_id)
    );
    detachMissingProductIds(computedLignes, lockedProductIds);

    // Numérotation atomique (même mécanisme que POST /api/factures)
    const prefix = 'FAC';
    const year = Number(documentDate.slice(0, 4));
    await conn.query(
      `INSERT INTO compteurs_numerotation (user_id, type, annee, dernier_numero)
       VALUES (?, 'facture', ?, LAST_INSERT_ID(1))
       ON DUPLICATE KEY UPDATE dernier_numero = LAST_INSERT_ID(dernier_numero + 1)`,
      [userId, year]
    );
    const [[{ n }]] = await conn.query('SELECT LAST_INSERT_ID() as n');
    const numero = `${prefix}-${year}-${String(n).padStart(4, '0')}`;

    const invoiceWarehouse = await resoudreEntrepotFacture(conn, userId, null);
    if (!invoiceWarehouse) {
      throw new Error('Le magasin principal est introuvable ou inactif pour cette entreprise.');
    }

    const [result] = await conn.query(
      `INSERT INTO factures (user_id, client_id, entrepot_id, numero, type, date_emission, devise, statut, remise, frais_livraison, mode_paiement, commentaires, sous_total, total_tva, total)
       VALUES (?, ?, ?, ?, 'facture', ?, ?, 'en_attente', ?, ?, ?, ?, ?, ?, ?)`,
      [userId, modele.client_id, invoiceWarehouse.id, numero, documentDate, documentCurrency, remiseAppliquee, modele.frais_livraison, modele.mode_paiement, modele.commentaires, sous_total, total_tva, total]
    );
    const factureId = result.insertId;

    await insererLignesFacture(conn, factureId, computedLignes);
    // Le magasin utilisé est mémorisé sur la facture et dans le journal de stock,
    // afin que les annulations et suppressions restituent au bon endroit.
    await ajusterStockFacture(conn, factureId, userId, -1, invoiceWarehouse.id);

    // Le mail est ajouté à l'outbox dans la même transaction que la facture et l'avancement
    // du modèle : une panne SMTP n'annule pas la facture, une panne MySQL annule tout et le
    // planificateur réessaie proprement.
    const emailAutoRequested = Number(modele.envoi_auto_email) === 1;
    const emailEnqueued = emailAutoRequested
      ? await mettreEnFileEmailFactureRecurrente(conn, factureId, userId)
      : false;

    if (scheduledDateDue) {
      const nextDate = addInterval(modele.prochaine_date, modele.frequence, modele.jour_ancre);
      await conn.query(
        `UPDATE factures_recurrentes SET prochaine_date = ?, derniere_generation = NOW(), factures_generees = factures_generees + 1 WHERE id = ? AND user_id = ?`,
        [nextDate, modele.id, userId]
      );
    } else {
      // Une génération manuelle anticipée est une facture supplémentaire : elle ne doit
      // pas décaler l'échéance automatique future du modèle.
      await conn.query(
        `UPDATE factures_recurrentes SET derniere_generation = NOW(), factures_generees = factures_generees + 1 WHERE id = ? AND user_id = ?`,
        [modele.id, userId]
      );
    }

    await appendAuditEvent({
      tenantId: Number(userId),
      actorUserId: actorUserId == null ? null : Number(actorUserId),
      actorKind: actorUserId == null ? 'system' : 'user',
      eventType: 'invoice.recurring.generated',
      category: 'billing',
      entityType: 'invoice',
      entityId: factureId,
      outcome: 'success',
      metadata: {
        recurring_model_id: Number(modele.id),
        invoice_number: numero,
        currency: documentCurrency,
        total: Number(total),
        line_count: computedLignes.length,
        generation_mode: onlyIfDue ? 'scheduled' : 'manual'
      }
    }, conn);
    await conn.commit();
    transactionCommitted = true;
    const [factureRows] = await conn.query('SELECT * FROM factures WHERE id = ?', [factureId]);
    return { ...factureRows[0], email_auto_requested: emailAutoRequested, email_enqueued: emailEnqueued };
  } catch (err) {
    if (!transactionCommitted) await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = router;
module.exports.genererFactureDepuisModele = genererFactureDepuisModele;
module.exports.addInterval = addInterval;
module.exports.parseDateOnly = parseDateOnly;
