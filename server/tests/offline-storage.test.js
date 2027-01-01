'use strict';

// Tests de la couche de stockage hors ligne (schéma IndexedDB v2, portées explicites,
// dégradation sans IndexedDB, métadonnées filtrées par utilisateur).
// Le script public/js/api.js est exécuté dans un contexte `vm` avec une IndexedDB versionnée simulée.

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const apiSource = fs.readFileSync(path.resolve(__dirname, '../../public/js/api.js'), 'utf8');
const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
const DAY_MS = 24 * 60 * 60 * 1000;
async function waitFor(check, timeout = 1500) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (check()) return;
    await tick(10);
  }
  assert.ok(check(), 'condition non satisfaite dans le délai imparti');
}

// ----- IndexedDB versionnée en mémoire -----
// Gère le numéro de version, onupgradeneeded (avec transaction versionchange), les erreurs
// d'ouverture (onerror/onblocked/exception) et les transactions multi-opérations.
function createVersionedIndexedDb({ failure = null } = {}) {
  const databases = new Map();
  const KEY_PATHS = { reads: 'key', queue: 'id', idmap: 'key', meta: 'key' };

  const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

  function createStore(spec) {
    return {
      keyPath: (spec && spec.keyPath) || 'key',
      data: new Map(),
      indexes: [],
      failNextPut: null
    };
  }

  function createTransaction() {
    const tx = { pending: 0, idleCallbacks: [], oncomplete: null };
    tx.done = () => {
      tx.pending -= 1;
      if (tx.pending === 0) {
        const callbacks = tx.idleCallbacks.splice(0);
        callbacks.forEach((callback) => callback());
        if (tx.oncomplete) {
          try { tx.oncomplete(); } catch (_) { /* le test signalera l'échec */ }
        }
      }
    };
    tx.whenIdle = (callback) => {
      if (tx.pending === 0) setTimeout(callback, 0);
      else tx.idleCallbacks.push(callback);
    };
    return tx;
  }

  function bindStore(store, transaction) {
    const op = (apply) => {
      const request = {};
      transaction.pending += 1;
      setTimeout(() => {
        try {
          request.result = apply();
        } catch (error) {
          request.error = error;
          if (request.onerror) request.onerror();
          transaction.done();
          return;
        }
        if (request.onsuccess) request.onsuccess();
        transaction.done();
      }, 0);
      return request;
    };
    return {
      put(value) {
        if (store.failNextPut) {
          const error = store.failNextPut;
          store.failNextPut = null;
          const request = {};
          transaction.pending += 1;
          setTimeout(() => {
            request.error = error;
            if (request.onerror) request.onerror();
            if (transaction.onerror) transaction.onerror(error);
            transaction.done();
          }, 0);
          return request;
        }
        return op(() => {
          const copy = clone(value);
          store.data.set(copy[store.keyPath], copy);
          return copy[store.keyPath];
        });
      },
      get(key) { return op(() => clone(store.data.get(key))); },
      getAll() { return op(() => Array.from(store.data.values()).map(clone)); },
      delete(key) { return op(() => { store.data.delete(key); }); },
      clear() { return op(() => { store.data.clear(); }); }
    };
  }

  function makeDb(version, stores) {
    const db = { version, stores: stores || new Map() };
    db.objectStoreNames = { contains: (name) => db.stores.has(name) };
    db.createObjectStore = (name, spec) => {
      if (db.stores.has(name)) throw new Error('Store déjà présent : ' + name);
      const store = createStore(spec);
      db.stores.set(name, store);
      return {
        createIndex(indexName, keyPath) {
          store.indexes.push({ name: indexName, keyPath });
          return { name: indexName, keyPath };
        }
      };
    };
    db.transaction = (storeName) => {
      const tx = createTransaction();
      return {
        get oncomplete() { return tx.oncomplete; },
        set oncomplete(fn) { tx.oncomplete = fn; },
        onerror: null,
        onabort: null,
        objectStore: (name) => bindStore(db.stores.get(name), tx)
      };
    };
    return db;
  }

  function open(name, version = 1) {
    if (failure === 'throw') throw new Error('IndexedDB indisponible');
    const request = {};
    setTimeout(() => {
      if (failure === 'error') {
        if (request.onerror) request.onerror();
        return;
      }
      if (failure === 'blocked') {
        if (request.onblocked) request.onblocked();
        return;
      }
      const existing = databases.get(name);
      if (existing && version < existing.version) {
        if (request.onerror) request.onerror();
        return;
      }
      const previousVersion = existing ? existing.version : 0;
      const db = existing || makeDb(version, new Map());
      const needsUpgrade = !existing || version > previousVersion;
      if (!needsUpgrade) {
        request.result = db;
        if (request.onsuccess) request.onsuccess();
        return;
      }
      db.version = version;
      if (!existing) databases.set(name, db);
      const upgradeTx = createTransaction();
      request.result = db;
      request.transaction = { objectStore: (storeName) => bindStore(db.stores.get(storeName), upgradeTx) };
      if (request.onupgradeneeded) {
        request.onupgradeneeded({ oldVersion: previousVersion, newVersion: version, target: { result: db } });
      }
      upgradeTx.whenIdle(() => { if (request.onsuccess) request.onsuccess(); });
    }, 0);
    return request;
  }

  function seed(name, version, storeDefs) {
    const db = makeDb(version, new Map());
    Object.entries(storeDefs || {}).forEach(([storeName, rows]) => {
      const store = createStore({ keyPath: KEY_PATHS[storeName] || 'key' });
      (rows || []).forEach((row) => {
        const copy = clone(row);
        store.data.set(copy[store.keyPath], copy);
      });
      db.stores.set(storeName, store);
    });
    databases.set(name, db);
    return db;
  }

  function failNextPut(storeName, errorName = 'QuotaExceededError') {
    for (const db of databases.values()) {
      const store = db.stores.get(storeName);
      if (store) {
        const error = new Error(storeName + ' écriture refusée');
        error.name = errorName;
        store.failNextPut = error;
        return true;
      }
    }
    return false;
  }

  return {
    open,
    seed,
    failNextPut,
    get(name) { return databases.get(name); }
  };
}

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'application/json; charset=utf-8' : null) },
    json: async () => body
  };
}

