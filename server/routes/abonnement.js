const express = require('express');
const crypto = require('node:crypto');
const { pool } = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const { captureException } = require('../config/monitoring');
const { appendAuditEvent } = require('../utils/audit-ledger');
const {
  waveConfigured, paydunyaConfigured, verifierSignatureWave, consulterSessionWave,
  verifierHashPaydunya, confirmerFacturePaydunya,
  orangeConfigured, chercherPaiementOrange, creerPaiementOrange, ORANGE_VALIDITE_SECONDES,
  flutterwaveConfigured, creerPaiementFlutterwave, verifierHashFlutterwave, verifierTransactionFlutterwave
} = require('../config/payments');

const billing = require('../services/saas-billing');
const { METHODS, adminEnabledMethods, availableMethods } = require('../services/payment-methods');
const { creerSessionWave } = require('../config/payments');

const router = express.Router();

// Indique au frontend quels moyens de paiement afficher (les boutons restent masqués
// tant que les clés correspondantes ne sont pas renseignées dans .env).
/**
 * @openapi
 * /abonnement/moyens-disponibles:
 *   get:
 *     summary: Décrit la disponibilité du paiement mensuel des plans
 *     tags: [Abonnement]
 *     responses:
 *       200:
 *         description: Disponibilité et tarifs.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 wave:
 *                   type: boolean
 *                 paydunya:
 *                   type: boolean
 *                 tarifs:
 *                   type: object
 *                   properties:
 *                     starter:
 *                       type: integer
 *                     pro:
 *                       type: integer
 *                     entreprise:
 *                       type: integer
 *                 facturation:
 *                   type: object
 *                   properties:
 *                     mode:
 *                       type: string
 *                       enum: [mensuel_renouvellement_automatique_en_preparation]
 *                     renouvellement_automatique:
 *                       type: boolean
 *                     expiration_automatique:
 *                       type: boolean
 *                     acces_jusqua_changement_manuel:
 *                       type: boolean
 *                     activation:
 *                       type: string
 *                       enum: [apres_confirmation]
 *                     disponible:
 *                       type: boolean
 */
router.get('/moyens-disponibles', requireAuth, async (req, res, next) => {
  let catalogue;
  try {
    catalogue = await billing.getCatalogue();
  } catch (err) { return next(err); }
  if (billing.isPrepaidCheckoutEnabled()) {
    let disponibles;
    try {
      disponibles = await availableMethods();
    } catch (err) { return next(err); }
    return res.json({
      ...disponibles,
      paydunya: false,
      tarifs: Object.fromEntries(catalogue.flatMap(f => f.durations.filter(d => d.months === 1).map(d => [f.plan, d.amount]))),
      catalogue,
      facturation: {
        mode: 'prepaye', renouvellement_automatique: false, expiration_automatique: true,
        acces_jusqua_changement_manuel: false, activation: 'apres_confirmation',
        disponible: Object.values(disponibles).some(Boolean)
      }
    });
  }
  res.json({
    catalogue,
    // Le checkout actuellement intégré par Wave/PayDunya est ponctuel : ne pas afficher
    // ses boutons tant que le renouvellement mensuel autorisé n'est pas opérationnel.
    wave: false,
    paydunya: false,
    tarifs: {},
    facturation: {
      mode: 'mensuel_renouvellement_automatique_en_preparation',
      renouvellement_automatique: true,
      expiration_automatique: false,
      acces_jusqua_changement_manuel: false,
      activation: 'apres_confirmation',
      disponible: false
    }
  });
});

// Prépare la demande de paiement mensuel. Aucun checkout ponctuel ne doit être utilisé
// comme substitut d'un mandat récurrent autorisé par le prestataire.
/**
 * @openapi
 * /abonnement/payer:
 *   post:
 *     summary: Refuse temporairement la souscription tant que le paiement récurrent n'est pas disponible
 *     tags: [Abonnement]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [plan, fournisseur]
 *             properties:
 *               plan: { type: string, enum: [starter, pro, entreprise] }
 *               fournisseur: { type: string, enum: [wave, orange_money, carte] }
 *     responses:
 *       400: { description: "Plan ou moyen de paiement invalide.", content: { application/json: { schema: { $ref: '#/components/schemas/Erreur' } } } }
 *       503: { description: "Le renouvellement automatique n'est pas encore disponible ; aucun paiement n'est lancé.", content: { application/json: { schema: { $ref: '#/components/schemas/Erreur' } } } }
 */

