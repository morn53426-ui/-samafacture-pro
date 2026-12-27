const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const { OAuth2Client } = require('google-auth-library');
const { pool } = require('../config/db');
const { requireAuth, origineAutoriseePourCookie } = require('../middleware/auth');
const { createRateLimitStore } = require('../config/rate-limit-store');
const { setSessionCookie, clearSessionCookie, readSessionToken } = require('../utils/session-cookie');
const { isValidImageDataUrl } = require('../utils/validation');
const { isProPlan, isEnterprisePlan, PRO_TEMPLATES, ENTERPRISE_TEMPLATES } = require('../utils/plans');
const { sendMail } = require('../config/mailer');
const { incrementerTokenVersion, invaliderCacheVersion } = require('../utils/session');
const { TRIAL_DAYS, normalizeTrialPlan } = require('../utils/free-trial');
const { linkGoogleIdentity, findGoogleUserAfterInsertConflict } = require('../utils/google-account');
const { SUPPORTED_CURRENCIES } = require('../config/localization');
const { escapeHtmlEmail } = require('../utils/email-escape');
const { appendAuditEvent } = require('../utils/audit-ledger');
const { detectRepeatedLoginFailures } = require('../utils/security-alerts');
const { expireTrialWithinTransaction } = require('../services/free-trial-lifecycle');


const router = express.Router();

async function journaliserEvenementAuth(req, event, connection = null) {
  return appendAuditEvent({
    tenantId: event.tenantId === undefined ? null : event.tenantId,
    actorUserId: event.actorUserId === undefined ? null : event.actorUserId,
    actorKind: event.actorKind || (event.actorUserId ? 'user' : 'anonymous'),
    eventType: event.eventType,
    category: event.category || 'security',
    severity: event.severity || 'info',
    entityType: event.entityType || 'authentication',
    entityId: event.entityId == null ? null : String(event.entityId),
    outcome: event.outcome || 'success',
    ipAddress: req.ip || null,
    userAgent: req.get('user-agent') || null,
    requestId: req.requestId || null,
    metadata: event.metadata || null
  }, connection);
}

// La mutation d'authentification et sa preuve HMAC partagent la même transaction.
// Si la signature ou l'insertion de l'événement échoue, la mutation métier est annulée.
async function avecAuditAuthAtomique(req, action, construireEvenement) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await action(conn);
    const eventPayload = typeof construireEvenement === 'function'
      ? construireEvenement(result)
      : construireEvenement;
    const events = Array.isArray(eventPayload) ? eventPayload : [eventPayload];
    for (const event of events) {
      if (event) await journaliserEvenementAuth(req, event, conn);
    }
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

// Incrémenter ces versions à chaque modification substantielle des documents publics.
const TERMS_VERSION = '2026-11-13';
const PRIVACY_VERSION = '2026-11-13';
const COMPTE_FERME = { error: 'Ce compte est fermé. Contactez le support pour le rouvrir.', code: 'COMPTE_FERME' };
const googleClient = process.env.GOOGLE_CLIENT_ID ? new OAuth2Client(process.env.GOOGLE_CLIENT_ID) : null;

// Un compte créé pour rejoindre une équipe ou un groupe de sociétés ne reçoit pas
// un essai individuel concurrent : l'accès métier vient de l'entreprise invitante.
async function hasPendingWorkspaceInvitation(email) {
  const [rows] = await pool.query(
    `SELECT 1 AS pending
       FROM pro_team_invitations
      WHERE LOWER(email) = ? AND statut = 'envoyee' AND expire_at > UTC_TIMESTAMP()
     UNION ALL
     SELECT 1 AS pending
       FROM pro_company_group_invitations
      WHERE LOWER(invited_email) = ? AND statut = 'envoyee' AND expire_at > UTC_TIMESTAMP()
     LIMIT 1`,
    [email, email]
  );
  return rows.length > 0;
}


async function authentifierGoogleAvecAuditAtomique(req, { googleId, user = null, linkExisting = false, newAccount = null }) {
  return avecAuditAuthAtomique(req, async conn => {
    let targetUser = user;
    if (linkExisting) {
      targetUser = await linkGoogleIdentity(conn, targetUser, googleId, () =>
        bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10)
      );
      if (!targetUser) {
        const conflict = new Error('Cette adresse email est déjà associée à une autre identité Google.');
        conflict.code = 'GOOGLE_IDENTITY_CONFLICT';
        throw conflict;
      }
    }

    if (newAccount) {
      const [insertResult] = await conn.query(newAccount.sql, newAccount.params);
      const [createdRows] = await conn.query('SELECT * FROM users WHERE id = ?', [insertResult.insertId]);
      targetUser = createdRows[0];
    }
    if (!targetUser) throw new Error('Compte Google introuvable après authentification.');
    // Le jeton Google n'est accepté qu'après validation de payload.email_verified ;
    // cette preuve doit aussi confirmer un ancien compte lié à Google.
    await conn.query(
      'UPDATE users SET email_verified_at = COALESCE(email_verified_at, UTC_TIMESTAMP()) WHERE id = ?',
      [targetUser.id]
    );

    await expireTrialWithinTransaction(conn, targetUser.id);
    const [currentRows] = await conn.query('SELECT * FROM users WHERE id = ?', [targetUser.id]);
    const authenticatedUser = currentRows[0];
    if (!authenticatedUser) throw new Error('Compte Google introuvable après mise à jour de l’essai.');

    return {
      user: authenticatedUser,
      token: signToken(authenticatedUser),
      trialStarted: Boolean(newAccount && authenticatedUser.trial_status === 'trialing')
    };
  }, result => {
    const events = [{
      tenantId: Number(result.user.id),
      actorUserId: Number(result.user.id),
      eventType: 'auth.login.succeeded',
      category: 'security',
      entityType: 'account',
      entityId: result.user.id,
      outcome: 'success',
      metadata: { auth_method: 'google' }
    }];
    if (result.trialStarted) {
      events.push({
        tenantId: Number(result.user.id),
        actorUserId: Number(result.user.id),
        actorKind: 'user',
        eventType: 'subscription.trial_started',
        category: 'billing',
        severity: 'info',
        entityType: 'subscription_trial',
        entityId: result.user.id,
        outcome: 'success',
        metadata: { trial_plan: result.user.trial_plan, duration_days: TRIAL_DAYS }
      });
    }
    return events;
  });
}


// Personnalisation des modèles de facture (couleurs / logo / police) — voir la même liste de clés
// et la même logique de validation côté client dans public/js/facture-templates.js
// (sanitizeCssColor, LOGO_ECHELLES, POLICES_AUTORISEES...). Les deux doivent rester synchronisées :
// une clé acceptée ici mais inconnue du moteur de rendu serait enregistrée sans jamais s'afficher.
const COULEUR_HEX_OU_RGB = /^#[0-9a-fA-F]{3}$|^#[0-9a-fA-F]{6}$|^rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*(,\s*[\d.]+\s*)?\)$/;
const POLICES_VALIDES = ['defaut', 'sans', 'serif', 'mono'];
const TAILLES_TEXTE_VALIDES = ['petit', 'normal', 'grand'];
const EPAISSEURS_TEXTE_VALIDES = ['normal', 'moyen', 'gras'];
const LOGO_TAILLES_VALIDES = ['petit', 'moyen', 'grand'];

/**
 * Valide et nettoie l'objet de personnalisation envoyé par le client. Contrairement au moteur de
 * rendu (qui ignore silencieusement une valeur invalide par défense en profondeur), l'API rejette
 * la requête avec une erreur 400 explicite : l'utilisateur doit savoir que sa couleur n'a pas été
 * enregistrée plutôt que de le découvrir en regardant sa facture.
 * @returns {{ error: string }|{ cleaned: object|null }}
 */
