'use strict';

// Exécute le vrai script de la fiche avec un DOM minimal : il doit transmettre
// isDevis au rendu, faute de quoi un devis s'affiche (et s'imprime) comme une facture.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const script = fs.readFileSync(path.join(__dirname, '../../public/js/pages/facture-detail.js'), 'utf8');

async function ouvrirFiche(type) {
  const rendus = [];
  const elements = new Map();
  const element = (id) => {
    if (!elements.has(id)) elements.set(id, { hidden: false, addEventListener() {} });
    return elements.get(id);
  };
  const context = {
    console: { warn() {} },
    URLSearchParams,
    location: { search: '?id=1' },
    document: { getElementById: element },
    requireAuthPage() {},
    escapeHtml: String,
    formatDate: String,
    formatMontant: String,
    statutBadge: String,
    showFatalError: (message) => { throw new Error(message); },
    Api: {
      get: async (url) => (url === '/auth/me'
        ? { user: {} }
        : { facture: { id: 1, type }, lignes: [], qr_code: null })
    },
    createFactureTemplates: () => ({
      printPageIdentityCss: () => '',
      renderInvoiceHtml: (options) => { rendus.push(options); return ''; }
    })
  };
  context.window = context;
  context.window.addEventListener = () => {};
  vm.runInNewContext(script, context);
  await new Promise(resolve => setImmediate(resolve));
  return { rendu: rendus.at(-1), champ: element('invoice-stamp-toggle-field') };
}

for (const [type, isDevis] of [['devis', true], ['facture', false]]) {
  test(`la fiche rend un document de type ${type} sous le bon titre`, async () => {
    const { rendu, champ } = await ouvrirFiche(type);
    assert.equal(rendu.isDevis, isDevis);
    assert.equal(champ.hidden, isDevis);
  });
}
