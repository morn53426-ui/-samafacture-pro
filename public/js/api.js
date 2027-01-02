// URL de base de l'API.
//
// Sur le web (navigateur classique, PWA) : chemin relatif '/api', l'app et l'API étant
// servies par le même serveur Express (voir server/app.js).
//
// Dans l'app native (Capacitor, iOS/Android) : le contenu web est chargé depuis un
// pseudo-domaine local (capacitor://localhost sur iOS, https://localhost sur Android),
// pas depuis votre vrai serveur — un chemin relatif '/api' irait donc nulle part. C'est
// pourquoi window.SAMAFACTURE_API_URL peut être défini AVANT le chargement de ce fichier
// (voir capacitor.config.json → injecté par index native, ou une balise <script> dédiée)
// pour forcer l'URL complète de votre serveur en production, ex. 'https://votredomaine.com/api'.
const API_BASE = window.SAMAFACTURE_API_URL || (() => {
  // En local, l'application peut être ouverte par erreur via Live Server (5500/5501...)
  // alors que l'API Express écoute sur 4000. Dans ce cas, '/api' pointe vers le mauvais
  // serveur et les boutons de sauvegarde semblent « ne rien faire ». On redirige donc
  // automatiquement les appels API vers Express pour localhost/127.0.0.1 lorsque la page
  // n'est pas elle-même servie par le port API 4000. SAMAFACTURE_API_URL reste prioritaire
  // pour Capacitor, un autre port local ou un déploiement avec API séparée.
  const host = window.location.hostname;
  const port = window.location.port;
  const localHost = host === 'localhost' || host === '127.0.0.1';
  if (localHost && port && port !== '4000') return `http://${host}:4000/api`;
  return '/api';
})();

// ---------- Stratégie d'authentification du client courant ----------
// Web / PWA same-origin : la session est portée par le cookie HttpOnly posé par le serveur.
// Aucun JWT n'est lu, écrit ou envoyé depuis le JavaScript de la page.
// Restent en mode Bearer (jeton en localStorage, en-tête Authorization) :
//  - l'application native Capacitor (window.Capacitor) ;
//  - une API servie sur une autre origine que la page (window.SAMAFACTURE_API_URL cross-origin),
//    où un cookie same-origin ne peut pas fonctionner ;
//  - le rendu PDF interne (server/utils/pdf.js), contexte Chromium isolé et éphémère qui reçoit
//    un jeton de 2 minutes via window.SAMAFACTURE_INTERNAL_RENDER.
function estClientNative() {
  try {
    const cap = window.Capacitor;
    if (cap && ((typeof cap.isNativePlatform === 'function' && cap.isNativePlatform() === true)
      || cap.platform === 'ios' || cap.platform === 'android')) return true;
  } catch (_) { /* ignore */ }
  return window.SAMAFACTURE_NATIVE_APP === true;
}

function apiEstCrossOrigin() {
  try {
    return new URL(API_BASE, location.href).origin !== location.origin;
  } catch (_) {
    return false;
  }
}

function clientUtiliseBearer() {
  return window.SAMAFACTURE_INTERNAL_RENDER === true || estClientNative() || apiEstCrossOrigin();
}

// Vrai en développement local uniquement (voir AUDIT_QUALITE.md §2.1) : sert à choisir entre un
// message d'erreur technique (utile pendant le développement) et un message neutre adapté à un
// vrai utilisateur, quand le serveur ne répond pas.
function estEnLocal() {
  return ['localhost', '127.0.0.1'].includes(location.hostname);
}