function createHarness({
  online = true,
  user = { id: 7, devise: 'FCFA' },
  native = false,
  companyOwner = '',
  indexedDb = undefined,
  hasIndexedDb = true,
  storageEstimate = null
} = {}) {
  const store = new Map();
  if (user) store.set('sf_user', JSON.stringify(user));
  if (companyOwner) store.set('sf_company_owner', String(companyOwner));
  const localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: (key) => { store.delete(key); }
  };
  const fakeIndexedDb = indexedDb || (hasIndexedDb ? createVersionedIndexedDb() : null);
  const toasts = [];
  const events = [];
  const fetchCalls = [];
  const harness = { fetchImpl: async () => jsonResponse(200, {}), toasts, events, fetchCalls, localStorage, store, indexedDB: fakeIndexedDb };

  const navigator = { onLine: online };
  if (storageEstimate) {
    navigator.storage = {
      estimate: typeof storageEstimate === 'function' ? storageEstimate : async () => storageEstimate
    };
  }
  const windowStub = {
    crypto: globalThis.crypto,
    location: {
      hostname: 'app.example.com', port: '', pathname: '/factures.html',
      href: 'https://app.example.com/factures.html', origin: 'https://app.example.com'
    },
    addEventListener() {},
    dispatchEvent: (event) => { events.push(event); },
    confirm: () => true
  };
  if (hasIndexedDb) windowStub.indexedDB = fakeIndexedDb;
  if (native) windowStub.SAMAFACTURE_NATIVE_APP = true;
  class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } }

  const contextObj = {
    window: windowStub,
    location: windowStub.location,
    document: { readyState: 'complete', body: null, hidden: false, addEventListener() {}, querySelectorAll: () => [] },
    navigator,
    localStorage,
    AbortController,
    URL,
    URLSearchParams,
    CustomEvent,
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval() {},
    console,
    fetch: (url, options) => {
      fetchCalls.push({ url, options });
      return harness.fetchImpl(url, options);
    }
  };
  if (hasIndexedDb) contextObj.indexedDB = fakeIndexedDb;
  const context = vm.createContext(contextObj);
  vm.runInContext(apiSource + '\n;this.__Api = Api; this.__Offline = Offline;', context, { filename: 'public/js/api.js' });
  context.showToast = (message, type) => { toasts.push({ message, type }); };

  Object.assign(harness, {
    Api: context.__Api,
    Offline: context.__Offline,
    context,
    setOnline(value) { navigator.onLine = value; }
  });
  return harness;
}

