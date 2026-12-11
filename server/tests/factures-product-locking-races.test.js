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

describe('Création classique de facture — concurrence avec suppression produit', () => {
  let userId;
  let token;
  let clientId;

  before(async () => {
    await setupTestDatabase();
    const registration = await request(app)
      .post('/api/auth/register')
      .send({
        nom: 'Test concurrence facture produit',
        email: emailDeTest('invoice-product-race'),
        password: 'motdepasse123',
        acceptTerms: true
      });
    assert.equal(registration.status, 201, registration.text);
    userId = registration.body.user.id;
    token = registration.body.token;

    const [planUpdate] = await pool.query(
      "UPDATE users SET plan = 'pro' WHERE id = ?",
      [userId]
    );
    assert.equal(planUpdate.affectedRows, 1);

    const client = await request(app)
      .post('/api/clients')
      .set('Authorization', 'Bearer ' + token)
      .send({ nom: 'Client des tests de concurrence' });
    assert.equal(client.status, 201, client.text);
    clientId = client.body.client.id;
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
      .send({
        nom: name,
        type_catalogue: 'produit',
        prix_ht: 1500,
        prix_achat: 500,
        tva: 0,
        stock: 0
      });
    assert.equal(response.status, 201, response.text);
    return Number(response.body.produit.id);
  }

  function createDocument(productId, type, designation) {
    return request(app)
      .post('/api/factures')
      .set('Authorization', 'Bearer ' + token)
      .send({
        client_id: clientId,
        type,
        lignes: [{
          designation,
          produit_id: productId,
          quantite: 1,
          prix_unitaire: 1500,
          tva: 0
        }]
      });
  }

  test('si la suppression obtient le verrou en premier, la facture devient une ligne libre conservée', async () => {
    const productId = await createProduct('Produit supprimé avant la facture');
    const blocker = await pool.getConnection();
    let blockerHeld = false;
    let observer;
    let deletePromise;
    let invoicePromise;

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

      const invoiceAttempt = observer.waitForNextProductLock();
      invoicePromise = createDocument(productId, 'facture', 'Prestation après suppression concurrente')
        .then(response => response);
      await invoiceAttempt;

      await blocker.commit();
      blockerHeld = false;

      const [deleted, invoice] = await Promise.all([deletePromise, invoicePromise]);
      assert.equal(deleted.status, 200, deleted.text);
      assert.equal(invoice.status, 201, invoice.text);

      const [[line]] = await pool.query(
        'SELECT produit_id, designation, quantite, prix_unitaire FROM facture_lignes WHERE facture_id = ? ORDER BY id LIMIT 1',
        [invoice.body.facture.id]
      );
      assert.equal(line.produit_id, null);
      assert.equal(line.designation, 'Prestation après suppression concurrente');
      assert.equal(Number(line.quantite), 1);
      assert.equal(Number(line.prix_unitaire), 1500);
    } finally {
      if (blockerHeld) await blocker.rollback().catch(() => {});
      if (observer) observer.restore();
      blocker.release();
      await Promise.allSettled([deletePromise, invoicePromise].filter(Boolean));
    }
  });

  test('si la création du devis obtient le verrou en premier, la suppression protège la référence historique', async () => {
    const productId = await createProduct('Produit référencé par le devis');
    const blocker = await pool.getConnection();
    let blockerHeld = false;
    let observer;
    let deletePromise;
    let invoicePromise;

    try {
      await blocker.beginTransaction();
      await blocker.query(
        'SELECT id FROM produits WHERE id = ? AND user_id = ? FOR UPDATE',
        [productId, userId]
      );
      blockerHeld = true;
      observer = observeProductLockAttempts();

      const invoiceAttempt = observer.waitForNextProductLock();
      invoicePromise = createDocument(productId, 'devis', 'Devis conservant le produit')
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
        'SELECT produit_id, designation FROM facture_lignes WHERE facture_id = ? ORDER BY id LIMIT 1',
        [invoice.body.facture.id]
      );
      assert.equal(Number(line.produit_id), productId);
      assert.equal(line.designation, 'Devis conservant le produit');
    } finally {
      if (blockerHeld) await blocker.rollback().catch(() => {});
      if (observer) observer.restore();
      blocker.release();
      await Promise.allSettled([deletePromise, invoicePromise].filter(Boolean));
    }
  });
});