// ---------- Mode hors ligne ----------
// Objectif : l'application reste utilisable sans réseau ou quand le serveur est en panne.
//  - Lecture : chaque réponse GET réussie est conservée dans IndexedDB ; si le serveur est
//    injoignable, la dernière copie connue est servie (le bandeau indique que le réseau manque).
//  - Écriture : seules les CRÉATIONS de clients, produits, dépenses, factures et devis sont mises en
//    file d'attente sur l'appareil, puis envoyées dans l'ordre au retour du réseau. Chaque envoi
//    porte une Idempotency-Key : un renvoi après une réponse perdue ne crée jamais de doublon.
//  - Numérotation : une facture créée hors ligne reçoit un numéro PROVISOIRE (BROUILLON-0001) ; le
//    numéro légal séquentiel n'est attribué que par le serveur, à la synchronisation (aucun trou).
//  - Rien n'est supprimé sans action de l'utilisateur : un envoi refusé par le serveur reste visible
//    dans la file avec son motif.
// Sans IndexedDB (navigation privée de certains navigateurs), le comportement antérieur est conservé.
const Offline = (() => {
  const DB_NAME = 'sunupilot-offline';
  // v2 : ajout additif du store `meta` (métadonnées par utilisateur) et des champs de portée
  // des copies de lecture. Les stores `reads`, `queue` et `idmap` existants sont conservés.
  const DB_VERSION = 2;
  const QUEUE_LIMIT = 200;
  const READ_TTL_MS = 30 * 24 * 60 * 60 * 1000;
  const READ_CACHE_BUDGET_BYTES = 50 * 1024 * 1024;
  const MAX_READ_ENTRY_BYTES = 5 * 1024 * 1024;
  const REQUEST_TIMEOUT_MS = 15000;
  const RETRY_INTERVAL_MS = 30000;
  // --- Délais et backoff résilience (SC-RES-01 à RES-07) ---
  const ONLINE_READ_TIMEOUT_MS = 5000;
  const DEGRADED_READ_TIMEOUT_MS = 2500;
  const UNREACHABLE_BACKOFF_INITIAL_MS = 10000;
  const UNREACHABLE_BACKOFF_MAX_MS = 60000;
  // Préchargement multi-société : plan borné, concurrence réseau 2, ordonnancement au repos.
  const PREFETCH_CONCURRENCY = 2;
  const PREFETCH_IDLE_FALLBACK_MS = 1200;
  const PREFETCH_MAX_CLIENTS_PAGES = 5;
  const PREFETCH_MAX_PRODUITS_PAGES = 5;
  const PREFETCH_MAX_FACTURES_PAGES = 3;
  const PREFETCH_MAX_DEVIS_PAGES = 3;
  const PREFETCH_MAX_DETAILS = 10;
  const PREFETCH_DETAILS_PER_TYPE = 5;
  const WRITE_TARGETS = {
    '/clients': { key: 'client', label: 'Client' },
    '/produits': { key: 'produit', label: 'Produit' },
    '/depenses': { key: 'depense', label: 'Dépense' },
    '/factures': { key: 'facture', label: 'Facture' }
  };
  // Réponses qui ne sont jamais conservées sur l'appareil : authentification, abonnement, paiements
  // en cours, clés d'API et secrets, journaux d'audit, équipe et liens de partage.
  const NEVER_CACHE = [
    /^\/(admin|abonnement|public|portal|assistant|analytics|payment-webhooks|v1)(\/|$)/,
    /^\/auth\/(?!me$)/,
    /^\/pro\/(integrations|payment-links|payment-gateways|checkouts|audit|team|documents)(\/|$)/,
    /^\/pro\/company-group\/invitations/,
    /^\/pro\/clients\/[^/]+\/portal$/
  ];

  const MSG_OFFLINE_GENERIC = 'Vous êtes hors ligne et cette information n’a pas encore été chargée sur cet appareil. Reconnectez-vous une première fois pour la rendre disponible hors ligne.';
  const MSG_ACTION_ONLINE = 'Cette action nécessite une connexion. Hors ligne, vous pouvez consulter les données déjà chargées et créer des factures, devis, clients, produits et dépenses.';
  const MSG_STORAGE_FAILED = 'Impossible d’enregistrer cet élément sur l’appareil (espace de stockage plein ou navigation privée). Réessayez une fois la connexion rétablie.';

  const state = { reachable: true, syncing: false, pending: 0, failed: 0, items: [], staleSince: null, authNeeded: false };
  let dbPromise = null;
  let retryTimer = null;

  // ----- IndexedDB (promesses minimales) -----
  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      try {
        if (!('indexedDB' in window)) return resolve(null);
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('reads')) db.createObjectStore('reads', { keyPath: 'key' });
          if (!db.objectStoreNames.contains('queue')) {
            const queue = db.createObjectStore('queue', { keyPath: 'id' });
            queue.createIndex('userId', 'userId');
          }
          if (!db.objectStoreNames.contains('idmap')) db.createObjectStore('idmap', { keyPath: 'key' });
          if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
          migrateLegacyReads(req);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch (_) { resolve(null); }
    });
    return dbPromise;
  }

  async function tx(store, mode, work) {
    const db = await openDb();
    if (!db) return undefined;
    return new Promise((resolve) => {
      let result;
      try {
        const transaction = db.transaction(store, mode);
        const request = work(transaction.objectStore(store));
        if (request) {
          request.onsuccess = () => { result = request.result; };
          request.onerror = () => resolve(undefined);
        }
        transaction.oncomplete = () => resolve(result);
        transaction.onerror = () => resolve(undefined);
        transaction.onabort = () => resolve(undefined);
      } catch (_) { resolve(undefined); }
    });
  }

  // Transaction atomique sur un ou plusieurs stores (`stores` : nom ou tableau de noms).
  // `work(storeOf)` crée les requêtes (put/delete…) et renvoie la requête ou la liste de
  // requêtes ; les écritures ne sont validées qu'à la validation complète de la transaction.
  // Si une requête échoue, la transaction est annulée et la promesse résout `undefined` :
  // aucune écriture partielle n'est appliquée. Sinon elle résout `{ committed: true, result }`.
  // Une exception synchrone levée par `work` après ouverture d'un store annule aussi la
  // transaction (les requêtes déjà émises ne sont jamais validées) et résout `undefined`.
  function txStores(stores, mode, work) {
    return openDb().then((db) => {
      if (!db) return undefined;
      return new Promise((resolve) => {
        let settled = false;
        const settle = (value) => { if (!settled) { settled = true; resolve(value); } };
        try {
          const names = Array.isArray(stores) ? stores : [stores];
          const transaction = db.transaction(names, mode);
          let result;
          let aborted = false;
          const abort = () => {
            if (aborted) return;
            aborted = true;
            try { if (typeof transaction.abort === 'function') transaction.abort(); } catch (_) { /* déjà terminée */ }
            settle(undefined);
          };
          let touched = false;
          let requests;
          try {
            requests = work((name) => { touched = true; return transaction.objectStore(name); });
          } catch (_) {
            // Exception synchrone de `work` : si un store a été ouvert, des requêtes ont pu être
            // émises. On annule alors la transaction pour qu'aucune écriture partielle ne soit
            // validée. Sans store ouvert, aucune requête n'existe : comportement inchangé, la
            // promesse résout `undefined` immédiatement (jamais laissée en suspens).
            if (touched) abort();
            else settle(undefined);
            return;
          }
          const list = Array.isArray(requests) ? requests : (requests ? [requests] : []);
          list.forEach((request) => {
            if (!request || typeof request !== 'object') return;
            request.onsuccess = () => { result = request.result; };
            request.onerror = abort;
          });
          transaction.oncomplete = () => { if (!aborted) settle({ committed: true, result }); };
          transaction.onerror = abort;
          transaction.onabort = abort;
          if (!list.length) settle(undefined);
        } catch (_) { settle(undefined); }
      });
    });
  }

  // ----- Contexte (utilisateur et société actifs) -----
  function userId() { const user = Api.currentUser(); return user && user.id != null ? String(user.id) : ''; }
  function companyOwner() { return localStorage.getItem('sf_company_owner') || ''; }
  function scopeFor(ownerUserId, ownerCompany) { return String(ownerUserId || '') + ':' + String(ownerCompany || ''); }
  function pathOnly(path) { return String(path).split('?')[0]; }

  function newKey() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    const bytes = new Uint8Array(16);
    (window.crypto || {}).getRandomValues ? window.crypto.getRandomValues(bytes) : bytes.forEach((_, i) => { bytes[i] = Math.floor(Math.random() * 256); });
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  // ----- Portées et sérialisation des copies de lecture -----
  // Clé historique conservée : "<userId>:<companyOwner>|<path>" (société vide = espace personnel).
  function readKey(ownerUserId, ownerCompany, path) {
    return scopeFor(ownerUserId, ownerCompany) + '|' + path;
  }

  function parseReadKey(key) {
    const text = String(key || '');
    const separator = text.indexOf('|');
    if (separator < 0) return null;
    const scopePart = text.slice(0, separator);
    const path = text.slice(separator + 1);
    const colon = scopePart.indexOf(':');
    if (colon < 0 || !path) return null;
    return {
      userId: scopePart.slice(0, colon),
      companyOwner: scopePart.slice(colon + 1),
      path
    };
  }

  function byteLength(text) {
    const value = String(text);
    let bytes = 0;
    for (let i = 0; i < value.length; i++) {
      const code = value.charCodeAt(i);
      if (code < 0x80) bytes += 1;
      else if (code < 0x800) bytes += 2;
      else if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
        const next = value.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) { bytes += 4; i++; }
        else bytes += 3;
      } else bytes += 3;
    }
    return bytes;
  }

  function serializedSize(data) {
    try {
      const text = JSON.stringify(data);
      return text == null ? 0 : byteLength(text);
    } catch (_) { return 0; }
  }

  // Propriétaire et taille d'une copie, y compris pour une ligne v1 sans champs dédiés.
  function rowOwnerId(row) {
    if (!row) return '';
    if (row.userId != null && String(row.userId) !== '') return String(row.userId);
    const parsed = parseReadKey(row.key);
    return parsed ? parsed.userId : '';
  }

  function rowSize(row) {
    const stored = Number(row && row.size);
    return Number.isFinite(stored) && stored > 0 ? stored : serializedSize(row && row.data);
  }

  function expiresAtFor(row, savedAt) {
    const hasStored = row && row.expiresAt !== null && row.expiresAt !== undefined && row.expiresAt !== '';
    const stored = Number(row && row.expiresAt);
    if (hasStored && Number.isFinite(stored)) return stored;
    return savedAt + READ_TTL_MS;
  }

  function rowExpiresAt(row) {
    const savedAt = Number(row && row.savedAt);
    return expiresAtFor(row, Number.isFinite(savedAt) && savedAt > 0 ? savedAt : Date.now());
  }

  function isExpiredRow(row, now = Date.now()) {
    return rowExpiresAt(row) <= now;
  }

  // Une entrée v1 (key, savedAt, data) est relue avec sa portée dérivée de la clé et ses champs
  // de cycle de vie. Une entrée dont la clé est illisible n'est jamais servie sous une autre portée.
  function normalizeReadRow(row, fallbackSavedAt) {
    if (!row || !row.key) return null;
    const parsed = parseReadKey(row.key);
    if (!parsed) return null;
    const savedAt = Number(row.savedAt) || Number(fallbackSavedAt) || Date.now();
    return {
      key: String(row.key),
      userId: parsed.userId,
      companyOwner: parsed.companyOwner,
      path: parsed.path,
      savedAt,
      expiresAt: expiresAtFor(row, savedAt),
      size: rowSize(row),
      data: row.data
    };
  }

  // Index mémoire des métadonnées de lecture (sans les corps `data`), chargé à l'init et tenu
  // à jour après chaque écriture/purge : il permet de calculer le budget, de purger les copies
  // expirées et d'évincer les plus anciennes sans transaction de lecture avant chaque écriture.
  let readIndex = null;
  let readWriteQueue = Promise.resolve();

  function indexEntryFor(row) {
    const normalized = normalizeReadRow(row);
    if (!normalized) return null;
    return {
      key: normalized.key,
      userId: normalized.userId,
      savedAt: normalized.savedAt,
      expiresAt: normalized.expiresAt,
      size: normalized.size
    };
  }

  async function loadReadIndex(force = false) {
    if (readIndex && !force) return readIndex;
    const rows = await tx('reads', 'readonly', (store) => store.getAll());
    if (rows === undefined) return null;
    const index = new Map();
    (rows || []).forEach((row) => {
      const entry = indexEntryFor(row);
      if (entry) index.set(entry.key, entry);
    });
    readIndex = index;
    return readIndex;
  }

  // Écritures groupées dans une seule transaction `reads` : suppressions d'expirées/évictions
  // puis `put` de la nouvelle copie. Résout `true` si toutes les opérations réussissent ; un
  // quota dépassé ou une transaction avortée reste silencieux (false).
  async function applyReadWrites(deleteKeys, row) {
    const db = await openDb();
    if (!db) return false;
    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok) => { if (!settled) { settled = true; resolve(ok); } };
      try {
        const transaction = db.transaction('reads', 'readwrite');
        const store = transaction.objectStore('reads');
        transaction.onerror = () => finish(false);
        transaction.onabort = () => finish(false);
        const keys = deleteKeys || [];
        let remaining = keys.length + 1;
        const done = () => { remaining -= 1; if (remaining === 0) finish(true); };
        keys.forEach((key) => {
          const request = store.delete(key);
          if (request) {
            request.onsuccess = done;
            request.onerror = () => finish(false);
          } else done();
        });
        const putRequest = store.put(row);
        if (putRequest) {
          putRequest.onsuccess = done;
          putRequest.onerror = () => finish(false);
        } else finish(false);
      } catch (_) { finish(false); }
    });
  }

  async function deleteReadKeys(keys) {
    if (!keys || keys.length === 0) return true;
    const db = await openDb();
    if (!db) return false;
    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok) => { if (!settled) { settled = true; resolve(ok); } };
      try {
        const transaction = db.transaction('reads', 'readwrite');
        const store = transaction.objectStore('reads');
        transaction.onerror = () => finish(false);
        transaction.onabort = () => finish(false);
        let remaining = keys.length;
        const done = () => { remaining -= 1; if (remaining === 0) finish(true); };
        keys.forEach((key) => {
          const request = store.delete(key);
          if (request) {
            request.onsuccess = done;
            request.onerror = () => finish(false);
          } else done();
        });
      } catch (_) { finish(false); }
    });
  }

  // Les copies de lecture expirent au bout de READ_TTL_MS ; la file et les correspondances
  // d'identifiants ne passent jamais par cette purge.
  async function purgeExpiredReads() {
    const rows = await tx('reads', 'readonly', (store) => store.getAll());
    if (rows === undefined) return 0;
    const now = Date.now();
    const expired = [];
    const index = new Map();
    (rows || []).forEach((row) => {
      const entry = indexEntryFor(row);
      if (!entry) return;
      if (entry.expiresAt <= now) expired.push(entry.key);
      else index.set(entry.key, entry);
    });
    if (expired.length) await deleteReadKeys(expired);
    readIndex = index;
    return expired.length;
  }

  // Migration opportuniste des copies v1 pendant la transaction de mise à niveau : aucune
  // donnée n'est supprimée, et un échec ici ne bloque jamais l'ouverture de la base.
  function migrateLegacyReads(request) {
    try {
      const upgradeTx = request && request.transaction;
      if (!upgradeTx || typeof upgradeTx.objectStore !== 'function') return;
      const store = upgradeTx.objectStore('reads');
      if (!store || typeof store.getAll !== 'function') return;
      const all = store.getAll();
      if (!all) return;
      all.onsuccess = () => {
        try {
          (all.result || []).forEach((row) => {
            const normalized = normalizeReadRow(row);
            if (normalized) store.put(normalized);
          });
        } catch (_) { /* migration non bloquante */ }
      };
    } catch (_) { /* IndexedDB indisponible ou transaction fermée */ }
  }

  // ----- Cache de lecture -----
  function isCacheable(path) {
    const p = pathOnly(path);
    return !NEVER_CACHE.some((pattern) => pattern.test(p));
  }

  // Budget de lecture par utilisateur : 50 Mio, réduit au quart du quota réel si le navigateur
  // annonce un quota plus petit (petits appareils).
  async function readBudgetBytes() {
    let budget = READ_CACHE_BUDGET_BYTES;
    try {
      const storage = typeof navigator !== 'undefined' ? navigator.storage : null;
      if (!storage || typeof storage.estimate !== 'function') return budget;
      const estimate = await storage.estimate();
      const rawQuota = estimate && estimate.quota;
      const quota = Number(rawQuota);
      if (rawQuota !== null && rawQuota !== undefined && Number.isFinite(quota)) {
        budget = Math.min(budget, Math.floor(quota * 0.25));
      }
    } catch (_) { /* estimation indisponible : plafond par défaut */ }
    return Math.max(0, budget);
  }

  // Écriture à portée explicite (utilisée aussi par le préchargement) : la société cible ne
  // dépend jamais de localStorage et aucune entrée d'une autre portée n'est touchée.
  // 1) ignorée au-delà de MAX_READ_ENTRY_BYTES ou du budget ; 2) purge des expirées ; 3) éviction
  // des lectures les plus anciennes du même utilisateur uniquement, jamais queue ni idmap.
  async function writeReadInScopeNow(ownerUserId, ownerCompany, path, data) {
    const uid = String(ownerUserId || '');
    if (!uid || !isCacheable(path)) return false;
    const company = String(ownerCompany || '');
    const size = serializedSize(data);
    if (size > MAX_READ_ENTRY_BYTES) return false;
    const budget = await readBudgetBytes();
    if (size > budget) return false;
    const index = await loadReadIndex();
    if (!index) return false;
    const now = Date.now();
    const key = readKey(uid, company, path);
    const deleteKeys = [];
    const mine = [];
    let used = 0;
    index.forEach((entry) => {
      if (entry.expiresAt <= now) { deleteKeys.push(entry.key); return; }
      if (entry.key === key) return;
      if (entry.userId !== uid) return;
      used += entry.size;
      mine.push(entry);
    });
    if (used + size > budget) {
      mine.sort((a, b) => (a.savedAt || 0) - (b.savedAt || 0));
      for (const candidate of mine) {
        if (used + size <= budget) break;
        deleteKeys.push(candidate.key);
        used -= candidate.size;
      }
    }
    if (used + size > budget) return false;
    const savedAt = now;
    const row = {
      key,
      userId: uid,
      companyOwner: company,
      path: String(path),
      savedAt,
      expiresAt: savedAt + READ_TTL_MS,
      size,
      data
    };
    const stored = await applyReadWrites(deleteKeys, row);
    if (!stored) return false;
    deleteKeys.forEach((deletedKey) => index.delete(deletedKey));
    index.set(key, { key, userId: uid, savedAt, expiresAt: row.expiresAt, size });
    return true;
  }

  // Sérialise les écritures d'un même document pour que le budget et l'index mémoire restent
  // cohérents lorsque le préchargement ou plusieurs requêtes écrivent en parallèle.
  function writeReadInScope(ownerUserId, ownerCompany, path, data) {
    const run = () => writeReadInScopeNow(ownerUserId, ownerCompany, path, data);
    const result = readWriteQueue.then(run, run);
    readWriteQueue = result.catch(() => {});
    return result;
  }

  function cacheWrite(path, data) {
    const uid = userId();
    if (!uid) return Promise.resolve(false);
    return writeReadInScope(uid, companyOwner(), path, data);
  }

  async function cacheRead(path) {
    if (!userId() || !isCacheable(path)) return null;
    const key = readKey(userId(), companyOwner(), path);
    const row = await tx('reads', 'readonly', (store) => store.get(key));
    if (!row) return null;
    const normalized = normalizeReadRow(row);
    if (!normalized) return null;
    if (normalized.expiresAt <= Date.now()) {
      if (readIndex) readIndex.delete(key);
      await deleteReadKeys([key]);
      return null;
    }
    if (readIndex) {
      readIndex.set(key, {
        key,
        userId: normalized.userId,
        savedAt: normalized.savedAt,
        expiresAt: normalized.expiresAt,
        size: normalized.size
      });
    }
    return normalized;
  }

  // Helpers de portée explicite (préchargement, reprise) : la société cible est toujours
  // fournie par l'appelant ; `sf_company_owner`, l'état actif du bandeau et les événements de
  // changement de société ne sont jamais lus, écrits ni émis ici.
  function normalizePrefetchScope(scope) {
    if (!scope || typeof scope !== 'object') return null;
    const uid = scope.userId === undefined || scope.userId === null ? '' : String(scope.userId);
    if (!uid) return null;
    const company = scope.companyOwner === undefined || scope.companyOwner === null
      ? ''
      : String(scope.companyOwner);
    return { userId: uid, companyOwner: company };
  }

  function cacheWriteInScope(scope, path, data) {
    const normalized = normalizePrefetchScope(scope);
    if (!normalized || !isCacheable(path)) return Promise.resolve(false);
    return writeReadInScope(normalized.userId, normalized.companyOwner, path, data);
  }

  async function cacheReadInScope(scope, path) {
    const normalized = normalizePrefetchScope(scope);
    if (!normalized || !isCacheable(path)) return null;
    const key = readKey(normalized.userId, normalized.companyOwner, path);
    const row = await tx('reads', 'readonly', (store) => store.get(key));
    if (!row) return null;
    const copy = normalizeReadRow(row);
    if (!copy || copy.userId !== normalized.userId
      || copy.companyOwner !== normalized.companyOwner || copy.path !== String(path)) return null;
    if (copy.expiresAt <= Date.now()) {
      if (readIndex) readIndex.delete(key);
      await deleteReadKeys([key]);
      return null;
    }
    if (readIndex) {
      readIndex.set(key, {
        key,
        userId: copy.userId,
        savedAt: copy.savedAt,
        expiresAt: copy.expiresAt,
        size: copy.size
      });
    }
    return copy;
  }

  // Appelé à la déconnexion : les copies de lecture (données de l'entreprise) et les métadonnées
  // associées (noms d'entreprises, cibles et progression du préchargement dans `meta`) ne restent
  // pas sur l'appareil. La file d'attente et la table de correspondance des identifiants ne sont
  // PAS purgées : ce sont les saisies de l'utilisateur qui n'ont pas encore été envoyées au serveur.
  function clearReadCache() {
    cancelPrefetch();
    // La purge passe après les écritures de `reads` déjà engagées, sinon l'une d'elles pourrait
    // laisser des données sur l'appareil après la déconnexion. `meta` est purgé dans la même
    // transaction readwrite pour que les deux stores disparaissent atomiquement.
    // Les écritures `meta` ne passent pas par `readWriteQueue` : l'époque invalide toutes
    // celles demandées avant cette purge et pas encore émises.
    metaEpoch += 1;
    const clear = () => {
      readIndex = new Map();
      return txStores(['reads', 'meta'], 'readwrite', (storeOf) => [
        storeOf('reads').clear(),
        storeOf('meta').clear()
      ]);
    };
    const result = readWriteQueue.then(clear, clear);
    readWriteQueue = result.catch(() => {});
    return result;
  }

  // Purge ciblée d'un utilisateur (diagnostic, sociétés retirées) : ne touche ni les lectures
  // des autres comptes, ni la file, ni les correspondances d'identifiants.
  async function clearReadCacheFor(ownerUserId) {
    const uid = ownerUserId === undefined || ownerUserId === null ? userId() : String(ownerUserId);
    if (!uid) return 0;
    const index = await loadReadIndex();
    if (!index) return 0;
    const keys = [];
    index.forEach((entry) => { if (entry.userId === uid) keys.push(entry.key); });
    if (!keys.length) return 0;
    const deleted = await deleteReadKeys(keys);
    if (!deleted) return 0;
    keys.forEach((key) => index.delete(key));
    return keys.length;
  }

  // ----- Métadonnées par utilisateur (store `meta`, v2) -----
  // Uniquement des informations de pilotage (sociétés connues, état de préchargement). Les
  // jetons, mots de passe, clés d'API et permissions sont retirés avant toute écriture ; la clé
  // est toujours préfixée par l'utilisateur courant pour empêcher toute lecture croisée.
  const META_SENSITIVE_KEY = /(token|secret|password|passwd|authorization|cookie|api[_-]?key|permission)/i;

  function sanitizeMetaValue(value, depth) {
    if (value === null || value === undefined) return value;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
    if (depth > 6) return undefined;
    if (Array.isArray(value)) {
      return value.map((entry) => sanitizeMetaValue(entry, depth + 1))
        .filter((entry) => entry !== undefined);
    }
    if (typeof value === 'object') {
      const clean = {};
      Object.keys(value).forEach((key) => {
        if (META_SENSITIVE_KEY.test(key)) return;
        const entry = sanitizeMetaValue(value[key], depth + 1);
        if (entry !== undefined) clean[key] = entry;
      });
      return clean;
    }
    return undefined;
  }

  function metaKey(ownerUserId, name) { return String(ownerUserId || '') + ':' + String(name || ''); }

  async function metaReadFor(ownerUserId, name) {
    const uid = String(ownerUserId || '');
    const safeName = String(name || '').trim();
    if (!uid || !safeName) return null;
    const row = await tx('meta', 'readonly', (store) => store.get(metaKey(uid, safeName)));
    return row ? row.value : null;
  }

  let metaEpoch = 0;

  async function metaWriteFor(ownerUserId, name, value, epoch = metaEpoch) {
    const uid = String(ownerUserId || '');
    const safeName = String(name || '').trim();
    if (!uid || !safeName) return false;
    const row = {
      key: metaKey(uid, safeName),
      userId: uid,
      name: safeName,
      value: sanitizeMetaValue(value, 0),
      updatedAt: Date.now()
    };
    // Contrôle fait à l'émission de la requête, donc après l'ouverture asynchrone de la base.
    // Écriture périmée : une simple lecture à la place, pour que la transaction se termine.
    let written = false;
    const stored = await tx('meta', 'readwrite', (store) => {
      written = epoch === metaEpoch;
      return written ? store.put(row) : store.get(row.key);
    });
    return written && stored !== undefined;
  }

  function metaRead(name) { return metaReadFor(userId(), name); }
  function metaWrite(name, value) { return metaWriteFor(userId(), name, value); }

  // ----- Cibles et métadonnées de préchargement -----
  // La réponse `/pro/team/companies` n'est conservée que sous forme de cinq champs par cible :
  // identifiant, nom d'entreprise, rôle, source et indicateur principal. Les contacts, jetons,
  // permissions, dates de rattachement ou identifiants d'autres portées sont ignorés.
  function targetText(value, fallback) {
    if (value === null || value === undefined) return fallback;
    const text = String(value).trim();
    return text || fallback;
  }

  function parsePrefetchTargets(payload) {
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.entreprises)) return null;
    const targets = [{
      id: '',
      nom: 'Mon espace personnel',
      role: 'personnel',
      source: 'personnel',
      principal: false
    }];
    const seen = new Set(['']);
    payload.entreprises.forEach((entry) => {
      if (!entry || typeof entry !== 'object') return;
      if (entry.id === null || entry.id === undefined) return;
      const id = String(entry.id).trim();
      if (!id || seen.has(id)) return;
      seen.add(id);
      targets.push({
        id,
        nom: targetText(entry.entreprise_nom, 'Entreprise ' + id),
        role: targetText(entry.role, 'membre'),
        source: targetText(entry.source, 'equipe'),
        principal: entry.is_primary === true || entry.is_primary === 1 || entry.is_primary === '1'
      });
    });
    return targets;
  }

  function samePrefetchTargets(left, right) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    for (let i = 0; i < left.length; i++) {
      const a = left[i];
      const b = right[i];
      if (!a || !b) return false;
      if (String(a.id) !== b.id || String(a.nom) !== b.nom || String(a.role) !== b.role
        || String(a.source) !== b.source || Boolean(a.principal) !== b.principal) return false;
    }
    return true;
  }

  function pendingPrefetchCompanies(targets) {
    const companies = {};
    targets.forEach((target) => {
      companies[target.id] = { status: 'pending', fetched: 0, failed: 0, lastAt: null };
    });
    return companies;
  }

  // Persistance par utilisateur : une liste inchangée conserve la progression (statut global,
  // dates, compteurs par société) ; une liste modifiée repart d'un état propre et ne ressuscite
  // jamais l'ancienne progression si la liste revient ensuite à sa valeur précédente.
  async function savePrefetchTargetsFor(ownerUserId, payload) {
    const uid = String(ownerUserId || '');
    if (!uid) return null;
    const targets = parsePrefetchTargets(payload);
    if (!targets) return null;
    const epoch = metaEpoch;
    const existing = await metaReadFor(uid, 'prefetch');
    const unchanged = Boolean(existing) && typeof existing === 'object'
      && samePrefetchTargets(existing.targets, targets);
    const now = Date.now();
    const value = unchanged
      ? Object.assign({}, existing, {
        status: existing.status || 'idle',
        startedAt: existing.startedAt === undefined ? null : existing.startedAt,
        completedAt: existing.completedAt === undefined ? null : existing.completedAt,
        updatedAt: now,
        targets,
        companies: existing.companies && typeof existing.companies === 'object'
          ? existing.companies
          : pendingPrefetchCompanies(targets)
      })
      : {
        status: 'idle',
        startedAt: null,
        completedAt: null,
        updatedAt: now,
        targets,
        companies: pendingPrefetchCompanies(targets)
      };
    const stored = await metaWriteFor(uid, 'prefetch', value, epoch);
    if (!stored) return null;
    // Une liste de sociétés modifiée repart d'une progression vierge : les pages déjà
    // complètes de l'ancienne liste ne sont pas considérées comme acquises pour la nouvelle.
    if (!unchanged) await metaWriteFor(uid, 'prefetch-progress', { companies: {} }, epoch);
    return sanitizeMetaValue(value, 0);
  }

  function savePrefetchTargets(payload) { return savePrefetchTargetsFor(userId(), payload); }

  async function getPrefetchStateFor(ownerUserId) {
    const uid = String(ownerUserId || '');
    if (!uid) return null;
    return (await metaReadFor(uid, 'prefetch')) || null;
  }

  function getPrefetchState() { return getPrefetchStateFor(userId()); }

  // ----- Préchargement multi-société : plan borné, reprise et annulation -----
  // Chaque réponse est écrite uniquement dans la portée explicite { userId, companyOwner } de la
  // cible. `sf_company_owner`, l'état actif du bandeau et les événements de changement de société
  // ne sont jamais lus, écrits ni émis ici ; seul `authNeeded` reflète un 401 du cycle.
  const PREFETCH_IDLE_TIMEOUT_MS = 800;
  const PREFETCH_PLAN = [
    { kind: 'path', path: '/dashboard' },
    { kind: 'path', path: '/pro/company-context', trim: 'context' },
    { kind: 'path', path: '/pro/warehouses' },
    { kind: 'list', name: 'clients', base: '/clients?page=', maxPages: PREFETCH_MAX_CLIENTS_PAGES, collection: 'clients' },
    { kind: 'list', name: 'produits', base: '/produits?page=', maxPages: PREFETCH_MAX_PRODUITS_PAGES, collection: 'produits' },
    { kind: 'path', path: '/depenses?limite=200' },
    { kind: 'list', name: 'facture', base: '/factures?type=facture&page=', maxPages: PREFETCH_MAX_FACTURES_PAGES, collection: 'factures', docType: 'facture' },
    { kind: 'list', name: 'devis', base: '/factures?type=devis&page=', maxPages: PREFETCH_MAX_DEVIS_PAGES, collection: 'factures', docType: 'devis' },
    { kind: 'details' }
  ];

  let activePrefetch = null;
  let activePrefetchUserId = '';
  let activePrefetchController = null;
  let prefetchGeneration = 0;
  let prefetchScheduled = false;
  let prefetchIdleHandle = null;
  let prefetchTimerHandle = null;

  function indexedDbSupport() {
    return typeof window !== 'undefined' && 'indexedDB' in window;
  }

  function prefetchBlockedReason() {
    if (navigator.onLine === false) return 'offline';
    if (document.hidden) return 'hidden';
    if (!userId()) return 'no-session';
    if (state.syncing) return 'syncing';
    return '';
  }

  function requestIdleCallbackFn() {
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      return window.requestIdleCallback.bind(window);
    }
    if (typeof requestIdleCallback === 'function') return requestIdleCallback;
    return null;
  }

  function cancelIdleCallbackFn() {
    if (typeof window !== 'undefined' && typeof window.cancelIdleCallback === 'function') {
      return window.cancelIdleCallback.bind(window);
    }
    if (typeof cancelIdleCallback === 'function') return cancelIdleCallback;
    return null;
  }

  function readPrefetchProgressFor(ownerUserId) {
    return metaReadFor(ownerUserId, 'prefetch-progress').then((value) => {
      if (value && typeof value === 'object' && value.companies && typeof value.companies === 'object') {
        return value;
      }
      return { companies: {} };
    });
  }

  function progressForCompany(progress, companyId) {
    if (!progress.companies || typeof progress.companies !== 'object') progress.companies = {};
    let entry = progress.companies[companyId];
    if (!entry || typeof entry !== 'object') entry = {};
    if (!entry.done || typeof entry.done !== 'object') entry.done = {};
    if (!entry.limits || typeof entry.limits !== 'object') entry.limits = {};
    if (!entry.ids || typeof entry.ids !== 'object') entry.ids = {};
    progress.companies[companyId] = entry;
    return entry;
  }

  function persistPrefetchProgressFor(run, progress) {
    if (isPrefetchCanceled(run)) return Promise.resolve(false);
    return metaWriteFor(run.userId, 'prefetch-progress', progress, run.metaEpoch);
  }

  function isPrefetchCanceled(run) {
    return run.canceled === true
      || run.generation !== prefetchGeneration
      || userId() !== run.userId;
  }

  function isCachedInScope(uid, companyOwner, path, index) {
    if (!index || typeof index.get !== 'function') return false;
    const entry = index.get(readKey(uid, companyOwner, path));
    return Boolean(entry) && Number(entry.expiresAt) > Date.now();
  }

  function pickPrefetchData(path, data) {
    if (path === '/pro/company-context') {
      const clean = {};
      if (data && typeof data === 'object') {
        if (data.devise !== undefined) clean.devise = data.devise;
        if (data.fuseau_horaire !== undefined) clean.fuseau_horaire = data.fuseau_horaire;
      }
      return clean;
    }
    return data;
  }

  function prefetchTotalPages(data) {
    const pagination = data && typeof data === 'object' ? data.pagination : null;
    const raw = pagination && pagination.total_pages;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 1) return 1;
    return Math.floor(value);
  }

  function prefetchDocumentIds(data, collection) {
    if (!data || typeof data !== 'object' || !Array.isArray(data[collection])) return [];
    const ids = [];
    const seen = new Set();
    data[collection].forEach((entry) => {
      if (!entry || typeof entry !== 'object' || entry.id === null || entry.id === undefined) return;
      const id = String(entry.id);
      if (!id || seen.has(id)) return;
      seen.add(id);
      if (ids.length < PREFETCH_DETAILS_PER_TYPE) ids.push(id);
    });
    return ids;
  }

  async function requestPrefetchPath(run, path, companyOwner) {
    const bearer = clientUtiliseBearer();
    const headers = {
      'Content-Type': 'application/json',
      'X-SF-Client': bearer ? 'native' : 'web'
    };
    if (companyOwner) headers['X-SF-Company-Owner'] = companyOwner;
    if (bearer) {
      const token = Api.token();
      if (token) headers.Authorization = 'Bearer ' + token;
    }
    const options = {
      method: 'GET',
      headers,
      credentials: bearer ? 'omit' : 'same-origin'
    };
    if (run.controller) options.signal = run.controller.signal;
    const res = await fetch(API_BASE + path, options);
    const contentType = (res.headers && typeof res.headers.get === 'function'
      && res.headers.get('content-type')) || '';
    const isJson = String(contentType).toLowerCase().includes('application/json');
    let data = null;
    if (isJson) {
      try { data = await res.json(); } catch (_) { data = null; }
    }
    return { status: res.status, ok: Boolean(res.ok), data, isJson };
  }

  async function processPrefetchCompany(run, target, progress, summary, readIndex) {
    const companyProgress = progressForCompany(progress, target.id);
    // Une copie disparue (déconnexion, éviction, expiration) n'est plus considérée acquise.
    Object.keys(companyProgress.done).forEach((path) => {
      if (!isCachedInScope(run.userId, target.id, path, readIndex)) delete companyProgress.done[path];
    });
    let madeRequest = false;
    let failed = 0;
    let outcome = 'complete';

    const fail = (status) => {
      failed += 1;
      summary.failed = failed;
      summary.status = status === 'ignored' ? 'ignored' : 'partial';
    };

    const fetchStep = async (path, trim) => {
      if (isPrefetchCanceled(run)) { outcome = 'canceled'; return { ok: false, canceled: true }; }
      madeRequest = true;
      let res;
      try {
        res = await requestPrefetchPath(run, path, target.id);
      } catch (_) {
        if (isPrefetchCanceled(run)) { outcome = 'canceled'; return { ok: false, canceled: true }; }
        run.stop = true;
        fail('partial');
        return { ok: false, network: true };
      }
      if (isPrefetchCanceled(run)) { outcome = 'canceled'; return { ok: false, canceled: true }; }
      if (res.status === 401) {
        state.authNeeded = true;
        run.authNeeded = true;
        run.stop = true;
        fail('partial');
        return { ok: false, auth: true };
      }
      if (res.status === 403 || res.status === 404) {
        fail('ignored');
        return { ok: false, ignored: true };
      }
      if (!res.ok || (!res.isJson && res.data === null && res.status !== 204)) {
        fail('partial');
        return { ok: false, serverError: true };
      }
      const payload = trim ? pickPrefetchData(path, res.data) : (res.data === null ? {} : res.data);
      const stored = await cacheWriteInScope(
        { userId: run.userId, companyOwner: target.id },
        path,
        payload
      );
      if (isPrefetchCanceled(run)) { outcome = 'canceled'; return { ok: false, canceled: true }; }
      if (!stored) {
        run.storageFull = true;
        run.stop = true;
        fail('partial');
        return { ok: false, storageFull: true };
      }
      companyProgress.done[path] = 1;
      const savedProgress = await persistPrefetchProgressFor(run, progress);
      if (isPrefetchCanceled(run)) { outcome = 'canceled'; return { ok: false, canceled: true }; }
      if (!savedProgress) {
        run.storageFull = true;
        run.stop = true;
        fail('partial');
        return { ok: false, storageFull: true };
      }
      return { ok: true, data: payload };
    };

    for (const step of PREFETCH_PLAN) {
      if (isPrefetchCanceled(run)) { outcome = 'canceled'; break; }
      if (run.stop) { if (outcome === 'complete') outcome = 'interrupted'; break; }
      if (step.kind === 'path') {
        if (companyProgress.done[step.path]) continue;
        const result = await fetchStep(step.path, step.trim);
        if (!result.ok) {
          outcome = result.canceled ? 'canceled' : 'failed';
          break;
        }
        continue;
      }
      if (step.kind === 'list') {
        let lastPage = null;
        const storedLimit = Number(companyProgress.limits[step.name]);
        if (Number.isFinite(storedLimit) && storedLimit > 0) lastPage = Math.floor(storedLimit);
        let page = 1;
        while (page <= step.maxPages && (lastPage === null ? page === 1 : page <= lastPage)) {
          if (isPrefetchCanceled(run)) { outcome = 'canceled'; break; }
          if (run.stop) { if (outcome === 'complete') outcome = 'interrupted'; break; }
          const path = step.base + page;
          if (!companyProgress.done[path]) {
            const result = await fetchStep(path, null);
            if (!result.ok) {
              outcome = result.canceled ? 'canceled' : 'failed';
              break;
            }
            // Seule la première page désigne les documents récents à détailler.
            if (step.docType && page === 1) {
              companyProgress.ids[step.docType] = prefetchDocumentIds(result.data, step.collection);
            }
            if (page === 1) {
              lastPage = prefetchTotalPages(result.data);
              companyProgress.limits[step.name] = lastPage;
              const savedLimit = await persistPrefetchProgressFor(run, progress);
              if (isPrefetchCanceled(run)) { outcome = 'canceled'; break; }
              if (!savedLimit) {
                run.storageFull = true;
                run.stop = true;
                fail('partial');
                outcome = 'failed';
                break;
              }
            }
          }
          if (lastPage === null) break;
          page += 1;
        }
        if (outcome !== 'complete') break;
        continue;
      }
      if (step.kind === 'details') {
        const ids = [];
        ['facture', 'devis'].forEach((type) => {
          const list = Array.isArray(companyProgress.ids[type]) ? companyProgress.ids[type] : [];
          list.slice(0, PREFETCH_DETAILS_PER_TYPE).forEach((rawId) => {
            const id = String(rawId);
            if (!ids.includes(id) && ids.length < PREFETCH_MAX_DETAILS) ids.push(id);
          });
        });
        for (const id of ids) {
          if (isPrefetchCanceled(run)) { outcome = 'canceled'; break; }
          if (run.stop) { if (outcome === 'complete') outcome = 'interrupted'; break; }
          const path = '/factures/' + encodeURIComponent(id);
          if (companyProgress.done[path]) continue;
          const result = await fetchStep(path, null);
          if (!result.ok) {
            outcome = result.canceled ? 'canceled' : 'failed';
            break;
          }
        }
        if (outcome !== 'complete') break;
      }
    }

    if (outcome === 'canceled' || isPrefetchCanceled(run)) return { canceled: true };
    if (outcome === 'complete') {
      summary.status = 'complete';
      summary.failed = 0;
    } else if (summary.status !== 'ignored') {
      summary.status = 'partial';
    }
    summary.fetched = Object.keys(companyProgress.done).length;
    if (madeRequest || summary.lastAt === null || summary.lastAt === undefined) {
      summary.lastAt = Date.now();
    }
    return { canceled: false };
  }

  async function runPrefetchCycle() {
    const generation = prefetchGeneration;
    const cycleUserId = userId();
    if (!cycleUserId) return { skipped: 'no-session' };
    const db = await openDb();
    if (generation !== prefetchGeneration || userId() !== cycleUserId) return { status: 'canceled' };
    if (!db) return { skipped: 'no-indexeddb' };

    const run = {
      userId: cycleUserId,
      generation,
      metaEpoch,
      controller: typeof AbortController !== 'undefined' ? new AbortController() : null,
      stop: false,
      storageFull: false,
      authNeeded: false,
      canceled: false
    };
    activePrefetchController = run.controller;

    try {
      let enumRes;
      try {
        enumRes = await requestPrefetchPath(run, '/pro/team/companies', '');
      } catch (_) {
        if (isPrefetchCanceled(run)) return { status: 'canceled' };
        return { status: 'partial' };
      }
      if (isPrefetchCanceled(run)) return { status: 'canceled' };
      if (enumRes.status === 401) {
        state.authNeeded = true;
        return { status: 'partial' };
      }
      if (!enumRes.ok || !enumRes.isJson || !enumRes.data) return { status: 'partial' };

      const saved = await savePrefetchTargetsFor(cycleUserId, enumRes.data);
      if (isPrefetchCanceled(run)) return { status: 'canceled' };
      if (!saved) return { status: 'partial' };

      const index = (await loadReadIndex()) || new Map();
      if (isPrefetchCanceled(run)) return { status: 'canceled' };
      const progress = await readPrefetchProgressFor(cycleUserId);
      if (isPrefetchCanceled(run)) return { status: 'canceled' };

      const targets = Array.isArray(saved.targets) ? saved.targets : [];
      const previousCompanies = saved.companies && typeof saved.companies === 'object' ? saved.companies : {};
      const summaries = {};
      targets.forEach((target) => {
        const previous = previousCompanies[target.id];
        summaries[target.id] = {
          status: previous && typeof previous.status === 'string' ? previous.status : 'pending',
          fetched: Number(previous && previous.fetched) || 0,
          failed: Number(previous && previous.failed) || 0,
          lastAt: previous && previous.lastAt !== undefined ? previous.lastAt : null
        };
      });
      const startedAt = Number(saved.startedAt) > 0 ? Number(saved.startedAt) : Date.now();

      const queue = targets.slice();
      const worker = async () => {
        while (queue.length > 0) {
          if (isPrefetchCanceled(run) || run.stop) return;
          const target = queue.shift();
          const summary = summaries[target.id];
          summary.failed = 0;
          const result = await processPrefetchCompany(run, target, progress, summary, index);
          if (result && result.canceled) { run.canceled = true; return; }
        }
      };
      const workers = [];
      const workerCount = Math.min(PREFETCH_CONCURRENCY, queue.length);
      for (let i = 0; i < workerCount; i++) workers.push(worker());
      await Promise.all(workers);
      if (isPrefetchCanceled(run) || run.canceled) return { status: 'canceled' };

      let allComplete = targets.length > 0;
      targets.forEach((target) => {
        if (!summaries[target.id] || summaries[target.id].status !== 'complete') allComplete = false;
      });
      const now = Date.now();
      const status = allComplete ? 'complete' : (run.storageFull ? 'storage-full' : 'partial');
      const value = {
        status,
        startedAt,
        completedAt: status === 'complete' ? now : null,
        updatedAt: now,
        targets,
        companies: summaries
      };
      const persisted = await metaWriteFor(cycleUserId, 'prefetch', value, run.metaEpoch);
      if (isPrefetchCanceled(run)) return { status: 'canceled' };
      if (!persisted) return { status: run.storageFull ? 'storage-full' : 'partial' };
      return { status };
    } finally {
      if (activePrefetchController === run.controller) activePrefetchController = null;
    }
  }

  function clearScheduledPrefetch() {
    prefetchScheduled = false;
    if (prefetchIdleHandle !== null && prefetchIdleHandle !== undefined) {
      const cancelIdle = cancelIdleCallbackFn();
      if (cancelIdle) {
        try { cancelIdle(prefetchIdleHandle); } catch (_) { /* ignore */ }
      }
      prefetchIdleHandle = null;
    }
    if (prefetchTimerHandle !== null && prefetchTimerHandle !== undefined) {
      clearTimeout(prefetchTimerHandle);
      prefetchTimerHandle = null;
    }
  }

  function prefetchNow() {
    const blocked = prefetchBlockedReason();
    if (blocked) return Promise.resolve({ skipped: blocked });
    if (activePrefetch && activePrefetchUserId !== userId()) cancelPrefetch();
    if (activePrefetch) return activePrefetch;
    // Le lancement immédiat remplace le lancement différé.
    clearScheduledPrefetch();
    activePrefetchUserId = userId();
    const run = runPrefetchCycle();
    activePrefetch = run;
    const clear = () => { if (activePrefetch === run) activePrefetch = null; };
    run.then(clear, clear);
    return run;
  }

  function schedulePrefetch() {
    if (prefetchBlockedReason()) return false;
    if (!indexedDbSupport()) return false;
    if (activePrefetch || prefetchScheduled) return false;
    prefetchScheduled = true;
    const generation = prefetchGeneration;
    const scheduledUserId = userId();
    const trigger = () => {
      // Un déclenchement périmé ne doit pas toucher à la planification qui l'a remplacé.
      if (generation !== prefetchGeneration || !prefetchScheduled) return;
      prefetchScheduled = false;
      prefetchIdleHandle = null;
      prefetchTimerHandle = null;
      if (userId() !== scheduledUserId || prefetchBlockedReason()) return;
      prefetchNow().catch(() => {});
    };
    const ric = requestIdleCallbackFn();
    if (ric) {
      prefetchIdleHandle = ric(trigger, { timeout: PREFETCH_IDLE_TIMEOUT_MS });
    } else {
      prefetchTimerHandle = setTimeout(trigger, PREFETCH_IDLE_FALLBACK_MS);
    }
    return true;
  }

  // Déconnexion / changement de compte / onglet caché : annule le cycle en cours et tout
  // déclenchement différé. La génération empêche une réponse tardive d'écrire quoi que ce soit.
  function cancelPrefetch() {
    prefetchGeneration += 1;
    clearScheduledPrefetch();
    // Un cycle annulé ne doit pas être rendu au prochain appelant.
    activePrefetch = null;
    if (activePrefetchController) {
      try { activePrefetchController.abort(); } catch (_) { /* ignore */ }
    }
  }

  // ----- Diagnostic du stockage local -----
  async function storageEstimate() {
    try {
      const storage = typeof navigator !== 'undefined' ? navigator.storage : null;
      if (!storage || typeof storage.estimate !== 'function') return null;
      const estimate = await storage.estimate();
      if (!estimate) return null;
      const rawUsage = estimate.usage;
      const rawQuota = estimate.quota;
      const usage = rawUsage === null || rawUsage === undefined || !Number.isFinite(Number(rawUsage)) ? null : Number(rawUsage);
      const quota = rawQuota === null || rawQuota === undefined || !Number.isFinite(Number(rawQuota)) ? null : Number(rawQuota);
      if (usage === null && quota === null) return null;
      return { usage, quota };
    } catch (_) { return null; }
  }

  async function getStorageStats() {
    const db = await openDb();
    const uid = userId();
    if (!db) {
      return {
        available: false, usage: 0, quota: null,
        readCount: 0, readBytes: 0, queuePending: 0, queueFailed: 0, lastPrefetchAt: null
      };
    }
    await purgeExpiredReads();
    const mineReads = [];
    if (uid && readIndex) readIndex.forEach((entry) => { if (entry.userId === uid) mineReads.push(entry); });
    const readBytes = mineReads.reduce((sum, entry) => sum + entry.size, 0);
    const queueRows = uid
      ? ((await tx('queue', 'readonly', (store) => store.getAll())) || []).filter((item) => item && item.userId === uid)
      : [];
    const queuePending = queueRows.filter((item) => item.status === 'pending').length;
    const queueFailed = queueRows.filter((item) => item.status === 'failed').length;
    let lastPrefetchAt = null;
    if (uid) {
      const prefetch = await metaReadFor(uid, 'prefetch');
      if (prefetch) {
        const stamp = Number(prefetch.completedAt || prefetch.startedAt || prefetch.lastPrefetchAt || 0);
        if (Number.isFinite(stamp) && stamp > 0) lastPrefetchAt = stamp;
      }
    }
    const estimate = await storageEstimate();
    return {
      available: true,
      usage: estimate && estimate.usage !== null ? estimate.usage : readBytes,
      quota: estimate ? estimate.quota : null,
      readCount: mineReads.length,
      readBytes,
      queuePending,
      queueFailed,
      lastPrefetchAt
    };
  }

  // ----- File d'attente -----
  function target(path, method) {
    return method === 'POST' ? WRITE_TARGETS[pathOnly(path)] || null : null;
  }
  function canQueue(path, method) { return Boolean(target(path, method)); }

  function nextProvisionalNumber() {
    const storageKey = 'sf_offline_seq:' + userId();
    let next = 1;
    try { next = (Number(localStorage.getItem(storageKey)) || 0) + 1; localStorage.setItem(storageKey, String(next)); } catch (_) { /* quota */ }
    return 'BROUILLON-' + String(next).padStart(4, '0');
  }

  // Total TTC affiché d'un document en attente : parité avec computeTotals côté serveur
  // (server/routes/factures.js) en arithmétique entière BigInt (parsing décimal à l'échelle du
  // serveur, arrondi demi-supérieur, remise plafonnée au sous-total puis répartie au prorata,
  // TVA calculée sur la base nette de remise et arrondie une seule fois au document, frais de
  // livraison) pour toute saisie valide acceptée par le serveur ; une saisie invalide ou hors
  // bornes est rejetée 400 côté serveur et n'est donc jamais comptabilisée. Affichage
  // seulement : le serveur reste la référence pour le numéro et les totaux définitifs
  // attribués à la synchronisation. Auto-contenue (aucune variable externe).
  function documentTotal(body) {
    const quantityScale = 100n;
    const taxScale = 10000n;
    const parseScaled = (value, scale, optional) => {
      if ((value === undefined || value === null || value === '') && optional) return 0n;
      if (typeof value !== 'number' && typeof value !== 'string') return 0n;
      const raw = String(value).trim();
      const match = /^(0|[1-9]\d*)(?:\.(\d+))?$/.exec(raw);
      if (!match) return 0n;
      const decimals = match[2] || '';
      if (decimals.length > scale) return 0n;
      const factor = 10n ** BigInt(scale);
      return BigInt(match[1]) * factor + BigInt(decimals.padEnd(scale, '0') || '0');
    };
    const roundBigIntDivision = (numerator, denominator) => {
      if (denominator <= 0n) return 0n;
      return (numerator + denominator / 2n) / denominator;
    };
    const lignes = Array.isArray(body && body.lignes) ? body.lignes : [];
    const lignesBrutes = lignes.map((ligne) => {
      const source = ligne || {};
      const quantite = parseScaled(source.quantite, 2, false);
      const prix = parseScaled(source.prix_unitaire, 2, false);
      const tva = parseScaled(source.tva, 2, true);
      return {
        ht: roundBigIntDivision(quantite * prix, quantityScale),
        tvaHundredths: tva
      };
    });
    const sousTotal = lignesBrutes.reduce((sum, ligne) => sum + ligne.ht, 0n);
    const frais = parseScaled(body && body.frais_livraison, 2, true);
    const remiseBrute = body && body.remise;
    const remiseInput = remiseBrute === undefined || remiseBrute === null || remiseBrute === '' ? 0 : remiseBrute;
    const remise = parseScaled(remiseInput, 2, true);
    const remiseCents = remise > sousTotal ? sousTotal : remise;
    const allocations = lignesBrutes.map((ligne, index) => {
      const numerateur = remiseCents * ligne.ht;
      return {
        index,
        part: sousTotal > 0n ? numerateur / sousTotal : 0n,
        reste: sousTotal > 0n ? numerateur % sousTotal : 0n
      };
    });
    let centimesRestants = remiseCents - allocations.reduce((sum, allocation) => sum + allocation.part, 0n);
    const ordreAllocation = allocations
      .filter((allocation) => allocation.part < lignesBrutes[allocation.index].ht)
      .sort((a, b) => {
        if (a.reste === b.reste) return a.index - b.index;
        return a.reste > b.reste ? -1 : 1;
      });
    for (const allocation of ordreAllocation) {
      if (centimesRestants <= 0n) break;
      allocation.part += 1n;
      centimesRestants -= 1n;
    }
    let totalTVANumerateur = 0n;
    allocations.forEach((allocation, index) => {
      const ligneNette = lignesBrutes[index].ht - allocation.part;
      totalTVANumerateur += ligneNette * lignesBrutes[index].tvaHundredths;
    });
    const totalTVA = roundBigIntDivision(totalTVANumerateur, taxScale);
    const totalCents = sousTotal - remiseCents + totalTVA + frais;
    return Number(totalCents) / 100;
  }

  // `options.attempted` : true lorsque la mise en file suit un envoi réseau réellement tenté
  // (échec réseau ou 502/503/504 non JSON). L'élément est alors marqué tenté et verrouillé ;
  // une création immédiate hors ligne (`navigator.onLine === false`) reste jamais tentée.
  async function queueWrite(path, method, body, idempotencyKey, options) {
    const info = target(path, method);
    if (!info) throw new Error(MSG_ACTION_ONLINE);
    if (!userId()) throw new Error(MSG_OFFLINE_GENERIC);
    const current = await queueItems();
    if (current.length >= QUEUE_LIMIT) {
      throw new Error('Trop d’éléments sont en attente de synchronisation (' + QUEUE_LIMIT + '). Reconnectez-vous pour les envoyer avant d’en créer d’autres.');
    }
    const localId = 'local-' + newKey();
    const isDoc = info.key === 'facture';
    const attempted = Boolean(options && options.attempted);
    const item = {
      id: localId,
      userId: userId(),
      companyOwner: companyOwner(),
      path: pathOnly(path),
      method,
      body: body || {},
      idempotencyKey,
      createdAt: Date.now(),
      attemptedAt: attempted ? Date.now() : null,
      attemptCount: attempted ? 1 : 0,
      updatedAt: Date.now(),
      status: 'pending',
      error: null,
      kind: info.key,
      label: isDoc && body && body.type === 'devis' ? 'Devis' : info.label,
      provisionalNumber: isDoc ? nextProvisionalNumber() : null,
      summary: summarize(info.key, body || {})
    };
    const stored = await tx('queue', 'readwrite', (store) => store.put(item));
    if (stored === undefined) throw new Error(MSG_STORAGE_FAILED);
    await refresh();
    scheduleRetry();
    toast(item.provisionalNumber
      ? item.label + ' enregistré(e) hors ligne sous le numéro provisoire ' + item.provisionalNumber + '. Le numéro définitif sera attribué à la synchronisation.'
      : item.label + ' enregistré(e) hors ligne. Il sera envoyé dès que la connexion sera rétablie.', 'info');
    const record = Object.assign({}, body || {}, { id: localId, offline_pending: true, numero: item.provisionalNumber });
    return { queued: true, offline: true, local_id: localId, [info.key]: record };
  }

  function summarize(kind, body) {
    if (kind === 'facture') return { total: documentTotal(body), date: body.date_emission || null, objet: body.objet || '' };
    if (kind === 'depense') return { total: Number(body.montant) || 0, date: body.date_depense || null, objet: body.libelle || '' };
    return { objet: body.nom || '' };
  }

  async function queueItems() {
    const all = await tx('queue', 'readonly', (store) => store.getAll());
    const syncPriority = { client: 0, produit: 0, depense: 1, facture: 2 };
    return (all || []).filter((item) => item.userId === userId()).sort((a, b) =>
      (a.createdAt - b.createdAt) ||
      ((syncPriority[a.kind] ?? 99) - (syncPriority[b.kind] ?? 99))
    );
  }

  // Élément de file modifiable localement ? Compatibilité legacy : `attemptedAt` nul OU absent et
  // `attemptCount` nul/absent = jamais tenté.
  function queueItemEditable(item) {
    if (!item || item.status !== 'pending') return false;
    if (item.attemptedAt != null) return false;
    if (Number(item.attemptCount || 0) !== 0) return false;
    const activeCompany = companyOwner();
    if (((item.companyOwner || '') !== activeCompany) && (activeCompany !== '' || (item.companyOwner || '') !== '')) return false;
    return true;
  }

  async function isQueuedEditable(id) {
    // Pendant une synchronisation (drapeau posé dès l'entrée de sync()), un élément peut être en
    // cours d'envoi ou sur le point de l'être : aucune édition locale n'est acceptée (garde contre
    // la course avec runSync, y compris pour un appel fait dans le même tick que sync()).
    if (state.syncing) return false;
    const item = (await queueItems()).find((item) => item.id === id);
    return queueItemEditable(item);
  }

  // Transaction atomique « relire, vérifier, écrire » sur la file hors ligne.
  // `decide(item)` est appelée de façon SYNCHRONE avec l'élément relu DANS la transaction
  // `readwrite`, immédiatement avant l'écriture et sans `await` entre les deux : la garde ne peut
  // pas être contournée par une synchronisation (`state.syncing`) ou une autre écriture qui
  // démarrerait entre la lecture initiale et l'écriture. `decide` renvoie `{ error }` pour refuser
  // sans rien écrire, `{ remove: true }` pour supprimer l'élément ou `{ value }` pour l'enregistrer.
  // Résout `{ ok: true, item }` après validation de la transaction, `{ error }` si l'opération est
  // refusée, ou `undefined` si le stockage est indisponible ou la transaction échoue.
  function mutateQueueItem(id, decide) {
    return openDb().then((db) => {
      if (!db) return undefined;
      return new Promise((resolve) => {
        let settled = false;
        const settle = (value) => { if (!settled) { settled = true; resolve(value); } };
        try {
          const transaction = db.transaction('queue', 'readwrite');
          const store = transaction.objectStore('queue');
          let planned = null;
          let aborted = false;
          const abort = () => {
            if (aborted) return;
            aborted = true;
            try { if (typeof transaction.abort === 'function') transaction.abort(); } catch (_) { /* déjà terminée */ }
          };
          const lookup = store.get(id);
          lookup.onsuccess = () => {
            let decision;
            try { decision = decide(lookup.result); } catch (_) { decision = null; }
            if (!decision) { settle(undefined); abort(); return; }
            if (decision.error) { settle({ error: decision.error }); abort(); return; }
            let request;
            try {
              if (decision.remove) {
                request = store.delete(id);
              } else {
                planned = decision.value || null;
                if (!planned) { settle(undefined); abort(); return; }
                request = store.put(planned);
              }
            } catch (_) { settle(undefined); abort(); return; }
            if (request) request.onerror = () => { settle(undefined); abort(); };
          };
          lookup.onerror = () => { settle(undefined); abort(); };
          transaction.oncomplete = () => settle({ ok: true, item: planned });
          transaction.onerror = () => settle(undefined);
          transaction.onabort = () => settle(undefined);
        } catch (_) { settle(undefined); }
      });
    });
  }

  async function editQueued(id, body) {
    const EDIT_LOCKED = 'Saisie non modifiable : déjà envoyée, en cours de synchronisation, ou société différente.';
    // Garde d'entrée (rejet rapide) ; la même vérification est refaite dans la transaction
    // d'écriture, au dernier moment possible.
    if (!(await isQueuedEditable(id))) throw new Error(EDIT_LOCKED);
    const updatedBody = body || {};
    // `tx()` fait un `await openDb()` avant `db.transaction(...)` : une revérification juste avant
    // l'appel laisserait une fenêtre de microtâches. L'élément est donc relu et les conditions
    // (`state.syncing`, statut, tentative, société) sont revérifiées DANS la transaction, en
    // synchrone juste avant le `put` : si sync() a démarré, marqué l'élément tenté ou l'a supprimé
    // entre-temps, on refuse sans écraser le marquage d'envoi ni ressusciter un élément supprimé.
    const outcome = await mutateQueueItem(id, (item) => {
      if (state.syncing || !queueItemEditable(item)) return { error: EDIT_LOCKED };
      return {
        value: {
          ...item,
          body: updatedBody,
          updatedAt: Date.now(),
          summary: summarize(item.kind, updatedBody)
        }
      };
    });
    if (outcome && outcome.error) throw new Error(outcome.error);
    if (!outcome || !outcome.ok || !outcome.item) throw new Error(MSG_STORAGE_FAILED);
    const updated = outcome.item;
    await refresh();
    return updated;
  }

  // Refus de suppression d'un élément de file, ou null s'il est supprimable.
  function deleteRefusal(item) {
    if (!item) return 'Saisie introuvable';
    // Une saisie déjà tentée (et pas encore refusée par le serveur) a pu atteindre le serveur :
    // elle sera vérifiée et synchronisée, jamais supprimée localement. Les éléments `failed`
    // (refus explicite du serveur) restent supprimables.
    if (item.status === 'pending' && (item.attemptedAt != null || Number(item.attemptCount || 0) > 0)) {
      return 'Saisie déjà envoyée au serveur : elle sera vérifiée et synchronisée, elle ne peut plus être supprimée.';
    }
    // Une saisie d'une autre société du même compte ne se supprime pas depuis la société active.
    if ((item.companyOwner || '') !== companyOwner()) {
      return 'Saisie d’une autre société : elle ne peut pas être supprimée depuis la société active.';
    }
    return null;
  }

  async function deleteQueued(id) {
    const SYNC_BLOCKED = 'Saisie non supprimable : une synchronisation est en cours. Réessayez une fois la synchronisation terminée.';
    // Pendant une synchronisation, un envoi peut être en cours : refus explicite avant toute
    // autre logique, sans rien supprimer de la file.
    if (state.syncing) throw new Error(SYNC_BLOCKED);
    let item = (await queueItems()).find((entry) => entry.id === id);
    if (!item) throw new Error('Saisie introuvable');
    const refusal = deleteRefusal(item);
    if (refusal) throw new Error(refusal);
    // Un client ou un produit saisi hors ligne ne peut pas être retiré tant qu'une facture en
    // attente l'utilise : elle ne pourrait plus jamais être synchronisée.
    if (item.kind === 'client' || item.kind === 'produit') {
      const all = await queueItems();
      // Relecture après l'await : l'état de la file ou la synchronisation a pu changer.
      item = all.find((entry) => entry.id === id);
      if (!item) throw new Error('Saisie introuvable');
      const lateRefusal = state.syncing ? SYNC_BLOCKED : deleteRefusal(item);
      if (lateRefusal) throw new Error(lateRefusal);
      const used = all.some((other) => other.kind === 'facture' && other.body && (
        other.body.client_id === item.id
        || (Array.isArray(other.body.lignes) && other.body.lignes.some((line) => line && line.produit_id === item.id))
      ));
      if (used) throw new Error('Impossible de supprimer : une facture en attente utilise cette saisie. Supprimez d’abord la facture.');
    }
    // Dernière revérification DANS la transaction `delete` (voir mutateQueueItem) : `tx()` fait un
    // `await openDb()` avant `db.transaction(...)`, la décision synchrone sur l'élément relu et
    // `state.syncing` ferme donc la fenêtre avec runSync() (envoi en cours, marquage tenté,
    // suppression) au dernier moment possible.
    const outcome = await mutateQueueItem(id, (current) => {
      if (state.syncing) return { error: SYNC_BLOCKED };
      const lateRefusal = deleteRefusal(current);
      if (lateRefusal) return { error: lateRefusal };
      return { remove: true };
    });
    if (outcome && outcome.error) throw new Error(outcome.error);
    if (!outcome || !outcome.ok) throw new Error(MSG_STORAGE_FAILED);
    await refresh();
    return { deleted: true };
  }

  async function refresh() {
    state.items = await queueItems();
    state.pending = state.items.filter((item) => item.status === 'pending').length;
    state.failed = state.items.filter((item) => item.status === 'failed').length;
    render();
  }

  // Les éléments en attente sont ajoutés aux listes servies hors ligne pour que l'utilisateur
  // puisse, par exemple, choisir un client créé hors ligne dans une nouvelle facture.
  async function overlayPending(path, data) {
    const p = pathOnly(path);
    const info = WRITE_TARGETS[p];
    if (!info || !data) return data;

    // Listes de clients et de produits : on ajoute ce qui a été créé hors ligne, pour pouvoir le choisir
    // dans une nouvelle facture.
    if (info.key === 'client' || info.key === 'produit') {
      const listKey = info.key === 'client' ? 'clients' : 'produits';
      if (!Array.isArray(data[listKey])) return data;
      // Une même session peut gérer plusieurs sociétés. La file est commune au compte pour
      // permettre une synchronisation globale, mais une liste métier ne doit afficher que les
      // saisies faites dans la société actuellement sélectionnée.
      const activeCompany = companyOwner();
      const mine = (await queueItems()).filter((item) =>
        item.path === p && item.status === 'pending' && (item.companyOwner || '') === activeCompany
      );
      if (!mine.length) return data;
      return Object.assign({}, data, {
        [listKey]: data[listKey].concat(mine.map((item) => Object.assign({}, item.body, { id: item.id, offline_pending: true })))
      });
    }

    // Liste des factures/devis : les documents en attente apparaissent en tête de la première page, sans
    // filtre de statut (leur statut réel n'existe qu'une fois le serveur les a enregistrés).
    if (info.key === 'facture' && Array.isArray(data.factures)) {
      const params = new URLSearchParams(String(path).split('?')[1] || '');
      const wantedType = params.get('type') || 'facture';
      if (params.get('statut') || (Number(params.get('page')) || 1) !== 1) return data;
      // Ne jamais mélanger les documents/clients hors ligne de deux sociétés du même utilisateur.
      const activeCompany = companyOwner();
      const items = (await queueItems()).filter((item) => (item.companyOwner || '') === activeCompany);
      const clientNames = {};
      items.filter((item) => item.kind === 'client').forEach((item) => { clientNames[item.id] = item.body && item.body.nom; });
      const known = await cacheRead('/clients?page=1');
      if (known && known.data && Array.isArray(known.data.clients)) known.data.clients.forEach((c) => { clientNames[String(c.id)] = c.nom; });
      // Les éléments `pending` et `failed` restent visibles dans la liste de leur société :
      // un refus serveur doit pouvoir être relu, puis réessayé ou supprimé (SC-UI-03).
      const mine = items.filter((item) => item.kind === 'facture'
        && (item.status === 'pending' || item.status === 'failed')
        && ((item.body && item.body.type) === 'devis' ? 'devis' : 'facture') === wantedType);
      if (!mine.length) return data;
      const pendingRows = mine.reverse().map((item) => {
        const attempted = item.attemptedAt != null || Number(item.attemptCount || 0) > 0;
        return {
          id: item.id,
          numero: item.provisionalNumber,
          client_nom: clientNames[String(item.body.client_id)] || null,
          date_emission: item.body.date_emission || null,
          date_echeance: item.body.date_echeance || null,
          total: item.summary && item.summary.total != null ? item.summary.total : 0,
          montant_paye: 0,
          devise: item.body && item.body.devise ? item.body.devise : undefined,
          statut: 'a_synchroniser',
          offline_pending: true,
          offline_status: item.status === 'failed' ? 'failed' : 'pending',
          offline_attempted: attempted,
          offline_attempted_at: item.attemptedAt != null ? item.attemptedAt : null,
          offline_attempt_count: Number(item.attemptCount || 0),
          offline_editable: queueItemEditable(item),
          offline_error: item.status === 'failed' ? (item.error || null) : null
        };
      });
      return Object.assign({}, data, { factures: pendingRows.concat(data.factures) });
    }

    // Liste des dépenses : les saisies en attente apparaissent en tête de la liste (le serveur trie
    // par date_depense décroissante), comme les factures en attente. Une ligne en attente ne porte
    // aucun champ comptable inventé : `comptabilisee` reste absent, donc jamais marquée comptabilisée.
    if (info.key === 'depense' && Array.isArray(data.depenses)) {
      // Même isolation multi-société que pour les clients et produits : la file est commune au
      // compte, mais une liste métier n'affiche que les saisies de la société actuellement active.
      const activeCompany = companyOwner();
      const mine = (await queueItems()).filter((item) =>
        item.kind === 'depense' && item.path === p && item.status === 'pending'
        && (item.companyOwner || '') === activeCompany
      );
      if (!mine.length) return data;
      const pendingRows = mine.map((item) => Object.assign({}, item.body, { id: item.id, offline_pending: true }));
      return Object.assign({}, data, { depenses: pendingRows.concat(data.depenses) });
    }
    return data;
  }

  // ----- Synchronisation -----
  function remap(body, idmap) {
    const clone = JSON.parse(JSON.stringify(body || {}));
    if (clone.client_id && idmap[clone.client_id]) clone.client_id = idmap[clone.client_id];
    if (Array.isArray(clone.lignes)) {
      clone.lignes.forEach((line) => { if (line.produit_id && idmap[line.produit_id]) line.produit_id = idmap[line.produit_id]; });
    }
    return clone;
  }

  function hasUnresolvedLocalRef(body, idmap) {
    const isLocal = (id) => typeof id === 'string' && id.startsWith('local-') && !idmap[id];
    if (!body) return false;
    if (isLocal(body.client_id)) return true;
    return Array.isArray(body.lignes) && body.lignes.some((line) => isLocal(line && line.produit_id));
  }

  async function loadIdMap() {
    const rows = await tx('idmap', 'readonly', (store) => store.getAll());
    const maps = {};
    (rows || []).forEach((row) => {
      const key = String(row.key || '');
      const separator = key.lastIndexOf('|');
      if (separator < 0 || !row.localId) return;
      const ownerScope = key.slice(0, separator);
      if (!maps[ownerScope]) maps[ownerScope] = {};
      maps[ownerScope][row.localId] = row.realId;
    });
    return maps;
  }

  async function clearIdMapForUser(ownerUserId) {
    const rows = await tx('idmap', 'readonly', (store) => store.getAll());
    const prefix = String(ownerUserId || '') + ':';
    for (const row of rows || []) {
      if (String(row.key || '').startsWith(prefix)) {
        await tx('idmap', 'readwrite', (store) => store.delete(row.key));
      }
    }
  }

  async function runSync() {
    // Web : la session est dans le cookie HttpOnly (non lisible par JS) ; c'est l'utilisateur
    // en cache qui indique qu'une session existe. Un 401 pendant le rejeu positionne
    // authNeeded et interrompt la file, comme avant.
    const bearer = clientUtiliseBearer();
    if ((bearer && !Api.token()) || !userId()) return { synced: 0, failed: 0 };
    const items = (await queueItems()).filter((item) => item.status === 'pending');
    if (!items.length) return { synced: 0, failed: 0 };
    const idmaps = await loadIdMap();
    let synced = 0;
    let failed = 0;
    // `state.syncing` est posé et remis à false par `sync()` : il doit être actif avant tout await
    // pour fermer la course avec édition/suppression et empêcher deux cycles concurrents.
    state.authNeeded = false;
    render();

    for (const queued of items) {
      // `items` est un instantané du début de cycle : un autre onglet (qui a son propre
      // `state.syncing`) a pu supprimer ou modifier cette saisie depuis. Chaque écriture avant
      // l'envoi relit donc l'élément dans sa transaction, pour ne jamais ressusciter une saisie
      // supprimée ni écraser une modification.
      let item = await tx('queue', 'readonly', (store) => store.get(queued.id));
      if (!item || item.status !== 'pending') continue;
      // Les correspondances sont strictement propres au compte ET à la société d'origine.
      // La file est synchronisée globalement, mais un identifiant local d'une autre société
      // ne doit jamais être remappé dans le corps d'une requête de cette société.
      const itemScope = scopeFor(item.userId, item.companyOwner);
      const idmap = idmaps[itemScope] || (idmaps[itemScope] = {});
      // Un client ou un produit créé hors ligne a été refusé (ou supprimé) : l'élément qui s'y rattache ne
      // doit pas partir avec un identifiant local que le serveur ne connaît pas.
      if (hasUnresolvedLocalRef(item.body, idmap)) {
        const refused = await mutateQueueItem(item.id, (current) => (current
          ? { value: { ...current, status: 'failed', error: 'Dépend d’un client ou d’un produit créé hors ligne qui n’a pas été enregistré. Corrigez ou supprimez-le d’abord.' } }
          : { error: 'supprimée' }));
        if (refused && refused.ok) failed++;
        continue;
      }
      const headers = Object.assign({
        'Content-Type': 'application/json',
        'Idempotency-Key': item.idempotencyKey,
        'X-SF-Client': bearer ? 'native' : 'web'
      }, Api.authHeaders());
      if (item.companyOwner) headers['X-SF-Company-Owner'] = item.companyOwner;
      // Noté avant l'envoi : même si la réponse se perd, la saisie a pu atteindre le serveur et
      // ne doit plus être modifiée. Relecture et marquage dans la même transaction : c'est la
      // version marquée qui part. Si ce marquage n'est pas enregistré, on n'envoie pas :
      // l'élément reste non tenté et le prochain cycle le reprendra (choix conservateur).
      const claim = await mutateQueueItem(item.id, (current) => (current && current.status === 'pending'
        ? { value: { ...current, attemptedAt: Date.now(), attemptCount: Number(current.attemptCount || 0) + 1 } }
        : { error: 'supprimée' }));
      if (claim && claim.error) continue;
      if (!claim || !claim.ok) break;
      item = claim.item;
      // La version relue a pu changer depuis le contrôle de dépendance ci-dessus.
      if (hasUnresolvedLocalRef(item.body, idmap)) break;
      let res;
      try {
        res = await fetchWithTimeout(API_BASE + item.path, {
          method: item.method,
          headers,
          credentials: bearer ? 'omit' : 'same-origin',
          body: JSON.stringify(remap(item.body, idmap))
        }, REQUEST_TIMEOUT_MS);
      } catch (_) {
        state.reachable = false;
        break; // réseau ou serveur indisponible : on réessaiera plus tard, dans le même ordre
      }
      const type = res.headers.get('content-type') || '';
      const isJson = type.includes('application/json');
      if ([502, 503, 504].includes(res.status) && !isJson) { state.reachable = false; break; }
      state.reachable = true;
      let data = {};
      if (isJson) { try { data = await res.json(); } catch (_) { /* corps vide */ } }

      if (res.status === 401) { state.authNeeded = true; break; }
      if (res.status === 409 && data.code === 'IDEMPOTENCY_EN_COURS') break;

      if (res.ok) {
        const created = data[(WRITE_TARGETS[item.path] || {}).key];
        const hasCreated = Boolean(created && created.id != null);
        // Commit atomique : correspondance idmap (si le serveur a renvoyé un identifiant) et
        // suppression de l'élément de la file dans UNE seule transaction IndexedDB. Si elle
        // échoue, rien n'est appliqué : l'élément reste en file et le rejeu idempotent (même
        // clé) réparera l'état. Choix conservateur : on interrompt la boucle sans compter
        // l'élément comme synchronisé, et le prochain cycle le reprendra.
        const committed = await txStores(['idmap', 'queue'], 'readwrite', (storeOf) => {
          const requests = [];
          if (hasCreated) {
            requests.push(storeOf('idmap').put({
              key: itemScope + '|' + item.id, localId: item.id, realId: created.id
            }));
          }
          requests.push(storeOf('queue').delete(item.id));
          return requests;
        });
        if (!committed) break;
        if (hasCreated) idmap[item.id] = created.id;
        synced++;
      } else {
        // Refus définitif du serveur (validation, stock insuffisant, droits…) : on garde l'élément
        // pour que l'utilisateur le corrige ou le supprime lui-même.
        item.status = 'failed';
        item.error = data.error || ('Erreur ' + res.status);
        await tx('queue', 'readwrite', (store) => store.put(item));
        failed++;
      }
    }

    // `state.syncing` est remis à false par `sync()` dans son finally, qui rappelle ensuite
    // refresh()/render() : l'interface ne reste pas bloquée sur « synchronisation en cours ».
    await refresh();
    // La correspondance reste tant qu'un élément (même refusé) peut encore être renvoyé via « Réessayer ».
    if (state.items.length === 0) await clearIdMapForUser(userId());
    return { synced, failed };
  }

  async function sync() {
    if (state.syncing || !userId()) return;
    // Posé de façon SYNCHRONE dès l'entrée, avant tout await et avant navigator.locks : un appel
    // sync()/editQueued()/deleteQueued() fait dans le même tick voit immédiatement la
    // synchronisation en cours, et deux cycles ne peuvent pas se chevaucher même sans locks.
    state.syncing = true;
    try {
      const run = async () => {
        const result = await runSync();
        if (result.synced > 0) {
          toast(result.synced + ' élément' + (result.synced > 1 ? 's' : '') + ' synchronisé' + (result.synced > 1 ? 's' : '') + '. Actualisez la page pour voir les numéros définitifs.', 'success');
          window.dispatchEvent(new CustomEvent('sf:offline-synced', { detail: result }));
        }
        if (result.failed > 0) toast(result.failed + ' élément' + (result.failed > 1 ? 's' : '') + ' refusé' + (result.failed > 1 ? 's' : '') + ' par le serveur : ouvrez le détail en bas de page.', 'error');
      };
      // Un seul onglet synchronise à la fois ; l'Idempotency-Key protège de toute façon des doublons.
      if (navigator.locks && navigator.locks.request) {
        await navigator.locks.request('sunupilot-offline-sync', { ifAvailable: true }, async (lock) => { if (lock) await run(); });
      } else {
        await run();
      }
    } finally {
      // Remise à false garantie : succès, arrêt (break), refus de verrou (lock null) ou exception.
      state.syncing = false;
      // Rafraîchir après la remise à false : render() n'affiche plus « synchronisation en cours »
      // et les actions redeviennent disponibles, même si le cycle a échoué ou a été refusé.
      // Le refresh() de runSync() est conservé volontairement : il met à jour state.items avant
      // clearIdMapForUser() ; ce second passage couvre aussi l'exception, le refus de verrou et
      // l'absence d'éléments, et scheduleRetry() lit ensuite state.pending à jour.
      try {
        await refresh();
      } finally {
        scheduleRetry();
      }
    }
  }

  // Tant que des éléments attendent, on réessaie régulièrement : si le serveur est tombé alors que le
  // réseau fonctionne, l'événement « online » ne se déclenchera jamais.
  function scheduleRetry() {
    if (retryTimer) { clearInterval(retryTimer); retryTimer = null; }
    if (state.pending > 0) {
      retryTimer = setInterval(() => { if (navigator.onLine !== false && !document.hidden) sync().catch(() => {}); }, RETRY_INTERVAL_MS);
    }
  }

  async function discard(id) {
    try { await deleteQueued(id); } catch (err) { toast(err.message, 'error'); }
  }
  async function retry(id) {
    const SYNC_BLOCKED = 'Saisie non réessayable : une synchronisation est en cours. Réessayez une fois la synchronisation terminée.';
    if (state.syncing) throw new Error(SYNC_BLOCKED);
    let row = (await queueItems()).find((entry) => entry.id === id);
    if (!row) throw new Error('Saisie introuvable');
    if ((row.companyOwner || '') !== companyOwner()) {
      throw new Error('Saisie d’une autre société : elle ne peut pas être réessayée depuis la société active.');
    }
    if (row.status !== 'failed') throw new Error('Seule une saisie refusée par le serveur peut être réessayée.');
    const outcome = await mutateQueueItem(id, (current) => {
      if (state.syncing) return { error: SYNC_BLOCKED };
      if (!current) return { error: 'Saisie introuvable' };
      if ((current.companyOwner || '') !== companyOwner()) {
        return { error: 'Saisie d’une autre société : elle ne peut pas être réessayée depuis la société active.' };
      }
      if (current.status !== 'failed') return { error: 'Seule une saisie refusée par le serveur peut être réessayée.' };
      return {
        value: { ...current, status: 'pending', error: null, updatedAt: Date.now() }
      };
    });
    if (outcome && outcome.error) throw new Error(outcome.error);
    if (!outcome || !outcome.ok) throw new Error(MSG_STORAGE_FAILED);
    await refresh();
    await sync().catch(() => {});
    return { retried: true };
  }

  // ----- Réseau -----
  function _resilienceState() {
    if (!state._resilienceInit) {
      state.failureCount = 0;
      state.backoffMs = 0;
      state.unreachableUntil = 0;
      state.lastReachableAt = 0;
      state.lastSyncAt = 0;
      state._resilienceInit = true;
    }
    return { failureCount: state.failureCount, backoffMs: state.backoffMs, unreachableUntil: state.unreachableUntil, lastReachableAt: state.lastReachableAt, lastSyncAt: state.lastSyncAt };
  }

  async function fetchWithTimeout(url, options, ms) {
    if (!ms || typeof AbortController === 'undefined') return fetch(url, options);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    try { return await fetch(url, Object.assign({}, options, { signal: controller.signal })); }
    finally { clearTimeout(timer); }
  }

  function toast(message, type) {
    if (typeof showToast === 'function') showToast(message, type);
  }

  function markReachable(ok) {
    const now = Date.now();
    if (ok) {
      // Serveur joignable : réinitialiser tout backoff
      state.reachable = true;
      state.staleSince = null;
      state.failureCount = 0;
      state.backoffMs = 0;
      state.unreachableUntil = 0;
      state.lastReachableAt = now;
      if (!state.syncing) render();
    } else {
      // Serveur inaccessible : démarrer/augmenter le backoff
      state.reachable = false;
      state.lastReachableAt = now;
      if (state.failureCount === 0) {
        // Première échec : backoff initial
        state.failureCount = 1;
        state.backoffMs = UNREACHABLE_BACKOFF_INITIAL_MS;
      } else {
        // Succès précédent, nouvel échec : multiplier
        state.failureCount += 1;
        state.backoffMs = Math.min(UNREACHABLE_BACKOFF_INITIAL_MS * Math.pow(2, state.failureCount - 1), UNREACHABLE_BACKOFF_MAX_MS);
      }
      state.unreachableUntil = now + state.backoffMs;
      render();
    }
  }
  // --- Résilience lecture pendant cooldown (SC-RES-04) ---
  // Retourne true si on peut servir le cache immédiatement pendant qu'on attend le backoff.
  // Si oui, appelle noteStale et planifie au plus une revalidation en arrière-plan si l'onglet
  // est visible et le réseau déclaré disponible.
  function tryReadFromCacheDuringCooldown(path) {
    const now = Date.now();
    if (state.unreachableUntil > now && state.staleSince !== null) {
      // Il y a une copie valide en cache : la servir immédiatement
      noteStale(state.staleSince);
      // Planifier au plus une revalidation en arrière-plan si l'onglet est visible et en ligne
      if (!document.hidden && navigator.onLine !== false && !state.syncing) {
        // Une seule revalidation : si une sonde est déjà en cours, on n'en lance pas une nouvelle.
        if (!state.syncing) sync().catch(() => {}); // sync simple sans paramètres complexes pour l'instant
      }
      return true;
    }
    return false;
  }

  function noteStale(savedAt) {
    state.staleSince = savedAt;
    // En cas de panne, marquer comme non joignable si on n'a pas déjà de backoff en cours
    if (state.reachable) {
      markReachable(false);
    }
    render();
  }

  // ----- Interface : bandeau d'état discret, avec détail déroulant -----
  let bar = null;
  function formatMoney(value) { return typeof formatMontant === 'function' ? formatMontant(value) : String(value); }

  function ensureBar() {
    if (bar || !document.body) return bar;
    bar = document.createElement('div');
    bar.className = 'offline-bar';
    bar.hidden = true;
    // ARIA et rôles
    bar.setAttribute('role', 'status');
    bar.setAttribute('aria-live', 'polite');
    // Focus management : le barre reçoit le focus au premier affichage
    bar.tabIndex = 0;
    bar.innerHTML =
      '<div class="offline-bar-main" role="status" aria-live="polite">' +
        '<span class="offline-bar-text" aria-label="état hors ligne"></span>' +
        '<span class="offline-bar-actions" role="region" aria-label="actions du bandeau">' +
          '<button type="button" class="offline-bar-btn" data-action="sync" aria-label="synchroniser">' +
            'Synchroniser' +
          '</button>' +
          '<button type="button" class="offline-bar-btn" data-action="details" aria-label="voir les détails" aria-expanded="false">' +
            'Détail' +
          '</button>' +
        '</span>' +
      '</div>' +
      '<ul class="offline-bar-list" hidden aria-label="liste des éléments en attente"></ul>';
    // Gestion du focus : au premier affichage, on place le focus sur la barre
    if (!document.body.contains(bar) || bar.getAttribute('data-first-render') === 'true') {
      bar.setAttribute('data-first-render', 'true');
      // On stocke le focus précédent pour le restituer si on ferme le bandeau
      bar._previousFocus = document.activeElement;
    }
    bar.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-action]');
      if (!button) return;
      const action = button.dataset.action;
      // Déplacer le focus sur le bouton actionné pour l'accessibilité
      button.focus();
      if (action === 'sync') sync().catch(() => {});
      if (action === 'details') {
        const list = bar.querySelector('.offline-bar-list');
        list.hidden = !list.hidden;
        button.setAttribute('aria-expanded', String(!list.hidden));
      }
      if (action === 'discard') {
        const item = state.items.find((entry) => entry.id === button.dataset.id);
        const warning = item && item.status === 'pending' && item.attemptedAt
          ? ' Un envoi a déjà été tenté : vérifiez qu’il n’est pas déjà enregistré sur le serveur.'
          : ' Il ne sera pas envoyé au serveur.';
        if (window.confirm('Supprimer définitivement cet élément de l’appareil ?' + warning)) discard(button.dataset.id);
      }
      if (action === 'retry') Promise.resolve(retry(button.dataset.id)).catch((err) => toast(err.message, 'error'));
    });
    document.body.appendChild(bar);
    return bar;
  }

  function render() {
    if (!document.body) return;
    const nothing = state.reachable && state.pending === 0 && state.failed === 0 && !state.syncing;
    if (nothing && !bar) return;
    ensureBar();
    bar.hidden = nothing;
    if (nothing) return;

    // Réspecter prefers-reduced-motion : si activé, masquer les animations/transitions
    const prefersReducedMotion = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    bar.style.transition = prefersReducedMotion ? 'none' : '';

    const parts = [];
    if (!state.reachable) {
      parts.push(navigator.onLine === false ? 'Hors ligne' : 'Serveur injoignable');
    }
    if (state.staleSince) {
      const dateFrancais = new Date(state.staleSince).toLocaleString('fr-FR', {
        day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
      });
      parts.push('données du ' + dateFrancais);
    }
    if (state.syncing) {
      parts.push('synchronisation en cours…');
    } else if (state.authNeeded) {
      parts.push('reconnectez-vous pour synchroniser');
    }
    if (state.pending > 0 && !state.syncing) {
      parts.push(state.pending + ' en attente');
    }
    if (state.failed > 0) {
      parts.push(state.failed + ' à vérifier');
    }

    // Label ARIA complet pour les lecteurs d'écran
    const ariaLabel = [
      state.reachable ? '' : (navigator.onLine === false ? 'Hors ligne' : 'Serveur injoignable'),
      state.staleSince ? 'données du ' + new Date(state.staleSince).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '',
      state.syncing ? 'synchronisation en cours' : '',
      state.authNeeded ? 'reconnectez-vous pour synchroniser' : '',
      state.pending > 0 && !state.syncing ? state.pending + ' élément(s) en attente' : '',
      state.failed > 0 ? state.failed + ' élément(s) à vérifier' : ''
    ].filter(l => l).join(' ; ');
    bar.setAttribute('aria-label', ariaLabel);

    bar.querySelector('.offline-bar-text').textContent = parts.join(' · ');

    // Boutons : visibles selon l'état
    const syncBtn = bar.querySelector('[data-action="sync"]');
    const detailsBtn = bar.querySelector('[data-action="details"]');
    
    // Synchroniser : visible s'il y a des éléments en attente et pas de synchronisation en cours
    syncBtn.hidden = state.pending === 0 || state.syncing;
    // Détails : visible s'il y a des éléments
    detailsBtn.hidden = state.items.length === 0;

    // Le bouton Réessayer/Supprimer apparaîtra dans la liste des items (voir ci-dessous)
    // On s'assure qu'ils ne sont pas dupliqués en haut du bandeau
    // (Les boutons d'action par item sont créés dans la boucle foreach ci-dessous)

    // Liste des éléments en attente
    const list = bar.querySelector('.offline-bar-list');
    list.textContent = '';
    list.style.maxHeight = '200px'; // hauteur limitée pour le mobile
    list.style.overflowY = 'auto';
    
    state.items.forEach((item) => {
      const row = document.createElement('li');
      row.className = 'offline-bar-item';
      // Respecter prefers-reduced-motion pour la transition
      if (!prefersReducedMotion) {
        row.style.transition = 'background-color 0.2s ease, color 0.2s ease';
      }
      const title = document.createElement('span');
      title.className = 'offline-bar-item';
      const totalText = item.summary && item.summary.total != null ? ' — ' + formatMoney(item.summary.total) : '';
      title.textContent = item.label + (item.provisionalNumber ? ' ' + item.provisionalNumber : '') + (item.summary && item.summary.objet ? ' · ' + item.summary.objet : '') + totalText;
      row.appendChild(title);
      const failed = item.status === 'failed';
      const neverAttempted = item.attemptedAt == null && Number(item.attemptCount || 0) === 0;
      const itemCompany = item.companyOwner || '';
      const info = document.createElement('span');
      info.className = failed ? 'offline-bar-error' : 'offline-bar-wait';
      info.textContent = failed
        ? (item.error || 'Refusé par le serveur')
        : (neverAttempted ? 'en attente' : 'en attente — déjà envoyé');
      row.appendChild(info);
      // Pendant une synchronisation (state.syncing), aucune action (Réessayer, Supprimer) n'est
      // affichée pour AUCUN élément, y compris `failed` de la société active : le cycle peut
      // modifier chaque entrée.
      // Hors synchronisation, aucune action pour un élément d'une autre société : il reste listé
      // avec son libellé et son erreur, mais sans boutons.
      // Un élément non refusé ne propose « Supprimer » que s'il est en attente, jamais tenté
      // et de la société active ; un envoi déjà tenté ne peut plus être retiré de l'appareil.
      // Les éléments refusés (`failed`) de la société active conservent « Réessayer » et « Supprimer ».
      // Non testable en DOM dans ce harnais (document.body = null, render() sort immédiatement) :
      // règle vérifiée par revue de code, à couvrir dans un lot UI avec DOM.
      const sameCompany = itemCompany === companyOwner();
      const canDiscard = item.status === 'pending' && neverAttempted && sameCompany;
      const actions = state.syncing || !sameCompany ? []
        : (failed ? [['retry', 'Réessayer'], ['discard', 'Supprimer']]
          : (canDiscard ? [['discard', 'Supprimer']] : []));
      actions.forEach(([action, label]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'offline-bar-btn';
        button.dataset.action = action;
        button.dataset.id = item.id;
        button.textContent = label;
        button.setAttribute('aria-label', label + ' : ' + title.textContent);
        row.appendChild(button);
      });
      list.appendChild(row);
    });
  }

  async function init() {
    // --- Détection en ligne (SC-RES-05, RES-06) ---
    window.addEventListener('online', async () => {
      // 1) Réinitialiser le disque d'échec
      state.unreachableUntil = 0;
      state.backoffMs = 0;
      state.failureCount = 0;
      // 2) Marquer comme joignable (sans encore prouver)
      markReachable(true);
      // 3) Planifier une sonde unique / synchronisation si des éléments en attente
      if (state.pending > 0) {
        // Lance une sonde / revalidation unique en arrière-plan
        await probeAndResume();
      }
      schedulePrefetch();
    });

    // --- Détection hors ligne (SC-RES-01) ---
    window.addEventListener('offline', () => {
      state.reachable = false;
      render();
    });

    // --- Changement de visibilité (SC-RES-06) ---
    document.addEventListener('visibilitychange', () => {
      // Si l'onglet redevient visible, qu'on a des éléments en attente,
      // et qu'on est en ligne : tenter la reprise (sans lancer de requête si hidden/offline)
      if (!document.hidden && navigator.onLine !== false && state.pending > 0 && !state.syncing) {
        // Vérifier d'abord si le cache pendant cooldown peut servir
        // Sinon lancer la reprise normale
        probeAndResume();
      }
      // Si l'onglet devient caché : ne rien lancer si on est hors ligne ou en backoff
      if (document.hidden && navigator.onLine === false) {
        // Arrêter tout timer de retry pendant cachée
        if (retryTimer) { clearInterval(retryTimer); retryTimer = null; }
      }
    });

    // Au démarrage : état initial
    if (navigator.onLine === false) state.reachable = false;
    await Promise.all([refresh(), loadReadIndex()]);
    scheduleRetry();
    // Au démarrage en ligne, tenter la reprise si des éléments en attente
    if (navigator.onLine !== false && state.pending > 0) {
      await probeAndResume();
    }
    // Un seul cycle, différé au repos ; sans effet hors ligne, sans session ou pendant un envoi.
    schedulePrefetch();
  }
  // --- Sonde unique en arrière-plan (SC-RES-05) ---
  // Vérifie la joignabilité via GET /auth/me avec les en-têtes du client courant,
  // sans en-tête de société d'un autre compte, sans écrire de données métier.
  // En cas de succès : reachable=true, staleSince=null, backoff réinitialisé,
  // événement sf:offline-state émis, si des éléments en attente et onglet visible,
  // une synchronisation unique est planifiée.
  // En cas d'échec : le backoff augmente jusqu'à 60 s ; la sonde n'est pas relancée
  // avant unreachableUntil.
  let probeInFlight = false;
  async function probeAndResume() {
    if (probeInFlight) return;
    if (!userId()) return;
    probeInFlight = true;
    try {
      const bearer = clientUtiliseBearer();
      const headers = Object.assign({
        'Content-Type': 'application/json',
        'X-SF-Client': bearer ? 'native' : 'web'
      }, Api.authHeaders({ companyOwner: false, csrf: false }));
      // Route sans effet de bord : /auth/me, pas d'en-tête X-SF-Company-Owner
      const res = await fetchWithTimeout(API_BASE + '/auth/me', {
        method: 'GET',
        headers,
        credentials: bearer ? 'omit' : 'same-origin'
      });
      const ok = res.ok || (res.status >= 200 && res.status < 300);
      if (ok) {
        // Serveur joignable : réinitialiser backoff et état
        markReachable(true);
        state.staleSince = null;
        state.lastSyncAt = Date.now();
        // Événement d'état observable (sans données sensibles)
        if (typeof showToast === 'function') showToast('Serveur joignable', 'success');
        // Si des éléments en attente et onglet visible, planifier synchronisation unique
        if (state.pending > 0 && !document.hidden && navigator.onLine !== false && !state.syncing) {
          scheduleSyncIfPending();
        }
      } else {
        // Serveur inaccessible : augmenter backoff
        markReachable(false);
        // La sonde n'est pas relancée avant unreachableUntil
        if (state.unreachableUntil > Date.now() && !state.syncing) {
          // Rien de plus à faire : le backoff gérerera le réessai
        }
      }
    } catch (_) {
      // Erreur réseau : traiter comme serveur inaccessible
      markReachable(false);
    } finally {
      probeInFlight = false;
    }
  }

  // Planifier synchronisation en attente (un seul timer 30 s, remplacé non empilé)
  function scheduleSyncIfPending() {
    // Arrêter tout timer existant
    if (retryTimer) { clearInterval(retryTimer); retryTimer = null; }
    // Démarrer un timer 30 s qui réessaiera tant qu'il y a des éléments en attente
    if (state.pending > 0) {
      clearInterval(retryTimer);
      retryTimer = setInterval(() => {
        if (state.pending > 0 && navigator.onLine !== false && !document.hidden && !state.syncing) {
          sync().catch(() => {});
        }
      }, 30000);
    }
  }

  // `Api` est déclaré plus bas dans ce fichier : l'initialisation attend la fin de son évaluation.
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else Promise.resolve().then(init);

  return { MSG_OFFLINE_GENERIC, MSG_ACTION_ONLINE, READ_TTL_MS, READ_CACHE_BUDGET_BYTES, MAX_READ_ENTRY_BYTES, canQueue, queueWrite, newKey, cacheWrite, cacheRead, cacheWriteInScope, cacheReadInScope, clearReadCache, clearReadCacheFor, metaRead, metaWrite, parsePrefetchTargets, savePrefetchTargets, getPrefetchState, schedulePrefetch, prefetchNow, cancelPrefetch, getStorageStats, overlayPending, isQueuedEditable, editQueued, deleteQueued, retry, hasLocalRef: (body) => hasUnresolvedLocalRef(body, {}), fetchWithTimeout, markReachable, noteStale, sync, state, REQUEST_TIMEOUT_MS };
})();

