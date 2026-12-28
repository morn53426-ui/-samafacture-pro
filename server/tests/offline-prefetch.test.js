'use strict';

// Tests du préchargement hors ligne (Task 4) : helpers de cache par portée explicite,
// extraction minimale des sociétés depuis /pro/team/companies et métadonnées par utilisateur.
// Le script public/js/api.js est exécuté dans un contexte `vm` avec IndexedDB simulée.

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const apiSource = fs.readFileSync(path.resolve(__dirname, '../../public/js/api.js'), 'utf8');
const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
const plain = (value) => JSON.parse(JSON.stringify(value));

// ----- IndexedDB versionnée en mémoire -----
function createVersionedIndexedDb({ failure = null } = {}) {
  const databases = new Map();
  const KEY_PATHS = { reads: 'key', queue: 'id', idmap: 'key', meta: 'key' };
  const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

  function createStore(spec) {
    return {
      keyPath: (spec && spec.keyPath) || 'key',
      data: new Map(),
      indexes: []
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
        objectStore: () => bindStore(db.stores.get(storeName), tx)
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

  return {
    open,
    seed,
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
  hidden = false,
  user = { id: 7, devise: 'FCFA' },
  companyOwner = '',
  indexedDb = undefined,
  hasIndexedDb = true,
  requestIdleCallback = null,
  cancelIdleCallback = null
} = {}) {
  const store = new Map();
  if (user) store.set('sf_user', JSON.stringify(user));
  if (companyOwner) store.set('sf_company_owner', String(companyOwner));
  const storageReads = [];
  const storageWrites = [];
  const localStorage = {
    getItem: (key) => { storageReads.push(key); return store.has(key) ? store.get(key) : null; },
    setItem: (key, value) => { storageWrites.push(key); store.set(key, String(value)); },
    removeItem: (key) => { storageWrites.push(key); store.delete(key); }
  };
  const fakeIndexedDb = indexedDb || (hasIndexedDb ? createVersionedIndexedDb() : null);
  const toasts = [];
  const events = [];
  const fetchCalls = [];
  const windowListeners = new Map();
  const documentListeners = new Map();
  const harness = {
    fetchImpl: async () => jsonResponse(200, {}),
    toasts, events, fetchCalls, localStorage, store, indexedDB: fakeIndexedDb,
    storageReads, storageWrites
  };

  const navigator = { onLine: online };
  const windowStub = {
    crypto: globalThis.crypto,
    location: {
      hostname: 'app.example.com', port: '', pathname: '/factures.html',
      href: 'https://app.example.com/factures.html', origin: 'https://app.example.com'
    },
    addEventListener(type, listener) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(listener);
    },
    dispatchEvent: (event) => { events.push(event); },
    confirm: () => true
  };
  if (hasIndexedDb) windowStub.indexedDB = fakeIndexedDb;
  class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } }
  const documentStub = {
    readyState: 'complete', body: null, hidden,
    addEventListener(type, listener) {
      if (!documentListeners.has(type)) documentListeners.set(type, []);
      documentListeners.get(type).push(listener);
    },
    querySelectorAll: () => []
  };

  const contextObj = {
    window: windowStub,
    location: windowStub.location,
    document: documentStub,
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
  if (requestIdleCallback) {
    windowStub.requestIdleCallback = requestIdleCallback;
    contextObj.requestIdleCallback = requestIdleCallback;
  }
  if (cancelIdleCallback) {
    windowStub.cancelIdleCallback = cancelIdleCallback;
    contextObj.cancelIdleCallback = cancelIdleCallback;
  }
  const context = vm.createContext(contextObj);
  vm.runInContext(apiSource + '\n;this.__Api = Api; this.__Offline = Offline;', context, { filename: 'public/js/api.js' });
  context.showToast = (message, type) => { toasts.push({ message, type }); };

  Object.assign(harness, {
    Api: context.__Api,
    Offline: context.__Offline,
    context,
    navigator,
    document: documentStub,
    setOnline(value) { navigator.onLine = value; },
    setHidden(value) { documentStub.hidden = value; },
    fireWindowEvent(type) {
      (windowListeners.get(type) || []).forEach((listener) => listener({ type }));
    },
    fireDocumentEvent(type) {
      (documentListeners.get(type) || []).forEach((listener) => listener({ type }));
    }
  });
  return harness;
}

const companyPayload = ({
  firstId = 99,
  firstName = 'Société Alpha',
  extra = []
} = {}) => ({
  entreprises: [
    {
      id: firstId, entreprise_nom: firstName, nom: 'Contact Interdit', role: 'owner',
      source: 'equipe', is_primary: 1, token: 'secret-token', permissions: ['admin'],
      email: 'secret@example.com', linked_at: '2026-01-01'
    },
    {
      id: '100', entreprise_nom: 'Société Beta', nom: 'Beta SARL', role: 'administrateur',
      source: 'groupe', is_primary: 0, telephone: '+221000000000'
    },
    ...extra
  ],
  entreprise_active: firstId,
  permissions: ['admin', 'payments.write']
});

const expectedTargets = () => [
  { id: '', nom: 'Mon espace personnel', role: 'personnel', source: 'personnel', principal: false },
  { id: '99', nom: 'Société Alpha', role: 'owner', source: 'equipe', principal: true },
  { id: '100', nom: 'Société Beta', role: 'administrateur', source: 'groupe', principal: false }
];

const pendingCompanies = (ids) => {
  const result = {};
  ids.forEach((id) => { result[id] = { status: 'pending', fetched: 0, failed: 0, lastAt: null }; });
  return result;
};

