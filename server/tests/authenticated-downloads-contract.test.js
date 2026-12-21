// Les téléchargements binaires authentifiés (PDF, CSV, Excel, JSON) passent tous par
// Api.download (public/js/api.js) : en-têtes d'auth centralisés, erreurs normalisées, aucun
// fetch(...).blob() dans les pages.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PUBLIC = path.join(__dirname, '..', '..', 'public');
const API_SOURCE = fs.readFileSync(path.join(PUBLIC, 'js', 'api.js'), 'utf8');

function fichiersJs(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'lib' ? [] : fichiersJs(p);
    return e.name.endsWith('.js') && e.name !== 'sw.js' && e.name !== 'api.js' ? [p] : [];
  });
}

function chargerApi({ responses }) {
  const debutFonctions = API_SOURCE.indexOf('function estClientNative()');
  const finFonctions = API_SOURCE.indexOf('// Vrai en développement local', debutFonctions);
  const debutApi = API_SOURCE.indexOf('const Api = {');
  const finApi = API_SOURCE.indexOf('\n};\n\n// Déconnexion depuis', debutApi);
  assert.ok(debutFonctions > 0 && finFonctions > debutFonctions && finApi > debutApi);
  const code = API_SOURCE.slice(debutFonctions, finFonctions) + '\n' + API_SOURCE.slice(debutApi, finApi + 3);

  const calls = [];
  const saved = [];
  const revoked = [];
  const timers = [];
  const anchor = { click() { saved.push({ href: this.href, download: this.download }); }, remove() {} };
  const location = { href: 'https://app.example.com/x.html', origin: 'https://app.example.com', hostname: 'app.example.com', pathname: '/x.html' };
  const store = new Map([['sf_company_owner', '42']]);
  const context = vm.createContext({
    window: { location },
    location,
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem() {}, removeItem() {} },
    API_BASE: '/api',
    Offline: { canQueue: () => false, clearReadCache() {} },
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL: (u) => revoked.push(u) },
    document: { createElement: () => anchor, body: { appendChild() {} } },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    fetch: (url, options) => { calls.push({ url, options }); return Promise.resolve(responses.shift()); }
  });
  vm.runInContext(code + '\n;this.__Api = Api;', context);
  return { Api: context.__Api, calls, saved, revoked, timers };
}

const reponse = ({ ok = true, status = 200, blob = { size: 3 }, json, headers = {} } = {}) => ({
  ok, status,
  headers: { get: (k) => headers[k.toLowerCase()] || '' },
  blob: async () => blob,
  json: async () => { if (json === undefined) throw new Error('pas de JSON'); return json; }
});

test('Api.download : en-têtes centralisés, GET sans CSRF, enregistrement différé de la révocation', async () => {
  const { Api, calls, saved, revoked, timers } = chargerApi({ responses: [reponse()] });
  const r = await Api.download('/pro/documents/5/download', { companyOwner: true, filename: 'document-5', accept: 'application/pdf', cache: 'no-store' });
  assert.equal(calls[0].url, '/api/pro/documents/5/download');
  assert.equal(calls[0].options.method, 'GET');
  assert.equal(calls[0].options.cache, 'no-store');
  assert.equal(calls[0].options.headers['X-SF-Company-Owner'], '42');
  assert.equal(calls[0].options.headers['X-Requested-With'], undefined, 'pas de CSRF sur un GET');
  assert.equal(calls[0].options.headers.Authorization, undefined, 'web same-origin : cookie HttpOnly uniquement');
  assert.equal(calls[0].options.headers.Accept, 'application/pdf');
  assert.deepEqual(saved, [{ href: 'blob:test', download: 'document-5' }]);
  assert.equal(revoked.length, 0, 'pas de révocation immédiate');
  assert.equal(timers[0].ms, 60000);
  timers[0].fn();
  assert.deepEqual(revoked, ['blob:test']);
  assert.equal(r.filename, 'document-5');
});

test('Api.download : erreur serveur normalisée avec status, message de repli, rien n’est enregistré', async () => {
  const a = chargerApi({ responses: [reponse({ ok: false, status: 403, json: { error: 'Accès refusé.' } })] });
  await assert.rejects(() => a.Api.download('/x'), (e) => e.message === 'Accès refusé.' && e.status === 403);
  const b = chargerApi({ responses: [reponse({ ok: false, status: 500 })] });
  await assert.rejects(() => b.Api.download('/x', { errorMessage: (res) => 'Erreur ' + res.status }), (e) => e.message === 'Erreur 500' && e.status === 500);
  assert.equal(a.saved.length + b.saved.length, 0);
});

test('Api.download : validate peut refuser le contenu, Content-Disposition utilisé si demandé', async () => {
  const vide = chargerApi({ responses: [reponse({ blob: { size: 0 } })] });
  await assert.rejects(() => vide.Api.download('/x', { validate: (b) => { if (!b.size) throw new Error('vide'); } }), /vide/);
  assert.equal(vide.saved.length, 0);
  const cd = chargerApi({ responses: [reponse({ headers: { 'content-disposition': 'attachment; filename="facture-FA-1.pdf"' } })] });
  const r = await cd.Api.download('/x', { filename: 'repli.pdf', preferDisposition: true });
  assert.equal(r.filename, 'facture-FA-1.pdf');
  const sans = chargerApi({ responses: [reponse()] });
  assert.equal((await sans.Api.download('/x', { filename: 'repli.pdf', preferDisposition: true })).filename, 'repli.pdf');
});

test('aucune page ne télécharge un binaire authentifié hors Api.download', () => {
  const fautifs = fichiersJs(PUBLIC)
    .filter((f) => /\bfetch\s*\([\s\S]{0,400}?\.blob\(\)|\bres(ponse)?\.blob\(\)/.test(fs.readFileSync(f, 'utf8')))
    .map((f) => path.relative(PUBLIC, f));
  assert.deepEqual(fautifs, [], 'utiliser Api.download');
});

test('les pages concernées appellent bien Api.download', () => {
  const attendus = {
    'rapports.js': /Api\.download\('\/rapports\/export-excel/,
    'parametres.js': /Api\.download\('\/compte\/export'/,
    'facture-detail.js': /Api\.download\(`\/factures\/\$\{id\}\/pdf`/,
    'professionnel.js': /Api\.download\('\/pro\/documents\/'/,
    'verifier.js': /Api\.download\(`\/factures\/\$\{encodeURIComponent\(id\)\}\/pdf`/
  };
  for (const [fichier, re] of Object.entries(attendus)) {
    const source = fs.readFileSync(path.join(PUBLIC, 'js', 'pages', fichier), 'utf8');
    assert.match(source, re, fichier);
  }
});
