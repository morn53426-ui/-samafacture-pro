'use strict';

// Tests de l'interface du mode hors ligne SUNUPILOT :
// - panneau « Mode hors ligne et stockage » de parametres.html (script exécuté dans un DOM simulé) ;
// - bandeau `.offline-bar` de public/js/api.js (états, détail, actions, focus, reduced-motion) ;
// - intégration des actifs et du service worker ;
// - purge ciblée des copies de lecture sans impact sur la file, les correspondances ni un autre compte.
// Les contrôles visuels réels (320 px, zoom 200 %, lecteur d'écran, téléphone physique) restent
// des recettes manuelles : ces tests ne les remplacent pas.

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { createHarness, jsonResponse, networkError, tick } = require('./helpers/offline-harness');
const { createDocumentStub } = require('./helpers/dom-stub');

const PUBLIC_DIR = path.resolve(__dirname, '../../public');
const settingsSource = fs.readFileSync(path.join(PUBLIC_DIR, 'js/pages/offline-settings.js'), 'utf8');
const parametresHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'parametres.html'), 'utf8');
const parametresCss = fs.readFileSync(path.join(PUBLIC_DIR, 'css/parametres.css'), 'utf8');
const workspaceViewsSource = fs.readFileSync(path.join(PUBLIC_DIR, 'js/workspace-views.js'), 'utf8');
const serviceWorker = fs.readFileSync(path.join(PUBLIC_DIR, 'sw.js'), 'utf8');

const PANEL_IDS = [
  'offline-settings-panel',
  'offline-storage-availability',
  'offline-storage-usage',
  'offline-storage-quota',
  'offline-storage-reads',
  'offline-storage-queue',
  'offline-storage-last-prefetch',
  'offline-prefetch-empty',
  'offline-prefetch-companies',
  'offline-settings-refresh',
  'offline-settings-purge',
  'offline-settings-status'
];

async function waitFor(check, timeout = 1500) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (check()) return;
    await tick(10);
  }
  assert.ok(check(), 'condition non satisfaite dans le délai imparti');
}

function buildPanelDom() {
  const doc = createDocumentStub({ readyState: 'loading' });
  const section = doc.createElement('section');
  section.id = 'offline-settings-panel';
  doc.body.appendChild(section);
  const definitions = [
    ['dd', 'offline-storage-availability'],
    ['dd', 'offline-storage-usage'],
    ['dd', 'offline-storage-quota'],
    ['dd', 'offline-storage-reads'],
    ['dd', 'offline-storage-queue'],
    ['dd', 'offline-storage-last-prefetch'],
    ['p', 'offline-prefetch-empty'],
    ['ul', 'offline-prefetch-companies'],
    ['button', 'offline-settings-refresh'],
    ['button', 'offline-settings-purge'],
    ['p', 'offline-settings-status']
  ];
  for (const [tag, id] of definitions) {
    const element = doc.createElement(tag);
    element.id = id;
    section.appendChild(element);
  }
  return doc;
}

function createPanelHarness(options = {}) {
  const doc = buildPanelDom();
  const calls = { getStorageStats: 0, getPrefetchState: 0, clearReadCacheFor: [], clearReadCache: 0 };
  const confirmCalls = [];
  let confirmAnswer = options.confirm === undefined ? true : options.confirm;
  const statsState = {
    value: options.stats === undefined
      ? {
        available: true, usage: 0, quota: null,
        readCount: 0, readBytes: 0, queuePending: 0, queueFailed: 0, lastPrefetchAt: null
      }
      : options.stats
  };
  const prefetchState = { value: options.prefetch === undefined ? null : options.prefetch };
  const windowStub = {
    confirm(message) {
      confirmCalls.push(message);
      return confirmAnswer;
    }
  };
  const offlineApi = options.offline === false ? null : {
    async getStorageStats() {
      calls.getStorageStats += 1;
      if (options.statsError) throw new Error('IndexedDB inaccessible');
      const value = statsState.value;
      return typeof value === 'function' ? value() : value;
    },
    async getPrefetchState() {
      calls.getPrefetchState += 1;
      return prefetchState.value;
    },
    async clearReadCacheFor(...args) {
      calls.clearReadCacheFor.push(args);
      if (options.purgeError) throw new Error('purge impossible');
      if (typeof options.onPurge === 'function') return options.onPurge(...args);
      return options.purgeResult === undefined ? 0 : options.purgeResult;
    },
    async clearReadCache() {
      calls.clearReadCache += 1;
      throw new Error('clearReadCache ne doit jamais être appelé par le panneau');
    }
  };
  const contextObj = { window: windowStub, document: doc, console };
  if (offlineApi) contextObj.Offline = offlineApi;
  const context = vm.createContext(contextObj);
  vm.runInContext(settingsSource + '\n;this.__offlineSettings = window.OfflineSettings;', context, {
    filename: 'public/js/pages/offline-settings.js'
  });
  return {
    doc,
    context,
    settings: context.__offlineSettings,
    calls,
    confirmCalls,
    statsState,
    prefetchState,
    setConfirm(value) { confirmAnswer = value; }
  };
}

