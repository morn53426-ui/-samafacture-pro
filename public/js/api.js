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
  const DB_VERSION = 1;
  const QUEUE_LIMIT = 200;
  const REQUEST_TIMEOUT_MS = 15000;
  const RETRY_INTERVAL_MS = 30000;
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
        if (request) request.onsuccess = () => { result = request.result; };
        transaction.oncomplete = () => resolve(result);
        transaction.onerror = () => resolve(undefined);
        transaction.onabort = () => resolve(undefined);
      } catch (_) { resolve(undefined); }
    });
  }

  // ----- Contexte (utilisateur et société actifs) -----
  function userId() { const user = Api.currentUser(); return user && user.id != null ? String(user.id) : ''; }
  function companyOwner() { return localStorage.getItem('sf_company_owner') || ''; }
  function scopeFor(ownerUserId, ownerCompany) { return String(ownerUserId || '') + ':' + String(ownerCompany || ''); }
  function scope() { return scopeFor(userId(), companyOwner()); }
  function pathOnly(path) { return String(path).split('?')[0]; }

  function newKey() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    const bytes = new Uint8Array(16);
    (window.crypto || {}).getRandomValues ? window.crypto.getRandomValues(bytes) : bytes.forEach((_, i) => { bytes[i] = Math.floor(Math.random() * 256); });
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  // ----- Cache de lecture -----
  function isCacheable(path) {
    const p = pathOnly(path);
    return !NEVER_CACHE.some((pattern) => pattern.test(p));
  }

  function cacheWrite(path, data) {
    if (!userId() || !isCacheable(path)) return;
    tx('reads', 'readwrite', (store) => store.put({ key: scope() + '|' + path, savedAt: Date.now(), data }));
  }

  async function cacheRead(path) {
    if (!userId() || !isCacheable(path)) return null;
    const row = await tx('reads', 'readonly', (store) => store.get(scope() + '|' + path));
    return row || null;
  }

  // Appelé à la déconnexion : les copies de lecture (données de l'entreprise) ne restent pas sur
  // l'appareil. La file d'attente n'est PAS purgée : ce sont les saisies de l'utilisateur qui n'ont
  // pas encore été envoyées au serveur.
  function clearReadCache() {
    tx('reads', 'readwrite', (store) => store.clear());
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

  // Total TTC d'un document en attente, en centimes entiers, avec la même sémantique que
  // computeTotals côté serveur (server/routes/factures.js) : chaque ligne est arrondie au
  // centime, la remise est plafonnée au sous-total puis répartie au prorata, et la TVA est
  // calculée sur la base NETTE de remise avant d'être arrondie une seule fois au document.
  // Un simple sous-total − remise + TVA brute afficherait un montant trop élevé hors ligne.
  function documentTotal(body) {
    const lines = Array.isArray(body && body.lignes) ? body.lignes : [];
    const cents = (value) => {
      const n = Number(value);
      return Number.isFinite(n) ? Math.round(n * 100) : 0;
    };
    const linesCents = lines.map((l) => ({
      ht: cents((Number(l.quantite) || 0) * (Number(l.prix_unitaire) || 0)),
      tva: Math.round((Number(l.tva) || 0) * 100)
    }));
    const subtotal = linesCents.reduce((sum, l) => sum + l.ht, 0);
    const discount = Math.min(Math.max(cents(body.remise), 0), subtotal);
    // Même répartition que le serveur : parts entières, puis centimes restants aux plus
    // grands restes (index croissant en cas d'égalité, comme le tri stable côté serveur).
    const allocations = linesCents.map((l, index) => {
      const numerator = discount * l.ht;
      return {
        index,
        part: subtotal > 0 ? Math.floor(numerator / subtotal) : 0,
        reste: subtotal > 0 ? numerator % subtotal : 0
      };
    });
    let remaining = discount - allocations.reduce((sum, a) => sum + a.part, 0);
    const order = allocations
      .filter((a) => a.part < linesCents[a.index].ht)
      .sort((a, b) => (b.reste - a.reste) || (a.index - b.index));
    for (const allocation of order) {
      if (remaining <= 0) break;
      allocation.part += 1;
      remaining -= 1;
    }
    const vatNumerator = allocations.reduce(
      (sum, a) => sum + (linesCents[a.index].ht - a.part) * linesCents[a.index].tva,
      0
    );
    const vat = Math.round(vatNumerator / 10000);
    return (subtotal - discount + vat + cents(body.frais_livraison)) / 100;
  }

  async function queueWrite(path, method, body, idempotencyKey) {
    const info = target(path, method);
    if (!info) throw new Error(MSG_ACTION_ONLINE);
    if (!userId()) throw new Error(MSG_OFFLINE_GENERIC);
    const current = await queueItems();
    if (current.length >= QUEUE_LIMIT) {
      throw new Error('Trop d’éléments sont en attente de synchronisation (' + QUEUE_LIMIT + '). Reconnectez-vous pour les envoyer avant d’en créer d’autres.');
    }
    const localId = 'local-' + newKey();
    const isDoc = info.key === 'facture';
    const item = {
      id: localId,
      userId: userId(),
      companyOwner: companyOwner(),
      path: pathOnly(path),
      method,
      body: body || {},
      idempotencyKey,
      createdAt: Date.now(),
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
      const mine = items.filter((item) => item.kind === 'facture' && item.status === 'pending' && ((item.body && item.body.type) === 'devis' ? 'devis' : 'facture') === wantedType);
      if (!mine.length) return data;
      const pendingRows = mine.reverse().map((item) => ({
        id: item.id,
        numero: item.provisionalNumber,
        client_nom: clientNames[String(item.body.client_id)] || null,
        date_emission: item.body.date_emission || null,
        date_echeance: item.body.date_echeance || null,
        total: item.summary && item.summary.total != null ? item.summary.total : 0,
        montant_paye: 0,
        statut: 'a_synchroniser',
        offline_pending: true
      }));
      return Object.assign({}, data, { factures: pendingRows.concat(data.factures) });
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
    state.syncing = true;
    state.authNeeded = false;
    render();

    for (const item of items) {
      // Les correspondances sont strictement propres au compte ET à la société d'origine.
      // La file est synchronisée globalement, mais un identifiant local d'une autre société
      // ne doit jamais être remappé dans le corps d'une requête de cette société.
      const itemScope = scopeFor(item.userId, item.companyOwner);
      const idmap = idmaps[itemScope] || (idmaps[itemScope] = {});
      // Un client ou un produit créé hors ligne a été refusé (ou supprimé) : l'élément qui s'y rattache ne
      // doit pas partir avec un identifiant local que le serveur ne connaît pas.
      if (hasUnresolvedLocalRef(item.body, idmap)) {
        item.status = 'failed';
        item.error = 'Dépend d’un client ou d’un produit créé hors ligne qui n’a pas été enregistré. Corrigez ou supprimez-le d’abord.';
        await tx('queue', 'readwrite', (store) => store.put(item));
        failed++;
        continue;
      }
      const headers = Object.assign({
        'Content-Type': 'application/json',
        'Idempotency-Key': item.idempotencyKey,
        'X-SF-Client': bearer ? 'native' : 'web'
      }, Api.authHeaders());
      if (item.companyOwner) headers['X-SF-Company-Owner'] = item.companyOwner;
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
        if (created && created.id != null) {
          idmap[item.id] = created.id;
          await tx('idmap', 'readwrite', (store) => store.put({
            key: itemScope + '|' + item.id, localId: item.id, realId: created.id
          }));
        }
        await tx('queue', 'readwrite', (store) => store.delete(item.id));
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

    state.syncing = false;
    await refresh();
    // La correspondance reste tant qu'un élément (même refusé) peut encore être renvoyé via « Réessayer ».
    if (state.items.length === 0) await clearIdMapForUser(userId());
    return { synced, failed };
  }

  async function sync() {
    if (state.syncing || !userId()) return;
    const run = async () => {
      const result = await runSync();
      if (result.synced > 0) {
        toast(result.synced + ' élément' + (result.synced > 1 ? 's' : '') + ' synchronisé' + (result.synced > 1 ? 's' : '') + '. Actualisez la page pour voir les numéros définitifs.', 'success');
        window.dispatchEvent(new CustomEvent('sf:offline-synced', { detail: result }));
      }
      if (result.failed > 0) toast(result.failed + ' élément' + (result.failed > 1 ? 's' : '') + ' refusé' + (result.failed > 1 ? 's' : '') + ' par le serveur : ouvrez le détail en bas de page.', 'error');
      scheduleRetry();
    };
    // Un seul onglet synchronise à la fois ; l'Idempotency-Key protège de toute façon des doublons.
    if (navigator.locks && navigator.locks.request) {
      await navigator.locks.request('sunupilot-offline-sync', { ifAvailable: true }, async (lock) => { if (lock) await run(); });
    } else {
      await run();
    }
  }

  // Tant que des éléments attendent, on réessaie régulièrement : si le serveur est tombé alors que le
  // réseau fonctionne, l'événement « online » ne se déclenchera jamais.
  function scheduleRetry() {
    if (retryTimer) { clearInterval(retryTimer); retryTimer = null; }
    if (state.pending > 0) {
      retryTimer = setInterval(() => { if (navigator.onLine !== false && !document.hidden) sync(); }, RETRY_INTERVAL_MS);
    }
  }

  async function discard(id) {
    await tx('queue', 'readwrite', (store) => store.delete(id));
    await refresh();
  }
  async function retry(id) {
    const row = await tx('queue', 'readonly', (store) => store.get(id));
    if (row) { row.status = 'pending'; row.error = null; await tx('queue', 'readwrite', (store) => store.put(row)); }
    await refresh();
    sync();
  }

  // ----- Réseau -----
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
    if (state.reachable !== ok || (ok && state.staleSince)) {
      state.reachable = ok;
      if (ok) state.staleSince = null;
      render();
    }
  }
  function noteStale(savedAt) {
    state.reachable = false;
    state.staleSince = savedAt;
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
    bar.innerHTML =
      '<div class="offline-bar-main" role="status" aria-live="polite">' +
        '<span class="offline-bar-text"></span>' +
        '<span class="offline-bar-actions">' +
          '<button type="button" class="offline-bar-btn" data-action="sync">Synchroniser</button>' +
          '<button type="button" class="offline-bar-btn" data-action="details" aria-expanded="false">Détail</button>' +
        '</span>' +
      '</div>' +
      '<ul class="offline-bar-list" hidden></ul>';
    bar.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-action]');
      if (!button) return;
      const action = button.dataset.action;
      if (action === 'sync') sync();
      if (action === 'details') {
        const list = bar.querySelector('.offline-bar-list');
        list.hidden = !list.hidden;
        button.setAttribute('aria-expanded', String(!list.hidden));
      }
      if (action === 'discard' && window.confirm('Supprimer définitivement cet élément de l’appareil ? Il ne sera pas envoyé au serveur.')) discard(button.dataset.id);
      if (action === 'retry') retry(button.dataset.id);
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

    const parts = [];
    if (!state.reachable) parts.push(navigator.onLine === false ? 'Hors ligne' : 'Serveur injoignable');
    if (state.staleSince) parts.push('données du ' + new Date(state.staleSince).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }));
    if (state.syncing) parts.push('synchronisation en cours…');
    else if (state.authNeeded) parts.push('reconnectez-vous pour synchroniser');
    if (state.pending > 0 && !state.syncing) parts.push(state.pending + ' en attente');
    if (state.failed > 0) parts.push(state.failed + ' à vérifier');
    bar.querySelector('.offline-bar-text').textContent = parts.join(' · ');

    bar.querySelector('[data-action="sync"]').hidden = state.pending === 0 || state.syncing;
    bar.querySelector('[data-action="details"]').hidden = state.items.length === 0;

    const list = bar.querySelector('.offline-bar-list');
    list.textContent = '';
    state.items.forEach((item) => {
      const row = document.createElement('li');
      const title = document.createElement('span');
      title.className = 'offline-bar-item';
      const totalText = item.summary && item.summary.total != null ? ' — ' + formatMoney(item.summary.total) : '';
      title.textContent = item.label + (item.provisionalNumber ? ' ' + item.provisionalNumber : '') + (item.summary && item.summary.objet ? ' · ' + item.summary.objet : '') + totalText;
      row.appendChild(title);
      if (item.status === 'failed') {
        const reason = document.createElement('span');
        reason.className = 'offline-bar-error';
        reason.textContent = item.error || 'Refusé par le serveur';
        row.appendChild(reason);
        [['retry', 'Réessayer'], ['discard', 'Supprimer']].forEach(([action, label]) => {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'offline-bar-btn';
          button.dataset.action = action;
          button.dataset.id = item.id;
          button.textContent = label;
          row.appendChild(button);
        });
      } else {
        const wait = document.createElement('span');
        wait.className = 'offline-bar-wait';
        wait.textContent = 'en attente';
        row.appendChild(wait);
      }
      list.appendChild(row);
    });
  }

  async function init() {
    window.addEventListener('online', () => { markReachable(true); sync(); });
    window.addEventListener('offline', () => { state.reachable = false; render(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && state.pending > 0 && navigator.onLine !== false) sync(); });
    if (navigator.onLine === false) state.reachable = false;
    await refresh();
    scheduleRetry();
    if (state.pending > 0 && navigator.onLine !== false) sync();
  }
  // `Api` est déclaré plus bas dans ce fichier : l'initialisation attend la fin de son évaluation.
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else Promise.resolve().then(init);

  return { MSG_OFFLINE_GENERIC, MSG_ACTION_ONLINE, canQueue, queueWrite, newKey, cacheWrite, cacheRead, clearReadCache, overlayPending, fetchWithTimeout, markReachable, noteStale, sync, state, REQUEST_TIMEOUT_MS };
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
    // Les copies de lecture des données de l'entreprise ne restent pas sur l'appareil après
    // déconnexion ; la file des saisies non envoyées est conservée (voir Offline.clearReadCache).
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
    }

    // Lecture : si le serveur ne répond pas, la dernière copie connue est servie.
    const serveFromCache = async () => {
      const cached = await Offline.cacheRead(path);
      if (!cached) return null;
      Offline.noteStale(cached.savedAt);
      return Offline.overlayPending(path, cached.data);
    };

    let res;
    try {
      res = await Offline.fetchWithTimeout(API_BASE + path, {
        method,
        headers,
        credentials: bearer ? 'omit' : 'same-origin',
        body: body ? JSON.stringify(body) : undefined
      }, (method === 'GET' || queueable) ? Offline.REQUEST_TIMEOUT_MS : 0);
    } catch (networkErr) {
      Offline.markReachable(false);
      if (queueable) return Offline.queueWrite(path, method, body, idempotencyKey);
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
      if (queueable) return Offline.queueWrite(path, method, body, idempotencyKey);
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
    if (method === 'GET' && contentType.includes('application/json')) Offline.cacheWrite(path, data);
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