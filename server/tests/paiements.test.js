const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const request = require('supertest');
const { app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment } = require('./setup');

// Ces tests couvrent la logique interne des paiements (idempotence, vérification du
// montant, expiration) sans appeler les vraies API Wave/PayDunya (non joignables en test).
// La vérification de signature/hash est couverte séparément (tests unitaires purs, sans DB).
describe("Idempotence facture — contenu de la clé", () => {
  let userId;
  let token;
  let clientId;

  before(async () => {
    await setupTestDatabase();
    const inscription = await request(app)
      .post('/api/auth/register')
      .send({
        nom: 'Testeur Conflit Idempotence',
        email: emailDeTest('payment-payload'),
        password: 'motdepasse123',
        acceptTerms: true
      });
    userId = inscription.body.user.id;
    token = inscription.body.token;

    const client = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${token}`)
      .send({ nom: 'Client Conflit Idempotence' });
    assert.equal(client.status, 201, client.text);
    clientId = client.body.client.id;
  });

  after(async () => {
    await nettoyerUtilisateur(userId);
  });

  const creerFacture = async designation => {
    const devis = await request(app)
      .post('/api/factures')
      .set('Authorization', `Bearer ${token}`)
      .send({
        client_id: clientId,
        type: 'devis',
        lignes: [{ designation, quantite: 1, prix_unitaire: 1000, tva: 0 }]
      });
    assert.equal(devis.status, 201, devis.text);

    const conversion = await request(app)
      .post(`/api/factures/${devis.body.facture.id}/transformer-en-facture`)
      .set('Authorization', `Bearer ${token}`);
    assert.ok([200, 201].includes(conversion.status), conversion.text);
    return conversion.body.facture.id;
  };

  test('la même clé est refusée si le montant, la méthode ou la référence changent', async () => {
    const scenarios = [
      {
        champ: 'montant',
        original: { montant: 250, methode: 'virement', reference: 'REF-MONTANT' },
        modifie: { montant: 300, methode: 'virement', reference: 'REF-MONTANT' }
      },
      {
        champ: 'méthode',
        original: { montant: 250, methode: 'virement', reference: 'REF-METHODE' },
        modifie: { montant: 250, methode: 'especes', reference: 'REF-METHODE' }
      },
      {
        champ: 'référence',
        original: { montant: 250, methode: 'virement' },
        modifie: { montant: 250, methode: 'virement', reference: 'REF-AJOUTEE' }
      }
    ];

    for (const [index, scenario] of scenarios.entries()) {
      const factureId = await creerFacture(`Conflit idempotence ${scenario.champ}`);
      const key = `idem-payload-${Date.now()}-${index}`;

      const creation = await request(app)
        .post(`/api/factures/${factureId}/paiements`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', key)
        .send(scenario.original);
      assert.equal(creation.status, 201, creation.text);

      const conflit = await request(app)
        .post(`/api/factures/${factureId}/paiements`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', key)
        .send(scenario.modifie);
      assert.equal(conflit.status, 409, conflit.text);
      assert.equal(conflit.body.code, 'IDEMPOTENCY_KEY_CONFLIT_REQUETE');

      const [payments] = await pool.query(
        'SELECT montant, methode, reference FROM paiements WHERE user_id = ? AND facture_id = ? AND idempotency_key = ?',
        [userId, factureId, key]
      );
      assert.equal(payments.length, 1, 'le conflit ne doit créer aucun second règlement');
      assert.equal(Number(payments[0].montant), scenario.original.montant);
      assert.equal(payments[0].methode, scenario.original.methode);
      assert.equal(payments[0].reference ?? null, scenario.original.reference ?? null);

      const [[facture]] = await pool.query(
        'SELECT montant_paye FROM factures WHERE id = ? AND user_id = ?',
        [factureId, userId]
      );
      assert.equal(Number(facture.montant_paye), scenario.original.montant);
    }
  });

  test('deux requêtes concurrentes sur la même facture avec des contenus différents donnent 201 et 409', async () => {
    const factureId = await creerFacture('Conflit idempotence concurrent');
    const key = `idem-payload-race-${Date.now()}`;
    const [a, b] = await Promise.all([
      request(app)
        .post(`/api/factures/${factureId}/paiements`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', key)
        .send({ montant: 250, methode: 'virement', reference: 'RACE-A' }),
      request(app)
        .post(`/api/factures/${factureId}/paiements`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', key)
        .send({ montant: 300, methode: 'virement', reference: 'RACE-B' })
    ]);

    assert.deepEqual(
      [a.status, b.status].sort((left, right) => left - right),
      [201, 409]
    );
    const conflit = [a, b].find(response => response.status === 409);
    assert.equal(conflit.body.code, 'IDEMPOTENCY_KEY_CONFLIT_REQUETE');

    const [payments] = await pool.query(
      'SELECT montant FROM paiements WHERE user_id = ? AND facture_id = ? AND idempotency_key = ?',
      [userId, factureId, key]
    );
    assert.equal(payments.length, 1);
    const [[facture]] = await pool.query(
      'SELECT montant_paye FROM factures WHERE id = ? AND user_id = ?',
      [factureId, userId]
    );
    assert.equal(Number(facture.montant_paye), Number(payments[0].montant));
  });

  test('une même clé en concurrence sur deux factures reste refusée sur la facture perdante', async () => {
    const premiereFacture = await creerFacture('Conflit clé multi-facture A');
    const secondeFacture = await creerFacture('Conflit clé multi-facture B');
    const key = `idem-cross-invoice-race-${Date.now()}`;

    const [a, b] = await Promise.all([
      request(app)
        .post(`/api/factures/${premiereFacture}/paiements`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', key)
        .send({ montant: 200, methode: 'virement' }),
      request(app)
        .post(`/api/factures/${secondeFacture}/paiements`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', key)
        .send({ montant: 200, methode: 'virement' })
    ]);

    assert.deepEqual(
      [a.status, b.status].sort((left, right) => left - right),
      [201, 409]
    );
    const conflit = [a, b].find(response => response.status === 409);
    assert.equal(conflit.body.code, 'IDEMPOTENCY_KEY_REUTILISEE');

    const [payments] = await pool.query(
      'SELECT facture_id FROM paiements WHERE user_id = ? AND idempotency_key = ?',
      [userId, key]
    );
    assert.equal(payments.length, 1, 'une seule des deux factures doit recevoir ce règlement');
    const [[factures]] = await pool.query(
      'SELECT COUNT(*) AS n, SUM(montant_paye) AS total_paye FROM factures WHERE user_id = ? AND id IN (?, ?)',
      [userId, premiereFacture, secondeFacture]
    );
    assert.equal(Number(factures.n), 2);
    assert.equal(Number(factures.total_paye), 200);
  });
});

describe("Paiements d'abonnement", () => {
  let userId, token, paiementId;

  before(async () => {
    await setupTestDatabase();
    const inscription = await request(app)
      .post('/api/auth/register')
      .send({ nom: 'Utilisateur Paiement', email: emailDeTest('pay'), password: 'motdepasse123' , acceptTerms: true});
    userId = inscription.body.user.id;
    token = inscription.body.token;
  });

  after(async () => {
    await nettoyerUtilisateur(userId);
  });

  test('les tarifs et les conditions de paiement sont explicites côté serveur', async () => {
    const res = await request(app)
      .get('/api/abonnement/moyens-disponibles')
      .set('Authorization', `Bearer ${token}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.wave, false, 'un checkout ponctuel ne doit pas être présenté comme un renouvellement automatique');
    assert.equal(res.body.paydunya, false, 'le checkout ponctuel ne doit pas être présenté comme un renouvellement automatique');
    assert.deepEqual(res.body.tarifs, {}, 'les anciens montants ponctuels ne sont pas des prix mensuels approuvés');
    assert.deepEqual(res.body.facturation, {
      mode: 'mensuel_renouvellement_automatique_en_preparation',
      renouvellement_automatique: true,
      expiration_automatique: false,
      acces_jusqua_changement_manuel: false,
      activation: 'apres_confirmation',
      disponible: false
    });
  });

  test('un renouvellement mensuel non pris en charge est bloqué sans créer de paiement ponctuel', async () => {
    for (const plan of ['starter', 'pro', 'entreprise']) {
      const before = await pool.query(
        'SELECT COUNT(*) AS n FROM abonnement_paiements WHERE user_id = ?',
        [userId]
      );
      const res = await request(app)
        .post('/api/abonnement/payer')
        .set('Authorization', `Bearer ${token}`)
        .send({ plan, fournisseur: 'wave' });

      assert.equal(res.status, 503);
      assert.equal(res.body.code, 'PAIEMENT_RECURRENT_NON_CONFIGURE');
      const after = await pool.query(
        'SELECT COUNT(*) AS n FROM abonnement_paiements WHERE user_id = ?',
        [userId]
      );
      assert.equal(Number(after[0][0].n), Number(before[0][0].n),
        'aucune ligne de paiement ponctuel ne doit être créée tant que le mandat récurrent est indisponible');
    }
  });

  test('un plan invalide est refusé avant toute création de session', async () => {
    const res = await request(app)
      .post('/api/abonnement/payer')
      .set('Authorization', `Bearer ${token}`)
      .send({ plan: 'plan-qui-nexiste-pas', fournisseur: 'wave' });
    assert.equal(res.status, 400);
  });

  test('un utilisateur ne peut pas s’attribuer directement un plan payant via /auth/plan', async () => {
    await pool.query("UPDATE users SET plan = 'gratuit' WHERE id = ?", [userId]);

    for (const plan of ['starter', 'pro', 'entreprise']) {
      const res = await request(app)
        .put('/api/auth/plan')
        .set('Authorization', `Bearer ${token}`)
        .send({ plan });

      assert.equal(res.status, 403, `le plan ${plan} doit exiger un paiement confirmé`);
      assert.equal(res.body.code, 'PAIEMENT_REQUIS');
    }

    const [[user]] = await pool.query('SELECT plan FROM users WHERE id = ?', [userId]);
    assert.equal(user.plan, 'gratuit', 'un appel direct ne doit jamais débloquer une formule payante');
  });

  test("le statut d'un paiement inexistant renvoie 404", async () => {
    const res = await request(app)
      .get('/api/abonnement/statut/reference-inexistante')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(res.status, 404);
  });

  test('un webhook Wave ne confirme jamais une référence appartenant à PayDunya', async () => {
    const reference = 'collision-wave-paydunya-' + Date.now();
    const [insert] = await pool.query(
      `INSERT INTO abonnement_paiements (user_id, plan, montant, devise, fournisseur, reference, internal_reference, statut)
       VALUES (?, 'pro', 15000, 'XOF', 'paydunya', ?, ?, 'en_attente')`,
      [userId, reference, 'internal-' + reference]
    );

    const secretOriginal = process.env.WAVE_SIGNING_SECRET;
    const secret = 'secret-wave-provider-scope-test';
    process.env.WAVE_SIGNING_SECRET = secret;
    const event = {
      id: 'evt-provider-scope-' + Date.now(),
      type: 'checkout.session.completed',
      data: {
        id: reference,
        amount: '15000',
        currency: 'XOF',
        payment_status: 'succeeded',
        checkout_status: 'complete'
      }
    };
    const rawBody = JSON.stringify(event);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = crypto.createHmac('sha256', secret).update(timestamp + rawBody).digest('hex');

    try {
      const response = await request(app)
        .post('/api/abonnement/webhook/wave')
        .set('Content-Type', 'application/json')
        .set('Wave-Signature', 't=' + timestamp + ',v1=' + signature)
        .send(rawBody);

      assert.equal(response.status, 200, response.text);
      const [[payment]] = await pool.query(
        'SELECT statut, fournisseur FROM abonnement_paiements WHERE id = ?',
        [insert.insertId]
      );
      assert.equal(payment.fournisseur, 'paydunya');
      assert.equal(payment.statut, 'en_attente', 'un callback Wave ne doit pas solder un paiement PayDunya');
    } finally {
      if (secretOriginal === undefined) delete process.env.WAVE_SIGNING_SECRET;
      else process.env.WAVE_SIGNING_SECRET = secretOriginal;
    }
  });

  test('un webhook Wave authentifié place le paiement en rapprochement sans activer le forfait', async () => {
    const reference = 'wave-success-official-' + Date.now();
    const [insert] = await pool.query(
      `INSERT INTO abonnement_paiements (user_id, plan, montant, devise, fournisseur, reference, internal_reference, statut)
       VALUES (?, 'pro', 15000, 'XOF', 'wave', ?, ?, 'en_attente')`,
      [userId, reference, 'internal-' + reference]
    );
    const [[userBefore]] = await pool.query('SELECT plan FROM users WHERE id = ?', [userId]);
    const secretOriginal = process.env.WAVE_SIGNING_SECRET;
    const secret = 'secret-wave-official-event-test';
    process.env.WAVE_SIGNING_SECRET = secret;
    const event = {
      id: 'evt-wave-official-' + Date.now(),
      type: 'checkout.session.completed',
      data: {
        id: reference,
        amount: '15000',
        currency: 'XOF',
        payment_status: 'succeeded',
        checkout_status: 'complete'
      }
    };
    const rawBody = JSON.stringify(event);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = crypto.createHmac('sha256', secret).update(timestamp + rawBody).digest('hex');

    try {
      const response = await request(app)
        .post('/api/abonnement/webhook/wave')
        .set('Content-Type', 'application/json')
        .set('Wave-Signature', 't=' + timestamp + ',v1=' + signature)
        .send(rawBody);

      assert.equal(response.status, 200, response.text);
      const [[payment]] = await pool.query('SELECT statut FROM abonnement_paiements WHERE id = ?', [insert.insertId]);
      const [[userAfter]] = await pool.query('SELECT plan FROM users WHERE id = ?', [userId]);
      assert.equal(payment.statut, 'a_rapprocher');
      assert.equal(userAfter.plan, userBefore.plan, 'le webhook ne doit pas activer le plan sans période SaaS');
    } finally {
      await pool.query('UPDATE users SET plan = ? WHERE id = ?', [userBefore.plan, userId]);
      if (secretOriginal === undefined) delete process.env.WAVE_SIGNING_SECRET;
      else process.env.WAVE_SIGNING_SECRET = secretOriginal;
    }
  });

  test('un échec intermédiaire Wave laisse la session en attente pour une éventuelle nouvelle tentative', async () => {
    const reference = 'wave-retryable-failure-' + Date.now();
    const [insert] = await pool.query(
      `INSERT INTO abonnement_paiements (user_id, plan, montant, devise, fournisseur, reference, internal_reference, statut)
       VALUES (?, 'pro', 15000, 'XOF', 'wave', ?, ?, 'en_attente')`,
      [userId, reference, 'internal-' + reference]
    );
    const secretOriginal = process.env.WAVE_SIGNING_SECRET;
    const secret = 'secret-wave-retryable-failure-test';
    process.env.WAVE_SIGNING_SECRET = secret;
    const event = {
      id: 'evt-wave-failed-' + Date.now(),
      type: 'checkout.session.payment_failed',
      data: {
        id: reference,
        payment_status: 'failed',
        checkout_status: 'failed',
        last_payment_error: { code: 'insufficient-funds', message: 'Insufficient balance' }
      }
    };
    const rawBody = JSON.stringify(event);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = crypto.createHmac('sha256', secret).update(timestamp + rawBody).digest('hex');

    try {
      const response = await request(app)
        .post('/api/abonnement/webhook/wave')
        .set('Content-Type', 'application/json')
        .set('Wave-Signature', 't=' + timestamp + ',v1=' + signature)
        .send(rawBody);

      assert.equal(response.status, 200, response.text);
      const [[payment]] = await pool.query('SELECT statut FROM abonnement_paiements WHERE id = ?', [insert.insertId]);
      assert.equal(payment.statut, 'en_attente');
    } finally {
      if (secretOriginal === undefined) delete process.env.WAVE_SIGNING_SECRET;
      else process.env.WAVE_SIGNING_SECRET = secretOriginal;
    }
  });

  test('le statut de secours Wave conserve la confirmation en rapprochement sans activer le forfait', async () => {
    const reference = 'wave-status-checkout-' + Date.now();
    const internalReference = 'internal-' + reference;
    const [insert] = await pool.query(
      `INSERT INTO abonnement_paiements (user_id, plan, montant, devise, fournisseur, reference, internal_reference, statut)
       VALUES (?, 'pro', 15000, 'XOF', 'wave', ?, ?, 'en_attente')`,
      [userId, reference, internalReference]
    );
    const [[userBefore]] = await pool.query('SELECT plan FROM users WHERE id = ?', [userId]);
    const originalFetch = global.fetch;
    const keyOriginal = process.env.WAVE_API_KEY;
    const secretOriginal = process.env.WAVE_SIGNING_SECRET;
    process.env.WAVE_API_KEY = 'wave-test-api-key';
    process.env.WAVE_SIGNING_SECRET = 'wave-test-signing-secret';
    let providerCalls = 0;
    global.fetch = async url => {
      providerCalls += 1;
      assert.equal(url, 'https://api.wave.com/v1/checkout/sessions/' + reference);
      return {
        ok: true,
        json: async () => ({
          id: reference,
          amount: '15000',
          currency: 'XOF',
          payment_status: 'succeeded',
          checkout_status: 'complete'
        })
      };
    };

    try {
      const response = await request(app)
        .get('/api/abonnement/statut/' + internalReference)
        .set('Authorization', 'Bearer ' + token);

      assert.equal(response.status, 200, response.text);
      assert.equal(response.body.statut, 'a_rapprocher');
      assert.equal(providerCalls, 1);
      const [[payment]] = await pool.query('SELECT statut FROM abonnement_paiements WHERE id = ?', [insert.insertId]);
      const [[userAfter]] = await pool.query('SELECT plan FROM users WHERE id = ?', [userId]);
      assert.equal(payment.statut, 'a_rapprocher');
      assert.equal(userAfter.plan, userBefore.plan, 'le webhook ne doit pas activer le plan sans période SaaS');
    } finally {
      await pool.query('UPDATE users SET plan = ? WHERE id = ?', [userBefore.plan, userId]);
      global.fetch = originalFetch;
      if (keyOriginal === undefined) delete process.env.WAVE_API_KEY;
      else process.env.WAVE_API_KEY = keyOriginal;
      if (secretOriginal === undefined) delete process.env.WAVE_SIGNING_SECRET;
      else process.env.WAVE_SIGNING_SECRET = secretOriginal;
    }
  });

  test('le statut de secours PayDunya réconcilie une facture annulée avec l’API officielle', async () => {
    const reference = 'paydunya-status-cancelled-' + Date.now();
    const internalReference = 'internal-' + reference;
    const [insert] = await pool.query(
      `INSERT INTO abonnement_paiements (user_id, plan, montant, devise, fournisseur, reference, internal_reference, statut)
       VALUES (?, 'pro', 15000, 'XOF', 'paydunya', ?, ?, 'en_attente')`,
      [userId, reference, internalReference]
    );
    const originals = {
      master: process.env.PAYDUNYA_MASTER_KEY,
      private: process.env.PAYDUNYA_PRIVATE_KEY,
      token: process.env.PAYDUNYA_TOKEN,
      mode: process.env.PAYDUNYA_MODE,
      fetch: global.fetch
    };
    process.env.PAYDUNYA_MASTER_KEY = 'test-master-key-status';
    process.env.PAYDUNYA_PRIVATE_KEY = 'test-private-key-status';
    process.env.PAYDUNYA_TOKEN = 'test-token-status';
    process.env.PAYDUNYA_MODE = 'sandbox';
    let providerCalls = 0;
    global.fetch = async url => {
      providerCalls += 1;
      assert.equal(url, 'https://app.paydunya.com/sandbox-api/v1/checkout-invoice/confirm/' + encodeURIComponent(reference));
      return { ok: true, json: async () => ({ response_code: '00', status: 'cancelled' }) };
    };

    try {
      const response = await request(app)
        .get('/api/abonnement/statut/' + internalReference)
        .set('Authorization', 'Bearer ' + token);

      assert.equal(response.status, 200, response.text);
      assert.equal(response.body.statut, 'echouee');
      assert.equal(providerCalls, 1);
      const [[payment]] = await pool.query('SELECT statut FROM abonnement_paiements WHERE id = ?', [insert.insertId]);
      assert.equal(payment.statut, 'echouee');
    } finally {
      global.fetch = originals.fetch;
      for (const [key, value] of [
        ['PAYDUNYA_MASTER_KEY', originals.master],
        ['PAYDUNYA_PRIVATE_KEY', originals.private],
        ['PAYDUNYA_TOKEN', originals.token],
        ['PAYDUNYA_MODE', originals.mode]
      ]) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  test('un IPN PayDunya avec statut annulé ne marque echouee qu’après confirmation serveur-à-serveur', async () => {
    const reference = 'paydunya-cancel-confirmed-' + Date.now();
    const [insert] = await pool.query(
      `INSERT INTO abonnement_paiements (user_id, plan, montant, devise, fournisseur, reference, internal_reference, statut)
       VALUES (?, 'pro', 15000, 'XOF', 'paydunya', ?, ?, 'en_attente')`,
      [userId, reference, 'internal-' + reference]
    );
    const masterKeyOriginal = process.env.PAYDUNYA_MASTER_KEY;
    const originalFetch = global.fetch;
    const masterKey = 'master-key-terminal-status-test';
    process.env.PAYDUNYA_MASTER_KEY = masterKey;
    let providerCalls = 0;
    global.fetch = async url => {
      providerCalls += 1;
      assert.equal(url, 'https://app.paydunya.com/sandbox-api/v1/checkout-invoice/confirm/' + encodeURIComponent(reference));
      return {
        ok: true,
        json: async () => ({ response_code: '00', status: 'cancelled' })
      };
    };
    const hash = crypto.createHash('sha512').update(masterKey).digest('hex');

    try {
      // L'IPN peut annoncer "completed" même si son contenu est falsifiable :
      // la réponse serveur-à-serveur "cancelled" doit toujours gagner.
      const response = await request(app)
        .post('/api/abonnement/webhook/paydunya')
        .send({ data: { status: 'completed', hash, invoice: { token: reference } } });

      assert.equal(response.status, 200, response.text);
      assert.equal(providerCalls, 1);
      const [[payment]] = await pool.query('SELECT statut FROM abonnement_paiements WHERE id = ?', [insert.insertId]);
      const [[user]] = await pool.query('SELECT plan FROM users WHERE id = ?', [userId]);
      assert.equal(payment.statut, 'echouee');
      assert.equal(user.plan, 'gratuit');
    } finally {
      global.fetch = originalFetch;
      if (masterKeyOriginal === undefined) delete process.env.PAYDUNYA_MASTER_KEY;
      else process.env.PAYDUNYA_MASTER_KEY = masterKeyOriginal;
    }
  });

  test('un IPN PayDunya payé est conservé en rapprochement sans activer le forfait', async () => {
    const reference = 'paydunya-success-quarantine-' + Date.now();
    const [insert] = await pool.query(
      `INSERT INTO abonnement_paiements (user_id, plan, montant, devise, fournisseur, reference, internal_reference, statut)
       VALUES (?, 'pro', 15000, 'XOF', 'paydunya', ?, ?, 'en_attente')`,
      [userId, reference, 'internal-' + reference]
    );
    const originals = {
      master: process.env.PAYDUNYA_MASTER_KEY,
      private: process.env.PAYDUNYA_PRIVATE_KEY,
      token: process.env.PAYDUNYA_TOKEN,
      mode: process.env.PAYDUNYA_MODE,
      fetch: global.fetch
    };
    const masterKey = 'master-key-success-quarantine-test';
    process.env.PAYDUNYA_MASTER_KEY = masterKey;
    process.env.PAYDUNYA_PRIVATE_KEY = 'private-key-success-quarantine-test';
    process.env.PAYDUNYA_TOKEN = 'token-success-quarantine-test';
    process.env.PAYDUNYA_MODE = 'sandbox';
    const [[userBefore]] = await pool.query('SELECT plan FROM users WHERE id = ?', [userId]);
    let providerCalls = 0;
    global.fetch = async url => {
      providerCalls += 1;
      assert.equal(
        url,
        'https://app.paydunya.com/sandbox-api/v1/checkout-invoice/confirm/' + encodeURIComponent(reference)
      );
      return {
        ok: true,
        json: async () => ({
          response_code: '00',
          status: 'completed',
          invoice: { total_amount: 15000 }
        })
      };
    };
    const hash = crypto.createHash('sha512').update(masterKey).digest('hex');

    try {
      const response = await request(app)
        .post('/api/abonnement/webhook/paydunya')
        .send({ data: { status: 'completed', hash, invoice: { token: reference } } });

      assert.equal(response.status, 200, response.text);
      assert.equal(providerCalls, 1, 'la confirmation doit être vérifiée auprès de PayDunya');
      const [[payment]] = await pool.query(
        'SELECT statut, paid_at FROM abonnement_paiements WHERE id = ?',
        [insert.insertId]
      );
      const [[userAfter]] = await pool.query('SELECT plan FROM users WHERE id = ?', [userId]);
      assert.equal(payment.statut, 'a_rapprocher');
      assert.ok(payment.paid_at, 'la réception confirmée doit être horodatée');
      assert.equal(userAfter.plan, userBefore.plan, 'un IPN PayDunya ne doit pas activer users.plan');
    } finally {
      global.fetch = originals.fetch;
      for (const [key, value] of [
        ['PAYDUNYA_MASTER_KEY', originals.master],
        ['PAYDUNYA_PRIVATE_KEY', originals.private],
        ['PAYDUNYA_TOKEN', originals.token],
        ['PAYDUNYA_MODE', originals.mode]
      ]) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  test('un IPN PayDunya ne confirme jamais une référence appartenant à Wave', async () => {
    const reference = 'collision-paydunya-wave-' + Date.now();
    const [insert] = await pool.query(
      `INSERT INTO abonnement_paiements (user_id, plan, montant, devise, fournisseur, reference, internal_reference, statut)
       VALUES (?, 'pro', 15000, 'XOF', 'wave', ?, ?, 'en_attente')`,
      [userId, reference, 'internal-' + reference]
    );

    const masterKeyOriginal = process.env.PAYDUNYA_MASTER_KEY;
    const originalFetch = global.fetch;
    const masterKey = 'master-key-provider-scope-test';
    let providerCalls = 0;
    process.env.PAYDUNYA_MASTER_KEY = masterKey;
    global.fetch = async () => {
      providerCalls += 1;
      return {
        ok: true,
        json: async () => ({
          response_code: '00',
          status: 'completed',
          invoice: { total_amount: 15000 }
        })
      };
    };
    const hash = crypto.createHash('sha512').update(masterKey).digest('hex');

    try {
      const response = await request(app)
        .post('/api/abonnement/webhook/paydunya')
        .send({ data: { status: 'completed', hash, invoice: { token: reference } } });

      assert.equal(response.status, 200, response.text);
      assert.equal(providerCalls, 0, 'aucune confirmation externe ne doit être faite pour une référence d’un autre fournisseur');
      const [[payment]] = await pool.query(
        'SELECT statut, fournisseur FROM abonnement_paiements WHERE id = ?',
        [insert.insertId]
      );
      assert.equal(payment.fournisseur, 'wave');
      assert.equal(payment.statut, 'en_attente', 'un IPN PayDunya ne doit pas solder un paiement Wave');
    } finally {
      global.fetch = originalFetch;
      if (masterKeyOriginal === undefined) delete process.env.PAYDUNYA_MASTER_KEY;
      else process.env.PAYDUNYA_MASTER_KEY = masterKeyOriginal;
    }
  });
  test("confirmerPaiement est idempotent : deux confirmations simultanées ne créent qu'un rapprochement", async () => {
    const reference = `test-idem-${Date.now()}`;
    const [insert] = await pool.query(
      `INSERT INTO abonnement_paiements (user_id, plan, montant, devise, fournisseur, reference, internal_reference, statut)
       VALUES (?, 'starter', 5000, 'XOF', 'wave', ?, ?, 'en_attente')`,
      [userId, reference, reference]
    );
    paiementId = insert.insertId;

    const { confirmerPaiementPourTests } = require('../routes/abonnement');
    const [[avant]] = await pool.query('SELECT * FROM abonnement_paiements WHERE id = ?', [paiementId]);

    // Deux callbacks identiques ne créent qu'un seul état de rapprochement et un seul audit.
    const results = await Promise.all([
      confirmerPaiementPourTests(avant, 5000),
      confirmerPaiementPourTests(avant, 5000)
    ]);
    assert.equal(results.filter(Boolean).length, 1);

    const [[apres]] = await pool.query('SELECT statut FROM abonnement_paiements WHERE id = ?', [paiementId]);
    assert.equal(apres.statut, 'a_rapprocher');

    const [[utilisateur]] = await pool.query('SELECT plan FROM users WHERE id = ?', [userId]);
    assert.equal(utilisateur.plan, 'gratuit', 'un paiement legacy ne débloque aucun forfait');
    const [[audit]] = await pool.query(
      "SELECT COUNT(*) AS n FROM saas_subscription_audit_events WHERE event_type = 'legacy_payment_quarantined' AND JSON_UNQUOTE(JSON_EXTRACT(details_json, '$.payment_id')) = ?",
      [String(paiementId)]
    );
    assert.equal(Number(audit.n), 1, 'un seul événement d’audit doit être écrit malgré les callbacks concurrents');
  });

  test('un montant confirmé différent du montant attendu est refusé (pas de crédit)', async () => {
    const reference = `test-montant-${Date.now()}`;
    const [insert] = await pool.query(
      `INSERT INTO abonnement_paiements (user_id, plan, montant, devise, fournisseur, reference, internal_reference, statut)
       VALUES (?, 'pro', 15000, 'XOF', 'paydunya', ?, ?, 'en_attente')`,
      [userId, reference, reference]
    );
    const { confirmerPaiementPourTests } = require('../routes/abonnement');
    const [[paiement]] = await pool.query('SELECT * FROM abonnement_paiements WHERE id = ?', [insert.insertId]);

    await confirmerPaiementPourTests(paiement, 100); // montant falsifié, très inférieur au vrai prix

    const [[apres]] = await pool.query('SELECT statut FROM abonnement_paiements WHERE id = ?', [insert.insertId]);
    assert.equal(apres.statut, 'en_attente', 'le paiement ne doit pas être crédité si le montant ne correspond pas');
  });

  test('un paiement legacy du plan déjà actif est conservé en rapprochement sans modifier le droit', async () => {
    await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [userId]);
    const reference = `test-renouvellement-${Date.now()}`;
    const [insert] = await pool.query(
      `INSERT INTO abonnement_paiements (user_id, plan, montant, devise, fournisseur, reference, internal_reference, statut)
       VALUES (?, 'pro', 15000, 'XOF', 'wave', ?, ?, 'en_attente')`,
      [userId, reference, reference]
    );
    const { confirmerPaiementPourTests } = require('../routes/abonnement');
    const [[paiement]] = await pool.query('SELECT * FROM abonnement_paiements WHERE id = ?', [insert.insertId]);

    assert.equal(await confirmerPaiementPourTests(paiement, 15000), true);
    const [[apres]] = await pool.query('SELECT statut FROM abonnement_paiements WHERE id = ?', [insert.insertId]);
    const [[utilisateur]] = await pool.query('SELECT plan FROM users WHERE id = ?', [userId]);
    assert.equal(apres.statut, 'a_rapprocher');
    assert.equal(utilisateur.plan, 'pro', 'le plan courant ne doit pas être modifié');
  });

  test('une confirmation sans montant fourni par le prestataire reste non rapprochée', async () => {
    // On repart explicitement du plan Gratuit pour vérifier qu'un montant absent ne crée aucune preuve.
    await pool.query("UPDATE users SET plan = 'gratuit' WHERE id = ?", [userId]);
    const reference = `test-montant-absent-${Date.now()}`;
    const [insert] = await pool.query(
      `INSERT INTO abonnement_paiements (user_id, plan, montant, devise, fournisseur, reference, internal_reference, statut)
       VALUES (?, 'pro', 15000, 'XOF', 'wave', ?, ?, 'en_attente')`,
      [userId, reference, reference]
    );
    const { confirmerPaiementPourTests } = require('../routes/abonnement');
    const [[paiement]] = await pool.query('SELECT * FROM abonnement_paiements WHERE id = ?', [insert.insertId]);

    const confirme = await confirmerPaiementPourTests(paiement, undefined);
    assert.equal(confirme, false);
    const [[apres]] = await pool.query('SELECT statut FROM abonnement_paiements WHERE id = ?', [insert.insertId]);
    const [[utilisateur]] = await pool.query('SELECT plan FROM users WHERE id = ?', [userId]);
    assert.equal(apres.statut, 'en_attente');
    assert.equal(utilisateur.plan, 'gratuit');
  });

  test('un callback authentifié après expiration est conservé pour rapprochement manuel sans activer de plan', async () => {
    await pool.query("UPDATE users SET plan = 'gratuit' WHERE id = ?", [userId]);
    const reference = `test-expire-callback-${Date.now()}`;
    const [insert] = await pool.query(
      `INSERT INTO abonnement_paiements (user_id, plan, montant, devise, fournisseur, reference, internal_reference, statut)
       VALUES (?, 'pro', 15000, 'XOF', 'wave', ?, ?, 'expiree')`,
      [userId, reference, reference]
    );
    const { confirmerPaiementPourTests } = require('../routes/abonnement');
    const [[paiement]] = await pool.query('SELECT * FROM abonnement_paiements WHERE id = ?', [insert.insertId]);

    assert.equal(await confirmerPaiementPourTests(paiement, 15000), true);
    const [[apres]] = await pool.query('SELECT statut FROM abonnement_paiements WHERE id = ?', [insert.insertId]);
    const [[utilisateur]] = await pool.query('SELECT plan FROM users WHERE id = ?', [userId]);
    assert.equal(apres.statut, 'a_rapprocher');
    assert.equal(utilisateur.plan, 'gratuit');
  });

  test('un paiement authentifié après 48 h est conservé pour rapprochement sans activation', async () => {
    const previousExpirationHours = process.env.PAIEMENT_EXPIRATION_HEURES;
    process.env.PAIEMENT_EXPIRATION_HEURES = '24';
    try {
      await pool.query("UPDATE users SET plan = 'gratuit' WHERE id = ?", [userId]);
      const reference = `test-stale-pending-callback-${Date.now()}`;
      const [insert] = await pool.query(
        `INSERT INTO abonnement_paiements (user_id, plan, montant, devise, fournisseur, reference, internal_reference, statut, created_at)
         VALUES (?, 'pro', 15000, 'XOF', 'wave', ?, ?, 'en_attente', DATE_SUB(NOW(), INTERVAL 48 HOUR))`,
        [userId, reference, reference]
      );
      const { confirmerPaiementPourTests } = require('../routes/abonnement');
      const [[paiement]] = await pool.query('SELECT * FROM abonnement_paiements WHERE id = ?', [insert.insertId]);

      assert.equal(await confirmerPaiementPourTests(paiement, 15000), true);
      const [[apres]] = await pool.query('SELECT statut FROM abonnement_paiements WHERE id = ?', [insert.insertId]);
      const [[utilisateur]] = await pool.query('SELECT plan FROM users WHERE id = ?', [userId]);
      assert.equal(apres.statut, 'a_rapprocher');
      assert.equal(utilisateur.plan, 'gratuit');
    } finally {
      if (previousExpirationHours === undefined) delete process.env.PAIEMENT_EXPIRATION_HEURES;
      else process.env.PAIEMENT_EXPIRATION_HEURES = previousExpirationHours;
    }
  });

  test('un paiement en_attente ancien est marqué "expiree" par la tâche planifiée', async () => {
    const reference = `test-expire-${Date.now()}`;
    const [insert] = await pool.query(
      `INSERT INTO abonnement_paiements (user_id, plan, montant, devise, fournisseur, reference, internal_reference, statut, created_at)
       VALUES (?, 'starter', 5000, 'XOF', 'wave', ?, ?, 'en_attente', DATE_SUB(NOW(), INTERVAL 48 HOUR))`,
      [userId, reference, reference]
    );
    const { expirerPaiementsAbonnementEnAttente } = require('../config/scheduler');
    await expirerPaiementsAbonnementEnAttente();

    const [[apres]] = await pool.query('SELECT statut FROM abonnement_paiements WHERE id = ?', [insert.insertId]);
    assert.equal(apres.statut, 'expiree');
  });

  test("un paiement 'payee' n'est jamais rétrogradé par la tâche d'expiration", async () => {
    const reference = `test-payee-ancien-${Date.now()}`;
    const [insert] = await pool.query(
      `INSERT INTO abonnement_paiements (user_id, plan, montant, devise, fournisseur, reference, internal_reference, statut, created_at, paid_at)
       VALUES (?, 'starter', 5000, 'XOF', 'wave', ?, ?, 'payee', DATE_SUB(NOW(), INTERVAL 48 HOUR), NOW())`,
      [userId, reference, reference]
    );
    const { expirerPaiementsAbonnementEnAttente } = require('../config/scheduler');
    await expirerPaiementsAbonnementEnAttente();

    const [[apres]] = await pool.query('SELECT statut FROM abonnement_paiements WHERE id = ?', [insert.insertId]);
    assert.equal(apres.statut, 'payee');
  });
});

describe("Paiements de facture : idempotence HTTP", () => {
  let userId, token, clientId, factureId;

  before(async () => {
    await setupTestDatabase();
    const email = emailDeTest('payfact-idem');
    const inscription = await request(app)
      .post('/api/auth/register')
      .send({ nom: 'Testeur Paiement Idempotent', email, password: 'motdepasse123' , acceptTerms: true});
    userId = inscription.body.user.id;
    token = inscription.body.token;
    const client = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${token}`)
      .send({ nom: 'Client Paiement Idempotent' });
    clientId = client.body.client.id;
    const facture = await request(app)
      .post('/api/factures')
      .set('Authorization', `Bearer ${token}`)
      .send({ client_id: clientId, type: 'devis', lignes: [{ designation: 'Service', quantite: 1, prix_unitaire: 1000, tva: 0 }] });
    // Le endpoint de paiement exige une facture : convertir le devis pour obtenir une vraie facture.
    const converted = await request(app)
      .post(`/api/factures/${facture.body.facture.id}/transformer-en-facture`)
      .set('Authorization', `Bearer ${token}`);
    assert.ok([200, 201].includes(converted.status));
    factureId = converted.body.facture.id;
  });

  after(async () => { await nettoyerUtilisateur(userId); });

  test('deux requêtes concurrentes avec la même Idempotency-Key n enregistrent qu un paiement', async () => {
    const key = `idem-${Date.now()}-payment`;
    const payload = { montant: 1000, methode: 'especes' };
    const [a, b] = await Promise.all([
      request(app).post(`/api/factures/${factureId}/paiements`).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', key).send(payload),
      request(app).post(`/api/factures/${factureId}/paiements`).set('Authorization', `Bearer ${token}`).set('Idempotency-Key', key).send(payload)
    ]);
    assert.deepEqual(
      [a.status, b.status].sort((left, right) => left - right),
      [200, 201],
      'une requête crée le paiement et l’autre retourne le rejeu idempotent'
    );
    assert.equal(a.body.facture.id, factureId);
    assert.equal(b.body.facture.id, factureId);
    const replay = [a, b].find(response => response.status === 200);
    assert.ok(replay);
    assert.equal(replay.body.idempotent_replay, true);

    const { pool } = require('../config/db');
    const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM paiements WHERE user_id = ? AND idempotency_key = ?', [userId, key]);
    assert.equal(Number(n), 1);
    const [[facture]] = await pool.query('SELECT montant_paye FROM factures WHERE id = ? AND user_id = ?', [factureId, userId]);
    assert.equal(Number(facture.montant_paye), 1000);
  });
});

// Fermeture des ressources après les hooks de nettoyage métier de ce fichier.
after(teardownTestEnvironment);
