const { SUPPORTED_COUNTRIES, SUPPORTED_CURRENCIES, SUPPORTED_TIMEZONES } = require('../../config/localization');
const crypto = require('crypto');
const { isSmtpConfigured, sendMail } = require('../../config/mailer');
const { pool } = require('../../config/db');
const { appendAuditEvent } = require('../../utils/audit-ledger');
const { localDateString } = require('../../utils/local-date');
const { allocateEntryNumber, assertNotFuture, assertPeriodOpen, getClosedThrough } = require('../../utils/accounting-integrity');
const {
  ACCOUNTING_SALE_MAPPING_KEYS,
  accountingAmountToCents,
  actor,
  audit,
  buildInvoiceAccountingLines,
  ensureAccountingDefaults,
  htmlEscape,
  idOk,
  normalizeAccountingCategoryKey,
  optionalIsoDate,
  optionalText,
  owner,
  paymentTreasuryAccount,
  postSystemEntry,
  randomRef,
  requireExpenseCorrespondence
} = require('./shared');

module.exports = function registerAccountingCrmRoutes(router) {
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
  let conn;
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
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [accountRows] = await conn.query(
      'SELECT id, code, libelle, classe FROM pro_compta_comptes WHERE id = ? AND user_id = ? AND actif = 1 LIMIT 1 FOR UPDATE',
      [accountIdValue, uid]
    );
    const account = accountRows[0];
    if (!account) {
      await conn.rollback();
      return res.status(404).json({ error: 'Compte actif introuvable dans cette entreprise.' });
    }
    if (Number(account.classe) !== expectedClass) {
      await conn.rollback();
      return res.status(400).json({
        error: 'Une vente doit être affectée à un compte de classe 7 et une dépense à un compte de classe 6.',
        code: 'CLASSE_COMPTE_CORRESPONDANCE_INVALIDE'
      });
    }

    await conn.query(
      'INSERT INTO pro_compta_correspondances (user_id, type_source, cle_source, compte_id) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE compte_id = VALUES(compte_id)',
      [uid, sourceType, sourceKey, accountIdValue]
    );
    await appendAuditEvent({
      tenantId: uid,
      actorUserId: actor(req),
      eventType: 'accounting.mapping.updated',
      category: 'accounting',
      severity: 'medium',
      entityType: 'accounting_mapping',
      entityId: sourceType + ':' + crypto.createHash('sha256').update(sourceKey).digest('hex').slice(0, 24),
      outcome: 'success',
      ipAddress: req.ip || null,
      userAgent: req.get('user-agent') || null,
      requestId: req.requestId || null,
      metadata: {
        source_type: sourceType,
        account_code: account.code,
        account_class: expectedClass
      }
    }, conn);
    await conn.commit();
    await audit(req, 'comptabilite.correspondance_modifiee', 'compte', accountIdValue, {
      type_source: sourceType,
      cle_source: sourceKey,
      code_compte: account.code
    });
    res.json({ success: true, correspondance: { type_source: sourceType, cle_source: sourceKey, compte_id: account.id, code: account.code, libelle: account.libelle } });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

router.post('/accounting/accounts', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req);
    const code = String(req.body.code || '').trim().slice(0,20), libelle = String(req.body.libelle || '').trim().slice(0,190);
    const classe = Number(req.body.classe), nature = String(req.body.nature || 'debit');
    if (!/^\d{1,8}$/.test(code) || !libelle || !Number.isInteger(classe) || classe < 1 || classe > 8 || !['debit','credit'].includes(nature)) return res.status(400).json({ error: 'Code, libellé, classe 1 à 8 et nature débit/crédit requis.' });
    const lettrable = Boolean(req.body.lettrable);
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [result] = await conn.query(
      'INSERT INTO pro_compta_comptes (user_id, code, libelle, classe, nature, lettrable) VALUES (?, ?, ?, ?, ?, ?)',
      [uid, code, libelle, classe, nature, lettrable ? 1 : 0]
    );
    await appendAuditEvent({
      tenantId: uid,
      actorUserId: actor(req),
      eventType: 'accounting.account.created',
      category: 'accounting',
      severity: 'medium',
      entityType: 'accounting_account',
      entityId: result.insertId,
      outcome: 'success',
      ipAddress: req.ip || null,
      userAgent: req.get('user-agent') || null,
      requestId: req.requestId || null,
      metadata: {
        account_code: code,
        account_class: classe,
        account_nature: nature,
        lettrable
      }
    }, conn);
    await conn.commit();
    res.status(201).json({ id: result.insertId, code, libelle });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Ce numéro de compte existe déjà.' });
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

router.post('/accounting/entries', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req), lines = Array.isArray(req.body.lignes) ? req.body.lignes : [];
    const label = String(req.body.libelle || '').trim().slice(0,255);
    const date = optionalIsoDate(req.body.date_ecriture);
    if (!idOk(req.body.journal_id) || !label || date === undefined || !date || lines.length < 2 || lines.length > 100) return res.status(400).json({ error: 'Journal, date, libellé et au moins deux lignes sont obligatoires.' });
    let debitCents = 0n, creditCents = 0n;
    const clean = [];
    for (const line of lines) {
      const account = Number(line.compte_id);
      const debitLineCents = accountingAmountToCents(line.debit ?? 0);
      const creditLineCents = accountingAmountToCents(line.credit ?? 0);
      if (!idOk(account) || debitLineCents === null || creditLineCents === null ||
          (debitLineCents > 0n && creditLineCents > 0n) ||
          (debitLineCents === 0n && creditLineCents === 0n)) {
        return res.status(400).json({ error: 'Chaque ligne doit avoir un compte et un seul montant débit ou crédit positif, valide et au centime.' });
      }
      debitCents += debitLineCents;
      creditCents += creditLineCents;
      clean.push({
        account,
        d: Number(debitLineCents) / 100,
        c: Number(creditLineCents) / 100,
        label: String(line.libelle || label).slice(0,255),
        tiers: optionalText(line.tiers,190)
      });
    }
    if (debitCents > 99999999999900n || creditCents > 99999999999900n) {
      return res.status(400).json({ error: 'Le total de l’écriture dépasse le plafond comptable autorisé.' });
    }
    if (debitCents !== creditCents) {
      return res.status(400).json({ error: 'Écriture déséquilibrée : total débit et crédit doivent être identiques.' });
    }
    const debit = Number(debitCents) / 100;
    const credit = Number(creditCents) / 100;
    conn = await pool.getConnection();
    await conn.beginTransaction();
    // Les écritures manuelles sont elles aussi un historique qui fige la devise.
    const [[account]] = await conn.query('SELECT id, fuseau_horaire FROM users WHERE id = ? FOR UPDATE', [uid]);
    if (!account) { await conn.rollback(); return res.status(404).json({ error: 'Entreprise introuvable.' }); }
    const [journalRows] = await conn.query('SELECT id, code FROM pro_compta_journaux WHERE id = ? AND user_id = ? AND actif = 1', [req.body.journal_id, uid]);
    if (!journalRows.length) { await conn.rollback(); return res.status(400).json({ error: 'Journal invalide.' }); }
    const ids = [...new Set(clean.map(line => line.account))];
    const [accounts] = await conn.query(`SELECT id FROM pro_compta_comptes WHERE user_id = ? AND actif = 1 AND id IN (${ids.map(() => '?').join(',')})`, [uid, ...ids]);
    if (accounts.length !== ids.length) { await conn.rollback(); return res.status(400).json({ error: 'Un compte comptable ne appartient pas à cette entreprise ou est inactif.' }); }
    assertNotFuture(date, account.fuseau_horaire);
    await assertPeriodOpen(conn, uid, date);
    const numero = await allocateEntryNumber(conn, uid, req.body.journal_id, date);
    const [entry] = await conn.query(
      "INSERT INTO pro_compta_ecritures (user_id, journal_id, numero, date_ecriture, reference, libelle, statut, total_debit, total_credit, acteur_user_id, validee_le) VALUES (?, ?, ?, ?, ?, ?, 'validee', ?, ?, ?, NOW())",
      [uid, req.body.journal_id, numero, date, optionalText(req.body.reference,120), label, debit, credit, actor(req)]
    );
    for (const line of clean) {
      await conn.query('INSERT INTO pro_compta_lignes (user_id, ecriture_id, compte_id, libelle, debit, credit, tiers) VALUES (?, ?, ?, ?, ?, ?, ?)', [uid, entry.insertId, line.account, line.label, line.d, line.c, line.tiers]);
    }
    await appendAuditEvent({
      tenantId: uid,
      actorUserId: actor(req),
      eventType: 'accounting.manual_entry.created',
      category: 'accounting',
      severity: 'medium',
      entityType: 'accounting_entry',
      entityId: entry.insertId,
      outcome: 'success',
      ipAddress: req.ip || null,
      userAgent: req.get('user-agent') || null,
      requestId: req.requestId || null,
      metadata: {
        journal_code: journalRows[0].code,
        entry_number: numero,
        line_count: clean.length,
        total_debit: debit,
        total_credit: credit
      }
    }, conn);
    await conn.commit();
    await audit(req, 'comptabilite.ecriture_validee', 'ecriture', entry.insertId, { numero, debit, credit });
    res.status(201).json({ id: entry.insertId, numero, statut: 'validee', total_debit: debit, total_credit: credit });
  } catch (err) {
    if (conn) await conn.rollback();
    if (err.code === 'PERIODE_CLOTUREE') return res.status(409).json({ error: err.message, code: err.code });
    if (err.code === 'DATE_FUTURE') return res.status(400).json({ error: err.message, code: err.code });
    next(err);
  } finally { if (conn) conn.release(); }
});

