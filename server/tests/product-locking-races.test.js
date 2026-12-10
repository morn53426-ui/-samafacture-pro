'use strict';

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const {
  app,
  pool,
  setupTestDatabase,
  emailDeTest,
  nettoyerUtilisateur,
  teardownTestEnvironment
} = require('./setup');
const { genererFactureDepuisModele } = require('../routes/factures-recurrentes');

function observeProductLockAttempts() {
  const originalGetConnection = pool.getConnection;
  const waiters = [];
  let active = true;

  pool.getConnection = async (...args) => {
    const conn = await originalGetConnection.apply(pool, args);
    const originalQuery = conn.query.bind(conn);
    conn.query = (sql, ...queryArgs) => {
      const isProductLock = typeof sql === 'string' &&
        /\\bFROM\\s+produits\\b[\\s\\S]*\\bFOR\\s+UPDATE\\b/i.test(sql);
      const result = originalQuery(sql, ...queryArgs);
      if (active && isProductLock) {
        const waiter = waiters.shift();
        if (waiter) {
          clearTimeout(waiter.timer);
          waiter.resolve();
        }
      }
      return result;
    };
    return conn;
  };

  return {
    waitForNextProductLock(timeoutMs = 5000) {
      return new Promise((resolve, reject) => {
        const waiter = {
          resolve,
          timer: setTimeout(() => {
            const index = waiters.indexOf(waiter);
            if (index !== -1) waiters.splice(index, 1);
            reject(new Error('La requête n’a pas tenté de verrouiller le produit dans le délai imparti.'));
          }, timeoutMs)
        };
        waiters.push(waiter);
      });
    },
    restore() {
      active = false;
      pool.getConnection = originalGetConnection;
      for (const waiter of waiters.splice(0)) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error('Observation des verrous interrompue avant le signal attendu.'));
      }
    }
  };
}

