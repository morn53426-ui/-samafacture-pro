'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  requirePermission,
  parsePermissions,
  permissionForRequest,
  ROLE_PERMISSIONS
} = require('../middleware/tenant');

function runRequirePermission(req) {
  let nextCalled = false;
  let statusCode = null;
  let payload = null;
  const res = {
    status(code) { statusCode = code; return this; },
    json(body) { payload = body; return this; }
  };
  requirePermission(req, res, () => { nextCalled = true; });
  return { nextCalled, statusCode, payload };
}

test('requirePermission refuse une liste de permissions mal formée au lieu de l’interpréter', () => {
  const result = runRequirePermission({
    baseUrl: '/api/clients',
    path: '/',
    method: 'GET',
    permissions: '*'
  });
  assert.equal(result.nextCalled, false);
  assert.equal(result.statusCode, 403);
});

test('requirePermission refuse l’absence de permissions (fail-closed)', () => {
  const result = runRequirePermission({
    baseUrl: '/api/clients',
    path: '/',
    method: 'GET',
    permissions: undefined
  });
  assert.equal(result.nextCalled, false);
  assert.equal(result.statusCode, 403);
});

test('requirePermission autorise une permission valide explicitement accordée', () => {
  const result = runRequirePermission({
    baseUrl: '/api/clients',
    path: '/',
    method: 'GET',
    permissions: ['clients.read']
  });
  assert.equal(result.nextCalled, true);
  assert.equal(result.statusCode, null);
});

test('requirePermission conserve les exceptions explicites null', () => {
  const result = runRequirePermission({
    baseUrl: '/api/pro',
    path: '/company-context',
    method: 'GET',
    permissions: []
  });
  assert.equal(permissionForRequest({ baseUrl: '/api/pro', path: '/company-context', method: 'GET' }), null);
  assert.equal(result.nextCalled, true);
  assert.equal(result.statusCode, null);
});

test('parsePermissions n’élargit jamais les droits sur des données corrompues', () => {
  assert.deepEqual(parsePermissions('not-json', 'administrateur'), []);
  assert.deepEqual(parsePermissions({ 0: '*' }, 'administrateur'), []);
  assert.deepEqual(parsePermissions(42, 'administrateur'), []);
  assert.deepEqual(parsePermissions('{"permissions":["*"]}', 'administrateur'), []);
});

test('parsePermissions filtre les permissions inconnues et le joker dans une liste explicite', () => {
  assert.deepEqual(
    parsePermissions(JSON.stringify(['clients.read', 'permission.inconnue', '*', 'clients.read']), 'commercial'),
    ['clients.read']
  );
  assert.deepEqual(
    parsePermissions(['payments.write', 42, null, 'audit.export'], 'lecture_seule'),
    ['payments.write', 'audit.export']
  );
});

test('parsePermissions n’accorde aucun droit à un rôle inconnu sans permissions explicites', () => {
  assert.deepEqual(parsePermissions(null, 'role_inconnu'), []);
  assert.deepEqual(parsePermissions('', 'role_inconnu'), []);
  assert.deepEqual(parsePermissions(undefined, null), []);
});

test('parsePermissions conserve les droits par défaut d’un rôle connu', () => {
  assert.deepEqual(parsePermissions(null, 'comptable'), [...ROLE_PERMISSIONS.comptable]);
  assert.deepEqual(parsePermissions(undefined, 'lecture_seule'), [...ROLE_PERMISSIONS.lecture_seule]);
});

test('la clôture comptable n’est pas délégable par une liste explicite', () => {
  const parsed = parsePermissions(
    JSON.stringify(['accounting.read', 'accounting.close', 'accounting.write']),
    'comptable'
  );
  assert.deepEqual(parsed, ['accounting.read', 'accounting.write']);
  assert.equal(
    runRequirePermission({
      baseUrl: '/api/pro',
      path: '/accounting/close-period',
      method: 'POST',
      permissions: parsed
    }).statusCode,
    403
  );
});

test('un droit d’écriture explicite continue d’impliquer la lecture correspondante', () => {
  const result = runRequirePermission({
    baseUrl: '/api/pro',
    path: '/checkouts/' + 'a'.repeat(64) + '/status',
    method: 'GET',
    permissions: ['payments.write']
  });
  assert.equal(result.nextCalled, true);
  assert.equal(result.statusCode, null);
});