router.get('/accounting/period', async (req, res, next) => {
  try {
    const closed = await getClosedThrough(pool, owner(req));
    res.json({ cloture_jusqu_au: closed });
  } catch (err) { next(err); }
});

// Clôture irréversible : la date ne peut qu'avancer et ne peut pas être dans le futur.
router.post('/accounting/close-period', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req);
    const date = optionalIsoDate(req.body.cloture_jusqu_au);
    if (date === undefined || !date) return res.status(400).json({ error: 'Date de clôture invalide.', code: 'DATE_CLOTURE_INVALIDE' });
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [[account]] = await conn.query('SELECT id, fuseau_horaire FROM users WHERE id = ? FOR UPDATE', [uid]);
    if (!account) { await conn.rollback(); return res.status(404).json({ error: 'Entreprise introuvable.' }); }
    const today = { d: localDateString(account.fuseau_horaire || 'Africa/Dakar') };
    if (String(date).slice(0, 10) >= today.d) {
      await conn.rollback();
      return res.status(400).json({ error: 'La clôture doit porter sur une date passée.', code: 'DATE_CLOTURE_FUTURE' });
    }
    const previous = await getClosedThrough(conn, uid);
    if (previous && String(date).slice(0, 10) <= previous) {
      await conn.rollback();
      return res.status(409).json({ error: 'Une période déjà clôturée ne peut pas être rouverte ni raccourcie.', code: 'CLOTURE_REGRESSION', cloture_jusqu_au: previous });
    }
    await conn.query(
      'INSERT INTO pro_compta_periodes (user_id, cloture_jusqu_au, acteur_user_id) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE cloture_jusqu_au = VALUES(cloture_jusqu_au), acteur_user_id = VALUES(acteur_user_id)',
      [uid, date, actor(req)]
    );
    await appendAuditEvent({
      tenantId: uid, actorUserId: actor(req), eventType: 'accounting.period.closed', category: 'accounting', severity: 'high',
      entityType: 'accounting_period', entityId: uid, outcome: 'success',
      ipAddress: req.ip || null, userAgent: req.get('user-agent') || null, requestId: req.requestId || null,
      metadata: { closed_through: String(date).slice(0, 10), previous_closed_through: previous }
    }, conn);
    await conn.commit();
    res.json({ cloture_jusqu_au: String(date).slice(0, 10), precedente: previous });
  } catch (err) {
    if (conn) await conn.rollback();
    next(err);
  } finally { if (conn) conn.release(); }
});

