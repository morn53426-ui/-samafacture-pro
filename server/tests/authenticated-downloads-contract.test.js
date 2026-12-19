'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

test('les quatre téléchargements applicatifs passent par Api.requestRaw', () => {
  assert.ok(read('public/rapports.html').includes("Api.requestRaw('/rapports/export-excel?'"));
  assert.ok(read('public/facture-detail.html').includes('Api.requestRaw(`/factures/${id}/pdf`)'));
  assert.ok(read('public/professionnel.html').includes("Api.requestRaw('/pro/audit-events/export.'"));
  assert.ok(read('public/professionnel.html').includes("Api.requestRaw('/pro/documents/' + id + '/download')"));
});

test('Api.requestRaw délègue ses en-têtes et limite les cookies à same-origin', () => {
  const api = read('public/js/api.js');
  assert.ok(api.includes('requestRaw(path, options = {})'));
  assert.ok(api.includes('headers: this.authHeaders(headers)'));
  assert.ok(api.includes("credentials = 'same-origin'"));
  assert.ok(api.includes('authHeaders(extra = {})'));
});