const networkError = () => { throw new TypeError('Failed to fetch'); };

describe('Stockage hors ligne — schéma IndexedDB v2', () => {
  test('une base v1 existante est migrée en v2 sans perte et reçoit le store meta', async () => {
    const idb = createVersionedIndexedDb();
    const savedAt = Date.now() - 5000;
    idb.seed('sunupilot-offline', 1, {
      reads: [{ key: '7:99|/clients', savedAt, data: { clients: [{ id: 1, nom: 'Awa' }] } }],
      queue: [{
        id: 'local-q1', userId: '7', companyOwner: '99', path: '/clients', method: 'POST',
        body: { nom: 'Local' }, idempotencyKey: 'cle-queue-1', createdAt: savedAt - 2000,
        status: 'pending', error: null, kind: 'client', label: 'Client',
        provisionalNumber: null, summary: { objet: 'Local' }
      }],
      idmap: [{ key: '7:99|local-old', localId: 'local-old', realId: 5 }]
    });

    // Hors ligne : `init()` ne doit pas lancer `sync()` et vider la file seedée avant l'audit.
    const h = createHarness({ indexedDb: idb, companyOwner: '99', online: false });
    await tick(40);

    const db = idb.get('sunupilot-offline');
    assert.equal(db.version, 2);
    assert.deepEqual(Array.from(db.stores.keys()).sort(), ['idmap', 'meta', 'queue', 'reads']);
    assert.equal(db.stores.get('queue').data.get('local-q1').idempotencyKey, 'cle-queue-1');
    assert.equal(db.stores.get('idmap').data.get('7:99|local-old').realId, 5);
    const cachedLegacy = await h.Offline.cacheRead('/clients');
    assert.deepEqual(cachedLegacy.data, { clients: [{ id: 1, nom: 'Awa' }] });
    assert.deepEqual(h.Offline.state.items.map((item) => item.id), ['local-q1']);

    const migrated = db.stores.get('reads').data.get('7:99|/clients');
    assert.equal(migrated.userId, '7');
    assert.equal(migrated.companyOwner, '99');
    assert.equal(migrated.path, '/clients');
    assert.equal(migrated.savedAt, savedAt);
    assert.equal(migrated.expiresAt, savedAt + 30 * DAY_MS);
    assert.ok(migrated.size > 0);
    assert.deepEqual(migrated.data, { clients: [{ id: 1, nom: 'Awa' }] });
  });

  test('une base neuve est créée en v2 et chaque lecture porte sa portée et son expiration', async () => {
    const h = createHarness({ companyOwner: '99' });
    await tick();
    h.fetchImpl = async () => jsonResponse(200, { clients: [{ id: 1, nom: 'Awa' }] });
    await h.Api.get('/clients');

    const db = h.indexedDB.get('sunupilot-offline');
    // La copie de lecture est écrite de façon asynchrone (fire-and-forget) après la réponse :
    // attendre sa présence évite un test dépendant de la charge machine.
    await waitFor(() => db.stores.get('reads').data.has('7:99|/clients'));
    assert.equal(db.version, 2);
    assert.deepEqual(Array.from(db.stores.keys()).sort(), ['idmap', 'meta', 'queue', 'reads']);
    const row = db.stores.get('reads').data.get('7:99|/clients');
    assert.ok(row);
    assert.equal(row.key, '7:99|/clients');
    assert.equal(row.userId, '7');
    assert.equal(row.companyOwner, '99');
    assert.equal(row.path, '/clients');
    assert.equal(typeof row.savedAt, 'number');
    assert.equal(row.expiresAt, row.savedAt + 30 * DAY_MS);
    assert.ok(row.size > 0);
    assert.deepEqual(row.data, { clients: [{ id: 1, nom: 'Awa' }] });

    // Une autre société ne voit jamais cette copie.
    h.localStorage.setItem('sf_company_owner', '100');
    h.fetchImpl = networkError;
    await assert.rejects(h.Api.get('/clients'), /Impossible de contacter le serveur/);
    assert.equal(await h.Offline.cacheRead('/clients'), null);
  });

  test('la clé de lecture reste compatible et les portées explicites sont dérivées de la clé', async () => {
    const h = createHarness({ companyOwner: '99' });
    await tick();
    await h.Offline.cacheWrite('/clients?page=1', { clients: [{ id: 1 }] });
    const db = h.indexedDB.get('sunupilot-offline');
    const row = db.stores.get('reads').data.get('7:99|/clients?page=1');
    assert.ok(row, 'la clé doit rester "<userId>:<companyOwner>|<path>"');
    assert.equal(row.path, '/clients?page=1');
    assert.deepEqual(row.data, { clients: [{ id: 1 }] });
  });
});

