// v12 : ajout de decimal-input.js au shell (saisie décimale des factures). v11 : mode hors ligne — pages HTML disponibles sans réseau et tous les scripts/styles du shell.
// Incrémenter cette version à chaque déploiement qui modifie un fichier du SHELL_FILES :
// les navigateurs récupèrent sw.js sans cache (Cache-Control: no-cache), installent le
// nouveau cache puis suppriment les anciens à l'activation. Sans bump, un téléphone peut
// continuer à servir l'ancien CSS/JS pendant des jours (stale-while-revalidate).
const CACHE_NAME = 'sunupilot-shell-v12';
const PAGES_CACHE = 'sunupilot-pages-v1';
const KNOWN_CACHES = [CACHE_NAME, PAGES_CACHE];
const OFFLINE_FALLBACK = '/offline.html';

// Au-delà de ce délai, une page déjà visitée est servie depuis le cache plutôt que d'attendre
// un réseau qui ne répond plus (connexion très faible, serveur qui ne répond pas).
const NAVIGATION_TIMEOUT_MS = 6000;

// Fichiers statiques de l'interface. L'installation échoue si l'un d'eux manque.
// Les données API ne sont jamais mises en cache ici : elles sont gérées par js/api.js.
const SHELL_FILES = [
  '/css/style.css',
  '/css/workspace-polish.css',
  '/css/enterprise-workspace.css',
  '/js/api.js',
  '/js/sidebar.js',
  '/js/icons.js',
  '/js/theme.js',
  '/js/tooltip.js',
  '/js/workspace-modals.js',
  '/js/chart-loader.js',
  '/js/facture-templates.js',
  '/js/whatsapp-share.js',
  '/js/billing-ui.js',
  '/js/info-page-navigation.js',
  '/js/auth-slider.js',
  '/js/pwa.js',
  '/js/decimal-input.js',
  '/js/landing-slider.js',
  '/manifest.json',
  '/images/icon-192.png',
  '/images/icon-512.png',
  '/images/icon-maskable-512.png',
  '/images/sunupilot-mark.svg',
  '/offline.html'
];

// Pages métier préchargées « au mieux » : un échec n'empêche pas l'installation (contrairement au
// shell), la page sera alors mise en cache à sa première visite.
const PAGES_TO_WARM = [
  '/dashboard.html',
  '/factures.html',
  '/nouvelle-facture.html',
  '/devis.html',
  '/clients.html',
  '/produits.html',
  '/depenses.html',
  '/facture-detail.html'
];

const STATIC_PREFIXES = ['/css/', '/js/', '/images/'];

self.addEventListener('install', (event) => {
  // Le shell doit être complet : mieux vaut conserver l'ancien service worker actif que d'activer
  // silencieusement un cache incomplet.
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_FILES))
      .then(() => warmPages())
      .then(() => self.skipWaiting())
  );
});

function warmPages() {
  return caches.open(PAGES_CACHE).then((cache) =>
    Promise.all(PAGES_TO_WARM.map((page) =>
      fetch(page, { credentials: 'same-origin', cache: 'no-cache' })
        .then((response) => (isCacheableDocument(response) ? cache.put(page, response) : undefined))
        .catch(() => {})
    ))
  );
}

self.addEventListener('activate', (event) => {
  // Attendre à la fois le nettoyage des anciens caches et la prise de contrôle des clients.
  event.waitUntil(
    Promise.all([
      caches.keys().then((keys) =>
        Promise.all(keys.filter((k) => !KNOWN_CACHES.includes(k)).map((k) => caches.delete(k)))
      ),
      self.clients.claim()
    ])
  );
});

// Une page n'est conservée que si le serveur l'a réellement servie (pas de redirection vers la
// connexion, pas d'erreur 4xx/5xx de proxy).
function isCacheableDocument(response) {
  return Boolean(response) && response.status === 200 && !response.redirected && response.type === 'basic';
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); }
    );
  });
}

function isNavigation(request) {
  return request.mode === 'navigate' ||
    (request.headers.get('accept') || '').includes('text/html');
}

// Pages HTML : réseau d'abord (une page à jour porte la bonne politique de sécurité), cache en
// secours quand le réseau ou le serveur est en panne. Une page ancienne n'est donc servie que
// lorsqu'aucune version fraîche n'est joignable.
async function handleNavigation(request) {
  const cache = await caches.open(PAGES_CACHE);
  const cached = (await cache.match(request)) || (await cache.match(request, { ignoreSearch: true }));

  const network = fetch(request).then((response) => {
    if (isCacheableDocument(response)) {
      cache.put(new URL(request.url).pathname + new URL(request.url).search, response.clone());
    }
    return response;
  });

  try {
    const response = await (cached ? withTimeout(network, NAVIGATION_TIMEOUT_MS) : network);
    // 502/503/504 : le serveur est tombé derrière son proxy → on préfère la page en cache.
    if (response.status >= 500 && cached) return cached;
    return response;
  } catch (_) {
    // Réseau coupé, délai dépassé : la requête réseau continue en arrière-plan et rafraîchira le cache.
    network.catch(() => {});
    if (cached) return cached;
    const fallback = await caches.match(OFFLINE_FALLBACK);
    if (fallback) return fallback;
    return new Response('Hors ligne', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
}

// Ressources statiques : réponse immédiate depuis le cache, rafraîchie en arrière-plan.
async function handleStatic(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  const network = fetch(request).then((response) => {
    if (response && response.status === 200) cache.put(request, response.clone());
    return response;
  });
  if (cached) {
    network.catch(() => {});
    return cached;
  }
  return network;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  // Seules les requêtes GET sont mises en cache.
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // Ne jamais intercepter l'API ni les ressources d'autres origines : les données sont gérées par
  // js/api.js (cache de lecture + file d'attente), les bibliothèques externes par le navigateur.
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  if (isNavigation(request)) {
    event.respondWith(handleNavigation(request));
    return;
  }

  if (SHELL_FILES.includes(url.pathname) || STATIC_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) {
    event.respondWith(handleStatic(request));
  }
});
