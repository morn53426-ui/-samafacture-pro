'use strict';

// Règle unique de contrôle d'origine pour les requêtes authentifiées par cookie (HTTP et
// Socket.IO). Le navigateur joint le cookie automatiquement : l'origine de la requête doit
// donc désigner l'hôte courant ou une origine explicitement autorisée.

function originesAutorisees(env = process.env) {
  return String(env.ALLOWED_ORIGINS || env.APP_URL || '')
    .split(',').map(o => o.trim()).filter(Boolean);
}

// Hôte attendu : X-Forwarded-Host (proxy inverse) en priorité, sinon Host.
function hoteAttendu(headers = {}) {
  return String(headers['x-forwarded-host'] || headers.host || '')
    .split(',')[0].trim().toLowerCase();
}

function origineCorrespond(origin, host, allowedOrigins) {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    if (allowedOrigins.includes(origin)) return true;
    return Boolean(host) && parsed.host.toLowerCase() === host;
  } catch (_) {
    return false;
  }
}

module.exports = { originesAutorisees, hoteAttendu, origineCorrespond };