// Aperçu d'un code promotionnel : le prix et l'éligibilité sont toujours lus côté serveur.
// Aucun code n'est réservé et aucun paiement n'est créé par cette route.
router.post('/code-promo/preview', requireAuth, async (req, res, next) => {
  const plan=String(req.body?.plan||'');
  const code=String(req.body?.code||'').trim().toUpperCase();
  if(!['starter','pro','entreprise'].includes(plan)||!/^[A-Z0-9_-]{4,40}$/.test(code))
    return res.status(400).json({error:'Formule ou code promotionnel invalide.',code:'PROMO_INPUT_INVALID'});
  try{
    const [prices]=await pool.query(
      "SELECT id,plan,version,interval_months,amount,currency FROM saas_subscription_price_versions "+
      "WHERE plan=? AND statut='active' AND (valid_from IS NULL OR valid_from<=UTC_TIMESTAMP()) "+
      "AND (valid_until IS NULL OR valid_until>UTC_TIMESTAMP()) ORDER BY version DESC LIMIT 1",[plan]
    );
    if(!prices.length)return res.status(503).json({error:'Aucun tarif SaaS publié et approuvé pour cette formule. Le code ne peut pas encore être appliqué.',code:'SAAS_PRICE_NOT_PUBLISHED'});
    const price=prices[0];
    if(price.currency!=='XOF')return res.status(409).json({error:'Cette devise ne prend pas encore en charge les codes promotionnels.',code:'PROMO_CURRENCY_UNSUPPORTED'});
    const [rows]=await pool.query(
      "SELECT c.id AS code_id,c.status AS code_status,c.max_uses AS code_max_uses,c.per_user_limit AS code_per_user_limit,c.reserved_user_id,"+
      "p.id AS promotion_id,p.name,p.discount_type,p.discount_value,p.currency,p.minimum_amount,p.maximum_discount,p.max_uses AS promotion_max_uses,p.per_user_limit AS promotion_per_user_limit,p.target_plan,p.target_user_id,p.new_users_only,p.starts_at,p.ends_at,p.status AS promotion_status "+
      "FROM sunupilot_promo_codes c JOIN sunupilot_promotions p ON p.id=c.promotion_id WHERE c.code=? LIMIT 1",[code]
    );
    const promo=rows[0];
    if(!promo||promo.code_status!=='active'||promo.promotion_status!=='active')return res.status(404).json({error:'Ce code promo est invalide ou désactivé.',code:'PROMO_CODE_UNAVAILABLE'});
    const now=Date.now();
    const starts=promo.starts_at?new Date(String(promo.starts_at).replace(' ','T')+'Z').getTime():null;
    const ends=promo.ends_at?new Date(String(promo.ends_at).replace(' ','T')+'Z').getTime():null;
    if((starts!==null&&starts>now)||(ends!==null&&ends<=now))return res.status(409).json({error:'Ce code promo est hors de sa période de validité.',code:'PROMO_CODE_OUT_OF_DATE'});
    if((promo.target_plan&&promo.target_plan!==plan)||(promo.reserved_user_id&&Number(promo.reserved_user_id)!==Number(req.user.id))||(promo.target_user_id&&Number(promo.target_user_id)!==Number(req.user.id)))
      return res.status(403).json({error:'Ce code promo ne s’applique pas à votre compte ou à cette formule.',code:'PROMO_NOT_ELIGIBLE'});
    // Les tarifs SaaS XOF doivent rester des FCFA entiers. Ne pas arrondir
    // silencieusement une valeur décimale issue d'un tarif mal configuré.
    const base=Number(price.amount);
    if(!Number.isSafeInteger(base)||base<=0)return res.status(409).json({
      error:'Le tarif XOF publié est invalide : le montant doit être un nombre entier de FCFA.',
      code:'SAAS_PRICE_INVALID'
    });
    if(base<Number(promo.minimum_amount||0))return res.status(409).json({error:'Le montant de cette formule ne remplit pas les conditions de la promotion.',code:'PROMO_MINIMUM_NOT_REACHED'});
    if(Number(promo.new_users_only)===1){
      const [[account]]=await pool.query('SELECT created_at FROM users WHERE id=? LIMIT 1',[req.user.id]);
      const created=account?.created_at?new Date(String(account.created_at).replace(' ','T')+'Z').getTime():0;
      if(!created||created<now-30*86400000)return res.status(403).json({error:'Cette offre est réservée aux comptes créés depuis moins de 30 jours.',code:'PROMO_NEW_USERS_ONLY'});
    }
    const [usage]=await pool.query(
      "SELECT COUNT(*) AS promotion_total,SUM(user_id=?) AS promotion_user_total,"+
      "SUM(promo_code_id=?) AS code_total,SUM(promo_code_id=? AND user_id=?) AS code_user_total "+
      "FROM sunupilot_promo_redemptions WHERE promotion_id=? AND status IN ('reserved','applied')",
      [req.user.id,promo.code_id,promo.code_id,req.user.id,promo.promotion_id]
    );
    const stats=usage[0]||{};
    const promotionMax=promo.promotion_max_uses==null?null:Number(promo.promotion_max_uses);
    const codeMax=promo.code_max_uses==null?null:Number(promo.code_max_uses);
    if((promotionMax!==null&&Number(stats.promotion_total)>=promotionMax)||(codeMax!==null&&Number(stats.code_total)>=codeMax))
      return res.status(409).json({error:'Le nombre maximal d’utilisations de cette offre ou de ce code est atteint.',code:'PROMO_LIMIT_REACHED'});
    const userLimits=[Number(promo.promotion_per_user_limit||1),promo.code_per_user_limit==null?null:Number(promo.code_per_user_limit)].filter(Number.isFinite);
    const userLimit=Math.min(...userLimits);
    if(Number(stats.promotion_user_total)>=Number(promo.promotion_per_user_limit||1)||Number(stats.code_user_total)>=userLimit)
      return res.status(409).json({error:'Vous avez déjà utilisé cette promotion le nombre maximal de fois.',code:'PROMO_USER_LIMIT_REACHED'});
    let discount=promo.discount_type==='percent'?Math.floor(base*Math.round(Number(promo.discount_value)*100)/10000):Math.floor(Number(promo.discount_value));
    if(promo.maximum_discount!==null&&promo.maximum_discount!==undefined)discount=Math.min(discount,Math.floor(Number(promo.maximum_discount)));
    discount=Math.max(0,Math.min(base,discount));
    if(!Number.isSafeInteger(discount)||discount<=0)return res.status(409).json({error:'La réduction calculée est nulle ou invalide.',code:'PROMO_ZERO_DISCOUNT'});
    res.json({code,promotion:{id:Number(promo.promotion_id),name:promo.name},plan,currency:price.currency,interval_months:Number(price.interval_months),amount_before:base,discount_amount:discount,amount_after:base-discount,checkout_available:false,notice:'Aucun paiement ne sera lancé : le checkout SaaS reste en attente de validation fournisseur.'});
  }catch(err){next(err);}
});