// Contrepassation : écriture inverse liée à l'originale (l'originale n'est jamais modifiée).
router.post('/accounting/entries/:id/reverse', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req);
    if (!idOk(req.params.id)) return res.status(400).json({ error: 'Écriture invalide.' });
    const motif = String(req.body.motif || '').trim().slice(0, 255);
    if (!motif) return res.status(400).json({ error: 'Le motif de la contrepassation est obligatoire.', code: 'MOTIF_OBLIGATOIRE' });
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [[account]] = await conn.query('SELECT id, fuseau_horaire FROM users WHERE id = ? FOR UPDATE', [uid]);
    if (!account) { await conn.rollback(); return res.status(404).json({ error: 'Entreprise introuvable.' }); }
    const [entries] = await conn.query(
      "SELECT id, journal_id, numero, total_debit, total_credit FROM pro_compta_ecritures WHERE id = ? AND user_id = ? AND statut = 'validee' LIMIT 1 FOR UPDATE",
      [Number(req.params.id), uid]
    );
    if (!entries.length) { await conn.rollback(); return res.status(404).json({ error: 'Écriture introuvable.' }); }
    const original = entries[0];
    const [already] = await conn.query(
      'SELECT original_id FROM pro_compta_contrepassations WHERE user_id = ? AND (original_id = ? OR contrepassation_id = ?) LIMIT 1',
      [uid, original.id, original.id]
    );
    if (already.length) {
      await conn.rollback();
      return res.status(409).json({ error: 'Cette écriture est déjà contrepassée ou est elle-même une contrepassation.', code: 'DEJA_CONTREPASSEE' });
    }
    const [lines] = await conn.query(
      'SELECT compte_id, libelle, debit, credit, tiers, facture_id, paiement_id FROM pro_compta_lignes WHERE ecriture_id = ? AND user_id = ? ORDER BY id',
      [original.id, uid]
    );
    if (lines.length < 2) { await conn.rollback(); return res.status(409).json({ error: 'Écriture sans lignes exploitables.' }); }
    const requestedDate = req.body.date_ecriture === undefined
      ? localDateString(account.fuseau_horaire || 'Africa/Dakar')
      : optionalIsoDate(req.body.date_ecriture);
    if (!requestedDate) { await conn.rollback(); return res.status(400).json({ error: 'Date de contrepassation invalide.' }); }
    assertNotFuture(requestedDate, account.fuseau_horaire);
    await assertPeriodOpen(conn, uid, requestedDate);
    const numero = await allocateEntryNumber(conn, uid, original.journal_id, requestedDate);
    const label = ('Contrepassation de ' + original.numero + ' — ' + motif).slice(0, 255);
    const [entry] = await conn.query(
      "INSERT INTO pro_compta_ecritures (user_id, journal_id, numero, date_ecriture, reference, libelle, statut, total_debit, total_credit, acteur_user_id, validee_le) VALUES (?, ?, ?, ?, ?, ?, 'validee', ?, ?, ?, NOW())",
      [uid, original.journal_id, numero, requestedDate, original.numero, label, original.total_credit, original.total_debit, actor(req)]
    );
    for (const line of lines) {
      await conn.query(
        'INSERT INTO pro_compta_lignes (user_id, ecriture_id, compte_id, libelle, debit, credit, tiers, facture_id, paiement_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [uid, entry.insertId, line.compte_id, ('Contrepassation — ' + line.libelle).slice(0, 255), line.credit, line.debit, line.tiers || null, line.facture_id || null, line.paiement_id || null]
      );
    }
    await conn.query(
      'INSERT INTO pro_compta_contrepassations (user_id, original_id, contrepassation_id, motif, acteur_user_id) VALUES (?, ?, ?, ?, ?)',
      [uid, original.id, entry.insertId, motif, actor(req)]
    );
    await appendAuditEvent({
      tenantId: uid, actorUserId: actor(req), eventType: 'accounting.entry.reversed', category: 'accounting', severity: 'high',
      entityType: 'accounting_entry', entityId: entry.insertId, outcome: 'success',
      ipAddress: req.ip || null, userAgent: req.get('user-agent') || null, requestId: req.requestId || null,
      metadata: { original_entry_id: original.id, original_entry_number: original.numero, reversal_entry_number: numero, line_count: lines.length }
    }, conn);
    await conn.commit();
    res.status(201).json({ id: entry.insertId, numero, original_id: original.id, statut: 'validee' });
  } catch (err) {
    if (conn) await conn.rollback();
    if (err.code === 'PERIODE_CLOTUREE') return res.status(409).json({ error: err.message, code: err.code });
    if (err.code === 'DATE_FUTURE') return res.status(400).json({ error: err.message, code: err.code });
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Cette écriture est déjà contrepassée.', code: 'DEJA_CONTREPASSEE' });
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

const MAX_EVOLUTION_MONTHS = 24;

router.get('/accounting/evolution', async (req, res, next) => {
  try {
    const from = optionalIsoDate(req.query.from), to = optionalIsoDate(req.query.to);
    if (from === undefined || to === undefined || !from || !to || from > to) {
      return res.status(400).json({ error: 'Période invalide.' });
    }
    const monthSpan = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 +
      Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;
    if (monthSpan > MAX_EVOLUTION_MONTHS) {
      return res.status(400).json({ error: 'Période trop longue : ' + MAX_EVOLUTION_MONTHS + ' mois maximum.' });
    }
    const [rows] = await pool.query(
      `SELECT DATE_FORMAT(e.date_ecriture, '%Y-%m') AS periode,
        ROUND(COALESCE(SUM(e.total_debit), 0), 2) AS total_debit,
        ROUND(COALESCE(SUM(e.total_credit), 0), 2) AS total_credit,
        COUNT(*) AS nombre_ecritures
       FROM pro_compta_ecritures e
       WHERE e.user_id = ? AND e.statut = 'validee'
         AND e.date_ecriture >= ? AND e.date_ecriture <= ?
       GROUP BY DATE_FORMAT(e.date_ecriture, '%Y-%m')
       ORDER BY DATE_FORMAT(e.date_ecriture, '%Y-%m')`,
      [owner(req), from, to]
    );
    res.json({ evolution: rows, periode: { from, to } });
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
    if (err.code === 'DATE_FUTURE') return res.status(400).json({ error: err.message, code: err.code });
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
    if (err.code === 'DATE_FUTURE') return res.status(400).json({ error: err.message, code: err.code });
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
    if (err.code === 'DATE_FUTURE') return res.status(400).json({ error: err.message, code: err.code });
    if (err.code === 'DEPENSE_NON_COMPTABILISABLE') return res.status(404).json({ error: 'Dépense supprimée avant comptabilisation.' });
    if (err.code === 'DEPENSE_MODIFIEE') return res.status(409).json({ error: 'La dépense a changé; actualisez puis relancez la comptabilisation.' });
    if (err.status === 409 && err.code) return res.status(409).json({ error: err.message, code: err.code });
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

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
  let conn;
  try {
    const uid = owner(req);
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [result] = await conn.query(
      'UPDATE pro_customer_portal_access SET revoked_at = NOW() WHERE user_id = ? AND client_id = ? AND revoked_at IS NULL',
      [uid, req.params.id]
    );
    if (result.affectedRows > 0) {
      await appendAuditEvent({
        tenantId: uid,
        actorUserId: actor(req),
        eventType: 'customer_portal.access.revoked',
        category: 'crm',
        severity: 'medium',
        entityType: 'customer_portal_access',
        entityId: req.params.id,
        outcome: 'success',
        ipAddress: req.ip || null,
        userAgent: req.get('user-agent') || null,
        requestId: req.requestId || null,
        metadata: { revoked_count: Number(result.affectedRows) }
      }, conn);
    }
    await conn.commit();
    await audit(req, 'portail.client_revoque', 'client', req.params.id, { acces_revoques: result.affectedRows });
    res.json({ success: true, acces_revoques: result.affectedRows });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    next(err);
  } finally {
    if (conn) conn.release();
  }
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
  let conn;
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
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [clients] = await conn.query(
      'SELECT id FROM clients WHERE id = ? AND user_id = ? FOR UPDATE',
      [clientId, uid]
    );
    if (!clients.length) {
      await conn.rollback();
      return res.status(404).json({ error: 'Client introuvable dans cette entreprise.' });
    }
    const statut = type === 'tache' || dueAt ? 'a_faire' : 'terminee';
    const [result] = await conn.query(
      'INSERT INTO pro_crm_activities (user_id, client_id, acteur_user_id, type, titre, description, statut, due_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [uid, clientId, actor(req), type, titre, description, statut, dueAt, statut === 'terminee' ? new Date() : null]
    );
    await appendAuditEvent({
      tenantId: uid,
      actorUserId: actor(req),
      eventType: 'crm.activity.created',
      category: 'crm',
      entityType: 'crm_activity',
      entityId: result.insertId,
      outcome: 'success',
      ipAddress: req.ip || null,
      userAgent: req.get('user-agent') || null,
      requestId: req.requestId || null,
      metadata: {
        client_id: clientId,
        activity_type: type,
        initial_status: statut,
        due_date_set: Boolean(dueAt),
        description_present: Boolean(description)
      }
    }, conn);
    await conn.commit();
    await audit(req, 'crm.activite_creee', 'client', clientId, { activite_id: result.insertId, type });
    res.status(201).json({ id: result.insertId, client_id: clientId, type, titre, statut });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

router.put('/crm/activities/:id', async (req, res, next) => {
  let conn;
  try {
    const uid = owner(req);
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [rows] = await conn.query(
      'SELECT id, statut, titre, description, due_at FROM pro_crm_activities WHERE id = ? AND user_id = ? FOR UPDATE',
      [req.params.id, uid]
    );
    if (!rows.length) {
      await conn.rollback();
      return res.status(404).json({ error: 'Activité CRM introuvable.' });
    }
    const current = rows[0], status = req.body.statut;
    if (status !== undefined && !['a_faire','terminee','annulee'].includes(status)) {
      await conn.rollback();
      return res.status(400).json({ error: 'Statut CRM invalide.' });
    }
    const title = req.body.titre === undefined ? null : String(req.body.titre).trim().slice(0, 190);
    if (title !== null && !title) {
      await conn.rollback();
      return res.status(400).json({ error: 'Le titre ne peut pas être vide.' });
    }
    const dueAt = req.body.due_at === undefined ? null : (req.body.due_at ? new Date(req.body.due_at) : null);
    if (dueAt && Number.isNaN(dueAt.getTime())) {
      await conn.rollback();
      return res.status(400).json({ error: 'Date de rappel invalide.' });
    }

    const changedFields = [];
    if (title !== null && title !== current.titre) changedFields.push('titre');
    if (req.body.description !== undefined &&
        optionalText(req.body.description, 10000) !== current.description) changedFields.push('description');
    if (status !== undefined && status !== current.statut) changedFields.push('statut');
    if (req.body.due_at !== undefined) {
      const oldDueAt = current.due_at ? new Date(current.due_at).getTime() : null;
      const newDueAt = dueAt ? dueAt.getTime() : null;
      if (oldDueAt !== newDueAt) changedFields.push('due_at');
    }

    await conn.query(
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
    if (changedFields.length) {
      await appendAuditEvent({
        tenantId: uid,
        actorUserId: actor(req),
        eventType: 'crm.activity.updated',
        category: 'crm',
        entityType: 'crm_activity',
        entityId: current.id,
        outcome: 'success',
        ipAddress: req.ip || null,
        userAgent: req.get('user-agent') || null,
        requestId: req.requestId || null,
        metadata: {
          changed_fields: changedFields,
          resulting_status: status || current.statut
        }
      }, conn);
    }
    await conn.commit();
    await audit(req, 'crm.activite_modifiee', 'activite', req.params.id, { statut: status || current.statut });
    res.json({ success: true });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    next(err);
  } finally {
    if (conn) conn.release();
  }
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
      'SELECT pays_code, langue, devise, fuseau_horaire, format_date, regime_fiscal FROM users WHERE id = ? FOR UPDATE',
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
    const changedFields = [
      ['pays_code', String(company.pays_code || 'SN').toUpperCase(), country],
      ['langue', String(company.langue || 'fr').toLowerCase(), language],
      ['devise', currentCurrency, currency],
      ['fuseau_horaire', String(company.fuseau_horaire || 'Africa/Dakar'), timezone],
      ['format_date', String(company.format_date || 'dd/MM/yyyy'), dateFormat],
      ['regime_fiscal', String(company.regime_fiscal || 'standard'), taxRegime]
    ].filter(([, before, after]) => before !== after).map(([field]) => field);
    if (changedFields.length) {
      await appendAuditEvent({
        tenantId: uid,
        actorUserId: actor(req),
        eventType: 'company.localization.updated',
        category: 'settings',
        entityType: 'company',
        entityId: uid,
        outcome: 'success',
        ipAddress: req.ip || null,
        userAgent: req.get('user-agent') || null,
        requestId: req.requestId || null,
        metadata: {
          changed_fields: changedFields,
          country,
          language,
          currency,
          timezone,
          date_format: dateFormat,
          tax_regime: taxRegime
        }
      }, conn);
    }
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
};
