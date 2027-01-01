'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PUBLIC_DIR = path.resolve(__dirname, '../../public');
const manifest = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, 'manifest.json'), 'utf8'));
const serviceWorker = fs.readFileSync(path.join(PUBLIC_DIR, 'sw.js'), 'utf8');
const pwaScript = fs.readFileSync(path.join(PUBLIC_DIR, 'js/pwa.js'), 'utf8');

// Les noms de cache sont lus depuis sw.js plutôt que recopiés : un bump de version
// ne doit pas casser les tests, il doit seulement être vérifié par le format.
const CACHE_NAME = (serviceWorker.match(/const CACHE_NAME = ['"]([^'"]+)['"]/) || [])[1];
const PAGES_CACHE = (serviceWorker.match(/const PAGES_CACHE = ['"]([^'"]+)['"]/) || [])[1];

function publicFile(relativePath) {
  const absolute = path.resolve(PUBLIC_DIR, relativePath);
  assert.ok(
    absolute.startsWith(PUBLIC_DIR + path.sep),
    'Le chemin doit rester dans public/: ' + relativePath
  );
  assert.ok(fs.existsSync(absolute), 'Ressource PWA absente : ' + relativePath);
  return absolute;
}

function pngCrc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function assertPngIntegrity(png, label) {
  let offset = 8;
  let hasIend = false;

  while (offset < png.length) {
    assert.ok(offset + 12 <= png.length, label + ' contient un en-tête de bloc tronqué.');
    const length = png.readUInt32BE(offset);
    const end = offset + 12 + length;
    assert.ok(end <= png.length, label + ' contient un bloc tronqué.');
    const type = png.toString('ascii', offset + 4, offset + 8);
    const expectedCrc = png.readUInt32BE(offset + 8 + length);
    const actualCrc = pngCrc32(png.subarray(offset + 4, offset + 8 + length));
    assert.equal(actualCrc, expectedCrc, label + ' possède un CRC invalide dans le bloc ' + type + '.');
    offset = end;
    if (type === 'IEND') {
      hasIend = true;
      break;
    }
  }

  assert.ok(hasIend, label + ' doit se terminer par un bloc IEND.');
  assert.equal(offset, png.length, label + ' ne doit contenir aucune donnée après IEND.');
}

// Banc d'essai du service worker : caches en mémoire, Request/Response minimaux, fetch scriptable.
function loadServiceWorker({
  cacheNames = ['old-cache', 'sunupilot-shell-v9'],
  onAddAll = async () => {},
  onDelete = async () => true,
  onPut = async () => {},
  onSkipWaiting = async () => {},
  onClaim = async () => {},
  fetchImpl = async () => ({ status: 200, clone() { return this; } }),
  stored = {}
} = {}) {
  const handlers = new Map();
  const events = [];
  const puts = [];
  const origin = 'https://app.example.com';

  class FakeResponse {
    constructor(body, init = {}) { this.body = body; this.status = init.status || 200; this.type = init.type || 'default'; this.redirected = false; }
    clone() { return this; }
  }
  const lookup = (request, options = {}) => {
    const url = typeof request === 'string' ? request : request.url;
    const parsed = new URL(url, origin);
    return stored[parsed.pathname + (options.ignoreSearch ? '' : parsed.search)]
      || (options.ignoreSearch ? Object.entries(stored).find(([key]) => key.split('?')[0] === parsed.pathname)?.[1] : undefined);
  };
  const makeCache = (name) => ({
    addAll(files) { events.push('cache.addAll'); return onAddAll(files); },
    match: async (request, options) => lookup(request, options),
    put: async (request, response) => {
      puts.push({ cache: name, request: typeof request === 'string' ? request : request.url, response });
      return onPut(request, response, name);
    }
  });

  const context = {
    Promise,
    URL,
    Response: FakeResponse,
    Error,
    // Le délai de 6 s avant repli sur le cache est ramené à quelques millisecondes dans les tests.
    setTimeout: (fn, ms) => setTimeout(fn, ms >= 1000 ? 5 : ms),
    clearTimeout,
    self: {
      location: { origin },
      addEventListener(type, listener) { handlers.set(type, listener); },
      skipWaiting() { events.push('skipWaiting'); return onSkipWaiting(); },
      clients: { claim() { events.push('clients.claim'); return onClaim(); } }
    },
    caches: {
      open(name) { events.push('caches.open:' + name); return Promise.resolve(makeCache(name)); },
      match: async (request, options) => lookup(request, options),
      keys() { events.push('caches.keys'); return Promise.resolve(cacheNames); },
      delete(name) { events.push('caches.delete:' + name); return onDelete(name); }
    },
    fetch: (...args) => fetchImpl(...args)
  };

  vm.runInNewContext(serviceWorker, context, { filename: 'public/sw.js' });

  // Simule un événement fetch ; rend la réponse fournie à respondWith (ou null si non interceptée).
  async function dispatchFetch(url, { method = 'GET', mode = 'cors', accept = '*/*' } = {}) {
    const request = { url: new URL(url, origin).href, method, mode, headers: { get: (name) => (name.toLowerCase() === 'accept' ? accept : null) } };
    let intercepted = null;
    handlers.get('fetch')({ request, respondWith(promise) { intercepted = promise; } });
    return intercepted ? await intercepted : null;
  }

  return { handlers, events, puts, dispatchFetch, FakeResponse };
}