/**
 * @openapi
 * /abonnement/mon-abonnement:
 *   get:
 *     summary: Formule en cours, historiques et avis d'expiration du compte connecté
 *     tags: [Abonnement]
 *     responses:
 *       200: { description: "Abonnement, périodes, transactions et avis d'expiration." }
 */
router.get('/mon-abonnement', requireAuth, async (req, res, next) => {
  try {
    const [subscriptions] = await pool.query(
      'SELECT id, plan, statut, amount, currency, interval_months, current_period_start, current_period_end FROM saas_subscriptions WHERE user_id = ? ORDER BY current_period_end DESC, id DESC',
      [req.user.id]
    );
    const [periods] = await pool.query(
      'SELECT p.period_start, p.period_end, p.amount, p.currency, p.statut, p.paid_at, s.plan FROM saas_subscription_periods p JOIN saas_subscriptions s ON s.id = p.subscription_id WHERE s.user_id = ? ORDER BY p.id DESC LIMIT 100',
      [req.user.id]
    );
    const [transactions] = await pool.query(
      'SELECT internal_reference AS reference, plan, montant, devise, fournisseur, interval_months, statut, created_at, paid_at FROM abonnement_paiements WHERE user_id = ? ORDER BY id DESC LIMIT 100',
      [req.user.id]
    );
    const active = subscriptions.find(s => s.statut === 'active') || null;
    const last = subscriptions[0];
    let notice = null;
    if (!active && last?.statut === 'expired') {
      notice = { type: 'subscription_expired', key: 'subscription:' + billing.civil(last.current_period_end) };
    } else if (!active && !last && req.user.trial_status === 'expired') {
      notice = { type: 'trial_expired', key: 'trial:' + String(req.user.trial_ends_at).slice(0, 10) };
    }
    res.json({ active, subscriptions, periods, transactions, notice });
  } catch (err) { next(err); }
});

