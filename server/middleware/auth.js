const jwt = require('jsonwebtoken');
const { pool } = require('../config/db');
const { getSessionContext } = require('../utils/session');
const { readSessionToken } = require('../utils/session-cookie');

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

async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const bearerToken = header.startsWith('Bearer ') ? header.slice(7) : null;

  // Migration progressive vers un cookie HttpOnly (voir SECURITY_REPORT.md et
  // server/routes/auth.js, definirCookieSession) : l'en-tête Authorization reste la source
  // d'authentification prioritaire et inchangée — c'est toujours elle qui authentifie le
  // frontend web actuel (localStorage) et l'app mobile Capacitor (cross-origin, un cookie n'y
  // fonctionnerait pas). Le cookie sf_token n'est utilisé qu'en repli, si aucun en-tête
  // Authorization n'est fourni — ce qui ne change rien au comportement observable aujourd'hui.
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
  if (viaCookie && METHODES_SENSIBLES.has(req.method) && req.headers[EN_TETE_ANTI_CSRF] !== VALEUR_ANTI_CSRF) {
    return res.status(403).json({ error: 'Requête refusée (protection CSRF) — en-tête requis manquant.' });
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
    if (Number(account.trial_expired) === 1) {
      await pool.query(
        `UPDATE users
         SET plan = 'gratuit', trial_status = 'expired'
         WHERE id = ? AND trial_status = 'trialing'
           AND (trial_ends_at IS NULL OR trial_ends_at <= UTC_TIMESTAMP())`,
        [payload.id]
      );
      account.plan = 'gratuit';
      account.trial_status = 'expired';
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

module.exports = { requireAuth };
