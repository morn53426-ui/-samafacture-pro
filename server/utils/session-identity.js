'use strict';

const jwt = require('jsonwebtoken');

const { readSessionToken } = require('./session-cookie');

// Identité vérifiée d'une requête pour les usages synchrones qui ne peuvent pas
// interroger MySQL (limitation de débit par exemple). Même priorité que
// requireAuth : un en-tête Bearer présent masque le cookie, même s'il est invalide.
// Retourne uniquement un identifiant numérique sûr, jamais une valeur brute.
function sessionUserId(req, { secret = process.env.JWT_SECRET, env = process.env.NODE_ENV } = {}) {
  if (!req || !secret) return null;
  const header = (req.headers && req.headers.authorization) || '';
  const bearerToken = header.startsWith('Bearer ') ? header.slice(7) : null;
  const token = bearerToken || readSessionToken(req.cookies, env);
  if (!token) return null;
  try {
    const payload = jwt.verify(token, secret, { algorithms: ['HS256'] });
    const id = Number(payload && payload.id);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  } catch (_) {
    return null;
  }
}

module.exports = { sessionUserId };
