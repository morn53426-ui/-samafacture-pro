'use strict';

// Gestion des saisies en attente : modification, suppression et dépendances entre saisies.

const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { createHarness, networkError, tick } = require('./helpers/offline-harness');

describe('Mode hors ligne — saisies en attente', () => {
  let h;
  beforeEach(async () => {
    // Saisies créées hors ligne (donc jamais tentées) : un échec réseau direct marque désormais
    // la saisie comme tentée et verrouillée, ce qui n'est pas le sujet de ce fichier.
    h = createHarness({ online: false });
    await tick();
    h.fetchImpl = networkError;
  });

  const invoice = (clientId) => ({ type: 'facture', client_id: clientId, lignes: [{ quantite: 1, prix_unitaire: 100, tva: 0 }] });
  const queued = async (kind) => {
    await tick();
    return h.Offline.state.items.find((item) => item.kind === kind);
  };

  test('une saisie jamais envoyée est modifiable', async () => {
    await h.Api.post('/clients', { nom: 'Awa' });
    const { id } = await queued('client');
    await h.Offline.editQueued(id, { nom: 'Awa Ndiaye' });
    const edited = await queued('client');
    assert.equal(edited.body.nom, 'Awa Ndiaye');
    assert.equal(edited.summary.objet, 'Awa Ndiaye');
  });

  test('une saisie déjà envoyée n’est plus modifiable', async () => {
    await h.Api.post('/clients', { nom: 'Awa' });
    const { id } = await queued('client');
    h.fetchImpl = networkError;
    await h.Offline.sync();
    await tick();
    assert.equal(await h.Offline.isQueuedEditable(id), false);
    await assert.rejects(h.Offline.editQueued(id, { nom: 'Autre' }), /non modifiable/);
  });

  test('un client utilisé par une facture en attente ne peut pas être supprimé avant elle', async () => {
    await h.Api.post('/clients', { nom: 'Awa' });
    const client = await queued('client');
    await h.Api.post('/factures', invoice(client.id));
    const facture = await queued('facture');

    await assert.rejects(h.Offline.deleteQueued(client.id), /facture en attente/);
    await h.Offline.deleteQueued(facture.id);
    await h.Offline.deleteQueued(client.id);
    await tick();
    assert.equal(h.Offline.state.items.length, 0);
    assert.equal(h.Offline.state.pending, 0);
  });
});

describe('Mode hors ligne — signalement de la connexion', () => {
  test('des requêtes réussies n’affichent aucune bulle qui masquerait le formulaire', async () => {
    const h = createHarness();
    await tick();
    await h.Api.get('/clients');
    await h.Api.get('/produits');
    await tick();
    assert.equal(h.toasts.length, 0);
  });
});
