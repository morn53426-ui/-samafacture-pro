// v37 : panneau « Mode hors ligne et stockage » dans les paramètres (js/pages/offline-settings.js)
//   et vue Paramètres associée (js/workspace-views.js).
// v28 : file d'attente, préchargement et repli dépenses hors ligne fiabilisés (public/js/api.js).
// v25 : polices Geist et barre latérale réunies avec les soldes, avoirs et instantanés de main.
// (branche UI, v23) : polices Geist et Geist Mono auto-hébergées (fin de la dépendance Google Fonts,
//   graisses normalisées 400/500/600/700 pour un rendu écran, PWA et PDF cohérent).
// (branche UI, v22) : barre latérale épurée (icônes sans fond, boutons et libellés sans animation,
//   thème sombre restauré par jetons --sf-sb-*).
// (branche UI, v21) : barre latérale blanche professionnelle (thème clair, rail et tiroir mobile).
// v24 : fusion des soldes avec avoirs et des instantanés de factures.
// v23 : résolveur d’URL API partagé pour le portail client et le retour de paiement.
// v22 : correction des styles inline de la vérification publique et synthèse des avoirs. synthèse TTC des avoirs et du solde client ajoutée aux PDF et impressions.
// v20 : statuts d'avoirs cohérents sur les PDF/factures, portail client, relevés et rapports.
// v19 : soldes factures corrigés par les avoirs validés (créances, vérification publique et portail).
// v20 : retrait des signes visuels de produit IA (libellés, icônes, avatars et styles).
// v19 : résolveur d’URL API partagé pour les pages portail client et retour de paiement.
// v19 : détail de la TVA par taux réconcilié avec le total de la facture.
// v18 : total hors ligne avec remise, devise par document dans les listes.
// v17 : centre de sécurité (alertes et investigations) dans l'espace professionnel.
// v16 : styles propres aux pages externalisés (CSP style-src, P0-4 phase 1).
// v15 : téléchargements authentifiés centralisés (Api.download dans js/api.js + pages).
// v14 : scripts de page externalisés (CSP sans unsafe-inline) + ui-actions.js.
// Incrémenter cette version à chaque déploiement qui modifie un fichier du SHELL_FILES :
// les navigateurs récupèrent sw.js sans cache (Cache-Control: no-cache), installent le
// nouveau cache puis suppriment les anciens à l'activation. Sans bump, un téléphone peut
// continuer à servir l'ancien CSS/JS pendant des jours (stale-while-revalidate).
const CACHE_NAME = 'sunupilot-shell-v42';

// Versionné séparément du shell : tout changement du HTML préchargé (PAGES_TO_WARM) ou de la
// stratégie de navigation doit incrémenter cette version pour purger l'ancien cache à l'activation.
const PAGES_CACHE = 'sunupilot-pages-v4';
const KNOWN_CACHES = [CACHE_NAME, PAGES_CACHE];
const OFFLINE_FALLBACK = '/offline.html';

// Au-delà de ce délai, une page déjà visitée est servie depuis le cache plutôt que d'attendre
// un réseau qui ne répond plus (connexion très faible, serveur qui ne répond pas).
const NAVIGATION_TIMEOUT_MS = 6000;

