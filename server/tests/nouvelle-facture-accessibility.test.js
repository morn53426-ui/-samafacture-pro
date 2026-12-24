const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readPageWithScripts } = require('./helpers/page-source');

const html = fs.readFileSync(
  path.join(__dirname, '..', '..', 'public', 'nouvelle-facture.html'),
  'utf8'
);

const fields = [
  'client_id',
  'mode_paiement',
  'date_emission',
  'date_echeance',
  'date_validite',
  'objet',
  'reference_externe',
  'conditions_reglement',
  'remise',
  'frais_livraison',
  'commentaires'
];

test('les champs principaux du formulaire facture/devis ont un label HTML associé', () => {
  for (const id of fields) {
    const labelStart = html.indexOf('<label for="' + id + '">');
    assert.notEqual(labelStart, -1, 'Le champ #' + id + ' doit avoir un label associé.');
    const labelEnd = html.indexOf('</label>', labelStart);
    assert.ok(labelEnd > labelStart, 'Le label du champ #' + id + ' doit être fermé.');
    assert.ok(
      html.slice(labelStart, labelEnd).replace(/<[^>]*>/g, '').trim(),
      'Le label du champ #' + id + ' doit avoir un nom non vide.'
    );
    assert.ok(html.includes('id="' + id + '"'), 'Le contrôle #' + id + ' doit exister.');
  }
});

// Un montant négatif saisi à la main ne doit ni fausser l'aperçu ni partir vers l'API,
// qui le refuse (parseDecimalInput) : l'input HTML est borné ET le script borne la valeur.
test('les montants négatifs sont bloqués dans l’aperçu et dans le payload', () => {
  const page = readPageWithScripts('nouvelle-facture.html');
  assert.match(html, /id="remise"[^>]*min="0"/);
  assert.match(html, /id="frais_livraison"[^>]*min="0"/);
  assert.match(page,
    /Math\.max\(0, parseFloat\(document\.getElementById\('frais_livraison'\)\.value\) \|\| 0\)/,
    'l’aperçu doit borner les frais de livraison à zéro');
  assert.match(page, /remise: Math\.max\(0, parseFloat\(document\.getElementById\('remise'\)\.value\) \|\| 0\)/);
  assert.match(page, /frais_livraison: Math\.max\(0, parseFloat\(document\.getElementById\('frais_livraison'\)\.value\) \|\| 0\)/);
});
