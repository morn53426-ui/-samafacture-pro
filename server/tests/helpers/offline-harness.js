'use strict';

// Harnais partagé des tests hors ligne : public/js/api.js exécuté tel quel dans un contexte `vm`
// avec un IndexedDB, un localStorage et un fetch simulés.

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const apiSource = fs.readFileSync(path.resolve(__dirname, '../../../public/js/api.js'), 'utf8');
const tick = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));

// ----- IndexedDB minimal en mémoire (put/get/getAll/delete/clear, transactions asynchrones) -----
function createFakeIndexedDb() {
  const databases = new Map();

  function createStore(spec) {
    const data = new Map();
    const op = (transaction, apply) => {
      const request = {};
      setTimeout(() => {
        request.result = apply();
        if (request.onsuccess) request.onsuccess();
        if (transaction.oncomplete) transaction.oncomplete();
      }, 0);
      return request;
    };
    return {
      spec,
      data,
      bind(transaction) {
        const key = (value) => value[spec.keyPath];
        return {
          put: (value) => op(transaction, () => { data.set(key(value), JSON.parse(JSON.stringify(value))); return key(value); }),
          get: (id) => op(transaction, () => (data.has(id) ? JSON.parse(JSON.stringify(data.get(id))) : undefined)),
          getAll: () => op(transaction, () => Array.from(data.values()).map((v) => JSON.parse(JSON.stringify(v)))),
          delete: (id) => op(transaction, () => { data.delete(id); }),
          clear: () => op(transaction, () => { data.clear(); }),
          createIndex() {}
        };
      }
    };
  }

  return {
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
            const created = createStore(spec);
            db.stores.set(store, created);
            return created.bind({});
          },
          transaction(store) {
            const transaction = {};
            transaction.objectStore = () => db.stores.get(store).bind(transaction);
            return transaction;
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

function createHarness({ online = true, user = { id: 7, devise: 'FCFA' }, token = 'jeton-test', native = false } = {}) {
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

  const context = vm.createContext({
    window: windowStub,
    location: windowStub.location,
    document: { readyState: 'complete', body: null, hidden: false, addEventListener() {}, querySelectorAll: () => [] },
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
    setOnline(value) { navigator.onLine = value; },
    indexedDB: context.indexedDB
  });
  return harness;
}

const networkError = () => { throw new TypeError('Failed to fetch'); };

module.exports = { createHarness, jsonResponse, htmlResponse, networkError, tick };
