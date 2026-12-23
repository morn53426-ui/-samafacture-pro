const express = require('express');
const { pool } = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const { idempotentCreate } = require('../middleware/idempotency');
const { resolveTenant, requirePermission } = require('../middleware/tenant');
const { appendAuditEvent } = require('../utils/audit-ledger');
const { getPagination, buildPaginationMeta } = require('../utils/pagination');

const router = express.Router();
router.use(requireAuth, resolveTenant, requirePermission);

/**
 * Montant de dépense valide, arrondi au centime, ou null.
 * `positiveNumber(value, 0)` ne suffisait pas : il transformait -500, "abc" ou {} en 0
 * et laissait enregistrer une dépense nulle ou silencieusement fausse.
 */
function expenseAmount(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'number' && !Number.isFinite(value)) return null;
  const raw = typeof value === 'number' ? String(value) : value.trim();
  const match = /^(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!match) return null;
  const integer = match[1].replace(/^0+(?=\d)/, '');
  const fraction = match[2] || '';
  let cents = BigInt(integer) * 100n + BigInt((fraction + '00').slice(0, 2));
  if (fraction.length > 2 && Number(fraction[2]) >= 5) cents += 1n;
  // DECIMAL(14,2) : 12 chiffres avant la virgule au maximum, et un montant
  // strictement positif une fois arrondi au centime (0.001 devient 0 et est refusé).
  if (cents <= 0n || cents > 99999999999999n) return null;
  return Number(cents) / 100;
}

/**
 * Texte facultatif borné (libelle/categorie/notes). Retourne `{ ok, value }`.
 * Les types non textuels sont refusés au lieu d'être coercés (`String([5])`).
 */
function expenseText(value, maxLength) {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== 'string') return { ok: false, value: null };
  const trimmed = value.trim();
  if (trimmed.length > maxLength) return { ok: false, value: null };
  return { ok: true, value: trimmed || null };
}

/**
 * Date civile AAAA-MM-JJ valide, null si absente (défaut : aujourd'hui), undefined si
 * invalide. Une date impossible (2026-02-30) était auparavant transmise à MySQL et
 * produisait une erreur 500 au lieu d'un refus 400 explicite.
 */
function expenseDate(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return undefined;
  const [year, month, day] = text.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? text
    : undefined;
}

/**
 * @openapi
 * /depenses:
 *   get:
 *     summary: Liste les dépenses de l'utilisateur connecté (paginée)
 *     tags: [Dépenses]
 *     parameters:
 *       - in: query
 *         name: from
 *         schema: { type: string, format: date }
 *       - in: query
 *         name: to
 *         schema: { type: string, format: date }
 *       - in: query
 *         name: page
 *         schema: { type: integer, default: 1 }
 *       - in: query
 *         name: limite
 *         schema: { type: integer, default: 200 }
 *     responses:
 *       200:
 *         description: Liste des dépenses.
 *         content: { application/json: { schema: { type: object, properties: { depenses: { type: array, items: { $ref: '#/components/schemas/Depense' } } } } } }
 */
router.get('/', async (req, res, next) => {
  try {
    const { from, to } = req.query;
    // Audit final : contrairement à /api/clients et /api/produits, cette liste n'était jamais
    // paginée — un SELECT * sans LIMIT sur toute la table. Sans conséquence pour un commerçant
    // avec quelques dizaines de dépenses, mais une charge croissante sans borne au fil des années
    // pour un compte actif. defaultLimite=200 (bien au-delà d'un usage courant) pour ne rien
    // changer d'observable pour la quasi-totalité des utilisateurs actuels — depenses.html
    // affiche aujourd'hui `depenses` comme une liste plate ; ajouter une pagination visible
    // côté frontend (page suivante) est une amélioration UI séparée, non faite ici pour ne pas
    // modifier le comportement de l'écran sans le prévenir.
    const { page, limite, offset } = getPagination(req.query, { defaultLimite: 200, maxLimite: 500 });

    let whereSql = ' WHERE d.user_id = ?';
    const params = [req.tenantId];
    if (from) { whereSql += ' AND d.date_depense >= ?'; params.push(from); }
    if (to) { whereSql += ' AND d.date_depense <= ?'; params.push(to); }

    const [[{ total }]] = await pool.query(`SELECT COUNT(*) as total FROM depenses d${whereSql}`, params);
    const [rows] = await pool.query(
      `SELECT d.*,
        EXISTS (
          SELECT 1 FROM pro_compta_ecritures e
          WHERE e.user_id = d.user_id AND e.source_type = 'depense' AND e.source_id = d.id
        ) AS comptabilisee
       FROM depenses d${whereSql} ORDER BY d.date_depense DESC, d.id DESC LIMIT ? OFFSET ?`,
      [...params, limite, offset]
    );
    res.json({ depenses: rows, pagination: buildPaginationMeta(page, limite, total) });
  } catch (err) { next(err); }
});