const Api = {
  // Vrai uniquement pour les clients qui doivent conserver un jeton Bearer lisible :
  // application native Capacitor, API servie sur une autre origine, rendu PDF interne.
  // Toujours faux dans le navigateur web same-origin, où la session vit dans le cookie HttpOnly.
  utiliseBearer() {
    return clientUtiliseBearer();
  },
  token() {
    // En mode web, le JWT est dans le cookie HttpOnly : il n'est volontairement pas lisible ici.
    if (!clientUtiliseBearer()) return null;
    return localStorage.getItem('sf_token');
  },
  // Point unique de construction des en-têtes d'authentification. Le jeton Bearer n'est
  // ajouté qu'en mode natif / rendu interne ; l'en-tête anti-CSRF accompagne toutes les
  // requêtes, car le serveur l'exige pour toute mutation authentifiée par cookie.
  authHeaders({ companyOwner = false, csrf = true } = {}) {
    const headers = {};
    if (csrf) headers['X-Requested-With'] = 'SamaFacturePro';
    const token = this.token();
    if (token) headers['Authorization'] = 'Bearer ' + token;
    if (companyOwner) {
      const owner = localStorage.getItem('sf_company_owner');
      if (owner) headers['X-SF-Company-Owner'] = owner;
    }
    return headers;
  },
  // Enregistre le profil (cache d'affichage, non secret). Le jeton n'est conservé que pour
  // les clients Bearer (Capacitor) ; en web, tout jeton résiduel d'une ancienne version est
  // purgé du localStorage — la session est portée par le cookie HttpOnly posé par le serveur.
  setSession(token, user) {
    if (clientUtiliseBearer() && token) localStorage.setItem('sf_token', token);
    else localStorage.removeItem('sf_token');
    if (user) localStorage.setItem('sf_user', JSON.stringify(user));
  },
  updateUser(user) {
    if (user) localStorage.setItem('sf_user', JSON.stringify(user));
  },
  clearSession({ remote = true } = {}) {
    const bearer = clientUtiliseBearer();
    const sessionToken = bearer ? localStorage.getItem('sf_token') : null;
    localStorage.removeItem('sf_token');
    localStorage.removeItem('sf_user');
    localStorage.removeItem('sf_company_owner');
    // Les copies de lecture des données de l'entreprise et leurs métadonnées (`reads` + `meta`)
    // ne restent pas sur l'appareil après déconnexion ; la file des saisies non envoyées et la
    // correspondance des identifiants sont conservées (voir Offline.clearReadCache).
    Offline.clearReadCache();
    if (!remote) return;
    // Best-effort : la déconnexion locale reste immédiate. En web, le cookie HttpOnly est
    // effacé et le jeton révoqué côté serveur (users.token_version incrémenté).
    const headers = { 'X-Requested-With': 'SamaFacturePro' };
    if (sessionToken) headers.Authorization = 'Bearer ' + sessionToken;
    fetch(API_BASE + '/auth/logout', {
      method: 'POST',
      headers,
      credentials: bearer ? 'omit' : 'same-origin'
    }).catch(() => {});
  },
  // Déconnexion explicite : attend la révocation serveur (cookie effacé + token_version
  // incrémenté) avant de vider l'état local, pour qu'une navigation immédiate n'interrompe
  // pas la requête. used by the logout button and account closure.
  async logout() {
    const bearer = clientUtiliseBearer();
    const sessionToken = bearer ? localStorage.getItem('sf_token') : null;
    const headers = { 'X-Requested-With': 'SamaFacturePro' };
    if (sessionToken) headers.Authorization = 'Bearer ' + sessionToken;
    try {
      await fetch(API_BASE + '/auth/logout', {
        method: 'POST',
        headers,
        credentials: bearer ? 'omit' : 'same-origin',
        keepalive: true
      });
    } catch (_) { /* la session locale est tout de même effacée */ }
    this.clearSession({ remote: false });
  },
  currentUser() {
    const raw = localStorage.getItem('sf_user');
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (error) {
      // Une session locale corrompue ne doit jamais casser l'initialisation de la page.
      this.clearSession({ remote: false });
      return null;
    }
  },
  // Vérifie auprès du serveur qu'une session valide existe (cookie HttpOnly en web, jeton
  // local en natif) et rafraîchit le profil en cache. Hors ligne (réseau injoignable), le
  // cache local fait foi pour ne pas casser la consultation hors ligne.
  async hasSession() {
    if (clientUtiliseBearer()) return Boolean(localStorage.getItem('sf_token'));
    try {
      const res = await fetch(API_BASE + '/auth/me', {
        headers: { 'X-Requested-With': 'SamaFacturePro' },
        credentials: 'same-origin',
        cache: 'no-store'
      });
      if (res.status === 401 || res.status === 403) return false;
      if (!res.ok) return Boolean(this.currentUser());
      const data = await res.json();
      if (data && data.user) this.updateUser(data.user);
      return true;
    } catch (_) {
      return Boolean(this.currentUser());
    }
  },
  // Utilisé par les pages de connexion / inscription / accueil : redirige seulement si une
  // session valide est réellement ouverte (côté serveur en web, jeton local en natif).
  async redirectIfAuthenticated(callback) {
    if (clientUtiliseBearer()) {
      if (this.token()) { callback(); return true; }
      return false;
    }
    const ok = await this.hasSession();
    if (ok) { callback(); return true; }
    return false;
  },
  async request(path, { method = 'GET', body } = {}) {
    const bearer = clientUtiliseBearer();
    // Les réponses d'administration contiennent des informations privées : elles ne doivent
    // jamais être conservées dans le cache hors ligne partagé ni relues depuis une copie périmée.
    const adminPrivateRead = String(method).toUpperCase() === 'GET' && (path === '/admin' || String(path).startsWith('/admin/'));
    const bypassReadCache = adminPrivateRead || path === '/public/platform-notice' || path === '/public/page-visibility';
    const headers = Object.assign({ 'Content-Type': 'application/json' }, this.authHeaders());
    // Contrat de réponse d'authentification : le web ne reçoit jamais le JWT dans le corps
    // JSON (il reste dans le cookie HttpOnly) ; les clients natifs gardent le champ token.
    headers['X-SF-Client'] = bearer ? 'native' : 'web';
    const companyOwner = localStorage.getItem('sf_company_owner');
    if (companyOwner) headers['X-SF-Company-Owner'] = companyOwner;

    // Création pouvant être mise en file d'attente hors ligne : la clé d'idempotence est fixée ici et
    // reste la même pour l'envoi direct comme pour tout renvoi ultérieur depuis la file.
    const queueable = Offline.canQueue(path, method);
    let idempotencyKey = null;
    if (queueable) {
      idempotencyKey = Offline.newKey();
      headers['Idempotency-Key'] = idempotencyKey;
      // Le navigateur sait déjà qu'il n'y a pas de réseau : inutile d'attendre un échec.
      if (navigator.onLine === false) return Offline.queueWrite(path, method, body, idempotencyKey);
      // Client ou produit pas encore synchronisé : le serveur ne connaît pas l'identifiant local.
      // La saisie passe par la file, qui envoie d'abord la dépendance puis remappe l'identifiant.
      if (Offline.hasLocalRef(body)) {
        const queued = await Offline.queueWrite(path, method, body, idempotencyKey);
        Offline.sync().catch(() => {});
        return queued;
      }
    }

    // Lecture : si le serveur ne répond pas, la dernière copie connue est servie.
    const serveFromCache = async () => {
      if (bypassReadCache) return null;
      const cached = await Offline.cacheRead(path);
      if (!cached) return null;
      Offline.noteStale(cached.savedAt);
      return Offline.overlayPending(path, cached.data);
    };

    let res;
    try {
      const fetchOptions = {
        method,
        headers,
        credentials: bearer ? 'omit' : 'same-origin',
        body: body ? JSON.stringify(body) : undefined
      };
      if (bypassReadCache) fetchOptions.cache = 'no-store';
      res = await Offline.fetchWithTimeout(
        API_BASE + path,
        fetchOptions,
        (method === 'GET' || queueable) ? Offline.REQUEST_TIMEOUT_MS : 0
      );
    } catch (networkErr) {
      Offline.markReachable(false);
      // L'envoi a été réellement tenté : la saisie mise en file est marquée tentée et verrouillée.
      if (queueable) return Offline.queueWrite(path, method, body, idempotencyKey, { attempted: true });
      if (method === 'GET') {
        const fallback = await serveFromCache();
        if (fallback) return fallback;
      }
      // Le serveur n'est pas joignable. Message différent selon le contexte (voir
      // AUDIT_QUALITE.md §2.1) : en développement local, les indications techniques
      // (npm start, port...) aident réellement ; envoyées telles quelles à un vrai client en
      // production après une coupure réseau, elles ne veulent rien dire pour lui.
      if (navigator.onLine === false) {
        throw new Error(method === 'GET' ? Offline.MSG_OFFLINE_GENERIC : Offline.MSG_ACTION_ONLINE);
      }
      throw new Error(estEnLocal()
        ? "Impossible de contacter le serveur SUNUPILOT. Vérifiez que le serveur Node est démarré (npm start) " +
          "et que vous accédez au site via http://localhost:4000 (et non via Live Server ou un autre port)."
        : "Impossible de contacter le serveur. Vérifiez votre connexion internet et réessayez dans un instant.");
    }

    // Serveur tombé derrière son proxy (502/503/504 sans corps JSON de l'application) : même
    // traitement qu'un réseau coupé.
    if ([502, 503, 504].includes(res.status) && !(res.headers.get('content-type') || '').includes('application/json')) {
      Offline.markReachable(false);
      // Envoi réellement tenté (réponse proxy non JSON) : saisie marquée tentée et verrouillée.
      if (queueable) return Offline.queueWrite(path, method, body, idempotencyKey, { attempted: true });
      if (method === 'GET') {
        const fallback = await serveFromCache();
        if (fallback) return fallback;
      }
    } else {
      Offline.markReachable(true);
    }

    const contentType = res.headers.get('content-type') || '';
    let data = {};
    if (contentType.includes('application/json')) {
      try { data = await res.json(); } catch (e) { /* corps vide ou invalide */ }
    } else {
      // La réponse n'est pas du JSON : en local, c'est presque toujours le signe qu'on n'est pas
      // sur le bon serveur/port (ex: Live Server sur le port 5500 au lieu du serveur Node sur le
      // port 4000, qui renvoie une page HTML d'erreur au lieu d'une réponse de l'API).
      if (!res.ok) {
        throw new Error(estEnLocal()
          ? `Le serveur a répondu ${res.status} (${res.statusText}) sans données JSON pour ${API_BASE + path}. ` +
            "Assurez-vous d'ouvrir l'application via http://localhost:4000 (démarré avec 'npm start' dans le dossier server/), " +
            "et non via Live Server ou un autre serveur statique."
          : "Une erreur inattendue est survenue en contactant le serveur. Veuillez réessayer, ou contacter le support si le problème persiste.");
      }
    }

    if (res.status === 401) {
      // Un échec de connexion (mauvais identifiants) ou une route publique d'authentification
      // n'est pas une fin de session : on ne vide pas l'état local ni ne redirige pour elles.
      const routesPubliquesAuth = new Set([
        '/auth/login', '/auth/register', '/auth/google',
        '/auth/mot-de-passe-oublie', '/auth/reinitialiser-mot-de-passe',
        '/auth/verifier-email', '/auth/renvoyer-verification-public'
      ]);
      const estRouteAuth = routesPubliquesAuth.has(path);
      if (!estRouteAuth) {
        this.clearSession();
        if (!location.pathname.endsWith('login.html')) {
          location.href = 'login.html';
        }
      }
    }
    if (!res.ok) {
      throw new Error(data.error || `Erreur ${res.status} : une erreur est survenue.`);
    }
    if (method === 'GET' && !bypassReadCache && contentType.includes('application/json')) {
      // La copie en cache reste la réponse brute du serveur ; l'overlay n'est appliqué qu'à la
      // réponse rendue, pour que les saisies `pending`/`failed` de la société active restent
      // visibles dans les listes même quand le serveur répond (SC-UI-03).
      Offline.cacheWrite(path, data).catch(() => {});
      try {
        return await Offline.overlayPending(path, data);
      } catch (_) { /* la liste serveur reste exploitable */ }
    }
    return data;
  },
  get(path) { return this.request(path); },
  post(path, body) { return this.request(path, { method: 'POST', body }); },
  put(path, body) { return this.request(path, { method: 'PUT', body }); },
  del(path) { return this.request(path, { method: 'DELETE' }); },
  // Point unique des téléchargements binaires authentifiés (PDF, CSV, Excel, JSON…) : en-têtes
  // d'auth via authHeaders (sans CSRF, GET sans effet de bord), erreur serveur remontée en
  // Error (avec .status), enregistrement via un lien temporaire. Les pages n'appellent plus
  // fetch(...).blob() elles-mêmes.
  //  - filename : nom de repli (le Content-Disposition du serveur prime si preferDisposition)
  //  - errorMessage : texte (ou fonction(res)) si le serveur ne fournit pas de message
  //  - validate(blob, res) : lève une Error pour refuser un contenu (vide, mauvais type…)
  async download(path, { filename = 'telechargement', companyOwner = false, accept, cache,
    errorMessage = 'Téléchargement impossible.', validate, preferDisposition = false,
    revokeAfterMs = 60000 } = {}) {
    const headers = this.authHeaders({ companyOwner, csrf: false });
    if (accept) headers.Accept = accept;
    const init = { method: 'GET', headers, credentials: 'same-origin' };
    if (cache) init.cache = cache;
    const res = await fetch(API_BASE + path, init);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      const fallback = typeof errorMessage === 'function' ? errorMessage(res) : errorMessage;
      const err = new Error((data && data.error) || fallback);
      err.status = res.status;
      throw err;
    }
    const blob = await res.blob();
    if (validate) validate(blob, res);
    let name = filename;
    if (preferDisposition) {
      const disposition = (res.headers.get('content-disposition') || '').match(/filename="?([^";]+)"?/i);
      if (disposition && disposition[1]) name = disposition[1];
    }
    this.saveBlob(blob, name, revokeAfterMs);
    return { blob, response: res, filename: name };
  },
  // Certains navigateurs démarrent la lecture après le clic : une révocation immédiate peut
  // produire un fichier vide ou interrompu, d'où le délai.
  saveBlob(blob, filename, revokeAfterMs = 60000) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), revokeAfterMs);
  }
};