/** Crée (ou reprend) un paiement ponctuel. Rien n'est activé avant la confirmation du prestataire. */
async function demarrerPaiementPrepaye(req, plan, moyen, months) {
  if (!billing.DURATIONS.includes(months)) throw new billing.BillingError('DUREE_INVALIDE', 'Choisissez 1, 3, 6, 9 ou 12 mois.', 400);
  const formule = (await billing.getCatalogue()).find(f => f.plan === plan);
  const tarif = formule.actif && formule.durations.find(d => d.months === months);
  if (!tarif) throw new billing.BillingError('TARIF_NON_PUBLIE', 'Aucun tarif publié pour cette formule et cette durée.');
  if (!METHODS[moyen].configured()) throw new billing.BillingError('FOURNISSEUR_NON_CONFIGURE', 'Ce moyen de paiement n’est pas configuré.', 503);
  // Ne bloque que les nouveaux paiements : les rappels d'un paiement déjà lancé restent traités.
  if (!(await adminEnabledMethods()).has(moyen)) throw new billing.BillingError('MOYEN_DESACTIVE', 'Ce moyen de paiement est momentanément désactivé.', 503);

  const fournisseur = METHODS[moyen].provider;
  // Un QR Orange expire vite : on ne le repropose pas au-delà de sa validité.
  const reprise = moyen === 'orange_money' ? Math.floor(ORANGE_VALIDITE_SECONDES / 60) - 1 : 30;

  const payment = await billing.inTransaction(async conn => {
    await conn.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [req.user.id]);
    const sub = await billing.activeSubscription(conn, req.user.id);
    if (sub && billing.civil(sub.current_period_end) > billing.today() && sub.plan !== plan) {
      throw new billing.BillingError('CHANGEMENT_DE_FORMULE_NON_PRIS_EN_CHARGE',
        'Renouvelez votre formule actuelle, ou changez à son expiration pour ne perdre aucun jour payé.');
    }
    const [[pending]] = await conn.query(
      "SELECT internal_reference, checkout_url, qr_code, created_at >= DATE_SUB(NOW(), INTERVAL 1 MINUTE) AS fresh FROM abonnement_paiements " +
      "WHERE user_id = ? AND plan = ? AND fournisseur = ? AND moyen = ? AND interval_months = ? AND montant = ? AND statut = 'en_attente' " +
      'AND created_at >= DATE_SUB(NOW(), INTERVAL ? MINUTE) ORDER BY id DESC LIMIT 1',
      [req.user.id, plan, fournisseur, moyen, months, tarif.amount, reprise]
    );
    if (pending?.checkout_url) return { reuse: pending };
    if (pending && Number(pending.fresh) === 1) throw new billing.BillingError('PAIEMENT_EN_PREPARATION', 'Un paiement est déjà en cours de préparation. Patientez un instant.');
    const reference = 'SUB-' + crypto.randomUUID();
    const [inserted] = await conn.query(
      'INSERT INTO abonnement_paiements (user_id, plan, montant, devise, fournisseur, moyen, reference, internal_reference, statut, interval_months, price_version_id) ' +
      "VALUES (?, ?, ?, 'XOF', ?, ?, ?, ?, 'en_attente', ?, ?)",
      [req.user.id, plan, tarif.amount, fournisseur, moyen, reference, reference, months, tarif.price_version_id]
    );
    return { id: inserted.insertId, reference };
  });
  if (payment.reuse) return { reference: payment.reuse.internal_reference, checkout_url: payment.reuse.checkout_url, qr_code: payment.reuse.qr_code || undefined };

  const base = String(process.env.APP_URL || '').replace(/\/$/, '');
  const retour = base + '/abonnement-retour.html?ref=' + encodeURIComponent(payment.reference);
  try {
    let providerReference;
    let url;
    let qrCode = null;
    const description = 'Sunupilot ' + formule.nom + ' — ' + months + ' mois';
    if (fournisseur === 'wave') {
      const session = await creerSessionWave({ amount: tarif.amount, reference: payment.reference, successUrl: retour, errorUrl: retour });
      providerReference = session.sessionId;
      url = session.checkoutUrl;
    } else if (fournisseur === 'orange_money') {
      const created = await creerPaiementOrange({
        amount: tarif.amount, reference: payment.reference, successUrl: retour, cancelUrl: retour,
        callbackUrl: base + '/api/abonnement/webhook/orange?ref=' + encodeURIComponent(payment.reference)
      });
      ({ providerRef: providerReference, checkoutUrl: url, qrCode } = created);
    } else {
      const [[client]] = await pool.query('SELECT nom, email FROM users WHERE id = ?', [req.user.id]);
      const created = await creerPaiementFlutterwave({
        amount: tarif.amount, reference: payment.reference, title: 'Abonnement Sunupilot', description,
        customerEmail: client.email, customerName: client.nom, redirectUrl: retour
      });
      ({ providerRef: providerReference, checkoutUrl: url } = created);
    }
    if (!providerReference || !/^https:\/\//.test(String(url))) throw new Error('Réponse du prestataire incomplète.');
    await pool.query('UPDATE abonnement_paiements SET reference = ?, checkout_url = ?, qr_code = ? WHERE id = ?', [providerReference, url, qrCode, payment.id]);
    return { reference: payment.reference, checkout_url: url, qr_code: qrCode || undefined };
  } catch (err) {
    if (err.providerRejected) await marquerPaiementEchoue(payment.id);
    captureException(err);
    throw new billing.BillingError('PRESTATAIRE_INDISPONIBLE', 'Le prestataire de paiement n’a pas pu préparer le règlement. Réessayez.', 502);
  }
}

