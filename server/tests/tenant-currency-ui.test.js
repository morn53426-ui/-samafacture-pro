const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { readPageHtml, readPageWithScripts, pageScriptPaths } = require('./helpers/page-source');

for (const page of ['produits.html', 'nouvelle-facture.html']) {
  test(page + ' : le JavaScript de la page est syntaxiquement valide', () => {
    const html = readPageHtml(page);
    const scripts = pageScriptPaths(html, page);
    assert.ok(scripts.length > 0, 'la page doit référencer son script applicatif externalisé');
    scripts.forEach(target => {
      const source = fs.readFileSync(target, 'utf8');
      assert.doesNotThrow(
        () => new vm.Script(source, { filename: target }),
        'le script de page doit pouvoir être analysé'
      );
    });
  });

  test(page + ' : la devise vient du contexte entreprise actif', () => {
    const html = readPageWithScripts(page);
    assert.match(html, /Api\.get\(['"]\/pro\/company-context['"]\)/);
    assert.match(html, /context\?\.devise/);
    if (page === 'nouvelle-facture.html') {
      assert.match(html, /context\?\.fuseau_horaire/);
      assert.match(html, /dateCivileAujourdhui\(context\.fuseau_horaire\)/);
    }
  });
}