// Fichiers statiques de l'interface. L'installation échoue si l'un d'eux manque.
// Les données API ne sont jamais mises en cache ici : elles sont gérées par js/api.js.
const SHELL_FILES = [
  '/css/style.css',
  '/css/abonnement-promo.css',
  '/fonts/geist/geist-latin.woff2',
  '/fonts/geist/geist-latin-ext.woff2',
  '/fonts/geist/geist-mono-latin.woff2',
  '/fonts/geist/geist-mono-latin-ext.woff2',
  '/css/workspace-polish.css',
  '/css/enterprise-workspace.css',
  '/css/assistant-ia.css',
  '/css/auth-slider.css',
  '/css/automatisations.css',
  '/css/consulter.css',
  '/css/crm.css',
  '/css/facture-detail.css',
  '/css/facture-ia.css',
  '/css/groupe-entreprise.css',
  '/css/invitation.css',
  '/css/login.css',
  '/css/offline.css',
  '/css/paiement.css',
  '/css/parametres.css',
  '/css/portail-client.css',
  '/css/verifier.css',
  '/js/api.js',
  '/js/api-url.js',
  '/js/ui-actions.js',
  '/js/sidebar.js',
  '/js/workspace-views.js',
  '/js/icons.js',
  '/js/theme.js',
  '/js/tooltip.js',
  '/js/workspace-modals.js',
  '/js/chart-loader.js',
  '/js/vendor/chart.umd.min.js',
  '/js/vendor/socket.io.min.js',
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
  '/offline.html',
  '/js/pages/abonnement-retour.js',
  '/js/pages/abonnement.js',
  '/js/pages/achats.js',
  '/js/pages/aide.js',
  '/js/pages/assistant-ia.js',
  '/js/pages/automatisations.js',
  '/js/pages/clients.js',
  '/js/pages/comptabilite.js',
  '/js/pages/consulter.js',
  '/js/pages/crm.js',
  '/js/pages/dashboard.js',
  '/js/pages/depenses.js',
  '/js/pages/devis.js',
  '/js/pages/facture-detail.js',
  '/js/pages/facture-ia.js',
  '/js/pages/factures-recurrentes.js',
  '/js/pages/factures.js',
  '/js/pages/finances.js',
  '/js/pages/groupe-entreprise.js',
  '/js/pages/index.js',
  '/js/pages/internationalisation.js',
  '/js/pages/invitation.js',
  '/js/pages/login.js',
  '/js/pages/mot-de-passe-oublie.js',
  '/js/pages/nouvelle-facture.js',
  '/js/pages/offline-settings.js',
  '/js/pages/offline-theme.js',
  '/js/pages/offline.js',
  '/js/pages/paiement-retour.js',
  '/js/pages/paiement.js',
  '/js/pages/paiements-professionnels.js',
  '/js/pages/parametres.js',
  '/js/pages/portail-client.js',
  '/js/pages/produits.js',
  '/js/pages/professionnel.js',
  '/js/pages/rapports.js',
  '/js/pages/register.js',
  '/js/pages/reinitialiser-mot-de-passe.js',
  '/js/pages/support.js',
  '/js/pages/verifier-email.js',
  '/js/pages/verifier.js'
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
  '/facture-detail.html',
  '/parametres.html'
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
        .then((response) => (isCacheableDocument(response) ? safeCachePut(cache, page, response) : undefined))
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
// connexion, pas d'erreur 4xx/5xx de proxy ni de réponse JSON d'erreur).
function isCacheableDocument(response) {
  if (!response || response.status !== 200 || response.redirected || response.type !== 'basic') {
    return false;
  }
  const headers = response.headers;
  const contentType = headers && typeof headers.get === 'function'
    ? String(headers.get('content-type') || '').toLowerCase()
    : '';
  return !contentType.includes('application/json');
}

// Écriture de cache « au mieux » : un quota dépassé ou une erreur de Cache Storage ne doit
// jamais empêcher l'installation, la navigation ou le service d'une ressource.
function safeCachePut(cache, request, response) {
  try {
    return Promise.resolve(cache.put(request, response)).catch(() => {});
  } catch (_) {
    return Promise.resolve();
  }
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
      // Jamais de query string dans la clé de cache : une URL de réinitialisation ou de
      // vérification contient des jetons secrets qui ne doivent pas persister sur l'appareil.
      // La page de base suffit, `cache.match(request, { ignoreSearch: true })` ci-dessus
      // retrouve la copie pour les visites paramétrées.
      const url = new URL(request.url);
      safeCachePut(cache, url.pathname, response.clone());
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
// La query string n'est jamais persistée dans le cache shell (clé = origine + chemin seul).
async function handleStatic(request) {
  const cache = await caches.open(CACHE_NAME);
  const url = new URL(request.url);
  const cacheKey = url.origin + url.pathname;
  const cached = await cache.match(cacheKey);
  const network = fetch(request).then((response) => {
    if (isCacheableDocument(response)) safeCachePut(cache, cacheKey, response.clone());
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