router.post('/payer', requireAuth, async (req, res, next) => {
  const { plan, fournisseur } = req.body || {};
  if (!['starter', 'pro', 'entreprise'].includes(plan)) {
    return res.status(400).json({ error: 'Plan invalide.' });
  }
  // « paydunya » (tous canaux) n'est plus proposé en prépayé : le client choisit son moyen.
  const autorises = billing.isPrepaidCheckoutEnabled() ? Object.keys(METHODS) : ['wave', 'paydunya', 'orange_money', 'carte'];
  if (!autorises.includes(fournisseur)) {
    return res.status(400).json({ error: 'Moyen de paiement invalide.' });
  }

  if (billing.isPrepaidCheckoutEnabled()) {
    try {
      return res.status(201).json(await demarrerPaiementPrepaye(req, plan, fournisseur, Number(req.body.duree_mois)));
    } catch (err) {
      if (err instanceof billing.BillingError) return res.status(err.status).json({ error: err.message, code: err.code });
      return next(err);
    }
  }

  return res.status(503).json({
    error: 'Les formules payantes sont prévues au mois avec renouvellement automatique. Le prestataire ne confirme pas encore un mandat de débit récurrent utilisable par SamaFacture Pro ; aucun paiement ponctuel ne sera lancé.',
    code: 'PAIEMENT_RECURRENT_NON_CONFIGURE'
  });
});

// Statut d'un paiement (utilisé par la page de retour pour afficher la confirmation).
// On filtre sur internal_reference (stable, générée par nos soins) et non sur `reference`
// (écrasée par l'identifiant du fournisseur une fois la session créée — voir schema.sql).
/**
 * @openapi
 * /abonnement/statut/{reference}:
 *   get:
 *     summary: Statut d'un paiement d'abonnement (utilisé par la page de retour après paiement)
 *     description: "Si le paiement est encore en attente et vient de Wave, une vérification directe auprès de Wave est faite avant de répondre (le webhook peut mettre quelques secondes à arriver)."
 *     tags: [Abonnement]
 *     parameters:
 *       - in: path
 *         name: reference
 *         required: true
 *         schema: { type: string }
 *         description: "Référence interne renvoyée par /abonnement/payer (pas la référence du fournisseur)."
 *     responses:
 *       200:
 *         description: Statut du paiement.
 *         content:
 *           application/json:
 *             schema: { type: object, properties: { statut: { type: string, enum: [en_attente, payee, echouee, expiree, a_rapprocher] }, plan: { type: string } } }
 *       404: { description: "Paiement introuvable.", content: { application/json: { schema: { $ref: '#/components/schemas/Erreur' } } } }
 */
router.get('/statut/:reference', requireAuth, async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      'SELECT * FROM abonnement_paiements WHERE user_id = ? AND internal_reference = ? ORDER BY id DESC LIMIT 1',
      [req.user.id, req.params.reference]
    );
    const paiement = rows[0];
    if (!paiement) return res.status(404).json({ error: 'Paiement introuvable.' });

    // Wave n'envoie pas toujours son webhook instantanément : on vérifie aussi directement
    // auprès de Wave par sécurité si le paiement est encore marqué "en attente".
    if (paiement.statut === 'en_attente' && paiement.fournisseur === 'wave' && waveConfigured()) {
      const session = await consulterSessionWave(paiement.reference);
      // Wave renvoie payment_status='succeeded' et checkout_status='complete' ;
      // un champ générique status='completed' n'appartient pas à l'objet Checkout Session.
      if (session?.payment_status === 'succeeded' &&
          session?.checkout_status === 'complete' &&
          session?.currency === paiement.devise) {
        await confirmerPaiement(paiement, session.amount !== undefined ? Number(session.amount) : undefined);
        const [[refreshed]] = await pool.query('SELECT statut FROM abonnement_paiements WHERE id = ?', [paiement.id]);
        paiement.statut = refreshed?.statut || paiement.statut;
      }
    } else if (paiement.statut === 'en_attente' &&
               paiement.fournisseur === 'paydunya' && paydunyaConfigured()) {
      // Comme pour Wave, la page de retour peut réconcilier un IPN retardé.
      // Seule la réponse authentique de l'API PayDunya permet de confirmer ou d'échouer.
      const confirmation = await confirmerFacturePaydunya(paiement.reference);
      const statutConfirme = String(confirmation?.status || '').toLowerCase();
      if (confirmation?.response_code === '00' && statutConfirme === 'completed') {
        const montantBrut = confirmation.invoice?.total_amount;
        const montant = montantBrut !== undefined ? Number(montantBrut) : undefined;
        await confirmerPaiement(paiement, montant);
      } else if (confirmation?.response_code === '00' &&
                 ['failed', 'cancelled', 'canceled'].includes(statutConfirme)) {
        await marquerPaiementEchoue(paiement.id);
      }
      const [[refreshed]] = await pool.query('SELECT statut FROM abonnement_paiements WHERE id = ?', [paiement.id]);
      paiement.statut = refreshed?.statut || paiement.statut;
    }

    if (paiement.statut === 'en_attente' && ['orange_money', 'flutterwave'].includes(paiement.fournisseur)) {
      await reconcilier(paiement);
      const [[refreshed]] = await pool.query('SELECT statut FROM abonnement_paiements WHERE id = ?', [paiement.id]);
      paiement.statut = refreshed?.statut || paiement.statut;
    }

    res.json({ statut: paiement.statut, plan: paiement.plan });
  } catch (err) { next(err); }
});

