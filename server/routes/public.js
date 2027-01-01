const express = require('express');
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');
const { pool } = require('../config/db');
const { createRateLimitStore } = require('../config/rate-limit-store');
const {
  isValidVerificationCode,
  isPublicTokenFormat,
  isLegacyVerificationCode,
  resolveConsultationAccess
} = require('../services/public-document-tokens');
const { accountingAmountToCents } = require('./professionnel/shared');
const { computeInvoiceBalance, getValidatedCreditNoteTotal } = require('../utils/invoice-balance');
const { localDateString } = require('../utils/local-date');
const { resolveInvoiceStatus } = require('../services/invoice-status');
const { applyDocumentSnapshot, loadInvoiceDocumentSnapshot } = require('../services/invoice-document-snapshot');

const router = express.Router();

// Les réponses des API publiques ne doivent jamais être conservées par un cache,
// un proxy ou l'historique partagé d'un poste, et ne doivent pas transmettre l'URL
// contenant le jeton via le Referer.
router.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  next();
});

// Limite les tentatives de vérification (évite qu'un script balaie des id/codes au hasard).
// Avec Redis, le compteur est partagé entre tous les workers ; sans Redis (tests, petite
// installation), express-rate-limit conserve son store mémoire local.
const verifyLimiter = rateLimit({
  ...createRateLimitStore('public-document'),
  passOnStoreError: true,
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de tentatives. Veuillez réessayer dans quelques minutes.' }
});

// Vérification publique d'une facture/devis (scannée depuis le QR code imprimé sur le
// document) : ne révèle que des informations minimales, uniquement si l'identifiant ET le
// code secret correspondent — empêche de deviner l'URL d'un autre document en changeant l'id.
/**
 * @openapi
 * /public/verifier/{id}/{code}:
 *   get:
 *     summary: Vérifie l'authenticité d'une facture/devis à partir du QR code imprimé dessus (aucun compte requis)
 *     description: "Renvoie uniquement les informations de vérification (émetteur, numéro, date, devise, total, montant payé, solde et heure de vérification) — jamais les coordonnées du client ni le détail des lignes."
 *     tags: [Public]
 *     security: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *       - in: path
 *         name: code
 *         required: true
 *         schema: { type: string }
 *         description: "Code de vérification encodé dans le QR code."
 *     responses:
 *       200:
 *         description: Document authentique.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 numero: { type: string }
 *                 type: { type: string, enum: [facture, devis] }
 *                 date_emission: { type: string, format: date }
 *                 total: { type: number }
 *                 devise: { type: string }
 *                 statut: { type: string }
 *                 montant_paye: { type: number }
 *                 solde_restant: { type: number, nullable: true }
 *                 verifie_le: { type: string, format: date-time }
 *                 entreprise: { type: string }
 *       404: { description: "Document introuvable ou code invalide.", content: { application/json: { schema: { $ref: '#/components/schemas/Erreur' } } } }
 */