/**
 * @openapi
 * /depenses:
 *   post:
 *     summary: Enregistre une dépense
 *     tags: [Dépenses]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [libelle, montant]
 *             properties:
 *               libelle: { type: string, example: 'Achat de fournitures' }
 *               montant: { type: number, example: 8500 }
 *               categorie: { type: string }
 *               mode_reglement: { type: string, enum: [caisse, banque], default: caisse }
 *               date_depense: { type: string, format: date, description: "Défaut : aujourd’hui." }
 *               notes: { type: string }
 *     responses:
 *       201: { description: Dépense créée. }
 *       400: { description: Libellé ou montant manquant., content: { application/json: { schema: { $ref: '#/components/schemas/Erreur' } } } }
 */
router.post('/', idempotentCreate('depenses'), async (req, res, next) => {
  let conn;
  let ownsConnection = !req.idempotencyConnection;
  try {
    const { libelle, montant, categorie, date_depense, notes } = req.body;
    const modeReglement = req.body.mode_reglement === undefined ? 'caisse' : req.body.mode_reglement;
    const montantValide = expenseAmount(montant);
    const libelleValide = expenseText(libelle, 190);
    if (!libelleValide.ok || !libelleValide.value || montantValide === null) {
      return res.status(400).json({ error: 'Le libellé est obligatoire (190 caractères maximum) et le montant doit être un nombre positif.' });
    }
    const categorieValide = expenseText(categorie, 100);
    if (!categorieValide.ok) {
      return res.status(400).json({ error: 'La catégorie doit être un texte de 100 caractères maximum.' });
    }
    const notesValide = expenseText(notes, 2000);
    if (!notesValide.ok) {
      return res.status(400).json({ error: 'Les notes doivent être un texte de 2000 caractères maximum.' });
    }
    const dateDepense = expenseDate(date_depense);
    if (dateDepense === undefined) {
      return res.status(400).json({ error: 'La date de la dépense est invalide (format attendu : AAAA-MM-JJ).' });
    }
    if (!['caisse', 'banque'].includes(modeReglement)) {
      return res.status(400).json({ error: 'Le mode de règlement doit être caisse ou banque.', code: 'MODE_REGLEMENT_INVALIDE' });
    }

    ownsConnection = !req.idempotencyConnection;
    conn = req.idempotencyConnection || await pool.getConnection();
    if (ownsConnection) await conn.beginTransaction();
    const [[account]] = await conn.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [req.tenantId]);
    if (!account) {
      if (ownsConnection) await conn.rollback();
      return res.status(404).json({ error: 'Entreprise introuvable.' });
    }
    const [result] = await conn.query(
      `INSERT INTO depenses (user_id, libelle, montant, categorie, mode_reglement, date_depense, notes) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [req.tenantId, libelleValide.value, montantValide, categorieValide.value, modeReglement, dateDepense || new Date().toISOString().slice(0, 10), notesValide.value]
    );
    const [rows] = await conn.query('SELECT * FROM depenses WHERE id = ? AND user_id = ?', [result.insertId, req.tenantId]);
    await appendAuditEvent({
      tenantId: Number(req.tenantId),
      actorUserId: Number(req.actorId || req.user?.id || req.tenantId),
      eventType: 'expense.created',
      category: 'accounting',
      severity: 'info',
      entityType: 'expense',
      entityId: String(result.insertId),
      outcome: 'success',
      ipAddress: req.ip || null,
      userAgent: req.get('user-agent') || null,
      requestId: req.requestId || null,
      metadata: {
        amount: Number(rows[0].montant),
        category: rows[0].categorie || null,
        payment_method: modeReglement,
        expense_date: String(rows[0].date_depense).slice(0, 10)
      }
    }, conn);
    if (ownsConnection) await conn.commit();
    res.status(201).json({ depense: rows[0] });
  } catch (err) {
    if (conn && ownsConnection) await conn.rollback().catch(() => {});
    next(err);
  } finally {
    if (conn && ownsConnection) conn.release();
  }
});

/**
 * @openapi
 * /depenses/{id}:
 *   put:
 *     summary: Met à jour une dépense (champs fournis uniquement)
 *     tags: [Dépenses]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     requestBody:
 *       content: { application/json: { schema: { $ref: '#/components/schemas/Depense' } } }
 *     responses:
 *       200: { description: Dépense mise à jour. }
 *       404: { description: Dépense introuvable., content: { application/json: { schema: { $ref: '#/components/schemas/Erreur' } } } }
 *       409: { description: "Dépense déjà comptabilisée : modification refusée." }
 */
router.put('/:id', async (req, res, next) => {
  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [existingRows] = await conn.query(
      'SELECT * FROM depenses WHERE id = ? AND user_id = ? FOR UPDATE',
      [req.params.id, req.tenantId]
    );
    const existing = existingRows[0];
    if (!existing) {
      await conn.rollback();
      return res.status(404).json({ error: 'Dépense introuvable.' });
    }
    const [postedRows] = await conn.query(
      "SELECT id FROM pro_compta_ecritures WHERE user_id = ? AND source_type = 'depense' AND source_id = ? LIMIT 1 FOR UPDATE",
      [req.tenantId, existing.id]
    );
    if (postedRows.length) {
      await conn.rollback();
      return res.status(409).json({
        error: 'Cette dépense est déjà comptabilisée. Conservez-la et passez une écriture corrective pour toute modification.',
        code: 'DEPENSE_COMPTABILISEE_PROTEGEE'
      });
    }
    const { libelle, montant, categorie, date_depense, notes } = req.body;
    let libelleValeur = existing.libelle;
    if (libelle !== undefined) {
      const libelleValide = expenseText(libelle, 190);
      if (!libelleValide.ok || !libelleValide.value) {
        await conn.rollback();
        return res.status(400).json({ error: 'Le libellé est obligatoire (190 caractères maximum).' });
      }
      libelleValeur = libelleValide.value;
    }
    // Un montant fourni mais invalide est refusé : l'ancien code retombait sur la valeur
    // existante et répondait 200, comme si la modification avait été appliquée.
    const montantValide = montant === undefined ? existing.montant : expenseAmount(montant);
    if (montantValide === null) {
      await conn.rollback();
      return res.status(400).json({ error: 'Le montant doit être un nombre positif.' });
    }
    const dateFournie = date_depense === undefined ? null : expenseDate(date_depense);
    if (date_depense !== undefined && dateFournie === undefined) {
      await conn.rollback();
      return res.status(400).json({ error: 'La date de la dépense est invalide (format attendu : AAAA-MM-JJ).' });
    }
    const dateDepense = dateFournie || existing.date_depense;
    let categorieValeur = existing.categorie;
    if (categorie !== undefined && categorie !== null) {
      const categorieValide = expenseText(categorie, 100);
      if (!categorieValide.ok) {
        await conn.rollback();
        return res.status(400).json({ error: 'La catégorie doit être un texte de 100 caractères maximum.' });
      }
      categorieValeur = categorieValide.value;
    }
    let notesValeur = existing.notes;
    if (notes !== undefined && notes !== null) {
      const notesValide = expenseText(notes, 2000);
      if (!notesValide.ok) {
        await conn.rollback();
        return res.status(400).json({ error: 'Les notes doivent être un texte de 2000 caractères maximum.' });
      }
      notesValeur = notesValide.value;
    }
    const modeReglement = req.body.mode_reglement === undefined
      ? (existing.mode_reglement || 'caisse')
      : req.body.mode_reglement;
    if (!['caisse', 'banque'].includes(modeReglement)) {
      await conn.rollback();
      return res.status(400).json({ error: 'Le mode de règlement doit être caisse ou banque.', code: 'MODE_REGLEMENT_INVALIDE' });
    }
    await conn.query(
      'UPDATE depenses SET libelle=?, montant=?, categorie=?, mode_reglement=?, date_depense=?, notes=? WHERE id = ? AND user_id = ?',
      [
        libelleValeur,
        montantValide,
        categorieValeur,
        modeReglement,
        dateDepense,
        notesValeur,
        existing.id,
        req.tenantId
      ]
    );
    const [rows] = await conn.query('SELECT * FROM depenses WHERE id = ? AND user_id = ?', [existing.id, req.tenantId]);
    const allowedChangedFields = new Set(['libelle', 'montant', 'categorie', 'mode_reglement', 'date_depense', 'notes']);
    const changedFields = Object.keys(req.body || {}).filter(field => allowedChangedFields.has(field)).sort();
    await appendAuditEvent({
      tenantId: Number(req.tenantId),
      actorUserId: Number(req.actorId || req.user?.id || req.tenantId),
      eventType: 'expense.updated',
      category: 'accounting',
      severity: 'info',
      entityType: 'expense',
      entityId: String(existing.id),
      outcome: 'success',
      ipAddress: req.ip || null,
      userAgent: req.get('user-agent') || null,
      requestId: req.requestId || null,
      metadata: {
        changed_fields: changedFields,
        amount: Number(rows[0].montant),
        category: rows[0].categorie || null,
        payment_method: rows[0].mode_reglement || modeReglement,
        expense_date: String(rows[0].date_depense).slice(0, 10)
      }
    }, conn);
    await conn.commit();
    res.json({ depense: rows[0] });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

/**
 * @openapi
 * /depenses/{id}:
 *   delete:
 *     summary: Supprime une dépense
 *     tags: [Dépenses]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200: { description: Dépense supprimée. }
 *       404: { description: Dépense introuvable., content: { application/json: { schema: { $ref: '#/components/schemas/Erreur' } } } }
 *       409: { description: "Dépense déjà comptabilisée : suppression refusée." }
 */
router.delete('/:id', async (req, res, next) => {
  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [existingRows] = await conn.query(
      'SELECT id, montant, categorie, mode_reglement, date_depense FROM depenses WHERE id = ? AND user_id = ? FOR UPDATE',
      [req.params.id, req.tenantId]
    );
    if (!existingRows.length) {
      await conn.rollback();
      return res.status(404).json({ error: 'Dépense introuvable.' });
    }
    const [postedRows] = await conn.query(
      "SELECT id FROM pro_compta_ecritures WHERE user_id = ? AND source_type = 'depense' AND source_id = ? LIMIT 1 FOR UPDATE",
      [req.tenantId, existingRows[0].id]
    );
    if (postedRows.length) {
      await conn.rollback();
      return res.status(409).json({
        error: 'Cette dépense est déjà comptabilisée. Elle doit être conservée dans la piste d’audit.',
        code: 'DEPENSE_COMPTABILISEE_PROTEGEE'
      });
    }
    await conn.query('DELETE FROM depenses WHERE id = ? AND user_id = ?', [existingRows[0].id, req.tenantId]);
    await appendAuditEvent({
      tenantId: Number(req.tenantId),
      actorUserId: Number(req.actorId || req.user?.id || req.tenantId),
      eventType: 'expense.deleted',
      category: 'accounting',
      severity: 'medium',
      entityType: 'expense',
      entityId: String(existingRows[0].id),
      outcome: 'success',
      ipAddress: req.ip || null,
      userAgent: req.get('user-agent') || null,
      requestId: req.requestId || null,
      metadata: {
        amount: Number(existingRows[0].montant),
        category: existingRows[0].categorie || null,
        payment_method: existingRows[0].mode_reglement || 'caisse',
        expense_date: String(existingRows[0].date_depense).slice(0, 10)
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

module.exports = router;
