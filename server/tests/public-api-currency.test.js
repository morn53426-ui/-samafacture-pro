const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const {
  app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment
} = require('./setup');
const { localDateString } = require('../utils/local-date');

let userId;
let apiKey;
let clientId;

before(async () => {
  await setupTestDatabase();
  const registration = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Compte API devise',
      email: emailDeTest('api-currency'),
      password: 'motdepasse123',
      acceptTerms: true
    });
  assert.equal(registration.status, 201, registration.text);
  userId = registration.body.user.id;
  await pool.query(
    "UPDATE users SET devise = 'EUR', fuseau_horaire = 'Europe/Paris' WHERE id = ?",
    [userId]
  );

  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + registration.body.token)
    .send({ nom: 'Client API EUR' });
  assert.equal(client.status, 201, client.text);
  clientId = client.body.client.id;

  const key = await request(app)
    .post('/api/pro/integrations/api-keys')
    .set('Authorization', 'Bearer ' + registration.body.token)
    .send({ nom: 'Clé API devise', scopes: ['invoices:write', 'invoices:read', 'clients:read'] });
  assert.equal(key.status, 201, key.text);
  apiKey = key.body.token;
});

// Avant correctif, computeTotals levait une Error générique sur une remise ou des frais
// invalides : next(err) la transformait en 500, alors que POST /api/factures répond 400.
test('une remise ou des frais de livraison invalides sont refusés en 400, pas en 500', async () => {
  for (const payload of [{ remise: -100 }, { remise: 'abc' }, { frais_livraison: -1 }, { frais_livraison: 'abc' }]) {
    const res = await request(app)
      .post('/api/v1/invoices')
      .set('X-SamaFacture-Key', apiKey)
      .send({
        client_id: clientId,
        lignes: [{ designation: 'Prestation', quantite: 1, prix_unitaire: 100, tva: 0 }],
        ...payload
      });
    assert.equal(res.status, 400, `${JSON.stringify(payload)} : ${res.text}`);
  }
});

test('la création par API utilise la devise de l’entreprise et sa date locale', async () => {
  const invalidDate = await request(app)
    .post('/api/v1/invoices')
    .set('X-SamaFacture-Key', apiKey)
    .send({
      client_id: clientId,
      date_echeance: '2026-02-30',
      lignes: [{ designation: 'Prestation', quantite: 1, prix_unitaire: 100, tva: 0 }]
    });
  assert.equal(invalidDate.status, 400, invalidDate.text);

  const created = await request(app)
    .post('/api/v1/invoices')
    .set('X-SamaFacture-Key', apiKey)
    .send({
      client_id: clientId,
      lignes: [{ designation: 'Prestation', quantite: 1, prix_unitaire: 100, tva: 0 }]
    });
  assert.equal(created.status, 201, created.text);
  assert.equal(created.body.facture.devise, 'EUR');

  const [[stored]] = await pool.query(
    'SELECT devise, date_emission FROM factures WHERE id = ? AND user_id = ?',
    [created.body.facture.id, userId]
  );
  assert.equal(stored.devise, 'EUR');
  assert.equal(String(stored.date_emission).slice(0, 10), localDateString('Europe/Paris'));

  const list = await request(app)
    .get('/api/v1/invoices')
    .set('X-SamaFacture-Key', apiKey);
  assert.equal(list.status, 200, list.text);
  assert.equal(list.body.data.find(invoice => Number(invoice.id) === Number(created.body.facture.id))?.devise, 'EUR');

  // Une valeur JSON valide mais de forme incorrecte doit être refusée de façon sûre.
  const crypto = require('node:crypto');
  const tokenHash = crypto.createHash('sha256').update(apiKey).digest('hex');
  await pool.query("UPDATE pro_api_keys SET scopes_json = '{}' WHERE token_hash = ?", [tokenHash]);
  const malformedScopes = await request(app)
    .get('/api/v1/clients')
    .set('X-SamaFacture-Key', apiKey);
  assert.equal(malformedScopes.status, 401);
  // Restaurer la clé pour les scénarios suivants : ce fichier partage le même compte
  // et la même clé API entre les tests.
  await pool.query(
    'UPDATE pro_api_keys SET scopes_json = ? WHERE token_hash = ?',
    [JSON.stringify(['invoices:write', 'invoices:read', 'clients:read']), tokenHash]
  );
});


