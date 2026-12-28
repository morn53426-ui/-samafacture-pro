'use strict';

// Intégrité de la file hors ligne (lot P0) : marquage de tentative après échec direct (C1),
// suppression locale et isolation multi-société (C2), parité du total affiché avec le calcul
// serveur (M1) et commit atomique idmap + queue (M2).

const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHarness, jsonResponse, htmlResponse, networkError, tick } = require('./helpers/offline-harness');

const invoiceBody = (clientId) => ({
  client_id: clientId,
  type: 'facture',
  lignes: [{ designation: 'Service', quantite: 1, prix_unitaire: 100, tva: 0 }]
});

const queueStore = (h) => {
  const database = h.indexedDB.stores('sunupilot-offline');
  return database ? database.stores.get('queue').data : new Map();
};
const idmapStore = (h) => {
  const database = h.indexedDB.stores('sunupilot-offline');
  return database ? database.stores.get('idmap').data : new Map();
};

// ----- Oracle serveur (M1) : seules les fonctions pures de calcul sont extraites du routeur -----
const FACTURES_SOURCE = fs.readFileSync(path.resolve(__dirname, '../routes/factures.js'), 'utf8');

function extraireFonction(source, nom, { derniere = false } = {}) {
  const needle = 'function ' + nom + '(';
  const start = derniere ? source.lastIndexOf(needle) : source.indexOf(needle);
  if (start < 0) throw new Error('Fonction serveur introuvable : ' + nom);
  // Fin de la liste de paramètres (peut contenir une déstructuration `{ ... }`), puis corps.
  let i = source.indexOf('(', start);
  let parens = 0;
  for (; i < source.length; i++) {
    if (source[i] === '(') parens += 1;
    else if (source[i] === ')') {
      parens -= 1;
      if (parens === 0) break;
    }
  }
  const open = source.indexOf('{', i);
  let depth = 0;
  for (i = open; i < source.length; i++) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error('Fermeture introuvable : ' + nom);
}

function oracleComputeTotals() {
  const source = [
    'const MAX_MONEY_CENTS = 99999999999999n;',
    extraireFonction(FACTURES_SOURCE, 'parseDecimalInput'),
    extraireFonction(FACTURES_SOURCE, 'roundBigIntDivision'),
    // La seconde déclaration de centsToAmount (celle qui valide les bornes) masque la première.
    extraireFonction(FACTURES_SOURCE, 'centsToAmount', { derniere: true }),
    extraireFonction(FACTURES_SOURCE, 'computeTotals'),
    extraireFonction(FACTURES_SOURCE, 'remiseInputValue'),
    'return computeTotals;'
  ].join('\n');
  return new Function(source)();
}

