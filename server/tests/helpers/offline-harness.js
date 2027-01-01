'use strict';

// Harnais partagé des tests hors ligne : public/js/api.js exécuté tel quel dans un contexte `vm`
// avec un IndexedDB, un localStorage et un fetch simulés.

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const apiSource = fs.readFileSync(path.resolve(__dirname, '../../../public/js/api.js'), 'utf8');
const tick = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));

// ----- IndexedDB minimal en mémoire (put/get/getAll/delete/clear, transactions atomiques) -----
// `db.transaction(storeOrStores, mode)` accepte un nom de store ou un tableau de noms.
// Chaque transaction est journalisée dans `indexedDB.transactions` : { stores: [...], mode,
// ops: ['store.op', ...], committed, aborted }. Ses opérations sont mises en attente puis
// appliquées en une seule fois à la validation complète (commit) ; si une opération échoue,
// rien n'est appliqué, onerror/onabort sont déclenchés et oncomplete ne l'est pas.
// `indexedDB.failNext(store, op)` injecte l'échec de la prochaine opération correspondante
// (`op` = 'put' | 'get' | 'getAll' | 'delete' | 'clear' ou '*').
function createFakeIndexedDb() {
  const databases = new Map();
  const transactions = [];
  let failNextOp = null;

  const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

  function createStore(name, spec) {
    return {
      name,
      spec,
      keyPath: (spec && spec.keyPath) || 'key',
      data: new Map()
    };
  }

  function createTransaction(db, rawStores, mode) {
    const names = (Array.isArray(rawStores) ? rawStores : [rawStores]).slice();
    const record = { stores: names.slice(), mode, ops: [], committed: false, aborted: false };
    transactions.push(record);

    const tx = {
      oncomplete: null,
      onerror: null,
      onabort: null,
      finished: false,
      running: false,
      queue: [],
      staged: new Map(),
      current: null
    };

    const fail = (error) => {
      if (tx.finished) return;
      tx.finished = true;
      record.aborted = true;
      tx.queue.length = 0;
      tx.staged.clear();
      const current = tx.current;
      tx.current = null;
      if (current && current.request.onerror) {
        current.request.error = error;
        current.request.onerror();
      }
      if (tx.onerror) tx.onerror(error);
      if (tx.onabort) tx.onabort();
    };

    const commit = () => {
      if (tx.finished) return;
      tx.finished = true;
      for (const entry of tx.staged.values()) {
        const store = db.stores.get(entry.store);
        if (!store) continue;
        if (entry.type === 'put') store.data.set(entry.key, entry.value);
        else if (entry.type === 'delete') store.data.delete(entry.key);
        else if (entry.type === 'clear') store.data.clear();
      }
      tx.staged.clear();
      record.committed = true;
      if (tx.oncomplete) tx.oncomplete();
    };

    const step = () => {
      if (tx.finished) return;
      const next = tx.queue.shift();
      if (!next) {
        tx.running = false;
        commit();
        return;
      }
      tx.current = next;
      setTimeout(() => {
        if (tx.finished) return;
        const failure = failNextOp;
        if (failure && failure.store === next.store && (failure.op === '*' || failure.op === next.op)) {
          failNextOp = null;
          fail(failure.error || new Error('Échec injecté : ' + next.store + '.' + next.op));
          return;
        }
        let value;
        try {
          value = next.work();
        } catch (error) {
          fail(error);
          return;
        }
        next.request.result = value;
        if (next.request.onsuccess) next.request.onsuccess();
        if (tx.finished) return;
        tx.current = null;
        step();
      }, 0);
    };

    tx.abort = () => {
      if (tx.finished) return;
      tx.finished = true;
      record.aborted = true;
      tx.queue.length = 0;
      tx.staged.clear();
      if (tx.onabort) tx.onabort();
    };

    const viewOf = (store) => {
      const view = new Map();
      for (const [key, value] of store.data.entries()) view.set(key, clone(value));
      for (const entry of tx.staged.values()) {
        if (entry.store !== store.name) continue;
        if (entry.type === 'put') view.set(entry.key, clone(entry.value));
        else if (entry.type === 'delete') view.delete(entry.key);
        else if (entry.type === 'clear') view.clear();
      }
      return view;
    };

    tx.objectStore = (name) => {
      const store = db.stores.get(name);
      if (!store) throw new Error('Store inconnu : ' + name);
      const stagedKey = (key) => name + '\u0000k:' + String(key);
      const enqueue = (op, request, work) => {
        record.ops.push(name + '.' + op);
        tx.queue.push({ store: name, op, request, work });
        if (!tx.running && !tx.finished) {
          tx.running = true;
          step();
        }
        return request;
      };
      return {
        put(value) {
          const request = {};
          return enqueue('put', request, () => {
            const stored = clone(value);
            const key = stored[store.keyPath];
            tx.staged.set(stagedKey(key), { store: name, type: 'put', key, value: stored });
            return key;
          });
        },
        get(id) {
          const request = {};
          return enqueue('get', request, () => {
            const view = viewOf(store);
            return view.has(id) ? clone(view.get(id)) : undefined;
          });
        },
        getAll() {
          const request = {};
          return enqueue('getAll', request, () => Array.from(viewOf(store).values()).map(clone));
        },
        delete(id) {
          const request = {};
          return enqueue('delete', request, () => {
            tx.staged.set(stagedKey(id), { store: name, type: 'delete', key: id });
          });
        },
        clear() {
          const request = {};
          return enqueue('clear', request, () => {
            tx.staged.set(name + '\u0000#clear', { store: name, type: 'clear' });
          });
        },
        createIndex() {}
      };
    };
    return tx;
  }

  return {
    transactions,
    failNext(store, op = '*') { failNextOp = { store, op }; },
    clearFailures() { failNextOp = null; },
    stores(name) { return databases.get(name); },
    open(name) {
      const request = {};
      setTimeout(() => {
        let db = databases.get(name);
        const isNew = !db;
        if (isNew) {
          db = { stores: new Map() };
          databases.set(name, db);
        }
        const api = {
          objectStoreNames: { contains: (store) => db.stores.has(store) },
          createObjectStore(store, spec) {
            db.stores.set(store, createStore(store, spec));
            return { createIndex() {} };
          },
          transaction(storeOrStores, mode) {
            const names = Array.isArray(storeOrStores) ? storeOrStores : [storeOrStores];
            for (const storeName of names) {
              if (!db.stores.has(storeName)) throw new Error('Store inconnu : ' + storeName);
            }
            return createTransaction(db, names, mode);
          }
        };
        request.result = api;
        if (isNew && request.onupgradeneeded) request.onupgradeneeded();
        if (request.onsuccess) request.onsuccess();
      }, 0);
      return request;
    }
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
function htmlResponse(status) {
  return {
    ok: false,
    status,
    statusText: 'Bad Gateway',
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'text/html' : null) },
    json: async () => { throw new Error('pas du JSON'); }
  };
}

