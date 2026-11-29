'use strict';

const { test, before, after } = require('node:test');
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

let userId;
let token;
let secondUserId;
let secondToken;

before(async () => {
  await setupTestDatabase();
  const registration = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Tests concurrence idempotence',
      email: emailDeTest('idempotency-routes'),
      password: 'motdepasse123',
      entreprise_nom: 'Société test idempotence',
      acceptTerms: true
    });

  assert.equal(registration.status, 201, registration.text);
  userId = registration.body.user.id;
  token = registration.body.token;
  assert.ok(userId && token, 'l’inscription de test doit fournir un utilisateur et un jeton');

  const secondRegistration = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Deuxième société test idempotence',
      email: emailDeTest('idempotency-routes-second'),
      password: 'motdepasse123',
      entreprise_nom: 'Deuxième société test',
      acceptTerms: true
    });
  assert.equal(secondRegistration.status, 201, secondRegistration.text);
  secondUserId = secondRegistration.body.user.id;
  secondToken = secondRegistration.body.token;
  assert.ok(secondUserId && secondToken, 'la deuxième société de test doit fournir un utilisateur et un jeton');
  assert.notEqual(secondUserId, userId, 'les deux tests doivent utiliser des tenants distincts');
});

after(async () => {
  if (userId) await nettoyerUtilisateur(userId);
  if (secondUserId) await nettoyerUtilisateur(secondUserId);
  await teardownTestEnvironment();
});

async function assertConcurrentReplay({
  path,
  scope,
  body,
  responseKey,
  table,
  nameColumn,
  nameValue
}) {
  const idempotencyKey = 'concurrent-' + scope + '-' + Date.now();
  const send = () => request(app)
    .post(path)
    .set('Authorization', 'Bearer ' + token)
    .set('Idempotency-Key', idempotencyKey)
    .send(body);

  const [first, second] = await Promise.all([send(), send()]);

  assert.equal(first.status, 201, first.text);
  assert.equal(second.status, 201, second.text);
  assert.ok(first.body[responseKey]?.id, 'la première réponse doit contenir l’identifiant créé');
  assert.equal(first.body[responseKey].id, second.body[responseKey].id,
    'les deux requêtes doivent recevoir le même identifiant métier');

  const replayCount = [first, second]
    .filter(response => response.headers['idempotent-replay'] === 'true').length;
  assert.equal(replayCount, 1,
    'exactement une requête doit rejouer la réponse enregistrée');

  const [rows] = await pool.query(
    'SELECT COUNT(*) AS total FROM ' + table + ' WHERE user_id = ? AND ' + nameColumn + ' = ?',
    [userId, nameValue]
  );
  assert.equal(Number(rows[0].total), 1,
    'une seule ligne métier doit exister pour deux POST concurrents avec la même clé');
  return [first, second];
}

test('deux POST concurrents avec la même clé ne créent qu’un client, un produit et une dépense', async () => {
  // Un webhook actif doit recevoir un événement durable dans la transaction du client.
  await pool.query(
    'INSERT INTO pro_webhooks (user_id, url, secret_enc, evenements_json, actif) VALUES (?, ?, ?, ?, 1)',
    [userId, 'https://webhook.invalid/test', 'secret-chiffre-de-test', JSON.stringify(['client.created'])]
  );

  const clientResult = await assertConcurrentReplay({
    path: '/api/clients',
    scope: 'clients',
    body: { nom: 'Client concurrence idempotence' },
    responseKey: 'client',
    table: 'clients',
    nameColumn: 'nom',
    nameValue: 'Client concurrence idempotence'
  });

  const [clientFirst, clientSecond] = clientResult;
  const [deliveries] = await pool.query(
    "SELECT id, payload_json FROM pro_webhook_deliveries WHERE user_id = ? AND evenement = 'client.created'",
    [userId]
  );
  assert.equal(deliveries.length, 1,
    'un seul événement webhook durable doit être créé pour les deux POST concurrents');
  const deliveredPayload = JSON.parse(deliveries[0].payload_json);
  assert.equal(deliveredPayload.client_id, clientFirst.body.client.id);
  assert.equal(clientFirst.body.client.id, clientSecond.body.client.id);

  await assertConcurrentReplay({
    path: '/api/produits',
    scope: 'produits',
    body: {
      nom: 'Produit concurrence idempotence',
      type_catalogue: 'produit',
      prix_ht: 1500,
      tva: 18,
      stock: 0
    },
    responseKey: 'produit',
    table: 'produits',
    nameColumn: 'nom',
    nameValue: 'Produit concurrence idempotence'
  });

  await assertConcurrentReplay({
    path: '/api/depenses',
    scope: 'depenses',
    body: {
      libelle: 'Dépense concurrence idempotence',
      montant: 2750,
      mode_reglement: 'caisse'
    },
    responseKey: 'depense',
    table: 'depenses',
    nameColumn: 'libelle',
    nameValue: 'Dépense concurrence idempotence'
  });
});

