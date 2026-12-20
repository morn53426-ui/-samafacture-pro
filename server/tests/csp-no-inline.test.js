'use strict';

// Non-régression Lot 2 : la CSP n'autorise plus les scripts inline ni les attributs
// d'événements inline (script-src sans 'unsafe-inline', script-src-attr 'none').
// Les scripts de page sont externalisés dans public/js/pages/ et les actions déclaratives
// (data-sf-*) sont traitées par public/js/ui-actions.js.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');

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

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\r?\n/)
    .map((line) => line.replace(/(^|[^:'"`])\/\/.*$/, '$1'))
    .join('\n');
}

function scriptsOfHtml(html) {
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].map((match) => ({
    attrs: match[1],
    body: match[2],
    src: (/<script\b[^>]*\bsrc=["']([^"']+)["']/i.exec(match[0]) || [])[1] || null
  }));
}

test("aucun script inline exécutable ni gestionnaire on* dans les pages HTML publiques", () => {
  for (const file of htmlFiles()) {
    const rel = relative(file);
    const html = fs.readFileSync(file, 'utf8');

    for (const script of scriptsOfHtml(html)) {
      if (script.src) {
        if (!/^https?:\/\//i.test(script.src)) {
          const target = path.resolve(path.dirname(file), script.src);
          assert.equal(fs.existsSync(target), true, `${rel} référence un script introuvable : ${script.src}`);
        }
        continue;
      }
      // Seuls les blocs de données JSON-LD (non exécutés) sont tolérés.
      const type = (/type\s*=\s*["']([^"']+)["']/i.exec(script.attrs) || [])[1] || '';
      assert.match(type, /^application\/ld\+json$/i,
        `${rel} contient encore un script inline exécutable (type="${type}")`);
    }

    for (const tag of html.match(/<[a-z][^>]*>/gi) || []) {
      assert.doesNotMatch(tag, /\son[a-z]{3,}\s*=/i,
        `${rel} contient encore un attribut d'événement inline : ${tag.slice(0, 120)}`);
    }
  }
});

test("aucun gestionnaire d'événement inline généré en JavaScript", () => {
  const pattern = /\son(?:click|dblclick|change|input|submit|keydown|keyup|keypress|focus|blur|mouseover|mouseout|mouseenter|mouseleave|contextmenu)\s*=\s*["']/i;
  for (const file of jsFiles()) {
    const source = stripComments(fs.readFileSync(file, 'utf8'));
    const match = pattern.exec(source);
    assert.equal(match, null,
      `${relative(file)} génère encore un attribut inline : ${match ? match[0] : ''}`);
  }
});

test('chaque page interactive charge ui-actions.js avant ses scripts de page', () => {
  for (const file of htmlFiles()) {
    const rel = relative(file);
    const html = fs.readFileSync(file, 'utf8');
    const srcs = [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)].map((m) => m[1]);
    const needsUi = srcs.some((src) => src.endsWith('/theme.js') || src.endsWith('/sidebar.js'))
      || /data-sf-(?:click|change|input|submit|keydown)=/.test(html);
    if (!needsUi) continue;
    const uiIndex = srcs.findIndex((src) => src.endsWith('js/ui-actions.js'));
    assert.notEqual(uiIndex, -1, `${rel} doit charger js/ui-actions.js`);
    const firstPageScript = srcs.findIndex((src) => src.startsWith('js/pages/'));
    if (firstPageScript !== -1) {
      assert.ok(uiIndex < firstPageScript, `${rel} doit charger ui-actions.js avant js/pages/`);
    }
  }
});

test('toutes les actions data-sf-* et sfClick/sfChange sont résolues par un script chargé', () => {
  const systemActions = new Set(['imprimer', 'fermerFenetre', 'cliquerSur', 'supprimerElement']);
  const definitionsByFile = new Map();
  for (const file of jsFiles()) {
    const source = stripComments(fs.readFileSync(file, 'utf8'));
    const defs = new Set();
    for (const line of source.split(/\r?\n/)) {
      let match = /^ {0,2}(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/.exec(line);
      if (match) defs.add(match[1]);
      match = /\bwindow\.([A-Za-z_$][\w$]*)\s*=/.exec(line);
      if (match) defs.add(match[1]);
    }
    definitionsByFile.set(file, defs);
  }

  const actionPatterns = [
    /data-sf-(?:click|change|input|submit|keydown)="([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)"/g,
    /sf(?:Click|Change|Input|Submit|Keydown)\(\s*['"]([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)['"]/g
  ];

  for (const file of htmlFiles()) {
    const rel = relative(file);
    const html = fs.readFileSync(file, 'utf8');
    const localScripts = [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)]
      .map((m) => m[1])
      .filter((src) => !/^https?:\/\//i.test(src))
      .map((src) => path.resolve(path.dirname(file), src))
      .filter((target) => fs.existsSync(target));

    const defs = new Set(systemActions);
    let combined = html;
    for (const scriptPath of localScripts) {
      for (const name of definitionsByFile.get(scriptPath) || []) defs.add(name);
      if (relative(scriptPath) !== 'js/ui-actions.js') {
        combined += '\n' + stripComments(fs.readFileSync(scriptPath, 'utf8'));
      }
    }

    const used = new Set();
    for (const pattern of actionPatterns) {
      pattern.lastIndex = 0;
      let match;
      while ((match = pattern.exec(combined))) used.add(match[1]);
    }

    for (const action of used) {
      if (systemActions.has(action)) continue;
      const root = action.split('.')[0];
      assert.ok(defs.has(root),
        `${rel} utilise l'action "${action}" mais aucun script chargé ne définit "${root}"`);
    }
  }
});

test('le service worker précharge ui-actions.js et tous les scripts de page', () => {
  const sw = fs.readFileSync(path.join(PUBLIC_DIR, 'sw.js'), 'utf8');
  const shell = /const SHELL_FILES = \[([\s\S]*?)\];/.exec(sw);
  assert.ok(shell, 'SHELL_FILES introuvable dans sw.js');
  const cached = new Set([...shell[1].matchAll(/'([^']+)'/g)].map((m) => m[1]));

  assert.ok(cached.has('/js/ui-actions.js'), 'ui-actions.js absent du cache shell');
  for (const file of jsFiles()) {
    const rel = relative(file);
    if (!rel.startsWith('js/pages/')) continue;
    assert.ok(cached.has('/' + rel), `script de page non préchargé : /${rel}`);
  }
  for (const entry of cached) {
    if (!entry.startsWith('/js/') && !entry.startsWith('/css/')) continue;
    const target = path.join(PUBLIC_DIR, entry.replace(/^\//, ''));
    assert.equal(fs.existsSync(target), true, `fichier du cache shell introuvable : ${entry}`);
  }
});

test("ui-actions.js n'évalue aucun code et échappe correctement les arguments", () => {
  const code = fs.readFileSync(path.join(PUBLIC_DIR, 'js', 'ui-actions.js'), 'utf8');
  const listeners = {};
  const sandbox = {
    console,
    document: {
      addEventListener(type, handler) {
        listeners[type] = listeners[type] || [];
        listeners[type].push(handler);
      }
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);

  for (const type of ['click', 'change', 'input', 'submit', 'keydown']) {
    assert.equal(listeners[type]?.length, 1, `écouteur ${type} manquant`);
  }
  assert.doesNotMatch(stripComments(code), /\beval\s*\(|new\s+Function\s*\(/);

  for (const helper of ['sfClick', 'sfChange', 'sfInput', 'sfSubmit', 'sfKeydown']) {
    assert.equal(typeof sandbox.window[helper], 'function', `${helper} non exposé`);
  }

  const rendered = sandbox.sfClick('openSendModal', 12, '$this', 'a"b<c&d', true);
  const attr = /^ data-sf-click="([^"]+)" data-sf-args="([^"]*)"$/.exec(rendered);
  assert.ok(attr, `format inattendu : ${rendered}`);
  assert.equal(attr[1], 'openSendModal');
  const decoded = attr[2]
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
  assert.deepEqual(JSON.parse(decoded), [12, '$this', 'a"b<c&d', true]);
});
