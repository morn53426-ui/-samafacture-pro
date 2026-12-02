const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(
  path.join(__dirname, '..', '..', 'public', 'nouvelle-facture.html'),
  'utf8'
);

const fields = [
  'client_id',
  'mode_paiement',
  'date_emission',
  'date_echeance',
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

const styles = fs.readFileSync(
  path.join(__dirname, '..', '..', 'public', 'css', 'style.css'),
  'utf8'
);

test('les champs quantité, prix et TVA gardent la place nécessaire aux nombres à plusieurs chiffres', () => {
  assert.match(styles, /\.ligne-input-sm\s*\{[^}]*min-width:\s*8rem;/s);
  assert.match(styles, /\.ligne-pu\.ligne-input-sm\s*\{\s*min-width:\s*10\.5rem;/);
  assert.match(styles, /\.invoice-lines-table\s*\{\s*min-width:\s*64rem;\s*table-layout:\s*fixed;/);
  assert.match(styles, /\.invoice-lines-table th:nth-child\(2\) \{ width: 9rem; \}/);
  assert.match(styles, /\.invoice-lines-table th:nth-child\(3\) \{ width: 12rem; \}/);
  assert.match(styles, /\.invoice-lines-table th:nth-child\(4\) \{ width: 9rem; \}/);
  assert.match(styles, /\.invoice-lines-table tbody td:nth-child\(2\),\s*\.invoice-lines-table tbody td:nth-child\(3\),\s*\.invoice-lines-table tbody td:nth-child\(4\)\s*\{\s*padding-left: 8px;\s*padding-right: 8px;/);
  assert.match(styles, /\.invoice-editor-card \.invoice-lines-table \.ligne-input-sm\s*\{\s*width: 100%;\s*min-width: 0;/);
});