describe('Préchargement — helpers de cache par portée explicite', () => {
  test('cacheWriteInScope et cacheReadInScope isolent par utilisateur et société sans lire la société active', async () => {
    const h = createHarness({ companyOwner: '99', online: false });
    await tick(30);
    h.storageReads.length = 0;
    h.storageWrites.length = 0;
    const stateBefore = JSON.stringify(h.Offline.state);

    assert.equal(await h.Offline.cacheWriteInScope({ userId: '7', companyOwner: '55' }, '/dashboard', { ca: 1200 }), true);
    assert.equal(await h.Offline.cacheWriteInScope({ userId: '7', companyOwner: '' }, '/clients?page=1', { clients: [] }), true);
    assert.equal(await h.Offline.cacheWriteInScope({ userId: '8', companyOwner: '55' }, '/dashboard', { ca: 9999 }), true);

    const reads = h.indexedDB.get('sunupilot-offline').stores.get('reads').data;
    const companyRow = reads.get('7:55|/dashboard');
    assert.ok(companyRow, 'la copie doit être écrite sous la portée explicite');
    assert.equal(companyRow.key, '7:55|/dashboard');
    assert.equal(companyRow.userId, '7');
    assert.equal(companyRow.companyOwner, '55');
    assert.ok(reads.has('7:|/clients?page=1'), 'la société vide représente l’espace personnel');
    assert.ok(reads.has('8:55|/dashboard'));

    assert.ok(!h.storageReads.includes('sf_company_owner'), 'la société active ne doit pas être lue');
    assert.ok(!h.storageWrites.includes('sf_company_owner'), 'la société active ne doit pas être écrite');
    assert.equal(h.fetchCalls.length, 0, 'aucune requête réseau pour ces helpers');
    assert.equal(h.events.length, 0, 'aucun événement de changement de société');
    assert.equal(h.localStorage.getItem('sf_company_owner'), '99');
    assert.equal(JSON.stringify(h.Offline.state), stateBefore, 'l’état actif ne doit pas changer');

    assert.equal(await h.Offline.cacheRead('/dashboard'), null, 'la société active ne voit pas une autre société');
    const scoped = await h.Offline.cacheReadInScope({ userId: '7', companyOwner: '55' }, '/dashboard');
    assert.deepEqual(plain(scoped.data), { ca: 1200 });
    assert.equal(scoped.companyOwner, '55');
    assert.deepEqual(plain((await h.Offline.cacheReadInScope({ userId: '7', companyOwner: '' }, '/clients?page=1')).data), { clients: [] });
    assert.deepEqual(plain((await h.Offline.cacheReadInScope({ userId: '8', companyOwner: '55' }, '/dashboard')).data), { ca: 9999 });
    assert.equal(await h.Offline.cacheReadInScope({ userId: '7', companyOwner: '99' }, '/dashboard'), null);
    assert.equal(h.localStorage.getItem('sf_company_owner'), '99');
    assert.equal(JSON.stringify(h.Offline.state), stateBefore);
  });

  test('les helpers de portée refusent un scope invalide et les routes jamais mises en cache', async () => {
    const h = createHarness({ companyOwner: '99', online: false });
    await tick(30);

    assert.equal(await h.Offline.cacheWriteInScope(null, '/clients', { clients: [] }), false);
    assert.equal(await h.Offline.cacheWriteInScope({ companyOwner: '99' }, '/clients', { clients: [] }), false);
    assert.equal(await h.Offline.cacheReadInScope(undefined, '/clients'), null);
    assert.equal(await h.Offline.cacheReadInScope({ userId: '' }, '/clients'), null);

    for (const path of ['/pro/team/companies', '/pro/team', '/auth/login', '/public/tarifs', '/admin/users']) {
      assert.equal(
        await h.Offline.cacheWriteInScope({ userId: '7', companyOwner: '99' }, path, { secret: true }),
        false,
        'écriture interdite pour ' + path
      );
      assert.equal(
        await h.Offline.cacheReadInScope({ userId: '7', companyOwner: '99' }, path),
        null,
        'lecture interdite pour ' + path
      );
    }
    assert.equal(h.indexedDB.get('sunupilot-offline').stores.get('reads').data.size, 0);
    assert.equal(h.fetchCalls.length, 0);
  });
});

describe('Préchargement — extraction des cibles de sociétés', () => {
  test('parsePrefetchTargets inclut l’espace personnel, déduplique par identifiant et ne garde que cinq champs', async () => {
    const h = createHarness({ companyOwner: '99', online: false });
    await tick(30);

    const payload = companyPayload({
      extra: [
        { id: 99, entreprise_nom: 'Doublon ignoré', role: 'membre', source: 'groupe', token: 'doublon-secret' },
        { id: '', nom: 'Identifiant vide' },
        { id: null, nom: 'Identifiant nul' },
        { id: 101 }
      ]
    });
    const targets = plain(h.Offline.parsePrefetchTargets(payload));

    assert.deepEqual(targets, [
      ...expectedTargets(),
      { id: '101', nom: 'Entreprise 101', role: 'membre', source: 'equipe', principal: false }
    ]);
    targets.forEach((target) => {
      assert.deepEqual(Object.keys(target).sort(), ['id', 'nom', 'principal', 'role', 'source']);
    });
    assert.doesNotMatch(JSON.stringify(targets), /secret-token|secret@example\.com|permissions|\+221000000000|Contact Interdit|linked_at/);
  });

  test('parsePrefetchTargets accepte une liste vide et refuse une réponse sans tableau entreprises', async () => {
    const h = createHarness({ online: false });
    await tick(30);

    assert.deepEqual(plain(h.Offline.parsePrefetchTargets({ entreprises: [] })), [
      { id: '', nom: 'Mon espace personnel', role: 'personnel', source: 'personnel', principal: false }
    ]);
    assert.equal(h.Offline.parsePrefetchTargets(null), null);
    assert.equal(h.Offline.parsePrefetchTargets({}), null);
    assert.equal(h.Offline.parsePrefetchTargets({ entreprises: 'invalide' }), null);
    assert.equal(h.Offline.parsePrefetchTargets('invalide'), null);
  });
});