describe('Hors ligne — C1 : marquage de tentative après échec direct', () => {
  let h;
  beforeEach(async () => {
    h = createHarness();
    await tick();
  });

  test('un POST /clients qui échoue par le réseau est marqué tenté, non éditable et non supprimable', async () => {
    h.fetchImpl = networkError;
    const result = await h.Api.post('/clients', { nom: 'Awa' });
    assert.equal(result.queued, true);
    const item = h.Offline.state.items.find((entry) => entry.id === result.local_id);
    assert.ok(item, 'la saisie doit être dans la file');
    assert.equal(item.status, 'pending');
    assert.equal(typeof item.attemptedAt, 'number');
    assert.ok(item.attemptedAt > 0);
    assert.equal(item.attemptCount, 1);
    const sentKey = h.fetchCalls[0].options.headers['Idempotency-Key'];
    assert.ok(sentKey);
    assert.equal(item.idempotencyKey, sentKey, 'la clé de la file est celle réellement envoyée');
    assert.equal(await h.Offline.isQueuedEditable(item.id), false);
    await assert.rejects(h.Offline.editQueued(item.id, { nom: 'Autre' }), /non modifiable/);
    await assert.rejects(h.Offline.deleteQueued(item.id), /déjà envoyée au serveur/);
    assert.equal(queueStore(h).has(item.id), true, 'la saisie tentée reste dans la file');
  });

  test('un POST /factures tombé sur un 503 HTML est marqué tenté et verrouillé', async () => {
    h.fetchImpl = async () => htmlResponse(503);
    const result = await h.Api.post('/factures', invoiceBody('5'));
    const item = h.Offline.state.items.find((entry) => entry.id === result.local_id);
    assert.ok(item);
    assert.equal(item.kind, 'facture');
    assert.equal(typeof item.attemptedAt, 'number');
    assert.ok(item.attemptedAt > 0);
    assert.equal(item.attemptCount, 1);
    assert.equal(await h.Offline.isQueuedEditable(item.id), false);
    await assert.rejects(h.Offline.editQueued(item.id, invoiceBody('5')), /non modifiable/);
    await assert.rejects(h.Offline.deleteQueued(item.id), /déjà envoyée au serveur/);
    assert.equal(queueStore(h).has(item.id), true);
  });

  test('un POST /factures tombé sur un 502 ou un 504 HTML est marqué tenté et verrouillé', async () => {
    for (const status of [502, 504]) {
      const h = createHarness();
      await tick();
      h.fetchImpl = async () => htmlResponse(status);
      const result = await h.Api.post('/factures', invoiceBody('5'));
      assert.equal(h.fetchCalls.length, 1, 'status ' + status + ' : un seul appel direct');
      const item = h.Offline.state.items.find((entry) => entry.id === result.local_id);
      assert.ok(item, 'status ' + status + ' : la saisie doit être dans la file');
      assert.equal(item.kind, 'facture');
      assert.equal(typeof item.attemptedAt, 'number', 'status ' + status);
      assert.ok(item.attemptedAt > 0);
      assert.equal(item.attemptCount, 1);
      assert.equal(await h.Offline.isQueuedEditable(item.id), false);
      await assert.rejects(h.Offline.editQueued(item.id, invoiceBody('5')), /non modifiable/);
      await assert.rejects(h.Offline.deleteQueued(item.id), /déjà envoyée au serveur/);
      assert.equal(queueStore(h).has(item.id), true);
    }
  });

  test('un envoi direct rejeté par AbortError (timeout simulé) est marqué tenté et verrouillé', async () => {
    // Le harnais ne peut pas attendre le vrai minuteur de fetchWithTimeout (15 s) : on simule le
    // rejet AbortError qu'un AbortController produirait à l'expiration du délai.
    h.fetchImpl = async () => {
      const error = new Error('The operation was aborted.');
      error.name = 'AbortError';
      throw error;
    };
    const result = await h.Api.post('/clients', { nom: 'Awa' });
    assert.equal(result.queued, true);
    assert.equal(h.fetchCalls.length, 1, 'un seul appel direct, aucun rejeu immédiat');
    const item = h.Offline.state.items.find((entry) => entry.id === result.local_id);
    assert.ok(item, 'la saisie doit être dans la file');
    assert.equal(item.status, 'pending');
    assert.equal(typeof item.attemptedAt, 'number');
    assert.ok(item.attemptedAt > 0);
    assert.equal(item.attemptCount, 1);
    assert.equal(await h.Offline.isQueuedEditable(item.id), false);
    await assert.rejects(h.Offline.editQueued(item.id, { nom: 'Autre' }), /non modifiable/);
    await assert.rejects(h.Offline.deleteQueued(item.id), /déjà envoyée au serveur/);
    assert.equal(queueStore(h).has(item.id), true);
  });

  test('une création immédiate hors ligne reste jamais tentée, éditable et supprimable', async () => {
    h.setOnline(false);
    h.fetchImpl = networkError;
    const result = await h.Api.post('/clients', { nom: 'Moussa' });
    assert.equal(h.fetchCalls.length, 0, 'aucun appel réseau quand le navigateur est hors ligne');
    const item = h.Offline.state.items.find((entry) => entry.id === result.local_id);
    assert.equal(item.attemptedAt, null);
    assert.equal(item.attemptCount, 0);
    assert.equal(await h.Offline.isQueuedEditable(item.id), true);
    const edited = await h.Offline.editQueued(item.id, { nom: 'Moussa Diop' });
    assert.equal(edited.body.nom, 'Moussa Diop');
    await h.Offline.deleteQueued(item.id);
    assert.equal(h.Offline.state.items.length, 0);
  });

  test('le rejeu après échec direct réutilise la même Idempotency-Key et vide la file', async () => {
    h.fetchImpl = networkError;
    await h.Api.post('/clients', { nom: 'Awa' });
    assert.equal(h.fetchCalls.length, 1);
    const firstKey = h.fetchCalls[0].options.headers['Idempotency-Key'];
    h.fetchImpl = async () => jsonResponse(200, { client: { id: 42 } });
    await h.Offline.sync();
    await tick();
    assert.equal(h.fetchCalls.length, 2);
    assert.equal(h.fetchCalls[1].options.headers['Idempotency-Key'], firstKey);
    assert.equal(h.Offline.state.items.length, 0);
    const syncedEvent = h.events.filter((event) => event.type === 'sf:offline-synced').at(-1);
    assert.ok(syncedEvent, 'un événement de synchronisation est émis');
    assert.equal(syncedEvent.detail.synced, 1);
    assert.equal(syncedEvent.detail.failed, 0);
  });

  test('un refus JSON 400 n’est pas mis en file et la promesse rejette', async () => {
    h.fetchImpl = async () => jsonResponse(400, { error: 'Le nom du client est obligatoire.' });
    await assert.rejects(h.Api.post('/clients', { nom: '' }), /obligatoire/);
    assert.equal(h.fetchCalls.length, 1, 'un seul appel direct, aucun rejeu');
    assert.equal(h.Offline.state.pending, 0);
    assert.equal(queueStore(h).size, 0);
  });
});