describe('Stockage hors ligne — métadonnées utilisateur', () => {
  test('meta est filtré par utilisateur et ne conserve aucun secret, jeton ni permission', async () => {
    const h = createHarness({ companyOwner: '99' });
    await tick();

    const written = await h.Offline.metaWrite('companies', {
      devise: 'FCFA',
      token: 'jeton-secret',
      accessToken: 'secret2',
      password: 'p@ss',
      permissions: ['admin'],
      societes: [{ id: '99', nom: 'Société A', role: 'owner', api_key: 'cle-api' }]
    });
    assert.equal(written, true);
    assert.deepEqual(await h.Offline.metaRead('companies'), {
      devise: 'FCFA',
      societes: [{ id: '99', nom: 'Société A', role: 'owner' }]
    });
    const stored = h.indexedDB.get('sunupilot-offline').stores.get('meta').data.get('7:companies');
    assert.ok(stored, 'la clé meta est toujours préfixée par l’utilisateur');
    assert.equal(stored.userId, '7');
    const raw = JSON.stringify(stored);
    assert.doesNotMatch(raw, /jeton-secret|secret2|p@ss|admin|cle-api/);

    h.localStorage.setItem('sf_user', JSON.stringify({ id: 8, devise: 'FCFA' }));
    assert.equal(await h.Offline.metaRead('companies'), null, 'un autre utilisateur ne lit pas les métadonnées du premier');
    await h.Offline.metaWrite('companies', { societes: [{ id: '100', nom: 'Société B' }] });
    assert.deepEqual((await h.Offline.metaRead('companies')).societes, [{ id: '100', nom: 'Société B' }]);

    h.localStorage.setItem('sf_user', JSON.stringify({ id: 7, devise: 'FCFA' }));
    assert.deepEqual((await h.Offline.metaRead('companies')).societes, [{ id: '99', nom: 'Société A', role: 'owner' }]);
    assert.equal(await h.Offline.metaRead('inconnue'), null);
  });

  test('sans utilisateur, meta ne lit ni n’écrit', async () => {
    const h = createHarness({ user: null });
    await tick();
    assert.equal(await h.Offline.metaRead('companies'), null);
    assert.equal(await h.Offline.metaWrite('companies', { x: 1 }), false);
    const meta = h.indexedDB.get('sunupilot-offline').stores.get('meta');
    assert.equal(meta ? meta.data.size : 0, 0);
  });
});

