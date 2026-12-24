'use strict';

// Tests de la couche hors ligne de public/js/api.js (cache de lecture, file d'attente, synchronisation).
// Le script est exécuté tel quel dans un contexte `vm` avec un IndexedDB, un localStorage et un fetch
// simulés : aucune dépendance supplémentaire. L'affichage du bandeau (DOM) n'est pas couvert ici.

const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const apiSource = fs.readFileSync(path.resolve(__dirname, '../../public/js/api.js'), 'utf8');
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

describe('Mode hors ligne — lecture', () => {
  let h;
  beforeEach(async () => { h = createHarness(); await tick(); });

  test('une réponse GET réussie est conservée puis servie quand le réseau est coupé', async () => {
    h.fetchImpl = async () => jsonResponse(200, { clients: [{ id: 1, nom: 'Awa Ndiaye' }] });
    assert.deepEqual(await h.Api.get('/clients'), { clients: [{ id: 1, nom: 'Awa Ndiaye' }] });
    await tick();

    h.fetchImpl = networkError;
    assert.deepEqual(await h.Api.get('/clients'), { clients: [{ id: 1, nom: 'Awa Ndiaye' }] });
    assert.equal(h.Offline.state.reachable, false, 'le bandeau doit signaler l’absence de réseau');
  });

  test('un serveur en panne derrière son proxy (502/503/504 en HTML) est traité comme un réseau coupé', async () => {
    h.fetchImpl = async () => jsonResponse(200, { produits: [{ id: 3, nom: 'Riz 50 kg' }] });
    await h.Api.get('/produits');
    await tick();

    for (const status of [502, 503, 504]) {
      h.fetchImpl = async () => htmlResponse(status);
      assert.deepEqual(await h.Api.get('/produits'), { produits: [{ id: 3, nom: 'Riz 50 kg' }] }, 'statut ' + status);
    }
  });

  test('une erreur JSON de l’application (503 volontaire, 500) n’est jamais masquée par le cache', async () => {
    h.fetchImpl = async () => jsonResponse(200, { clients: [] });
    await h.Api.get('/clients');
    await tick();
    h.fetchImpl = async () => jsonResponse(503, { error: 'Fonction désactivée.' });
    await assert.rejects(h.Api.get('/clients'), /Fonction désactivée/);
    h.fetchImpl = async () => jsonResponse(500, { error: 'Erreur interne.' });
    await assert.rejects(h.Api.get('/clients'), /Erreur interne/);
  });

  test('sans copie locale, la lecture hors ligne échoue avec un message clair', async () => {
    h.fetchImpl = networkError;
    await assert.rejects(h.Api.get('/factures'), /Impossible de contacter le serveur/);
    h.setOnline(false);
    await assert.rejects(h.Api.get('/factures'), /hors ligne/i);
  });

  test('les données sensibles (clés d’API, paiements, abonnement, authentification) ne sont jamais conservées', async () => {
    const sensitive = ['/pro/integrations/api-keys', '/pro/payment-links', '/pro/audit', '/pro/team', '/abonnement/statut/abc', '/auth/login', '/admin/overview'];
    for (const path of sensitive) {
      h.fetchImpl = async () => jsonResponse(200, { secret: path });
      await h.Api.get(path);
    }
    await tick();
    h.fetchImpl = networkError;
    for (const path of sensitive) {
      await assert.rejects(h.Api.get(path), undefined, path + ' ne doit pas être servi depuis le cache');
    }
    // /auth/me reste conservé : la session hors ligne en a besoin.
    h.fetchImpl = async () => jsonResponse(200, { user: { id: 7 } });
    await h.Api.get('/auth/me');
    await tick();
    h.fetchImpl = networkError;
    assert.deepEqual(await h.Api.get('/auth/me'), { user: { id: 7 } });
  });

  test('la copie locale est propre à chaque société active', async () => {
    h.fetchImpl = async () => jsonResponse(200, { clients: [{ id: 1, nom: 'Société A' }] });
    await h.Api.get('/clients');
    await tick();
    h.localStorage.setItem('sf_company_owner', '99');
    h.fetchImpl = networkError;
    await assert.rejects(h.Api.get('/clients'), /Impossible de contacter le serveur/);
  });

  test('à la déconnexion, les copies de lecture sont effacées mais les saisies non envoyées sont conservées', async () => {
    h.fetchImpl = async () => jsonResponse(200, { clients: [{ id: 1, nom: 'Awa' }] });
    await h.Api.get('/clients');
    await tick();
    h.setOnline(false);
    await h.Api.post('/clients', { nom: 'Saisie hors ligne' });

    h.Api.clearSession();
    await tick();
    h.localStorage.setItem('sf_token', 'jeton-test');
    h.localStorage.setItem('sf_user', JSON.stringify({ id: 7 }));
    h.fetchImpl = networkError;
    assert.equal(await h.Offline.cacheRead('/clients'), null, 'la copie de lecture doit avoir été purgée');
    await h.Offline.state; // état inchangé
    const queued = Array.from(h.indexedDB.stores('sunupilot-offline').stores.get('queue').data.values());
    assert.equal(queued.length, 1, 'la saisie non envoyée doit survivre à la déconnexion');
  });
});