describe('Hors ligne — C2 : suppression locale et bandeau', () => {
  let h;
  beforeEach(async () => {
    h = createHarness();
    await tick();
  });

  test('une saisie pending déjà tentée ne peut pas être supprimée et reste dans la file', async () => {
    h.fetchImpl = networkError;
    const result = await h.Api.post('/clients', { nom: 'Awa' });
    const item = h.Offline.state.items.find((entry) => entry.id === result.local_id);
    assert.equal(item.status, 'pending');
    await assert.rejects(
      h.Offline.deleteQueued(item.id),
      /Saisie déjà envoyée au serveur : elle sera vérifiée et synchronisée, elle ne peut plus être supprimée\./
    );
    assert.equal(queueStore(h).has(item.id), true);
  });

  test('une saisie failed reste supprimable', async () => {
    h.setOnline(false);
    const result = await h.Api.post('/clients', { nom: 'Refusé' });
    assert.equal(h.Offline.state.items.length, 1);
    h.setOnline(true);
    h.fetchImpl = async () => jsonResponse(400, { error: 'Nom invalide.' });
    await h.Offline.sync();
    await tick();
    const failedItem = h.Offline.state.items.find((entry) => entry.id === result.local_id);
    assert.equal(failedItem.status, 'failed');
    assert.equal(failedItem.error, 'Nom invalide.');
    const deleted = await h.Offline.deleteQueued(failedItem.id);
    assert.equal(deleted.deleted, true);
    assert.equal(h.Offline.state.items.length, 0);
    assert.equal(queueStore(h).size, 0);
  });

  test('une saisie pending jamais tentée d’une autre société que la société active ne peut pas être supprimée', async () => {
    h.localStorage.setItem('sf_company_owner', '99');
    h.setOnline(false);
    const result = await h.Api.post('/clients', { nom: 'Client société 99' });
    assert.equal(h.Offline.state.items.length, 1);
    h.localStorage.setItem('sf_company_owner', '100');
    await assert.rejects(h.Offline.deleteQueued(result.local_id), /autre société/);
    assert.equal(queueStore(h).has(result.local_id), true);
  });

  test('une saisie failed d’une autre société ne peut pas être supprimée depuis la société active', async () => {
    h.localStorage.setItem('sf_company_owner', '99');
    h.setOnline(false);
    const result = await h.Api.post('/clients', { nom: 'Client refusé société 99' });
    assert.equal(h.Offline.state.items.length, 1);
    h.setOnline(true);
    h.fetchImpl = async () => jsonResponse(400, { error: 'Nom invalide.' });
    await h.Offline.sync();
    await tick();
    const failedItem = h.Offline.state.items.find((entry) => entry.id === result.local_id);
    assert.equal(failedItem.status, 'failed');
    h.localStorage.setItem('sf_company_owner', '100');
    await assert.rejects(h.Offline.deleteQueued(result.local_id), /autre société/);
    assert.equal(queueStore(h).has(result.local_id), true);
  });

  // Le bandeau (render) n'est pas couvert unitairement ici : le harnais fournit document.body = null
  // et aucun DOM réel, donc render() sort immédiatement. La règle d'affichage (bouton « Supprimer »
  // seulement pour pending + jamais tenté + société active, aucun bouton pour un élément d'une autre
  // société y compris failed, texte « déjà envoyé ») est vérifiée par revue de code et reste à
  // couvrir dans un lot UI avec DOM.
});

describe('Hors ligne — P0.1 : gardes pendant synchronisation et compatibilité legacy', () => {
  let h;
  beforeEach(async () => {
    h = createHarness();
    await tick();
  });

  test('pendant une synchronisation, édition et suppression sont refusées et l’élément reste en file', async () => {
    h.setOnline(false);
    const created = await h.Api.post('/clients', { nom: 'Awa' });
    const id = created.local_id;
    h.setOnline(true);
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    h.fetchImpl = async () => {
      await gate;
      return jsonResponse(201, { client: { id: 42 } });
    };
    const syncing = h.Offline.sync();
    // Attendre que runSync ait posé l'état « synchronisation en cours » et atteint le fetch bloqué
    // (borne de temps pour ne jamais boucler indéfiniment si le scénario ne se produit pas).
    const start = Date.now();
    while (h.fetchCalls.length < 1 && Date.now() - start < 2000) await tick(5);
    assert.equal(h.fetchCalls.length, 1, 'la synchronisation a atteint l’appel réseau bloqué');
    assert.equal(h.Offline.state.syncing, true, 'la synchronisation est en cours (fetch en attente)');
    assert.equal(await h.Offline.isQueuedEditable(id), false);
    await assert.rejects(h.Offline.editQueued(id, { nom: 'Autre' }), /en cours de synchronisation/);
    await assert.rejects(h.Offline.deleteQueued(id), /synchronisation est en cours/);
    assert.equal(queueStore(h).has(id), true, 'l’élément reste dans la file pendant la synchronisation');
    release();
    await syncing;
    await tick();
    assert.equal(h.Offline.state.syncing, false, 'l’état de synchronisation est réinitialisé');
    assert.equal(queueStore(h).has(id), false, 'la synchronisation reprend normalement après la garde');
    assert.equal(h.Offline.state.items.length, 0);
  });

  test('un élément legacy sans attemptedAt ni attemptCount est traité comme jamais tenté', async () => {
    h.setOnline(false);
    const created = await h.Api.post('/clients', { nom: 'Legacy' });
    const id = created.local_id;
    // Simule un élément écrit par une version antérieure de la file : aucun champ de tentative.
    const stored = queueStore(h).get(id);
    delete stored.attemptedAt;
    delete stored.attemptCount;
    queueStore(h).set(id, stored);
    assert.equal(await h.Offline.isQueuedEditable(id), true);
    const edited = await h.Offline.editQueued(id, { nom: 'Legacy corrigé' });
    assert.equal(edited.body.nom, 'Legacy corrigé');
    assert.equal(queueStore(h).get(id).attemptedAt, undefined, 'aucun champ de tentative n’est ajouté');
    const deleted = await h.Offline.deleteQueued(id);
    assert.equal(deleted.deleted, true);
    assert.equal(queueStore(h).has(id), false);
    assert.equal(h.Offline.state.items.length, 0);
  });
});