router.get('/verifier/:id/:code', verifyLimiter, async (req, res, next) => {
  try {
    if (!/^\d+$/.test(String(req.params.id || '')) || !isValidVerificationCode(req.params.code)) {
      return res.status(404).json({ error: 'Document introuvable ou code de vérification invalide.' });
    }
    const [rows] = await pool.query(
      `SELECT f.user_id AS invoice_user_id, f.numero, f.type, f.date_emission, f.date_echeance, f.total, f.devise, f.statut, f.montant_paye, u.entreprise_nom, u.nom as user_nom, u.fuseau_horaire AS company_timezone
       FROM factures f JOIN users u ON u.id = f.user_id
       WHERE f.id = ? AND f.verification_code = ?`,
      [req.params.id, req.params.code]
    );
    const facture = rows[0];
    if (!facture) return res.status(404).json({ error: 'Document introuvable ou code de vérification invalide.' });
    const snapshot = await loadInvoiceDocumentSnapshot(pool, facture.invoice_user_id, req.params.id);
    const issued = snapshot?.document || {};
        const invoiceTotal = issued.total ?? facture.total;
    const type = issued.type || facture.type;
    const credits = type === 'facture'
      ? await getValidatedCreditNoteTotal(pool, facture.invoice_user_id, req.params.id)
      : 0;
    const balance = type === 'facture'
      ? computeInvoiceBalance({ total: invoiceTotal, montant_paye: facture.montant_paye, montant_avoirs_valides: credits })
      : null;
    const statut = resolveInvoiceStatus(
      { ...facture, ...issued, statut: facture.statut, montant_paye: facture.montant_paye, montant_avoirs_valides: credits },
      localDateString(facture.company_timezone || 'Africa/Dakar'));
    const soldeRestant = balance?.balance_valid ? balance.solde_restant : null;

    res.json({
      numero: issued.numero || facture.numero,
      type: issued.type || facture.type,
      date_emission: issued.date_emission || facture.date_emission,
      total: invoiceTotal,
      devise: issued.devise || facture.devise || 'FCFA',
      statut,
      montant_paye: facture.montant_paye,
      montant_avoirs_valides: balance?.montant_avoirs_valides ?? 0,
      total_net_ttc: balance?.total_net_ttc ?? null,
      solde_restant: soldeRestant,
      solde_crediteur_client: balance?.solde_crediteur_client ?? 0,
      etat_reglement: balance?.etat_reglement ?? null,
      verifie_le: new Date().toISOString(),
      entreprise: snapshot?.issuer?.entreprise_nom || snapshot?.issuer?.nom || facture.entreprise_nom || facture.user_nom
    });
  } catch (err) { next(err); }
});

// Consultation publique complète d'une facture/devis (lien envoyé par email au client) :
// lecture seule, sans compte requis, protégée par le même code de vérification que le QR
// code. Contrairement à /verifier, renvoie le détail complet (lignes, informations client)
// puisque c'est le client légitime qui a reçu ce lien précis par email.
/**
 * @openapi
 * /public/consulter/{id}/{code}:
 *   get:
 *     summary: Consultation complète d'une facture/devis via un lien de consultation privé (aucun compte requis)
 *     description: "Renvoie le détail complet (lignes, coordonnées du client et de l'entreprise) — nécessite un jeton de consultation dédié, aléatoire et stocké haché côté serveur, distinct du code QR de vérification minimale."
 *     tags: [Public]
 *     security: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *       - in: path
 *         name: code
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Détail complet du document.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 facture: { $ref: '#/components/schemas/Facture' }
 *                 lignes: { type: array, items: { $ref: '#/components/schemas/LigneFacture' } }
 *       404: { description: "Document introuvable ou lien invalide.", content: { application/json: { schema: { $ref: '#/components/schemas/Erreur' } } } }
 */
