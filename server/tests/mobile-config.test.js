'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  normalizeApiBaseUrl,
  prepareMobileWebAssets
} = require('../../mobile/scripts/prepare-web-assets');
const { validateCapacitorConfig } = require('../../mobile/scripts/check-capacitor-config');

function createFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sunupilot-mobile-'));
  const mobileDir = path.join(root, 'mobile');
  const sourceDir = path.join(root, 'public');
  const outputDir = path.join(mobileDir, 'www');

  fs.mkdirSync(path.join(sourceDir, 'js'), { recursive: true });
  fs.mkdirSync(path.join(sourceDir, 'pages'), { recursive: true });

  fs.writeFileSync(
    path.join(sourceDir, 'index.html'),
    '<!doctype html><html><head><script src="/js/theme.js"></script><script src="/js/api-url.js"></script><script src="/js/api.js"></script></head><body>Home</body></html>'
  );
  fs.writeFileSync(
    path.join(sourceDir, 'pages', 'login.html'),
    '<!doctype html><html><head><title>Connexion</title><script src="/js/api-url.js"></script><script src="/js/api.js"></script></head><body>Login</body></html>'
  );
  fs.writeFileSync(path.join(sourceDir, 'js', 'api.js'), 'window.Api = {};');
  fs.writeFileSync(path.join(sourceDir, 'js', 'api-url.js'), 'window.sunupilotApiUrl = function(path) { return (window.SAMAFACTURE_API_URL || \'/api\') + \'/\' + String(path).replace(/^\\/+/, \'\'); };');
  fs.writeFileSync(path.join(sourceDir, 'js', 'theme.js'), 'window.Theme = {};');
  fs.writeFileSync(
    path.join(sourceDir, 'sw.js'),
    [
      "const CACHE_NAME = 'sunupilot-shell-v18';",
      "const PAGES_CACHE = 'sunupilot-pages-v1';",
      "const KNOWN_CACHES = [CACHE_NAME, PAGES_CACHE];",
      "const SHELL_FILES = ['/js/api.js', '/js/api-url.js', '/js/theme.js'];"
    ].join('\n')
  );

  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, mobileDir, sourceDir, outputDir };
}

test('normalise une URL HTTPS de l’API avec ou sans suffixe /api', () => {
  assert.equal(normalizeApiBaseUrl('https://api.sunupilot.sn'), 'https://api.sunupilot.sn/api');
  assert.equal(normalizeApiBaseUrl('https://api.sunupilot.sn/api/'), 'https://api.sunupilot.sn/api');
  assert.equal(normalizeApiBaseUrl('https://api.sunupilot.sn:8443/api'), 'https://api.sunupilot.sn:8443/api');
});

test('refuse HTTP, IP, domaines de démonstration, domaines locaux et URL contenant des secrets', () => {
  const invalidUrls = [
    'http://api.sunupilot.sn/api',
    'https://127.0.0.1/api',
    'https://192.168.1.20/api',
    'https://8.8.8.8/api',
    'https://votredomaine.com/api',
    'https://staging.example.com/api',
    'https://api.sunupilot.local/api',
    'https://api.sunupilot.test/api',
    'https://user:password@api.sunupilot.sn/api',
    'https://api.sunupilot.sn/api?token=secret',
    'https://api.sunupilot.sn/api#fragment',
    'https://api.sunupilot.sn/v1'
  ];

  for (const value of invalidUrls) {
    assert.throws(() => normalizeApiBaseUrl(value), undefined, value + ' doit être refusée');
  }
  assert.throws(() => normalizeApiBaseUrl(''), /SUNUPILOT_API_URL/);
});

test('construit un bundle mobile isolé sans modifier public/', (t) => {
  const fixture = createFixture(t);
  const originalIndex = fs.readFileSync(path.join(fixture.sourceDir, 'index.html'), 'utf8');
  const result = prepareMobileWebAssets({
    sourceDir: fixture.sourceDir,
    outputDir: fixture.outputDir,
    apiUrl: 'https://api.sunupilot.sn/api'
  });

  assert.equal(result.apiBaseUrl, 'https://api.sunupilot.sn/api');
  assert.equal(result.htmlFiles, 2);
  assert.match(result.fingerprint, /^[a-f0-9]{16}$/);

  const builtIndex = fs.readFileSync(path.join(fixture.outputDir, 'index.html'), 'utf8');
  const nativeScript = builtIndex.indexOf('<script src="/js/native-config.js"></script>');
  const apiScript = builtIndex.indexOf('js/api.js');
  assert.ok(nativeScript >= 0 && nativeScript < apiScript, 'la configuration native précède api.js');

  const builtLogin = fs.readFileSync(path.join(fixture.outputDir, 'pages', 'login.html'), 'utf8');
  assert.match(builtLogin, /<script src="\/js\/native-config\.js"><\/script>/);
  assert.equal(fs.readFileSync(path.join(fixture.sourceDir, 'index.html'), 'utf8'), originalIndex);

  const nativeConfig = fs.readFileSync(path.join(fixture.outputDir, 'js', 'native-config.js'), 'utf8');
  assert.ok(fs.existsSync(path.join(fixture.outputDir, 'js', 'api-url.js')), 'le résolveur API doit être embarqué');
  assert.match(nativeConfig, /SAMAFACTURE_API_URL = "https:\/\/api\.sunupilot\.sn\/api"/);
  assert.match(nativeConfig, /SAMAFACTURE_NATIVE_APP = true/);

  const buildConfig = JSON.parse(fs.readFileSync(path.join(fixture.outputDir, 'native-build-config.json'), 'utf8'));
  assert.equal(buildConfig.apiBaseUrl, 'https://api.sunupilot.sn/api');

  const sw = fs.readFileSync(path.join(fixture.outputDir, 'sw.js'), 'utf8');
  assert.match(sw, /'\/js\/native-config\.js'/);
  assert.match(sw, new RegExp('sunupilot-shell-v18-native-' + result.fingerprint));
  assert.match(sw, new RegExp('sunupilot-pages-v1-native-' + result.fingerprint));
});

test('la pré-vérification accepte les ressources locales cohérentes et bloque server.url', (t) => {
  const fixture = createFixture(t);
  prepareMobileWebAssets({
    sourceDir: fixture.sourceDir,
    outputDir: fixture.outputDir,
    apiUrl: 'https://api.sunupilot.sn/api'
  });

  const config = {
    appId: 'com.samafacturepro.app',
    appName: 'Sunupilot',
    webDir: 'www',
    server: { cleartext: false }
  };

  assert.deepEqual(validateCapacitorConfig(config, { mobileDir: fixture.mobileDir }), []);
  assert.ok(
    validateCapacitorConfig({
      ...config,
      server: { cleartext: false, url: 'https://api.sunupilot.sn' }
    }, { mobileDir: fixture.mobileDir }).some((error) => error.includes('server.url'))
  );
  assert.ok(
    validateCapacitorConfig({ ...config, webDir: 'missing' }, { mobileDir: fixture.mobileDir })
      .some((error) => error.includes('webDir'))
  );
  assert.ok(
    validateCapacitorConfig({ ...config, server: { cleartext: true } }, { mobileDir: fixture.mobileDir })
      .some((error) => error.includes('cleartext'))
  );
});