/**
 * Enregistre une confirmation fournisseur authentifiée sans activer le plan historique.
 *
 * L'ancienne table abonnement_paiements n'est pas un registre de règlement SaaS :
 * un callback peut confirmer le paiement reçu, mais seul un règlement relié à une
 * période SaaS valide pourra un jour ouvrir un droit. Le moteur de règlement SaaS
 * n'étant pas activé, chaque confirmation valide passe en rapprochement manuel.
 *
 * Les callbacks tardifs sont conservés dans le même état de rapprochement :
 * ils ne sont jamais perdus et n'activent jamais users.plan. Les statuts terminaux
 * restent idempotents et ne créent pas de seconde preuve ni de second audit.
 */
async function confirmerPaiement(paiement, montantConfirme) {
  const montantAttendu = Number(paiement?.montant);
  const montantRecu = montantConfirme === undefined || montantConfirme === null
    ? NaN
    : Number(montantConfirme);

  if (!Number.isFinite(montantRecu) || !Number.isFinite(montantAttendu) ||
      Math.round(montantRecu) !== Math.round(montantAttendu)) {
    const erreur = new Error(
      `Montant de paiement absent ou incohérent pour le paiement #${paiement?.id} (${paiement?.fournisseur}) : reçu ${montantConfirme}, attendu ${paiement?.montant}`
    );
    console.error('⚠️ ', erreur.message, '— traitement refusé.');
    captureException(erreur);
    return false;
  }

  // Paiement prépayé (formule + durée figées à la création) : ouvre ou prolonge l'abonnement.
  // Les anciens paiements sans durée restent mis en rapprochement manuel ci-dessous.
  if (paiement.interval_months && paiement.price_version_id) {
    if (paiement.devise !== 'XOF' || !['wave', 'paydunya', 'orange_money', 'flutterwave'].includes(paiement.fournisseur)) return false;
    return billing.settlePrepaidPayment(paiement.id, paiement.user_id);
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      'SELECT * FROM abonnement_paiements WHERE id = ? FOR UPDATE',
      [paiement.id]
    );
    const courant = rows[0];

    if (!courant || !['en_attente', 'expiree'].includes(courant.statut)) {
      await conn.commit();
      return false;
    }

    const montantEnBase = Number(courant.montant);
    if (!Number.isFinite(montantEnBase) ||
        Math.round(montantRecu) !== Math.round(montantEnBase) ||
        courant.devise !== 'XOF' ||
        !['wave', 'paydunya'].includes(courant.fournisseur)) {
      await conn.rollback();
      const erreur = new Error(
        `Paiement #${courant.id} rejeté : montant, devise ou fournisseur non conforme (reçu ${montantRecu} ${courant.devise}, attendu ${courant.montant} XOF).`
      );
      console.error('⚠️ ', erreur.message);
      captureException(erreur);
      return false;
    }

    const [paymentUpdate] = await conn.query(
      "UPDATE abonnement_paiements SET statut = 'a_rapprocher', paid_at = COALESCE(paid_at, NOW()) " +
      "WHERE id = ? AND statut IN ('en_attente', 'expiree')",
      [courant.id]
    );
    if (paymentUpdate.affectedRows !== 1) {
      await conn.rollback();
      return false;
    }

    const auditDetails = JSON.stringify({
      payment_id: courant.id,
      provider: courant.fournisseur,
      amount: montantRecu,
      currency: courant.devise,
      saas_payment_attempt_id: courant.saas_payment_attempt_id || null,
      reason: courant.saas_payment_attempt_id
        ? 'SAAS_SETTLEMENT_PIPELINE_NOT_ENABLED'
        : 'MISSING_SAAS_PAYMENT_ATTEMPT'
    });
    await conn.query(
      `INSERT INTO saas_subscription_audit_events
         (subscription_id, user_id, event_type, actor_type, details_json)
       VALUES (NULL, ?, 'legacy_payment_quarantined', 'system', ?)`,
      [courant.user_id, auditDetails]
    );

    // Aucun UPDATE users.plan : une période SaaS et un règlement autorisé devront
    // être vérifiés par un service distinct avant toute activation future.
    await appendAuditEvent({
      tenantId: Number(courant.user_id),
      actorUserId: null,
      actorKind: 'system',
      eventType: 'subscription.legacy_payment_quarantined',
      category: 'billing',
      severity: 'medium',
      entityType: 'subscription_payment',
      entityId: String(courant.id),
      outcome: 'failure',
      metadata: {
        provider: courant.fournisseur,
        plan_requested: courant.plan,
        amount: Number(courant.montant),
        currency: courant.devise
      }
    }, conn);
    await conn.commit();
    return true;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}
