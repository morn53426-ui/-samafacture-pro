'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { requirePermission, ROLE_PERMISSIONS } = require('../middleware/tenant');

function checkPermission(path, permissions) {
  let allowed = false;
  let statusCode = null;
  const req = { baseUrl: '/api/pro', path, method: 'GET', permissions };
  const res = {
    status(code) { statusCode = code; return this; },
    json() { return this; }
  };
  requirePermission(req, res, () => { allowed = true; });
  return { allowed, statusCode };
}

test('manager et comptable peuvent consulter le registre sans exporter', () => {
  assert.ok(ROLE_PERMISSIONS.manager.includes('audit.read'));
  assert.ok(ROLE_PERMISSIONS.comptable.includes('audit.read'));
  assert.equal(ROLE_PERMISSIONS.manager.includes('audit.export'), false);
  assert.equal(ROLE_PERMISSIONS.comptable.includes('audit.export'), false);

  assert.equal(checkPermission('/audit-events', ROLE_PERMISSIONS.manager).allowed, true);
  assert.equal(checkPermission('/audit-events', ROLE_PERMISSIONS.comptable).allowed, true);
  assert.deepEqual(checkPermission('/audit-events/export.csv', ROLE_PERMISSIONS.manager), {
    allowed: false, statusCode: 403
  });
  assert.deepEqual(checkPermission('/audit-events/export.pdf', ROLE_PERMISSIONS.comptable), {
    allowed: false, statusCode: 403
  });
});

test('seule la permission explicite audit.export ou le rôle propriétaire/admin autorise un export', () => {
  assert.equal(checkPermission('/audit-events/export.csv', ['audit.export']).allowed, true);
  assert.equal(checkPermission('/audit-events/export.pdf', ROLE_PERMISSIONS.proprietaire).allowed, true);
});

test('le suivi du statut checkout respecte la permission de lecture des paiements', () => {
  const statusPath = '/checkouts/' + 'a'.repeat(64) + '/status';
  assert.equal(checkPermission(statusPath, ROLE_PERMISSIONS.lecture_seule).allowed, true);
  assert.equal(checkPermission(statusPath, ['payments.write']).allowed, true);
  assert.deepEqual(checkPermission(statusPath, ['clients.read']), {
    allowed: false, statusCode: 403
  });
});