describe('Préchargement — métadonnées persistées par utilisateur', () => {
  test('savePrefetchTargets stocke la liste minimale et les compteurs sous la clé de l’utilisateur courant', async () => {
    const h = createHarness({ companyOwner: '99', online: false });
    await tick(30);

    const saved = plain(await h.Offline.savePrefetchTargets(companyPayload()));
    assert.ok(saved);
    assert.deepEqual(saved.targets, expectedTargets());
    assert.equal(saved.status, 'idle');
    assert.equal(saved.startedAt, null);
    assert.equal(saved.completedAt, null);
    assert.deepEqual(saved.companies, pendingCompanies(['', '99', '100']));

    const meta = h.indexedDB.get('sunupilot-offline').stores.get('meta').data;
    const row = meta.get('7:prefetch');
    assert.ok(row, 'les métadonnées sont préfixées par l’utilisateur');
    assert.equal(row.userId, '7');
    assert.equal(row.name, 'prefetch');
    assert.equal(row.value.status, 'idle');
    assert.deepEqual(plain(row.value.targets), expectedTargets());
    assert.deepEqual(plain(row.value.companies), pendingCompanies(['', '99', '100']));
    assert.equal(typeof row.value.updatedAt, 'number');
    const raw = JSON.stringify(row);
    assert.doesNotMatch(raw, /secret-token|secret@example\.com|permissions|payments\.write|telephone|linked_at|entreprise_active/);

    const state = plain(await h.Offline.getPrefetchState());
    assert.equal(state.status, 'idle');
    assert.deepEqual(state.targets, expectedTargets());
    assert.deepEqual(state.companies, pendingCompanies(['', '99', '100']));
    assert.equal(typeof state.updatedAt, 'number');
  });

  test('getPrefetchState et les métadonnées sont filtrés par utilisateur sans lecture croisée', async () => {
    const h = createHarness({ companyOwner: '99', online: false });
    await tick(30);

    assert.equal(await h.Offline.getPrefetchState(), null, 'aucun état avant le premier enregistrement');
    await h.Offline.savePrefetchTargets(companyPayload());

    h.localStorage.setItem('sf_user', JSON.stringify({ id: 8, devise: 'FCFA' }));
    assert.equal(await h.Offline.getPrefetchState(), null, 'un autre compte ne lit pas l’état du premier');
    assert.equal(await h.Offline.metaRead('prefetch'), null);

    const other = plain(await h.Offline.savePrefetchTargets({
      entreprises: [{ id: 200, entreprise_nom: 'Société Gamma', role: 'owner', source: 'equipe' }],
      permissions: ['admin']
    }));
    assert.ok(other);
    assert.deepEqual(other.targets.map((target) => target.id), ['', '200']);
    assert.deepEqual(plain((await h.Offline.getPrefetchState()).targets.map((target) => target.id)), ['', '200']);

    h.localStorage.setItem('sf_user', JSON.stringify({ id: 7, devise: 'FCFA' }));
    const back = plain(await h.Offline.getPrefetchState());
    assert.deepEqual(back.targets.map((target) => target.id), ['', '99', '100']);
    assert.deepEqual(back.targets, expectedTargets());

    const meta = h.indexedDB.get('sunupilot-offline').stores.get('meta').data;
    assert.ok(meta.has('7:prefetch'));
    assert.ok(meta.has('8:prefetch'));
    assert.equal(meta.get('7:prefetch').value.targets.some((target) => String(target.id) === '200'), false);
    assert.equal(meta.get('8:prefetch').value.targets.some((target) => String(target.id) === '99'), false);
  });

  test('la progression partielle survit à un rechargement et n’est réinitialisée que si la liste change', async () => {
    const idb = createVersionedIndexedDb();
    const h1 = createHarness({ companyOwner: '99', online: false, indexedDb: idb });
    await tick(30);
    await h1.Offline.savePrefetchTargets(companyPayload());

    await h1.Offline.metaWrite('prefetch', {
      status: 'partial',
      startedAt: 1111,
      completedAt: null,
      updatedAt: 2222,
      targets: expectedTargets(),
      companies: {
        '': { status: 'complete', fetched: 10, failed: 0, lastAt: 1500 },
        '99': { status: 'complete', fetched: 8, failed: 0, lastAt: 1600 },
        '100': { status: 'partial', fetched: 2, failed: 1, lastAt: 1700 }
      }
    });

    const h2 = createHarness({ companyOwner: '99', online: false, indexedDb: idb });
    await tick(30);
    const reloaded = plain(await h2.Offline.getPrefetchState());
    assert.equal(reloaded.status, 'partial');
    assert.equal(reloaded.startedAt, 1111);
    assert.equal(reloaded.completedAt, null);
    assert.deepEqual(reloaded.companies, {
      '': { status: 'complete', fetched: 10, failed: 0, lastAt: 1500 },
      '99': { status: 'complete', fetched: 8, failed: 0, lastAt: 1600 },
      '100': { status: 'partial', fetched: 2, failed: 1, lastAt: 1700 }
    });

    // Même liste : la progression et le statut global sont conservés.
    const same = plain(await h2.Offline.savePrefetchTargets(companyPayload()));
    assert.equal(same.status, 'partial');
    assert.equal(same.startedAt, 1111);
    assert.equal(same.completedAt, null);
    assert.deepEqual(same.companies, reloaded.companies);

    // Liste modifiée (nouvelle société) : la progression repart proprement pour cette liste.
    const changed = plain(await h2.Offline.savePrefetchTargets(companyPayload({
      extra: [{ id: 300, entreprise_nom: 'Société Delta', role: 'owner', source: 'equipe' }]
    })));
    assert.equal(changed.status, 'idle');
    assert.equal(changed.startedAt, null);
    assert.equal(changed.completedAt, null);
    assert.deepEqual(changed.targets.map((target) => target.id), ['', '99', '100', '300']);
    assert.deepEqual(changed.companies, pendingCompanies(['', '99', '100', '300']));

    // Liste revenue à l'identique : l'ancienne progression n'est pas ressuscitée.
    const reverted = plain(await h2.Offline.savePrefetchTargets(companyPayload()));
    assert.deepEqual(reverted.companies, pendingCompanies(['', '99', '100']));
  });

  test('une réponse invalide, un utilisateur absent ou IndexedDB indisponible ne détruisent pas les métadonnées', async () => {
    const idb = createVersionedIndexedDb();
    const h = createHarness({ companyOwner: '99', online: false, indexedDb: idb });
    await tick(30);
    await h.Offline.savePrefetchTargets(companyPayload());
    const before = JSON.stringify(idb.get('sunupilot-offline').stores.get('meta').data.get('7:prefetch'));

    assert.equal(await h.Offline.savePrefetchTargets({}), null);
    assert.equal(await h.Offline.savePrefetchTargets({ entreprises: 'invalide' }), null);
    assert.equal(JSON.stringify(idb.get('sunupilot-offline').stores.get('meta').data.get('7:prefetch')), before);

    const anonymous = createHarness({ user: null, online: false, indexedDb: idb });
    await tick(30);
    assert.equal(await anonymous.Offline.savePrefetchTargets(companyPayload()), null);
    assert.equal(await anonymous.Offline.getPrefetchState(), null);
    assert.equal(JSON.stringify(idb.get('sunupilot-offline').stores.get('meta').data.get('7:prefetch')), before);

    const noIdb = createHarness({ companyOwner: '99', online: false, hasIndexedDb: false });
    await tick(30);
    assert.equal(await noIdb.Offline.savePrefetchTargets(companyPayload()), null);
    assert.equal(await noIdb.Offline.getPrefetchState(), null);
    assert.equal(await noIdb.Offline.cacheWriteInScope({ userId: '7', companyOwner: '99' }, '/dashboard', { ca: 1 }), false);
    assert.equal(await noIdb.Offline.cacheReadInScope({ userId: '7', companyOwner: '99' }, '/dashboard'), null);
  });
});

function createIdleScheduler() {
  const queue = new Map();
  let seq = 0;
  return {
    queue,
    request(callback, options) {
      seq += 1;
      queue.set(seq, { callback, options });
      return seq;
    },
    cancel(id) { queue.delete(id); },
    flush() {
      const entries = Array.from(queue.entries());
      queue.clear();
      entries.forEach(([, item]) => item.callback({ didTimeout: false, timeRemaining: () => 50 }));
    }
  };
}

const callPath = (call) => call.url.replace(/^.*\/api/, '');
const callCompany = (call) => call.options.headers['X-SF-Company-Owner'] || '';

