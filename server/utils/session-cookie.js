'use strict';

// Cookie de session HttpOnly. En production, on utilise le préfixe `__Host-` :
// le navigateur refuse alors le cookie s'il n'est pas `Secure`, s'il a un
// `Domain` ou si son `Path` n'est pas `/`. Cela empêche un sous-domaine
// compromis de forcer un cookie de session sur le domaine principal.
//
// En développement (HTTP sur localhost), le préfixe n'est pas utilisable car
// il exige Secure. On garde donc `sf_token` pour ne pas casser le local.
const LEGACY_COOKIE_NAME = 'sf_token';

function sessionCookieName(env = process.env.NODE_ENV) {
  return env === 'production' ? '__Host-sf_token' : LEGACY_COOKIE_NAME;
}

function cookieOptions(env = process.env.NODE_ENV) {
  return {
    httpOnly: true,
    secure: env === 'production',
    sameSite: 'lax',
    path: '/'
  };
}

function setSessionCookie(res, token, maxAge, env = process.env.NODE_ENV) {
  const name = sessionCookieName(env);
  const options = cookieOptions(env);
  res.cookie(name, token, { ...options, maxAge });
  // Nettoie l'ancien nom après le basculement vers `__Host-sf_token` : sans
  // cela, un navigateur pourrait conserver les deux cookies et envoyer
  // l'ancien jeton (potentiellement plus long) à chaque requête.
  if (name !== LEGACY_COOKIE_NAME) {
    res.clearCookie(LEGACY_COOKIE_NAME, options);
  }
}

function clearSessionCookie(res, env = process.env.NODE_ENV) {
  const options = cookieOptions(env);
  res.clearCookie(sessionCookieName(env), options);
  if (sessionCookieName(env) !== LEGACY_COOKIE_NAME) {
    res.clearCookie(LEGACY_COOKIE_NAME, options);
  }
}

function readSessionToken(cookies, env = process.env.NODE_ENV) {
  if (!cookies || typeof cookies !== 'object') return null;
  return cookies[sessionCookieName(env)] || cookies[LEGACY_COOKIE_NAME] || null;
}

module.exports = {
  LEGACY_COOKIE_NAME,
  sessionCookieName,
  cookieOptions,
  setSessionCookie,
  clearSessionCookie,
  readSessionToken
};