const basicOk = (label = 'page') => ({ status: 200, type: 'basic', redirected: false, label, clone() { return this; } });
const navigationOptions = { mode: 'navigate', accept: 'text/html' };

describe('PWA SUNUPILOT — manifeste, icônes et cache', () => {
  test('le manifeste décrit une application installable dans son propre périmètre', () => {
    assert.equal(manifest.name, 'Sunupilot');
    assert.equal(manifest.short_name, 'Sunupilot');
    assert.equal(manifest.start_url, '/dashboard.html');
    assert.equal(manifest.scope, '/');
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.lang, 'fr');
    assert.equal(manifest.theme_color, '#29265E');
    assert.equal(manifest.background_color, '#F6F7F5');
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);
  });

  test('chaque icône du manifeste existe, possède le bon format et les dimensions annoncées', () => {
    const purposes = new Set();

    for (const icon of manifest.icons) {
      assert.ok(icon.src && !/^https?:/i.test(icon.src), 'Les icônes doivent être servies localement.');
      assert.ok(icon.sizes && icon.type, 'Chaque icône doit déclarer sizes et type.');
      const filePath = publicFile(icon.src);
      purposes.add(icon.purpose || 'any');

      if (icon.type === 'image/png') {
        const png = fs.readFileSync(filePath);
        assertPngIntegrity(png, icon.src);
        assert.deepEqual(
          [...png.subarray(0, 8)],
          [137, 80, 78, 71, 13, 10, 26, 10],
          icon.src + ' doit avoir une signature PNG valide.'
        );
        assert.equal(png.toString('ascii', 12, 16), 'IHDR',
          icon.src + ' doit contenir un en-tête PNG IHDR.');
        const width = png.readUInt32BE(16);
        const height = png.readUInt32BE(20);
        assert.equal(width, height, icon.src + ' doit être carré.');
        assert.equal(icon.sizes, width + 'x' + height,
          icon.src + ' doit annoncer ses dimensions réelles.');
      } else if (icon.type === 'image/svg+xml') {
        const svg = fs.readFileSync(filePath, 'utf8');
        assert.match(svg, /<svg\b/i, icon.src + ' doit être un SVG valide.');
        assert.match(svg, /\bviewBox=/i, icon.src + ' doit déclarer un viewBox adaptable.');
        assert.doesNotMatch(svg, /<script\b|<foreignObject\b|(?:href|src)=["']https?:/i,
          icon.src + ' ne doit contenir ni script ni ressource distante.');
      } else {
        assert.fail('Type d’icône non pris en charge : ' + icon.type);
      }
    }

    assert.ok(purposes.has('any'), 'Une icône standard doit être disponible.');
    assert.ok(
      manifest.icons.some(icon => icon.purpose === 'maskable' && icon.sizes === '512x512'),
      'Une icône PNG maskable de 512x512 doit être disponible pour Android.'
    );
  });

  test('le shell précaché ne référence que des ressources existantes, sans API ni page HTML hormis le repli hors ligne', () => {
    const match = serviceWorker.match(/const SHELL_FILES = \[([\s\S]*?)\];/);
    assert.ok(match, 'Le service worker doit déclarer SHELL_FILES.');
    const shellFiles = Array.from(match[1].matchAll(/['"]([^'"]+)['"]/g), item => item[1]);
    assert.ok(shellFiles.length > 0, 'Le shell doit contenir des ressources statiques.');

    for (const resource of shellFiles) {
      assert.ok(resource.startsWith('/') && !resource.startsWith('//'),
        'Chaque ressource du shell doit être une URL locale absolue : ' + resource);
      if (/\.html?(?:[?#]|$)/i.test(resource)) {
        assert.equal(resource, '/offline.html', 'Seule la page de repli hors ligne peut être précachée dans le shell : ' + resource);
      }
      assert.ok(!resource.startsWith('/api/'),
        'Les données API ne doivent jamais être précachées : ' + resource);
      publicFile(resource.slice(1));
    }

    for (const required of [
      '/css/style.css',
      '/css/workspace-polish.css',
      '/fonts/geist/geist-latin.woff2',
      '/fonts/geist/geist-mono-latin.woff2',
      '/js/api.js',
      '/js/api-url.js',
      '/js/sidebar.js',
      '/js/workspace-views.js',
      '/js/icons.js',
      '/js/theme.js',
      '/js/tooltip.js',
      '/js/pwa.js',
      '/js/pages/offline-settings.js',
      '/manifest.json',
      '/offline.html',
      '/images/icon-192.png',
      '/images/icon-512.png',
      '/images/icon-maskable-512.png',
      '/images/sunupilot-mark.svg'
    ]) {
      assert.ok(shellFiles.includes(required), 'Ressource de marque ou shell absente du cache : ' + required);
    }
  });

  test('tous les scripts et styles chargés par les pages sont disponibles hors ligne', () => {
    const match = serviceWorker.match(/const SHELL_FILES = \[([\s\S]*?)\];/);
    const shellFiles = new Set(Array.from(match[1].matchAll(/['"]([^'"]+)['"]/g), item => item[1]));
    const used = new Set();
    for (const file of fs.readdirSync(PUBLIC_DIR).filter(name => name.endsWith('.html'))) {
      const html = fs.readFileSync(path.join(PUBLIC_DIR, file), 'utf8');
      for (const ref of html.matchAll(/(?:src|href)="((?:js|css)\/[^"?#]+)/g)) used.add('/' + ref[1]);
    }
    // admin.js / admin.css ne servent qu'au centre administrateur de la plateforme, jamais hors ligne.
    const adminOnly = new Set(['/js/admin.js', '/js/admin-abonnements.js', '/css/admin.css', '/js/google-auth.js', '/js/visitor-analytics.js']);
    const missing = [...used].filter(resource => !shellFiles.has(resource) && !adminOnly.has(resource));
    assert.deepEqual(missing, [], 'Ressources utilisées par les pages mais absentes du shell hors ligne : ' + missing.join(', '));
  });

  test('le service worker ne touche ni aux API, ni aux requêtes non GET, ni aux autres origines', async () => {
    assert.match(serviceWorker, /const CACHE_NAME = ['"]sunupilot-shell-v\d+['"]/);
    assert.match(serviceWorker, /self\.skipWaiting\(\)/);
    assert.match(serviceWorker, /self\.clients\.claim\(\)/);
    assert.match(serviceWorker, /!KNOWN_CACHES\.includes\(k\)/, 'L’activation doit purger les anciennes versions du cache.');

    const sw = loadServiceWorker();
    assert.equal(await sw.dispatchFetch('/api/clients'), null, '/api ne doit jamais être intercepté');
    assert.equal(await sw.dispatchFetch('/api/factures?page=2'), null);
    assert.equal(await sw.dispatchFetch('/factures.html', { method: 'POST', ...navigationOptions }), null);
    assert.equal(await sw.dispatchFetch('https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.min.js'), null);
    assert.equal(await sw.dispatchFetch('/robots.txt'), null, 'une ressource hors shell et hors dossiers statiques n’est pas interceptée');
  });

  test('page visitée : réseau d’abord, copie conservée pour le mode hors ligne', async () => {
    const fresh = basicOk('fraîche');
    const sw = loadServiceWorker({ fetchImpl: async () => fresh });
    const response = await sw.dispatchFetch('/factures.html?page=2', navigationOptions);
    assert.equal(response, fresh);
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual(sw.puts.map(put => [put.cache, put.request]), [[PAGES_CACHE, '/factures.html']]);
  });

  test('une navigation paramétrée ne persiste jamais sa query string dans le cache de pages', async () => {
    const fresh = basicOk('réinitialisation');
    const sw = loadServiceWorker({ fetchImpl: async () => fresh });
    assert.equal(await sw.dispatchFetch('/reinitialiser-mot-de-passe.html?token=abc123', navigationOptions), fresh);
    await new Promise(resolve => setTimeout(resolve, 5));

    assert.deepEqual(
      sw.puts.map(put => [put.cache, put.request]),
      [[PAGES_CACHE, '/reinitialiser-mot-de-passe.html']],
      'seule la page de base doit être enregistrée, sans query string'
    );
    for (const put of sw.puts) {
      assert.ok(!put.request.includes('?'), 'aucune query string ne doit être mise en cache : ' + put.request);
      assert.ok(!put.request.includes('token'), 'aucun jeton ne doit être mis en cache : ' + put.request);
    }

    // La page de base en cache continue de servir les visites paramétrées hors ligne (ignoreSearch).
    const offline = loadServiceWorker({
      stored: { '/reinitialiser-mot-de-passe.html': fresh },
      fetchImpl: async () => { throw new TypeError('Failed to fetch'); }
    });
    assert.equal(await offline.dispatchFetch('/reinitialiser-mot-de-passe.html?token=abc123', navigationOptions), fresh);
  });

  test('réseau coupé : la dernière copie de la page est servie', async () => {
    const copy = basicOk('copie');
    const sw = loadServiceWorker({
      stored: { '/factures.html': copy },
      fetchImpl: async () => { throw new TypeError('Failed to fetch'); }
    });
    assert.equal(await sw.dispatchFetch('/factures.html', navigationOptions), copy);
  });

  test('une page à paramètres (facture-detail.html?id=12) retombe sur la page de base en cache', async () => {
    const copy = basicOk('détail');
    const sw = loadServiceWorker({
      stored: { '/facture-detail.html': copy },
      fetchImpl: async () => { throw new TypeError('Failed to fetch'); }
    });
    assert.equal(await sw.dispatchFetch('/facture-detail.html?id=12', navigationOptions), copy);
  });

  test('page jamais visitée et réseau coupé : la page de repli hors ligne est affichée', async () => {
    const fallback = basicOk('repli');
    const sw = loadServiceWorker({
      stored: { '/offline.html': fallback },
      fetchImpl: async () => { throw new TypeError('Failed to fetch'); }
    });
    assert.equal(await sw.dispatchFetch('/rapports.html', navigationOptions), fallback);
  });

  test('serveur en panne (502/503/504) : la copie en cache est préférée ; sans copie, l’erreur du serveur est rendue telle quelle', async () => {
    const copy = basicOk('copie');
    for (const status of [502, 503, 504]) {
      const down = { status, type: 'basic', redirected: false, clone() { return this; } };
      const withCopy = loadServiceWorker({ stored: { '/dashboard.html': copy }, fetchImpl: async () => down });
      assert.equal(await withCopy.dispatchFetch('/dashboard.html', navigationOptions), copy, 'statut ' + status);
      const withoutCopy = loadServiceWorker({ fetchImpl: async () => down });
      assert.equal(await withoutCopy.dispatchFetch('/dashboard.html', navigationOptions), down, 'statut ' + status);
      assert.equal(withoutCopy.puts.length, 0, 'une page d’erreur ne doit jamais être mise en cache');
    }
  });

  test('réseau qui ne répond plus : après le délai, la copie en cache est servie', async () => {
    const copy = basicOk('copie');
    const sw = loadServiceWorker({ stored: { '/clients.html': copy }, fetchImpl: () => new Promise(() => {}) });
    assert.equal(await sw.dispatchFetch('/clients.html', navigationOptions), copy);
  });

  test('les redirections (ex. vers la connexion) et réponses non standard ne sont jamais conservées comme page', async () => {
    const redirected = { status: 200, type: 'basic', redirected: true, clone() { return this; } };
    const sw = loadServiceWorker({ fetchImpl: async () => redirected });
    await sw.dispatchFetch('/dashboard.html', navigationOptions);
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(sw.puts.length, 0);
  });

  test('les pages métier préchargées incluent les paramètres et le cache de pages est versionné', () => {
    const match = serviceWorker.match(/const PAGES_TO_WARM = \[([\s\S]*?)\];/);
    assert.ok(match, 'Le service worker doit déclarer PAGES_TO_WARM.');
    const warmed = Array.from(match[1].matchAll(/['"]([^'"]+)['"]/g), (item) => item[1]);
    for (const page of [
      '/dashboard.html',
      '/factures.html',
      '/nouvelle-facture.html',
      '/devis.html',
      '/clients.html',
      '/produits.html',
      '/depenses.html',
      '/facture-detail.html',
      '/parametres.html'
    ]) {
      assert.ok(warmed.includes(page), 'Page métier absente du préchauffage : ' + page);
      publicFile(page.slice(1));
    }
    assert.match(serviceWorker, /const PAGES_CACHE = ['"]sunupilot-pages-v\d+['"]/);
    const version = Number((PAGES_CACHE.match(/-v(\d+)$/) || [])[1]);
    assert.ok(version >= 2, 'PAGES_CACHE doit être incrémenté quand le HTML préchargé change.');
  });

  test('les réponses non cacheables ne sont jamais enregistrées, y compris pour les statiques', async () => {
    const redirected = { status: 200, type: 'basic', redirected: true, clone() { return this; } };
    const stat = loadServiceWorker({ fetchImpl: async () => redirected });
    assert.equal(await stat.dispatchFetch('/js/theme.js'), redirected);
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(stat.puts.length, 0, 'une statique redirigée ne doit pas être mise en cache');

    const notFound = { status: 404, type: 'basic', redirected: false, clone() { return this; } };
    const missing = loadServiceWorker({ fetchImpl: async () => notFound });
    assert.equal(await missing.dispatchFetch('/js/theme.js'), notFound);
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(missing.puts.length, 0, 'une statique non 200 ne doit pas être mise en cache');

    const jsonError = {
      status: 200,
      type: 'basic',
      redirected: false,
      headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'application/json; charset=utf-8' : null) },
      clone() { return this; }
    };
    const json = loadServiceWorker({ fetchImpl: async () => jsonError });
    assert.equal(await json.dispatchFetch('/dashboard.html', navigationOptions), jsonError);
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(json.puts.length, 0, 'une réponse JSON ne doit pas être mise en cache comme page');
  });

  test('ressource statique : réponse immédiate depuis le cache, rafraîchie en arrière-plan', async () => {
    const cachedScript = { status: 200, type: 'basic', label: 'ancien', clone() { return this; } };
    const freshScript = { status: 200, type: 'basic', label: 'nouveau', clone() { return this; } };
    const sw = loadServiceWorker({ stored: { '/js/theme.js': cachedScript }, fetchImpl: async () => freshScript });
    assert.equal(await sw.dispatchFetch('/js/theme.js'), cachedScript);
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual(sw.puts.map(put => [put.cache, put.request]), [[CACHE_NAME, 'https://app.example.com/js/theme.js']]);
  });

  test('une ressource statique paramétrée ne persiste jamais sa query string dans le cache shell', async () => {
    const fresh = basicOk('script');
    const sw = loadServiceWorker({ fetchImpl: async () => fresh });
    assert.equal(await sw.dispatchFetch('/js/theme.js?token=abc123'), fresh);
    await new Promise(resolve => setTimeout(resolve, 5));

    assert.equal(sw.events.includes('caches.open:' + CACHE_NAME), true, 'le cache shell doit être utilisé');
    assert.deepEqual(
      sw.puts.map(put => [put.cache, put.request]),
      [[CACHE_NAME, 'https://app.example.com/js/theme.js']],
      'seule l’URL sans query doit être enregistrée'
    );
    assert.equal(sw.puts[0].response, fresh, 'la réponse réseau doit être servie');
    for (const put of sw.puts) {
      assert.ok(!put.request.includes('?'), 'aucune query string ne doit être mise en cache : ' + put.request);
      assert.ok(!put.request.includes('token'), 'aucun jeton ne doit être mis en cache : ' + put.request);
    }

    // La clé sans query retrouve la copie en cache pour une requête statique paramétrée.
    const cachedScript = basicOk('copie');
    const hit = loadServiceWorker({
      stored: { '/js/theme.js': cachedScript },
      fetchImpl: async () => { throw new TypeError('Failed to fetch'); }
    });
    assert.equal(await hit.dispatchFetch('/js/theme.js?token=abc123'), cachedScript);
  });

  test('l’installation attend le précache complet avant de prendre le contrôle', async () => {
    let precacheCompleted = false;
    const harness = loadServiceWorker({
      onAddAll: async (files) => {
        assert.ok(files.includes('/js/pwa.js'));
        assert.ok(files.includes('/offline.html'));
        await Promise.resolve();
        precacheCompleted = true;
      },
      onSkipWaiting: async () => {
        assert.equal(precacheCompleted, true,
          'skipWaiting ne doit être appelé qu’après le précache complet.');
      }
    });
    let installPromise;
    harness.handlers.get('install')({ waitUntil(promise) { installPromise = promise; } });

    await installPromise;

    assert.deepEqual(harness.events, [
      'caches.open:' + CACHE_NAME,
      'cache.addAll',
      'caches.open:' + PAGES_CACHE,
      'skipWaiting'
    ]);
  });

  test('un échec du précache du shell fait échouer l’installation sans activer le service worker', async () => {
    const precacheError = new Error('précache incomplet');
    let skipWaitingCalled = false;
    const harness = loadServiceWorker({
      onAddAll: async () => { throw precacheError; },
      onSkipWaiting: async () => { skipWaitingCalled = true; }
    });
    let installPromise;
    harness.handlers.get('install')({ waitUntil(promise) { installPromise = promise; } });

    await assert.rejects(installPromise, precacheError);
    assert.equal(skipWaitingCalled, false);
    assert.ok(!harness.events.includes('skipWaiting'));
  });

  test('un échec du préchargement des pages métier n’empêche pas l’installation', async () => {
    const harness = loadServiceWorker({ fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
    let installPromise;
    harness.handlers.get('install')({ waitUntil(promise) { installPromise = promise; } });
    await installPromise;
    assert.ok(harness.events.includes('skipWaiting'));
  });

  test('un échec d’écriture d’une page préchargée n’empêche pas l’installation ni les autres pages', async () => {
    const harness = loadServiceWorker({
      fetchImpl: async (url) => basicOk(String(url)),
      onPut: async (request) => {
        if (request === '/dashboard.html') throw new Error('quota');
      }
    });
    let installPromise;
    harness.handlers.get('install')({ waitUntil(promise) { installPromise = promise; } });
    await installPromise;
    assert.ok(harness.events.includes('skipWaiting'));
    const warmed = harness.puts.map((entry) => entry.request);
    assert.ok(warmed.includes('/parametres.html'));
    assert.ok(warmed.includes('/factures.html'));
  });

  test('un échec de cache.put en navigation ou en statique ne bloque pas la réponse réseau', async () => {
    const freshPage = basicOk('fraîche');
    const nav = loadServiceWorker({
      fetchImpl: async () => freshPage,
      onPut: async () => { throw new Error('QuotaExceededError'); }
    });
    assert.equal(await nav.dispatchFetch('/factures.html', navigationOptions), freshPage);
    await new Promise(resolve => setTimeout(resolve, 5));

    const freshScript = basicOk('script');
    const stat = loadServiceWorker({
      fetchImpl: async () => freshScript,
      onPut: async () => { throw new Error('QuotaExceededError'); }
    });
    assert.equal(await stat.dispatchFetch('/js/theme.js'), freshScript);
    await new Promise(resolve => setTimeout(resolve, 5));
  });

  test('l’activation purge les anciens caches, garde le shell et les pages courants, puis prend le contrôle', async () => {
    const deletedCaches = [];
    let claimCompleted = false;
    const anciensCaches = ['old-cache', 'sunupilot-shell-v4', 'sunupilot-shell-v8', 'sunupilot-shell-v9', 'sunupilot-shell-v10'];
    const harness = loadServiceWorker({
      cacheNames: [...anciensCaches, CACHE_NAME, PAGES_CACHE],
      onDelete: async (name) => {
        deletedCaches.push(name);
        await Promise.resolve();
      },
      onClaim: async () => {
        await Promise.resolve();
        claimCompleted = true;
      }
    });
    let activatePromise;
    harness.handlers.get('activate')({ waitUntil(promise) { activatePromise = promise; } });

    await activatePromise;

    assert.deepEqual(deletedCaches, anciensCaches.filter(name => name !== CACHE_NAME));
    assert.equal(claimCompleted, true);
  });

  test('la page de repli hors ligne existe, rassure l’utilisateur et propose de réessayer', () => {
    const html = fs.readFileSync(publicFile('offline.html'), 'utf8');
    assert.match(html, /<html lang="fr">/);
    assert.match(html, /hors ligne/i);
    assert.match(html, /id="retry"/);
    assert.match(html, /href="\/dashboard\.html"/);
    assert.match(html, /viewport-fit=cover/);
    assert.match(html, /href="css\/offline\.css"/);
    assert.match(html, /<script src="js\/pages\/offline-theme\.js"><\/script>/);
    assert.doesNotMatch(html, /user-scalable=no|maximum-scale/);
    assert.doesNotMatch(html, /<style\b/i, 'Les styles de la page de repli restent externalisés.');
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/i,
      'Aucun script inline dans la page de repli.');
  });

  test('le script gère l’installation native et enregistre le service worker sans bloquer la page', () => {
    assert.match(pwaScript, /navigator\.serviceWorker\.register\(['"]\/sw\.js['"]\)/);
    assert.match(pwaScript, /\.catch\(\(\) => \{\}\)/);
    assert.match(pwaScript, /beforeinstallprompt/);
    assert.match(pwaScript, /e\.preventDefault\(\)/);
    assert.match(pwaScript, /deferredInstallPrompt\.prompt\(\)/);
    assert.match(pwaScript, /await deferredInstallPrompt\.userChoice/);
    assert.match(pwaScript, /appinstalled/);
  });
});