router.get('/consulter/:id/:code', verifyLimiter, async (req, res, next) => {
  try {
    const { id } = req.params;
    const token = String(req.params.code || '');
    if (!/^\d+$/.test(String(id || '')) ||
        (!isPublicTokenFormat(token) && !isLegacyVerificationCode(token))) {
      return res.status(404).json({ error: 'Document introuvable ou lien invalide.' });
    }
    const autorise = await resolveConsultationAccess(pool, id, token);
    if (!autorise) return res.status(404).json({ error: 'Document introuvable ou lien invalide.' });

    // Liste explicite de colonnes plutôt que `SELECT f.*` (voir AUDIT_PRODUCTION.md §2.1) :
    // l'ancienne requête renvoyait `verification_code` — le secret qui protège l'accès à cette
    // route — dans sa propre réponse publique, ainsi que les identifiants internes `user_id`/
    // `client_id`. Les coordonnées bancaires de l'entreprise ne sont jamais exposées par cette
    // API publique : elles restent disponibles uniquement dans le PDF/envoyé au client et dans
    // l'espace authentifié de l'entreprise.
    const [rows] = await pool.query(
      `SELECT f.user_id, f.id AS facture_id, f.numero, f.type, f.date_emission, f.date_echeance, f.date_validite,
              f.objet, f.reference_externe, f.conditions_reglement, f.afficher_tampon_non_paye,
              f.devise, f.statut, f.remise,
              f.frais_livraison, f.mode_paiement, f.commentaires, f.sous_total, f.total_tva,
              f.total, f.montant_paye, f.user_id AS invoice_user_id,
              c.nom as client_nom, c.email as client_email, c.telephone as client_telephone, c.adresse as client_adresse,
              u.entreprise_nom, u.nom as user_nom, u.entreprise_adresse, u.entreprise_telephone,
              u.entreprise_email, u.entreprise_logo, u.entreprise_ninea, u.entreprise_rccm,
              u.entreprise_site_web,
              u.entreprise_conditions_reglement, u.entreprise_mentions_legales,
              u.signature_default, u.facture_template, u.facture_personnalisation, u.fuseau_horaire AS company_timezone
       FROM factures f
       JOIN clients c ON c.id = f.client_id AND c.user_id = f.user_id
       JOIN users u ON u.id = f.user_id
       WHERE f.id = ?`,
      [id]
    );
    let facture = rows[0];
    if (!facture) return res.status(404).json({ error: 'Document introuvable ou lien invalide.' });
    const snapshot = await loadInvoiceDocumentSnapshot(pool, facture.invoice_user_id, id);
    const invoiceUserId = facture.invoice_user_id;
    delete facture.invoice_user_id;
    delete facture.user_id;
    delete facture.facture_id;
    if (snapshot) facture = applyDocumentSnapshot(facture, snapshot).facture;
    if (facture.type === 'facture') {
      const montant_avoirs_valides = await getValidatedCreditNoteTotal(pool, invoiceUserId, id);
      Object.assign(facture, computeInvoiceBalance({ total: facture.total, montant_paye: facture.montant_paye, montant_avoirs_valides }));
    }
    facture.statut = resolveInvoiceStatus(facture, localDateString(facture.company_timezone || 'Africa/Dakar'));
    delete facture.company_timezone;
    // Ne jamais exposer les coordonnées bancaires dans cette API publique.
    delete facture.entreprise_banque;
    delete facture.entreprise_rib;
    delete facture.contact_telephone;
    if (typeof facture.facture_personnalisation === 'string') {
      try { facture.facture_personnalisation = JSON.parse(facture.facture_personnalisation); }
      catch (_) { facture.facture_personnalisation = null; }
    }

    // req.params.id reste un identifiant sûr pour cette deuxième requête : la première a
    // déjà confirmé que le jeton de consultation correspond à cette facture.
    let lignes;
    if (snapshot) {
      lignes = snapshot.lines.map(line => ({ ...line }));
    } else {
      const [legacyLines] = await pool.query(
        'SELECT designation, quantite, prix_unitaire, tva, total_ligne FROM facture_lignes WHERE facture_id = ?',
        [id]
      );
      lignes = legacyLines;
    }
    res.json({ facture, lignes });
  } catch (err) { next(err); }
});


 // Demande de paiement publique : le jeton est imprévisible et seul son hash est conservé.
 // Cette page affiche la demande et les coordonnées du commerçant ; elle ne confirme pas
 // un paiement et ne remplace pas une intégration de passerelle de paiement.
 router.get('/paiement/:token', verifyLimiter, async (req, res, next) => {
   try {
     const token = String(req.params.token || '');
     if (!/^[a-f0-9]{64}$/i.test(token)) return res.status(404).json({ error: 'Lien de paiement introuvable ou expiré.' });
     const hash = crypto.createHash('sha256').update(token).digest('hex');
     const [rows] = await pool.query(
       'SELECT l.id, l.montant, l.devise, l.statut, l.expire_at, f.id AS facture_id, f.user_id, f.numero, f.total, f.montant_paye, u.entreprise_nom, u.nom AS user_nom, u.entreprise_telephone, u.entreprise_email, u.entreprise_adresse FROM pro_payment_links l JOIN factures f ON f.id = l.facture_id AND f.user_id = l.user_id JOIN users u ON u.id = l.user_id WHERE l.token_hash = ? AND l.statut = ? AND f.type = \'facture\' AND f.statut <> \'annulee\' AND (l.expire_at IS NULL OR l.expire_at > NOW()) LIMIT 1',
       [hash, 'actif']
     );
     if (!rows.length) return res.status(404).json({ error: 'Lien de paiement introuvable ou expiré.' });
     const item = rows[0];
     const creditsTotal = await getValidatedCreditNoteTotal(pool, item.user_id, item.facture_id);
     const totalCents = accountingAmountToCents(item.total || 0);
     const paidCents = accountingAmountToCents(item.montant_paye || 0);
     const creditsCents = accountingAmountToCents(creditsTotal);
     const linkCents = accountingAmountToCents(item.montant);
     if (totalCents === null || paidCents === null || creditsCents === null || creditsCents > totalCents || linkCents === null) {
       await pool.query("UPDATE pro_payment_links SET statut = 'expire' WHERE id = ? AND statut = 'actif'", [item.id]);
       return res.status(409).json({ error: 'Le solde de cette facture a changé. Demandez un nouveau lien de paiement à l’entreprise.' });
     }
     const netTotalCents = totalCents - creditsCents;
     const remainingCents = netTotalCents > paidCents ? netTotalCents - paidCents : 0n;
     if (remainingCents < linkCents) {
       await pool.query("UPDATE pro_payment_links SET statut = 'expire' WHERE id = ? AND statut = 'actif'", [item.id]);
       return res.status(409).json({ error: 'Le solde de cette facture a changé. Demandez un nouveau lien de paiement à l’entreprise.' });
     }
     const remaining = Number(remainingCents) / 100;
     res.json({
       entreprise: item.entreprise_nom || item.user_nom,
       telephone: item.entreprise_telephone,
       email: item.entreprise_email,
       adresse: item.entreprise_adresse,
       facture: item.numero,
       montant: Number(item.montant),
       devise: item.devise,
       statut: item.statut,
       expiration: item.expire_at,
       solde_facture: remaining,
       type: 'demande_de_paiement'
     });
   } catch (err) { next(err); }
 });

