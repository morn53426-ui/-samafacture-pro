'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { requirePermission, permissionForRequest, ROLE_PERMISSIONS } = require('../middleware/tenant');

function run(baseUrl, path, method, permissions) {
  let allowed = false;
  let statusCode = null;
  const req = { baseUrl, path, method, permissions };
  const res = { status(code) { statusCode = code; return this; }, json() { return this; } };
  requirePermission(req, res, () => { allowed = true; });
  return { allowed, statusCode };
}

test('une base de routeur inconnue est refusée par défaut (fail-closed)', () => {
  assert.equal(permissionForRequest({ baseUrl: '/api/nouveau-module', path: '/', method: 'GET' }), 'admin.only');
  for (const role of ['manager', 'comptable', 'commercial', 'caissier', 'employe', 'lecture_seule']) {
    assert.deepEqual(run('/api/nouveau-module', '/', 'GET', ROLE_PERMISSIONS[role]), { allowed: false, statusCode: 403 }, role);
  }
});

test('propriétaire et administrateur (*) gardent l’accès aux bases inconnues', () => {
  assert.equal(run('/api/nouveau-module', '/', 'POST', ROLE_PERMISSIONS.proprietaire).allowed, true);
  assert.equal(run('/api/nouveau-module', '/', 'POST', ROLE_PERMISSIONS.administrateur).allowed, true);
});

test('les exceptions explicites restent ouvertes à tout membre authentifié', () => {
  for (const path of ['/company-context', '/team/companies', '/team/invitations/accept', '/company-group/dashboard']) {
    assert.equal(run('/api/pro', path, 'GET', ROLE_PERMISSIONS.lecture_seule).allowed, true, path);
  }
});

test('les bases connues conservent leurs permissions habituelles', () => {
  assert.equal(run('/api/clients', '/', 'GET', ROLE_PERMISSIONS.lecture_seule).allowed, true);
  assert.equal(run('/api/clients', '/', 'POST', ROLE_PERMISSIONS.lecture_seule).allowed, false);
  assert.equal(run('/api/pro', '/accounting/entries', 'POST', ROLE_PERMISSIONS.comptable).allowed, true);
  assert.equal(run('/api/pro', '/accounting/entries', 'POST', ROLE_PERMISSIONS.commercial).allowed, false);
  assert.equal(run('/api/pro', '/chemin-inconnu', 'GET', ROLE_PERMISSIONS.manager).allowed, false);
});

test('la clôture comptable est réservée au propriétaire et à l’administrateur', () => {
  for (const role of ['manager', 'comptable']) {
    assert.deepEqual(run('/api/pro', '/accounting/close-period', 'POST', ROLE_PERMISSIONS[role]), { allowed: false, statusCode: 403 }, role);
  }
  assert.equal(run('/api/pro', '/accounting/close-period', 'POST', ROLE_PERMISSIONS.proprietaire).allowed, true);
  assert.equal(run('/api/pro', '/accounting/entries/12/reverse', 'POST', ROLE_PERMISSIONS.comptable).allowed, true);
});