describe('Mode hors ligne — saisie et file d’attente', () => {
  let h;
  beforeEach(async () => { h = createHarness({ online: false }); await tick(); });

  test('une création hors ligne est mise en file sans appel réseau et renvoie un enregistrement local', async () => {
    const result = await h.Api.post('/clients', { nom: 'Moussa Diop' });
    assert.equal(result.queued, true);
    assert.ok(result.client.id.startsWith('local-'));
    assert.equal(result.client.offline_pending, true);
    assert.equal(h.fetchCalls.length, 0);
    assert.equal(h.Offline.state.pending, 1);
    assert.match(h.toasts.at(-1).message, /hors ligne/);
  });

  test('les factures hors ligne reçoivent un numéro provisoire distinct, jamais un numéro légal', async () => {
    const payload = { client_id: '5', type: 'facture', lignes: [{ designation: 'Prestation', quantite: 2, prix_unitaire: 1000, tva: 18 }], remise: 0, frais_livraison: 0 };
    const first = await h.Api.post('/factures', payload);
    const second = await h.Api.post('/factures', payload);
    assert.equal(first.facture.numero, 'BROUILLON-0001');
    assert.equal(second.facture.numero, 'BROUILLON-0002');
    assert.doesNotMatch(first.facture.numero, /^FAC-/);
    assert.match(h.toasts.at(-1).message, /numéro provisoire BROUILLON-0002/);

    const items = Array.from(h.indexedDB.stores('sunupilot-offline').stores.get('queue').data.values());
    assert.equal(items[0].summary.total, 2360, 'total TTC affiché dans le détail de la file');
  });

  test('le total hors ligne applique la remise avant la TVA, comme le serveur', async () => {
    await h.Api.post('/factures', {
      client_id: '5', type: 'facture',
      lignes: [{ designation: 'Prestation', quantite: 1, prix_unitaire: 10000, tva: 18 }],
      remise: 1000, frais_livraison: 0
    });
    const items = Array.from(h.indexedDB.stores('sunupilot-offline').stores.get('queue').data.values());
    // 10 000 HT − 1 000 de remise = 9 000 de base taxable à 18 % → 1 620 de TVA → 10 620 TTC.
    // Avant correctif, la TVA était calculée sur 10 000 (1 800) et le total affichait 10 800.
    assert.equal(items[0].summary.total, 10620);
  });

  test('le total hors ligne répartit la remise entre lignes de taux différents et plafonne au sous-total', async () => {
    await h.Api.post('/factures', {
      client_id: '5', type: 'facture',
      lignes: [
        { designation: 'A', quantite: 1, prix_unitaire: 1000, tva: 18 },
        { designation: 'B', quantite: 1, prix_unitaire: 3000, tva: 0 }
      ],
      remise: 400, frais_livraison: 50
    });
    let items = Array.from(h.indexedDB.stores('sunupilot-offline').stores.get('queue').data.values());
    // Remise répartie au prorata 100/300 : base taxable A = 900 → 162 de TVA ; 4 000 − 400 + 162 + 50.
    assert.equal(items[0].summary.total, 3812);

    await h.Api.post('/factures', {
      client_id: '5', type: 'facture',
      lignes: [{ designation: 'C', quantite: 1, prix_unitaire: 500, tva: 0 }],
      remise: 5000, frais_livraison: 0
    });
    items = Array.from(h.indexedDB.stores('sunupilot-offline').stores.get('queue').data.values());
    assert.equal(items[1].summary.total, 0, 'une remise supérieure au sous-total est plafonnée, jamais négative');
  });

  test('un devis hors ligne est libellé « Devis »', async () => {
    await h.Api.post('/factures', { client_id: '5', type: 'devis', lignes: [{ designation: 'x', quantite: 1, prix_unitaire: 100, tva: 0 }] });
    const items = Array.from(h.indexedDB.stores('sunupilot-offline').stores.get('queue').data.values());
    assert.equal(items[0].label, 'Devis');
  });

  test('un client créé hors ligne apparaît dans la liste servie hors ligne pour pouvoir facturer', async () => {
    h.setOnline(true);
    h.fetchImpl = async () => jsonResponse(200, { clients: [{ id: 1, nom: 'Awa' }] });
    await h.Api.get('/clients');
    await tick();
    h.setOnline(false);
    h.fetchImpl = networkError;
    const created = await h.Api.post('/clients', { nom: 'Nouveau client' });
    const list = await h.Api.get('/clients');
    assert.equal(list.clients.length, 2);
    assert.equal(list.clients[1].id, created.client.id);
    assert.equal(list.clients[1].offline_pending, true);
  });

  test('les actions autres que les créations exigent une connexion et expliquent quoi faire', async () => {
    h.fetchImpl = networkError;
    for (const call of [
      () => h.Api.put('/clients/1', { nom: 'x' }),
      () => h.Api.del('/clients/1'),
      () => h.Api.post('/factures/1/paiements', { montant: 100 }),
      () => h.Api.post('/factures/1/envoyer', { email: 'a@b.sn' })
    ]) {
      await assert.rejects(call(), /nécessite une connexion/);
    }
    assert.equal(h.Offline.state.pending, 0, 'aucune de ces actions ne doit être mise en file');
  });

  test('la file refuse les ajouts au-delà de la limite plutôt que de saturer l’appareil', async () => {
    for (let i = 0; i < 200; i++) await h.Api.post('/depenses', { libelle: 'd' + i, montant: 1 });
    await assert.rejects(h.Api.post('/depenses', { libelle: 'trop', montant: 1 }), /Trop d’éléments/);
  });
});

