'use strict';

// Régressions UI de facturation, sans navigateur ni base :
//  - la modale « Encaisser » perdait l'identifiant de la facture (form.reset() après assignation) ;
//  - la liste et le détail affichaient les montants dans la devise courante de l'utilisateur
//    au lieu de celle, figée, du document.
// Les scripts de page sont exécutés dans un contexte `vm` avec un DOM minimal, comme
// offline-mode.test.js le fait pour api.js.

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PUBLIC = path.resolve(__dirname, '..', '..', 'public');
const readPublic = (relativePath) => fs.readFileSync(path.join(PUBLIC, relativePath), 'utf8');

function createDocumentStub() {
  const elements = new Map();
  const get = (id) => {
    if (!elements.has(id)) {
      const element = {
        id,
        max: '',
        textContent: '',
        innerHTML: '',
        style: {},
        addEventListener() {},
        removeAttribute(name) { delete this[name]; }
      };
      // Comme un HTMLInputElement réel : affecter value convertit toujours en chaîne.
      let value = '';
      Object.defineProperty(element, 'value', {
        get: () => value,
        set: (next) => { value = String(next); }
      });
      elements.set(id, element);
    }
    return elements.get(id);
  };
  // Reproduction fidèle du reset HTML : chaque contrôle revient à sa valeur par défaut.
  // #pay-facture-id n'a pas d'attribut value, donc sa valeur par défaut est la chaîne vide.
  get('pay-form').reset = () => {
    get('pay-facture-id').value = '';
    get('pay-montant').value = '';
  };
  return { getElementById: get, querySelectorAll: () => [], elements };
}

function runFacturesPage() {
  const document = createDocumentStub();
  const context = vm.createContext({
    window: {
      __sfBillingInvoices: [
        { id: 42, numero: 'FAC-42', client_nom: 'Awa', total: 1000, montant_paye: 250, devise: 'EUR' }
      ]
    },
    document,
    console,
    URLSearchParams,
    requireAuthPage() {},
    renderSidebar() {},
    renderBillingRows() {},
    renderPagination() {},
    loadBillingSummary() {},
    escapeHtml: (value) => String(value),
    formatMontant: (value, devise) => `${value} ${devise || 'FCFA'}`,
    setButtonLoading: () => () => {},
    showSuccessNotice() {},
    showFatalError() {},
    Api: {
      get: async () => ({ factures: [], pagination: {} }),
      post: async () => ({})
    }
  });
  vm.runInContext(readPublic(path.join('js', 'pages', 'factures.js')), context, { filename: 'factures.js' });
  return context;
}

function runBillingUi() {
  const tbody = { innerHTML: '' };
  const window = {};
  const context = vm.createContext({
    window,
    document: { getElementById: (id) => (id === 'factures-body' ? tbody : null) },
    Icon: () => '',
    escapeHtml: (value) => String(value),
    formatDate: (value) => String(value || ''),
    formatMontant: (value, devise) => `${value} ${devise || 'FCFA'}`,
    statutBadge: () => '',
    sfClick: () => '',
    sfKeydown: () => '',
    Api: { get: async () => ({}) }
  });
  vm.runInContext(readPublic(path.join('js', 'billing-ui.js')), context, { filename: 'billing-ui.js' });
  return { window, tbody };
}

describe('Facturation — modale d’encaissement', () => {
  test('openPayModal mémorise l’identifiant APRÈS la réinitialisation du formulaire', () => {
    const page = runFacturesPage();
    page.openPayModal(42);

    assert.equal(page.document.getElementById('pay-facture-id').value, '42',
      'le champ caché ne doit pas être vidé par reset() : le POST irait sinon sur /factures//paiements');
    assert.equal(page.document.getElementById('pay-montant').value, '750');
    assert.equal(page.document.getElementById('pay-montant').max, '750');
    assert.equal(page.document.getElementById('pay-currency').textContent, 'EUR');
    assert.match(page.document.getElementById('pay-context').innerHTML, /FAC-42/);
    assert.match(page.document.getElementById('pay-context').innerHTML, /750 EUR/);
  });
});

describe('Facturation — devise par document', () => {
  test('la liste affiche le montant et le reste dû dans la devise de chaque facture', () => {
    const { window, tbody } = runBillingUi();
    window.renderBillingRows([{
      id: 7,
      numero: 'FAC-7',
      client_nom: 'Awa',
      date_emission: '2026-01-01',
      date_echeance: '2026-02-01',
      total: 1234.5,
      montant_paye: 234.5,
      devise: 'EUR',
      statut: 'en_attente'
    }]);

    assert.match(tbody.innerHTML, /1234\.5 EUR/, 'le total doit utiliser la devise du document');
    assert.match(tbody.innerHTML, /1000 EUR/, 'le reste dû doit utiliser la devise du document');
    assert.doesNotMatch(tbody.innerHTML, /FCFA/,
      'la devise courante de l’utilisateur ne doit pas remplacer celle du document');
  });

  test('le détail de facture lie le formateur à la devise du document', () => {
    const source = readPublic(path.join('js', 'pages', 'facture-detail.js'));
    assert.match(source, /formatMontant: \(n\) => formatMontant\(n, facture\.devise \|\| user\.devise, user\)/);
  });
});
