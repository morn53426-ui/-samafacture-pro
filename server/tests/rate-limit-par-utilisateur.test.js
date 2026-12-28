// Vérifie la logique de la clé de apiLimiter (server/app.js) — voir
// docs/guides/AMELIORATIONS_SCALABILITE.md §7 : comptage par utilisateur authentifié plutôt que par IP.
// Le helper testé est celui réellement utilisé par app.js (Bearer et cookie de session).
process.env.JWT_SECRET = process.env.JWT_SECRET || 'secret-de-test-ne-jamais-utiliser-en-production';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

const { sessionUserId } = require('../utils/session-identity');

function cleLimite(req) {
  const userId = sessionUserId(req);
  return userId ? `user:${userId}` : req.ip;
}

function jetonPour(id) {
  return jwt.sign({ id, email: 'x@x.sn', role: 'user', nom: 'X' }, process.env.JWT_SECRET, { expiresIn: '1h' });
}

describe('apiLimiter — comptage par utilisateur plutôt que par IP', () => {
  test('deux utilisateurs différents derrière la même IP obtiennent deux clés différentes', () => {
    const memeIp = '203.0.113.5';
    const cle1 = cleLimite({ headers: { authorization: `Bearer ${jetonPour(1)}` }, ip: memeIp });
    const cle2 = cleLimite({ headers: { authorization: `Bearer ${jetonPour(2)}` }, ip: memeIp });
    assert.notEqual(cle1, cle2, 'deux utilisateurs distincts ne doivent pas partager le même quota');
    assert.equal(cle1, 'user:1');
    assert.equal(cle2, 'user:2');
  });

  test('sans jeton (visiteur anonyme) → repli sur l\'IP, comportement inchangé', () => {
    const cle = cleLimite({ headers: {}, ip: '203.0.113.9' });
    assert.equal(cle, '203.0.113.9');
  });

  test('un jeton invalide/forgé (mauvaise signature) → repli sur l\'IP, pas sur l\'identifiant réclamé', () => {
    // Un jeton signé avec une autre clé ne doit JAMAIS permettre de compter contre le quota de
    // l'utilisateur qu'il prétend être — sinon n'importe qui pourrait épuiser le quota d'un
    // autre en devinant son id numérique.
    const jetonForge = jwt.sign({ id: 42 }, 'une-autre-cle-que-le-serveur-nutilise-pas');
    const cle = cleLimite({ headers: { authorization: `Bearer ${jetonForge}` }, ip: '203.0.113.9' });
    assert.equal(cle, '203.0.113.9', 'doit retomber sur l\'IP, jamais sur "user:42"');
  });

  test('un jeton expiré → repli sur l\'IP', () => {
    const jetonExpire = jwt.sign({ id: 7 }, process.env.JWT_SECRET, { expiresIn: -10 });
    const cle = cleLimite({ headers: { authorization: `Bearer ${jetonExpire}` }, ip: '203.0.113.9' });
    assert.equal(cle, '203.0.113.9');
  });

  test('une session cookie valide est comptée par utilisateur, pas par IP', () => {
    const req = {
      headers: {},
      cookies: { sf_token: jetonPour(11) },
      ip: '203.0.113.9'
    };
    assert.equal(sessionUserId(req, { env: 'development' }), 11);
    assert.equal(cleLimite(req), 'user:11');
  });

  test('le cookie __Host-sf_token de production est reconnu en priorité sur l’ancien nom', () => {
    const req = {
      headers: {},
      cookies: {
        '__Host-sf_token': jetonPour(12),
        sf_token: jetonPour(99)
      },
      ip: '203.0.113.9'
    };
    assert.equal(sessionUserId(req, { env: 'production' }), 12);
  });

  test('un Bearer invalide ne laisse pas retomber la limitation sur un cookie valide', () => {
    // Même priorité que requireAuth : la requête sera refusée, pas authentifiée par le cookie.
    const req = {
      headers: { authorization: 'Bearer jeton-invalide' },
      cookies: { sf_token: jetonPour(15) },
      ip: '203.0.113.9'
    };
    assert.equal(sessionUserId(req), null);
    assert.equal(cleLimite(req), '203.0.113.9');
  });

  test('un identifiant non numérique dans un jeton valide est refusé', () => {
    const token = jwt.sign({ id: '1 OR 1=1' }, process.env.JWT_SECRET, { expiresIn: '1h' });
    assert.equal(sessionUserId({ headers: { authorization: `Bearer ${token}` } }), null);
  });
});