// Déconnexion depuis n'importe quel bouton de l'interface : attend la révocation serveur
// puis redirige vers la page de connexion.
function seDeconnecter() {
  return Api.logout().finally(() => { location.href = 'login.html'; });
}

function requireAuthPage() {
  if (clientUtiliseBearer()) {
    if (!Api.token()) {
      location.href = 'login.html';
    }
    return;
  }
  // Web : le cookie HttpOnly est invisible pour JavaScript ; la présence du profil en cache
  // n'est qu'un indice d'affichage et ne prouve pas que la session est encore valide. On
  // interroge le serveur (/auth/me) sans bloquer le rendu : les appels API redirigent aussi
  // vers la connexion en cas de 401. Hors ligne, hasSession() s'appuie sur le cache local.
  const verification = Api.hasSession().then((ok) => {
    if (!ok && !location.pathname.endsWith('login.html')) location.href = 'login.html';
    return ok;
  });
  window.__sfSessionCheck = verification;
  return verification;
}

function formatMontant(n, devise, userOverride) {
  const user = userOverride && typeof userOverride === 'object'
    ? userOverride
    : Api.currentUser() || {};
  const currency = String(devise || user.devise || 'FCFA').trim().toUpperCase();
  // Garder le même contrat que server/utils/money-format.js :
  // FCFA/XOF et les autres devises sans unité mineure ne montrent jamais de centimes.
  const zeroDecimalCurrencies = new Set([
    'FCFA', 'XOF', 'XAF', 'BIF', 'CDF', 'DJF', 'KMF', 'GNF', 'RWF', 'UGX', 'JPY'
  ]);
  const zeroDecimals = zeroDecimalCurrencies.has(currency);
  const locale = zeroDecimals ? 'fr-FR' : (user.locale || (user.langue === 'en' ? 'en' : 'fr-FR'));
  const decimals = zeroDecimals ? 0 : 2;
  const val = Number(n || 0).toLocaleString(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
  return `${val} ${currency}`;
}

function formatDate(iso, userOverride) {
  if (!iso) return '—';
  const user = userOverride && typeof userOverride === 'object'
    ? userOverride
    : Api.currentUser() || {};
  const locale = user.locale || 'fr-FR';
  const timeZone = user.fuseau_horaire || 'UTC';
  const format = user.format_date || 'dd/MM/yyyy';
  const source = String(iso);
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(source);
  if (dateOnly) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(source);
    const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
    const check = new Date(Date.UTC(year, month - 1, day));
    if (check.getUTCFullYear() !== year || check.getUTCMonth() + 1 !== month || check.getUTCDate() !== day) {
      return iso;
    }
    // A SQL DATE is a civil calendar date, not an instant. Format its components
    // directly so UTC offsets (including dates far east/west of UTC) cannot shift the day.
    if (format === 'yyyy-MM-dd') return source;
    if (format === 'MM/dd/yyyy') return String(month).padStart(2, '0') + '/' + String(day).padStart(2, '0') + '/' + year;
    return String(day).padStart(2, '0') + '/' + String(month).padStart(2, '0') + '/' + year;
  }

  // MySQL DATETIME strings are stored in UTC. Safari/iOS does not reliably parse
  // the space separator, so normalize it and state the UTC offset explicitly.
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?$/.test(source)
    ? source.replace(' ', 'T') + 'Z'
    : source;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return iso;
  if (format === 'yyyy-MM-dd') {
    return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(date);
  }
  if (format === 'MM/dd/yyyy') {
    return new Intl.DateTimeFormat('en-US', { month: '2-digit', day: '2-digit', year: 'numeric', timeZone }).format(date);
  }
  // The selected date pattern takes precedence over the language of the interface.
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone }).format(date);
}
function dateCivileAujourdhui(timeZone, now = new Date()) {
  const user = Api.currentUser() || {};
  const zone = timeZone || user.fuseau_horaire || 'Africa/Dakar';

  function formatInZone(candidateZone) {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', {
        timeZone: candidateZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).formatToParts(now)
        .filter(part => ['year', 'month', 'day'].includes(part.type))
        .map(part => [part.type, part.value])
    );
    return parts.year + '-' + parts.month + '-' + parts.day;
  }

  try {
    return formatInZone(zone);
  } catch (_) {
    // Une ancienne configuration de fuseau invalide ne doit pas bloquer la saisie.
    return formatInZone('UTC');
  }
}