describe('Verrouillage des produits — API publique et factures récurrentes', () => {
  let userId;
  let token;
  let clientId;
  let apiKey;

  before(async () => {
    await setupTestDatabase();
    const registration = await request(app)
      .post('/api/auth/register')
      .send({
        nom: 'Test verrouillage API et récurrence',
        email: emailDeTest('product-lock-races'),
        password: 'motdepasse123',
        acceptTerms: true
      });
    assert.equal(registration.status, 201, registration.text);
    userId = registration.body.user.id;
    token = registration.body.token;

    const [planUpdate] = await pool.query(
      "UPDATE users SET plan = 'starter' WHERE id = ?",
      [userId]
    );
    assert.equal(planUpdate.affectedRows, 1);

    const client = await request(app)
      .post('/api/clients')
      .set('Authorization', 'Bearer ' + token)
      .send({ nom: 'Client des tests de verrouillage' });
    assert.equal(client.status, 201, client.text);
    clientId = client.body.client.id;

    const key = await request(app)
      .post('/api/pro/integrations/api-keys')
      .set('Authorization', 'Bearer ' + token)
      .send({ nom: 'Clé API test verrouillage', scopes: ['invoices:write'] });
    assert.equal(key.status, 201, key.text);
    apiKey = key.body.token;
  });

  after(async () => {
    try {
      await nettoyerUtilisateur(userId);
    } finally {
      await teardownTestEnvironment();
    }
  });

  async function createProduct(name) {
    const response = await request(app)
      .post('/api/produits')
      .set('Authorization', 'Bearer ' + token)
      .send({ nom: name, prix_ht: 1500, tva: 0, stock: 0 });
    assert.equal(response.status, 201, response.text);
    return Number(response.body.produit.id);
  }

  test('l’API publique garde le produit lié si la création obtient le verrou avant la suppression', async () => {
    const productId = await createProduct('Produit API publique verrouillé');
    const blocker = await pool.getConnection();
    let blockerHeld = false;
    let observer;
    let invoicePromise;
    let deletePromise;

    try {
      await blocker.beginTransaction();
      await blocker.query(
        'SELECT id FROM produits WHERE id = ? AND user_id = ? FOR UPDATE',
        [productId, userId]
      );
      blockerHeld = true;
      observer = observeProductLockAttempts();

      const invoiceAttempt = observer.waitForNextProductLock();
      invoicePromise = request(app)
        .post('/api/v1/invoices')
        .set('X-SamaFacture-Key', apiKey)
        .send({
          client_id: clientId,
          lignes: [{
            designation: 'Ligne créée via API publique',
            produit_id: productId,
            quantite: 1,
            prix_unitaire: 1500,
            tva: 0
          }]
        })
        .then(response => response);
      await invoiceAttempt;

      const deleteAttempt = observer.waitForNextProductLock();
      deletePromise = request(app)
        .delete('/api/produits/' + productId)
        .set('Authorization', 'Bearer ' + token)
        .then(response => response);
      await deleteAttempt;

      await blocker.commit();
      blockerHeld = false;

      const [invoice, deleted] = await Promise.all([invoicePromise, deletePromise]);
      assert.equal(invoice.status, 201, invoice.text);
      assert.equal(deleted.status, 409, deleted.text);

      const [[line]] = await pool.query(
        'SELECT produit_id FROM facture_lignes WHERE facture_id = ? ORDER BY id LIMIT 1',
        [invoice.body.facture.id]
      );
      assert.equal(Number(line.produit_id), productId,
        'la facture créée en premier doit conserver sa référence produit et protéger son historique');
    } finally {
      if (blockerHeld) await blocker.rollback().catch(() => {});
      if (observer) observer.restore();
      blocker.release();
      await Promise.allSettled([invoicePromise, deletePromise].filter(Boolean));
    }
  });

  test('la génération récurrente détache le produit si sa suppression obtient le verrou en premier', async () => {
    const productId = await createProduct('Produit modèle récurrent à détacher');
    const template = await request(app)
      .post('/api/factures-recurrentes')
      .set('Authorization', 'Bearer ' + token)
      .send({
        client_id: clientId,
        libelle: 'Modèle récurrent de test de concurrence',
        frequence: 'mensuelle',
        lignes: [{
          designation: 'Prestation récurrente conservée',
          produit_id: productId,
          quantite: 2,
          prix_unitaire: 1500,
          tva: 0
        }]
      });
    assert.equal(template.status, 201, template.text);

    const blocker = await pool.getConnection();
    let blockerHeld = false;
    let observer;
    let deletePromise;
    let recurringPromise;

    try {
      await blocker.beginTransaction();
      await blocker.query(
        'SELECT id FROM produits WHERE id = ? AND user_id = ? FOR UPDATE',
        [productId, userId]
      );
      blockerHeld = true;
      observer = observeProductLockAttempts();

      const deleteAttempt = observer.waitForNextProductLock();
      deletePromise = request(app)
        .delete('/api/produits/' + productId)
        .set('Authorization', 'Bearer ' + token)
        .then(response => response);
      await deleteAttempt;

      const recurringAttempt = observer.waitForNextProductLock();
      recurringPromise = genererFactureDepuisModele(
        template.body.recurrente.id,
        userId,
        { onlyIfDue: false }
      );
      await recurringAttempt;

      await blocker.commit();
      blockerHeld = false;

      const [deleted, invoice] = await Promise.all([deletePromise, recurringPromise]);
      assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
      assert.ok(invoice && invoice.id, 'la génération récurrente doit aboutir après la suppression du produit');

      const [[line]] = await pool.query(
        'SELECT produit_id, designation, quantite, prix_unitaire FROM facture_lignes WHERE facture_id = ? ORDER BY id LIMIT 1',
        [invoice.id]
      );
      assert.equal(line.produit_id, null);
      assert.equal(line.designation, 'Prestation récurrente conservée');
      assert.equal(Number(line.quantite), 2);
      assert.equal(Number(line.prix_unitaire), 1500);
    } finally {
      if (blockerHeld) await blocker.rollback().catch(() => {});
      if (observer) observer.restore();
      blocker.release();
      await Promise.allSettled([deletePromise, recurringPromise].filter(Boolean));
    }
  });
});
