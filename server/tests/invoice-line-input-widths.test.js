const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readPageWithScripts } = require('./helpers/page-source');

const publicDir = path.join(__dirname, '..', '..', 'public');
// Normalise les fins de ligne : le dépôt est développé sous Windows (CRLF avec
// core.autocrlf=true) et la CI sous Linux (LF). Les assertions multi-lignes
// ci-dessous doivent être identiques dans les deux environnements.
function lireTexte(chemin) {
  return fs.readFileSync(chemin, 'utf8').replace(/\r\n/g, '\n');
}
const css = lireTexte(path.join(publicDir, 'css', 'style.css'));
const html = readPageWithScripts('nouvelle-facture.html').replace(/\r\n/g, '\n');

function cssRule(selector) {
  const start = css.indexOf(selector);
  assert.notEqual(start, -1, 'La règle CSS ' + selector + ' doit exister.');
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  assert.ok(open > start && close > open, 'La règle CSS ' + selector + ' doit être complète.');
  return css.slice(open + 1, close);
}

test('les champs numériques des lignes de facture peuvent se réduire dans leur colonne', () => {
  const compactRule = cssRule('.ligne-input-sm {');
  assert.ok(compactRule.includes('box-sizing: border-box;'));
  assert.ok(compactRule.includes('width: 100%;'));
  assert.ok(compactRule.includes('min-width: 0;'));
  assert.ok(!css.includes('.ligne-pu.ligne-input-sm { min-width: 10.5rem; }'));
  assert.ok(compactRule.includes('font-variant-numeric: tabular-nums;'));

});

test('le tableau réserve assez de largeur aux champs numériques et défile dans son conteneur', () => {
  const tableRule = cssRule('.invoice-lines-table {');
  assert.ok(tableRule.includes('width: 100%;'));
  assert.ok(tableRule.includes('min-width: 0;'));
  assert.ok(tableRule.includes('table-layout: fixed;'));

  const expectedColumns = [
    '.invoice-lines-table th:nth-child(1) { width: 17%; }',
    '.invoice-lines-table th:nth-child(2) { width: 21%; }',
    '.invoice-lines-table th:nth-child(3) { width: 11%; }',
    '.invoice-lines-table th:nth-child(4) { width: 17%; }',
    '.invoice-lines-table th:nth-child(5) { width: 9%; }',
    '.invoice-lines-table th:nth-child(6) { width: 17%; }',
    '.invoice-lines-table th:nth-child(7) { width: 8%; }'
  ];
  for (const declaration of expectedColumns) {
    assert.ok(css.includes(declaration), 'Colonne manquante : ' + declaration);
  }

  assert.ok(css.includes(
    '.invoice-lines-table tbody td:nth-child(3),\n  .invoice-lines-table tbody td:nth-child(4),\n  .invoice-lines-table tbody td:nth-child(5) {\n    padding-left: 6px;\n    padding-right: 6px;\n  }'
  ), 'les colonnes numériques doivent réserver assez de largeur utile aux champs.');

  const containerStart = css.lastIndexOf('.invoice-lines-container {');
  assert.notEqual(containerStart, -1, 'Le conteneur du tableau doit avoir sa propre règle.');
  const containerOpen = css.indexOf('{', containerStart);
  const containerClose = css.indexOf('}', containerOpen);
  const containerRule = css.slice(containerOpen + 1, containerClose);
  assert.ok(containerRule.includes('overflow-x: auto;'));
  assert.ok(containerRule.includes('overscroll-behavior-x: contain;'));
});

test('la présentation en fiches protège les champs sur les largeurs où l’éditeur est contraint', () => {
  assert.ok(css.includes('@media (max-width: 1600px) {\n  .invoice-editor-card .invoice-lines-container > .invoice-lines-table'),
    'La présentation en fiches doit aussi être activée sur tablette.');
  assert.ok(css.includes(
    '.invoice-editor-card .invoice-lines-table .ligne-input-sm {\n    width: 100%;\n    min-width: 0;\n  }'
  ));
  assert.ok(css.includes(
    '.invoice-editor-card .invoice-lines-table tbody td[data-label="Produit"],\n  .invoice-editor-card .invoice-lines-table tbody td[data-label="Désignation"] {\n    grid-column: 1 / -1;\n  }'
  ), 'Produit et désignation doivent être présentés sur une ligne complète, chacun dans sa cellule.');
  assert.ok(css.includes(
    '.invoice-editor-card .invoice-lines-table tbody td[data-label="Produit"]::before,\n  .invoice-editor-card .invoice-lines-table tbody td[data-label="Désignation"]::before {\n    display: none;\n  }'
  ), 'Les libellés explicites ne doivent pas être doublés par les pseudo-libellés des cellules.');
  assert.ok(css.includes(
    '.invoice-editor-card .invoice-lines-table tbody td[data-label="Prix unitaire"] {\n    grid-column: 1 / -1;\n  }'
  ));
  assert.ok(css.includes('tbody td[data-label="Quantité"],\n  .invoice-editor-card .invoice-lines-table tbody td[data-label="TVA (%)"]'),
    'Les cellules Qté et TVA doivent conserver une largeur utilisable sur mobile.');
  assert.ok(css.includes('tbody td[data-label="Quantité"] .ligne-mobile-field,\n  .invoice-editor-card .invoice-lines-table tbody td[data-label="TVA (%)"] .ligne-mobile-field'),
    'Les wrappers des champs Qté et TVA doivent empêcher la compression du contrôle.');
});

test('la quantité et le prix restent numériques tandis que la TVA accepte les décimales localisées', () => {
  const rowTemplate = html.slice(html.indexOf('function addLigne()'), html.indexOf('function applyProduit'));
  assert.ok(rowTemplate.includes('id="${id}-quantite" type="number" class="ligne-qte ligne-input-sm"'));
  assert.ok(rowTemplate.includes('id="${id}-prix" type="number" class="ligne-pu ligne-input-sm"'));
  assert.ok(rowTemplate.includes('id="${id}-tva" type="text" class="ligne-tva ligne-input-sm"'));
  const productCellStart = rowTemplate.indexOf('<td data-label="Produit"');
  const productCellEnd = rowTemplate.indexOf('</td>', productCellStart);
  const designationCellStart = rowTemplate.indexOf('<td data-label="Désignation"');
  const designationCellEnd = rowTemplate.indexOf('</td>', designationCellStart);
  assert.ok(productCellStart >= 0 && productCellEnd > productCellStart);
  assert.ok(designationCellStart > productCellEnd,
    'Le produit du catalogue et la désignation doivent être dans deux cellules distinctes.');
  assert.ok(rowTemplate.slice(productCellStart, productCellEnd).includes('class="ligne-produit"'));
  assert.ok(rowTemplate.slice(designationCellStart, designationCellEnd).includes('class="ligne-designation"'));
  assert.ok(html.includes('<th>Produit du catalogue</th><th>Désignation</th>'));
  assert.ok(rowTemplate.includes('inputmode="decimal" maxlength="6"'));
  assert.ok(html.includes('js/decimal-input.js'));
  assert.ok(html.includes('parseTvaPercent(tvaInput.value)'));
  assert.ok(html.includes('tvaInput.setCustomValidity'));
  assert.ok(html.includes('function getLignes()'));
  assert.ok(html.includes('function recalc()'));
});