describe('Mode hors ligne — factures en attente dans la liste', () => {
  let h;
  const invoice = (type = 'facture', clientId = '5') => ({
    client_id: clientId, type, date_emission: '2026-11-29',
    lignes: [{ designation: 'Service', quantite: 2, prix_unitaire: 5000, tva: 18 }]
  });
  const serverPage = { factures: [{ id: 10, numero: 'FAC-2026-0010', total: 100, statut: 'payee' }], pagination: { page: 1 } };

  beforeEach(async () => { h = createHarness(); await tick(); });

  async function goOfflineWith(path, data) {
    h.fetchImpl = async () => jsonResponse(200, data);
    await h.Api.get(path);
    await tick();
    h.setOnline(false);
    h.fetchImpl = networkError;
  }

  test('une facture hors ligne apparaît en tête de la première page, sans changer la liste du serveur', async () => {
    await goOfflineWith('/factures?type=facture&page=1', serverPage);
    await h.Api.post('/factures', invoice());
    const list = await h.Api.get('/factures?type=facture&page=1');
    assert.equal(list.factures.length, 2);
    assert.equal(list.factures[0].numero, 'BROUILLON-0001');
    assert.equal(list.factures[0].offline_pending, true);
    assert.equal(list.factures[0].total, 11800);
    assert.equal(list.factures[1].numero, 'FAC-2026-0010');
    assert.equal(serverPage.factures.length, 1, 'les données mises en cache ne sont pas modifiées');
  });

  test('les devis et les factures restent séparés, et un filtre de statut ou la page 2 n’affichent rien d’en attente', async () => {
    await goOfflineWith('/factures?type=facture&page=1', serverPage);
    h.fetchImpl = async () => jsonResponse(200, serverPage);
    h.setOnline(true);
    await h.Api.get('/factures?type=devis&page=1');
    await h.Api.get('/factures?type=facture&page=2');
    await h.Api.get('/factures?type=facture&page=1&statut=payee');
    await tick();
    h.setOnline(false);
    h.fetchImpl = networkError;
    await h.Api.post('/factures', invoice('devis'));
    assert.equal((await h.Api.get('/factures?type=facture&page=1')).factures.length, 1, 'un devis n’apparaît pas parmi les factures');
    assert.equal((await h.Api.get('/factures?type=devis&page=1')).factures[0].numero, 'BROUILLON-0001');
    assert.equal((await h.Api.get('/factures?type=facture&page=2')).factures.length, 1);
    assert.equal((await h.Api.get('/factures?type=facture&page=1&statut=payee')).factures.length, 1);
  });

  test('les saisies hors ligne restent isolées entre deux sociétés du même utilisateur', async () => {
    h.localStorage.setItem('sf_company_owner', '99');
    await goOfflineWith('/clients', { clients: [{ id: 1, nom: 'Client société A' }] });
    await goOfflineWith('/factures?type=facture&page=1', serverPage);

    const clientA = await h.Api.post('/clients', { nom: 'Client A en attente' });
    await h.Api.post('/factures', invoice('facture', clientA.client.id));

    // Le même utilisateur bascule vers la société B ; ses propres copies sont chargées en ligne.
    h.localStorage.setItem('sf_company_owner', '100');
    h.setOnline(true);
    const companyBInvoices = {
      factures: [{ id: 20, numero: 'FAC-B-0001', total: 250, statut: 'payee' }]
    };
    h.fetchImpl = async (url) => url.includes('/clients')
      ? jsonResponse(200, { clients: [{ id: 22, nom: 'Client société B' }] })
      : jsonResponse(200, companyBInvoices);
    await h.Api.get('/clients');
    await h.Api.get('/factures?type=facture&page=1');
    await tick();

    h.setOnline(false);
    h.fetchImpl = networkError;
    const clientsB = await h.Api.get('/clients');
    const invoicesB = await h.Api.get('/factures?type=facture&page=1');
    assert.deepEqual(clientsB.clients.map((item) => item.nom), ['Client société B']);
    assert.deepEqual(invoicesB.factures.map((item) => item.numero), ['FAC-B-0001']);

    // En revenant sur A, ses deux saisies restent visibles dans la bonne société.
    h.localStorage.setItem('sf_company_owner', '99');
    const clientsA = await h.Api.get('/clients');
    const invoicesA = await h.Api.get('/factures?type=facture&page=1');
    assert.ok(clientsA.clients.some((item) => item.id === clientA.client.id));
    assert.equal(invoicesA.factures[0].numero, 'BROUILLON-0001');
  });

  test('le nom du client créé hors ligne est repris sur la ligne ; client inconnu → null', async () => {
    await goOfflineWith('/factures?type=facture&page=1', { factures: [], pagination: {} });
    const client = await h.Api.post('/clients', { nom: 'Awa Ndiaye' });
    await h.Api.post('/factures', invoice('facture', client.client.id));
    await h.Api.post('/factures', invoice('facture', '999'));
    const rows = (await h.Api.get('/factures?type=facture&page=1')).factures;
    assert.equal(rows.length, 2);
    assert.equal(rows[1].client_nom, 'Awa Ndiaye');
    assert.equal(rows[0].client_nom, null);
  });
});