describe('Stockage hors ligne — dégradation sans IndexedDB', () => {
  for (const failure of ['absent', 'error', 'blocked', 'throw']) {
    test(`IndexedDB ${failure} ne casse ni le chargement ni les lectures en ligne`, async () => {
      const idb = failure === 'absent' ? null : createVersionedIndexedDb({ failure });
      const h = createHarness({ hasIndexedDb: failure !== 'absent', indexedDb: idb || undefined });
      await tick();

      h.fetchImpl = async () => jsonResponse(200, { clients: [{ id: 1, nom: 'Awa' }] });
      assert.deepEqual(await h.Api.get('/clients'), { clients: [{ id: 1, nom: 'Awa' }] });
      await tick();
      assert.equal(h.Offline.state.reachable, true);
      assert.equal(await h.Offline.cacheRead('/clients'), null);
      assert.equal(await h.Offline.cacheWrite('/clients', { clients: [] }), false);
      assert.equal(await h.Offline.metaRead('companies'), null);
      assert.equal(await h.Offline.metaWrite('companies', { x: 1 }), false);

      h.fetchImpl = async () => jsonResponse(201, { client: { id: 12 } });
      assert.deepEqual(await h.Api.post('/clients', { nom: 'Awa' }), { client: { id: 12 } });

      h.setOnline(false);
      await assert.rejects(
        h.Api.post('/clients', { nom: 'Hors ligne sans stockage' }),
        /Impossible d’enregistrer cet élément/
      );
    });
  }
});