router.get('/page-visibility',async(req,res,next)=>{
  try{
    const [rows]=await pool.query("SELECT setting_key,setting_value FROM sunupilot_admin_settings WHERE setting_key LIKE 'page:%'");
    const hidden_pages=rows.filter(row=>{
      let value=row.setting_value;
      if(typeof value==='string'){try{value=JSON.parse(value);}catch(_){value=null;}}
      return value&&value.visible===false;
    }).map(row=>row.setting_key.slice(5));
    res.set('Cache-Control','no-store');
    res.json({hidden_pages});
  }catch(err){next(err);}
});


router.get('/platform-notice', async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  try {
    const [rows] = await pool.query(
      "SELECT setting_value FROM sunupilot_admin_settings WHERE setting_key = 'platform:notice' LIMIT 1"
    );
    let value = rows[0]?.setting_value || null;
    if (typeof value === 'string') {
      try { value = JSON.parse(value); } catch (_) { value = null; }
    }
    if (!value || typeof value !== 'object' || value.enabled !== true ||
        !['info', 'warning', 'maintenance'].includes(value.severity)) {
      return res.json({ notice: null });
    }
    const parseUtc = date => {
      if (!date) return null;
      const raw = String(date).trim();
      const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw)
        ? raw.replace(' ', 'T') + 'Z'
        : raw;
      const parsed = Date.parse(normalized);
      return Number.isFinite(parsed) ? parsed : NaN;
    };
    const starts = parseUtc(value.starts_at);
    const ends = parseUtc(value.ends_at);
    const now = Date.now();
    if (starts === null || Number.isFinite(starts)) {
      if (starts !== null && starts > now) return res.json({ notice: null });
    } else return res.json({ notice: null });
    if (ends === null || Number.isFinite(ends)) {
      if (ends !== null && ends <= now) return res.json({ notice: null });
    } else return res.json({ notice: null });
    res.json({
      notice: {
        id: String(value.id || ''),
        title: String(value.title || '').slice(0, 120),
        message: String(value.message || '').slice(0, 600),
        severity: value.severity
      }
    });
  } catch (err) { next(err); }
});


module.exports = router;