function createHarness({ online = true, user = { id: 7, devise: 'FCFA' }, token = 'jeton-test', native = false, document: customDocument = null } = {}) {
  const store = new Map();
  // Web same-origin : pas de jeton lisible par JS (session dans le cookie HttpOnly). Le mode
  // natif Capacitor (testé explicitement) conserve le jeton Bearer dans localStorage.
  if (token && native) store.set('sf_token', token);
  if (user) store.set('sf_user', JSON.stringify(user));
  const localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: (key) => { store.delete(key); }
  };

  const toasts = [];
  const events = [];
  const fetchCalls = [];
  const harness = { fetchImpl: async () => jsonResponse(200, {}), toasts, fetchCalls, events, localStorage, store };

  const navigator = { onLine: online };
  const fakeIndexedDb = createFakeIndexedDb();
  const windowStub = {
    // Dans un navigateur, `window` est l'objet global : indexedDB y est donc aussi présent.
    indexedDB: fakeIndexedDb,
    crypto: globalThis.crypto,
    location: {
      hostname: 'app.example.com', port: '', pathname: '/factures.html',
      href: 'https://app.example.com/factures.html', origin: 'https://app.example.com'
    },
    addEventListener() {},
    dispatchEvent: (event) => { events.push(event); },
    confirm: () => true
  };
  if (native) windowStub.SAMAFACTURE_NATIVE_APP = true;
  class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } }

  const documentStub = customDocument || {
    readyState: 'complete', body: null, hidden: false, activeElement: null,
    addEventListener() {}, removeEventListener() {}, querySelectorAll: () => [],
    querySelector: () => null, getElementById: () => null, contains: () => false
  };

  const context = vm.createContext({
    window: windowStub,
    location: windowStub.location,
    document: documentStub,
    navigator,
    localStorage,
    indexedDB: fakeIndexedDb,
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
  });
  vm.runInContext(apiSource + '\n;this.__Api = Api; this.__Offline = Offline;', context, { filename: 'public/js/api.js' });
  // Remplace le toast graphique (DOM) par un enregistreur.
  context.showToast = (message, type) => { toasts.push({ message, type }); };

  Object.assign(harness, {
    Api: context.__Api,
    Offline: context.__Offline,
    context,
    window: windowStub,
    document: documentStub,
    setOnline(value) { navigator.onLine = value; },
    indexedDB: context.indexedDB
  });
  return harness;
}

const networkError = () => { throw new TypeError('Failed to fetch'); };

module.exports = { createHarness, jsonResponse, htmlResponse, networkError, tick };