function statutBadge(statut) {
  const map = {
    payee: ['badge-payee', 'Payée'],
    en_attente: ['badge-attente', 'En attente'],
    en_retard: ['badge-retard', 'En retard'],
    annulee: ['badge-annulee', 'Annulée']
  };
  const [cls, label] = map[statut] || ['badge-attente', statut];
  return `<span class="badge ${cls}">${label}</span>`;
}

function initials(nom) {
  if (!nom) return '?';
  return nom.split(' ').filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
}

// Échappe le texte avant insertion dans du innerHTML, pour empêcher qu'un nom de client,
// une note, ou tout autre champ saisi par l'utilisateur ne soit interprété comme du HTML/JS
// (protection contre les failles XSS). À utiliser pour TOUTE donnée venant de l'API/du serveur
// insérée via innerHTML (sauf le HTML volontairement généré par l'application elle-même).
function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// Affiche un bandeau d'erreur visible en haut de la page (au lieu d'un échec silencieux
// visible seulement dans la console développeur).
function showFatalError(message) {
  const main = document.querySelector('.main-content') || document.body;
  const box = document.createElement('div');
  box.className = 'error-box';
  box.style.marginBottom = '18px';
  box.setAttribute('role', 'alert'); // annoncé automatiquement par les lecteurs d'écran
  box.textContent = message;
  main.prepend(box);
}

