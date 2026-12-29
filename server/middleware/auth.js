const jwt = require('jsonwebtoken');

const { getSessionContext } = require('../utils/session');
const { readSessionToken } = require('../utils/session-cookie');
const { originesAutorisees, hoteAttendu, origineCorrespond } = require('../utils/origin-check');
const { expireTrialIfDue } = require('../services/free-trial-lifecycle');
const { expireSubscriptionIfDue } = require('../services/saas-billing');

// Méthodes qui modifient un état côté serveur — précisément celles qu'une requête intersites
// forgée (CSRF) chercherait à déclencher. GET/HEAD/OPTIONS ne devraient jamais avoir d'effet de
// bord, donc pas besoin de les protéger ici.
const METHODES_SENSIBLES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// En-tête que seul du JavaScript same-origin peut poser (un <form>/<img>/<script> forgé depuis
// un autre site ne peut pas ajouter d'en-tête personnalisé à sa requête). Sert de seconde
// protection CSRF pour les requêtes authentifiées uniquement par cookie — voir plus bas et
// public/js/api.js (Api.request() l'envoie systématiquement).
const EN_TETE_ANTI_CSRF = 'x-requested-with';
const VALEUR_ANTI_CSRF = 'SamaFacturePro';

// Défense en profondeur CSRF pour les requêtes authentifiées par cookie : si le navigateur
// envoie un en-tête Origin (cas de toute requête fetch/XHR cross-origin ou POST same-origin
// moderne), il doit désigner le même hôte que la requête ou une origine explicitement autorisée.
// Un site tiers ne peut donc pas déclencher de mutation même si l'en-tête personnalisé venait
// à être contourné. Les clients sans Origin (tests, outils) restent soumis à l'en-tête anti-CSRF.
function origineAutoriseePourCookie(req) {
  const origin = req.headers && req.headers.origin;
  if (!origin) return true;
  const allowedOrigins = originesAutorisees();
  return origineCorrespond(origin, hoteAttendu(req.headers, allowedOrigins), allowedOrigins);
}

async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const bearerToken = header.startsWith('Bearer ') ? header.slice(7) : null;

  // Migration progressive vers un cookie HttpOnly (voir docs/SECURITE_ET_AUTHENTIFICATION.md et
  // server/routes/auth.js, definirCookieSession) : l'en-tête Authorization reste la source
  // d'authentification prioritaire et inchangée — c'est le contrat des clients natifs
  // Capacitor, des intégrations API et du rendu PDF interne. Le frontend web same-origin
  // n'envoie plus de Bearer : il s'authentifie uniquement par le cookie de session
  // (`__Host-sf_token` en production, `sf_token` en développement), utilisé ici en repli
  // quand aucun en-tête Authorization n'est fourni.
  const cookieToken = readSessionToken(req.cookies);
  const token = bearerToken || cookieToken;
  const viaCookie = !bearerToken && !!cookieToken;

  if (!token) {
    return res.status(401).json({ error: 'Authentification requise.' });
  }

  // Protection CSRF : contrairement à l'en-tête Authorization (qu'un site tiers ne peut pas
  // positionner), un cookie est envoyé automatiquement par le navigateur sur toute requête vers
  // ce domaine — y compris déclenchée depuis un site tiers. SameSite=Lax (voir
  // definirCookieSession) bloque déjà la plupart des cas ; ceci ajoute une seconde couche pour
  // les requêtes qui modifient des données et ne sont authentifiées que par ce cookie.
  if (viaCookie && METHODES_SENSIBLES.has(req.method)) {
    if (req.headers[EN_TETE_ANTI_CSRF] !== VALEUR_ANTI_CSRF) {
      return res.status(403).json({ error: 'Requête refusée (protection CSRF) — en-tête requis manquant.' });
    }
    if (!origineAutoriseePourCookie(req)) {
      return res.status(403).json({ error: 'Requête refusée (protection CSRF) — origine non autorisée.' });
    }
  }

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch (err) {
    return res.status(401).json({ error: 'Session invalide ou expirée. Veuillez vous reconnecter.' });
  }

  // La base valide la version du JWT et fournit l'état du plan. L'expiration est
  // appliquée ici, avant les routes et les quotas qui lisent users.plan directement.
  try {
    const account = await getSessionContext(payload);
    if (!account) {
      return res.status(401).json({ error: 'Session invalide ou expirée. Veuillez vous reconnecter.' });
    }
    if (Number(account.platform_blocked) === 1) {
      return res.status(403).json({ error: account.platform_block_reason || 'Votre compte est temporairement bloqué par l’administration.', code: 'COMPTE_BLOQUE', blocked_until: account.platform_blocked_until || null });
    }
    if (Number(account.trial_expired) === 1) {
      // La transition et sa preuve HMAC sont atomiques et idempotentes entre workers.
      await expireTrialIfDue(payload.id);
      account.plan = 'gratuit';
      account.trial_status = 'expired';
    }
    if (Number(account.subscription_expired) === 1 && await expireSubscriptionIfDue(payload.id)) {
      const refreshed = await getSessionContext(payload);
      account.plan = refreshed?.plan || 'gratuit';
    }
    if (account.email_verification_required_at && !account.email_verified_at) {
      const requestPath = String(req.originalUrl || req.url || '').split('?')[0];
      const canResendEmailVerification = req.method === 'POST' &&
        /\/api\/auth\/renvoyer-verification$/.test(requestPath);
      if (!canResendEmailVerification) {
        return res.status(403).json({
          error: 'Confirmez votre adresse email avant d’accéder à votre espace.',
          code: 'EMAIL_VERIFICATION_REQUIRED'
        });
      }
    }
    req.user = {
      ...payload,
      plan: account.plan || 'gratuit',
      trial_plan: account.trial_plan || null,
      trial_status: account.trial_status || 'not_started',
      trial_started_at: account.trial_started_at || null,
      trial_ends_at: account.trial_ends_at || null
    };
  } catch (err) {
    return res.status(503).json({ error: 'Service temporairement indisponible.' });
  }
  next();
}

module.exports = { requireAuth, origineAutoriseePourCookie };
