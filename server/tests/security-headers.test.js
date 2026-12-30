'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createSecurityHeaders } = require('../middleware/security-headers');

function executer(req, env = 'production') {
  const headers = {};
  let suite = false;
  const res = {
    setHeader(name, value) { headers[name.toLowerCase()] = value; }
  };
  createSecurityHeaders({ env })(req || { path: '/' }, res, () => { suite = true; });
  return { headers, suite };
}

test('les en-têtes de sécurité de base et la CSP bloquent cadrage, objets et base détournée', () => {
  const { headers, suite } = executer({ path: '/' }, 'production');
  assert.equal(suite, true);
  assert.equal(headers['x-content-type-options'], 'nosniff');
  assert.equal(headers['x-frame-options'], 'DENY');
  assert.equal(headers['referrer-policy'], 'strict-origin-when-cross-origin');
  assert.equal(headers['permissions-policy'], 'geolocation=(), microphone=(), camera=()');
  assert.equal(headers['cross-origin-resource-policy'], 'same-site');
  assert.equal(headers['x-dns-prefetch-control'], 'off');
  assert.equal(headers['x-permitted-cross-domain-policies'], 'none');
  assert.equal(headers['strict-transport-security'], 'max-age=31536000; includeSubDomains');

  const csp = headers['content-security-policy'];
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /base-uri 'self'/);
  assert.match(csp, /form-action 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /script-src [^;]*'self'/);
  // Verrouillage CSP : script-src n'autorise plus les scripts inline (externalises dans js/pages/).
  assert.doesNotMatch(csp, /script-src [^;]*'unsafe-inline'/);
  assert.match(csp, /script-src-attr 'none'/);
  assert.match(csp, /style-src [^;]*'unsafe-inline'/);
  assert.doesNotMatch(csp, /fonts\.googleapis\.com|fonts\.gstatic\.com/,
    'Les polices auto-hébergées ne doivent plus ouvrir la CSP aux domaines Google Fonts.');
  assert.match(csp, /font-src 'self' data:/);
});

test('toutes les réponses d’API interdisent la mise en cache, y compris les données métier', () => {
  for (const path of ['/api', '/api/auth/login', '/api/factures/1/pdf', '/api/public/consulter/1/code']) {
    const { headers } = executer({ path }, 'development');
    assert.equal(headers['cache-control'], 'no-store', path);
    assert.equal(headers['pragma'], 'no-cache', path);
  }
  const page = executer({ path: '/facture-detail.html' }, 'development').headers;
  assert.equal(page['cache-control'], undefined);
});

test('la CSP est omise sur la documentation Swagger mais pas les autres en-têtes', () => {
  const { headers } = executer({ path: '/api/docs/' }, 'development');
  assert.equal(headers['content-security-policy'], undefined);
  assert.equal(headers['x-content-type-options'], 'nosniff');
  assert.equal(headers['cache-control'], 'no-store');
});

test('HSTS est émis uniquement en production', () => {
  assert.equal(executer({ path: '/' }, 'production').headers['strict-transport-security'],
    'max-age=31536000; includeSubDomains');
  assert.equal(executer({ path: '/' }, 'development').headers['strict-transport-security'], undefined);
  assert.equal(executer({ path: '/' }, 'test').headers['strict-transport-security'], undefined);
});

require('node:test')('la CSP n’autorise aucun CDN de scripts', () => {
  const assert = require('node:assert/strict');
  const { createSecurityHeaders } = require('../middleware/security-headers');
  const headers = {};
  createSecurityHeaders({ env: 'test' })({ path: '/' }, { setHeader: (k, v) => { headers[k] = v; } }, () => {});
  assert.doesNotMatch(headers['Content-Security-Policy'], /cdnjs|jsdelivr/);
});
