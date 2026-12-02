'use strict';

// Tests unitaires transactionnels du middleware d'idempotence.
// Le pool en mémoire simule commit/rollback et les écritures métier effectuées
// sur la même connexion que le reçu.

const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');

const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

function createFakePool() {
  const rows = [];
  const clients = [];
  const queries = [];
  const connections = [];
  let failNextCommit = false;
  const normalize = (sql) => sql.replace(/\s+/g, ' ').trim();
  const find = (source, userId, scope, key) =>
    source.find((row) => row.user_id === userId && row.scope === scope && row.idempotency_key === key);

  async function poolQuery(sql, params = []) {
    const text = normalize(sql);
    queries.push(text);
    if (text.startsWith('UPDATE idempotency_receipts')) {
      const [cutoffDays] = params;
      const cutoff = Date.now() - Number(cutoffDays) * 24 * 60 * 60 * 1000;
      let affectedRows = 0;
      for (const row of rows) {
        if (row.statut === 'terminee' && row.response_body && row.createdAt < cutoff && affectedRows < 200) {
          row.response_body = null;
          affectedRows++;
        }
      }
      return [{ affectedRows }];
    }
    throw new Error('Requête pool inattendue dans le test : ' + text);
  }

  function getConnection() {
    let txRows = null;
    let txClients = null;
    let released = false;
    const connection = {
      released: false,
      committed: false,
      rolledBack: false,
      async beginTransaction() {
        txRows = rows.map((row) => ({ ...row }));
        txClients = clients.map((row) => ({ ...row }));
      },
      async query(sql, params = []) {
        const text = normalize(sql);
        queries.push(text);
        const receiptRows = txRows || rows;
        const businessRows = txClients || clients;

        if (text.startsWith('SELECT id FROM users WHERE id = ? FOR UPDATE')) {
          return [[{ id: params[0] }]];
        }
        if (text.startsWith('INSERT INTO idempotency_receipts')) {
          const [user_id, scope, idempotency_key, request_hash] = params;
          if (find(receiptRows, user_id, scope, idempotency_key)) {
            const error = new Error('Duplicate entry');
            error.code = 'ER_DUP_ENTRY';
            throw error;
          }
          receiptRows.push({
            user_id, scope, idempotency_key, request_hash,
            statut: 'en_cours', response_status: null,
            response_body: null, createdAt: Date.now()
          });
          return [{ insertId: receiptRows.length }];
        }
        if (text.startsWith('SELECT request_hash')) {
          const [user_id, scope, idempotency_key] = params;
          const row = find(receiptRows, user_id, scope, idempotency_key);
          return [row ? [{
            ...row,
            age_seconds: Math.floor((Date.now() - row.createdAt) / 1000)
          }] : []];
        }
        if (text.startsWith('UPDATE idempotency_receipts')) {
          const [response_status, response_body, user_id, scope, idempotency_key] = params;
          const row = find(receiptRows, user_id, scope, idempotency_key);
          if (row && row.statut === 'en_cours') {
            Object.assign(row, { statut: 'terminee', response_status, response_body });
          }
          return [{ affectedRows: row && row.statut === 'terminee' ? 1 : 0 }];
        }
        if (text.startsWith('INSERT INTO clients')) {
          const [user_id, nom] = params;
          businessRows.push({ user_id, nom });
          return [{ insertId: businessRows.length }];
        }
        throw new Error('Requête connexion inattendue dans le test : ' + text);
      },
      async commit() {
        if (failNextCommit) {
          failNextCommit = false;
          throw new Error('Commit MySQL simulé en échec');
        }
        if (txRows) {
          rows.splice(0, rows.length, ...txRows.map((row) => ({ ...row })));
          clients.splice(0, clients.length, ...txClients.map((row) => ({ ...row })));
        }
        txRows = null;
        txClients = null;
        connection.committed = true;
      },
      async rollback() {
        txRows = null;
        txClients = null;
        connection.rolledBack = true;
      },
      release() {
        released = true;
        connection.released = true;
      },
      get isReleased() { return released; }
    };
    connections.push(connection);
    return connection;
  }

  return {
    rows,
    clients,
    queries,
    connections,
    query: poolQuery,
    getConnection,
    get failNextCommit() { return failNextCommit; },
    set failNextCommit(value) { failNextCommit = Boolean(value); }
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
  let resolveJson;
  const jsonDone = new Promise((resolve) => { resolveJson = resolve; });
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    headersSent: false,
    jsonDone,
    set(name, value) { this.headers[name] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(payload) {
      this.body = payload;
      this.headersSent = true;
      resolveJson();
      return this;
    },
    on(event, listener) { listeners[event] = listener; },
    emitClose() { if (listeners.close) listeners.close(); }
  };
}

async function run(middleware, request, respond) {
  const response = makeResponse();
  let nextCalled = false;
  let nextError;
  await middleware(request, response, (error) => {
    nextCalled = true;
    if (error) {
      nextError = error;
      response.status(500).json({ error: 'Erreur interne.' });
      return;
    }
    if (respond) respond(response, request);
  });
  if (respond || !nextCalled) await response.jsonDone;
  await tick();
  return { response, nextCalled, nextError };
}

const created = (response) => response.status(201).json({ client: { id: 101, nom: 'Client A' } });

describe('Idempotence transactionnelle des créations hors ligne', () => {
  let pool;
  let middleware;

  beforeEach(() => {
    pool = createFakePool();
    middleware = loadMiddleware(pool)('clients');
  });

  test('sans Idempotency-Key, le comportement reste inchangé et aucune connexion n’est ouverte', async () => {
    const outcome = await run(middleware, makeRequest({ key: undefined }), created);
    assert.equal(outcome.nextCalled, true);
    assert.equal(outcome.response.statusCode, 201);
    assert.equal(pool.queries.length, 0);
  });

  test('une clé trop courte ou trop longue est refusée avant toute connexion', async () => {
    for (const key of ['abc', 'x'.repeat(101)]) {
      const outcome = await run(middleware, makeRequest({ key }), created);
      assert.equal(outcome.nextCalled, false);
      assert.equal(outcome.response.statusCode, 400);
    }
    assert.equal(pool.queries.length, 0);
  });

  test('la réservation, la réponse et la transaction métier sont validées ensemble', async () => {
    const outcome = await run(middleware, makeRequest({ key: 'cle-unique-0001' }), (response, request) => {
      assert.ok(request.idempotencyConnection, 'la route doit recevoir la connexion transactionnelle');
      request.idempotencyConnection.query('INSERT INTO clients (user_id, nom) VALUES (?, ?)', [5, 'Client A'])
        .then(() => response.status(201).json({ client: { id: 101, nom: 'Client A' } }));
    });
    assert.equal(outcome.response.statusCode, 201);
    assert.equal(pool.rows.length, 1);
    assert.equal(pool.rows[0].statut, 'terminee');
    assert.deepEqual(JSON.parse(pool.rows[0].response_body), { client: { id: 101, nom: 'Client A' } });
    assert.deepEqual(pool.clients, [{ user_id: 5, nom: 'Client A' }]);
  });

  test('un échec de COMMIT ne renvoie jamais 201 et annule le reçu ainsi que la création métier', async () => {
    pool.failNextCommit = true;
    const outcome = await run(middleware, makeRequest({ key: 'cle-unique-commit-fail' }), (response, request) => {
      request.idempotencyConnection.query(
        'INSERT INTO clients (user_id, nom) VALUES (?, ?)', [5, 'Client commit refusé']
      ).then(() => response.status(201).json({ client: { id: 112, nom: 'Client commit refusé' } }));
    });

    assert.equal(outcome.response.statusCode, 500);
    assert.equal(pool.rows.length, 0, 'le reçu ne doit pas être conservé si COMMIT échoue');
    assert.equal(pool.clients.length, 0, 'la création métier ne doit pas être conservée si COMMIT échoue');
    assert.equal(pool.connections[0].rolledBack, true);
    assert.equal(pool.connections[0].released, true);
  });

  test('les effets annexes ne sont déclenchés qu’après le commit de la transaction', async () => {
    const order = [];
    const outcome = await run(middleware, makeRequest({ key: 'cle-unique-after-commit' }), (response, request) => {
      request.idempotencyAfterCommit(() => {
        order.push(pool.rows[0]?.statut === 'terminee' ? 'committed' : 'not-committed');
      });
      response.status(201).json({ client: { id: 111 } });
    });
    assert.equal(outcome.response.statusCode, 201);
    assert.deepEqual(order, ['committed']);
  });

  test('un renvoi identique rejoue la réponse sans relancer la création métier', async () => {
    await run(middleware, makeRequest({ key: 'cle-unique-0002' }), (response, request) => {
      request.idempotencyConnection.query('INSERT INTO clients (user_id, nom) VALUES (?, ?)', [5, 'Client A'])
        .then(() => response.status(201).json({ client: { id: 101, nom: 'Client A' } }));
    });
    let handlerRuns = 0;
    const replay = await run(middleware, makeRequest({ key: 'cle-unique-0002' }), () => { handlerRuns++; });
    assert.equal(replay.nextCalled, false);
    assert.equal(handlerRuns, 0);
    assert.equal(replay.response.statusCode, 201);
    assert.deepEqual(replay.response.body, { client: { id: 101, nom: 'Client A' } });
    assert.equal(replay.response.headers['Idempotent-Replay'], 'true');
    assert.equal(pool.rows.length, 1);
    assert.equal(pool.clients.length, 1);
  });

  test('la même clé avec un corps différent est refusée (409)', async () => {
    await run(middleware, makeRequest({ key: 'cle-unique-0003', body: { nom: 'Client A' } }), created);
    const conflict = await run(middleware, makeRequest({ key: 'cle-unique-0003', body: { nom: 'Client B' } }), created);
    assert.equal(conflict.nextCalled, false);
    assert.equal(conflict.response.statusCode, 409);
    assert.equal(conflict.response.body.code, 'IDEMPOTENCY_KEY_CONFLIT_REQUETE');
  });

  test('une erreur de validation (400) annule le reçu et les écritures de la transaction', async () => {
    const rejected = await run(middleware, makeRequest({ key: 'cle-unique-0004', body: { nom: '' } }), (response, request) => {
      request.idempotencyConnection.query('INSERT INTO clients (user_id, nom) VALUES (?, ?)', [5, 'NE DOIT PAS RESTER'])
        .then(() => response.status(400).json({ error: 'Le nom du client est obligatoire.' }));
    });
    assert.equal(rejected.response.statusCode, 400);
    assert.equal(pool.rows.length, 0);
    assert.equal(pool.clients.length, 0);
  });

  test('un arrêt brutal avant la réponse annule le reçu ET la création métier ; le renvoi peut créer une seule fois', async () => {
    const request = makeRequest({ key: 'cle-unique-crash-01' });
    const pendingResponse = makeResponse();
    let simulatedCrash;
    await middleware(request, pendingResponse, () => {
      simulatedCrash = (async () => {
        await request.idempotencyConnection.query(
          'INSERT INTO clients (user_id, nom) VALUES (?, ?)', [5, 'Client après crash']
        );
        // Simule la fermeture de la connexion MySQL lors de l'arrêt du worker,
        // avant UPDATE du reçu et COMMIT.
        await request.idempotencyConnection.rollback();
        request.idempotencyConnection.release();
      })();
    });
    await simulatedCrash;

    assert.equal(pool.rows.length, 0, 'le reçu non finalisé ne doit pas être commité');
    assert.equal(pool.clients.length, 0, 'la création métier non finalisée doit être annulée');

    const retry = await run(middleware, makeRequest({ key: 'cle-unique-crash-01' }), (response, retryRequest) => {
      retryRequest.idempotencyConnection.query(
        'INSERT INTO clients (user_id, nom) VALUES (?, ?)', [5, 'Client après reprise']
      ).then(() => response.status(201).json({ client: { id: 202, nom: 'Client après reprise' } }));
    });
    assert.equal(retry.response.statusCode, 201);
    assert.equal(pool.rows.length, 1);
    assert.equal(pool.clients.length, 1);
    assert.equal(pool.clients[0].nom, 'Client après reprise');
  });

  test('une réservation ancienne laissée par l’ancienne version n’est jamais rejouée aveuglément', async () => {
    pool.rows.push({
      user_id: 5, scope: 'clients', idempotency_key: 'cle-ancienne-0001',
      request_hash: crypto.createHash('sha256')
        .update(JSON.stringify({ method: 'POST', path: '/api/clients/', body: { nom: 'Client A' } })).digest('hex'),
      statut: 'en_cours', response_status: null, response_body: null,
      createdAt: Date.now() - 5 * 60 * 1000
    });
    const outcome = await run(middleware, makeRequest({ key: 'cle-ancienne-0001' }), created);
    assert.equal(outcome.nextCalled, false);
    assert.equal(outcome.response.statusCode, 409);
    assert.equal(outcome.response.body.code, 'IDEMPOTENCY_ETAT_INDETERMINE');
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

  test('une portée différente (produits/dépenses) isole les reçus de la même clé', async () => {
    await run(middleware, makeRequest({ key: 'cle-unique-0009' }), created);
    const productsMiddleware = loadMiddleware(pool)('produits');
    let handlerRuns = 0;
    const otherScope = await run(productsMiddleware, makeRequest({ key: 'cle-unique-0009' }), (response) => {
      handlerRuns++;
      response.status(201).json({ produit: { id: 7 } });
    });
    assert.equal(handlerRuns, 1);
    assert.equal(otherScope.response.statusCode, 201);
  });

  test('quand le corps d’un reçu ancien a été purgé, la clé reste réservée contre les doublons', async () => {
    await run(middleware, makeRequest({ key: 'cle-unique-0010' }), created);
    pool.rows[0].response_body = null;
    const retry = await run(middleware, makeRequest({ key: 'cle-unique-0010' }), created);
    assert.equal(retry.nextCalled, false);
    assert.equal(retry.response.statusCode, 409);
    assert.equal(retry.response.body.code, 'IDEMPOTENCY_REPONSE_EXPIREE');
    assert.equal(pool.rows.length, 1);
  });
});