function validerPersonnalisation(personnalisation) {
  if (personnalisation === undefined || personnalisation === null) return { cleaned: null };
  if (typeof personnalisation !== 'object' || Array.isArray(personnalisation)) {
    return { error: 'Format de personnalisation invalide.' };
  }
  const cleaned = {};
  for (const cle of ['couleur_principale', 'couleur_secondaire', 'couleur_texte']) {
    const v = personnalisation[cle];
    if (v === undefined || v === null || v === '') continue;
    if (typeof v !== 'string' || !COULEUR_HEX_OU_RGB.test(v.trim())) {
      return { error: `Couleur invalide pour "${cle}" (attendu : #rrggbb ou rgb(...)).` };
    }
    cleaned[cle] = v.trim();
  }
  if (personnalisation.police !== undefined && personnalisation.police !== null && personnalisation.police !== '') {
    if (!POLICES_VALIDES.includes(personnalisation.police)) {
      return { error: `Police invalide (attendu : ${POLICES_VALIDES.join(', ')}).` };
    }
    cleaned.police = personnalisation.police;
  }
  if (personnalisation.taille_texte !== undefined && personnalisation.taille_texte !== null && personnalisation.taille_texte !== '') {
    if (!TAILLES_TEXTE_VALIDES.includes(personnalisation.taille_texte)) {
      return { error: `Taille de texte invalide (attendu : ${TAILLES_TEXTE_VALIDES.join(', ')}).` };
    }
    cleaned.taille_texte = personnalisation.taille_texte;
  }
  if (personnalisation.epaisseur_texte !== undefined && personnalisation.epaisseur_texte !== null && personnalisation.epaisseur_texte !== '') {
    if (!EPAISSEURS_TEXTE_VALIDES.includes(personnalisation.epaisseur_texte)) {
      return { error: `Épaisseur de texte invalide (attendu : ${EPAISSEURS_TEXTE_VALIDES.join(', ')}).` };
    }
    cleaned.epaisseur_texte = personnalisation.epaisseur_texte;
  }
  if (personnalisation.logo_taille !== undefined && personnalisation.logo_taille !== null && personnalisation.logo_taille !== '') {
    if (!LOGO_TAILLES_VALIDES.includes(personnalisation.logo_taille)) {
      return { error: `Taille de logo invalide (attendu : ${LOGO_TAILLES_VALIDES.join(', ')}).` };
    }
    cleaned.logo_taille = personnalisation.logo_taille;
  }
  return { cleaned: Object.keys(cleaned).length ? cleaned : null };
}

// Anti brute-force : limite les tentatives de connexion par adresse IP.
// Les tentatives réussies ne comptent pas dans le quota, seuls les échecs.
const loginLimiter = rateLimit({
  ...createRateLimitStore('auth-login'),
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  skipSuccessfulRequests: true,
  passOnStoreError: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de tentatives de connexion. Veuillez réessayer dans quelques minutes.' }
});

// Limite aussi les créations de compte pour éviter la génération massive de comptes.
const registerLimiter = rateLimit({
  ...createRateLimitStore('auth-register'),
  windowMs: 60 * 60 * 1000, // 1 heure
  max: 20,
  passOnStoreError: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de comptes créés depuis cette adresse. Veuillez réessayer plus tard.' }
});

// Limite les demandes de réinitialisation de mot de passe (évite le spam d'emails).
const resetLimiter = rateLimit({
  ...createRateLimitStore('auth-reset'),
  windowMs: 15 * 60 * 1000,
  max: 5,
  passOnStoreError: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de demandes. Veuillez réessayer dans quelques minutes.' }
});

function signToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role, nom: user.nom, tv: Number(user.token_version || 0) },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );
}

// Convertit une durée façon jsonwebtoken ("7d", "24h", "3600s"...) en millisecondes pour
// l'option maxAge de res.cookie(). Se limite volontairement aux formats déjà utilisés par ce
// projet (voir .env.example, JWT_EXPIRES_IN) plutôt que de dépendre du parseur interne du
// package "ms" (dépendance transitive de jsonwebtoken, non déclarée directement — s'appuyer
// dessus casserait silencieusement si jsonwebtoken change un jour sa dépendance interne).
function dureeEnMs(duree) {
  const m = /^(\d+)\s*(s|m|h|d)?$/.exec(String(duree).trim());
  if (!m) return 7 * 24 * 60 * 60 * 1000; // repli : 7 jours, comme la valeur par défaut ci-dessus
  const n = Number(m[1]);
  const unite = m[2] || 's';
  const multiplicateurs = { s: 1000, m: 60000, h: 3600000, d: 86400000 };
  return n * multiplicateurs[unite];
}

// Contrat de réponse d'authentification (migration cookie, docs/SECURITE_ET_AUTHENTIFICATION.md) :
// - navigateur web : le frontend envoie `X-SF-Client: web`. La session est alors portée
//   uniquement par le cookie HttpOnly ; le JWT n'est jamais renvoyé dans le corps JSON, donc
//   aucun script de la page (y compris un script injecté) ne peut le lire ou le stocker.
// - application native Capacitor, intégrations API et tests : en-tête absent ou
//   `X-SF-Client: native` → le jeton Bearer reste renvoyé dans le corps JSON, comme avant.
function estClientWeb(req) {
  return String(req.headers['x-sf-client'] || '').trim().toLowerCase() === 'web';
}

function emailVerificationRequiredForNewAccount() {
  // Les tests métier utilisent des fixtures de comptes historiques par défaut ; le fichier
  // email-verification.test.js active explicitement la politique appliquée hors test.
  return process.env.NODE_ENV !== 'test' || process.env.SAMAFACTURE_TEST_EMAIL_VERIFICATION === 'required';
}

function chargeReponseAuth(req, token, user) {
  const charge = { user: sanitizeUser(user) };
  if (!estClientWeb(req)) charge.token = token;
  return charge;
}

// Cookie de session HttpOnly. Le web utilise désormais ce cookie comme unique support de
// session (aucun JWT en localStorage) ; le jeton Bearer reste le contrat des clients natifs
// Capacitor et des intégrations API. Le cookie est toujours posé, même pour les clients
// natifs, sans effet sur leur mode d'authentification.
function definirCookieSession(res, token) {
  // En production, le helper utilise `__Host-sf_token` (préfixe sécurisé) et
  // efface l'ancien cookie `sf_token` ; en développement, il conserve
  // `sf_token` pour que le HTTP local continue de fonctionner.
  setSessionCookie(res, token, dureeEnMs(process.env.JWT_EXPIRES_IN || '7d'));
}

/**
 * @openapi
 * /auth/register:
 *   post:
 *     summary: Crée un compte et démarre sa confirmation email
 *     description: "Le web ne reçoit ni cookie ni JWT avant confirmation. Le Bearer d'inscription, conservé pour les clients natifs/API, est limité au renvoi du lien."
 *     tags: [Auth]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [nom, email, password, acceptTerms]
 *             properties:
 *               nom: { type: string, example: 'Fatou Ndiaye' }
 *               email: { type: string, example: 'fatou@example.com' }
 *               password: { type: string, format: password, minLength: 8 }
 *               entreprise_nom: { type: string, nullable: true }
 *               acceptTerms: { type: boolean, enum: [true], description: 'Acceptation des conditions et prise de connaissance de la politique de confidentialité.' }
 *     responses:
 *       201:
 *         description: Compte créé ; confirmation email requise avant l'accès métier pour les nouveaux comptes.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 token: { type: string }
 *                 user: { $ref: '#/components/schemas/Utilisateur' }
 *                 email_verification_required: { type: boolean }
 *       400: { description: "Champs manquants ou email déjà utilisé.", content: { application/json: { schema: { $ref: '#/components/schemas/Erreur' } } } }
 *       409: { description: "Un compte existe déjà avec cet email.", content: { application/json: { schema: { $ref: '#/components/schemas/Erreur' } } } }
 */