describe('Mode hors ligne — création en ligne et coupure pendant l’envoi', () => {
  let h;
  beforeEach(async () => { h = createHarness(); await tick(); });

  test('en ligne, la création part normalement avec une Idempotency-Key et n’est pas mise en file', async () => {
    h.fetchImpl = async () => jsonResponse(201, { client: { id: 12, nom: 'Awa' } });
    const result = await h.Api.post('/clients', { nom: 'Awa' });
    assert.deepEqual(result, { client: { id: 12, nom: 'Awa' } });
    const headers = h.fetchCalls[0].options.headers;
    const key = headers['Idempotency-Key'];
    assert.ok(key && key.length >= 8 && key.length <= 100);
    // Web same-origin : la session vit dans le cookie HttpOnly, aucun Bearer lisible n'est envoyé.
    assert.equal(headers.Authorization, undefined);
    assert.equal(headers['X-Requested-With'], 'SamaFacturePro');
    assert.equal(headers['X-SF-Client'], 'web');
    assert.equal(h.fetchCalls[0].options.credentials, 'same-origin');
    assert.equal(h.Offline.state.pending, 0);
  });

  test('le client natif Capacitor continue d’envoyer son jeton Bearer', async () => {
    const natif = createHarness({ native: true });
    await tick();
    natif.fetchImpl = async () => jsonResponse(201, { client: { id: 12, nom: 'Awa' } });
    await natif.Api.post('/clients', { nom: 'Awa' });
    const headers = natif.fetchCalls[0].options.headers;
    assert.equal(headers.Authorization, 'Bearer jeton-test');
    assert.equal(headers['X-SF-Client'], 'native');
    assert.equal(natif.fetchCalls[0].options.credentials, 'omit');
  });

  test('si le réseau tombe pendant l’envoi, la création est mise en file avec la MÊME clé (pas de doublon au renvoi)', async () => {
    h.fetchImpl = networkError;
    const result = await h.Api.post('/clients', { nom: 'Awa' });
    assert.equal(result.queued, true);
    const sentKey = h.fetchCalls[0].options.headers['Idempotency-Key'];
    const item = Array.from(h.indexedDB.stores('sunupilot-offline').stores.get('queue').data.values())[0];
    assert.equal(item.idempotencyKey, sentKey);
  });

  test('un refus du serveur (validation, erreur 500) n’est jamais mis en file : l’utilisateur voit l’erreur', async () => {
    h.fetchImpl = async () => jsonResponse(400, { error: 'Le nom du client est obligatoire.' });
    await assert.rejects(h.Api.post('/clients', { nom: '' }), /obligatoire/);
    h.fetchImpl = async () => jsonResponse(500, { error: 'Erreur interne.' });
    await assert.rejects(h.Api.post('/clients', { nom: 'x' }), /Erreur interne/);
    assert.equal(h.Offline.state.pending, 0);
  });

  test('un serveur indisponible (503 sans JSON) met la création en file', async () => {
    h.fetchImpl = async () => htmlResponse(503);
    const result = await h.Api.post('/produits', { nom: 'Riz' });
    assert.equal(result.queued, true);
  });
});

