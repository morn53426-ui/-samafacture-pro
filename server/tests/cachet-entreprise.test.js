'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createFactureTemplates } = require('../../public/js/facture-templates.js');
const { buildDocumentSnapshot, applyDocumentSnapshot } = require('../services/invoice-document-snapshot');

const CACHET = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const templates = createFactureTemplates({
  escapeHtml: s => String(s ?? '').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
  formatMontant: n => String(n), formatDate: d => String(d || ''), statutBadge: s => String(s)
});

const rendre = (template, cachet, isDevis = false) => templates.renderInvoiceHtml({
  user: { entreprise_nom: 'Test', cachet_entreprise: cachet },
  facture: { numero: 'F-1', client_nom: 'C', total: 100, sous_total: 100, total_tva: 0, statut: 'en_attente' },
  lignes: [], isDevis, qrCode: null, template
});

test('chaque modèle appose le cachet du compte une seule fois, sur facture et devis', () => {
  const ids = ['classique', 'moderne', 'minimaliste', 'platine', 'signature', 'consolide', 'luxe', 'tech', 'majeste'];
  for (const id of ids) {
    for (const isDevis of [false, true]) {
      assert.equal(rendre(id, CACHET, isDevis).split('class="sf-doc-cachet"').length - 1, 1, id);
    }
  }
});

test('sans cachet enregistré, aucun emplacement vide n’est ajouté', () => {
  assert.doesNotMatch(rendre('classique', null), /sf-doc-cachet|sf-doc-visa/);
});

test('une facture émise avant le cachet ne le reçoit pas après coup', () => {
  const ancien = buildDocumentSnapshot({ invoice: {}, issuer: {}, client: {}, lines: [] });
  delete ancien.issuer.cachet_entreprise;
  const applique = applyDocumentSnapshot({ cachet_entreprise: CACHET }, ancien);
  assert.equal(applique.facture.cachet_entreprise, null);
  assert.equal(applique.issuer.cachet_entreprise, null);
  // La page détail fusionne le profil actuel avec l'émetteur figé.
  assert.equal({ cachet_entreprise: CACHET, ...applique.issuer }.cachet_entreprise, null);
});

test('le cachet en vigueur à l’émission est figé avec la facture', () => {
  const instantane = buildDocumentSnapshot({ invoice: {}, issuer: { cachet_entreprise: CACHET }, client: {}, lines: [] });
  assert.equal(applyDocumentSnapshot({ cachet_entreprise: null }, instantane).facture.cachet_entreprise, CACHET);
});