router.post('/register', registerLimiter, async (req, res, next) => {
  try {
    const { nom, email, password, entreprise_nom, acceptTerms, plan } = req.body;

    if (!nom || !email || !password) {
      return res.status(400).json({ error: 'Nom, email et mot de passe sont obligatoires.' });
    }
    if (acceptTerms !== true) {
      return res.status(400).json({ error: 'Vous devez accepter les conditions d’utilisation et confirmer avoir pris connaissance de la politique de confidentialité.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 8 caractères.' });
    }

    const emailLower = email.trim().toLowerCase();
    const requestedTrialPlan = plan === undefined ? null : normalizeTrialPlan(plan);
    if (plan !== undefined && !requestedTrialPlan) {
      return res.status(400).json({ error: 'Formule d’essai invalide. Choisissez Standard, Pro ou Entreprise.' });
    }
    const trialPlan = requestedTrialPlan && !(await hasPendingWorkspaceInvitation(emailLower))
      ? requestedTrialPlan
      : null;
    const [existingRows] = await pool.query('SELECT id FROM users WHERE email = ?', [emailLower]);
    if (existingRows.length) {
      return res.status(409).json({ error: 'Un compte existe déjà avec cet email.' });
    }

    const hash = await bcrypt.hash(password, 10);
    const verificationRequiredAtSql = emailVerificationRequiredForNewAccount() ? 'UTC_TIMESTAMP()' : 'NULL';
    let authResult;
    try {
      authResult = await avecAuditAuthAtomique(req, async conn => {
        let result;
        if (trialPlan) {
          [result] = await conn.query(
            "INSERT INTO users " +
            "(nom, email, password_hash, entreprise_nom, email_verification_required_at, terms_accepted_at, terms_version, privacy_version, " +
            "plan, trial_plan, trial_started_at, trial_ends_at, trial_status) " +
            `VALUES (?, ?, ?, ?, ${verificationRequiredAtSql}, NOW(), ?, ?, ?, ?, UTC_TIMESTAMP(), DATE_ADD(UTC_TIMESTAMP(), INTERVAL ${TRIAL_DAYS} DAY), 'trialing')`,
            [nom, emailLower, hash, entreprise_nom || nom, TERMS_VERSION, PRIVACY_VERSION, trialPlan, trialPlan]
          );
        } else {
          // Rétrocompatibilité API : les anciens clients qui n'envoient pas de plan
          // restent sur Gratuit. L'inscription web propose toujours un plan d'essai.
          [result] = await conn.query(
            "INSERT INTO users (nom, email, password_hash, entreprise_nom, email_verification_required_at, terms_accepted_at, terms_version, privacy_version) " +
            `VALUES (?, ?, ?, ?, ${verificationRequiredAtSql}, NOW(), ?, ?)`,
            [nom, emailLower, hash, entreprise_nom || nom, TERMS_VERSION, PRIVACY_VERSION]
          );
        }

        const [rows] = await conn.query('SELECT * FROM users WHERE id = ?', [result.insertId]);
        const user = rows[0];
        if (!user) throw new Error('Le compte créé est introuvable dans sa transaction.');
        return { user, token: signToken(user) };
      }, result => {
        const events = [{
          tenantId: Number(result.user.id),
          actorUserId: Number(result.user.id),
          eventType: 'auth.account.registered',
          category: 'identity',
          entityType: 'account',
          entityId: result.user.id,
          outcome: 'success',
          metadata: { auth_method: 'password', trial_plan: result.user.trial_plan || null }
        }];
        if (result.user.trial_status === 'trialing') {
          events.push({
            tenantId: Number(result.user.id),
            actorUserId: Number(result.user.id),
            actorKind: 'user',
            eventType: 'subscription.trial_started',
            category: 'billing',
            severity: 'info',
            entityType: 'subscription_trial',
            entityId: result.user.id,
            outcome: 'success',
            metadata: { trial_plan: result.user.trial_plan, duration_days: TRIAL_DAYS }
          });
        }
        return events;
      });
    } catch (err) {
      // L'index unique reste l'arbitre des inscriptions concurrentes ; l'échec
      // annule aussi la ligne d'audit dans la transaction avant le 409.
      if (err && err.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ error: 'Un compte existe déjà avec cet email.' });
      }
      throw err;
    }

    const { user, token } = authResult;
    // Aucun cookie de session métier avant confirmation. Les clients Bearer conservent
    // leur contrat de réponse ; requireAuth limite ce jeton au seul renvoi du lien tant
    // que l'adresse n'est pas confirmée.
    await envoyerVerificationEmail(user).catch(err => {
      console.warn('Échec interne de l’envoi initial de confirmation email :', err && err.code || 'erreur inconnue');
    });
    res.status(201).json({
      ...chargeReponseAuth(req, token, user),
      email_verification_required: Boolean(user.email_verification_required_at)
    });
  } catch (err) { next(err); }
});

const VERIF_VALIDITE_MS = 24 * 60 * 60 * 1000;
// Renvoi authentifié : par compte. Le parcours public de récupération est limité par IP
// et par compte via email_verify_last_sent_at. Confirmation : par IP (jeton aléatoire de 256 bits).
const verifLimiter = rateLimit({
  ...createRateLimitStore('auth-verif-email'),
  windowMs: 60 * 60 * 1000,
  max: 5,
  passOnStoreError: true,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: req => `user:${req.user.id}`,
  message: { error: 'Trop de demandes. Réessayez dans une heure.' }
});
const verifConfirmLimiter = rateLimit({
  ...createRateLimitStore('auth-verif-confirm'),
  windowMs: 15 * 60 * 1000,
  max: 60,
  passOnStoreError: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de tentatives. Réessayez dans quelques minutes.' }
});
const verifPublicLimiter = rateLimit({
  ...createRateLimitStore('auth-verif-public'),
  windowMs: 60 * 60 * 1000,
  max: 5,
  passOnStoreError: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de demandes. Réessayez dans une heure.' }
});

/** Génère un nouveau jeton (l'ancien devient invalide) et envoie le lien de confirmation. */
async function envoyerVerificationEmail(user) {
  if (!user || user.email_verified_at || user.closed_at || !user.email_verification_required_at) return false;
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const [updated] = await pool.query(
    'UPDATE users SET email_verify_token_hash = ?, email_verify_expires = ?, email_verify_last_sent_at = UTC_TIMESTAMP() ' +
    'WHERE id = ? AND email_verified_at IS NULL AND closed_at IS NULL AND email_verification_required_at IS NOT NULL ' +
    'AND (email_verify_last_sent_at IS NULL OR email_verify_last_sent_at <= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 MINUTE))',
    [tokenHash, new Date(Date.now() + VERIF_VALIDITE_MS), user.id]
  );
  if (updated.affectedRows !== 1) return false;
  const url = `${process.env.APP_URL || 'http://localhost:4000'}/verifier-email.html?token=${rawToken}`;
  await sendMail({
    to: user.email,
    subject: 'Confirmez votre adresse email SamaFacture Pro',
    text: `Bonjour ${user.nom},\n\nConfirmez votre adresse email en ouvrant ce lien (valable 24 heures) :\n${url}\n\nSi vous n'avez pas créé de compte, ignorez cet email.`,
    html: `<p>Bonjour ${escapeHtmlEmail(user.nom)},</p><p>Confirmez votre adresse email avec ce lien, valable 24 heures :</p><p><a href="${url}">${url}</a></p><p>Si vous n'avez pas créé de compte, ignorez cet email.</p>`
  });
  return true;
}

/**
 * @openapi
 * /auth/verifier-email:
 *   post:
 *     summary: Confirme l'adresse email à partir du jeton reçu par email
 *     tags: [Auth]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, required: [token], properties: { token: { type: string } } }
 *     responses:
 *       200: { description: "Adresse confirmée." }
 *       400: { description: "Lien invalide ou expiré." }
 */
router.post('/verifier-email', verifConfirmLimiter, async (req, res, next) => {
  try {
    const token = String((req.body && req.body.token) || '');
    if (!/^[0-9a-f]{64}$/.test(token)) return res.status(400).json({ error: 'Lien invalide ou expiré.' });
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    // Une seule requête atomique : un jeton ne sert qu'une fois, même en cas de clics concurrents.
    const [result] = await pool.query(
      'UPDATE users SET email_verified_at = NOW(), email_verify_token_hash = NULL, email_verify_expires = NULL, ' +
      'email_verify_last_sent_at = NULL, token_version = token_version + 1 ' +
      'WHERE email_verify_token_hash = ? AND email_verify_expires > NOW() AND email_verified_at IS NULL AND closed_at IS NULL',
      [tokenHash]
    );
    if (result.affectedRows !== 1) return res.status(400).json({ error: 'Lien invalide ou expiré.' });
    res.json({ message: 'Votre adresse email est confirmée.' });
  } catch (err) { next(err); }
});

/**
 * @openapi
 * /auth/renvoyer-verification-public:
 *   post:
 *     summary: Demande le renvoi du lien de confirmation sans révéler l’existence du compte
 *     tags: [Auth]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, required: [email], properties: { email: { type: string, format: email } } }
 *     responses:
 *       200: { description: "Même réponse pour les comptes inconnus, confirmés, inéligibles ou récemment notifiés." }
 */
router.post('/renvoyer-verification-public', verifPublicLimiter, async (req, res, next) => {
  const response = { message: 'Si un compte éligible existe, un nouvel email de confirmation va lui être envoyé.' };
  try {
    const email = String((req.body && req.body.email) || '').trim().toLowerCase();
    if (!email || email.length > 190) return res.json(response);

    const [rows] = await pool.query(
      'SELECT id, email, nom, closed_at, email_verified_at, email_verification_required_at ' +
      'FROM users WHERE email = ? LIMIT 1',
      [email]
    );
    const user = rows[0];
    if (user && !user.closed_at && !user.email_verified_at && user.email_verification_required_at) {
      try {
        await envoyerVerificationEmail(user);
      } catch (sendError) {
        // La réponse publique reste uniforme ; n'écrire ni l'adresse, ni le lien, ni le jeton dans les logs.
        console.warn('Échec interne du renvoi de confirmation email :', sendError && sendError.code || 'erreur inconnue');
      }
    }
    return res.json(response);
  } catch (err) { next(err); }
});

/**
 * @openapi
 * /auth/renvoyer-verification:
 *   post:
 *     summary: Renvoie l'email de confirmation au compte connecté
 *     tags: [Auth]
 *     responses:
 *       200: { description: "Email renvoyé, ou adresse déjà confirmée." }
 */
router.post('/renvoyer-verification', requireAuth, verifLimiter, async (req, res, next) => {
  try {
    const [[user]] = await pool.query('SELECT * FROM users WHERE id = ?', [req.user.id]);
    if (user.email_verified_at) return res.json({ message: 'Votre adresse email est déjà confirmée.' });
    await envoyerVerificationEmail(user);
    res.json({ message: 'Si un compte éligible existe, un nouvel email de confirmation va lui être envoyé.' });
  } catch (err) { next(err); }
});