// Conteneur partagé par toutes les notifications de la page — leur permet de s'empiler
// proprement (auparavant, deux notifications rapprochées se superposaient exactement au
// même endroit, faute d'un tel conteneur).
let _toastContainer = null;
function _getToastContainer() {
  if (!_toastContainer || !document.body.contains(_toastContainer)) {
    _toastContainer = document.createElement('div');
    _toastContainer.className = 'toast-container';
    document.body.appendChild(_toastContainer);
  }
  return _toastContainer;
}

/**
 * Affiche une notification temporaire (disparaît après 4s). type: 'success' (défaut),
 * 'error' ou 'info'. À la différence de showFatalError (bandeau persistant intégré à la
 * page), un toast flotte au-dessus du contenu et disparaît de lui-même — pour une
 * confirmation qui n'exige pas d'action de l'utilisateur.
 */
function showToast(message, type = 'success') {
  const container = _getToastContainer();
  const box = document.createElement('div');
  box.className = `toast toast-${type}`;
  box.setAttribute('role', type === 'error' ? 'alert' : 'status');
  box.textContent = message;
  container.appendChild(box);

  // La transition CSS peut être interrompue ou retargetée si plusieurs notifications
  // apparaissent rapidement ; contrairement à animationend, elle ne redémarre pas du début.
  const reveal = () => {
    if (box.isConnected) box.classList.add('is-visible');
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(reveal);
  else setTimeout(reveal, 0);

  setTimeout(() => {
    if (!box.isConnected) return;
    box.classList.add('toast-leaving');
    // Nettoyage indépendant de transitionend : fonctionne aussi en onglet inactif
    // et avec prefers-reduced-motion.
    setTimeout(() => box.remove(), 220);
  }, 4000);
}

// Petite notification de succès, discrète et temporaire — pour confirmer une action
// réussie sans la confondre avec un message d'erreur. Conservée telle quelle (plutôt que
// remplacée partout par showToast) pour ne pas avoir à modifier chaque page qui l'appelle
// déjà.
function showSuccessNotice(message) {
  showToast(message, 'success');
}

// ---------- Accessibilité des modales (id se terminant par "modal") ----------
// Fonctionne automatiquement sur toutes les pages, sans rien à modifier dans leur code :
// on observe les changements de style des éléments [id$="modal"] pour détecter leur
// ouverture/fermeture (elles basculent toutes entre display:none et display:flex).
let _dernierElementFocuse = null;
let _gestionnaireClavierModale = null;

function _elementsFocusables(conteneur) {
  return Array.from(conteneur.querySelectorAll(
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )).filter(el => el.offsetParent !== null); // ignore les éléments cachés
}

function _ouvrirModaleAccessible(modale) {
  _dernierElementFocuse = document.activeElement;

  modale.setAttribute('role', 'dialog');
  modale.setAttribute('aria-modal', 'true');
  const titre = modale.querySelector('h3, h2');
  if (titre) {
    if (!titre.id) titre.id = 'titre-modale-' + Math.random().toString(36).slice(2, 9);
    modale.setAttribute('aria-labelledby', titre.id);
  }

  const focusables = _elementsFocusables(modale);
  if (focusables.length) focusables[0].focus();

  // Piège le Tab à l'intérieur de la modale tant qu'elle est ouverte (le focus clavier
  // ne doit jamais "s'échapper" vers le contenu de la page en dessous).
  _gestionnaireClavierModale = (e) => {
    if (e.key !== 'Tab') return;
    const items = _elementsFocusables(modale);
    if (!items.length) return;
    const premier = items[0];
    const dernier = items[items.length - 1];
    if (e.shiftKey && document.activeElement === premier) {
      e.preventDefault(); dernier.focus();
    } else if (!e.shiftKey && document.activeElement === dernier) {
      e.preventDefault(); premier.focus();
    }
  };
  document.addEventListener('keydown', _gestionnaireClavierModale);
}

function _fermerModaleAccessible() {
  if (_gestionnaireClavierModale) {
    document.removeEventListener('keydown', _gestionnaireClavierModale);
    _gestionnaireClavierModale = null;
  }
  // Rend le focus à l'élément qui avait ouvert la modale (ex: le bouton "Modifier"),
  // pour que la navigation clavier reprenne exactement là où l'utilisateur en était.
  if (_dernierElementFocuse && document.contains(_dernierElementFocuse)) {
    _dernierElementFocuse.focus();
  }
  _dernierElementFocuse = null;
}

function _initAccessibiliteModales() {
  // Les dialogues qui gèrent eux-mêmes leur focus et la touche Échap sont exclus
  // du gestionnaire générique pour éviter deux pièges de focus concurrents.
  document.querySelectorAll('[id$="modal"]:not([data-focus-managed="true"])').forEach((modale) => {
    let visible = getComputedStyle(modale).display !== 'none';
    new MutationObserver(() => {
      const maintenantVisible = getComputedStyle(modale).display !== 'none';
      if (maintenantVisible && !visible) _ouvrirModaleAccessible(modale);
      else if (!maintenantVisible && visible) _fermerModaleAccessible();
      visible = maintenantVisible;
    }).observe(modale, { attributes: true, attributeFilter: ['style'] });
  });
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', _initAccessibiliteModales);
} else {
  _initAccessibiliteModales();
}

// Ferme les modales génériques avec Échap. Les dialogues qui ont leur propre
// gestion clavier (data-focus-managed) doivent traiter la touche eux-mêmes.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const focusManagedDialogIsOpen = Array.from(
    document.querySelectorAll('[data-focus-managed="true"]')
  ).some(modale => getComputedStyle(modale).display !== 'none');
  if (focusManagedDialogIsOpen) return;

  document.querySelectorAll('[id$="modal"]:not([data-focus-managed="true"])').forEach((m) => {
    if (getComputedStyle(m).display !== 'none') m.style.display = 'none';
  });
});
// Désactive un bouton et affiche un texte de chargement pendant une action asynchrone,
// pour empêcher un double-clic de soumettre deux fois le même formulaire (double facture,
// double paiement, etc.). Retourne une fonction à appeler pour restaurer l'état initial.
function setButtonLoading(btn, loadingText) {
  if (!btn || btn.disabled) return () => {};
  const original = btn.innerHTML;
  btn.dataset.originalHtml = original;
  btn.disabled = true;
  btn.classList.add('btn-loading');
  btn.setAttribute('aria-busy', 'true');
  if (loadingText) {
    btn.setAttribute('aria-label', loadingText); // annoncé par les lecteurs d'écran
    btn.textContent = loadingText;
  }
  return () => {
    btn.disabled = false;
    btn.classList.remove('btn-loading');
    btn.removeAttribute('aria-busy');
    btn.removeAttribute('aria-label');
    btn.innerHTML = btn.dataset.originalHtml ?? original;
  };
}

