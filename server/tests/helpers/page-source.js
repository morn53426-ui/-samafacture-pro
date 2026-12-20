'use strict';

// Les scripts des pages ont été externalisés dans public/js/pages/ (CSP sans
// 'unsafe-inline'). Les tests statiques qui inspectent le code d'une page doivent
// donc lire le HTML ET ses scripts de page référencés, comme le fait le navigateur.
// Seuls les scripts de public/js/pages/ sont concaténés : les scripts partagés
// (theme.js, sidebar.js, api.js...) ne font pas partie du contenu propre à la page.
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC_DIR = path.resolve(__dirname, '..', '..', '..', 'public');

function readPageHtml(file) {
  return fs.readFileSync(path.join(PUBLIC_DIR, file), 'utf8');
}

function pageScriptPaths(html, htmlFile) {
  const dir = path.dirname(path.join(PUBLIC_DIR, htmlFile));
  return [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)]
    .map((match) => match[1])
    .filter((src) => /(?:^|\/)js\/pages\//.test(src))
    .map((src) => path.resolve(dir, src))
    .filter((target) => target.startsWith(PUBLIC_DIR) && fs.existsSync(target));
}

function readPageWithScripts(file) {
  const html = readPageHtml(file);
  const scripts = pageScriptPaths(html, file)
    .map((target) => fs.readFileSync(target, 'utf8'));
  return scripts.length ? html + '\n' + scripts.join('\n') : html;
}

module.exports = { PUBLIC_DIR, readPageHtml, readPageWithScripts, pageScriptPaths };
