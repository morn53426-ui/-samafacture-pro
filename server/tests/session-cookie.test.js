'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const {
  LEGACY_COOKIE_NAME,
  sessionCookieName,
  cookieOptions,
  setSessionCookie,
  clearSessionCookie,
  readSessionToken
} = require('../utils/session-cookie');

function fauxeReponse() {
  return {
    cookies: [],
    cleared: [],
    cookie(name, value, options) {
      this.cookies.push({ name, value, options });
    },
    clearCookie(name, options) {
      this.cleared.push({ name, options });
    }
  };
}

describe('cookie de session — nom et attributs', () => {
  test('utilise le préfixe __Host- en production', () => {
    assert.equal(sessionCookieName('production'), '__Host-sf_token');
  });

  test('conserve sf_token hors production (HTTP local)', () => {
    assert.equal(sessionCookieName('development'), LEGACY_COOKIE_NAME);
    assert.equal(sessionCookieName('test'), LEGACY_COOKIE_NAME);
  });

  test('les attributs de production sont compatibles __Host- (Secure, Path=/, sans Domain)', () => {
    const options = cookieOptions('production');
    assert.equal(options.httpOnly, true);
    assert.equal(options.secure, true);
    assert.equal(options.sameSite, 'lax');
    assert.equal(options.path, '/');
    assert.equal(Object.hasOwn(options, 'domain'), false);
  });

  test('le cookie de développement reste utilisable sans HTTPS', () => {
    const options = cookieOptions('development');
    assert.equal(options.secure, false);
    assert.equal(options.path, '/');
  });
});

describe('cookie de session — écriture et lecture', () => {
  test('pose le cookie courant et efface l’ancien nom en production', () => {
    const res = fauxeReponse();
    setSessionCookie(res, 'jeton', 1000, 'production');
    assert.deepEqual(res.cookies.map(c => c.name), ['__Host-sf_token']);
    assert.equal(res.cookies[0].value, 'jeton');
    assert.equal(res.cookies[0].options.maxAge, 1000);
    assert.deepEqual(res.cleared.map(c => c.name), ['sf_token']);
  });

  test('ne pose qu’un seul cookie en développement', () => {
    const res = fauxeReponse();
    setSessionCookie(res, 'jeton', 1000, 'development');
    assert.deepEqual(res.cookies.map(c => c.name), ['sf_token']);
    assert.deepEqual(res.cleared, []);
  });

  test('la déconnexion efface le nom courant et l’ancien nom', () => {
    const res = fauxeReponse();
    clearSessionCookie(res, 'production');
    assert.deepEqual(res.cleared.map(c => c.name), ['__Host-sf_token', 'sf_token']);
  });

  test('lit le cookie courant en priorité, puis l’ancien nom', () => {
    assert.equal(readSessionToken({ '__Host-sf_token': 'nouveau', sf_token: 'ancien' }, 'production'), 'nouveau');
    assert.equal(readSessionToken({ sf_token: 'ancien' }, 'production'), 'ancien');
    assert.equal(readSessionToken({ sf_token: 'ancien' }, 'development'), 'ancien');
    assert.equal(readSessionToken({}, 'production'), null);
    assert.equal(readSessionToken(null, 'production'), null);
  });
});
