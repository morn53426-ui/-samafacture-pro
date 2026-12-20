// Migration cookie (docs/security/COOKIE_SESSION_MIGRATION_PLAN.md) :
//  - le web same-origin n'utilise QUE le cookie HttpOnly : aucun JWT n'est lu, écrit ou envoyé
//    depuis le JavaScript de la page ;
//  - l'app native Capacitor, une API servie sur une autre origine et le rendu PDF interne
//    conservent le jeton Bearer dans localStorage ;
//  - en-têtes Bearer et accès direct à sf_token restent centralisés dans public/js/api.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PUBLIC = path.join(__dirname, '..', '..', 'public');
const API_SOURCE = fs.readFileSync(path.join(PUBLIC, 'js', 'api.js'), 'utf8');

function fichiers(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'lib' ? [] : fichiers(p);
    return /\.(html|js)$/.test(e.name) && e.name !== 'sw.js' ? [p] : [];
  });
}

function extraireApi() {
  const debutFonctions = API_SOURCE.indexOf('function estClientNative()');
  const finFonctions = API_SOURCE.indexOf('// Vrai en développement local', debutFonctions);
  assert.ok(debutFonctions > 0 && finFonctions > debutFonctions, 'helpers de stratégie auth introuvables');
  const debutApi = API_SOURCE.indexOf('const Api = {');
  const finApi = API_SOURCE.indexOf('\n};\n\n// Déconnexion depuis', debutApi);
  assert.ok(debutApi > 0 && finApi > debutApi, 'objet Api introuvable');
  return API_SOURCE.slice(debutFonctions, finFonctions) + '\n' + API_SOURCE.slice(debutApi, finApi + 3);
}

/**
 * Charge les helpers d'authentification et l'objet Api réels dans un contexte vm minimal.
 * `env.window` complète window (Capacitor, flags internes…), `env.apiBase` simule API_BASE.
 */
function chargerApi({ window: windowExtra = {}, apiBase = '/api', location: locationExtra = {} } = {}) {
  const store = new Map([
    ['sf_token', 'jwt-test'],
    ['sf_user', JSON.stringify({ id: 7, nom: 'Test' })],
    ['sf_company_owner', '42']
  ]);
  const fetchCalls = [];
  const location = {
    href: 'https://app.example.com/dashboard.html',
    origin: 'https://app.example.com',
    hostname: 'app.example.com',
    pathname: '/dashboard.html',
    ...locationExtra
  };
  const window = { location, ...windowExtra };
  const localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: (key) => { store.delete(key); }
  };
  const Offline = {
    clearReadCache() {},
    canQueue: () => false
  };
  const context = vm.createContext({
    window,
    location,
    localStorage,
    API_BASE: apiBase,
    URL,
    Offline,
    fetch: (url, options) => {
      fetchCalls.push({ url, options });
      return Promise.resolve({ ok: true, status: 204, headers: { get: () => '' } });
    }
  });
  vm.runInContext(extraireApi() + '\n;this.__Api = Api;', context, { filename: 'public/js/api.js' });
  return { Api: context.__Api, store, fetchCalls };
}

