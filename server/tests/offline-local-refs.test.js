'use strict';

// Facture créée en ligne alors que son client ou son produit attend encore la synchronisation.

const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { createHarness, jsonResponse, networkError, tick } = require('./helpers/offline-harness');

describe('Hors ligne — références locales envoyées en ligne', () => {
  let h;
  beforeEach(async () => {
    h = createHarness();
    await tick();
  });

  test('la facture attend son client et son produit, puis part avec les identifiants du serveur', async () => {
    h.fetchImpl = networkError;
    const client = await h.Api.post('/clients', { nom: 'Awa' });
    const produit = await h.Api.post('/produits', { nom: 'Sac' });

    const sent = [];
    h.fetchImpl = async (url, options) => {
      const body = options && options.body ? JSON.parse(options.body) : null;
      sent.push({ url: String(url), body });
      if (String(url).endsWith('/clients')) return jsonResponse(201, { client: { id: 41 } });
      if (String(url).endsWith('/produits')) return jsonResponse(201, { produit: { id: 42 } });
      return jsonResponse(201, { facture: { id: 43 } });
    };

    const result = await h.Api.post('/factures', {
      client_id: client.local_id,
      type: 'facture',
      lignes: [{ produit_id: produit.local_id, designation: 'Sac', quantite: 1, prix_unitaire: 100, tva: 0 }]
    });
    assert.equal(result.queued, true);
    for (let i = 0; i < 20; i++) await tick();
    await h.Offline.sync();

    const factures = sent.filter((call) => call.url.endsWith('/factures'));
    assert.equal(factures.length, 1);
    assert.equal(factures[0].body.client_id, 41);
    assert.equal(factures[0].body.lignes[0].produit_id, 42);
  });
});
