'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PUBLIC = path.join(__dirname, '..', '..', 'public');
const SOURCE = fs.readFileSync(path.join(PUBLIC, 'js', 'ui-actions.js'), 'utf8');

function charger() {
  const appels = [];
  const ecouteurs = {};
  const win = {
    Api: { del: (...a) => appels.push(['Api.del', a]), request: (...a) => appels.push(['Api.request', a]) },
    deleteClient: (...a) => appels.push(['deleteClient', a]),
    SamaTheme: { suivant: (...a) => appels.push(['SamaTheme.suivant', a]) },
    console: { warn() {}, error() {} }
  };
  win.window = win;
  win.document = { addEventListener: (t, f) => { ecouteurs[t] = f; }, getElementById: () => null };
  vm.createContext(win);
  vm.runInContext(SOURCE, win);
  const clic = (action, args = '[]') => {
    const el = {
      getAttribute: (n) => (n === 'data-sf-click' ? action : n === 'data-sf-args' ? args : null),
      hasAttribute: (n) => n === 'data-sf-click',
      closest: () => el
    };
    ecouteurs.click({ target: el });
  };
  return { win, appels, clic };
}

test('une action du registre est exécutée avec ses arguments', () => {
  const { appels, clic } = charger();
  clic('deleteClient', '[12]');
  clic('SamaTheme.suivant');
  assert.deepEqual(appels, [['deleteClient', [12]], ['SamaTheme.suivant', []]]);
});

test('un attribut injecté ne peut pas invoquer une fonction globale hors registre', () => {
  const { appels, clic } = charger();
  clic('Api.del', '["/clients/1"]');
  clic('Api.request', '["/clients/1"]');
  clic('Api.request.constructor', '["return 1"]');
  clic('Api.constructor', '[]');
  clic('window.eval', '["1"]');
  clic('__proto__.toString', '[]');
  assert.deepEqual(appels, []);
});

test('tous les noms d’action utilisés dans public/ figurent dans le registre', () => {
  const { win } = charger();
  const registre = new Set(win.sfActionsAutorisees);
  const systeme = new Set(['imprimer', 'fermerFenetre', 'cliquerSur', 'supprimerElement']);
  const utilises = new Set();
  const parcourir = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { parcourir(p); continue; }
      if (!/\.(js|html)$/.test(e.name)) continue;
      const s = fs.readFileSync(p, 'utf8');
      for (const m of s.matchAll(/data-sf-(?:click|change|input|submit|keydown)=(["'])(.*?)\1/g)) utilises.add(m[2]);
      for (const m of s.matchAll(/\bsf(?:Click|Change|Input|Submit|Keydown)\(\s*(['"])([\w.$]+)\1/g)) utilises.add(m[2]);
    }
  };
  parcourir(PUBLIC);
  const manquants = [...utilises].filter((n) => n && !registre.has(n) && !systeme.has(n));
  assert.deepEqual(manquants, []);
});

test('les initiales issues d’un nom saisi sont échappées avant insertion dans le HTML', () => {
  for (const [fichier, motif] of [
    ['pages/clients.js', /initials\(c\.nom\)/],
    ['pages/assistant-ia.js', /initials\(Api\.currentUser\(\)\?\.nom\)/],
    ['sidebar.js', /initials\(displayName\)/]
  ]) {
    const s = fs.readFileSync(path.join(PUBLIC, 'js', fichier), 'utf8');
    const m = s.match(motif);
    assert.ok(m, fichier);
    assert.ok(s.slice(Math.max(0, m.index - 12), m.index).includes('escapeHtml('), `${fichier} : initiales non échappées`);
  }
});