describe('Hors ligne — P0.2 : course au même tick, exception et échec du marquage', () => {
  let h;
  beforeEach(async () => {
    h = createHarness();
    await tick();
  });

  test('une édition ou une suppression dans le même tick qu’une synchronisation est refusée sans toucher l’élément', async () => {
    h.setOnline(false);
    const first = await h.Api.post('/clients', { nom: 'Premier' });
    await tick(2);
    const second = await h.Api.post('/clients', { nom: 'Second' });
    const secondId = second.local_id;
    assert.equal(queueStore(h).size, 2);
    h.setOnline(true);
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    h.fetchImpl = async () => {
      await gate;
      throw new TypeError('Failed to fetch');
    };
    const pending = h.Offline.sync();
    // Même tick que sync() : le drapeau doit déjà être posé avant tout await de sync().
    assert.equal(h.Offline.state.syncing, true, 'la synchronisation est marquée en cours dès le même tick');
    await assert.rejects(h.Offline.deleteQueued(secondId), /synchronisation/);
    await assert.rejects(h.Offline.editQueued(secondId, { nom: 'Modifié' }), /synchronisation/);
    assert.equal(queueStore(h).get(secondId).body.nom, 'Second', 'le corps de l’élément 2 n’a pas été modifié');
    release();
    await pending;
    await tick();
    assert.equal(h.Offline.state.syncing, false, 'l’état de synchronisation est réinitialisé');
    assert.equal(h.fetchCalls.length, 1, 'un seul élément a été envoyé');
    const stored = queueStore(h).get(secondId);
    assert.ok(stored, 'l’élément 2 reste dans la file');
    assert.equal(stored.body.nom, 'Second', 'le corps de l’élément 2 reste intact');
    assert.equal(stored.attemptedAt, null, 'l’élément 2 n’a pas été marqué tenté');
    assert.equal(stored.attemptCount, 0);
    assert.equal(queueStore(h).has(first.local_id), true, 'l’élément 1 reste en file après l’échec réseau');
  });

  test('une exception pendant le cycle remet state.syncing à false et la synchronisation suivante aboutit', async () => {
    h.setOnline(false);
    const created = await h.Api.post('/clients', { nom: 'Awa' });
    const id = created.local_id;
    h.setOnline(true);
    h.fetchImpl = async () => ({
      ok: true,
      status: 201,
      headers: { get() { throw new Error('En-têtes illisibles'); } },
      json: async () => ({ client: { id: 42 } })
    });
    await assert.rejects(h.Offline.sync(), /En-têtes illisibles/);
    assert.equal(h.Offline.state.syncing, false, 'le drapeau est remis à false malgré l’exception');
    assert.equal(queueStore(h).has(id), true, 'l’élément reste dans la file');
    h.fetchImpl = async () => jsonResponse(201, { client: { id: 42 } });
    await h.Offline.sync();
    await tick();
    assert.equal(h.Offline.state.syncing, false);
    assert.equal(queueStore(h).has(id), false, 'la synchronisation suivante vide la file');
    assert.equal(h.Offline.state.items.length, 0);
  });

  test('si le marquage de tentative ne peut pas être enregistré, rien n’est envoyé et l’élément reste non marqué', async () => {
    h.setOnline(false);
    const created = await h.Api.post('/clients', { nom: 'Awa' });
    const id = created.local_id;
    h.setOnline(true);
    h.indexedDB.failNext('queue', 'put');
    await h.Offline.sync();
    await tick();
    assert.equal(h.fetchCalls.length, 0, 'aucun appel réseau sans marquage enregistré');
    const stored = queueStore(h).get(id);
    assert.ok(stored, 'l’élément reste dans la file');
    assert.equal(stored.attemptedAt, null, 'la tentative avortée n’est pas enregistrée');
    assert.equal(stored.attemptCount, 0);
    const item = h.Offline.state.items.find((entry) => entry.id === id);
    assert.ok(item, 'l’élément est toujours visible dans l’état de la file');
    assert.equal(item.attemptedAt, null);
    assert.equal(item.attemptCount, 0);
    assert.equal(h.Offline.state.syncing, false, 'l’état de synchronisation est réinitialisé');
  });
});

