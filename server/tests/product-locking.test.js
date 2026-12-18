'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  lockTenantProductIds,
  detachMissingProductIds
} = require('../utils/product-locking');

test('verrouille les produits du tenant une seule fois et dans l’ordre croissant', async () => {
  let captured;
  const conn = {
    async query(sql, params) {
      captured = { sql, params };
      return [[{ id: 7 }, { id: 101 }], []];
    }
  };

  const locked = await lockTenantProductIds(conn, 42, [101, 7, 101, 'invalide', 0, -3]);

  assert.match(captured.sql, /WHERE user_id = \? AND id IN \(\?,\?\)\s+ORDER BY id FOR UPDATE/);
  assert.deepEqual(captured.params, [42, 7, 101]);
  assert.deepEqual([...locked], [7, 101]);
});

test('n’interroge pas MySQL lorsqu’aucun identifiant produit valide ne reste', async () => {
  let called = false;
  const conn = { async query() { called = true; return [[], []]; } };

  const locked = await lockTenantProductIds(conn, 42, [null, undefined, '', 0, -1, 'abc']);

  assert.equal(called, false);
  assert.deepEqual([...locked], []);
});

test('détache les références non verrouillées tout en conservant les lignes libres', () => {
  const lines = [
    { produit_id: 7, designation: 'Produit disponible' },
    { produit_id: '101', designation: 'Produit disponible aussi' },
    { produit_id: 303, designation: 'Produit supprimé' },
    { produit_id: null, designation: 'Saisie libre' },
    { designation: 'Ligne sans association' }
  ];

  const result = detachMissingProductIds(lines, new Set([7, 101]));

  assert.equal(result, lines);
  assert.deepEqual(lines.map(line => line.produit_id), [7, '101', null, null, undefined]);
});

test('l’API publique verrouille les produits dans la transaction avant de créer les lignes', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'public-api.js'), 'utf8');
  const routeStart = source.indexOf("router.post('/invoices'");
  const lockAt = source.indexOf('lockTenantProductIds(', routeStart);
  const detachAt = source.indexOf('detachMissingProductIds(', routeStart);
  const invoiceInsertAt = source.indexOf('INSERT INTO factures', routeStart);
  const lineInsertAt = source.indexOf('insererLignesFacture(', routeStart);

  assert.ok(routeStart >= 0);
  assert.ok(lockAt > routeStart && lockAt < invoiceInsertAt);
  assert.ok(detachAt > lockAt && detachAt < invoiceInsertAt);
  assert.ok(invoiceInsertAt < lineInsertAt);
});

test('le générateur récurrent verrouille les produits avant la création de la facture', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'factures-recurrentes.js'), 'utf8');
  const generatorStart = source.indexOf('async function genererFactureDepuisModele');
  const lockAt = source.indexOf('lockTenantProductIds(', generatorStart);
  const detachAt = source.indexOf('detachMissingProductIds(', generatorStart);
  const invoiceInsertAt = source.indexOf('INSERT INTO factures', generatorStart);
  const lineInsertAt = source.indexOf('insererLignesFacture(', generatorStart);

  assert.ok(generatorStart >= 0);
  assert.ok(lockAt > generatorStart && lockAt < invoiceInsertAt);
  assert.ok(detachAt > lockAt && detachAt < invoiceInsertAt);
  assert.ok(invoiceInsertAt < lineInsertAt);
});