const pagination = (totalPages, extra = {}) => Object.assign(
  { pagination: { page: 1, limite: 20, total: 0, total_pages: totalPages } },
  extra
);

const waitFor = async (predicate, timeoutMs = 2500, message = 'Condition de test non atteinte dans le délai') => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await tick(5);
  }
  throw new Error(message);
};

const emptyCompanyResponse = (path) => {
  if (path === '/dashboard') return { ca: 0 };
  if (path === '/pro/company-context') return { devise: 'FCFA', fuseau_horaire: 'Africa/Dakar' };
  if (path === '/pro/warehouses') return { entrepots: [] };
  if (path.startsWith('/clients?')) return pagination(1, { clients: [] });
  if (path.startsWith('/produits?')) return pagination(1, { produits: [] });
  if (path.startsWith('/depenses')) return pagination(1, { depenses: [] });
  if (path.startsWith('/factures?type=facture')) return pagination(1, { factures: [] });
  if (path.startsWith('/factures?type=devis')) return pagination(1, { factures: [] });
  return {};
};

describe('Préchargement — plan borné, portées et en-têtes', () => {
  test('exécute le plan essentiel dans l’ordre, plafonne pages/détails et n’altère pas la société active', async () => {
    const h = createHarness({ companyOwner: '55', online: false });
    await tick(30);
    h.storageReads.length = 0;
    h.storageWrites.length = 0;
    const stateBefore = JSON.stringify(h.Offline.state);

    h.fetchImpl = async (url) => {
      const p = url.replace(/^\/api/, '');
      if (p === '/pro/team/companies') return jsonResponse(200, { entreprises: [], permissions: ['admin'] });
      if (p === '/dashboard') return jsonResponse(200, { ca: 1200, total_factures: 3 });
      if (p === '/pro/company-context') {
        return jsonResponse(200, { devise: 'XOF', fuseau_horaire: 'Africa/Dakar', permissions: ['admin'], token: 'secret' });
      }
      if (p === '/pro/warehouses') return jsonResponse(200, { entrepots: [{ id: 1, nom: 'Principal' }] });
      if (p === '/clients?page=1') return jsonResponse(200, pagination(2, { clients: [{ id: 1, nom: 'Awa' }] }));
      if (p === '/clients?page=2') return jsonResponse(200, pagination(2, { clients: [{ id: 2, nom: 'Binta' }] }));
      if (p.startsWith('/clients?')) return jsonResponse(200, pagination(2, { clients: [{ id: 99 }] }));
      if (p.startsWith('/produits?')) {
        const page = Number((p.match(/page=(\d+)/) || [])[1] || 1);
        return jsonResponse(200, pagination(9, { produits: [{ id: page }] }));
      }
      if (p === '/depenses?limite=200') return jsonResponse(200, pagination(4, { depenses: [{ id: 1 }] }));
      if (p === '/factures?type=facture&page=1') {
        return jsonResponse(200, pagination(5, { factures: [1, 2, 3, 4, 5, 6].map((id) => ({ id })) }));
      }
      if (p.startsWith('/factures?type=facture&page=')) return jsonResponse(200, pagination(5, { factures: [{ id: 88 }] }));
      if (p === '/factures?type=devis&page=1') {
        return jsonResponse(200, pagination(1, { factures: [3, 7, 8, 9, 10, 11].map((id) => ({ id })) }));
      }
      if (p.startsWith('/factures?type=devis&page=')) return jsonResponse(200, pagination(1, { factures: [] }));
      if (/^\/factures\/\d+$/.test(p)) return jsonResponse(200, { facture: { id: Number(p.split('/').pop()) }, lignes: [], paiements: [] });
      return jsonResponse(404, { error: 'introuvable' });
    };

    h.setOnline(true);
    const result = await h.Offline.prefetchNow();
    assert.equal(result.status, 'complete');

    const paths = h.fetchCalls.map(callPath);
    assert.deepEqual(paths, [
      '/pro/team/companies',
      '/dashboard',
      '/pro/company-context',
      '/pro/warehouses',
      '/clients?page=1',
      '/clients?page=2',
      '/produits?page=1',
      '/produits?page=2',
      '/produits?page=3',
      '/produits?page=4',
      '/produits?page=5',
      '/depenses?limite=200',
      '/factures?type=facture&page=1',
      '/factures?type=facture&page=2',
      '/factures?type=facture&page=3',
      '/factures?type=devis&page=1',
      '/factures/1',
      '/factures/2',
      '/factures/3',
      '/factures/4',
      '/factures/5',
      '/factures/7',
      '/factures/8',
      '/factures/9',
      '/factures/10'
    ]);

    for (const call of h.fetchCalls) {
      assert.equal(call.options.method, 'GET');
      assert.equal(call.options.headers['Content-Type'], 'application/json');
      assert.equal(call.options.headers['X-SF-Client'], 'web');
      assert.equal(call.options.headers.Authorization, undefined);
      assert.equal(call.options.headers['X-SF-Company-Owner'], undefined, 'espace personnel sans en-tête société');
      assert.equal(call.options.credentials, 'same-origin');
    }

    const state = plain(await h.Offline.getPrefetchState());
    assert.equal(state.status, 'complete');
    assert.equal(state.targets.length, 1);
    assert.deepEqual(state.companies[''], {
      status: 'complete', fetched: 24, failed: 0, lastAt: state.companies[''].lastAt
    });
    assert.equal(typeof state.startedAt, 'number');
    assert.equal(typeof state.completedAt, 'number');
    assert.equal(state.companies[''].lastAt >= state.startedAt, true);

    const contextCopy = await h.Offline.cacheReadInScope({ userId: '7', companyOwner: '' }, '/pro/company-context');
    assert.deepEqual(plain(contextCopy.data), { devise: 'XOF', fuseau_horaire: 'Africa/Dakar' });
    assert.doesNotMatch(JSON.stringify(contextCopy), /permissions|secret/);
    assert.deepEqual(plain((await h.Offline.cacheReadInScope({ userId: '7', companyOwner: '' }, '/factures/7')).data), {
      facture: { id: 7 }, lignes: [], paiements: []
    });

    assert.ok(!h.storageReads.includes('sf_company_owner'), 'la société active ne doit pas être lue');
    assert.ok(!h.storageWrites.includes('sf_company_owner'), 'la société active ne doit pas être écrite');
    assert.equal(h.localStorage.getItem('sf_company_owner'), '55');
    assert.equal(JSON.stringify(h.Offline.state), stateBefore, 'aucun état actif ne doit changer');
    assert.equal(h.events.some((event) => event.type === 'sf-company-changed'), false);
    assert.equal(h.toasts.length, 0);
  });

  test('porte l’en-tête et la portée de chaque société cible sans mélanger ni lire la société active', async () => {
    const h = createHarness({
      companyOwner: '55',
      online: false,
      requestIdleCallback: () => 1,
      cancelIdleCallback: () => {}
    });
    await tick(30);
    h.storageReads.length = 0;
    h.storageWrites.length = 0;
    const stateBefore = JSON.stringify(h.Offline.state);

    h.fetchImpl = async (url) => {
      const p = url.replace(/^\/api/, '');
      if (p === '/pro/team/companies') {
        return jsonResponse(200, {
          entreprises: [{ id: 99, entreprise_nom: 'Alpha', role: 'owner', source: 'equipe', is_primary: 1 }]
        });
      }
      return jsonResponse(200, emptyCompanyResponse(p));
    };

    h.setOnline(true);
    const result = await h.Offline.prefetchNow();
    assert.equal(result.status, 'complete');

    const personalCalls = h.fetchCalls.filter((call) => callCompany(call) === '');
    const companyCalls = h.fetchCalls.filter((call) => callCompany(call) === '99');
    assert.equal(personalCalls.length > 0, true);
    assert.equal(companyCalls.length > 0, true);
    assert.equal(personalCalls.length + companyCalls.length, h.fetchCalls.length, 'aucune requête sans portée attendue');
    assert.equal(companyCalls.some((call) => callPath(call) === '/dashboard'), true);
    assert.equal(personalCalls.some((call) => callPath(call) === '/dashboard'), true);

    for (const call of h.fetchCalls) {
      assert.equal(call.options.headers['X-SF-Company-Owner'], callCompany(call) || undefined);
    }
    const enumCall = h.fetchCalls.find((call) => callPath(call) === '/pro/team/companies');
    assert.equal(enumCall.options.headers['X-SF-Company-Owner'], undefined, 'l’énumération n’est pas une société cible');

    assert.equal(h.fetchCalls.some((call) => call.options.headers['X-SF-Company-Owner'] === '55'), false);
    assert.ok(!h.storageReads.includes('sf_company_owner'));
    assert.ok(!h.storageWrites.includes('sf_company_owner'));
    assert.equal(h.localStorage.getItem('sf_company_owner'), '55');
    assert.equal(JSON.stringify(h.Offline.state), stateBefore);
    assert.equal(h.events.some((event) => event.type === 'sf-company-changed'), false);

    const reads = h.indexedDB.get('sunupilot-offline').stores.get('reads').data;
    assert.ok(reads.has('7:99|/dashboard'));
    assert.ok(reads.has('7:|/dashboard'));
    assert.equal(await h.Offline.cacheRead('/dashboard'), null, 'la société active 55 ne voit pas les copies préchargées');
    assert.deepEqual(plain((await h.Offline.cacheReadInScope({ userId: '7', companyOwner: '99' }, '/dashboard')).data), { ca: 0 });
    assert.deepEqual(plain((await h.Offline.cacheReadInScope({ userId: '7', companyOwner: '' }, '/dashboard')).data), { ca: 0 });
  });

  test('le client natif porte le jeton Bearer et credentials omit', async () => {
    const h = createHarness({ companyOwner: '55', online: false });
    await tick(30);
    h.context.window.SAMAFACTURE_NATIVE_APP = true;
    h.localStorage.setItem('sf_token', 'jeton-natif');

    h.fetchImpl = async (url) => {
      const p = url.replace(/^\/api/, '');
      if (p === '/pro/team/companies') return jsonResponse(200, { entreprises: [] });
      return jsonResponse(200, emptyCompanyResponse(p));
    };
    h.setOnline(true);
    await h.Offline.prefetchNow();

    assert.equal(h.fetchCalls.length > 0, true);
    for (const call of h.fetchCalls) {
      assert.equal(call.options.headers['X-SF-Client'], 'native');
      assert.equal(call.options.headers.Authorization, 'Bearer jeton-natif');
      assert.equal(call.options.headers['X-SF-Company-Owner'], undefined);
      assert.equal(call.options.credentials, 'omit');
    }
  });
});