describe('Mode hors ligne — actifs et intégration des paramètres', () => {
  test('parametres.html expose une entrée « Hors ligne » et un panneau accessible sans script ni style inline', () => {
    const nav = parametresHtml.match(/<nav class="workspace-section-nav settings-section-nav"[^>]*>([\s\S]*?)<\/nav>/);
    assert.ok(nav, 'La navigation des paramètres doit rester présente.');
    assert.match(nav[1], /data-settings-view-link="offline"[^>]*>Hors ligne</);
    assert.match(nav[1], /href="parametres\.html\?view=offline"/);

    const start = parametresHtml.indexOf('id="settings-offline-title"');
    const end = parametresHtml.indexOf('id="settings-reset"');
    assert.ok(start > 0 && end > start, 'Le panneau hors ligne doit précéder la zone de réinitialisation.');
    const offlineHtml = parametresHtml.slice(start, end);

    assert.equal((offlineHtml.match(/data-settings-panel="offline"/g) || []).length, 2,
      'Le titre et la carte du panneau doivent tous deux porter la vue offline.');
    assert.match(offlineHtml, /aria-labelledby="settings-offline-title"/);
    assert.match(offlineHtml, /role="status"/);
    assert.match(offlineHtml, /aria-live="polite"/);
    for (const id of PANEL_IDS) {
      assert.ok(offlineHtml.includes('id="' + id + '"'), 'Le panneau doit contenir #' + id + '.');
    }
    assert.match(offlineHtml, /<dl class="offline-settings-stats">/);
    assert.match(offlineHtml, /<dt>[^<]+<\/dt>/);
    assert.doesNotMatch(offlineHtml, /<script\b/i, 'Aucun script inline dans le panneau.');
    assert.doesNotMatch(offlineHtml, /\sstyle\s*=/i, 'Aucun style inline dans le panneau.');
    assert.doesNotMatch(offlineHtml, /\son[a-z]+\s*=/i, 'Aucun gestionnaire d’événement inline.');

    assert.match(parametresHtml, /<script src="js\/pages\/offline-settings\.js"><\/script>/);
    assert.ok(parametresHtml.indexOf('js/pages/offline-settings.js') < parametresHtml.indexOf('js/pages/parametres.js'),
      'Le script du panneau est chargé avant la logique générale de la page.');
  });

  test('le moteur de vues connaît la destination offline et masque le formulaire unique comme pour Abonnement', () => {
    assert.ok(workspaceViewsSource.includes('offline:[Mode hors ligne et stockage'.replace('[Mode', "['Mode")),
      'La vue offline doit être déclarée avec un titre.');
    assert.match(workspaceViewsSource, /formCard\.hidden=view==='subscription'\|\|view==='reset'\|\|view==='offline'/);
    assert.ok(workspaceViewsSource.includes('if(nav)nav.hidden=false;'));
  });

  test('les styles du panneau réutilisent les tokens existants, restent lisibles à 320 px et ne masquent jamais le zoom', () => {
    const marker = parametresCss.indexOf('/* Panneau « Mode hors ligne et stockage »');
    assert.ok(marker >= 0, 'Le bloc CSS du panneau doit être présent.');
    const css = parametresCss.slice(marker);
    assert.match(css, /\.offline-settings-row\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*160px\)\s*minmax\(0,\s*1fr\)/);
    assert.match(css, /overflow-wrap:\s*anywhere/);
    assert.match(css, /\.offline-settings-actions\s+\.btn\s*\{[^}]*min-height:\s*44px/);
    assert.match(css, /@media\s*\(max-width:\s*560px\)[\s\S]*?\.offline-settings-row\s*\{[^}]*minmax\(0,\s*1fr\)/);
    assert.match(css, /@media\s*\(max-width:\s*560px\)[\s\S]*?\.offline-settings-actions\s*\{\s*flex-direction:\s*column/);
    assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, 'Le panneau ne doit pas introduire de nouvelle palette isolée.');
    assert.doesNotMatch(parametresHtml, /user-scalable=no|maximum-scale=1/, 'Le zoom utilisateur doit rester actif.');
  });

  test('le service worker précache le panneau, versionne le shell et les pages, et purge les anciens caches', () => {
    const shell = serviceWorker.match(/const SHELL_FILES = \[([\s\S]*?)\];/);
    assert.ok(shell, 'SHELL_FILES doit être déclaré.');
    assert.ok(shell[1].includes("'/js/pages/offline-settings.js'"), 'offline-settings.js doit être précaché.');
    const cacheVersion = serviceWorker.match(/const CACHE_NAME = ['"]sunupilot-shell-v(\d+)['"]/);
    assert.ok(cacheVersion, 'CACHE_NAME doit suivre le format sunupilot-shell-vN.');
    assert.ok(Number(cacheVersion[1]) >= 37, 'Le cache shell doit être incrémenté après ajout du script (v37 minimum).');
    const pagesVersion = serviceWorker.match(/const PAGES_CACHE = ['"]sunupilot-pages-v(\d+)['"]/);
    assert.ok(pagesVersion, 'PAGES_CACHE doit suivre le format sunupilot-pages-vN.');
    assert.ok(Number(pagesVersion[1]) >= 4, 'Le cache des pages doit être incrémenté après modification de parametres.html (v4 minimum).');
    assert.match(serviceWorker, /const KNOWN_CACHES = \[CACHE_NAME, PAGES_CACHE\];/);
    assert.match(serviceWorker, /!KNOWN_CACHES\.includes\(k\)/);
    assert.ok(shell[1].includes("'/js/workspace-views.js'"));
  });
});

describe('Mode hors ligne — panneau de stockage (DOM simulé)', () => {
  test('les formateurs restent lisibles sans inventer de valeurs', () => {
    const { settings } = createPanelHarness();
    assert.equal(settings.formatBytes(0), '0 o');
    assert.equal(settings.formatBytes(1024), '1 Ko');
    assert.match(settings.formatBytes(1536), /^1[.,]5\s?Ko$/);
    assert.match(settings.formatBytes(5 * 1024 * 1024), /^5\s?Mo$/);
    assert.equal(settings.formatBytes(null), 'non disponible');
    assert.equal(settings.formatBytes('inconnu'), 'non disponible');
    assert.equal(settings.formatDateTime(null), 'Jamais');
    assert.equal(settings.statusLabel('complete'), 'Terminé');
    assert.equal(settings.statusLabel('storage-full'), 'Stockage plein');
    assert.equal(settings.statusLabel('inattendu'), 'Inconnu');
  });

  test('Actualiser relit les statistiques réelles, affiche les sociétés sans injecter de HTML et notifie poliment', async () => {
    const lastAt = Date.UTC(2026, 11, 31, 10, 30);
    const { doc, settings, calls } = createPanelHarness({
      stats: {
        available: true,
        usage: 1536,
        quota: 5 * 1024 * 1024,
        readCount: 2,
        readBytes: 2048,
        queuePending: 1,
        queueFailed: 2,
        lastPrefetchAt: lastAt
      },
      prefetch: {
        status: 'partial',
        targets: [
          { id: '', nom: 'Mon espace personnel' },
          { id: '99', nom: 'Société Étoile <img src=x onerror=alert(1)>' }
        ],
        companies: {
          '': { status: 'complete', lastAt },
          '99': { status: 'partial', lastAt: null }
        }
      }
    });

    await settings.refresh();

    assert.equal(calls.getStorageStats, 1);
    assert.equal(calls.getPrefetchState, 1);
    assert.equal(doc.getElementById('offline-storage-availability').textContent, 'Disponible');
    assert.match(doc.getElementById('offline-storage-usage').textContent, /^1[.,]5\s?Ko$/);
    assert.match(doc.getElementById('offline-storage-quota').textContent, /^5\s?Mo$/);
    assert.match(doc.getElementById('offline-storage-reads').textContent, /2 copies/);
    assert.match(doc.getElementById('offline-storage-reads').textContent, /2\s?Ko/);
    assert.equal(doc.getElementById('offline-storage-queue').textContent, '1 en attente · 2 refusées');
    const prefetchText = doc.getElementById('offline-storage-last-prefetch').textContent;
    assert.ok(prefetchText.includes(settings.formatDateTime(lastAt)));
    assert.match(prefetchText, /Partiel/);
    assert.equal(doc.getElementById('offline-settings-status').textContent, 'Statistiques actualisées.');
    assert.equal(doc.getElementById('offline-prefetch-empty').hidden, true);

    const list = doc.getElementById('offline-prefetch-companies');
    assert.equal(list.children.length, 2);
    assert.match(list.children[0].textContent, /Mon espace personnel/);
    assert.match(list.children[0].textContent, /Terminé/);
    assert.ok(list.children[1].textContent.includes('Société Étoile <img src=x onerror=alert(1)>'),
      'Le nom de société doit rester du texte brut.');
    assert.match(list.children[1].textContent, /Partiel/);
    assert.equal(doc.innerHTMLWrites, 0, 'Le panneau ne doit jamais construire de HTML depuis des données.');
    assert.equal(doc.getElementById('offline-settings-refresh').disabled, false);
    assert.equal(doc.getElementById('offline-settings-purge').disabled, false);
  });

  test('un stockage indisponible ou absent est affiché « non disponible » sans inventer de zéro', async () => {
    const { doc, settings } = createPanelHarness({
      stats: {
        available: false, usage: 0, quota: null,
        readCount: 0, readBytes: 0, queuePending: 0, queueFailed: 0, lastPrefetchAt: null
      },
      prefetch: null
    });

    await settings.refresh();

    assert.equal(doc.getElementById('offline-storage-availability').textContent, 'Non disponible');
    for (const id of ['offline-storage-usage', 'offline-storage-quota', 'offline-storage-reads', 'offline-storage-queue']) {
      assert.equal(doc.getElementById(id).textContent, 'non disponible', id + ' ne doit pas afficher de faux zéro.');
    }
    assert.equal(doc.getElementById('offline-storage-last-prefetch').textContent, 'Jamais');
    assert.equal(doc.getElementById('offline-prefetch-empty').hidden, false);
    assert.match(doc.getElementById('offline-prefetch-empty').textContent, /non disponible/);
    assert.equal(doc.getElementById('offline-prefetch-companies').children.length, 0);
    assert.equal(doc.getElementById('offline-settings-status').textContent, 'Stockage local non disponible sur cet appareil.');

    const withoutOffline = createPanelHarness({ offline: false });
    await withoutOffline.settings.refresh();
    assert.equal(withoutOffline.doc.getElementById('offline-storage-availability').textContent, 'Non disponible');
    assert.equal(withoutOffline.doc.getElementById('offline-settings-status').textContent,
      'Stockage local non disponible sur cet appareil.');
  });

  test('un échec de lecture des statistiques est signalé et réactive les boutons', async () => {
    const { doc, settings } = createPanelHarness({ statsError: true });
    await settings.refresh();
    assert.equal(doc.getElementById('offline-storage-availability').textContent, 'Non disponible');
    assert.equal(doc.getElementById('offline-settings-status').textContent,
      'Statistiques locales indisponibles pour le moment.');
    assert.equal(doc.getElementById('offline-settings-refresh').disabled, false);
    assert.equal(doc.getElementById('offline-settings-purge').disabled, false);
  });

  test('les boutons sont désactivés pendant une actualisation puis réactivés', async () => {
    let resolveStats;
    const pendingStats = new Promise((resolve) => { resolveStats = resolve; });
    const { doc, settings, statsState } = createPanelHarness();
    statsState.value = () => pendingStats;

    const run = settings.refresh();
    assert.equal(doc.getElementById('offline-settings-refresh').disabled, true);
    assert.equal(doc.getElementById('offline-settings-purge').disabled, true);
    assert.equal(doc.getElementById('offline-settings-status').textContent, 'Actualisation des statistiques…');

    resolveStats({
      available: true, usage: 1024, quota: null,
      readCount: 0, readBytes: 0, queuePending: 0, queueFailed: 0, lastPrefetchAt: null
    });
    await run;
    assert.equal(doc.getElementById('offline-settings-refresh').disabled, false);
    assert.equal(doc.getElementById('offline-settings-purge').disabled, false);
  });

  test('Purger les copies de lecture demande confirmation et n’appelle que la purge ciblée', async () => {
    const { doc, settings, calls, confirmCalls, statsState, setConfirm } = createPanelHarness({
      stats: {
        available: true, usage: 4096, quota: 1024 * 1024,
        readCount: 3, readBytes: 4096, queuePending: 1, queueFailed: 1, lastPrefetchAt: null
      },
      purgeResult: 3
    });
    await settings.refresh();
    assert.equal(calls.getStorageStats, 1);

    setConfirm(false);
    await settings.purgeReadCache();
    assert.equal(confirmCalls.length, 1);
    assert.match(confirmCalls[0], /Purger les copies de lecture/);
    assert.match(confirmCalls[0], /saisies en attente et les autres comptes ne seront pas touchés/i);
    assert.equal(calls.clearReadCacheFor.length, 0, 'Une confirmation refusée ne doit rien purger.');
    assert.equal(calls.getStorageStats, 1);

    setConfirm(true);
    statsState.value = {
      available: true, usage: 2048, quota: 1024 * 1024,
      readCount: 0, readBytes: 0, queuePending: 1, queueFailed: 1, lastPrefetchAt: null
    };
    await settings.purgeReadCache();
    assert.equal(confirmCalls.length, 2);
    assert.equal(calls.clearReadCacheFor.length, 1);
    assert.deepEqual(calls.clearReadCacheFor[0], [],
      'La purge doit être limitée au compte courant, sans argument ni autre utilisateur.');
    assert.equal(calls.clearReadCache, 0, 'La purge globale (qui touche aussi les métadonnées) ne doit pas être appelée.');
    assert.equal(calls.getStorageStats, 2, 'L’affichage doit être actualisé après la purge.');
    assert.equal(doc.getElementById('offline-settings-status').textContent, '3 copies de lecture supprimées.');
    assert.match(doc.getElementById('offline-storage-reads').textContent, /0 copie/);
    assert.equal(doc.getElementById('offline-storage-queue').textContent, '1 en attente · 1 refusée');
    assert.equal(doc.getElementById('offline-settings-purge').disabled, false);
  });

  test('zéro copie ou purge en erreur donnent un retour clair sans bloquer le panneau', async () => {
    const zero = createPanelHarness({ purgeResult: 0 });
    await zero.settings.refresh();
    await zero.settings.purgeReadCache();
    assert.equal(zero.doc.getElementById('offline-settings-status').textContent, 'Aucune copie de lecture à purger.');

    const failing = createPanelHarness({ purgeError: true });
    await failing.settings.refresh();
    await failing.settings.purgeReadCache();
    assert.equal(failing.calls.clearReadCacheFor.length, 1);
    assert.equal(failing.calls.clearReadCache, 0);
    assert.equal(failing.doc.getElementById('offline-settings-status').textContent,
      'La purge des copies de lecture n’a pas pu être terminée.');
    assert.equal(failing.doc.getElementById('offline-settings-refresh').disabled, false);
    assert.equal(failing.doc.getElementById('offline-settings-purge').disabled, false);

    const unavailable = createPanelHarness({ offline: false });
    await unavailable.settings.refresh();
    await unavailable.settings.purgeReadCache();
    assert.equal(unavailable.doc.getElementById('offline-settings-status').textContent,
      'Purger les copies de lecture est indisponible pour le moment.');
  });

  test('init branche Actualiser et Purger ; seule la purge ciblée est joignable', async () => {
    const { doc, settings, calls, confirmCalls, setConfirm } = createPanelHarness();
    // readyState vaut « loading » dans le DOM simulé : l'initialisation est explicite, sans course.
    assert.equal(calls.getStorageStats, 0);
    settings.init();
    await waitFor(() => calls.getStorageStats === 1 && doc.getElementById('offline-settings-refresh').disabled === false);
    doc.getElementById('offline-settings-refresh').click();
    await waitFor(() => calls.getStorageStats === 2 && doc.getElementById('offline-settings-refresh').disabled === false);
    setConfirm(false);
    doc.getElementById('offline-settings-purge').click();
    await waitFor(() => confirmCalls.length === 1);
    assert.equal(calls.clearReadCache, 0);
  });
});

describe('Mode hors ligne — bandeau d’état (DOM simulé)', () => {
  test('en ligne sans file, aucun bandeau n’est rendu dans le DOM', async () => {
    const doc = createDocumentStub();
    const h = createHarness({ document: doc });
    await tick(40);
    assert.equal(doc.querySelector('.offline-bar'), null);
    assert.equal(doc.body.children.length, 0);
    h.Offline.markReachable(true);
    assert.equal(doc.querySelector('.offline-bar'), null);
  });

  test('hors ligne sans saisie : bandeau « Hors ligne » avec rôle de statut et actions masquées', async () => {
    const doc = createDocumentStub();
    const h = createHarness({ document: doc, online: false });
    await tick(40);
    const bar = doc.querySelector('.offline-bar');
    assert.ok(bar, 'Le bandeau doit être créé hors ligne.');
    assert.equal(bar.hidden, false);
    assert.equal(bar.getAttribute('role'), 'status');
    assert.equal(bar.getAttribute('aria-live'), 'polite');
    assert.equal(bar.tabIndex, 0);
    assert.match(bar.querySelector('.offline-bar-text').textContent, /^Hors ligne$/);
    assert.equal(bar.querySelector('[data-action="sync"]').hidden, true);
    assert.equal(bar.querySelector('[data-action="details"]').hidden, true);
    assert.equal(bar.querySelector('.offline-bar-list').hidden, true);
  });

  test('serveur injoignable avec copie de lecture : « données du » et état accessible', async () => {
    const doc = createDocumentStub();
    const h = createHarness({ document: doc });
    await tick(40);
    h.localStorage.setItem('sf_company_owner', '99');
    await h.Offline.cacheWrite('/clients', { clients: [{ id: 1, nom: 'Awa' }] });
    h.fetchImpl = networkError;

    await h.Api.get('/clients');

    const bar = doc.querySelector('.offline-bar');
    assert.ok(bar);
    const text = bar.querySelector('.offline-bar-text').textContent;
    assert.match(text, /Serveur injoignable/);
    assert.match(text, /données du/);
    assert.match(bar.getAttribute('aria-label'), /Serveur injoignable/);
    assert.equal(bar.querySelector('[data-action="sync"]').hidden, true);
    assert.equal(bar.querySelector('[data-action="details"]').hidden, true);
  });

  test('saisie en attente : détail, focus, libellé accessible et suppression confirmée', async () => {
    const doc = createDocumentStub();
    const h = createHarness({ document: doc, online: false });
    await tick(40);
    h.localStorage.setItem('sf_company_owner', '99');

    const result = await h.Api.post('/clients', { nom: 'Awa' });
    assert.equal(result.queued, true);
    await waitFor(() => doc.querySelector('.offline-bar-list')?.children.length === 1);

    const bar = doc.querySelector('.offline-bar');
    const text = bar.querySelector('.offline-bar-text').textContent;
    assert.match(text, /Hors ligne/);
    assert.match(text, /1 en attente/);
    const syncBtn = bar.querySelector('[data-action="sync"]');
    const detailsBtn = bar.querySelector('[data-action="details"]');
    assert.equal(syncBtn.hidden, false);
    assert.equal(detailsBtn.hidden, false);
    assert.equal(detailsBtn.getAttribute('aria-expanded'), 'false');

    const list = bar.querySelector('.offline-bar-list');
    const row = list.children[0];
    assert.match(row.textContent, /Client/);
    assert.match(row.textContent, /Awa/);
    assert.match(row.textContent, /en attente/);
    const discardBtn = row.querySelector('button[data-action="discard"]');
    assert.ok(discardBtn, 'Une saisie jamais tentée peut être supprimée.');
    assert.equal(row.querySelector('button[data-action="retry"]'), null);
    assert.match(discardBtn.getAttribute('aria-label'), /Supprimer : Client/);
    assert.match(discardBtn.getAttribute('aria-label'), /Awa/);

    // Détail : aria-expanded synchronisé, focus conservé sur le déclencheur à l'ouverture et à la fermeture.
    detailsBtn.click();
    assert.equal(list.hidden, false);
    assert.equal(detailsBtn.getAttribute('aria-expanded'), 'true');
    assert.equal(doc.activeElement, detailsBtn);
    detailsBtn.click();
    assert.equal(list.hidden, true);
    assert.equal(detailsBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(doc.activeElement, detailsBtn);

    // Suppression : refusée sans confirmation, effective après confirmation.
    let confirms = 0;
    h.window.confirm = (message) => {
      confirms += 1;
      assert.match(message, /Supprimer définitivement cet élément de l’appareil/);
      assert.match(message, /ne sera pas envoyé au serveur/);
      return false;
    };
    discardBtn.click();
    await waitFor(() => confirms === 1);
    assert.equal(h.Offline.state.pending, 1, 'Un refus de confirmation ne supprime rien.');

    h.window.confirm = () => {
      confirms += 1;
      return true;
    };
    discardBtn.click();
    await waitFor(() => h.Offline.state.pending === 0);
    const queueStore = h.indexedDB.stores('sunupilot-offline').stores.get('queue').data;
    assert.equal(queueStore.size, 0, 'La suppression confirmée retire la saisie de la file.');
    assert.equal(doc.querySelector('.offline-bar-list').children.length, 0);
    assert.equal(doc.querySelector('[data-action="details"]').hidden, true);
  });

  test('refus serveur : le motif et les actions Réessayer/Supprimer apparaissent, puis Réessayer synchronise', async () => {
    const doc = createDocumentStub();
    const h = createHarness({ document: doc, online: false });
    await tick(40);
    h.localStorage.setItem('sf_company_owner', '99');
    await h.Api.post('/clients', { nom: 'Awa' });
    await waitFor(() => doc.querySelector('.offline-bar-list')?.children.length === 1);

    h.fetchImpl = async () => jsonResponse(422, { error: 'Client déjà existant' });
    doc.querySelector('[data-action="sync"]').click();
    await waitFor(() => h.Offline.state.failed === 1 && !h.Offline.state.syncing);
    // Attendre le rendu final (après remise à false de syncing) avant d'inspecter les actions.
    await waitFor(() => {
      const list = doc.querySelector('.offline-bar-list');
      return Boolean(list && list.querySelector('button[data-action="retry"]'));
    });

    const bar = doc.querySelector('.offline-bar');
    assert.equal(h.Offline.state.pending, 0);
    assert.match(bar.querySelector('.offline-bar-text').textContent, /1 à vérifier/);
    const list = bar.querySelector('.offline-bar-list');
    const row = list.children[0];
    assert.match(row.textContent, /Client déjà existant/);
    const retryBtn = row.querySelector('button[data-action="retry"]');
    const discardBtn = row.querySelector('button[data-action="discard"]');
    assert.ok(retryBtn);
    assert.ok(discardBtn);
    assert.match(retryBtn.getAttribute('aria-label'), /^Réessayer : /);
    assert.match(discardBtn.getAttribute('aria-label'), /^Supprimer : /);

    h.fetchImpl = async () => jsonResponse(200, { client: { id: 42, nom: 'Awa' } });
    retryBtn.click();
    await waitFor(() => h.Offline.state.items.length === 0 && !h.Offline.state.syncing);
    await waitFor(() => h.indexedDB.stores('sunupilot-offline').stores.get('queue').data.size === 0);
    await waitFor(() => doc.querySelector('[data-action="details"]').hidden === true);
    assert.match(h.toasts.map((entry) => entry.message).join(' | '), /synchronisé/);
    assert.equal(doc.querySelector('.offline-bar-list').children.length, 0);
  });

  test('états multiplicatifs : à vérifier, authentification requise, synchronisation en cours sans action', async () => {
    const doc = createDocumentStub();
    const h = createHarness({ document: doc, online: false });
    await tick(40);
    const state = h.Offline.state;
    state.items = [{
      id: 'q-failed', userId: '7', companyOwner: '',
      status: 'failed', label: 'Facture', provisionalNumber: 'BROUILLON-0001',
      summary: { objet: 'Mars', total: 125000 }, error: 'Doublon numéro',
      attemptedAt: Date.now(), attemptCount: 2
    }];
    state.pending = 0;
    state.failed = 1;
    state.authNeeded = true;
    h.Offline.markReachable(false);

    let bar = doc.querySelector('.offline-bar');
    let text = bar.querySelector('.offline-bar-text').textContent;
    assert.match(text, /1 à vérifier/);
    assert.match(text, /reconnectez-vous pour synchroniser/);
    let row = bar.querySelector('.offline-bar-list').children[0];
    assert.match(row.textContent, /BROUILLON-0001/);
    assert.match(row.textContent, /Doublon numéro/);
    assert.ok(row.querySelector('button[data-action="retry"]'));
    assert.ok(row.querySelector('button[data-action="discard"]'));

    state.syncing = true;
    state.authNeeded = false;
    h.Offline.markReachable(false);
    bar = doc.querySelector('.offline-bar');
    text = bar.querySelector('.offline-bar-text').textContent;
    assert.match(text, /synchronisation en cours/);
    row = bar.querySelector('.offline-bar-list').children[0];
    assert.equal(row.querySelector('button[data-action="retry"]'), null,
      'Aucune action par élément pendant une synchronisation.');
    assert.equal(row.querySelector('button[data-action="discard"]'), null);
    assert.equal(bar.querySelector('[data-action="sync"]').hidden, true,
      'Le bouton Synchroniser reste masqué pendant le cycle.');
  });

  test('prefers-reduced-motion désactive la transition du bandeau ; sans document.body rien ne casse', async () => {
    const reducedDoc = createDocumentStub();
    const reduced = createHarness({ document: reducedDoc, online: false });
    reduced.window.matchMedia = () => ({ matches: true });
    await tick(40);
    assert.equal(reducedDoc.querySelector('.offline-bar').style.transition, 'none');

    const normalDoc = createDocumentStub();
    const normal = createHarness({ document: normalDoc, online: false });
    normal.window.matchMedia = () => ({ matches: false });
    await tick(40);
    assert.equal(normalDoc.querySelector('.offline-bar').style.transition, '');

    const noBody = createHarness({ online: false });
    await tick(40);
    assert.equal(noBody.Offline.state.reachable, false);
  });
});

describe('Mode hors ligne — purge des lectures au niveau API', () => {
  test('clearReadCacheFor ne supprime que les lectures du compte courant, sans toucher file, idmap ni métadonnées', async () => {
    const h = createHarness({ online: false });
    await tick(40);
    h.localStorage.setItem('sf_company_owner', '99');
    await h.Offline.cacheWrite('/clients', { clients: [{ id: 1, nom: 'Awa' }] });

    h.localStorage.setItem('sf_user', JSON.stringify({ id: 8, devise: 'FCFA' }));
    await h.Offline.cacheWrite('/clients', { clients: [{ id: 2, nom: 'Autre compte' }] });
    h.localStorage.setItem('sf_user', JSON.stringify({ id: 7, devise: 'FCFA' }));

    await h.Offline.metaWrite('prefetch', { status: 'complete', targets: [], companies: {} });
    await h.Offline.queueWrite('/clients', 'POST', { nom: 'Local' }, h.Offline.newKey());

    const db = h.indexedDB.stores('sunupilot-offline');
    db.stores.get('idmap').data.set('7:99|local-x', { key: '7:99|local-x', localId: 'local-x', realId: 12 });
    const before = {
      queueSize: db.stores.get('queue').data.size,
      idmapSize: db.stores.get('idmap').data.size
    };

    const removed = await h.Offline.clearReadCacheFor();

    assert.equal(removed, 1);
    const reads = db.stores.get('reads').data;
    assert.equal(reads.has('7:99|/clients'), false, 'Les lectures du compte courant sont purgées.');
    assert.equal(reads.has('8:99|/clients'), true, 'Les lectures d’un autre compte restent intactes.');
    assert.equal(db.stores.get('queue').data.size, before.queueSize, 'La file d’attente n’est jamais purgée.');
    assert.equal(db.stores.get('idmap').data.size, before.idmapSize, 'Les correspondances d’identifiants restent intactes.');
    assert.ok(await h.Offline.metaRead('prefetch'), 'Les métadonnées de préchargement restent disponibles.');
    const stats = await h.Offline.getStorageStats();
    assert.equal(stats.readCount, 0);
    assert.equal(stats.readBytes, 0);
    assert.equal(stats.queuePending, 1);
  });
});
