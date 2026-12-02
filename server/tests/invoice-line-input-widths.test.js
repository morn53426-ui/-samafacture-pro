const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const publicDir = path.join(__dirname, '..', '..', 'public');
const css = fs.readFileSync(path.join(publicDir, 'css', 'style.css'), 'utf8');
const html = fs.readFileSync(path.join(publicDir, 'nouvelle-facture.html'), 'utf8');

function cssRule(selector) {
  const start = css.indexOf(selector);
  assert.notEqual(start, -1, 'La règle CSS ' + selector + ' doit exister.');
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  assert.ok(open > start && close > open, 'La règle CSS ' + selector + ' doit être complète.');
  return css.slice(open + 1, close);
}

test('les champs numériques des lignes de facture ont une largeur minimale lisible', () => {
  const compactRule = cssRule('.ligne-input-sm {');
  assert.ok(compactRule.includes('box-sizing: border-box;'));
  assert.ok(compactRule.includes('width: 100%;'));
  assert.ok(compactRule.includes('min-width: 7.5rem;'));
  assert.ok(compactRule.includes('font-variant-numeric: tabular-nums;'));

  const priceRule = cssRule('.ligne-pu.ligne-input-sm {');
  assert.ok(priceRule.includes('min-width: 10.5rem;'));
});

test('le tableau réserve des colonnes aux valeurs et défile dans son conteneur', () => {
  const tableRule = cssRule('.invoice-lines-table {');
  assert.ok(tableRule.includes('min-width: 900px;'));
  assert.ok(tableRule.includes('table-layout: fixed;'));

  const expectedColumns = [
    '.invoice-lines-table th:nth-child(2) { width: 128px; }',
    '.invoice-lines-table th:nth-child(3) { width: 176px; }',
    '.invoice-lines-table th:nth-child(4) { width: 120px; }',
    '.invoice-lines-table th:nth-child(5) { width: 176px; }',
    '.invoice-lines-table th:nth-child(6) { width: 88px; }'
  ];
  for (const declaration of expectedColumns) {
    assert.ok(css.includes(declaration), 'Colonne manquante : ' + declaration);
  }

  const containerStart = css.lastIndexOf('.invoice-lines-container {');
  assert.notEqual(containerStart, -1, 'Le conteneur du tableau doit avoir sa propre règle.');
  const containerOpen = css.indexOf('{', containerStart);
  const containerClose = css.indexOf('}', containerOpen);
  const containerRule = css.slice(containerOpen + 1, containerClose);
  assert.ok(containerRule.includes('overflow-x: auto;'));
  assert.ok(containerRule.includes('overscroll-behavior-x: contain;'));
});

test('la présentation mobile réinitialise les largeurs et donne toute la ligne au prix unitaire', () => {
  assert.ok(css.includes(
    '.invoice-editor-card .invoice-lines-table .ligne-input-sm {\n    width: 100%;\n    min-width: 0;\n  }'
  ));
  assert.ok(css.includes(
    '.invoice-editor-card .invoice-lines-table tbody td[data-label="Prix unitaire"] {\n    grid-column: 1 / -1;\n  }'
  ));
});

test('les trois champs restent numériques et conservent le recalcul existant', () => {
  const rowTemplate = html.slice(html.indexOf('function addLigne()'), html.indexOf('function applyProduit'));
  assert.ok(rowTemplate.includes('id="${id}-quantite" type="number" class="ligne-qte ligne-input-sm"'));
  assert.ok(rowTemplate.includes('id="${id}-prix" type="number" class="ligne-pu ligne-input-sm"'));
  assert.ok(rowTemplate.includes('id="${id}-tva" type="number" class="ligne-tva ligne-input-sm"'));
  assert.ok(html.includes('function getLignes()'));
  assert.ok(html.includes('function recalc()'));
});