describe('Hors ligne — M1 : total affiché aligné sur computeTotals', () => {
  test('les arrondis décimaux hors ligne correspondent au serveur', async () => {
    const h = createHarness({ online: false });
    await tick();
    const cas = [
      [{ quantite: 1.15, prix_unitaire: 1.10, tva: 0 }, 1.27],
      [{ quantite: 1.15, prix_unitaire: 2.30, tva: 0 }, 2.65],
      [{ quantite: 1.25, prix_unitaire: 1.02, tva: 0 }, 1.28],
      [{ quantite: 0.29, prix_unitaire: 0.50, tva: 0 }, 0.15],
      [{ quantite: 0.29, prix_unitaire: 1.30, tva: 0 }, 0.38]
    ];
    for (const [ligne, attendu] of cas) {
      const result = await h.Api.post('/factures', { client_id: '5', type: 'facture', lignes: [ligne] });
      const item = h.Offline.state.items.find((entry) => entry.id === result.local_id);
      assert.equal(item.summary.total, attendu, JSON.stringify(ligne));
    }
  });

  test('1,15 × 1,10 avec TVA 18 % affiche 1,50 TTC (1,27 HT + 0,23 de TVA)', async () => {
    const h = createHarness({ online: false });
    await tick();
    const result = await h.Api.post('/factures', {
      client_id: '5', type: 'facture',
      lignes: [{ quantite: 1.15, prix_unitaire: 1.10, tva: 18 }]
    });
    const item = h.Offline.state.items.find((entry) => entry.id === result.local_id);
    assert.equal(item.summary.total, 1.5);
  });

  test('un grand cas avec remise et frais correspond exactement au calcul serveur (oracle computeTotals)', async () => {
    const computeTotalsServeur = oracleComputeTotals();
    const lignes = [
      { designation: 'A', quantite: 2.5, prix_unitaire: 1999999.99, tva: 18 },
      { designation: 'B', quantite: 1.15, prix_unitaire: 123456.78, tva: 5.5 },
      { designation: 'C', quantite: 0.29, prix_unitaire: 1.30, tva: 0 }
    ];
    const remise = 2500000.55;
    const frais_livraison = 12500.25;
    const attendu = computeTotalsServeur(lignes, remise, frais_livraison);
    assert.equal(typeof attendu.total, 'number');
    assert.ok(attendu.total > 1000000, 'cas de plusieurs millions');
    const h = createHarness({ online: false });
    await tick();
    const result = await h.Api.post('/factures', { client_id: '5', type: 'facture', lignes, remise, frais_livraison });
    const item = h.Offline.state.items.find((entry) => entry.id === result.local_id);
    assert.equal(item.summary.total, attendu.total);
  });

  test('le corps envoyé à la synchronisation ne contient jamais le numéro provisoire BROUILLON', async () => {
    const h = createHarness({ online: false });
    await tick();
    const created = await h.Api.post('/factures', invoiceBody('5'));
    assert.match(created.facture.numero, /^BROUILLON-/);
    h.setOnline(true);
    h.fetchImpl = async () => jsonResponse(201, { facture: { id: 9, numero: 'FAC-2026-0009' } });
    await h.Offline.sync();
    await tick();
    assert.equal(h.fetchCalls.length, 1);
    assert.equal(JSON.stringify(h.fetchCalls).includes('BROUILLON'), false);
    assert.equal(h.Offline.state.items.length, 0);
  });
});

describe('Hors ligne — M2 : commit atomique idmap + queue', () => {
  let h;
  beforeEach(async () => {
    h = createHarness({ online: false });
    await tick();
  });

  test('un succès de synchronisation écrit la correspondance et supprime la file dans une seule transaction', async () => {
    await h.Api.post('/clients', { nom: 'Awa' });
    h.setOnline(true);
    h.fetchImpl = async () => jsonResponse(201, { client: { id: 42 } });
    await h.Offline.sync();
    await tick();
    const combined = h.indexedDB.transactions.filter((entry) =>
      entry.stores.includes('idmap') && entry.stores.includes('queue') && entry.mode === 'readwrite');
    assert.equal(combined.length, 1, 'une seule transaction couvre idmap et queue');
    assert.deepEqual(combined[0].ops, ['idmap.put', 'queue.delete']);
    assert.equal(combined[0].committed, true);
    assert.equal(h.Offline.state.items.length, 0);
  });

  test('si la suppression dans queue échoue, rien n’est appliqué et l’élément reste en file', async () => {
    const created = await h.Api.post('/clients', { nom: 'Awa' });
    h.setOnline(true);
    h.fetchImpl = async () => jsonResponse(201, { client: { id: 42 } });
    h.indexedDB.failNext('queue', 'delete');
    await h.Offline.sync();
    await tick();
    assert.equal(queueStore(h).has(created.local_id), true, 'l’élément reste dans la file');
    assert.equal(idmapStore(h).size, 0, 'aucune correspondance partielle n’est validée');
    const combined = h.indexedDB.transactions.filter((entry) => entry.stores.includes('idmap')).at(-1);
    assert.ok(combined);
    assert.equal(combined.committed, false);
    assert.equal(combined.aborted, true);
    assert.equal(h.Offline.state.pending, 1);
    assert.equal(h.Offline.state.items.length, 1);

    // Le cycle suivant rejoue avec la même clé et aboutit.
    const key = h.fetchCalls[0].options.headers['Idempotency-Key'];
    await h.Offline.sync();
    await tick();
    assert.equal(h.fetchCalls[1].options.headers['Idempotency-Key'], key);
    assert.equal(queueStore(h).size, 0);
    assert.equal(h.Offline.state.items.length, 0);
  });

  test('un rejeu après crash simulé (queue + idmap déjà présentes) n’envoie qu’une fois et conserve la correspondance', async () => {
    const client = await h.Api.post('/clients', { nom: 'Client A' });
    const facture = await h.Api.post('/factures', {
      client_id: client.client.id, type: 'facture', entrepot_id: 1,
      lignes: [{ produit_id: null, designation: 'Service', quantite: 1, prix_unitaire: 5000, tva: 0 }]
    });
    // Crash simulé après création côté serveur mais avant le commit local : la correspondance
    // existe déjà dans idmap alors que l'élément est encore présent dans queue.
    const idmapKey = '7:|' + client.client.id;
    idmapStore(h).set(idmapKey, { key: idmapKey, localId: client.client.id, realId: 500 });
    assert.equal(queueStore(h).size, 2);

    h.setOnline(true);
    h.fetchImpl = async (url) => {
      if (url.endsWith('/clients')) return jsonResponse(200, { client: { id: 500 } });
      throw new TypeError('Failed to fetch');
    };
    await h.Offline.sync();
    await tick();

    const clientCalls = h.fetchCalls.filter((call) => call.url.endsWith('/clients'));
    assert.equal(clientCalls.length, 1, 'un seul appel pour le client rejoué');
    assert.equal(JSON.parse(clientCalls[0].options.body).nom, 'Client A');
    assert.equal(queueStore(h).has(client.client.id), false, 'l’élément rejoué est retiré de la file');
    // La facture n'a pas pu partir (réseau) : la file n'est pas vide, la correspondance reste.
    assert.equal(queueStore(h).has(facture.local_id), true);
    assert.deepEqual(idmapStore(h).get(idmapKey), { key: idmapKey, localId: client.client.id, realId: 500 });
  });

  test('un 409 IDEMPOTENCY_REPONSE_EXPIREE passe l’élément en failed avec le motif et conserve les correspondances', async () => {
    const premier = await h.Api.post('/clients', { nom: 'Client A' });
    const second = await h.Api.post('/clients', { nom: 'Client B' });
    h.setOnline(true);
    h.fetchImpl = async (url, options) => {
      const payload = JSON.parse(options.body);
      if (payload.nom === 'Client A') return jsonResponse(201, { client: { id: 42 } });
      return jsonResponse(409, {
        code: 'IDEMPOTENCY_REPONSE_EXPIREE',
        error: 'Cette opération a déjà été exécutée, mais sa réponse a expiré. Vérifiez l’historique avant toute nouvelle saisie.'
      });
    };
    await h.Offline.sync();
    await tick();
    const failedItem = h.Offline.state.items.find((entry) => entry.id === second.local_id);
    assert.ok(failedItem);
    assert.equal(failedItem.status, 'failed');
    assert.match(failedItem.error, /déjà été exécutée/);
    assert.equal(h.Offline.state.failed, 1);
    assert.equal(idmapStore(h).has('7:|' + premier.local_id), true,
      'la correspondance du client synchronisé est conservée');
  });
});

