'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const page = fs.readFileSync(
  path.join(__dirname, '..', '..', 'public', 'professionnel.html'),
  'utf8'
);
const api = fs.readFileSync(
  path.join(__dirname, '..', '..', 'public', 'js', 'api.js'),
  'utf8'
);

test('l’espace professionnel utilise le nouveau registre d’audit avec filtres et pagination', () => {
  for (const id of [
    'audit-section',
    'audit-filters',
    'audit-search',
    'audit-category',
    'audit-severity',
    'audit-from',
    'audit-to',
    'audit-event-type',
    'audit-list',
    'audit-pagination-info',
    'audit-prev',
    'audit-next',
    'audit-export-csv',
    'audit-export-pdf'
  ]) {
    assert.match(page, new RegExp('id="' + id + '"'), 'contrôle UI absent : ' + id);
  }
  assert.ok(page.includes("Api.get('/pro/audit-events?' + params.toString())"));
  assert.ok(page.includes("Api.get('/pro/audit-events/integrity')"));
  assert.match(page, /setHidden\('audit-section', !can\('audit\.read'\)\)/);
  assert.match(page, /id="pro-audit"/);
  const integrationsStart = page.indexOf('id="pro-integrations"');
  const auditCardStart = page.indexOf('id="pro-audit"');
  assert.ok(integrationsStart >= 0 && auditCardStart > integrationsStart);
  assert.ok(page.indexOf('</section>', integrationsStart) < auditCardStart,
    'le registre d’audit doit être indépendant du module intégrations pour les rôles audit.read seuls');
  assert.match(page, /setHidden\('pro-audit', !can\('audit\.read'\)\)/);
  assert.equal(page.includes("optionalApiGet('/pro/audit')"), false,
    'la page ne doit plus consommer l’ancien endpoint limité de l’audit');
  assert.match(page, /can\('audit\.export'\)/);
  assert.match(page, /audit-events\/export\.'/);
  assert.match(page, /Api\.requestRaw\('\/pro\/audit-events\/export\.'/);
  assert.match(api, /authHeaders\(extra = \{\}\)/);
  assert.match(api, /'X-SF-Company-Owner'/);
  assert.doesNotMatch(page, /Authorization: 'Bearer ' \+ Api\.token\(\)/,
    'l’export du registre doit passer par le transport authentifié centralisé');
});

test('les événements du registre sont échappés avant insertion dans le DOM', () => {
  assert.match(page, /escapeHtml\(event\.event_type\)/);
  assert.match(page, /const entity = \[event\.entity_type, event\.entity_id \? '#' \+ event\.entity_id : ''\]\s*\.filter\(Boolean\)\s*\.join\(' '\);/);
  assert.match(page, /escapeHtml\(entity \|\| '—'\)/);
  assert.match(page, /escapeHtml\(metadata\)/);
  assert.match(page, /escapeHtml\(event\.ip_address\)/);
});
