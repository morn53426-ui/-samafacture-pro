'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { originesAutorisees, hoteAttendu, origineCorrespond } = require('../utils/origin-check');
const { origineAutoriseePourCookie } = require('../middleware/auth');
const { origineSocketAutorisee } = require('../realtime');

test('originesAutorisees : ALLOWED_ORIGINS prioritaire, repli sur APP_URL', () => {
  assert.deepEqual(originesAutorisees({ ALLOWED_ORIGINS: 'https://a.test, https://b.test', APP_URL: 'https://c.test' }), ['https://a.test', 'https://b.test']);
  assert.deepEqual(originesAutorisees({ APP_URL: 'https://c.test' }), ['https://c.test']);
  assert.deepEqual(originesAutorisees({}), []);
});

test('hoteAttendu : X-Forwarded-Host prioritaire, première valeur, minuscules', () => {
  assert.equal(hoteAttendu({ host: 'app:3000', 'x-forwarded-host': 'App.Sunupilot.test, proxy' }), 'app.sunupilot.test');
  assert.equal(hoteAttendu({ host: 'App.Test' }), 'app.test');
  assert.equal(hoteAttendu({}), '');
});

test('origineCorrespond : refuse origine absente, invalide ou tierce', () => {
  assert.equal(origineCorrespond(undefined, 'app.test', []), false);
  assert.equal(origineCorrespond('null', 'app.test', []), false);
  assert.equal(origineCorrespond('https://evil.test', 'app.test', []), false);
  assert.equal(origineCorrespond('https://app.test', 'app.test', []), true);
});

test('HTTP et Socket.IO donnent le même verdict derrière un proxy qui réécrit Host', () => {
  const saved = { ...process.env };
  try {
    delete process.env.ALLOWED_ORIGINS;
    process.env.APP_URL = 'https://admin.sunupilot.test';
    const cas = [
      ['https://app.sunupilot.test', true],
      ['https://admin.sunupilot.test', true],
      ['https://evil.example', false]
    ];
    for (const [origin, attendu] of cas) {
      const headers = { origin, host: 'app-interne:3000', 'x-forwarded-host': 'app.sunupilot.test' };
      assert.equal(origineAutoriseePourCookie({ headers }), attendu, `HTTP ${origin}`);
      assert.equal(
        origineSocketAutorisee(origin, headers.host, originesAutorisees(), headers['x-forwarded-host']),
        attendu,
        `Socket ${origin}`
      );
    }
  } finally {
    process.env = saved;
  }
});