// Marque un paiement PayDunya comme échoué uniquement après lecture de son statut
// authentique via l'API serveur-à-serveur. Le verrou évite qu'un callback concurrent
// ne remplace un paiement déjà confirmé ou déjà traité.
async function marquerPaiementEchoue(paiementId) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.query(
      'SELECT id, user_id, plan, montant, devise, fournisseur, statut FROM abonnement_paiements WHERE id = ? FOR UPDATE',
      [paiementId]
    );
    if (!rows[0] || rows[0].statut !== 'en_attente') {
      await conn.commit();
      return false;
    }
    const [result] = await conn.query(
      "UPDATE abonnement_paiements SET statut = 'echouee' WHERE id = ? AND statut = 'en_attente'",
      [paiementId]
    );
    if (result.affectedRows !== 1) {
      await conn.rollback();
      return false;
    }
    await appendAuditEvent({
      tenantId: Number(rows[0].user_id),
      actorUserId: null,
      actorKind: 'system',
      eventType: 'subscription.payment_failed',
      category: 'billing',
      severity: 'medium',
      entityType: 'subscription_payment',
      entityId: String(rows[0].id),
      outcome: 'failure',
      metadata: {
        provider: rows[0].fournisseur,
        plan: rows[0].plan,
        amount: Number(rows[0].montant),
        currency: rows[0].devise
      }
    }, conn);
    await conn.commit();
    return true;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

// --- Webhook Wave ---
// Monté sans authentification (Wave n'a pas de jeton de session utilisateur), la sécurité
// repose entièrement sur la vérification de signature HMAC ci-dessous.
/**
 * @openapi
 * /abonnement/webhook/wave:
 *   post:
 *     summary: "Callback Wave (réservé à Wave — non destiné à un appel manuel)"
 *     description: "Non authentifié par JWT : la sécurité repose entièrement sur la signature HMAC envoyée par Wave dans l'en-tête Wave-Signature, vérifiée avant tout traitement."
 *     tags: [Abonnement]
 *     security: []
 *     responses:
 *       200: { description: "Événement traité." }
 *       401: { description: "Signature invalide.", content: { application/json: { schema: { $ref: '#/components/schemas/Erreur' } } } }
 */
router.post('/webhook/wave', async (req, res) => {
  const signature = req.headers['wave-signature'];
  const rawBody = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body);

  if (!verifierSignatureWave(rawBody, signature)) {
    console.warn('⚠️  Webhook Wave reçu avec une signature invalide — ignoré.');
    return res.status(401).json({ error: 'Signature invalide.' });
  }

  try {
    const event = req.body || {};
    const eventType = event.type || event.event;
    const data = event.data || {};

    // Le contrat Wave documente un événement "type" et un Checkout Session
    // avec payment_status='succeeded', checkout_status='complete' et currency='XOF'.
    if (eventType === 'checkout.session.completed' &&
        data.payment_status === 'succeeded' &&
        data.checkout_status === 'complete' &&
        data.currency === 'XOF' &&
        typeof data.id === 'string' && data.id.length > 0) {
      const [rows] = await pool.query(
        "SELECT * FROM abonnement_paiements WHERE fournisseur = 'wave' AND reference = ?",
        [data.id]
      );
      if (rows[0] && rows[0].devise === data.currency) {
        const montant = data.amount !== undefined ? Number(data.amount) : undefined;
        await confirmerPaiement(rows[0], montant);
      }
    }
    // checkout.session.payment_failed n'est pas terminal : Wave peut envoyer
    // d'autres échecs avant qu'une même session soit finalement payée. On ne
    // transforme donc pas cet événement intermédiaire en statut 'echouee'.
    res.json({ received: true });
  } catch (err) {
    console.error('Erreur traitement webhook Wave :', err.message);
    captureException(err);
    res.status(500).json({ error: 'Erreur interne.' });
  }
});

/** Confirme un paiement Orange Money ou carte uniquement à partir de la réponse du prestataire. */
async function reconcilier(paiement) {
  if (paiement.fournisseur === 'orange_money' && orangeConfigured()) {
    const transaction = await chercherPaiementOrange(paiement.internal_reference);
    if (transaction) await confirmerPaiement(paiement, Number(transaction.amount.value));
  } else if (paiement.fournisseur === 'flutterwave' && flutterwaveConfigured()) {
    const t = await verifierTransactionFlutterwave(paiement.internal_reference);
    if (t?.found && t.status === 'successful' && t.tx_ref === paiement.internal_reference && t.currency === paiement.devise) {
      await confirmerPaiement(paiement, Number(t.amount));
    }
  }
}