describe('Hors ligne — P0.3 : course inverse édition/suppression avant synchronisation', () => {
  let h;
  beforeEach(async () => {
    h = createHarness();
    await tick();
  });

  // Deux saisies hors ligne jamais tentées ; `tick(2)` garantit des `createdAt` distincts pour un
  // ordre de file déterministe (l'élément 1, « Premier », est envoyé avant l'élément 2, « Second »).
  const seedTwoQueued = async () => {
    h.setOnline(false);
    const first = await h.Api.post('/clients', { nom: 'Premier' });
    await tick(2);
    const second = await h.Api.post('/clients', { nom: 'Second' });
    assert.equal(queueStore(h).size, 2);
    return { firstId: first.local_id, secondId: second.local_id };
  };

  // Réseau en échec contrôlé par une porte : la synchronisation reste en cours (`state.syncing`
  // vrai) jusqu'à `release()`, sans attente fixe ni fake timers. L'élément 1 est marqué tenté
  // puis échoue réseau ; la boucle s'arrête avant l'élément 2.
  const gatedNetworkError = () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    h.fetchImpl = async () => { await gate; throw new TypeError('Failed to fetch'); };
    return release;
  };

  test('éditer puis synchroniser dans le même tick refuse l’édition sans écraser le marquage d’envoi', async () => {
    const { firstId, secondId } = await seedTwoQueued();
    h.setOnline(true);
    const release = gatedNetworkError();
    // Même tick, sans await entre les deux appels : la garde d'entrée de editQueued lit encore
    // `state.syncing === false` avant que sync() ne pose le drapeau.
    const pendingEdit = h.Offline.editQueued(secondId, { nom: 'Modifié' });
    const pendingSync = h.Offline.sync();
    try {
      await assert.rejects(pendingEdit, /synchronisation|non modifiable/);
    } finally {
      release();
      await pendingSync;
    }
    await tick();
    assert.equal(h.Offline.state.syncing, false, 'l’état de synchronisation est réinitialisé');
    assert.equal(h.fetchCalls.length, 1, 'seul l’élément 1 a été envoyé');
    const stored = queueStore(h).get(secondId);
    assert.ok(stored, 'l’élément 2 reste dans la file');
    assert.equal(stored.body.nom, 'Second', 'le corps d’origine n’est pas remplacé par l’édition tardive');
    assert.equal(stored.attemptedAt, null, 'l’élément 2 n’a pas été marqué tenté');
    assert.equal(stored.attemptCount, 0);
    const firstStored = queueStore(h).get(firstId);
    assert.ok(firstStored, 'l’élément 1 reste en file après l’échec réseau');
    assert.equal(typeof firstStored.attemptedAt, 'number', 'l’élément 1 a été marqué tenté avant son échec réseau');
    assert.equal(firstStored.attemptCount, 1);
  });

  test('supprimer puis synchroniser dans le même tick refuse la suppression pendant l’envoi', async () => {
    const { firstId, secondId } = await seedTwoQueued();
    h.setOnline(true);
    const release = gatedNetworkError();
    // Même tick : la garde d'entrée de deleteQueued lit encore `state.syncing === false`.
    const pendingDelete = h.Offline.deleteQueued(secondId);
    const pendingSync = h.Offline.sync();
    try {
      await assert.rejects(pendingDelete, /synchronisation/);
    } finally {
      release();
      await pendingSync;
    }
    await tick();
    assert.equal(h.Offline.state.syncing, false, 'l’état de synchronisation est réinitialisé');
    assert.equal(h.fetchCalls.length, 1, 'seul l’élément 1 a été envoyé');
    assert.equal(h.fetchCalls.some((call) => String(call.options.body || '').includes('Second')), false,
      'aucun envoi de l’élément 2 n’a eu lieu');
    const stored = queueStore(h).get(secondId);
    assert.ok(stored, 'l’élément 2 reste dans la file');
    assert.equal(stored.body.nom, 'Second');
    assert.equal(stored.attemptedAt, null);
    assert.equal(stored.attemptCount, 0);
    assert.equal(queueStore(h).has(firstId), true, 'l’élément 1 reste en file après l’échec réseau');
  });
});