describe('Stockage hors ligne — expiration et quota de lecture', () => {
  test('les plafonds par défaut sont ceux de la spec', async () => {
    const h = createHarness();
    assert.equal(h.Offline.READ_TTL_MS, 30 * DAY_MS);
    assert.equal(h.Offline.READ_CACHE_BUDGET_BYTES, 50 * 1024 * 1024);
    assert.equal(h.Offline.MAX_READ_ENTRY_BYTES, 5 * 1024 * 1024);
  });

  test('une copie expirée n’est jamais servie et est supprimée, sans expiration de la file', async () => {
    const h = createHarness({ companyOwner: '99', online: false });
    const now = Date.now();
    h.indexedDB.seed('sunupilot-offline', 2, {
      reads: [
        { key: '7:99|/clients', savedAt: now - 31 * DAY_MS, data: { clients: [{ id: 1, nom: 'Awa' }] } },
        { key: '7:99|/produits', savedAt: now - 1000, expiresAt: now - 1, data: { produits: [] } },
        { key: '7:99|/depenses?limite=1', savedAt: now - 1000, data: { depenses: [] } }
      ],
      queue: [{
        id: 'q-ancient', userId: '7', companyOwner: '99', path: '/clients', method: 'POST',
        body: { nom: 'Local' }, idempotencyKey: 'k', createdAt: now - 400 * DAY_MS,
        status: 'pending', error: null, kind: 'client', label: 'Client',
        provisionalNumber: null, summary: { objet: 'Local' }
      }],
      idmap: [{ key: '7:99|local-old', localId: 'local-old', realId: 5 }]
    });
    await tick(30);

    const db = h.indexedDB.get('sunupilot-offline');
    assert.equal(await h.Offline.cacheRead('/clients'), null);
    assert.equal(db.stores.get('reads').data.has('7:99|/clients'), false, 'copie expirée supprimée');
    assert.equal(await h.Offline.cacheRead('/produits'), null);
    assert.equal(db.stores.get('reads').data.has('7:99|/produits'), false, 'expiresAt explicite respecté');
    assert.ok(await h.Offline.cacheRead('/depenses?limite=1'), 'copie valide toujours servie');
    assert.equal(db.stores.get('queue').data.size, 1, 'la file n’expire jamais');
    assert.equal(db.stores.get('idmap').data.size, 1, 'les correspondances n’expirent jamais');
  });

  test('hors ligne, une copie expirée ne masque pas l’absence de réseau', async () => {
    const h = createHarness({ online: false, companyOwner: '99' });
    const now = Date.now();
    h.indexedDB.seed('sunupilot-offline', 2, {
      reads: [{ key: '7:99|/clients', savedAt: now - 31 * DAY_MS, data: { clients: [{ id: 1 }] } }]
    });
    await tick();
    h.fetchImpl = networkError;
    await assert.rejects(h.Api.get('/clients'), /hors ligne/);
    assert.equal(h.indexedDB.get('sunupilot-offline').stores.get('reads').data.size, 0);
  });

  test('une écriture purge les copies expirées puis évince les plus anciennes de la même portée utilisateur', async () => {
    const now = Date.now();
    const h = createHarness({ companyOwner: '99', online: false, storageEstimate: { usage: 1000, quota: 2000 } });
    const read = (key, savedAt, size) => ({
      key,
      userId: key.split(':')[0],
      companyOwner: '99',
      path: key.slice(key.indexOf('|') + 1),
      savedAt,
      expiresAt: savedAt + 30 * DAY_MS,
      size,
      data: { v: 'x' }
    });
    h.indexedDB.seed('sunupilot-offline', 2, {
      reads: [
        read('7:100|/expiree', now - 40 * DAY_MS, 50),
        read('7:99|/old-1', now - 3000, 200),
        read('7:99|/old-2', now - 2000, 200),
        read('7:99|/recent', now - 1000, 200),
        read('8:77|/autre', now - 9000, 5000)
      ],
      queue: [{
        id: 'q-old', userId: '7', companyOwner: '99', path: '/clients', method: 'POST',
        body: { nom: 'Local' }, idempotencyKey: 'k', createdAt: now - 400 * DAY_MS,
        status: 'pending', error: null, kind: 'client', label: 'Client',
        provisionalNumber: null, summary: { objet: 'Local' }
      }],
      idmap: [{ key: '7:99|local-old', localId: 'local-old', realId: 5 }]
    });
    await tick(30);

    // quota 2000 -> budget 500 octets ; la nouvelle entrée (≈50 octets) impose une éviction.
    assert.equal(await h.Offline.cacheWrite('/new', { v: 'x'.repeat(40) }), true);
    const db = h.indexedDB.get('sunupilot-offline');
    const rows = db.stores.get('reads').data;
    assert.equal(rows.has('7:100|/expiree'), false, 'copie expirée purgée avant l’écriture');
    assert.equal(rows.has('7:99|/old-1'), false, 'lecture la plus ancienne évincée');
    assert.equal(rows.has('7:99|/old-2'), true, 'les lectures récentes de la portée sont conservées');
    assert.equal(rows.has('7:99|/recent'), true);
    assert.equal(rows.has('7:99|/new'), true);
    assert.equal(rows.has('8:77|/autre'), true, 'un autre utilisateur n’est jamais évincé');
    assert.equal(db.stores.get('queue').data.size, 1);
    assert.equal(db.stores.get('idmap').data.size, 1);
  });

  test('une entrée de plus de 5 Mio est ignorée sans bloquer la réponse réseau', async () => {
    const h = createHarness({ companyOwner: '99' });
    await tick();
    const huge = { payload: 'x'.repeat(5 * 1024 * 1024 + 1024) };
    h.fetchImpl = async () => jsonResponse(200, huge);
    const data = await h.Api.get('/clients');
    assert.equal(data.payload.length, huge.payload.length);
    await tick(30);
    assert.equal(h.indexedDB.get('sunupilot-offline').stores.get('reads').data.size, 0);
    assert.equal(await h.Offline.cacheWrite('/clients', huge), false);
  });
});

