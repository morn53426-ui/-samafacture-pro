'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

test('les téléchargements applicatifs passent tous par Api.requestRaw', () => {
  const pages = [
    ['public/rapports.html', /Api\\.requestRaw\\('\\/rapports\\/export-excel\\?/],
    ['public/facture-detail.html', /Api\\.requestRaw\\(\\`\\/factures\\/\\$\\{id\\}\\/pdf\\`\\)/],
    ['public/professionnel.html', /Api\\.requestRaw\\('\\/pro\\/audit-events\\/export\\.'/],
    ['public/professionnel.html', /Api\\.requestRaw\\('\\/pro\\/documents\\/' \\+ id \\+ '\\/download'\\)/]
  ];

  for (const [file, pattern] of pages) {
    assert.match(read(file), pattern, 'transport centralisé manquant dans ' + file);
  }
});

test('Api.requestRaw construit les en-têtes via la stratégie commune et utilise les credentials same-origin', () => {
  const api = read('public/js/api.js');
  assert.match(api, /requestRaw\\(path, options = \\{\\}\\)/);
  assert.match(api, /headers: this\\.authHeaders\\(headers\\)/);
  assert.match(api, /credentials = 'same-origin'/);
  assert.match(api, /authHeaders\\(extra = \\{\\}\\)/);
});
