'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PUBLIC_DIR = path.resolve(__dirname, '../../public');
const resolverSource = fs.readFileSync(path.join(PUBLIC_DIR, 'js', 'api-url.js'), 'utf8');

function loadResolver(apiBase) {
  const window = {};
  if (apiBase) window.SAMAFACTURE_API_URL = apiBase;
  vm.runInNewContext(resolverSource, { window }, { filename: 'public/js/api-url.js' });
  return window.sunupilotApiUrl;
}

describe('Résolution centralisée des URL API', () => {
  test('le site web same-origin conserve le préfixe /api', () => {
    const apiUrl = loadResolver();
    assert.equal(apiUrl('portal/'), '/api/portal/');
    assert.equal(apiUrl('/payment-webhooks/abc/status'), '/api/payment-webhooks/abc/status');
  });

  test('Capacitor envoie les routes vers le domaine HTTPS injecté', () => {
    const apiUrl = loadResolver('https://api.sunupilot.sn/api');
    assert.equal(apiUrl('portal/'), 'https://api.sunupilot.sn/api/portal/');
    assert.equal(apiUrl('/payment-webhooks/abc/status'), 'https://api.sunupilot.sn/api/payment-webhooks/abc/status');
  });

  test('refuse une URL absolue afin de ne pas contourner le endpoint configuré', () => {
    const apiUrl = loadResolver('https://api.sunupilot.sn/api');
    assert.throws(() => apiUrl('https://autre.example/api'), /route API relative/);
    assert.throws(() => apiUrl('//autre.example/api'), /route API relative/);
    assert.throws(() => apiUrl(''), /route API relative/);
  });

  test('les pages publiques de paiement et portail utilisent le résolveur partagé', () => {
    const paymentHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'paiement-retour.html'), 'utf8');
    const portalHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'portail-client.html'), 'utf8');
    const paymentPage = fs.readFileSync(path.join(PUBLIC_DIR, 'js/pages/paiement-retour.js'), 'utf8');
    const portalPage = fs.readFileSync(path.join(PUBLIC_DIR, 'js/pages/portail-client.js'), 'utf8');

    assert.match(paymentHtml, /<script src="js\/api-url\.js"><\/script>/);
    assert.match(portalHtml, /<script src="js\/api-url\.js"><\/script>/);
    assert.match(paymentPage, /fetch\(sunupilotApiUrl\('payment-webhooks\//);
    assert.match(portalPage, /fetch\(sunupilotApiUrl\('portal\//);
    assert.doesNotMatch(paymentPage, /fetch\(\s*['"]\/api\//);
    assert.doesNotMatch(portalPage, /fetch\(\s*['"]\/api\//);
  });
});
