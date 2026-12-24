// Test unitaire pur de server/middleware/auth.js : ne nécessite ni base de données ni serveur
// HTTP réel (contrairement à auth.test.js) — seulement `jsonwebtoken`, déjà une dépendance du
// projet. Non exécuté dans cet environnement (pas de node_modules ici, voir
// AUDIT_PRODUCTION.md §1.1) — à lancer avec `npm test` une fois `npm install` fait.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'secret-de-test-ne-jamais-utiliser-en-production';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
// requireAuth vérifie désormais la version de jeton en base (utils/session.js). Ce test reste un test
// unitaire pur : on remplace ce module par un double contrôlable, sans base de données.
const sessionPath = require.resolve('../utils/session');
const etatSession = { valide: true };
require.cache[sessionPath] = {
  id: sessionPath, filename: sessionPath, loaded: true,
  exports: {
    getSessionContext: async (payload) => etatSession.valide ? ({
      token_version: Number(payload.tv || 0),
      plan: 'gratuit',
      trial_plan: null,
      trial_status: 'not_started',
      trial_started_at: null,
      trial_ends_at: null,
      trial_expired: 0
    }) : null
  }
};
const { requireAuth, origineAutoriseePourCookie } = require('../middleware/auth');

function jetonValide() {
  return jwt.sign({ id: 1, email: 'test@test.sn', role: 'user', nom: 'Test' }, process.env.JWT_SECRET, { expiresIn: '1h' });
}

/** Construit un faux req/res minimal, dans le même style que ce que Express passerait. */
function fauxeRequete({ method = 'GET', authorization = null, cookies = {}, xRequestedWith = null, host = null, origin = null } = {}) {
  const headers = {};
  if (authorization) headers.authorization = authorization;
  if (xRequestedWith) headers['x-requested-with'] = xRequestedWith;
  if (host) headers.host = host;
  if (origin) headers.origin = origin;
  return { method, headers, cookies };
}

