'use strict';

// Règle unique de contrôle d'origine pour les requêtes authentifiées par cookie (HTTP et
// Socket.IO). Le navigateur joint le cookie automatiquement : l'origine de la requête doit
// donc désigner l'hôte courant ou une origine explicitement autorisée.

function originesAutorisees(env = process.env) {
  return String(env.ALLOWED_ORIGINS || env.APP_URL || '')
    .split(',').map(o => o.trim()).filter(Boolean);
}

function hostsDesOrigines(allowedOrigins) {
  const hosts = new Set();
  for (const origin of allowedOrigins || []) {
    try {
      hosts.add(new URL(origin).host.toLowerCase());
    } catch (_) {
      // Origine de configuration invalide : elle ne peut pas rendre un hôte de confiance.
    }
  }
  return hosts;
}

// Hôte attendu : X-Forwarded-Host n'est retenu que s'il correspond à une origine
// explicitement autorisée (ALLOWED_ORIGINS / APP_URL). Un en-tête fourni par le client
// ne doit jamais devenir l'hôte de confiance : sinon on retombe sur Host.
function hoteAttendu(headers = {}, allowedOrigins = []) {
  const forwarded = String(headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase();
  if (forwarded && hostsDesOrigines(allowedOrigins).has(forwarded)) return forwarded;
  return String(headers.host || '').split(',')[0].trim().toLowerCase();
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