test('la même clé HTTP est isolée entre deux entreprises et leurs webhooks', async () => {
  const idempotencyKey = 'tenant-isolation-key-001';
  const webhookIds = [];
  for (const tenant of [
    { id: userId, url: 'https://webhook.invalid/tenant-one' },
    { id: secondUserId, url: 'https://webhook.invalid/tenant-two' }
  ]) {
    const [insert] = await pool.query(
      'INSERT INTO pro_webhooks (user_id, url, secret_enc, evenements_json, actif) VALUES (?, ?, ?, ?, 1)',
      [tenant.id, tenant.url, 'secret-chiffre-de-test', JSON.stringify(['client.created'])]
    );
    webhookIds.push(insert.insertId);
  }

  const createForTenant = (tenantToken, nom) => request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + tenantToken)
    .set('Idempotency-Key', idempotencyKey)
    .send({ nom });

  const [first, second] = await Promise.all([
    createForTenant(token, 'Client société première'),
    createForTenant(secondToken, 'Client société deuxième')
  ]);

  assert.equal(first.status, 201, first.text);
  assert.equal(second.status, 201, second.text);
  assert.ok(first.body.client?.id && second.body.client?.id);
  assert.notEqual(first.body.client.id, second.body.client.id,
    'la deuxième entreprise doit recevoir son propre identifiant métier');
  assert.equal(first.headers['idempotent-replay'], undefined,
    'la première entreprise ne doit pas recevoir un rejeu de la deuxième');
  assert.equal(second.headers['idempotent-replay'], undefined,
    'la deuxième entreprise ne doit pas recevoir un rejeu de la première');

  const [receipts] = await pool.query(
    "SELECT user_id, response_status FROM idempotency_receipts WHERE scope = 'clients' AND idempotency_key = ?",
    [idempotencyKey]
  );
  assert.equal(receipts.length, 2, 'chaque entreprise doit posséder son propre reçu');
  assert.deepEqual(new Set(receipts.map(row => Number(row.user_id))), new Set([Number(userId), Number(secondUserId)]));

  const [clients] = await pool.query(
    'SELECT id, user_id, nom FROM clients WHERE id IN (?, ?)',
    [first.body.client.id, second.body.client.id]
  );
  assert.equal(clients.length, 2);
  assert.ok(clients.every(row => Number(row.user_id) === Number(userId) ||
    Number(row.user_id) === Number(secondUserId)), 'chaque client doit rester lié à son tenant');
  assert.equal(clients.find(row => row.nom === 'Client société première').user_id, userId);
  assert.equal(clients.find(row => row.nom === 'Client société deuxième').user_id, secondUserId);

  const [deliveries] = await pool.query(
    "SELECT user_id, payload_json FROM pro_webhook_deliveries WHERE evenement = 'client.created' AND webhook_id IN (?, ?)",
    webhookIds
  );
  assert.equal(deliveries.length, 2, 'chaque société doit recevoir uniquement sa livraison webhook');
  const deliveryByTenant = new Map(deliveries.map(row => [Number(row.user_id), JSON.parse(row.payload_json)]));
  assert.equal(Number(deliveryByTenant.get(Number(userId)).client_id), Number(first.body.client.id));
  assert.equal(Number(deliveryByTenant.get(Number(secondUserId)).client_id), Number(second.body.client.id));
});
