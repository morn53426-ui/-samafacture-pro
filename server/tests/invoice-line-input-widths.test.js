const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const publicDir = path.join(__dirname, '..', '..', 'public');
const css = fs.readFileSync(path.join(publicDir, 'css', 'style.css'), 'utf8');
const html = fs.readFileSync(path.join(publicDir, 'nouvelle-facture.html'), 'utf8');

test('les champs numériques des lignes de facture ont une largeur minimale lisible', () => {
  const compactRule = css.match(/\.ligne-input-sm\s*\{([^}]*)\}/s)?.[1];
  assert.ok(compactRule, 'La règle des champs numériques compacts doit exister.');
  assert.match(compactRule, /box-sizing:\s*border-box/);
  assert.match(compactRule, /width:\s*100%/);
  assert.match(compactRule, /min-width:\s*7\.5rem/);
  assert.match(compactRule, /font-variant-numeric:\s*tabular-nums/);

  const priceRule = css.match(/\.ligne-pu\.ligne-input-sm\s*\{([^}]*)\}/s)?.[1];
  assert.ok(priceRule, 'Le prix unitaire doit disposer d’une largeur supplémentaire.');
  assert.match(priceRule, /min-width:\s*10\.5rem/);
});

test('le tableau réserve de vraies colonnes aux valeurs et défile dans son conteneur', () => {
  const tableRule = css.match(/\.invoice-lines-table\s*\{([^}]*)\}/s)?.[1];
  assert.ok(tableRule, 'La règle du tableau des lignes de facture doit exister.');
  assert.match(tableRule, /min-width:\s*900px/);
  assert.match(tableRule, /table-layout:\s*fixed/);

  const expectedColumns = [
    [2, 128],
    [3, 176],
    [4, 120],
    [5, 176],
    [6, 88]
  ];
  for (const [column, width] of expectedColumns) {
    const selector = new RegExp(
      String.raw`\\.invoice-lines-table th:nth-child\\(${column}\\)\\s*\\{\\s*width:\\s*${width}px;`
    );
    assert.match(css, selector, 'La colonne ' + column + ' doit mesurer ' + width + 'px.');
  }

  const containerRule = [...css.matchAll(/(?:^|\\n)\.invoice-lines-container\\s*\\{([^}]*)\\}/g)]
    .map(match => match[1])
    .find(rule => /overflow-x:\\s*auto/.test(rule));
  assert.ok(containerRule, 'Le tableau doit pouvoir défiler horizontalement dans son propre conteneur.');
  assert.match(containerRule, /overscroll-behavior-x:\\s*contain/);
});

test('la présentation mobile réinitialise les largeurs minimales sans masquer les champs', () => {
  assert.match(
    css,
    /\.invoice-editor-card \.invoice-lines-table \.ligne-input-sm\\s*\\{[^}]*min-width:\\s*0;/,
    'Les champs doivent pouvoir s’adapter aux cartes mobiles.'
  );
  assert.match(
    css,
    /\.invoice-editor-card \.invoice-lines-table tbody td\\[data-label="Prix unitaire"\\]\\s*\\{\\s*grid-column:\\s*1\\s*\\/\\s*-1;/,
    'Le prix unitaire doit disposer de toute la largeur de la carte mobile.'
  );
});

test('les trois champs restent des nombres et conservent le recalcul existant', () => {
  const rowTemplate = html.slice(html.indexOf('function addLigne()'), html.indexOf('function applyProduit'));
  assert.match(rowTemplate, /id="\$\{id\}-quantite" type="number" class="ligne-qte ligne-input-sm"/);
  assert.match(rowTemplate, /id="\$\{id\}-prix" type="number" class="ligne-pu ligne-input-sm"/);
  assert.match(rowTemplate, /id="\$\{id\}-tva" type="number" class="ligne-tva ligne-input-sm"/);
  assert.match(html, /function getLignes\(\)/);
  assert.match(html, /function recalc\(\)/);
});
