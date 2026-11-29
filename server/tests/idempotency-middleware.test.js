'use strict';

// Tests unitaires du middleware d'idempotence : aucune base MySQL requise (le pool est simulé en
// mémoire), ils s'exécutent donc aussi bien en local qu'en CI sans service de base de données.

const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

// Pool en mémoire : reproduit uniquement les requêtes émises par le middleware.
function createFakePool() {
  const rows = [];
  const queries = [];
  const normalize = (sql) => sql.replace(/\s+/g, ' ').trim();
  const find = (userId, scope, key) => rows.find((r) => r.user_id === userId && r.scope === scope && r.idempotency_key === key);

  return {
    rows,
    queries,
    async query(sql, params = []) {
      const text = normalize(sql);
      queries.push(text);
      if (text.startsWith('DELETE FROM idempotency_receipts WHERE created_at')) return [{ affectedRows: 0 }];
      if (text.startsWith('INSERT INTO idempotency_receipts')) {
        const [user_id, scope, idempotency_key, request_hash] = params;
        if (find(user_id, scope, idempotency_key)) {
          const error = new Error('Duplicate entry');
          error.code = 'ER_DUP_ENTRY';
          throw error;
        }
        rows.push({ user_id, scope, idempotency_key, request_hash, statut: 'en_cours', response_status: null, response_body: null, createdAt: Date.now() });
        return [{ insertId: rows.length }];
      }
      if (text.startsWith('SELECT request_hash')) {
        const [user_id, scope, idempotency_key] = params;
        const row = find(user_id, scope, idempotency_key);
        return [row ? [Object.assign({}, row, { age_seconds: Math.floor((Date.now() - row.createdAt) / 1000) })] : []];
      }
      if (text.startsWith('UPDATE idempotency_receipts')) {
        const [status, body, user_id, scope, idempotency_key] = params;
        const row = find(user_id, scope, idempotency_key);
        if (row) Object.assign(row, { statut: 'terminee', response_status: status, response_body: body });
        return [{ affectedRows: row ? 1 : 0 }];
      }
      if (text.startsWith('DELETE FROM idempotency_receipts WHERE user_id')) {
        const [user_id, scope, idempotency_key] = params;
        const index = rows.findIndex((r) => r.user_id === user_id && r.scope === scope && r.idempotency_key === idempotency_key && r.statut === 'en_cours');
        if (index >= 0) rows.splice(index, 1);
        return [{ affectedRows: index >= 0 ? 1 : 0 }];
      }
      throw new Error('Requête inattendue dans le test : ' + text);
    }
  };
}

const dbPath = require.resolve(path.join(__dirname, '..', 'config', 'db.js'));
const middlewarePath = require.resolve(path.join(__dirname, '..', 'middleware', 'idempotency.js'));

function loadMiddleware(pool) {
  delete require.cache[middlewarePath];
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { pool } };
  return require(middlewarePath).idempotentCreate;
}

function makeRequest({ key, body = { nom: 'Client A' }, tenantId = 5 } = {}) {
  return {
    method: 'POST',
    baseUrl: '/api/clients',
    path: '/',
    body,
    tenantId,
    get(name) { return name.toLowerCase() === 'idempotency-key' ? key : undefined; }
  };
}

function makeResponse() {
  const listeners = {};
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    set(name, value) { this.headers[name] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    on(event, listener) { listeners[event] = listener; },
    emitClose() { if (listeners.close) listeners.close(); }
  };
}

// Exécute le middleware avec un « handler métier » simulé, et rend l'issue.
async function run(middleware, request, respond) {
  const response = makeResponse();
  let nextCalled = false;
  let nextError;
  await middleware(request, response, (error) => {
    nextCalled = true;
    nextError = error;
    if (!error && respond) respond(response);
  });
  await tick();
  return { response, nextCalled, nextError };
}

const created = (response) => response.status(201).json({ client: { id: 101, nom: 'Client A' } });