describe('Hors ligne — P0.4 : garde transactionnelle de suppression d’une facture', () => {
  let h;
  beforeEach(async () => {
    h = createHarness();
    await tick();
  });

  const factureBody = (designation) => ({
    client_id: '5',
    type: 'facture',
    lignes: [{ designation, quantite: 1, prix_unitaire: 100, tva: 0 }]
  });

  // Comme en P0.3 : réseau retenu par une porte puis TypeError réseau ; la synchronisation reste
  // en cours (`state.syncing === true`) jusqu'à `release()`, sans attente fixe.
  const gatedNetworkError = () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    h.fetchImpl = async () => { await gate; throw new TypeError('Failed to fetch'); };
    return release;
  };

  test('supprimer une facture puis synchroniser dans le même tick : refus par la décision transactionnelle de mutateQueueItem', async () => {
    h.setOnline(false);
    const first = await h.Api.post('/factures', factureBody('Facture une'));
    await tick(2);
    const second = await h.Api.post('/factures', factureBody('Facture deux'));
    const firstId = first.local_id;
    const secondId = second.local_id;
    assert.equal(queueStore(h).size, 2);
    assert.equal(queueStore(h).get(secondId).kind, 'facture', 'le scénario porte bien sur une facture');
    h.setOnline(true);
    const release = gatedNetworkError();
    // Même tick, la suppression est demandée avant sync() : la garde d'entrée de deleteQueued
    // (api.js l. 1601) lit encore `state.syncing === false`. Une facture ne passe pas par la
    // branche client/produit de deleteQueued (api.js l. 1608-1614, `lateRefusal`) : ce test exige
    // donc la revérification `state.syncing` faite DANS la transaction `mutateQueueItem`
    // (api.js l. 1625-1630). Sans elle, la suppression aboutirait et ce test échouerait.
    const pendingDelete = h.Offline.deleteQueued(secondId);
    const pendingSync = h.Offline.sync();
    try {
      await assert.rejects(pendingDelete, /synchronisation/);
    } finally {
      release();
      await pendingSync;
    }
    await tick();
    assert.equal(h.Offline.state.syncing, false, 'l’état de synchronisation est réinitialisé');
    assert.equal(h.fetchCalls.length, 1, 'seul l’élément 1 a été envoyé');
    assert.equal(JSON.stringify(h.fetchCalls).includes('Facture deux'), false,
      'aucun envoi de l’élément 2 n’a eu lieu');
    const stored = queueStore(h).get(secondId);
    assert.ok(stored, 'l’élément 2 reste dans la file après le refus transactionnel');
    assert.equal(stored.status, 'pending');
    assert.equal(stored.body.lignes[0].designation, 'Facture deux', 'le corps de l’élément 2 reste intact');
    assert.equal(stored.attemptedAt, null, 'l’élément 2 n’a pas été marqué tenté');
    assert.equal(stored.attemptCount, 0);
    assert.equal(queueStore(h).has(firstId), true, 'l’élément 1 reste en file après l’échec réseau');
    // Preuve que le refus a eu lieu DANS la transaction : une transaction `readwrite` sur la seule
    // file a relu l’élément (`queue.get`) puis a été annulée, sans demander de `queue.delete`.
    const refusalTx = h.indexedDB.transactions.filter((entry) =>
      entry.mode === 'readwrite' && entry.stores.length === 1 && entry.stores[0] === 'queue'
      && entry.ops.includes('queue.get') && !entry.ops.includes('queue.put'));
    // (le marquage avant envoi de l’élément 1 relit puis écrit : il est écarté par le filtre)
    assert.equal(refusalTx.length, 1, 'une seule décision transactionnelle de suppression a eu lieu');
    assert.equal(refusalTx[0].aborted, true, 'la transaction de suppression est annulée');
    assert.equal(refusalTx[0].committed, false);
    assert.equal(refusalTx[0].ops.includes('queue.delete'), false, 'aucune suppression n’a été demandée');
  });
});

