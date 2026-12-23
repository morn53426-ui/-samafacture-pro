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

test('hoteAttendu : X-Forwarded-Host retenu seulement s’il désigne une origine autorisée', () => {
  assert.equal(
    hoteAttendu({ host: 'app:3000', 'x-forwarded-host': 'App.Sunupilot.test, proxy' }, ['https://app.sunupilot.test']),
    'app.sunupilot.test'
  );
  assert.equal(hoteAttendu({ host: 'App.Test' }), 'app.test');
  assert.equal(hoteAttendu({ host: 'app.test', 'x-forwarded-host': 'evil.test' }, ['https://app.test']), 'app.test');
  assert.equal(hoteAttendu({ host: 'app.test', 'x-forwarded-host': 'evil.test' }), 'app.test');
  assert.equal(hoteAttendu({ host: 'app:3000', 'x-forwarded-host': 'App.Sunupilot.test' }), 'app:3000');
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
    process.env.ALLOWED_ORIGINS = 'https://app.sunupilot.test, https://admin.sunupilot.test';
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

test('F-01 : un X-Forwarded-Host tiers ne valide ni origine HTTP ni origine Socket.IO', () => {
  const saved = { ...process.env };
  try {
    delete process.env.ALLOWED_ORIGINS;
    process.env.APP_URL = 'https://app.sunupilot.test';
    const headers = {
      origin: 'https://evil.test',
      host: 'app.sunupilot.test',
      'x-forwarded-host': 'evil.test',
      'x-requested-with': 'SamaFacturePro'
    };
    assert.equal(hoteAttendu(headers, originesAutorisees()), 'app.sunupilot.test');
    assert.equal(origineAutoriseePourCookie({ headers }), false);
    assert.equal(
      origineSocketAutorisee('https://evil.test', 'app.sunupilot.test', originesAutorisees(), 'evil.test'),
      false
    );

    const legitime = {
      origin: 'https://app.sunupilot.test',
      host: 'app-interne:3000',
      'x-forwarded-host': 'app.sunupilot.test'
    };
    assert.equal(origineAutoriseePourCookie({ headers: legitime }), true);
    assert.equal(
      origineSocketAutorisee('https://app.sunupilot.test', 'app-interne:3000', originesAutorisees(), 'app.sunupilot.test'),
      true
    );
  } finally {
    process.env = saved;
  }
});