describe('Mode hors ligne — synchronisation', () => {
  let h;
  beforeEach(async () => { h = createHarness({ online: false }); await tick(); });

  test('au retour du réseau, les éléments partent dans l’ordre et un client local est remplacé par son vrai identifiant', async () => {
    const client = await h.Api.post('/clients', { nom: 'Client hors ligne' });
    await h.Api.post('/factures', {
      client_id: client.client.id, type: 'facture', entrepot_id: 1,
      lignes: [{ produit_id: null, designation: 'Service', quantite: 1, prix_unitaire: 5000, tva: 18 }]
    });
    const queuedKeys = Array.from(h.indexedDB.stores('sunupilot-offline').stores.get('queue').data.values()).map((i) => i.idempotencyKey);
    assert.equal(new Set(queuedKeys).size, 2, 'une clé distincte par élément');

    h.setOnline(true);
    h.fetchImpl = async (url) => (url.endsWith('/clients')
      ? jsonResponse(201, { client: { id: 42 } })
      : jsonResponse(201, { facture: { id: 9, numero: 'FAC-2026-0001' } }));
    await h.Offline.sync();

    assert.equal(h.fetchCalls.length, 2);
    assert.ok(h.fetchCalls[0].url.endsWith('/clients'));
    assert.ok(h.fetchCalls[1].url.endsWith('/factures'));
    assert.equal(JSON.parse(h.fetchCalls[1].options.body).client_id, 42);
    assert.deepEqual([h.fetchCalls[0].options.headers['Idempotency-Key'], h.fetchCalls[1].options.headers['Idempotency-Key']], queuedKeys);
    // Synchronisation web : le cookie HttpOnly est joint automatiquement, l'en-tête anti-CSRF
    // est présent et aucun jeton Bearer n'est fabriqué côté page.
    for (const call of h.fetchCalls) {
      assert.equal(call.options.headers.Authorization, undefined);
      assert.equal(call.options.headers['X-Requested-With'], 'SamaFacturePro');
      assert.equal(call.options.headers['X-SF-Client'], 'web');
      assert.equal(call.options.credentials, 'same-origin');
    }
    assert.equal(h.Offline.state.pending, 0);
    assert.match(h.toasts.at(-1).message, /2 éléments synchronisés/);
    assert.equal(h.events.at(-1).type, 'sf:offline-synced');
  });

  test('à horodatage identique, clients et produits sont synchronisés avant les factures', async () => {
    const client = await h.Api.post('/clients', { nom: 'Client simultané' });
    const product = await h.Api.post('/produits', { nom: 'Produit simultané' });
    await h.Api.post('/factures', {
      client_id: client.client.id,
      type: 'facture',
      entrepot_id: 1,
      lignes: [{ produit_id: product.produit.id, designation: 'Produit simultané', quantite: 1, prix_unitaire: 100, tva: 0 }]
    });

    // IndexedDB renvoie les entrées dans l'ordre de leur clé primaire, pas dans l'ordre d'insertion.
    // Forcer un horodatage identique et simuler un ordre défavorable.
    const queue = h.indexedDB.stores('sunupilot-offline').stores.get('queue').data;
    for (const [key, item] of queue.entries()) {
      queue.set(key, Object.assign({}, item, { createdAt: 1700000000000 }));
    }
    const reversed = Array.from(queue.entries()).reverse();
    queue.clear();
    reversed.forEach(([key, value]) => queue.set(key, value));

    h.setOnline(true);
    h.fetchImpl = async (url) => {
      if (url.endsWith('/clients')) return jsonResponse(201, { client: { id: 701 } });
      if (url.endsWith('/produits')) return jsonResponse(201, { produit: { id: 702 } });
      return jsonResponse(201, { facture: { id: 703 } });
    };
    await h.Offline.sync();

    assert.equal(h.fetchCalls.length, 3);
    const firstTwoTargets = h.fetchCalls.slice(0, 2).map(call =>
      call.url.endsWith('/clients') ? 'clients' : call.url.endsWith('/produits') ? 'produits' : 'unexpected'
    ).sort();
    assert.deepEqual(firstTwoTargets, ['clients', 'produits']);
    assert.ok(h.fetchCalls[2].url.endsWith('/factures'));
    const body = JSON.parse(h.fetchCalls[2].options.body);
    assert.equal(body.client_id, 701);
    assert.equal(body.lignes[0].produit_id, 702);
    assert.equal(h.Offline.state.pending, 0);
    assert.equal(h.Offline.state.failed, 0);
  });

  test('la synchronisation conserve la société d’origine de chaque saisie après un changement de société', async () => {
    h.localStorage.setItem('sf_company_owner', '99');
    const clientA = await h.Api.post('/clients', { nom: 'Client société A' });

    h.localStorage.setItem('sf_company_owner', '100');
    const productB = await h.Api.post('/produits', { nom: 'Produit société B' });

    h.setOnline(true);
    h.fetchImpl = async (url) => (url.endsWith('/clients')
      ? jsonResponse(201, { client: { id: 901 } })
      : jsonResponse(201, { produit: { id: 902 } }));
    await h.Offline.sync();

    assert.equal(h.fetchCalls.length, 2);
    const clientRequest = h.fetchCalls.find((call) => call.url.endsWith('/clients'));
    const productRequest = h.fetchCalls.find((call) => call.url.endsWith('/produits'));
    assert.equal(clientRequest.options.headers['X-SF-Company-Owner'], '99');
    assert.equal(productRequest.options.headers['X-SF-Company-Owner'], '100');
    assert.equal(clientRequest.options.body.includes(clientA.client.nom), true);
    assert.equal(productRequest.options.body.includes(productB.produit.nom), true);
    assert.equal(h.Offline.state.pending, 0);
  });

  test('la correspondance des identifiants locaux ne traverse jamais la frontière entre deux sociétés', async () => {
    h.localStorage.setItem('sf_company_owner', '99');
    const clientA = await h.Api.post('/clients', { nom: 'Client société A' });

    h.localStorage.setItem('sf_company_owner', '100');
    const productB = await h.Api.post('/produits', { nom: 'Produit société B' });

    h.localStorage.setItem('sf_company_owner', '99');
    await h.Api.post('/factures', {
      client_id: clientA.client.id,
      type: 'facture',
      entrepot_id: 1,
      lignes: [{ produit_id: productB.produit.id, designation: 'Produit société B', quantite: 1, prix_unitaire: 100, tva: 0 }]
    });

    h.setOnline(true);
    h.fetchImpl = async (url) => {
      if (url.endsWith('/clients')) return jsonResponse(201, { client: { id: 901 } });
      if (url.endsWith('/produits')) return jsonResponse(201, { produit: { id: 902 } });
      return jsonResponse(201, { facture: { id: 903 } });
    };
    await h.Offline.sync();

    assert.equal(h.fetchCalls.length, 2, 'la facture A ne doit pas partir avec un produit créé dans B');
    assert.equal(h.fetchCalls[0].options.headers['X-SF-Company-Owner'], '99');
    assert.equal(h.fetchCalls[1].options.headers['X-SF-Company-Owner'], '100');
    assert.equal(h.Offline.state.failed, 1);
    const blockedInvoice = h.Offline.state.items.find((item) => item.kind === 'facture');
    assert.equal(blockedInvoice.status, 'failed');
    assert.match(blockedInvoice.error, /client|produit/i);
  });

  test('la synchronisation d’un autre compte ne supprime pas les correspondances du premier compte', async () => {
    const clientA = await h.Api.post('/clients', { nom: 'Client compte 7' });
    await h.Api.post('/factures', {
      client_id: clientA.client.id, type: 'facture', entrepot_id: 1,
      lignes: [{ produit_id: null, designation: 'Service', quantite: 1, prix_unitaire: 5000, tva: 0 }]
    });

    h.setOnline(true);
    h.fetchImpl = async (url) => (url.endsWith('/clients')
      ? jsonResponse(201, { client: { id: 707 } })
      : jsonResponse(409, { error: 'Refus temporaire de validation.' }));
    await h.Offline.sync();
    assert.equal(h.Offline.state.failed, 1, 'la facture du compte 7 reste à corriger');

    h.localStorage.setItem('sf_user', JSON.stringify({ id: 8 }));
    h.setOnline(false);
    await h.Api.post('/clients', { nom: 'Client compte 8' });
    h.setOnline(true);
    h.fetchImpl = async () => jsonResponse(201, { client: { id: 808 } });
    await h.Offline.sync();
    assert.equal(h.Offline.state.items.length, 0, 'la file du compte 8 est vide après synchronisation');

    h.localStorage.setItem('sf_user', JSON.stringify({ id: 7 }));
    const failedInvoice = h.indexedDB.stores('sunupilot-offline').stores.get('queue').data.values().next().value;
    failedInvoice.status = 'pending';
    await h.Offline.sync();

    assert.equal(h.fetchCalls.at(-1).url.endsWith('/factures'), true);
    assert.equal(JSON.parse(h.fetchCalls.at(-1).options.body).client_id, 707,
      'la correspondance du client compte 7 doit survivre à la synchronisation du compte 8');
    assert.equal(h.Offline.state.pending, 0);
  });

  test('si le réseau retombe en cours de synchronisation, rien n’est perdu et la même clé est réutilisée', async () => {
    await h.Api.post('/clients', { nom: 'A' });
    await h.Api.post('/clients', { nom: 'B' });
    h.setOnline(true);
    h.fetchImpl = networkError;
    await h.Offline.sync();
    assert.equal(h.Offline.state.pending, 2);
    assert.equal(h.fetchCalls.length, 1, 'la synchronisation s’arrête au premier échec réseau');
    const firstKey = h.fetchCalls[0].options.headers['Idempotency-Key'];

    h.fetchImpl = async () => jsonResponse(201, { client: { id: 1 } });
    await h.Offline.sync();
    assert.equal(h.Offline.state.pending, 0);
    assert.equal(h.fetchCalls[1].options.headers['Idempotency-Key'], firstKey);
  });

  test('un élément refusé par le serveur est conservé avec son motif et n’est pas renvoyé en boucle', async () => {
    await h.Api.post('/factures', { client_id: '5', type: 'facture', entrepot_id: 1, lignes: [{ designation: 'x', quantite: 99, prix_unitaire: 1, tva: 0 }] });
    h.setOnline(true);
    h.fetchImpl = async () => jsonResponse(409, { error: 'Stock insuffisant.' });
    await h.Offline.sync();
    assert.equal(h.Offline.state.failed, 1);
    assert.equal(h.Offline.state.items[0].error, 'Stock insuffisant.');
    assert.match(h.toasts.at(-1).message, /refusé/);

    const callsBefore = h.fetchCalls.length;
    await h.Offline.sync();
    assert.equal(h.fetchCalls.length, callsBefore, 'un élément en échec ne repart pas sans action de l’utilisateur');
  });

  test('un élément qui dépend d’un client refusé n’est pas envoyé avec un identifiant local', async () => {
    const client = await h.Api.post('/clients', { nom: 'Client refusé' });
    await h.Api.post('/factures', {
      client_id: client.client.id, type: 'facture', entrepot_id: 1,
      lignes: [{ produit_id: null, designation: 'Service', quantite: 1, prix_unitaire: 5000, tva: 0 }]
    });
    h.setOnline(true);
    h.fetchImpl = async () => jsonResponse(400, { error: 'Nom invalide.' });
    await h.Offline.sync();

    assert.equal(h.fetchCalls.length, 1, 'la facture ne doit pas partir tant que son client n’existe pas');
    assert.equal(h.Offline.state.failed, 2);
    assert.match(h.Offline.state.items.find((i) => i.kind === 'facture').error, /client|produit/i);
  });

  test('« Réessayer » une facture refusée garde la correspondance du client déjà synchronisé', async () => {
    const client = await h.Api.post('/clients', { nom: 'Client OK' });
    await h.Api.post('/factures', {
      client_id: client.client.id, type: 'facture', entrepot_id: 1,
      lignes: [{ produit_id: null, designation: 'Service', quantite: 1, prix_unitaire: 5000, tva: 0 }]
    });
    h.setOnline(true);
    h.fetchImpl = async (url) => (url.endsWith('/clients')
      ? jsonResponse(201, { client: { id: 42 } })
      : jsonResponse(409, { error: 'Stock insuffisant.' }));
    await h.Offline.sync();
    assert.equal(h.Offline.state.failed, 1);

    const failedId = h.Offline.state.items[0].id;
    h.fetchImpl = async () => jsonResponse(201, { facture: { id: 9 } });
    const before = h.fetchCalls.length;
    // « Réessayer » : même chemin que le bouton du bandeau.
    const row = h.indexedDB.stores('sunupilot-offline').stores.get('queue').data.get(failedId);
    row.status = 'pending';
    await h.Offline.sync();

    assert.equal(h.fetchCalls.length, before + 1);
    assert.equal(JSON.parse(h.fetchCalls[before].options.body).client_id, 42, 'le client_id doit rester remplacé par le vrai identifiant');
  });

  test('la déconnexion web appelle /auth/logout avec l’en-tête anti-CSRF, sans Bearer, puis nettoie la session locale', async () => {
    h.localStorage.setItem('sf_token', 'jeton-historique');
    h.Api.clearSession();
    assert.equal(h.localStorage.getItem('sf_token'), null, 'un ancien jeton local doit être purgé');
    assert.equal(h.localStorage.getItem('sf_user'), null);
    const logout = h.fetchCalls.find(call => call.url.endsWith('/auth/logout'));
    assert.ok(logout, 'la route de déconnexion doit être appelée');
    assert.equal(logout.options.headers.Authorization, undefined);
    assert.equal(logout.options.headers['X-Requested-With'], 'SamaFacturePro');
    assert.equal(logout.options.credentials, 'same-origin');
  });

  test('la déconnexion native transmet le Bearer au serveur avant de nettoyer la session locale', async () => {
    const natif = createHarness({ native: true });
    await tick();
    await natif.Api.logout();
    assert.equal(natif.localStorage.getItem('sf_token'), null);
    assert.equal(natif.localStorage.getItem('sf_user'), null);
    const logout = natif.fetchCalls.find(call => call.url.endsWith('/auth/logout'));
    assert.ok(logout, 'la route de déconnexion doit être appelée');
    assert.equal(logout.options.headers.Authorization, 'Bearer jeton-test');
    assert.equal(logout.options.headers['X-Requested-With'], 'SamaFacturePro');
    assert.equal(logout.options.credentials, 'omit');
  });

  test('une session expirée (401) met la synchronisation en pause sans rien supprimer', async () => {
    await h.Api.post('/clients', { nom: 'A' });
    h.setOnline(true);
    h.fetchImpl = async () => jsonResponse(401, { error: 'Session expirée.' });
    await h.Offline.sync();
    assert.equal(h.Offline.state.authNeeded, true);
    assert.equal(h.Offline.state.pending, 1);
    assert.equal(h.localStorage.getItem('sf_user'), JSON.stringify({ id: 7, devise: 'FCFA' }),
      'la synchronisation ne doit pas fermer la session');
  });

  test('une réservation d’idempotence encore en cours côté serveur (409) est réessayée plus tard', async () => {
    await h.Api.post('/clients', { nom: 'A' });
    h.setOnline(true);
    h.fetchImpl = async () => jsonResponse(409, { error: 'en cours', code: 'IDEMPOTENCY_EN_COURS' });
    await h.Offline.sync();
    assert.equal(h.Offline.state.pending, 1);
    assert.equal(h.Offline.state.failed, 0);
  });

  test('les éléments de la file d’un autre utilisateur ne sont jamais envoyés avec la session courante', async () => {
    await h.Api.post('/clients', { nom: 'Du compte 7' });
    h.localStorage.setItem('sf_user', JSON.stringify({ id: 8 }));
    h.setOnline(true);
    h.fetchImpl = async () => jsonResponse(201, { client: { id: 1 } });
    await h.Offline.sync();
    assert.equal(h.fetchCalls.length, 0);
  });
});