/**
 * @openapi
 * /auth/login:
 *   post:
 *     summary: Connexion par email/mot de passe
 *     tags: [Auth]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password]
 *             properties:
 *               email: { type: string }
 *               password: { type: string, format: password }
 *     responses:
 *       200:
 *         description: Connexion réussie.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 token: { type: string }
 *                 user: { $ref: '#/components/schemas/Utilisateur' }
 *       401: { description: "Email ou mot de passe incorrect.", content: { application/json: { schema: { $ref: '#/components/schemas/Erreur' } } } }
 *       403: { description: "Confirmation email requise avant l'accès métier." }
 */
router.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email et mot de passe requis.' });
    }

    const [rows] = await pool.query("SELECT *, CASE WHEN platform_blocked_at IS NOT NULL AND (platform_blocked_until IS NULL OR platform_blocked_until > UTC_TIMESTAMP()) THEN 1 ELSE 0 END AS platform_is_blocked FROM users WHERE email = ?", [email.toLowerCase()]);
    const user = rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      await journaliserEvenementAuth(req, {
        tenantId: user ? Number(user.id) : null, actorUserId: null, actorKind: 'anonymous',
        eventType: 'auth.login.failed', category: 'security', severity: user ? 'medium' : 'low',
        entityType: 'account', entityId: user ? user.id : null, outcome: 'failure',
        metadata: { auth_method: 'password', reason: user ? 'invalid_credentials' : 'account_not_found' }
      });
      if (user) {
        try {
          await detectRepeatedLoginFailures({ tenantId: Number(user.id), accountId: String(user.id) });
        } catch (alertError) {
          // La détection ne doit jamais révéler un incident de surveillance à l'utilisateur
          // ni transformer une authentification refusée en erreur 500.
          console.error('Détection des échecs de connexion répétitifs indisponible :', alertError.message);
        }
      }
      return res.status(401).json({ error: 'Email ou mot de passe incorrect.' });
    }
    // Vérifié après le mot de passe : l'état d'un compte n'est pas révélé à un tiers.
    if (user.closed_at) return res.status(403).json(COMPTE_FERME);
    if (Number(user.platform_is_blocked) === 1) {
      await journaliserEvenementAuth(req, { tenantId: Number(user.id), actorUserId: null, actorKind: 'anonymous', eventType: 'auth.login.blocked', category: 'security', severity: 'high', entityType: 'account', entityId: user.id, outcome: 'blocked', metadata: { auth_method: 'password', reason: 'platform_admin_block' } });
      return res.status(403).json({ error: user.platform_block_reason || 'Votre compte est bloqué par l’administration.', code: 'COMPTE_BLOQUE' });
    }
    if (user.email_verification_required_at && !user.email_verified_at) {
      await journaliserEvenementAuth(req, {
        tenantId: Number(user.id), actorUserId: null, actorKind: 'anonymous',
        eventType: 'auth.login.failed', category: 'security', severity: 'medium',
        entityType: 'account', entityId: user.id, outcome: 'failure',
        metadata: { auth_method: 'password', reason: 'email_not_verified' }
      });
      return res.status(403).json({
        error: 'Confirmez votre adresse email avant de vous connecter. Vous pouvez demander un nouveau lien de confirmation.',
        code: 'EMAIL_VERIFICATION_REQUIRED'
      });
    }

    const authResult = await avecAuditAuthAtomique(req, async conn => {
      await expireTrialWithinTransaction(conn, user.id);
      const [currentRows] = await conn.query('SELECT * FROM users WHERE id = ?', [user.id]);
      const currentUser = currentRows[0];
      if (!currentUser) throw new Error('Compte introuvable après authentification.');
      return { user: currentUser, token: signToken(currentUser) };
    }, result => ({
      tenantId: Number(result.user.id),
      actorUserId: Number(result.user.id),
      eventType: 'auth.login.succeeded',
      category: 'security',
      entityType: 'account',
      entityId: result.user.id,
      outcome: 'success',
      metadata: { auth_method: 'password' }
    }));
    definirCookieSession(res, authResult.token);
    res.json(chargeReponseAuth(req, authResult.token, authResult.user));
  } catch (err) { next(err); }
});

// --- Connexion avec Google ---
// Le frontend récupère un "credential" (jeton d'identité) via Google Identity Services,
// on le vérifie ici auprès de Google avant de créer la session. Nécessite GOOGLE_CLIENT_ID
// dans .env (voir .env.example) ; sans cela, la route répond une erreur claire.
/**
 * @openapi
 * /auth/google:
 *   post:
 *     summary: Connexion ou création de compte via Google (jeton d'identité Google Sign-In)
 *     tags: [Auth]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [credential]
 *             properties:
 *               credential: { type: string, description: "Jeton ID renvoyé par le bouton Google Sign-In." }
 *     responses:
 *       200:
 *         description: Connexion réussie (compte existant ou nouvellement créé).
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 token: { type: string }
 *                 user: { $ref: '#/components/schemas/Utilisateur' }
 *       409: { description: "Le compte est déjà associé à une autre identité Google.", content: { application/json: { schema: { $ref: '#/components/schemas/Erreur' } } } }
 *       503: { description: "Connexion Google non configurée sur ce serveur.", content: { application/json: { schema: { $ref: '#/components/schemas/Erreur' } } } }
 */
router.post('/google', async (req, res, next) => {
  try {
    if (!googleClient) {
      return res.status(503).json({ error: "La connexion Google n'est pas configurée sur ce serveur." });
    }
    const { credential, acceptTerms, plan } = req.body;
    if (!credential) return res.status(400).json({ error: 'Jeton Google manquant.' });

    let payload;
    try {
      const ticket = await googleClient.verifyIdToken({ idToken: credential, audience: process.env.GOOGLE_CLIENT_ID });
      payload = ticket.getPayload();
    } catch (verifyErr) {
      return res.status(401).json({ error: 'Jeton Google invalide ou expiré.' });
    }

    const { sub: googleId, email, name } = payload;
    if (!email) return res.status(400).json({ error: "Votre compte Google n'a pas d'adresse email associée." });
    if (payload.email_verified !== true && payload.email_verified !== 'true') {
      return res.status(403).json({ error: "L'adresse email de votre compte Google n'est pas vérifiée." });
    }
    const emailLower = email.toLowerCase();

    let [rows] = await pool.query("SELECT *, CASE WHEN platform_blocked_at IS NOT NULL AND (platform_blocked_until IS NULL OR platform_blocked_until > UTC_TIMESTAMP()) THEN 1 ELSE 0 END AS platform_is_blocked FROM users WHERE google_id = ?", [googleId]);
    let user = rows[0];
    let authResult = null;

    if (user && user.closed_at) return res.status(403).json(COMPTE_FERME);
    if (user && Number(user.platform_is_blocked) === 1) return res.status(403).json({ error: user.platform_block_reason || 'Votre compte est bloqué par l’administration.', code: 'COMPTE_BLOQUE' });
    if (user) {
      authResult = await authentifierGoogleAvecAuditAtomique(req, { googleId, user });
    } else {
      [rows] = await pool.query("SELECT *, CASE WHEN platform_blocked_at IS NOT NULL AND (platform_blocked_until IS NULL OR platform_blocked_until > UTC_TIMESTAMP()) THEN 1 ELSE 0 END AS platform_is_blocked FROM users WHERE email = ?", [emailLower]);
      user = rows[0];
      if (user && user.closed_at) return res.status(403).json(COMPTE_FERME);
    if (user && Number(user.platform_is_blocked) === 1) return res.status(403).json({ error: user.platform_block_reason || 'Votre compte est bloqué par l’administration.', code: 'COMPTE_BLOQUE' });
      if (user) {
        try {
          authResult = await authentifierGoogleAvecAuditAtomique(req, { googleId, user, linkExisting: true });
        } catch (err) {
          if (err && err.code === 'GOOGLE_IDENTITY_CONFLICT') {
            return res.status(409).json({ error: 'Ce compte est déjà associé à une autre identité Google.' });
          }
          throw err;
        }
      }
    }

    if (!authResult) {
      if (acceptTerms !== true) {
        return res.status(400).json({ error: 'Pour créer un compte avec Google, acceptez d’abord les conditions d’utilisation et confirmez avoir pris connaissance de la politique de confidentialité.' });
      }
      const requestedTrialPlan = plan === undefined ? null : normalizeTrialPlan(plan);
      if (plan !== undefined && !requestedTrialPlan) {
        return res.status(400).json({ error: 'Formule d’essai invalide. Choisissez Standard, Pro ou Entreprise.' });
      }
      const trialPlan = requestedTrialPlan && !(await hasPendingWorkspaceInvitation(emailLower))
        ? requestedTrialPlan
        : null;
      const randomPassword = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
      const insertSql = trialPlan
        ? "INSERT INTO users " +
          "(nom, email, password_hash, entreprise_nom, google_id, terms_accepted_at, terms_version, privacy_version, email_verified_at, " +
          "plan, trial_plan, trial_started_at, trial_ends_at, trial_status) " +
          `VALUES (?, ?, ?, ?, ?, NOW(), ?, ?, NOW(), ?, ?, UTC_TIMESTAMP(), DATE_ADD(UTC_TIMESTAMP(), INTERVAL ${TRIAL_DAYS} DAY), 'trialing')`
        : "INSERT INTO users (nom, email, password_hash, entreprise_nom, google_id, terms_accepted_at, terms_version, privacy_version, email_verified_at) " +
          "VALUES (?, ?, ?, ?, ?, NOW(), ?, ?, NOW())";
      const insertParams = trialPlan
        ? [name || emailLower, emailLower, randomPassword, name || emailLower, googleId, TERMS_VERSION, PRIVACY_VERSION, trialPlan, trialPlan]
        : [name || emailLower, emailLower, randomPassword, name || emailLower, googleId, TERMS_VERSION, PRIVACY_VERSION];

      try {
        authResult = await authentifierGoogleAvecAuditAtomique(req, {
          googleId,
          newAccount: { sql: insertSql, params: insertParams }
        });
      } catch (insertErr) {
        if (!insertErr || insertErr.code !== 'ER_DUP_ENTRY') throw insertErr;
        // Un compte concurrent a pu créer la même identité ou le même email.
        // La création ratée est entièrement rollbackée avant la résolution du gagnant.
        const conflict = await findGoogleUserAfterInsertConflict(pool, googleId, emailLower);
        if (conflict.source === 'google') {
          authResult = await authentifierGoogleAvecAuditAtomique(req, { googleId, user: conflict.user });
        } else if (conflict.source === 'email') {
          try {
            authResult = await authentifierGoogleAvecAuditAtomique(req, {
              googleId,
              user: conflict.user,
              linkExisting: true
            });
          } catch (linkErr) {
            if (linkErr && linkErr.code === 'GOOGLE_IDENTITY_CONFLICT') {
              return res.status(409).json({ error: 'Cette adresse email est déjà associée à une autre identité Google.' });
            }
            throw linkErr;
          }
        } else {
          throw insertErr;
        }
      }
    }

    definirCookieSession(res, authResult.token);
    res.json(chargeReponseAuth(req, authResult.token, authResult.user));
  } catch (err) { next(err); }
});
/**
 * @openapi
 * /auth/logout:
 *   post:
 *     summary: Révoque la session et efface le cookie de session HttpOnly
 *     description: "Incrémente users.token_version (toutes les sessions de ce compte, web comme natives, deviennent invalides immédiatement) puis efface le cookie de session. Une requête authentifiée par cookie doit fournir l'en-tête X-Requested-With: SamaFacturePro (protection CSRF)."
 *     tags: [Auth]
 *     responses:
 *       204: { description: "Session révoquée et cookie effacé." }
 *       401: { description: "Jeton absent, expiré ou déjà révoqué (le cookie est tout de même effacé)." }
 *       403: { description: "En-tête anti-CSRF manquant pour une requête authentifiée par cookie." }
 */
