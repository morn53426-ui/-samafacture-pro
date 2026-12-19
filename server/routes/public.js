const express = require('express');
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');
const { pool } = require('../config/db');
const { createRateLimitStore } = require('../config/rate-limit-store');
const { isWellFormedToken, resolveInvoiceAccess } = require('../services/invoice-access');

const router = express.Router();

// Toutes les réponses publiques contiennent des données de facturation ou des secrets en URL :
// jamais de mise en cache (navigateur, proxy, CDN) et aucun Referer sortant.
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.set('Pragma', 'no-cache');
  res.set('Referrer-Policy', 'no-referrer');
  res.set('X-Robots-Tag', 'noindex, nofollow');
  next();
});

// Limite les tentatives de vérification (évite qu'un script balaie des id/codes au hasard).
// Compteur partagé via Redis lorsque REDIS_URL est défini (plusieurs workers) ; sinon mémoire locale.
const verifyLimiter = rateLimit({
  ...createRateLimitStore('public-verify'),
  windowMs: 15 * 60 * 1000,
  max: 60,
  passOnStoreError: true,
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
    const [rows] = await pool.query(
      `SELECT f.numero, f.type, f.date_emission, f.total, f.devise, f.statut, f.montant_paye, u.entreprise_nom, u.nom as user_nom
       FROM factures f JOIN users u ON u.id = f.user_id
       WHERE f.id = ? AND f.verification_code = ?`,
      [req.params.id, req.params.code]
    );
    const facture = rows[0];
    if (!facture) return res.status(404).json({ error: 'Document introuvable ou code de vérification invalide.' });

    res.json({
      numero: facture.numero,
      type: facture.type,
      date_emission: facture.date_emission,
      total: facture.total,
      devise: facture.devise || 'FCFA',
      statut: facture.statut,
      montant_paye: facture.montant_paye,
      solde_restant: facture.type === 'devis' ? null : Math.max(0, Number(facture.total || 0) - Number(facture.montant_paye || 0)),
      verifie_le: new Date().toISOString(),
      entreprise: facture.entreprise_nom || facture.user_nom
    });
  } catch (err) { next(err); }
});

// Consultation détaillée d'une facture/devis (lien privé envoyé volontairement au client) :
// lecture seule, sans compte requis, protégée par un JETON PRIVÉ de 32 octets, distinct du
// code court du QR code (qui ne donne accès qu'à /verifier). Le jeton est expirable et
// révocable ; seule son empreinte SHA-256 est stockée. Les anciens liens fondés sur le code du
// QR sont refusés (404) : le propriétaire doit émettre un nouveau lien. Les coordonnées
// bancaires (banque, RIB) ne sont jamais renvoyées par une route publique.
/**
 * @openapi
 * /public/consulter/{id}/{code}:
 *   get:
 *     summary: Consultation détaillée d'une facture/devis via le lien privé envoyé au client (aucun compte requis)
 *     description: "Renvoie le détail (lignes, coordonnées du client, identité de l'entreprise) — protégée par un jeton privé de 64 caractères hexadécimaux, expirable et révocable, DIFFÉRENT du code du QR code. Les coordonnées bancaires ne sont jamais renvoyées."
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
    const notFound = () => res.status(404).json({ error: 'Document introuvable ou lien invalide.' });
    // Jeton mal formé (dont l'ancien code court du QR code) : refus sans accès à la base.
    if (!isWellFormedToken(req.params.code) || !/^\d+$/.test(req.params.id)) return notFound();
    const access = await resolveInvoiceAccess({ factureId: req.params.id, token: req.params.code });
    if (!access) return notFound();

    // Liste explicite de colonnes plutôt que `SELECT f.*` (voir AUDIT_PRODUCTION.md §2.1) :
    // l'ancienne requête renvoyait `verification_code` — le secret qui protège l'accès à cette
    // route — dans sa propre réponse publique, ainsi que les identifiants internes `user_id`/
    // `client_id`. Chaque champ ci-dessous a été vérifié comme effectivement utilisé par
    // public/consulter.html avant d'être gardé.
    const [rows] = await pool.query(
      `SELECT f.numero, f.type, f.date_emission, f.date_echeance, f.date_validite,
              f.objet, f.reference_externe, f.conditions_reglement, f.devise, f.statut, f.remise,
              f.frais_livraison, f.mode_paiement, f.commentaires, f.sous_total, f.total_tva,
              f.total, f.montant_paye,
              c.nom as client_nom, c.adresse as client_adresse,
              u.entreprise_nom, u.nom as user_nom, u.entreprise_adresse, u.entreprise_telephone,
              u.entreprise_email, u.entreprise_logo, u.entreprise_ninea, u.entreprise_rccm,
              u.entreprise_site_web,
              u.entreprise_conditions_reglement, u.entreprise_mentions_legales,
              u.signature_default, u.facture_template, u.facture_personnalisation
       FROM factures f
       JOIN clients c ON c.id = f.client_id AND c.user_id = f.user_id
       JOIN users u ON u.id = f.user_id
       WHERE f.id = ?`,
      [req.params.id]
    );
    const facture = rows[0];
    if (!facture) return notFound();
    try {
      facture.facture_personnalisation = facture.facture_personnalisation
        ? JSON.parse(facture.facture_personnalisation)
        : null;
    } catch (_) {
      facture.facture_personnalisation = null;
    }

    // req.params.id reste sûr ici : l'accès (id + jeton valide) a été confirmé plus haut.
    const [lignes] = await pool.query('SELECT designation, quantite, prix_unitaire, tva, total_ligne FROM facture_lignes WHERE facture_id = ?', [req.params.id]);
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
       'SELECT l.id, l.montant, l.devise, l.statut, l.expire_at, f.numero, f.total, f.montant_paye, u.entreprise_nom, u.nom AS user_nom, u.entreprise_telephone, u.entreprise_email, u.entreprise_adresse FROM pro_payment_links l JOIN factures f ON f.id = l.facture_id AND f.user_id = l.user_id JOIN users u ON u.id = l.user_id WHERE l.token_hash = ? AND l.statut = ? AND (l.expire_at IS NULL OR l.expire_at > NOW()) LIMIT 1',
       [hash, 'actif']
     );
     if (!rows.length) return res.status(404).json({ error: 'Lien de paiement introuvable ou expiré.' });
     const item = rows[0];
     const remaining = Math.max(0, Number(item.total) - Number(item.montant_paye));
     if (remaining + 0.001 < Number(item.montant)) {
       await pool.query("UPDATE pro_payment_links SET statut = 'expire' WHERE id = ? AND statut = 'actif'", [item.id]);
       return res.status(409).json({ error: 'Le solde de cette facture a changé. Demandez un nouveau lien de paiement à l’entreprise.' });
     }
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

module.exports = router;
