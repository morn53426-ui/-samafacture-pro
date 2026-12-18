const express = require('express');
const { pool } = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const { captureException } = require('../config/monitoring');
const { appendAuditEvent } = require('../utils/audit-ledger');
const {
  waveConfigured, paydunyaConfigured, verifierSignatureWave, consulterSessionWave,
  verifierHashPaydunya, confirmerFacturePaydunya
} = require('../config/payments');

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
router.get('/moyens-disponibles', requireAuth, (req, res) => {
  res.json({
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
 *               fournisseur: { type: string, enum: [wave, paydunya] }
 *     responses:
 *       400: { description: "Plan ou moyen de paiement invalide.", content: { application/json: { schema: { $ref: '#/components/schemas/Erreur' } } } }
 *       503: { description: "Le renouvellement automatique n'est pas encore disponible ; aucun paiement n'est lancé.", content: { application/json: { schema: { $ref: '#/components/schemas/Erreur' } } } }
 */
router.post('/payer', requireAuth, async (req, res) => {
  const { plan, fournisseur } = req.body || {};
  if (!['starter', 'pro', 'entreprise'].includes(plan)) {
    return res.status(400).json({ error: 'Plan invalide.' });
  }
  if (!['wave', 'paydunya'].includes(fournisseur)) {
    return res.status(400).json({ error: 'Moyen de paiement invalide.' });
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

// --- IPN PayDunya ---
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
