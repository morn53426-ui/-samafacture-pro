'use strict';

// Préchargement multi-société de public/js/api.js : identifiants, planification
// et annulation à la déconnexion.

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createHarness, jsonResponse, tick } = require('./helpers/offline-harness');

const API = (url) => url.replace(/^.*?\/api/, '');

// Serveur simulé ; `gate` permet de retenir une réponse.
function server(h, { pages = 1, gate } = {}) {
  h.fetchImpl = async (url) => {
    const path = API(url);
    if (gate) await gate(path);
    if (path === '/pro/team/companies') return jsonResponse(200, { entreprises: [] });
    const list = path.match(/^\/factures\?type=(facture|devis)&page=(\d+)/);
    if (list) {
      const base = (list[1] === 'facture' ? 100 : 200) + 10 * Number(list[2]);
      return jsonResponse(200, { factures: [{ id: base }], pagination: { total_pages: pages } });
    }
    return jsonResponse(200, { pagination: { total_pages: 1 } });
  };
}
const paths = (h) => h.fetchCalls.map((call) => API(call.url));

async function ready() {
  const h = createHarness();
  await tick(30);
  h.Offline.cancelPrefetch(); // écarte le cycle planifié au démarrage
  h.fetchCalls.length = 0;
  return h;
}

describe('Préchargement — identifiants des documents', () => {
  test('les détails chargés sont ceux de la première page, pas de la dernière', async () => {
    const h = await ready();
    server(h, { pages: 2 });
    await h.Offline.prefetchNow();
    const details = paths(h).filter((p) => /^\/factures\/\d+$/.test(p));
    assert.deepEqual(details, ['/factures/110', '/factures/210']);
  });
});

describe('Préchargement — planification unique', () => {
  test('un lancement immédiat remplace le lancement différé', async () => {
    const h = await ready();
    server(h);
    let deferred;
    h.context.window.requestIdleCallback = (callback) => { deferred = callback; return 1; };
    h.context.window.cancelIdleCallback = () => { deferred = null; };
    assert.equal(h.Offline.schedulePrefetch(), true);
    await h.Offline.prefetchNow();
    assert.equal(deferred, null);
  });

  test('un ancien déclenchement tardif ne libère pas la planification en cours', async () => {
    const h = await ready();
    server(h);
    const callbacks = [];
    h.context.window.requestIdleCallback = (callback) => callbacks.push(callback);
    h.Offline.schedulePrefetch();
    h.Offline.cancelPrefetch();
    h.Offline.schedulePrefetch();
    callbacks[0]();
    assert.equal(h.Offline.schedulePrefetch(), false);
    assert.equal(callbacks.length, 2);
  });
});

describe('Préchargement — démarrage', () => {
  test('le chargement de l’application planifie un seul cycle', async () => {
    let scheduled = 0;
    const h = createHarness();
    h.context.window.requestIdleCallback = () => { scheduled += 1; return scheduled; };
    await tick(30);
    assert.equal(scheduled, 1);
  });
});

describe('Préchargement — déconnexion et changement d’utilisateur', () => {
  test('une écriture en cours ne survit pas à la purge de déconnexion', async () => {
    const h = await ready();
    let release;
    const written = new Promise((resolve) => { release = resolve; });
    // L’écriture est suspendue sur l’estimation du quota pendant que la purge est demandée.
    h.context.navigator.storage = { estimate: async () => { await written; return { quota: 1e9 }; } };
    const writing = h.Offline.cacheWriteInScope({ userId: 7, companyOwner: '' }, '/clients?page=1', { clients: [] });
    await tick();
    const cleared = h.Offline.clearReadCache();
    await tick();
    release();
    await Promise.all([writing, cleared]);
    await tick();
    assert.equal(await h.Offline.cacheReadInScope({ userId: 7, companyOwner: '' }, '/clients?page=1'), null);
  });

  test('après annulation, le nouveau compte obtient son propre cycle', async () => {
    const h = await ready();
    let release;
    const blocked = new Promise((resolve) => { release = resolve; });
    let first = true;
    server(h, { gate: async () => { if (first) { first = false; await blocked; } } });
    const old = h.Offline.prefetchNow();
    await tick();
    h.Offline.cancelPrefetch();
    h.localStorage.setItem('sf_user', JSON.stringify({ id: 8 }));
    const next = h.Offline.prefetchNow();
    assert.notEqual(next, old);
    assert.equal((await next).status, 'complete');
    release();
    assert.equal((await old).status, 'canceled');
  });

  test('un déclenchement planifié pour un autre utilisateur est abandonné', async () => {
    const h = await ready();
    server(h);
    let deferred;
    h.context.window.requestIdleCallback = (callback) => { deferred = callback; return 1; };
    h.Offline.schedulePrefetch();
    h.localStorage.setItem('sf_user', JSON.stringify({ id: 8 }));
    deferred();
    await tick(30);
    assert.equal(h.fetchCalls.length, 0);
  });
});