router.post('/logout', (req, res, next) => {
  // Le cookie est effacé même si le jeton est expiré : le navigateur ne doit pas
  // conserver une session cookie inutilisable après la déconnexion. En revanche, une
  // requête par cookie refusée par la protection CSRF (403) ne doit pas effacer la
  // session : sinon un simple POST intersite déconnecterait l'utilisateur.
  const viaBearer = String(req.headers.authorization || '').startsWith('Bearer ');
  const viaCookie = !viaBearer && !!readSessionToken(req.cookies);
  const csrfValide = req.headers['x-requested-with'] === 'SamaFacturePro'
    && origineAutoriseePourCookie(req);
  if (!viaCookie || csrfValide) clearSessionCookie(res);
  next();
}, requireAuth, async (req, res, next) => {
  try {
    // La révocation du jeton et l'événement d'audit sont indivisibles.
    await avecAuditAuthAtomique(req, async conn => {
      await incrementerTokenVersion(conn, req.user.id);
      return true;
    }, () => ({
      tenantId: Number(req.tenantId || req.user.id),
      actorUserId: Number(req.actorId || req.user.id),
      eventType: 'auth.logout',
      category: 'security',
      entityType: 'account',
      entityId: req.user.id,
      outcome: 'success'
    }));
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

// --- Mot de passe oublié ---
/**
 * @openapi
 * /auth/mot-de-passe-oublie:
 *   post:
 *     summary: Envoie un email de réinitialisation de mot de passe (si l'adresse existe)
 *     description: Répond toujours avec succès, que l'email existe ou non, pour ne pas révéler quels emails sont enregistrés.
 *     tags: [Auth]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, required: [email], properties: { email: { type: string } } }
 *     responses:
 *       200: { description: "Email envoyé si un compte correspond (ou silencieusement ignoré sinon)." }
 */
router.post('/mot-de-passe-oublie', resetLimiter, async (req, res, next) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'Adresse email requise.' });

    const [rows] = await pool.query('SELECT * FROM users WHERE email = ?', [email.toLowerCase()]);
    const user = rows[0];

    // Réponse volontairement identique que le compte existe ou non, pour ne pas révéler
    // quelles adresses sont inscrites (bonne pratique de sécurité).
    const genericMessage = { message: 'Si un compte existe avec cette adresse, un email de réinitialisation vient de lui être envoyé.' };

    if (user && !user.closed_at) {
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
      const expires = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes

      await avecAuditAuthAtomique(req, async conn => {
        const [updated] = await conn.query(
          'UPDATE users SET reset_token_hash = ?, reset_token_expires = ? WHERE id = ?',
          [tokenHash, expires, user.id]
        );
        return { updated: updated.affectedRows === 1 };
      }, result => result.updated ? ({
        tenantId: Number(user.id),
        actorUserId: null,
        actorKind: 'anonymous',
        eventType: 'auth.password_reset.requested',
        category: 'security',
        severity: 'medium',
        entityType: 'account',
        entityId: user.id,
        outcome: 'pending',
        metadata: { auth_method: 'reset_token', lifetime_minutes: 30 }
      }) : null);

      const resetUrl = `${process.env.APP_URL || 'http://localhost:4000'}/reinitialiser-mot-de-passe.html?token=${rawToken}`;
      await sendMail({
        to: user.email,
        subject: 'Réinitialisation de votre mot de passe SamaFacture Pro',
        text: `Bonjour ${user.nom},\n\nVous avez demandé à réinitialiser votre mot de passe. Cliquez sur ce lien (valable 30 minutes) :\n${resetUrl}\n\nSi vous n'êtes pas à l'origine de cette demande, ignorez cet email.`,
        html: `<p>Bonjour ${escapeHtmlEmail(user.nom)},</p><p>Vous avez demandé à réinitialiser votre mot de passe. Ce lien est valable 30 minutes :</p><p><a href="${resetUrl}">${resetUrl}</a></p><p>Si vous n'êtes pas à l'origine de cette demande, ignorez cet email.</p>`
      });
    }

    res.json(genericMessage);
  } catch (err) { next(err); }
});

/**
 * @openapi
 * /auth/reinitialiser-mot-de-passe:
 *   post:
 *     summary: Définit un nouveau mot de passe à partir du jeton reçu par email
 *     tags: [Auth]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [token, password]
 *             properties:
 *               token: { type: string, description: "Jeton contenu dans le lien de l'email de réinitialisation." }
 *               password: { type: string, format: password, minLength: 8 }
 *     responses:
 *       200: { description: "Mot de passe mis à jour." }
 *       400: { description: "Jeton invalide ou expiré.", content: { application/json: { schema: { $ref: '#/components/schemas/Erreur' } } } }
 */
router.post('/reinitialiser-mot-de-passe', async (req, res, next) => {
  try {
    const { token, password } = req.body;
    if (!token || !password) return res.status(400).json({ error: 'Lien invalide.' });
    if (password.length < 8) return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 8 caractères.' });

    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const resetResult = await avecAuditAuthAtomique(req, async conn => {
      // Lecture non verrouillante, puis UPDATE conditionnel : MySQL sérialise les
      // consommateurs concurrents sur la ligne et la condition reset_token_hash ne
      // laisse gagner qu'une requête. Éviter de prendre un verrou SELECT avant le
      // verrou de chaîne HMAC réduit les risques d'inversion d'ordre/deadlock.
      const [rows] = await conn.query(
        'SELECT id FROM users WHERE reset_token_hash = ? AND reset_token_expires > NOW() LIMIT 1',
        [tokenHash]
      );
      const user = rows[0];
      if (!user) return null;

      const passwordHash = await bcrypt.hash(password, 10);
      const [updated] = await conn.query(
        'UPDATE users SET password_hash = ?, token_version = token_version + 1, reset_token_hash = NULL, reset_token_expires = NULL WHERE id = ? AND reset_token_hash = ? AND reset_token_expires > NOW()',
        [passwordHash, user.id, tokenHash]
      );
      if (updated.affectedRows !== 1) return null;
      return { userId: Number(user.id) };
    }, result => result ? ({
      tenantId: result.userId,
      actorUserId: null,
      actorKind: 'anonymous',
      eventType: 'auth.password_reset.completed',
      category: 'security',
      severity: 'high',
      entityType: 'account',
      entityId: result.userId,
      outcome: 'success',
      metadata: { auth_method: 'reset_token', sessions_revoked: true }
    }) : null);

    if (!resetResult) {
      return res.status(400).json({ error: 'Ce lien de réinitialisation est invalide ou a expiré.' });
    }
    invaliderCacheVersion(resetResult.userId);

    res.json({ message: 'Votre mot de passe a été réinitialisé. Vous pouvez maintenant vous connecter.' });
  } catch (err) { next(err); }
});