describe('Préchargement — ordonnancement, gardes et concurrence', () => {
  test('n’exécute aucune requête hors ligne, onglet caché, sans session, sans stockage ou pendant une synchronisation', async () => {
    const offline = createIdleScheduler();
    const hOffline = createHarness({
      online: false, requestIdleCallback: offline.request, cancelIdleCallback: offline.cancel
    });
    await tick(30);
    assert.equal(offline.queue.size, 0);
    assert.equal((await hOffline.Offline.prefetchNow()).skipped, 'offline');
    assert.equal(hOffline.fetchCalls.length, 0);

    const hiddenIdle = createIdleScheduler();
    const hHidden = createHarness({
      online: true, hidden: true, requestIdleCallback: hiddenIdle.request, cancelIdleCallback: hiddenIdle.cancel
    });
    await tick(30);
    assert.equal(hiddenIdle.queue.size, 0);
    assert.equal((await hHidden.Offline.prefetchNow()).skipped, 'hidden');
    assert.equal(hHidden.fetchCalls.length, 0);

    const anonIdle = createIdleScheduler();
    const hAnon = createHarness({
      online: true, user: null, requestIdleCallback: anonIdle.request, cancelIdleCallback: anonIdle.cancel
    });
    await tick(30);
    assert.equal(anonIdle.queue.size, 0);
    assert.equal((await hAnon.Offline.prefetchNow()).skipped, 'no-session');
    assert.equal(hAnon.fetchCalls.length, 0);

    const hNoIdb = createHarness({ online: false, hasIndexedDb: false });
    await tick(30);
    hNoIdb.setOnline(true);
    assert.equal((await hNoIdb.Offline.prefetchNow()).skipped, 'no-indexeddb');
    assert.equal(hNoIdb.fetchCalls.length, 0);

    const syncIdle = createIdleScheduler();
    const hSyncing = createHarness({
      online: false, requestIdleCallback: syncIdle.request, cancelIdleCallback: syncIdle.cancel
    });
    await tick(30);
    hSyncing.setOnline(true);
    hSyncing.Offline.state.syncing = true;
    assert.equal((await hSyncing.Offline.prefetchNow()).skipped, 'syncing');
    assert.equal(hSyncing.Offline.schedulePrefetch(), false);
    assert.equal(syncIdle.queue.size, 0);
    assert.equal(hSyncing.fetchCalls.length, 0);
  });

  test('planifie un seul cycle au repos, utilise un délai borné et reprend sans rafale au retour en ligne', async () => {
    const idle = createIdleScheduler();
    const h = createHarness({
      online: true, requestIdleCallback: idle.request, cancelIdleCallback: idle.cancel
    });
    // init() attend refresh() puis loadReadIndex() avant schedulePrefetch() : sous charge de la
    // suite complète, une attente fixe de 30 ms peut expirer avant la planification. On attend
    // donc la condition réelle (entrée planifiée), avec une borne déterministe.
    await waitFor(() => idle.queue.size === 1, 2500,
      'le cycle de préchargement au repos n’a pas été planifié dans le délai de 2,5 s');
    assert.equal(idle.queue.size, 1, 'init planifie un seul cycle au repos');
    assert.equal(h.fetchCalls.length, 0, 'aucune requête avant le déclenchement au repos');
    const scheduledOptions = Array.from(idle.queue.values())[0].options;
    assert.equal(typeof scheduledOptions.timeout, 'number');
    assert.equal(scheduledOptions.timeout > 0 && scheduledOptions.timeout <= 5000, true);
    assert.equal(h.Offline.schedulePrefetch(), false, 'pas de second cycle en attente');
    assert.equal(idle.queue.size, 1);

    h.fetchImpl = async (url) => {
      const p = url.replace(/^\/api/, '');
      if (p === '/pro/team/companies') return jsonResponse(200, { entreprises: [] });
      return jsonResponse(200, emptyCompanyResponse(p));
    };
    idle.flush();
    await waitFor(async () => (await h.Offline.getPrefetchState())?.status === 'complete');
    assert.equal(h.fetchCalls.filter((call) => callPath(call) === '/pro/team/companies').length, 1);
    const dashboardCalls = h.fetchCalls.filter((call) => callPath(call) === '/dashboard').length;
    assert.equal(dashboardCalls, 1);

    h.fireWindowEvent('offline');
    h.fireWindowEvent('online');
    await tick(10);
    assert.equal(idle.queue.size, 1, 'un seul cycle planifié au retour en ligne');
    assert.equal(h.Offline.schedulePrefetch(), false);
    idle.flush();
    await waitFor(async () => {
      const state = await h.Offline.getPrefetchState();
      return state?.status === 'complete'
        && h.fetchCalls.filter((call) => callPath(call) === '/pro/team/companies').length === 2;
    });
    await tick(20);
    assert.equal(h.fetchCalls.filter((call) => callPath(call) === '/pro/team/companies').length, 2);
    assert.equal(h.fetchCalls.filter((call) => callPath(call) === '/dashboard').length, dashboardCalls,
      'une société déjà complète n’est pas redemandée');
  });

  test('limite la concurrence à 2, sérialise chaque société et garantit un seul cycle par utilisateur', async () => {
    const h = createHarness({ online: false });
    await tick(30);
    h.setOnline(true);

    let active = 0;
    let maxActive = 0;
    const activeByCompany = new Map();
    const maxByCompany = new Map();
    const companies = ['', '99', '100'];

    h.fetchImpl = async (url, options) => {
      const p = url.replace(/^\/api/, '');
      if (p === '/pro/team/companies') {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return jsonResponse(200, companyPayload({ firstName: 'Alpha' }));
      }
      const company = options.headers['X-SF-Company-Owner'] || '';
      active += 1;
      maxActive = Math.max(maxActive, active);
      activeByCompany.set(company, (activeByCompany.get(company) || 0) + 1);
      maxByCompany.set(company, Math.max(maxByCompany.get(company) || 0, activeByCompany.get(company)));
      await new Promise((resolve) => setTimeout(resolve, 3));
      activeByCompany.set(company, activeByCompany.get(company) - 1);
      active -= 1;
      return jsonResponse(200, emptyCompanyResponse(p));
    };

    const results = await Promise.all([
      h.Offline.prefetchNow(),
      h.Offline.prefetchNow(),
      h.Offline.prefetchNow()
    ]);
    results.forEach((result) => assert.equal(result.status, 'complete'));
    assert.equal(h.fetchCalls.filter((call) => callPath(call) === '/pro/team/companies').length, 1,
      'single-flight : une seule énumération pour trois appels concurrents');
    assert.equal(maxActive, 2, 'la concurrence réseau est plafonnée à 2');
    for (const company of companies) {
      assert.equal(maxByCompany.get(company), 1, 'une société reste séquentielle : ' + company);
      const paths = h.fetchCalls
        .filter((call) => callPath(call) !== '/pro/team/companies' && callCompany(call) === company)
        .map(callPath);
      assert.deepEqual(paths, [
        '/dashboard',
        '/pro/company-context',
        '/pro/warehouses',
        '/clients?page=1',
        '/produits?page=1',
        '/depenses?limite=200',
        '/factures?type=facture&page=1',
        '/factures?type=devis&page=1'
      ]);
    }
  });
});