test('API publique : une clé identique rejoue uniquement le même contenu', async () => {
  const idempotencyKey = 'api-idempotency-fingerprint-' + Date.now();
  const payload = {
    client_id: clientId,
    commentaires: 'Commande externe #A-104',
    lignes: [{
      designation: 'Prestation idempotente',
      quantite: 2,
      prix_unitaire: 1250,
      tva: 18
    }]
  };
  const created = await request(app)
    .post('/api/v1/invoices')
    .set('X-SamaFacture-Key', apiKey)
    .set('Idempotency-Key', idempotencyKey)
    .send(payload);
  assert.equal(created.status, 201, created.text);

  // L'ordre des propriétés JSON ne doit pas changer l'empreinte.
  const samePayloadDifferentOrder = {
    lignes: [{
      tva: 18,
      prix_unitaire: 1250,
      quantite: 2,
      designation: 'Prestation idempotente'
    }],
    commentaires: 'Commande externe #A-104',
    client_id: clientId
  };
  const replay = await request(app)
    .post('/api/v1/invoices')
    .set('X-SamaFacture-Key', apiKey)
    .set('Idempotency-Key', idempotencyKey)
    .send(samePayloadDifferentOrder);
  assert.equal(replay.status, 200, replay.text);
  assert.equal(replay.body.idempotent_replay, true);
  assert.equal(Number(replay.body.facture.id), Number(created.body.facture.id));

  const conflict = await request(app)
    .post('/api/v1/invoices')
    .set('X-SamaFacture-Key', apiKey)
    .set('Idempotency-Key', idempotencyKey)
    .send({ ...payload, commentaires: 'Commande externe #A-105' });
  assert.equal(conflict.status, 409, conflict.text);
  assert.equal(conflict.body.code, 'IDEMPOTENCY_KEY_CONFLICT');

  const [[stored]] = await pool.query(
    'SELECT COUNT(*) AS total, MAX(idempotency_request_hash) AS request_hash FROM factures WHERE user_id = ? AND idempotency_key = ?',
    [userId, idempotencyKey]
  );
  assert.equal(Number(stored.total), 1);
  assert.match(stored.request_hash, /^[a-f0-9]{64}$/);
});

test('API publique : une ancienne clé sans empreinte n’est jamais rejouée aveuglément', async () => {
  const idempotencyKey = 'api-idempotency-legacy-' + Date.now();
  const payload = {
    client_id: clientId,
    lignes: [{ designation: 'Facture historique', quantite: 1, prix_unitaire: 500, tva: 0 }]
  };
  const created = await request(app)
    .post('/api/v1/invoices')
    .set('X-SamaFacture-Key', apiKey)
    .set('Idempotency-Key', idempotencyKey)
    .send(payload);
  assert.equal(created.status, 201, created.text);

  // Simule une facture créée avant l'ajout de la colonne d'empreinte.
  await pool.query(
    'UPDATE factures SET idempotency_request_hash = NULL WHERE user_id = ? AND id = ?',
    [userId, created.body.facture.id]
  );
  const retry = await request(app)
    .post('/api/v1/invoices')
    .set('X-SamaFacture-Key', apiKey)
    .set('Idempotency-Key', idempotencyKey)
    .send(payload);
  assert.equal(retry.status, 409, retry.text);
  assert.equal(retry.body.code, 'IDEMPOTENCY_KEY_FINGERPRINT_UNAVAILABLE');

  const [[count]] = await pool.query(
    'SELECT COUNT(*) AS total FROM factures WHERE user_id = ? AND idempotency_key = ?',
    [userId, idempotencyKey]
  );
  assert.equal(Number(count.total), 1);
});


after(async () => {
  await nettoyerUtilisateur(userId);
  await teardownTestEnvironment();
});
