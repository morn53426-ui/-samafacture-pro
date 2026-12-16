'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readProfessionalSource } = require('./helpers/professional-source');

const routesDir = path.join(__dirname, '..', 'routes');
const entry = fs.readFileSync(path.join(routesDir, 'professionnel.js'), 'utf8');
const modules = ['sales-team', 'company-group', 'operations', 'accounting-crm'];
const routePattern = /router\.(get|post|put|patch|delete)\(\s*(['"`])([^'"`]+)\2/g;

test('les routes professionnelles sont enregistrées après les middlewares d’authentification et de tenant', () => {
  const middlewareIndex = entry.indexOf('router.use(requireAuth, resolveTenant, requirePermission)');
  const firstModuleIndex = entry.indexOf("require('./professionnel/sales-team')(router)");
  assert.notEqual(middlewareIndex, -1);
  assert.ok(firstModuleIndex > middlewareIndex, 'les middlewares doivent précéder les modules de routes');
  const registered = [...entry.matchAll(/require\('\.\/professionnel\/([^']+)'\)\(router\)/g)]
    .map(match => match[1]);
  assert.deepEqual(registered, modules, 'l’ordre historique des modules doit rester stable');
});

test('le découpage conserve les 104 routes HTTP du module professionnel', () => {
  const source = readProfessionalSource();
  const routes = [...source.matchAll(routePattern)]
    .map(match => `${match[1].toUpperCase()} ${match[3]}`);
  assert.equal(routes.length, 104);
  for (const expected of [
    'GET /orders',
    'POST /company-group/invitations',
    'GET /inventory/valuation',
    'GET /accounting/trial-balance',
    'GET /accounting/evolution',
    'GET /reports/forecast',
    'PUT /localization'
  ]) {
    assert.ok(routes.includes(expected), `route manquante après découpage : ${expected}`);
  }
});
