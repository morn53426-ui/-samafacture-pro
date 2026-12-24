'use strict';

// Non-régression P0-4 (phase 0) — budget de dette explicite pour les styles inline.
//
// Objectif final (phase 5 du plan docs/PLAN_P0_4_REDUCTION_STYLES_INLINE.md) : retirer
// 'unsafe-inline' de style-src. En attendant la migration, ces tests figent les volumes
// existants par fichier : toute nouvelle page ou tout nouveau script qui contient un
// attribut style="..." ou un bloc <style> fait échouer la suite. Chaque phase de migration
// doit réduire ce budget dans le même changement ; la phase finale le supprime et exige zéro.
//
// Exclusions identiques aux tests CSP existants : bibliothèques tierces js/lib/ et maquette
// ux-prototype/. Les affectations CSSOM (.style.prop = ..., cssText, setProperty) ne sont pas
// comptées : elles ne sont pas bloquées par style-src sans 'unsafe-inline'.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');

// Budget de dette au 21 décembre 2026 (avant migration P0-4). À réduire à chaque phase ;
// ne jamais l'augmenter.
const BASELINE = {
  // Phase 2 P0-4 : les 340 attributs style= des pages HTML ont été remplacés par des classes.
  htmlStyleAttrs: {},

  // Phase 1 P0-4 : les 13 blocs <style> ont été externalisés dans public/css/<page>.css.
  htmlStyleBlocks: {},
  jsStyleAttrs: {
    'js/api.js': 3,
    'js/auth-slider.js': 5,
    'js/facture-templates.js': 598,
    'js/icons.js': 1,
    'js/pages/abonnement-retour.js': 11,
    'js/pages/achats.js': 2,
    'js/pages/aide.js': 5,
    'js/pages/clients.js': 3,
    'js/pages/comptabilite.js': 2,
    'js/pages/crm.js': 1,
    'js/pages/dashboard.js': 2,
    'js/pages/depenses.js': 1,
    'js/pages/facture-ia.js': 17,
    'js/pages/factures-recurrentes.js': 2,
    'js/pages/groupe-entreprise.js': 7,
    'js/pages/invitation.js': 10,
    'js/pages/login.js': 1,
    'js/pages/mot-de-passe-oublie.js': 1,
    'js/pages/paiement.js': 6,
    'js/pages/paiements-professionnels.js': 1,
    'js/pages/parametres.js': 3,
    'js/pages/portail-client.js': 2,
    'js/pages/produits.js': 1,
    'js/pages/professionnel.js': 1,
    'js/pages/support.js': 1,
    'js/pages/verifier.js': 22,
    'js/sidebar.js': 1
  },
  // Phase 1 P0-4 : plus aucun <style> créé dynamiquement (feuille externe + CSSOM).
  createStyleElements: {}
};

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

function relative(file) {
  return path.relative(PUBLIC_DIR, file).split(path.sep).join('/');
}

function isExcluded(rel) {
  return rel.startsWith('js/lib/') || rel.includes('ux-prototype/');
}

function htmlFiles() {
  return walk(PUBLIC_DIR)
    .filter((file) => file.endsWith('.html') && !isExcluded(relative(file)));
}

function jsFiles() {
  return walk(path.join(PUBLIC_DIR, 'js'))
    .filter((file) => file.endsWith('.js') && !isExcluded(relative(file)));
}

function countStyleAttributes(source) {
  return (source.match(/\sstyle\s*=\s*(["'])(?:\\.|(?!\1)[\s\S])*?\1/gi) || []).length;
}

function countStyleBlocks(source) {
  return (source.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi) || []).length;
}

function countCreateStyleElement(source) {
  return (source.match(/createElement\(\s*['"]style['"]\s*\)/g) || []).length;
}

function collectCounts(files, counter) {
  const counts = {};
  for (const file of files) {
    const n = counter(fs.readFileSync(file, 'utf8'));
    if (n > 0) counts[relative(file)] = n;
  }
  return counts;
}

function assertBudgetMatches(label, actual, budget) {
  const keys = new Set([...Object.keys(actual), ...Object.keys(budget)]);
  for (const key of keys) {
    const have = actual[key] || 0;
    const max = budget[key] || 0;
    assert.equal(have, max,
      `${label} — ${key} : ${have} détecté(s), budget ${max}. ` +
      (have > max
        ? 'Nouvelle dette P0-4 interdite : utiliser une classe CSS ou une variable CSSOM injectée via .style.'
        : 'Dette réduite : mettre à jour le BASELINE de server/tests/csp-no-inline-style.test.js.'));
  }
}

test('les attributs style= des pages HTML respectent strictement le budget de dette P0-4', () => {
  assertBudgetMatches('style= HTML', collectCounts(htmlFiles(), countStyleAttributes), BASELINE.htmlStyleAttrs);
});

test('les blocs <style> des pages HTML respectent strictement le budget de dette P0-4', () => {
  assertBudgetMatches('blocs <style>', collectCounts(htmlFiles(), countStyleBlocks), BASELINE.htmlStyleBlocks);
});

test('les attributs style= générés en JavaScript respectent strictement le budget de dette P0-4', () => {
  assertBudgetMatches('style= JS', collectCounts(jsFiles(), countStyleAttributes), BASELINE.jsStyleAttrs);
});

test("aucun élément <style> créé dynamiquement hors budget de dette P0-4", () => {
  assertBudgetMatches('createElement(style)', collectCounts(jsFiles(), countCreateStyleElement), BASELINE.createStyleElements);
});