test('aucune page ne fabrique Authorization: Bearer hors de api.js', () => {
  const fautifs = fichiers(PUBLIC)
    .filter((f) => path.basename(f) !== 'api.js')
    .filter((f) => /Bearer\s*['"`]?\s*(\+|\$\{)/.test(fs.readFileSync(f, 'utf8')))
    .map((f) => path.relative(PUBLIC, f));
  assert.deepEqual(fautifs, []);
});

test('aucun fichier hors api.js ne lit ou n’écrit sf_token directement', () => {
  const fautifs = fichiers(PUBLIC)
    .filter((f) => path.basename(f) !== 'api.js')
    .filter((f) => /(get|set|remove)Item\(\s*['"]sf_token['"]/.test(fs.readFileSync(f, 'utf8')))
    .map((f) => path.relative(PUBLIC, f));
  assert.deepEqual(fautifs, []);
});

// Le rendu PDF interne et la recette visuelle sont les seuls contextes de test autorisés à
// simuler un jeton local : ce sont des contextes Chromium éphémères, sans cookie de session.
const CONTEXTES_INTERNES = new Set([
  path.join('utils', 'pdf.js'),
  path.join('tests', 'facture-pdf.test.js'),
  path.join('tests', 'facture-print-mobile.test.js'),
  path.join('tests', 'visual', 'recette-visuelle.js')
]);

test('le rendu PDF interne et les tests qui simulent un jeton local activent explicitement le mode Bearer', () => {
  for (const relatif of CONTEXTES_INTERNES) {
    const source = fs.readFileSync(path.join(__dirname, '..', relatif), 'utf8');
    assert.match(source, /SAMAFACTURE_INTERNAL_RENDER\s*=\s*true/, relatif + ' doit activer SAMAFACTURE_INTERNAL_RENDER');
  }
});

test('web same-origin : aucun Bearer n’est lu ou envoyé, un jeton historique est purgé', () => {
  const { Api, store, fetchCalls } = chargerApi();
  assert.equal(Api.utiliseBearer(), false);
  assert.equal(Api.token(), null, 'le jeton localStorage ne doit pas être lisible en mode web');
  assert.deepEqual({ ...Api.authHeaders() }, { 'X-Requested-With': 'SamaFacturePro' });
  assert.deepEqual({ ...Api.authHeaders({ csrf: false }) }, {});
  assert.equal(Api.authHeaders({ companyOwner: true })['X-SF-Company-Owner'], '42');
  assert.equal(Api.authHeaders()['X-SF-Company-Owner'], undefined);

  // setSession en web ignore le jeton, conserve le profil, et purge un ancien sf_token.
  Api.setSession('jwt-nouveau', { id: 7, nom: 'Test' });
  assert.equal(store.get('sf_token'), undefined);
  assert.deepEqual(JSON.parse(store.get('sf_user')), { id: 7, nom: 'Test' });

  Api.clearSession();
  assert.equal(store.get('sf_token'), undefined);
  assert.equal(store.get('sf_user'), undefined);
  assert.equal(fetchCalls.length, 1);
  assert.match(fetchCalls[0].url, /\/auth\/logout$/);
  assert.equal(fetchCalls[0].options.method, 'POST');
  assert.equal(fetchCalls[0].options.credentials, 'same-origin');
  assert.equal(fetchCalls[0].options.headers['X-Requested-With'], 'SamaFacturePro');
  assert.equal(fetchCalls[0].options.headers.Authorization, undefined);
});

test('application native Capacitor : le jeton Bearer reste conservé et envoyé', () => {
  const { Api, store } = chargerApi({
    window: { Capacitor: { isNativePlatform: () => true, platform: 'android' } }
  });
  assert.equal(Api.utiliseBearer(), true);
  assert.equal(Api.token(), 'jwt-test');
  assert.deepEqual({ ...Api.authHeaders() }, {
    'X-Requested-With': 'SamaFacturePro',
    Authorization: 'Bearer jwt-test'
  });
  assert.deepEqual({ ...Api.authHeaders({ csrf: false }) }, { Authorization: 'Bearer jwt-test' });
  Api.setSession('jwt-nouveau', { id: 7 });
  assert.equal(store.get('sf_token'), 'jwt-nouveau');
  store.delete('sf_token');
  assert.equal(Api.authHeaders().Authorization, undefined);
});

test('API servie sur une autre origine et rendu PDF interne : mode Bearer conservé', () => {
  const crossOrigin = chargerApi({ apiBase: 'https://api.example.net/api' });
  assert.equal(crossOrigin.Api.utiliseBearer(), true);
  assert.equal(crossOrigin.Api.authHeaders().Authorization, 'Bearer jwt-test');

  const renduInterne = chargerApi({
    window: { SAMAFACTURE_INTERNAL_RENDER: true },
    apiBase: 'https://app.example.com/api'
  });
  assert.equal(renduInterne.Api.utiliseBearer(), true);
  assert.equal(renduInterne.Api.authHeaders().Authorization, 'Bearer jwt-test');
});

test('les pages publiques ne décident plus de la session à partir de localStorage', () => {
  for (const page of ['login.html', 'register.html', 'index.html', 'mot-de-passe-oublie.html']) {
    const html = fs.readFileSync(path.join(PUBLIC, page), 'utf8');
    const sources = [html];
    for (const match of html.matchAll(/<script\b[^>]*\bsrc=["'](js\/pages\/[^"']+)["']/g)) {
      sources.push(fs.readFileSync(path.join(PUBLIC, match[1]), 'utf8'));
    }
    const source = sources.join('\n');
    assert.doesNotMatch(source, /if\s*\(\s*Api\.token\(\)\s*\)/, page + ' ne doit pas tester Api.token()');
    assert.match(source, /Api\.redirectIfAuthenticated\(/, page + ' doit vérifier la session via Api');
  }
});
