'use strict';

// B-07 : le contrat OpenAPI généré doit exposer les routes du module sécurité.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const spec = require('../swagger');

const EXPECTED_OPERATIONS = {
  '/pro/security/assignees': ['get'],
  '/pro/security/alerts/summary': ['get'],
  '/pro/security/alerts': ['get'],
  '/pro/security/alerts/{id}': ['get'],
  '/pro/security/alerts/{id}/acknowledge': ['post'],
  '/pro/security/alerts/{id}/assign': ['post'],
  '/pro/security/alerts/{id}/resolve': ['post'],
  '/pro/security/alerts/{id}/false-positive': ['post'],
  '/pro/security/investigations': ['get', 'post'],
  '/pro/security/investigations/{id}': ['get', 'patch'],
  '/pro/security/investigations/{id}/notes': ['post']
};

test('B-07 : les routes sécurité sont documentées dans l’OpenAPI généré', () => {
  for (const [path, methods] of Object.entries(EXPECTED_OPERATIONS)) {
    const entry = spec.paths[path];
    assert.ok(entry, 'chemin OpenAPI manquant : ' + path);
    for (const method of methods) {
      const operation = entry[method];
      assert.ok(operation, `opération ${method.toUpperCase()} ${path} manquante`);
      assert.ok(operation.summary, `résumé manquant pour ${method.toUpperCase()} ${path}`);
      const responses = operation.responses || {};
      assert.ok(responses['200'] || responses['201'],
        `réponse de succès manquante pour ${method.toUpperCase()} ${path}`);
      assert.ok(Array.isArray(operation.tags) && operation.tags.includes('Sécurité'),
        `tag Sécurité manquant pour ${method.toUpperCase()} ${path}`);
    }
  }

  const alertList = spec.paths['/pro/security/alerts'].get;
  assert.ok(alertList.responses['400'], 'GET /pro/security/alerts doit documenter la réponse 400');
  const investigationCreate = spec.paths['/pro/security/investigations'].post;
  assert.ok(investigationCreate.responses['201'], 'POST /pro/security/investigations doit documenter la réponse 201');
  assert.ok(investigationCreate.responses['409'], 'POST /pro/security/investigations doit documenter la réponse 409');
  const noteCreate = spec.paths['/pro/security/investigations/{id}/notes'].post;
  assert.ok(noteCreate.responses['404'], 'POST notes doit documenter la réponse 404');
});
