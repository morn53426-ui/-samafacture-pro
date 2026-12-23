'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { readPageWithScripts } = require('./helpers/page-source');

const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');
const page = readPageWithScripts('professionnel.html');
const html = fs.readFileSync(path.join(PUBLIC_DIR, 'professionnel.html'), 'utf8');
const views = fs.readFileSync(path.join(PUBLIC_DIR, 'js', 'workspace-views.js'), 'utf8');

test('le centre de sécurité expose les alertes et dossiers selon les permissions', () => {
  for (const id of [
    'pro-security-center',
    'security-open-count',
    'security-critical-count',
    'security-investigation-count',
    'security-alert-status',
    'security-alert-assignee-wrap',
    'security-alert-assignee',
    'security-investigation-assignee',
    'security-investigation-create-wrap',
    'security-refresh',
    'security-alerts-list',
    'security-investigation-form',
    'security-investigations-list',
    'security-center-feedback'
  ]) {
    assert.match(page, new RegExp('id="' + id + '"'), 'contrôle du centre de sécurité absent : ' + id);
  }
  for (const permission of [
    'security.alerts.read', 'security.alerts.manage',
    'security.investigations.read', 'security.investigations.manage'
  ]) {
    assert.ok(html.includes('value="' + permission + '"'), 'case de rôle personnalisé absente : ' + permission);
  }
  assert.match(page, /securityRequest\('GET', '\/pro\/security\/alerts\/summary'\)/);
  assert.match(page, /securityRequest\('POST', '\/pro\/security\/investigations'/);
  assert.match(page, /securityRequest\('PATCH', '\/pro\/security\/investigations\//);
  for (const action of ['ack', 'note', 'assign-alert', 'assign-investigation', 'history']) {
    assert.match(page, new RegExp('data-security-action="' + action + '"'), 'action absente : ' + action);
  }
  assert.match(page, /security\/assignees/);
  assert.match(page, /setHidden\('pro-security-center'/);
  assert.match(page, /setHidden\('security-investigation-create-wrap', !can\('security\.investigations\.manage'\)\)/);
});

test('le centre de sécurité passe par le transport Api, sans fetch ni jeton dans la page', () => {
  const start = page.indexOf('function securityRequest(');
  const end = page.indexOf('function securityLabel(', start);
  assert.ok(start >= 0 && end > start);
  const transport = page.slice(start, end);
  assert.match(transport, /Api\.get\(path\)/);
  assert.match(transport, /Api\.request\(path, \{ method, body:/);
  assert.doesNotMatch(transport, /\bfetch\(|Bearer|Api\.token|localStorage/);
});

test('le centre de sécurité est un module de navigation et reste conforme au CSP', () => {
  assert.match(html, /data-professional-view-link="pro-security-center"/);
  assert.match(html, /data-professional-panel="pro-security-center"/);
  assert.match(views, /'pro-security-center':\['Centre de sécurité'/);
  const start = html.indexOf('id="pro-security-center"');
  const end = html.indexOf('</section>', start);
  const section = html.slice(start, end);
  assert.doesNotMatch(section, /\sstyle=|\sonclick=|\sonchange=|\sonsubmit=/, 'ni style ni gestionnaire inline');
});

test('les libellés des alertes et investigations sont échappés avant affichage', () => {
  assert.match(page, /escapeHtml\(alert\.title\)/);
  assert.match(page, /escapeHtml\(alert\.description/);
  assert.match(page, /escapeHtml\(item\.reference\)/);
  assert.match(page, /escapeHtml\(item\.title\)/);
});
