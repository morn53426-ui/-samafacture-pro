'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { requirePermission, parsePermissions, ROLE_PERMISSIONS } = require('../middleware/tenant');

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

test('parsePermissions n’élargit jamais les droits sur des données corrompues', () => {
  assert.deepEqual(parsePermissions('not-json', 'administrateur'), []);
  assert.deepEqual(parsePermissions({ 0: '*' }, 'administrateur'), []);
  assert.deepEqual(parsePermissions(42, 'administrateur'), []);
});

test('parsePermissions filtre les permissions inconnues et le joker dans une liste explicite', () => {
  assert.deepEqual(
    parsePermissions(JSON.stringify(['clients.read', 'permission.inconnue', '*', 'clients.read']), 'commercial'),
    ['clients.read']
  );
});

test('parsePermissions n’accorde aucun droit à un rôle inconnu sans permissions explicites', () => {
  assert.deepEqual(parsePermissions(null, 'role_inconnu'), []);
  assert.deepEqual(parsePermissions('', 'role_inconnu'), []);
});

test('parsePermissions conserve les droits par défaut d’un rôle connu', () => {
  assert.deepEqual(parsePermissions(null, 'comptable'), [...ROLE_PERMISSIONS.comptable]);
});