// Affiche les contrôles de pagination (Précédent / indicateur de page / Suivant) dans le
// conteneur donné, et appelle `onPageChange(nouvellePage)` au clic. `pagination` est
// l'objet { page, limite, total, total_pages } renvoyé par l'API à côté des résultats.
function renderPagination(containerId, pagination, onPageChange) {
  const el = document.getElementById(containerId);
  if (!el) return;

  if (!pagination || pagination.total_pages <= 1) {
    el.innerHTML = '';
    return;
  }

  const { page, total_pages, total } = pagination;
  el.innerHTML = `
    <div style="display:flex; align-items:center; justify-content:space-between; gap:12px; padding:14px 4px; flex-wrap:wrap;">
      <span style="font-size:0.82rem; color:var(--ink-soft);">${total} résultat${total > 1 ? 's' : ''} — page ${page} / ${total_pages}</span>
      <div style="display:flex; gap:8px;">
        <button type="button" class="btn btn-sm btn-outline" id="pagination-prev" ${page <= 1 ? 'disabled' : ''}>${Icon('arrow-left')} Précédent</button>
        <button type="button" class="btn btn-sm btn-outline" id="pagination-next" ${page >= total_pages ? 'disabled' : ''}>Suivant ${Icon('arrow-right')}</button>
      </div>
    </div>
  `;
  document.getElementById('pagination-prev')?.addEventListener('click', () => onPageChange(page - 1));
  document.getElementById('pagination-next')?.addEventListener('click', () => onPageChange(page + 1));
}