describe('Préchargement — pannes partielles, quota, reprise et annulation', () => {
  test('un 401 interrompt tout le cycle, exige l’authentification et conserve la file', async () => {
    const h = createHarness({ online: false });
    await tick(30);
    const queued = await h.Api.request('/clients', { method: 'POST', body: { nom: 'Client hors ligne' } });
    assert.equal(queued.queued, true);
    assert.equal(h.indexedDB.get('sunupilot-offline').stores.get('queue').data.size, 1);
    h.toasts.length = 0;

    h.fetchImpl = async (url) => {
      const p = url.replace(/^\/api/, '');
      if (p === '/pro/team/companies') return jsonResponse(200, { entreprises: [] });
      if (p === '/dashboard') return jsonResponse(401, { error: 'Session expirée' });
      throw new Error('Requête inattendue après 401 : ' + p);
    };
    h.setOnline(true);
    const result = await h.Offline.prefetchNow();

    assert.equal(result.status, 'partial');
    assert.equal(h.Offline.state.authNeeded, true);
    assert.deepEqual(h.fetchCalls.map(callPath), ['/pro/team/companies', '/dashboard']);
    const state = plain(await h.Offline.getPrefetchState());
    assert.equal(state.status, 'partial');
    assert.equal(state.companies[''].status, 'partial');
    assert.equal(state.companies[''].failed, 1);
    assert.equal(state.companies[''].fetched, 0);
    assert.equal(h.indexedDB.get('sunupilot-offline').stores.get('queue').data.size, 1,
      'la file de saisies hors ligne n’est jamais purgée par un 401 de préchargement');
    assert.equal(h.toasts.length, 0);
  });

  test('403/404 ignorent seulement leur société ; réseau, 5xx JSON et 5xx HTML passent partiel sans effacer les copies valides', async () => {
    const h = createHarness({ online: false });
    await tick(30);
    h.fetchImpl = async (url) => {
      const p = url.replace(/^\/api/, '');
      if (p === '/pro/team/companies') {
        return jsonResponse(200, {
          entreprises: [99, 100, 101, 102].map((id) => ({
            id, entreprise_nom: 'Société ' + id, role: 'owner', source: 'equipe'
          }))
        });
      }
      const company = h.fetchCalls[h.fetchCalls.length - 1].options.headers['X-SF-Company-Owner'] || '';
      if (company === '100' && p === '/dashboard') return jsonResponse(403, { error: 'Accès refusé' });
      if (company === '102' && p === '/dashboard') return jsonResponse(404, { error: 'Introuvable' });
      if (company === '' && p === '/pro/company-context') return jsonResponse(500, { error: 'Erreur interne' });
      if (company === '99' && p === '/pro/warehouses') {
        return {
          ok: false, status: 502, statusText: 'Bad Gateway',
          headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'text/html' : null) },
          json: async () => { throw new Error('pas du JSON'); }
        };
      }
      return jsonResponse(200, emptyCompanyResponse(p));
    };
    h.setOnline(true);
    // setOnline ne déclenche pas l'événement « online » : rétablir la joignabilité comme le fait son écouteur.
    h.Offline.markReachable(true);
    const result = await h.Offline.prefetchNow();
    assert.equal(result.status, 'partial');

    const state = plain(await h.Offline.getPrefetchState());
    assert.equal(state.companies[''].status, 'partial');
    assert.equal(state.companies[''].fetched, 1);
    assert.equal(state.companies[''].failed, 1);
    assert.equal(state.companies['99'].status, 'partial');
    assert.equal(state.companies['99'].fetched, 2);
    assert.equal(state.companies['99'].failed, 1);
    assert.equal(state.companies['100'].status, 'ignored');
    assert.equal(state.companies['100'].failed, 1);
    assert.equal(state.companies['102'].status, 'ignored');
    assert.equal(state.companies['101'].status, 'complete');
    assert.equal(state.companies['101'].fetched, 8);
    assert.equal(state.companies['101'].failed, 0);

    const pathsFor = (company) => h.fetchCalls
      .filter((call) => callPath(call) !== '/pro/team/companies' && callCompany(call) === company)
      .map(callPath);
    assert.deepEqual(pathsFor('100'), ['/dashboard']);
    assert.deepEqual(pathsFor('102'), ['/dashboard']);
    assert.equal(pathsFor('').some((p) => p === '/pro/company-context'), true);
    assert.equal(pathsFor('').some((p) => p === '/pro/warehouses'), false);

    assert.equal(await h.Offline.cacheReadInScope({ userId: '7', companyOwner: '' }, '/dashboard') !== null, true);
    assert.equal(await h.Offline.cacheReadInScope({ userId: '7', companyOwner: '' }, '/pro/company-context'), null);
    assert.equal(await h.Offline.cacheReadInScope({ userId: '7', companyOwner: '99' }, '/pro/company-context') !== null, true);
    assert.equal(await h.Offline.cacheReadInScope({ userId: '7', companyOwner: '99' }, '/pro/warehouses'), null);
    assert.equal(await h.Offline.cacheReadInScope({ userId: '7', companyOwner: '101' }, '/dashboard') !== null, true);
    assert.equal(await h.Offline.cacheReadInScope({ userId: '7', companyOwner: '100' }, '/dashboard'), null);

    assert.equal(h.toasts.length, 0);
    assert.equal(h.Offline.state.authNeeded, false);
    assert.equal(h.Offline.state.reachable, true);
    assert.equal(h.Offline.state.staleSince, null);
  });

  test('un quota atteint conserve les copies valides, marque storage-full et la reprise saute les pages déjà complètes', async () => {
    const h = createHarness({ online: false });
    await tick(30);
    h.fetchImpl = async (url) => {
      const p = url.replace(/^\/api/, '');
      if (p === '/pro/team/companies') return jsonResponse(200, { entreprises: [] });
      return jsonResponse(200, emptyCompanyResponse(p));
    };
    const readsStore = h.indexedDB.get('sunupilot-offline').stores.get('reads');
    const realSet = readsStore.data.set.bind(readsStore.data);
    let writes = 0;
    readsStore.data.set = (key, value) => {
      writes += 1;
      if (writes > 2) throw new Error('QuotaExceededError');
      return realSet(key, value);
    };

    h.setOnline(true);
    const first = await h.Offline.prefetchNow();
    assert.equal(first.status, 'storage-full');
    assert.deepEqual(h.fetchCalls.map(callPath), [
      '/pro/team/companies',
      '/dashboard',
      '/pro/company-context',
      '/pro/warehouses'
    ]);
    let state = plain(await h.Offline.getPrefetchState());
    assert.equal(state.status, 'storage-full');
    assert.equal(state.companies[''].status, 'partial');
    assert.equal(state.companies[''].fetched, 2);
    assert.equal(state.companies[''].failed, 1);
    assert.equal(readsStore.data.size, 2, 'les deux copies déjà valides restent sur l’appareil');
    assert.ok(readsStore.data.has('7:|/dashboard'));
    assert.ok(readsStore.data.has('7:|/pro/company-context'));
    assert.equal(readsStore.data.has('7:|/pro/warehouses'), false);

    readsStore.data.set = realSet;
    const callsBefore = h.fetchCalls.length;
    const second = await h.Offline.prefetchNow();
    assert.equal(second.status, 'complete');
    const resumedPaths = h.fetchCalls.slice(callsBefore).map(callPath);
    assert.equal(resumedPaths[0], '/pro/team/companies');
    assert.equal(resumedPaths.includes('/dashboard'), false, 'une copie complète n’est pas redemandée');
    assert.equal(resumedPaths.includes('/pro/company-context'), false);
    assert.equal(resumedPaths[1], '/pro/warehouses');
    state = plain(await h.Offline.getPrefetchState());
    assert.equal(state.status, 'complete');
    assert.equal(state.companies[''].status, 'complete');
    assert.ok(readsStore.data.has('7:|/pro/warehouses'));
  });

  test('la reprise d’un état partiel ne redemande ni les pages ni les sociétés complètes, et réinitialise si la liste change', async () => {
    const h = createHarness({ online: false });
    await tick(30);
    let cycle = 0;
    let companiesPayload = { entreprises: [] };
    h.fetchImpl = async (url, options) => {
      const p = url.replace(/^\/api/, '');
      if (p === '/pro/team/companies') return jsonResponse(200, companiesPayload);
      const company = options.headers['X-SF-Company-Owner'] || '';
      if (company === '55') return jsonResponse(200, emptyCompanyResponse(p));
      if (p === '/clients?page=1') return jsonResponse(200, pagination(3, { clients: [{ id: 1 }] }));
      if (p === '/clients?page=2') {
        if (cycle === 0) throw new TypeError('Failed to fetch');
        return jsonResponse(200, pagination(3, { clients: [{ id: 2 }] }));
      }
      if (p === '/clients?page=3') return jsonResponse(200, pagination(3, { clients: [{ id: 3 }] }));
      if (p === '/produits?page=1') return jsonResponse(200, pagination(1, { produits: [{ id: 1 }] }));
      if (p === '/depenses?limite=200') return jsonResponse(200, pagination(1, { depenses: [] }));
      if (p === '/factures?type=facture&page=1') return jsonResponse(200, pagination(1, { factures: [] }));
      if (p === '/factures?type=devis&page=1') return jsonResponse(200, pagination(1, { factures: [] }));
      return jsonResponse(200, emptyCompanyResponse(p));
    };
    h.setOnline(true);

    const first = await h.Offline.prefetchNow();
    assert.equal(first.status, 'partial');
    assert.deepEqual(h.fetchCalls.map(callPath), [
      '/pro/team/companies',
      '/dashboard',
      '/pro/company-context',
      '/pro/warehouses',
      '/clients?page=1',
      '/clients?page=2'
    ]);
    let state = plain(await h.Offline.getPrefetchState());
    assert.equal(state.status, 'partial');
    assert.equal(state.companies[''].status, 'partial');
    assert.equal(state.companies[''].fetched, 4);
    assert.equal(state.companies[''].failed, 1);

    cycle = 1;
    const callsAfterFirst = h.fetchCalls.length;
    const second = await h.Offline.prefetchNow();
    assert.equal(second.status, 'complete');
    assert.deepEqual(h.fetchCalls.slice(callsAfterFirst).map(callPath), [
      '/pro/team/companies',
      '/clients?page=2',
      '/clients?page=3',
      '/produits?page=1',
      '/depenses?limite=200',
      '/factures?type=facture&page=1',
      '/factures?type=devis&page=1'
    ]);
    state = plain(await h.Offline.getPrefetchState());
    assert.equal(state.status, 'complete');
    assert.equal(state.companies[''].status, 'complete');

    const callsAfterSecond = h.fetchCalls.length;
    await h.Offline.prefetchNow();
    assert.deepEqual(h.fetchCalls.slice(callsAfterSecond).map(callPath), ['/pro/team/companies'],
      'une société complète n’est pas préchargée de nouveau tant que la liste ne change pas');

    cycle = 2;
    companiesPayload = {
      entreprises: [{ id: 55, entreprise_nom: 'Société 55', role: 'owner', source: 'equipe' }]
    };
    const callsBeforeChanged = h.fetchCalls.length;
    const third = await h.Offline.prefetchNow();
    assert.equal(third.status, 'complete');
    const changedPaths = h.fetchCalls.slice(callsBeforeChanged);
    const personalPaths = changedPaths
      .filter((call) => callPath(call) !== '/pro/team/companies' && callCompany(call) === '')
      .map(callPath);
    assert.equal(personalPaths.includes('/dashboard'), true, 'la progression repart pour la nouvelle liste');
    assert.equal(changedPaths.some((call) => callCompany(call) === '55' && callPath(call) === '/dashboard'), true);
    state = plain(await h.Offline.getPrefetchState());
    assert.deepEqual(state.targets.map((target) => target.id), ['', '55']);
    assert.equal(state.companies[''].status, 'complete');
    assert.equal(state.companies['55'].status, 'complete');
  });

  test('la déconnexion ou le changement d’utilisateur annule le cycle et empêche toute écriture croisée', async () => {
    const h = createHarness({ online: false });
    await tick(30);
    let releaseDashboard;
    const dashboardGate = new Promise((resolve) => { releaseDashboard = resolve; });
    h.fetchImpl = async (url, options) => {
      const p = url.replace(/^\/api/, '');
      if (p === '/pro/team/companies') return jsonResponse(200, { entreprises: [] });
      if (p === '/dashboard') {
        return new Promise((resolve, reject) => {
          if (options.signal && options.signal.aborted) return reject(new Error('Aborted'));
          if (options.signal) options.signal.addEventListener('abort', () => reject(new Error('Aborted')));
          dashboardGate.then(() => resolve(jsonResponse(200, { ca: 1 })));
        });
      }
      throw new Error('Requête inattendue : ' + p);
    };
    h.setOnline(true);

    const run = h.Offline.prefetchNow();
    await waitFor(() => h.fetchCalls.some((call) => callPath(call) === '/dashboard'));
    h.Api.clearSession({ remote: false });
    const result = await run;
    assert.equal(result.status, 'canceled');
    assert.equal(h.fetchCalls.some((call) => callPath(call) === '/pro/company-context'), false);
    assert.equal(h.indexedDB.get('sunupilot-offline').stores.get('reads').data.size, 0);
    assert.equal(h.localStorage.getItem('sf_user'), null);
    releaseDashboard();

    const h2 = createHarness({ online: false });
    await tick(30);
    let releaseSecond;
    const secondGate = new Promise((resolve) => { releaseSecond = resolve; });
    h2.fetchImpl = async (url) => {
      const p = url.replace(/^\/api/, '');
      if (p === '/pro/team/companies') return jsonResponse(200, { entreprises: [] });
      if (p === '/dashboard') {
        return secondGate.then(() => jsonResponse(200, { ca: 2 }));
      }
      throw new Error('Requête inattendue : ' + p);
    };
    h2.setOnline(true);
    const run2 = h2.Offline.prefetchNow();
    await waitFor(() => h2.fetchCalls.some((call) => callPath(call) === '/dashboard'));
    h2.localStorage.setItem('sf_user', JSON.stringify({ id: 8, devise: 'FCFA' }));
    releaseSecond();
    const result2 = await run2;
    assert.equal(result2.status, 'canceled');
    assert.equal(h2.fetchCalls.some((call) => callPath(call) === '/pro/company-context'), false);
    assert.equal(h2.indexedDB.get('sunupilot-offline').stores.get('reads').data.size, 0,
      'aucune copie n’est écrite dans la portée de l’utilisateur précédent après changement de compte');
    assert.equal(await h2.Offline.getPrefetchState(), null, 'l’état du nouvel utilisateur reste vierge');
  });

  test('la déconnexion annule aussi un cycle planifié au repos', async () => {
    const idle = createIdleScheduler();
    const h = createHarness({
      online: true, requestIdleCallback: idle.request, cancelIdleCallback: idle.cancel
    });
    // init() attend refresh() puis loadReadIndex() avant schedulePrefetch() : sous charge de la
    // suite complète, une attente fixe de 30 ms peut expirer avant la planification. On attend
    // donc la condition réelle (entrée planifiée), avec une borne déterministe.
    await waitFor(() => idle.queue.size === 1, 2500,
      'le cycle de préchargement au repos n’a pas été planifié dans le délai de 2,5 s');
    assert.equal(idle.queue.size, 1);
    h.Api.clearSession({ remote: false });
    assert.equal(idle.queue.size, 0);
    idle.flush();
    await tick(20);
    assert.equal(h.fetchCalls.length, 0);
  });
});