/**
 * @openapi
 * /auth/me:
 *   get:
 *     summary: Renvoie l'utilisateur actuellement connecté
 *     tags: [Auth]
 *     responses:
 *       200:
 *         description: Utilisateur courant.
 *         content:
 *           application/json:
 *             schema: { type: object, properties: { user: { $ref: '#/components/schemas/Utilisateur' } } }
 */
router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const [rows] = await pool.query('SELECT * FROM users WHERE id = ?', [req.user.id]);
    if (!rows.length) return res.status(404).json({ error: 'Utilisateur introuvable.' });
    res.json({ user: sanitizeUser(rows[0]) });
  } catch (err) { next(err); }
});

/**
 * @openapi
 * /auth/entreprise:
 *   put:
 *     summary: Met à jour les coordonnées légales et bancaires de l'entreprise, les conditions de règlement et le modèle de facture/devis
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               nom: { type: string }
 *               entreprise_nom: { type: string, nullable: true }
 *               entreprise_adresse: { type: string, nullable: true }
 *               entreprise_telephone: { type: string, nullable: true }
 *               entreprise_email: { type: string, nullable: true }
 *               entreprise_ninea: { type: string, nullable: true }
 *               entreprise_rccm: { type: string, nullable: true, maxLength: 80 }
 *               entreprise_site_web: { type: string, nullable: true, maxLength: 190 }
 *               entreprise_banque: { type: string, nullable: true, maxLength: 120 }
 *               entreprise_rib: { type: string, nullable: true, maxLength: 100 }
 *               entreprise_conditions_reglement: { type: string, nullable: true, maxLength: 5000 }
 *               entreprise_mentions_legales: { type: string, nullable: true, maxLength: 2000 }
 *               entreprise_logo: { type: string, nullable: true, description: 'Image en base64 (data URL), 2 Mo maximum.' }
 *               devise: { type: string, example: 'FCFA' }
 *               facture_template: { type: string, enum: [classique, moderne, minimaliste, elegant, corporate, creatif, prestige, heritage, diamant, epure, azur, circuit, platine, atelier, saveurs], description: "Les modèles elegant/corporate/creatif exigent le plan Pro. Les modèles prestige/heritage/diamant/platine exigent le plan Entreprise." }
 *               facture_personnalisation:
 *                 type: object
 *                 nullable: true
 *                 description: "Personnalisation visuelle appliquée par-dessus le modèle choisi. Toutes les clés sont optionnelles. Cet endpoint remplace l'intégralité du profil (ce n'est pas un PATCH) : omettre le champ, ou envoyer null, efface la personnalisation existante. Le frontend doit renvoyer l'objet complet pour la conserver."
 *                 properties:
 *                   couleur_principale: { type: string, example: '#1a2b3c', description: 'Couleur hex ou rgb(). Remplace l’accent des totaux.' }
 *                   couleur_secondaire: { type: string, example: '#a1b2c3', description: 'Couleur hex ou rgb(). Colore le tampon de statut (Payée/Non payée/Devis).' }
 *                   couleur_texte: { type: string, example: '#222222', description: 'Couleur hex ou rgb() appliquée globalement au document.' }
 *                   police: { type: string, enum: [defaut, sans, serif, mono] }
 *                   taille_texte: { type: string, enum: [petit, normal, grand] }
 *                   epaisseur_texte: { type: string, enum: [normal, moyen, gras] }
 *                   logo_taille: { type: string, enum: [petit, moyen, grand] }
 *     responses:
 *       200:
 *         description: Profil mis à jour.
 *         content:
 *           application/json:
 *             schema: { type: object, properties: { user: { $ref: '#/components/schemas/Utilisateur' } } }
 *       400: { description: "Logo trop volumineux ou format invalide, modèle premium sans plan Pro, ou personnalisation invalide (couleur/police/taille hors des valeurs acceptées).", content: { application/json: { schema: { $ref: '#/components/schemas/Erreur' } } } }
 */