describe('Idempotence des créations rejouées par le mode hors ligne', () => {
  let pool;
  let middleware;

  beforeEach(() => {
    pool = createFakePool();
    middleware = loadMiddleware(pool)('clients');
  });

  test('sans Idempotency-Key, le comportement est inchangé et la base n’est pas sollicitée', async () => {
    const outcome = await run(middleware, makeRequest({ key: undefined }), created);
    assert.equal(outcome.nextCalled, true);
    assert.equal(outcome.response.statusCode, 201);
    assert.equal(pool.queries.length, 0);
  });

  test('une clé trop courte ou trop longue est refusée avant toute création', async () => {
    for (const key of ['abc', 'x'.repeat(101)]) {
      const outcome = await run(middleware, makeRequest({ key }), created);
      assert.equal(outcome.nextCalled, false);
      assert.equal(outcome.response.statusCode, 400);
    }
  });

  test('la première requête est traitée puis son résultat est enregistré', async () => {
    const outcome = await run(middleware, makeRequest({ key: 'cle-unique-0001' }), created);
    assert.equal(outcome.nextCalled, true);
    assert.equal(outcome.response.statusCode, 201);
    assert.equal(pool.rows.length, 1);
    assert.equal(pool.rows[0].statut, 'terminee');
    assert.equal(pool.rows[0].response_status, 201);
    assert.deepEqual(JSON.parse(pool.rows[0].response_body), { client: { id: 101, nom: 'Client A' } });
  });

  test('un renvoi identique rejoue la réponse d’origine sans relancer le traitement', async () => {
    await run(middleware, makeRequest({ key: 'cle-unique-0002' }), created);
    let handlerRuns = 0;
    const replay = await run(middleware, makeRequest({ key: 'cle-unique-0002' }), () => { handlerRuns++; });
    assert.equal(replay.nextCalled, false, 'le traitement métier ne doit pas être relancé');
    assert.equal(handlerRuns, 0);
    assert.equal(replay.response.statusCode, 201);
    assert.deepEqual(replay.response.body, { client: { id: 101, nom: 'Client A' } });
    assert.equal(replay.response.headers['Idempotent-Replay'], 'true');
    assert.equal(pool.rows.length, 1, 'aucun second reçu ne doit être créé');
  });

  test('la même clé avec un corps différent est refusée (409) au lieu de rejouer une autre création', async () => {
    await run(middleware, makeRequest({ key: 'cle-unique-0003', body: { nom: 'Client A' } }), created);
    const conflict = await run(middleware, makeRequest({ key: 'cle-unique-0003', body: { nom: 'Client B' } }), created);
    assert.equal(conflict.nextCalled, false);
    assert.equal(conflict.response.statusCode, 409);
    assert.equal(conflict.response.body.code, 'IDEMPOTENCY_KEY_CONFLIT_REQUETE');
  });

  test('une requête identique encore en cours de traitement reçoit un 409 temporaire', async () => {
    // Première requête : le handler ne répond pas encore (réservation « en_cours »).
    const pending = makeResponse();
    await middleware(makeRequest({ key: 'cle-unique-0004' }), pending, () => {});
    const second = await run(middleware, makeRequest({ key: 'cle-unique-0004' }), created);
    assert.equal(second.nextCalled, false);
    assert.equal(second.response.statusCode, 409);
    assert.equal(second.response.body.code, 'IDEMPOTENCY_EN_COURS');
  });

  test('un refus du traitement (400) libère la clé : la saisie corrigée peut être renvoyée', async () => {
    const rejected = await run(middleware, makeRequest({ key: 'cle-unique-0005', body: { nom: '' } }), (response) => {
      response.status(400).json({ error: 'Le nom du client est obligatoire.' });
    });
    assert.equal(rejected.response.statusCode, 400);
    assert.equal(pool.rows.length, 0, 'aucun reçu ne doit subsister après un refus');

    const retry = await run(middleware, makeRequest({ key: 'cle-unique-0005', body: { nom: 'Client A' } }), created);
    assert.equal(retry.response.statusCode, 201);
    assert.equal(pool.rows.length, 1);
  });

  test('une coupure client pendant le traitement ne libère pas la réservation : le renvoi est rejoué sans doublon', async () => {
    const response = makeResponse();
    await middleware(makeRequest({ key: 'cle-unique-0006' }), response, () => {});
    assert.equal(pool.rows.length, 1);
    response.emitClose(); // le téléphone perd le réseau, le serveur continue
    await tick();
    assert.equal(pool.rows.length, 1, 'la réservation doit rester tant que le traitement n’a pas répondu');
    created(response); // la création aboutit malgré la coupure
    await tick();
    assert.equal(pool.rows[0].statut, 'terminee');

    const retry = await run(middleware, makeRequest({ key: 'cle-unique-0006' }), created);
    assert.equal(retry.nextCalled, false, 'le renvoi ne doit pas relancer la création');
    assert.equal(retry.response.statusCode, 201);
    assert.equal(retry.response.headers['Idempotent-Replay'], 'true');
  });

  test('une réservation abandonnée depuis plus de deux minutes est reprise', async () => {
    pool.rows.push({
      user_id: 5, scope: 'clients', idempotency_key: 'cle-unique-0007',
      request_hash: require('node:crypto').createHash('sha256')
        .update(JSON.stringify({ method: 'POST', path: '/api/clients/', body: { nom: 'Client A' } })).digest('hex'),
      statut: 'en_cours', response_status: null, response_body: null, createdAt: Date.now() - 5 * 60 * 1000
    });
    const outcome = await run(middleware, makeRequest({ key: 'cle-unique-0007' }), created);
    assert.equal(outcome.nextCalled, true);
    assert.equal(outcome.response.statusCode, 201);
  });

  test('une clé identique chez une autre entreprise ne rejoue jamais la réponse de la première', async () => {
    await run(middleware, makeRequest({ key: 'cle-unique-0008', tenantId: 5 }), created);
    let handlerRuns = 0;
    const other = await run(middleware, makeRequest({ key: 'cle-unique-0008', tenantId: 6 }), (response) => {
      handlerRuns++;
      response.status(201).json({ client: { id: 202 } });
    });
    assert.equal(handlerRuns, 1);
    assert.deepEqual(other.response.body, { client: { id: 202 } });
    assert.equal(pool.rows.length, 2);
  });

  test('une portée différente (produits/clients) isole les reçus d’une même clé', async () => {
    await run(middleware, makeRequest({ key: 'cle-unique-0009' }), created);
    const productsMiddleware = loadMiddleware(pool)('produits');
    let handlerRuns = 0;
    await run(productsMiddleware, makeRequest({ key: 'cle-unique-0009' }), (response) => {
      handlerRuns++;
      response.status(201).json({ produit: { id: 7 } });
    });
    assert.equal(handlerRuns, 1);
  });
});