async function traiterRappel(res, fournisseur, reference) {
  try {
    if (typeof reference === 'string' && reference) {
      const [rows] = await pool.query(
        'SELECT * FROM abonnement_paiements WHERE fournisseur = ? AND internal_reference = ?', [fournisseur, reference]);
      if (rows[0] && ['en_attente', 'expiree'].includes(rows[0].statut)) await reconcilier(rows[0]);
    }
    res.json({ received: true });
  } catch (err) {
    console.error('Erreur traitement rappel ' + fournisseur + ' :', err.message);
    captureException(err);
    res.status(500).json({ error: 'Erreur interne.' });
  }
}

/**
 * @openapi
 * /abonnement/webhook/orange:
 *   post:
 *     summary: "Rappel Orange Money (le statut est toujours relu auprès d'Orange)"
 *     tags: [Abonnement]
 *     security: []
 *     responses:
 *       200: { description: "Notification traitée." }
 */
router.post('/webhook/orange', (req, res) => traiterRappel(res, 'orange_money', req.query.ref));

/**
 * @openapi
 * /abonnement/webhook/flutterwave:
 *   post:
 *     summary: "Webhook carte bancaire Flutterwave (en-tête verif-hash obligatoire)"
 *     tags: [Abonnement]
 *     security: []
 *     responses:
 *       200: { description: "Notification traitée." }
 *       401: { description: "Signature invalide." }
 */
router.post('/webhook/flutterwave', (req, res) => {
  if (!verifierHashFlutterwave(req.headers['verif-hash'])) return res.status(401).json({ error: 'Signature invalide.' });
  return traiterRappel(res, 'flutterwave', req.body?.data?.tx_ref || req.body?.txRef);
});

// --- IPN PayDunya (anciens paiements uniquement) ---
/**
 * @openapi
 * /abonnement/webhook/paydunya:
 *   post:
 *     summary: "Callback PayDunya / IPN (réservé à PayDunya — non destiné à un appel manuel)"
 *     description: "Non authentifié par JWT : la sécurité repose sur la vérification du hash renvoyé dans la notification, recalculé et comparé côté serveur."
 *     tags: [Abonnement]
 *     security: []
 *     responses:
 *       200: { description: "Notification traitée." }
 */
router.post('/webhook/paydunya', async (req, res) => {
  try {
    // PayDunya envoie du form-urlencoded ; certaines intégrations reçoivent le nœud "data"
    // déjà sous forme d'objet (parsing imbriqué), d'autres sous forme de texte JSON brut.
    let data = req.body?.data;
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch { data = null; }
    }
    if (!data) return res.status(400).json({ error: 'Corps de notification invalide.' });

    if (!verifierHashPaydunya(data.hash)) {
      console.warn('⚠️  IPN PayDunya reçu avec un hash invalide — ignoré.');
      return res.status(401).json({ error: 'Hash invalide.' });
    }

    const token = data.invoice?.token || data.token;
    if (typeof token === 'string' && token.length > 0) {
      const [rows] = await pool.query(
        "SELECT * FROM abonnement_paiements WHERE fournisseur = 'paydunya' AND reference = ?",
        [token]
      );
      if (rows[0]) {
        // Le hash IPN ne signe pas le contenu de la notification : le statut et le montant
        // viennent exclusivement de la confirmation serveur-à-serveur PayDunya.
        const confirmation = await confirmerFacturePaydunya(token);
        const statutConfirme = String(confirmation?.status || '').toLowerCase();
        if (confirmation?.response_code === '00' && statutConfirme === 'completed') {
          const montantBrut = confirmation.invoice?.total_amount;
          const montant = montantBrut !== undefined ? Number(montantBrut) : undefined;
          await confirmerPaiement(rows[0], montant);
        } else if (confirmation?.response_code === '00' &&
                   ['failed', 'cancelled', 'canceled'].includes(statutConfirme)) {
          await marquerPaiementEchoue(rows[0].id);
        } else if (statutConfirme !== 'pending') {
          console.warn(`⚠️  Statut PayDunya absent ou non reconnu pour le token ${token} — aucun changement appliqué.`);
        }
      }
    }
    res.json({ received: true });
  } catch (err) {
    console.error('Erreur traitement IPN PayDunya :', err.message);
    captureException(err);
    res.status(500).json({ error: 'Erreur interne.' });
  }
});

// Exposé uniquement pour les tests (tests/paiements.test.js), afin de vérifier
// l'idempotence et la validation de montant sans dépendre des API externes Wave/PayDunya.
router.confirmerPaiementPourTests = confirmerPaiement;
router.marquerPaiementEchouePourTests = marquerPaiementEchoue;

module.exports = router;