router.put('/entreprise', requireAuth, async (req, res, next) => {
  try {
    const {
      entreprise_nom, entreprise_logo, entreprise_adresse, entreprise_telephone, entreprise_email,
      entreprise_ninea, entreprise_rccm, entreprise_site_web, entreprise_banque, entreprise_rib,
      entreprise_conditions_reglement, entreprise_mentions_legales,
      devise, facture_template, signature_default, facture_personnalisation, cachet_entreprise
    } = req.body;

    const { error: erreurPerso, cleaned: personnalisationValidee } = validerPersonnalisation(facture_personnalisation);
    if (erreurPerso) {
      return res.status(400).json({ error: erreurPerso });
    }

    if (entreprise_logo) {
      if (entreprise_logo.length > 3 * 1024 * 1024) {
        return res.status(400).json({ error: 'Logo trop volumineux (2 Mo maximum).' });
      }
      if (!isValidImageDataUrl(entreprise_logo)) {
        return res.status(400).json({ error: "Format d'image invalide pour le logo." });
      }
    }

    // Valider la valeur explicite tôt ; la devise effective sera relue sous verrou
    // juste avant l'écriture afin de ne pas utiliser un état devenu obsolète.
    if (devise !== undefined && devise !== null && String(devise).trim() !== '' &&
        !SUPPORTED_CURRENCIES.includes(String(devise).trim().toUpperCase())) {
      return res.status(400).json({ error: 'Devise de base non prise en charge.' });
    }
    if (signature_default) {
      if (signature_default.length > 2 * 1024 * 1024) {
        return res.status(400).json({ error: 'Signature trop volumineuse.' });
      }
      if (!isValidImageDataUrl(signature_default)) {
        return res.status(400).json({ error: 'Format de signature invalide.' });
      }
    }

    if (cachet_entreprise) {
      if (typeof cachet_entreprise !== 'string' || cachet_entreprise.length > 1.4 * 1024 * 1024) {
        return res.status(400).json({ error: 'Cachet trop volumineux (1 Mo maximum).' });
      }
      if (!isValidImageDataUrl(cachet_entreprise)) {
        return res.status(400).json({ error: "Format d'image invalide pour le cachet." });
      }
    }

    const templatesValides = [
      'classique', 'moderne', 'minimaliste', 'elegant', 'corporate', 'creatif',
      'prestige', 'heritage', 'diamant', 'platine', 'executive', 'institution', 'signature', 'consolide',
      // Les modèles de spécialité gratuits restent disponibles pour tous les plans.
      'epure', 'azur', 'circuit', 'atelier', 'saveurs',
      // Cinq thèmes modernes restent inclus dans tous les plans.
      'nova', 'nordique', 'luxe', 'tech', 'horizon',
      // Nouveaux modèles premium : 3 pour Pro et 4 exclusifs au plan Entreprise.
      'eclipse', 'saphir', 'conseil', 'imperial', 'panorama', 'groupe', 'majeste'
    ];
    let template = templatesValides.includes(facture_template) ? facture_template : 'classique';
    const texteOptionnel = (value, fallback, max) => {
      if (value === undefined) return fallback ?? null;
      if (value === null) return null;
      return String(value).trim().slice(0, max) || null;
    };
    let conn;
    try {
      conn = await pool.getConnection();
      await conn.beginTransaction();
      // Le même verrou de ligne users est pris par les écritures métier qui
      // initialisent l'historique (factures, commandes et achats).
      const [[lockedUser]] = await conn.query(
        'SELECT * FROM users WHERE id = ? FOR UPDATE',
        [req.user.id]
      );
      if (!lockedUser) {
        await conn.rollback();
        return res.status(404).json({ error: 'Utilisateur introuvable.' });
      }

      // Le plan et les champs de repli doivent provenir de la même lecture verrouillée :
      // une mise à jour concurrente du compte ne peut ni contourner les droits, ni être écrasée.
      const proActif = isProPlan(lockedUser.plan);
      if (signature_default && !proActif) {
        await conn.rollback();
        return res.status(403).json({ error: 'La signature électronique est réservée au plan Pro. Passez à un plan payant dans Paramètres.', code: 'FONCTIONNALITE_PRO' });
      }
      if (PRO_TEMPLATES.includes(template) && !proActif) {
        await conn.rollback();
        return res.status(403).json({ error: 'Ce modèle de facture est réservé au plan Pro. Passez à un plan payant dans Paramètres.', code: 'FONCTIONNALITE_PRO' });
      }
      if (ENTERPRISE_TEMPLATES.includes(template) && !isEnterprisePlan(lockedUser.plan)) {
        await conn.rollback();
        return res.status(403).json({ error: 'Ce modèle de facture est réservé au plan Entreprise. Passez au plan Entreprise dans Paramètres.', code: 'FONCTIONNALITE_ENTREPRISE' });
      }

      const currentCurrency = String(lockedUser.devise || 'FCFA').toUpperCase();
      const requestedCurrency = devise === undefined || devise === null || String(devise).trim() === ''
        ? currentCurrency
        : String(devise).trim().toUpperCase();
      if (!SUPPORTED_CURRENCIES.includes(requestedCurrency)) {
        await conn.rollback();
        return res.status(400).json({ error: 'Devise de base non prise en charge.' });
      }

      if (requestedCurrency !== currentCurrency) {
        const [[history]] = await conn.query(
          'SELECT (SELECT COUNT(*) FROM factures WHERE user_id = ?) AS factures, (SELECT COUNT(*) FROM depenses WHERE user_id = ?) AS depenses, (SELECT COUNT(*) FROM paiements WHERE user_id = ?) AS paiements, (SELECT COUNT(*) FROM pro_commandes_fournisseurs WHERE user_id = ?) AS achats, (SELECT COUNT(*) FROM pro_commandes WHERE user_id = ?) AS commandes, (SELECT COUNT(*) FROM pro_bons_livraison WHERE user_id = ?) AS livraisons, (SELECT COUNT(*) FROM pro_mouvements_stock WHERE user_id = ?) AS mouvements_stock, (SELECT COUNT(*) FROM pro_compta_ecritures WHERE user_id = ?) AS ecritures, (SELECT COUNT(*) FROM produits WHERE user_id = ?) AS produits, (SELECT COUNT(*) FROM factures_recurrentes WHERE user_id = ?) AS modeles_recurrents',
          [req.user.id, req.user.id, req.user.id, req.user.id, req.user.id, req.user.id, req.user.id, req.user.id, req.user.id, req.user.id]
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
        `UPDATE users SET
          entreprise_nom = ?, entreprise_logo = ?, entreprise_adresse = ?, entreprise_telephone = ?,
          entreprise_email = ?, entreprise_ninea = ?, entreprise_rccm = ?, entreprise_site_web = ?,
          entreprise_banque = ?, entreprise_rib = ?, entreprise_conditions_reglement = ?,
          entreprise_mentions_legales = ?, devise = ?, facture_template = ?, signature_default = ?,
          facture_personnalisation = ?, cachet_entreprise = ?
         WHERE id = ?`,
        [
          entreprise_nom, entreprise_logo || null, entreprise_adresse, entreprise_telephone, entreprise_email,
          entreprise_ninea,
          texteOptionnel(entreprise_rccm, lockedUser.entreprise_rccm, 80),
          texteOptionnel(entreprise_site_web, lockedUser.entreprise_site_web, 190),
          texteOptionnel(entreprise_banque, lockedUser.entreprise_banque, 120),
          texteOptionnel(entreprise_rib, lockedUser.entreprise_rib, 100),
          texteOptionnel(entreprise_conditions_reglement, lockedUser.entreprise_conditions_reglement, 5000),
          texteOptionnel(entreprise_mentions_legales, lockedUser.entreprise_mentions_legales, 2000),
          requestedCurrency, template, signature_default || null,
          personnalisationValidee ? JSON.stringify(personnalisationValidee) : null,
          // Champ absent (ancienne page en cache) : le cachet enregistré est conservé.
          cachet_entreprise === undefined ? (lockedUser.cachet_entreprise ?? null) : (cachet_entreprise || null),
          req.user.id
        ]
      );
      await conn.commit();
    } catch (err) {
      if (conn) await conn.rollback().catch(() => {});
      throw err;
    } finally {
      if (conn) conn.release();
    }
    const [rows] = await pool.query('SELECT * FROM users WHERE id = ?', [req.user.id]);
    res.json({ user: sanitizeUser(rows[0]) });
  } catch (err) { next(err); }
});

// Un utilisateur peut changer de formule sans paiement uniquement pendant son essai
// gratuit actif. Le changement conserve strictement la date initiale de fin ; hors essai,
// l'activation d'un plan payant reste réservée à un paiement confirmé par webhook.
/**
 * @openapi
 * /auth/plan:
 *   put:
 *     summary: Permet de choisir une formule pendant l'essai actif ou de revenir au plan Gratuit
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [plan]
 *             properties: { plan: { type: string, enum: [gratuit, standard, starter, pro, entreprise] } }
 *     responses:
 *       200: { description: Formule d'essai modifiée sans réinitialiser sa date d'expiration, ou retour au plan Gratuit. }
 *       403: { description: Un paiement confirmé est requis hors essai actif. }
 */
router.put('/plan', requireAuth, async (req, res, next) => {
  try {
    const requestedPlan = req.body && req.body.plan;
    const targetPlan = requestedPlan === 'gratuit' ? 'gratuit' : normalizeTrialPlan(requestedPlan);
    if (!targetPlan) return res.status(400).json({ error: 'Plan invalide.' });

    const result = await avecAuditAuthAtomique(req, async conn => {
      const lireCompte = async () => {
        const [rows] = await conn.query(
          "SELECT plan, trial_plan, trial_status, trial_ends_at, " +
          "CASE WHEN trial_status = 'trialing' AND trial_ends_at > UTC_TIMESTAMP() THEN 1 ELSE 0 END AS trial_active " +
          "FROM users WHERE id = ? LIMIT 1 FOR UPDATE",
          [req.user.id]
        );
        return rows[0] || null;
      };

      let account = await lireCompte();
      if (!account) return { httpStatus: 404, error: 'Utilisateur introuvable.' };

      // Le middleware traite normalement l'expiration avant la route. Ce second
      // contrôle, sous verrou et dans la même transaction, ferme la fenêtre de course.
      if (account.trial_status === 'trialing' && Number(account.trial_active) !== 1) {
        await expireTrialWithinTransaction(conn, req.user.id);
        account = await lireCompte();
        if (!account) return { httpStatus: 404, error: 'Utilisateur introuvable.' };
      }

      let changed = false;
      let auditEvent = null;

      if (account.trial_status === 'trialing' && Number(account.trial_active) === 1) {
        if (targetPlan === 'gratuit') {
          const [updated] = await conn.query(
            "UPDATE users SET plan = 'gratuit', trial_status = 'expired' " +
            "WHERE id = ? AND trial_status = 'trialing' AND trial_ends_at > UTC_TIMESTAMP()",
            [req.user.id]
          );

          if (updated.affectedRows === 1) {
            changed = true;
            auditEvent = {
              eventType: 'subscription.trial_cancelled',
              reason: 'user_opt_out',
              previousPlan: account.plan,
              nextPlan: 'gratuit',
              trialStatusAfter: 'expired'
            };
          } else {
            await expireTrialWithinTransaction(conn, req.user.id);
          }
        } else if (targetPlan !== account.plan) {
          const [updated] = await conn.query(
            "UPDATE users SET plan = ?, trial_plan = ? " +
            "WHERE id = ? AND trial_status = 'trialing' AND trial_ends_at > UTC_TIMESTAMP()",
            [targetPlan, targetPlan, req.user.id]
          );

          if (updated.affectedRows !== 1) {
            await expireTrialWithinTransaction(conn, req.user.id);
            return {
              httpStatus: 403,
              error: 'Votre période d’essai est terminée. Votre compte est repassé sur le plan Gratuit.',
              code: 'ESSAI_EXPIRE'
            };
          }

          changed = true;
          auditEvent = {
            eventType: 'subscription.trial_plan_changed',
            reason: 'trial_plan_selection',
            previousPlan: account.plan,
            nextPlan: targetPlan,
            trialStatusAfter: 'trialing'
          };
        }
      } else {
        if (targetPlan !== 'gratuit') {
          return {
            httpStatus: 403,
            error: 'Un plan payant ne peut être activé qu’après confirmation du paiement par le prestataire.',
            code: 'PAIEMENT_REQUIS'
          };
        }

        if (account.plan !== 'gratuit') {
          const [updated] = await conn.query(
            "UPDATE users SET plan = 'gratuit' WHERE id = ? AND plan <> 'gratuit'",
            [req.user.id]
          );
          if (updated.affectedRows === 1) {
            changed = true;
            auditEvent = {
              eventType: 'subscription.plan_changed',
              reason: 'user_downgrade_to_free',
              previousPlan: account.plan,
              nextPlan: 'gratuit',
              trialStatusAfter: account.trial_status
            };
          }
        }
      }

      const [rows] = await conn.query('SELECT * FROM users WHERE id = ?', [req.user.id]);
      if (!rows.length) return { httpStatus: 404, error: 'Utilisateur introuvable.' };

      return { httpStatus: 200, user: rows[0], changed, auditEvent };
    }, result => {
      if (!result.auditEvent) return null;
      return {
        tenantId: Number(req.user.id),
        actorUserId: Number(req.user.id),
        actorKind: 'user',
        eventType: result.auditEvent.eventType,
        category: 'billing',
        severity: 'info',
        entityType: 'subscription_plan',
        entityId: String(req.user.id),
        outcome: 'success',
        metadata: {
          previous_plan: result.auditEvent.previousPlan,
          new_plan: result.auditEvent.nextPlan,
          reason: result.auditEvent.reason,
          trial_status_after: result.auditEvent.trialStatusAfter
        }
      };
    });

    if (result.httpStatus !== 200) {
      return res.status(result.httpStatus).json({
        error: result.error,
        ...(result.code ? { code: result.code } : {})
      });
    }

    res.json({ user: sanitizeUser(result.user), changed: result.changed });
  } catch (err) { next(err); }
});


// Met à jour la photo de profil (image encodée en base64, ou null pour la retirer).
/**
 * @openapi
 * /auth/photo:
 *   put:
 *     summary: Met à jour la photo de profil
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [photo]
 *             properties: { photo: { type: string, description: 'Image en base64 (data URL), 4 Mo maximum.' } }
 *     responses:
 *       200:
 *         description: Photo mise à jour.
 *         content:
 *           application/json:
 *             schema: { type: object, properties: { user: { $ref: '#/components/schemas/Utilisateur' } } }
 *       400: { description: "Image trop volumineuse ou format invalide.", content: { application/json: { schema: { $ref: '#/components/schemas/Erreur' } } } }
 */
router.put('/photo', requireAuth, async (req, res, next) => {
  try {
    const { photo } = req.body;
    if (photo) {
      if (photo.length > 6 * 1024 * 1024) {
        return res.status(400).json({ error: 'Image trop volumineuse (4 Mo maximum).' });
      }
      if (!isValidImageDataUrl(photo)) {
        return res.status(400).json({ error: 'Format d\'image invalide.' });
      }
    }
    await pool.query('UPDATE users SET photo = ? WHERE id = ?', [photo || null, req.user.id]);
    const [rows] = await pool.query('SELECT * FROM users WHERE id = ?', [req.user.id]);
    res.json({ user: sanitizeUser(rows[0]) });
  } catch (err) { next(err); }
});

// Réinitialise le tableau de bord : supprime toutes les données transactionnelles
// (clients, produits, factures/devis, lignes, paiements, dépenses) du compte, sans
// supprimer le compte lui-même ni ses informations d'entreprise.
/**
 * @openapi
 * /auth/donnees:
 *   delete:
 *     summary: Réinitialise les données métier du tableau de bord sans supprimer le compte
 *     description: Action irréversible pour les données autorisées. Les factures émises et tout historique comptable ou opérationnel protégé font refuser la réinitialisation avec HTTP 409. L'identité du compte et les paramètres de l'entreprise sont conservés.
 *     tags: [Auth]
 *     responses:
 *       200: { description: "Données métier réinitialisées; le compte et ses paramètres sont conservés." }
 *       409: { description: "Réinitialisation refusée car un historique métier ou comptable doit être conservé." }
 */
router.delete('/donnees', requireAuth, async (req, res, next) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // Verrouille les plages des données qui seraient supprimées afin d'éviter qu'une
    // création concurrente ne passe entre la vérification d'historique et le DELETE.
    await conn.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [req.user.id]);
    for (const table of ['factures', 'clients', 'produits', 'depenses']) {
      await conn.query(`SELECT id FROM ${table} WHERE user_id = ? FOR UPDATE`, [req.user.id]);
    }

    // Le reset historique supprimait toutes les factures émises et faisait cascader
    // pro_compta_facture_events; il désolidarisait aussi les écritures des factures,
    // les mouvements de stock des produits, et les activités CRM/portail des clients.
    // Il ne doit être autorisé que sur un compte sans données métier/audit à préserver.
    const historiques = [
      { table: 'factures', where: "user_id = ? AND type = 'facture'", label: 'factures émises' },
      { table: 'paiements', where: 'user_id = ?', label: 'paiements' },
      { table: 'pro_compta_ecritures', where: 'user_id = ?', label: 'écritures comptables' },
      { table: 'pro_compta_lignes', where: 'user_id = ?', label: 'lignes comptables' },
      { table: 'pro_compta_facture_events', where: 'user_id = ?', label: 'événements de contrepassation' },
      { table: 'pro_avoirs', where: 'user_id = ?', label: 'avoirs' },
      { table: 'pro_acomptes', where: 'user_id = ?', label: 'acomptes' },
      { table: 'pro_refund_requests', where: 'user_id = ?', label: 'demandes de remboursement' },
      { table: 'pro_payment_links', where: 'user_id = ?', label: 'liens de paiement' },
      { table: 'pro_invoice_checkouts', where: 'user_id = ?', label: 'sessions de paiement' },
      { table: 'pro_mouvements_stock', where: 'user_id = ?', label: 'mouvements de stock' },
      { table: 'pro_stocks_entrepots', where: 'user_id = ?', label: 'stocks entrepôts' },
      { table: 'pro_commandes', where: 'user_id = ?', label: 'commandes clients' },
      { table: 'pro_bons_livraison', where: 'user_id = ?', label: 'bons de livraison' },
      { table: 'pro_commandes_fournisseurs', where: 'user_id = ?', label: 'commandes fournisseurs' },
      { table: 'pro_commandes_fournisseurs_lignes', where: 'user_id = ?', label: 'lignes achats' },
      { table: 'pro_receptions_achats', where: 'user_id = ?', label: 'réceptions achats' },
      { table: 'pro_receptions_achats_lignes', where: 'user_id = ?', label: 'lignes de réception' },
      { table: 'factures_recurrentes', where: 'user_id = ?', label: 'factures récurrentes' },
      { table: 'pro_customer_portal_access', where: 'user_id = ?', label: 'accès portail client' },
      { table: 'pro_portal_quote_decisions', where: 'user_id = ?', label: 'décisions portail' },
      { table: 'pro_crm_activities', where: 'user_id = ?', label: 'activités CRM' },
      { table: 'pro_documents', where: 'user_id = ? AND (facture_id IS NOT NULL OR client_id IS NOT NULL)', label: 'documents liés' },
      { table: 'pro_audit_logs', where: 'user_id = ?', label: 'journal d’audit' },
      { table: 'pro_caisse_operations', where: 'user_id = ?', label: 'opérations de caisse' }
    ];

    for (const historique of historiques) {
      const [rows] = await conn.query(
        `SELECT id FROM ${historique.table} WHERE ${historique.where} FOR UPDATE`,
        [req.user.id]
      );
      if (rows.length > 0) {
        await conn.rollback();
        return res.status(409).json({
          error: 'Réinitialisation refusée : des données métier ou comptables historiques sont présentes (' +
            historique.label + '). Exportez et archivez vos données avant toute opération de réinitialisation.',
          code: 'RESET_HISTORIQUE_PROTEGE'
        });
      }
    }

    // Compte sans historique protégé : les brouillons et données non comptabilisées
    // peuvent être supprimés dans cette transaction; les données d'entreprise restent.
    await conn.query('DELETE FROM factures WHERE user_id = ?', [req.user.id]);
    await conn.query('DELETE FROM clients WHERE user_id = ?', [req.user.id]);
    await conn.query('DELETE FROM produits WHERE user_id = ?', [req.user.id]);
    await conn.query('DELETE FROM depenses WHERE user_id = ?', [req.user.id]);
    await conn.commit();
    res.json({ success: true });
  } catch (err) {
    await conn.rollback();
    next(err);
  } finally {
    conn.release();
  }
});