describe('Hors ligne — E2 : dépenses en attente dans la liste', () => {
  let h;
  beforeEach(async () => {
    h = createHarness();
    await tick();
  });

  const listeServeur = () => ({
    depenses: [
      { id: 31, libelle: 'Loyer', montant: 150000, date_depense: '2026-12-20', categorie: 'loyer', mode_reglement: 'banque', notes: null, comptabilisee: 1 }
    ],
    pagination: { page: 1, limite: 200, total: 1 }
  });

  // Même mécanisme que les tests overlay de offline-mode.test.js : une lecture en ligne remplit le
  // cache, puis le réseau est coupé et la lecture est servie depuis la copie locale.
  async function horsLigneAvec(path, data) {
    h.fetchImpl = async () => jsonResponse(200, data);
    await h.Api.get(path);
    await tick();
    h.setOnline(false);
    h.fetchImpl = networkError;
  }

  test('une dépense créée hors ligne apparaît en tête de la liste servie hors ligne, sans muter la copie en cache', async () => {
    const cache = listeServeur();
    await horsLigneAvec('/depenses', cache);
    const created = await h.Api.post('/depenses', {
      libelle: 'Fournitures',
      montant: 2500,
      date_depense: '2026-12-27',
      categorie: 'materiel',
      mode_reglement: 'caisse'
    });
    assert.equal(created.queued, true);
    assert.ok(String(created.local_id).startsWith('local-'));

    const list = await h.Api.get('/depenses');
    assert.equal(list.depenses.length, 2);
    const ligne = list.depenses[0];
    assert.equal(ligne.id, created.local_id, 'identifiant local de la saisie en attente');
    assert.equal(ligne.offline_pending, true);
    assert.equal(ligne.libelle, 'Fournitures');
    assert.equal(ligne.montant, 2500);
    assert.equal(ligne.date_depense, '2026-12-27');
    assert.equal(ligne.categorie, 'materiel');
    assert.equal(ligne.mode_reglement, 'caisse');
    assert.equal(ligne.comptabilisee, undefined, 'aucune ligne en attente n’est marquée comptabilisée');
    assert.equal(list.depenses[1].id, 31, 'la dépense déjà en cache reste présente');
    assert.equal(list.depenses[1].libelle, 'Loyer');
    assert.equal(cache.depenses.length, 1, 'la liste mise en cache n’est pas mutée');
    assert.equal(cache.depenses[0].libelle, 'Loyer');
  });

  test('une dépense en attente d’une autre société n’apparaît pas dans la liste de la société active', async () => {
    h.localStorage.setItem('sf_company_owner', '99');
    await horsLigneAvec('/depenses', listeServeur());
    const depenseA = await h.Api.post('/depenses', {
      libelle: 'Dépense société A',
      montant: 1200,
      date_depense: '2026-12-26',
      categorie: 'divers',
      mode_reglement: 'caisse'
    });
    assert.equal(depenseA.queued, true);

    // Le même utilisateur bascule sur la société B : sa propre liste est chargée en ligne.
    h.localStorage.setItem('sf_company_owner', '100');
    h.setOnline(true);
    h.fetchImpl = async () => jsonResponse(200, {
      depenses: [
        { id: 44, libelle: 'Dépense société B', montant: 800, date_depense: '2026-12-25', categorie: 'divers', mode_reglement: 'caisse', notes: null, comptabilisee: 0 }
      ],
      pagination: { page: 1, limite: 200, total: 1 }
    });
    await h.Api.get('/depenses');
    await tick();
    h.setOnline(false);
    h.fetchImpl = networkError;

    const listB = await h.Api.get('/depenses');
    assert.deepEqual(listB.depenses.map((d) => d.libelle), ['Dépense société B'],
      'la saisie de la société A ne fuit pas dans la société B');

    // En revenant sur la société A, sa saisie en attente reste visible dans sa propre liste.
    h.localStorage.setItem('sf_company_owner', '99');
    const listA = await h.Api.get('/depenses');
    assert.equal(listA.depenses.length, 2);
    assert.equal(listA.depenses[0].libelle, 'Dépense société A');
    assert.equal(listA.depenses[0].offline_pending, true);
    assert.equal(listA.depenses[0].id, depenseA.local_id);
    assert.equal(listA.depenses[1].id, 31);
  });
});

describe('Hors ligne — deux onglets : file modifiée pendant une synchronisation', () => {
  // Le second onglet partage IndexedDB mais a son propre `state.syncing` (false).
  async function syncAvecSecondOnglet(action) {
    const h = createHarness();
    await tick();
    h.setOnline(false);
    await h.Api.post('/clients', { nom: 'A' });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await h.Api.post('/clients', { nom: 'B' });
    h.setOnline(true);
    const sent = [];
    h.fetchImpl = async (url, options) => {
      sent.push(JSON.parse(options.body).nom);
      if (sent.length === 1) {
        h.Offline.state.syncing = false;
        await action(h, second.local_id);
        h.Offline.state.syncing = true;
      }
      return jsonResponse(201, { client: { id: sent.length } });
    };
    await h.Offline.sync();
    await tick();
    return { h, sent };
  }

  test('une saisie supprimée depuis un autre onglet n’est ni envoyée ni recréée', async () => {
    const { h, sent } = await syncAvecSecondOnglet((tab, id) => tab.Offline.deleteQueued(id));
    assert.deepEqual(sent, ['A']);
    assert.equal(h.Offline.state.items.length, 0);
  });

  test('une saisie modifiée depuis un autre onglet part dans sa nouvelle version', async () => {
    const { sent } = await syncAvecSecondOnglet((tab, id) => tab.Offline.editQueued(id, { nom: 'B corrigé' }));
    assert.deepEqual(sent, ['A', 'B corrigé']);
  });
});