describe('Stockage hors ligne — pannes, purge et statistiques', () => {
  test('l’échec d’écriture d’une lecture est silencieux et ne corrompt pas les copies valides', async () => {
    const h = createHarness({ companyOwner: '99' });
    await tick();
    await h.Offline.cacheWrite('/clients', { clients: [{ id: 1, nom: 'Awa' }] });
    h.indexedDB.failNextPut('reads');
    assert.equal(await h.Offline.cacheWrite('/produits', { produits: [{ id: 2 }] }), false);
    const rows = h.indexedDB.get('sunupilot-offline').stores.get('reads').data;
    assert.equal(rows.has('7:99|/produits'), false);
    assert.deepEqual((await h.Offline.cacheRead('/clients')).data, { clients: [{ id: 1, nom: 'Awa' }] });

    h.fetchImpl = async () => jsonResponse(200, { produits: [{ id: 3 }] });
    h.indexedDB.failNextPut('reads');
    assert.deepEqual(await h.Api.get('/produits?page=1'), { produits: [{ id: 3 }] });
    await tick(30);
    assert.equal(rows.has('7:99|/produits?page=1'), false);
  });

  test('l’échec d’écriture dans la file remonte MSG_STORAGE_FAILED sans élément partiel', async () => {
    const h = createHarness({ online: false, companyOwner: '99' });
    await tick();
    h.fetchImpl = networkError;
    h.indexedDB.failNextPut('queue');
    await assert.rejects(
      h.Api.post('/clients', { nom: 'Awa' }),
      /espace de stockage plein ou navigation privée/
    );
    assert.equal(h.indexedDB.get('sunupilot-offline').stores.get('queue').data.size, 0);
    assert.equal(h.Offline.state.pending, 0);
  });

  test('clearReadCache supprime les lectures et les métadonnées ; la purge ciblée respecte les autres utilisateurs', async () => {
    const now = Date.now();
    const row = (key, userId) => ({
      key, userId, companyOwner: '99', path: '/clients',
      savedAt: now, expiresAt: now + DAY_MS, size: 10, data: {}
    });
    const h = createHarness({ companyOwner: '99', online: false });
    h.indexedDB.seed('sunupilot-offline', 2, {
      reads: [row('7:99|/clients', '7'), row('7:99|/produits', '7'), row('8:77|/clients', '8')],
      queue: [{ id: 'q1', userId: '7', status: 'pending' }],
      idmap: [{ key: '7:99|local-1', localId: 'local-1', realId: 9 }],
      meta: [{
        key: '7:prefetch', userId: '7', name: 'prefetch',
        value: { status: 'done', completedAt: 1234 }, updatedAt: now
      }]
    });
    await tick(30);
    const db = h.indexedDB.get('sunupilot-offline');

    assert.equal(await h.Offline.clearReadCacheFor('7'), 2);
    assert.equal(db.stores.get('reads').data.has('7:99|/clients'), false);
    assert.equal(db.stores.get('reads').data.has('7:99|/produits'), false);
    assert.equal(db.stores.get('reads').data.has('8:77|/clients'), true, 'les lectures des autres utilisateurs restent');
    assert.equal(db.stores.get('queue').data.size, 1);
    assert.equal(db.stores.get('idmap').data.size, 1);
    assert.equal(db.stores.get('meta').data.size, 1);

    await h.Offline.clearReadCache();
    assert.equal(db.stores.get('reads').data.size, 0);
    assert.equal(db.stores.get('queue').data.size, 1);
    assert.equal(db.stores.get('idmap').data.size, 1);
    assert.equal(db.stores.get('meta').data.size, 0);
  });

  test('getStorageStats expose des valeurs réelles et filtrées par utilisateur', async () => {
    const now = Date.now();
    const h = createHarness({
      companyOwner: '99',
      online: false,
      storageEstimate: { usage: 5000, quota: 40000 }
    });
    h.indexedDB.seed('sunupilot-offline', 2, {
      reads: [
        { key: '7:99|/clients', userId: '7', companyOwner: '99', path: '/clients', savedAt: now, expiresAt: now + DAY_MS, size: 100, data: {} },
        { key: '7:99|/produits', userId: '7', companyOwner: '99', path: '/produits', savedAt: now, expiresAt: now + DAY_MS, size: 250, data: {} },
        { key: '7:99|/expiree', userId: '7', companyOwner: '99', path: '/expiree', savedAt: now - 40 * DAY_MS, expiresAt: now - DAY_MS, size: 900, data: {} },
        { key: '8:77|/clients', userId: '8', companyOwner: '77', path: '/clients', savedAt: now, expiresAt: now + DAY_MS, size: 999, data: {} }
      ],
      queue: [
        { id: 'q1', userId: '7', companyOwner: '99', path: '/clients', method: 'POST', body: {}, idempotencyKey: 'k1', createdAt: now, status: 'pending', error: null, kind: 'client', label: 'Client', provisionalNumber: null, summary: {} },
        { id: 'q2', userId: '7', companyOwner: '99', path: '/produits', method: 'POST', body: {}, idempotencyKey: 'k2', createdAt: now, status: 'pending', error: null, kind: 'produit', label: 'Produit', provisionalNumber: null, summary: {} },
        { id: 'q3', userId: '7', companyOwner: '99', path: '/clients', method: 'POST', body: {}, idempotencyKey: 'k3', createdAt: now, status: 'failed', error: 'refus', kind: 'client', label: 'Client', provisionalNumber: null, summary: {} },
        { id: 'q4', userId: '8', companyOwner: '77', path: '/clients', method: 'POST', body: {}, idempotencyKey: 'k4', createdAt: now, status: 'pending', error: null, kind: 'client', label: 'Client', provisionalNumber: null, summary: {} }
      ],
      meta: [{
        key: '7:prefetch', userId: '7', name: 'prefetch',
        value: { status: 'done', startedAt: 1000, completedAt: 2000 }, updatedAt: now
      }]
    });
    await tick(30);
    assert.deepEqual({ ...(await h.Offline.getStorageStats()) }, {
      available: true,
      usage: 5000,
      quota: 40000,
      readCount: 2,
      readBytes: 350,
      queuePending: 2,
      queueFailed: 1,
      lastPrefetchAt: 2000
    });
    assert.equal(h.indexedDB.get('sunupilot-offline').stores.get('reads').data.has('7:99|/expiree'), false);
  });

  test('getStorageStats reste cohérent sans estimation ou sans IndexedDB', async () => {
    const h = createHarness({ companyOwner: '99' });
    await tick();
    await h.Offline.cacheWrite('/clients', { clients: [{ id: 1, nom: 'Awa' }] });
    await h.Offline.metaWrite('prefetch', { status: 'done', startedAt: 111, completedAt: 222 });
    const stats = await h.Offline.getStorageStats();
    assert.equal(stats.available, true);
    assert.equal(stats.quota, null);
    assert.equal(stats.usage, stats.readBytes);
    assert.equal(stats.readCount, 1);
    assert.ok(stats.readBytes > 0);
    assert.equal(stats.queuePending, 0);
    assert.equal(stats.queueFailed, 0);
    assert.equal(stats.lastPrefetchAt, 222);

    const failedEstimate = createHarness({
      companyOwner: '99',
      storageEstimate: async () => { throw new Error('indisponible'); }
    });
    await tick();
    const degraded = await failedEstimate.Offline.getStorageStats();
    assert.equal(degraded.available, true);
    assert.equal(degraded.quota, null);
    assert.equal(degraded.usage, 0);

    const absent = createHarness({ hasIndexedDb: false });
    await tick();
    assert.deepEqual({ ...(await absent.Offline.getStorageStats()) }, {
      available: false,
      usage: 0,
      quota: null,
      readCount: 0,
      readBytes: 0,
      queuePending: 0,
      queueFailed: 0,
      lastPrefetchAt: null
    });
  });
});