function sanitizeUser(user) {
  // Retire toutes les colonnes internes/secrètes avant de renvoyer l'utilisateur au frontend —
  // pas seulement password_hash. reset_token_hash/reset_token_expires étaient jusqu'ici renvoyés
  // tels quels sur /auth/me et toutes les routes qui passent par cette fonction (voir
  // AUDIT_PRODUCTION.md §2.2) : même si seul le propriétaire du compte pouvait les lire, envoyer
  // le hash d'un jeton de réinitialisation actif au JavaScript client n'a aucune raison d'être.
  const { password_hash, reset_token_hash, reset_token_expires, email_verify_token_hash, email_verify_expires,
    email_verification_required_at, email_verify_last_sent_at, admin_totp_secret_enc, admin_totp_last_step, ...rest } = user;
  // La colonne est stockée en JSON texte (voir migration facture_personnalisation) ; on la renvoie
  // au client déjà parsée pour lui éviter un JSON.parse. Une valeur corrompue ne doit jamais faire
  // planter la réponse : on retombe alors sur "pas de personnalisation" (comportement par défaut).
  if (typeof rest.facture_personnalisation === 'string') {
    try {
      rest.facture_personnalisation = JSON.parse(rest.facture_personnalisation);
    } catch {
      rest.facture_personnalisation = null;
    }
  }
  return rest;
}

module.exports = router;
