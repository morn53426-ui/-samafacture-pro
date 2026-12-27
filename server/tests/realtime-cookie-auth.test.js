'use strict';

// Authentification Socket.IO : le web same-origin peut présenter le cookie de session
// HttpOnly (contrôlé strictement par Origin), tandis que l'app native Capacitor conserve
// handshake.auth.token (Bearer). Test unitaire : la validation en base est remplacée par un
// double contrôlable, aucun serveur MySQL n'est nécessaire.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'secret-de-test-ne-jamais-utiliser-en-production';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const jwt = require('jsonwebtoken');

const sessionPath = require.resolve('../utils/session');
const etatSession = { valide: true, compte: { token_version: 0, closed_at: null, email_verification_required_at: null, email_verified_at: null } };
require.cache[sessionPath] = {
  id: sessionPath,
  filename: sessionPath,
  loaded: true,
  exports: {
    jetonEstValide: async () => etatSession.valide,
    getSessionContext: async () => (etatSession.valide ? etatSession.compte : null)
  }
};

const realtimePath = require.resolve('../realtime');
delete require.cache[realtimePath];
const {
  initSocket,
  closeSocket,
  parseCookieHeader,
  origineSocketAutorisee
} = require('../realtime');

let serveur;
let middleware;

function jeton({ id = 1, email = 'socket@test.sn' } = {}) {
  return jwt.sign(
    { id, email, role: 'user', nom: 'Test', tv: 0 },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  );
}

function handshake(middlewareFn, { token = null, cookie = null, origin = null, host = 'app.sunupilot.test' } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (origin) headers.origin = origin;
  if (host) headers.host = host;
  const socket = { handshake: { auth: token ? { token } : {}, headers } };
  return new Promise((resolve) => {
    middlewareFn(socket, (err) => resolve({ err, socket }));
  });
}

before(async () => {
  process.env.APP_URL = 'https://app.sunupilot.test';
  delete process.env.REDIS_URL;
  serveur = http.createServer();
  const io = await initSocket(serveur);
  middleware = io.sockets._fns[0];
  assert.equal(typeof middleware, 'function', 'le middleware d’authentification Socket.IO doit être enregistré');
});

after(async () => {
  await closeSocket();
  if (serveur) await new Promise((resolve) => serveur.close(resolve));
});

test('parseCookieHeader décode plusieurs cookies et ignore les fragments invalides', () => {
  assert.deepEqual(parseCookieHeader('sf_token=abc%2Edef; theme=light; =vide'), {
    sf_token: 'abc.def',
    theme: 'light'
  });
  assert.deepEqual(parseCookieHeader('malformed'), {});
  assert.deepEqual(parseCookieHeader(undefined), {});
});

test('origineSocketAutorisee n’accepte que l’hôte courant ou une origine explicitement autorisée', () => {
  const allowed = ['https://admin.sunupilot.test'];
  assert.equal(origineSocketAutorisee('https://app.sunupilot.test', 'app.sunupilot.test', allowed), true);
  assert.equal(origineSocketAutorisee('https://admin.sunupilot.test', 'app.sunupilot.test', allowed), true);
  assert.equal(origineSocketAutorisee('https://evil.example', 'app.sunupilot.test', allowed), false);
  assert.equal(origineSocketAutorisee('https://evil.example', 'app.sunupilot.test', allowed, 'evil.example'), false);
  assert.equal(origineSocketAutorisee('https://admin.sunupilot.test', 'app-interne:3000', allowed, 'admin.sunupilot.test'), true);
  assert.equal(origineSocketAutorisee('null', 'app.sunupilot.test', allowed), false);
  assert.equal(origineSocketAutorisee(undefined, 'app.sunupilot.test', allowed), false);
});

test('cookie de session + Origin same-origin : handshake accepté', async () => {
  const { err, socket } = await handshake(middleware, {
    cookie: `sf_token=${jeton({ id: 7 })}`,
    origin: 'https://app.sunupilot.test',
    host: 'app.sunupilot.test'
  });
  assert.equal(err, undefined);
  assert.equal(socket.userId, 7);
  assert.equal(socket.tenantId, 7);
});

test('cookie de session sans Origin ou avec une origine tierce : handshake refusé (CSWSH)', async () => {
  for (const origin of [null, 'https://evil.example', 'null']) {
    const { err } = await handshake(middleware, {
      cookie: `sf_token=${jeton()}`,
      origin,
      host: 'app.sunupilot.test'
    });
    assert.ok(err, 'origine ' + origin + ' doit être refusée');
  }
});

test('Bearer explicite (application native) accepté sans Origin, prioritaire sur le cookie', async () => {
  const { err, socket } = await handshake(middleware, {
    token: jeton({ id: 11 }),
    cookie: 'sf_token=jeton-cookie-invalide',
    host: 'app.sunupilot.test'
  });
  assert.equal(err, undefined);
  assert.equal(socket.userId, 11);
});

test('aucun jeton ou session révoquée : handshake refusé', async () => {
  const sansJeton = await handshake(middleware, { host: 'app.sunupilot.test' });
  assert.ok(sansJeton.err);

  etatSession.valide = false;
  try {
    const revoque = await handshake(middleware, {
      cookie: `sf_token=${jeton()}`,
      origin: 'https://app.sunupilot.test',
      host: 'app.sunupilot.test'
    });
    assert.ok(revoque.err, 'un jeton révoqué doit être refusé');
  } finally {
    etatSession.valide = true;
  }
});

test('un compte email non confirmé ne peut pas ouvrir de Socket.IO avant vérification', async () => {
  const compteInitial = etatSession.compte;
  try {
    etatSession.compte = {
      token_version: 0,
      closed_at: null,
      email_verification_required_at: '2026-12-20 10:00:00',
      email_verified_at: null
    };
    const avant = await handshake(middleware, {
      token: jeton({ id: 12 }),
      host: 'app.sunupilot.test'
    });
    assert.ok(avant.err, 'le jeton d’inscription non confirmé ne doit pas ouvrir de socket');

    etatSession.compte = { ...etatSession.compte, email_verified_at: '2026-12-20 10:05:00' };
    const apres = await handshake(middleware, {
      token: jeton({ id: 12 }),
      host: 'app.sunupilot.test'
    });
    assert.equal(apres.err, undefined);
    assert.equal(apres.socket.userId, 12);
  } finally {
    etatSession.compte = compteInitial;
  }
});

test('un compte bloqué par la plateforme ne peut pas ouvrir de connexion temps réel', async () => {
  etatSession.valide = true;
  etatSession.compte.platform_blocked = 1;
  try {
    const { err } = await handshake(middleware, { token: jeton() });
    assert.ok(err, 'la connexion doit être refusée');
  } finally {
    delete etatSession.compte.platform_blocked;
  }
});
