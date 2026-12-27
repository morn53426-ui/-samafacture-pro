'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const reportsPath = path.resolve(__dirname, '../../public/js/pages/rapports.js');
const reportsSource = fs.readFileSync(reportsPath, 'utf8');

test('l’export CSV échappe les cellules et neutralise les formules de tableur', () => {
  const match = reportsSource.match(/function csvCell\(value(?:, numeric = false)?\) \{[\s\S]*?\n  \}/);
  assert.ok(match, 'le sérialiseur CSV doit être présent');
  const csvCell = vm.runInNewContext('(' + match[0] + ')');

  assert.equal(csvCell('=HYPERLINK("https://evil.example")'), '"\'=HYPERLINK(""https://evil.example"")"');
  assert.equal(csvCell(' \t@SUM(1,1)'), '"\' \t@SUM(1,1)"');
  assert.equal(csvCell('Client; "SARL"\r\nNouveau'), '"Client; ""SARL""\r\nNouveau"');
  assert.equal(csvCell(-125.5, true), '"-125.5"', 'un nombre négatif reste une valeur numérique, pas une formule');
  assert.equal(csvCell('-125.50', true), '"-125.50"', 'un DECIMAL MySQL sous forme de chaîne reste numérique');
  assert.equal(csvCell('1.25', true), '"1.25"');
  assert.equal(csvCell('-125.50'), '"\'-125.50"', 'un libellé reste neutralisé même s’il ressemble à un nombre');
  assert.equal(csvCell('+33 77 000 00 00'), '"\'+33 77 000 00 00"');

  assert.match(reportsSource, /header\.map\(value => csvCell\(value\)\)/);
  assert.match(reportsSource, /values\.map\(\(value, index\) => csvCell\(value, index > 0\)\)/);
});