function fauxeReponse() {
  const res = { statusCode: null, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (payload) => { res.body = payload; return res; };
  return res;
}

describe('requireAuth — en-tête Authorization (comportement existant, inchangé)', () => {
  test('un jeton Bearer valide authentifie normalement, quelle que soit la méthode', async () => {
    const req = fauxeRequete({ method: 'POST', authorization: `Bearer ${jetonValide()}` });
    const res = fauxeReponse();
    let appele = false;
    await requireAuth(req, res, () => { appele = true; });
    assert.equal(appele, true);
    assert.equal(req.user.email, 'test@test.sn');
    assert.equal(res.statusCode, null); // next() a été appelé, aucune réponse d'erreur envoyée
  });

  test("aucun jeton (ni en-tête, ni cookie) → 401", async () => {
    const req = fauxeRequete({});
    const res = fauxeReponse();
    let appele = false;
    await requireAuth(req, res, () => { appele = true; });
    assert.equal(appele, false);
    assert.equal(res.statusCode, 401);
  });

  test('un jeton invalide/expiré → 401', async () => {
    const req = fauxeRequete({ authorization: 'Bearer ceci-nest-pas-un-jwt-valide' });
    const res = fauxeReponse();
    await requireAuth(req, res, () => {});
    assert.equal(res.statusCode, 401);
  });
});

describe('requireAuth — repli sur le cookie sf_token (migration progressive)', () => {
  test("GET via cookie seul (sans en-tête Authorization) fonctionne, sans exiger l'en-tête anti-CSRF", async () => {
    const req = fauxeRequete({ method: 'GET', cookies: { sf_token: jetonValide() } });
    const res = fauxeReponse();
    let appele = false;
    await requireAuth(req, res, () => { appele = true; });
    assert.equal(appele, true, 'GET ne modifie rien : pas besoin de protection CSRF');
  });

  test("POST via cookie seul, SANS l'en-tête anti-CSRF → refusé (403)", async () => {
    const req = fauxeRequete({ method: 'POST', cookies: { sf_token: jetonValide() } });
    const res = fauxeReponse();
    let appele = false;
    await requireAuth(req, res, () => { appele = true; });
    assert.equal(appele, false);
    assert.equal(res.statusCode, 403);
  });

  test("POST via cookie, AVEC l'en-tête anti-CSRF attendu → autorisé", async () => {
    const req = fauxeRequete({ method: 'POST', cookies: { sf_token: jetonValide() }, xRequestedWith: 'SamaFacturePro' });
    const res = fauxeReponse();
    let appele = false;
    await requireAuth(req, res, () => { appele = true; });
    assert.equal(appele, true);
  });

  test("POST via cookie avec en-tête anti-CSRF mais origine tierce → refusé (403)", async () => {
    const req = fauxeRequete({
      method: 'POST',
      cookies: { sf_token: jetonValide() },
      xRequestedWith: 'SamaFacturePro',
      host: 'app.sunupilot.test',
      origin: 'https://site-malveillant.example'
    });
    const res = fauxeReponse();
    let appele = false;
    await requireAuth(req, res, () => { appele = true; });
    assert.equal(appele, false);
    assert.equal(res.statusCode, 403);
    assert.match(res.body.error, /origine/i);
  });

  test('POST via cookie avec origine du même hôte ou origine autorisée explicitement → autorisé', async () => {
    for (const origin of ['https://app.sunupilot.test', 'https://admin.sunupilot.test']) {
      const req = fauxeRequete({
        method: 'POST',
        cookies: { sf_token: jetonValide() },
        xRequestedWith: 'SamaFacturePro',
        host: 'app.sunupilot.test',
        origin
      });
      const res = fauxeReponse();
      let appele = false;
      const previous = process.env.ALLOWED_ORIGINS;
      process.env.ALLOWED_ORIGINS = 'https://admin.sunupilot.test';
      try {
        await requireAuth(req, res, () => { appele = true; });
      } finally {
        if (previous === undefined) delete process.env.ALLOWED_ORIGINS;
        else process.env.ALLOWED_ORIGINS = previous;
      }
      assert.equal(appele, true, origin + ' doit être acceptée');
    }
  });

  test("GET via cookie depuis une origine tierce reste autorisé (lecture seule, pas de CSRF)", async () => {
    const req = fauxeRequete({
      method: 'GET',
      cookies: { sf_token: jetonValide() },
      host: 'app.sunupilot.test',
      origin: 'https://site-malveillant.example'
    });
    const res = fauxeReponse();
    let appele = false;
    await requireAuth(req, res, () => { appele = true; });
    assert.equal(appele, true);
  });

  test("un en-tête Authorization présent est TOUJOURS prioritaire sur le cookie (pas de vérif CSRF dans ce cas)", async () => {
    // Si jamais le cookie contenait un jeton invalide/périmé mais que Authorization est valide,
    // le comportement actuel (celui de tout le frontend aujourd'hui) doit continuer à passer.
    const req = fauxeRequete({
      method: 'POST',
      authorization: `Bearer ${jetonValide()}`,
      cookies: { sf_token: 'jeton-cookie-invalide-sans-rapport' }
    });
    const res = fauxeReponse();
    let appele = false;
    await requireAuth(req, res, () => { appele = true; });
    assert.equal(appele, true);
  });
});

describe('origineAutoriseePourCookie — défense en profondeur CSRF', () => {
  test('absence d’Origin, hôte identique, hôte autorisé et origine invalide', () => {
    const previous = process.env.ALLOWED_ORIGINS;
    process.env.ALLOWED_ORIGINS = 'https://app.example.test, https://admin.example.test, https://autre.example.test';
    try {
      assert.equal(origineAutoriseePourCookie({ headers: { host: 'app.example.test' } }), true);
      assert.equal(origineAutoriseePourCookie({
        headers: { host: 'app.example.test', origin: 'https://app.example.test' }
      }), true);
      assert.equal(origineAutoriseePourCookie({
        headers: { host: 'app.example.test', origin: 'https://admin.example.test' }
      }), true);
      assert.equal(origineAutoriseePourCookie({
        headers: { 'x-forwarded-host': 'app.example.test', host: 'interne:4000', origin: 'https://app.example.test' }
      }), true);
      assert.equal(origineAutoriseePourCookie({
        headers: { host: 'app.example.test', origin: 'https://evil.example' }
      }), false);
      assert.equal(origineAutoriseePourCookie({
        headers: { host: 'app.example.test', 'x-forwarded-host': 'evil.example', origin: 'https://evil.example' }
      }), false);
      assert.equal(origineAutoriseePourCookie({
        headers: {
          host: 'app.example.test',
          'x-forwarded-host': 'evil.example',
          origin: 'https://evil.example',
          'x-requested-with': 'SamaFacturePro'
        }
      }), false);
      assert.equal(origineAutoriseePourCookie({
        headers: { host: 'app.example.test', origin: 'null' }
      }), false);
      assert.equal(origineAutoriseePourCookie({ headers: {} }), true);
    } finally {
      if (previous === undefined) delete process.env.ALLOWED_ORIGINS;
      else process.env.ALLOWED_ORIGINS = previous;
    }
  });
});

describe('requireAuth — révocation des sessions (token_version)', () => {
  test('un jeton dont la version ne correspond plus au compte est refusé (401)', async () => {
    etatSession.valide = false;
    try {
      const req = fauxeRequete({ authorization: `Bearer ${jetonValide()}` });
      const res = fauxeReponse();
      let appele = false;
      await requireAuth(req, res, () => { appele = true; });
      assert.equal(appele, false);
      assert.equal(res.statusCode, 401);
    } finally {
      etatSession.valide = true;
    }
  });
});
