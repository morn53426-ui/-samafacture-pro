'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment } = require('./setup');
const billing = require('../services/saas-billing');
const abonnement = require('../routes/abonnement');
const { dispatchPendingEmails } = require('../email-outbox');

const day = offset => new Date(Date.parse(billing.today() + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10);

describe('Abonnements prépayés', () => {
  const users = [];
  let admin;
  const saved = {};
  const auth = account => ({ Authorization: 'Bearer ' + account.token });

  async function register(label, plan) {
    const res = await request(app).post('/api/auth/register')
      .send({ nom: 'Test ' + label, email: emailDeTest('billing-' + label), password: 'motdepasse123', acceptTerms: true, plan });
    assert.equal(res.status, 201, res.text);
    users.push(res.body.user.id);
    await pool.query('UPDATE users SET email_verified_at = UTC_TIMESTAMP() WHERE id = ?', [res.body.user.id]);
    return { id: res.body.user.id, token: res.body.token };
  }
  const account = async id => (await pool.query('SELECT plan, trial_status FROM users WHERE id = ?', [id]))[0][0];
  const subscription = async id => billing.activeSubscription(pool, id);
  const setEnd = (id, end) => pool.query('UPDATE saas_subscriptions SET current_period_end = ? WHERE user_id = ?', [end, id]);
  const asAdmin = (method, path) => request(app)[method]('/api/admin/saas' + path).set(auth(admin));

  async function pay(user, months, plan = 'pro') {
    const res = await request(app).post('/api/abonnement/payer').set(auth(user)).send({ plan, fournisseur: 'wave', duree_mois: months });
    assert.equal(res.status, 201, res.text);
    const [[payment]] = await pool.query('SELECT * FROM abonnement_paiements WHERE internal_reference = ?', [res.body.reference]);
    return { ...res.body, payment };
  }

  let realFetch;
  let refuse = false;
  before(async () => {
    await setupTestDatabase();
    for (const key of ['SUNUPILOT_ADMIN_USER_IDS', 'SUNUPILOT_ADMIN_MFA', 'SAAS_PREPAID_CHECKOUT_ENABLED', 'WAVE_API_KEY', 'WAVE_SIGNING_SECRET']) saved[key] = process.env[key];
    realFetch = global.fetch;
    // Aucun appel réel : Wave est entièrement simulé.
    global.fetch = async () => refuse
      ? { ok: false, status: 400, json: async () => ({ message: 'refus simulé' }) }
      : { ok: true, status: 200, json: async () => { const id = 'cos-' + Math.random().toString(36).slice(2); return { id, wave_launch_url: 'https://pay.example/' + id }; } };
    admin = await register('admin');
    Object.assign(process.env, { SUNUPILOT_ADMIN_USER_IDS: String(admin.id), SUNUPILOT_ADMIN_MFA: 'off', SAAS_PREPAID_CHECKOUT_ENABLED: 'true', WAVE_API_KEY: 'test', WAVE_SIGNING_SECRET: 'test' });
    for (const method of ['wave', 'orange_money', 'carte']) {
      const enabled = await request(app).patch('/api/admin/management/payment-methods/' + method).set(auth(admin)).send({ enabled: true });
      assert.equal(enabled.status, 200, enabled.text);
    }
    for (const [months, amount] of [[1, 1000], [3, 2800], [6, 5500], [9, 8000], [12, 10000]]) {
      assert.equal((await asAdmin('put', '/tarifs/pro/' + months).send({ amount })).status, 200);
    }
    assert.equal((await asAdmin('put', '/tarifs/starter/1').send({ amount: 500 })).status, 200);
  });

  after(async () => {
    global.fetch = realFetch;
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await pool.query("DELETE FROM sunupilot_admin_settings WHERE setting_key LIKE 'saas:%' OR setting_key LIKE 'payment:%'");
    await pool.query('DELETE FROM saas_subscription_price_versions');
    for (const id of users) await nettoyerUtilisateur(id);
    await teardownTestEnvironment();
  });

  test('addMonths respecte le jour d’ancrage', () => {
    assert.equal(billing.addMonths('2027-01-31', 1, 31), '2027-02-28');
    assert.equal(billing.addMonths('2027-02-28', 1, 31), '2027-03-31');
    assert.equal(billing.addMonths('2027-03-15', 12), '2028-03-15');
  });

  test('un non-administrateur ne peut rien configurer', async () => {
    const user = await register('intrus');
    const res = await request(app).put('/api/admin/saas/tarifs/pro/1').set(auth(user)).send({ amount: 1 });
    assert.equal(res.status, 403);
  });

  test('essai expiré : droits retirés, avis de redirection, données conservées', async () => {
    const user = await register('essai', 'pro');
    assert.equal((await request(app).post('/api/clients').set(auth(user)).send({ nom: 'Client gardé' })).status, 201);
    await pool.query('UPDATE users SET trial_ends_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 MINUTE) WHERE id = ?', [user.id]);
    const res = await request(app).get('/api/abonnement/mon-abonnement').set(auth(user));
    assert.equal(res.body.notice.type, 'trial_expired');
    assert.deepEqual(await account(user.id), { plan: 'gratuit', trial_status: 'expired' });
    assert.equal((await request(app).get('/api/clients').set(auth(user))).body.clients.length, 1);
  });

  test('un mois puis un an : activation sur confirmation seulement, jours cumulés', async () => {
    const user = await register('cumul');
    const first = await pay(user, 1);
    assert.equal((await account(user.id)).plan, 'gratuit', 'rien n’est actif avant confirmation');
    assert.equal(await abonnement.confirmerPaiementPourTests(first.payment, 1000), true);
    const end1 = billing.civil((await subscription(user.id)).current_period_end);
    assert.equal(end1, billing.addMonths(billing.today(), 1));
    const second = await pay(user, 12);
    await abonnement.confirmerPaiementPourTests(second.payment, 10000);
    const sub = await subscription(user.id);
    assert.equal(billing.civil(sub.current_period_end), billing.addMonths(end1, 12, Number(billing.today().slice(8))));
    assert.equal((await account(user.id)).plan, 'pro');
    const res = await request(app).get('/api/abonnement/mon-abonnement').set(auth(user));
    assert.equal(res.body.periods.length, 2);
    assert.equal(res.body.transactions.length, 2);
  });

  test('confirmations répétées et concurrentes : une seule prolongation', async () => {
    const user = await register('idem');
    const { payment } = await pay(user, 3);
    const results = await Promise.all([1, 2, 3].map(() => abonnement.confirmerPaiementPourTests(payment, 2800)));
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(await abonnement.confirmerPaiementPourTests(payment, 2800), false);
    const [[{ total }]] = await pool.query('SELECT COUNT(*) AS total FROM saas_subscription_periods p JOIN saas_subscriptions s ON s.id = p.subscription_id WHERE s.user_id = ?', [user.id]);
    assert.equal(Number(total), 1);
  });

  test('double clic : le même paiement est repris ; montant faux ou refus n’activent rien', async () => {
    const user = await register('refus');
    const a = await pay(user, 6);
    const b = await pay(user, 6);
    assert.equal(a.reference, b.reference);
    assert.equal(await abonnement.confirmerPaiementPourTests(a.payment, 10), false);
    refuse = true;
    const res = await request(app).post('/api/abonnement/payer').set(auth(user)).send({ plan: 'pro', fournisseur: 'wave', duree_mois: 9 });
    refuse = false;
    assert.equal(res.status, 502);
    const [[failed]] = await pool.query('SELECT statut FROM abonnement_paiements WHERE user_id = ? AND interval_months = 9', [user.id]);
    assert.equal(failed.statut, 'echouee');
    assert.equal(await subscription(user.id), null);
    assert.equal((await account(user.id)).plan, 'gratuit');
  });

  test('pas de changement de formule en cours de période ni de retour Gratuit qui perde des jours', async () => {
    const user = await register('formule');
    await abonnement.confirmerPaiementPourTests((await pay(user, 1)).payment, 1000);
    const other = await request(app).post('/api/abonnement/payer').set(auth(user)).send({ plan: 'starter', fournisseur: 'wave', duree_mois: 1 });
    assert.equal(other.body.code, 'CHANGEMENT_DE_FORMULE_NON_PRIS_EN_CHARGE');
    const free = await request(app).put('/api/auth/plan').set(auth(user)).send({ plan: 'gratuit' });
    assert.equal(free.body.code, 'ABONNEMENT_EN_COURS');
  });

  test('expiration côté serveur puis renouvellement à partir du jour de validation', async () => {
    const user = await register('expire');
    await abonnement.confirmerPaiementPourTests((await pay(user, 1)).payment, 1000);
    await setEnd(user.id, day(0));
    const res = await request(app).get('/api/abonnement/mon-abonnement').set(auth(user));
    assert.equal(res.body.notice.type, 'subscription_expired');
    assert.equal((await account(user.id)).plan, 'gratuit');
    await abonnement.confirmerPaiementPourTests((await pay(user, 1)).payment, 1000);
    const sub = await subscription(user.id);
    assert.equal(billing.civil(sub.current_period_start), billing.today());
    assert.equal((await account(user.id)).plan, 'pro');
  });

  test('rappels J-7, J-3, J-1, jour J et après : une seule fois chacun, obsolètes annulés', async () => {
    const user = await register('rappels');
    await abonnement.confirmerPaiementPourTests((await pay(user, 1)).payment, 1000);
    const kinds = async () => (await pool.query("SELECT kind FROM saas_notifications WHERE user_id = ? AND scope = 'subscription' ORDER BY id", [user.id]))[0].map(r => r.kind);
    for (const offset of [7, 3, 1, 0, -1]) {
      await setEnd(user.id, day(offset));
      await billing.runSubscriptionMaintenance();
      await billing.runSubscriptionMaintenance();
    }
    assert.deepEqual(await kinds(), ['j7', 'j3', 'j1', 'j0', 'after']);
    // Renouvellement : les messages encore en file sur les anciennes échéances ne partent pas.
    await abonnement.confirmerPaiementPourTests((await pay(user, 12)).payment, 10000);
    const sent = [];
    for (let i = 0; i < 20; i++) {
      const summary = await dispatchPendingEmails({ entityType: 'subscription_reminder', batchSize: 100, sender: async m => { sent.push(m.to); return { sent: true }; } });
      if (!summary.claimed) break;
    }
    const [[me]] = await pool.query('SELECT email FROM users WHERE id = ?', [user.id]);
    assert.equal(sent.filter(to => to === me.email).length, 0);
    const list = await asAdmin('get', '/notifications');
    assert.ok(list.body.items.some(n => n.user_id === user.id && n.statut === 'cancelled'));
  });

  test('essai : avertissement avant expiration envoyé une fois', async () => {
    const user = await register('essai-mail', 'pro');
    await pool.query('UPDATE users SET trial_ends_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 3 DAY) WHERE id = ?', [user.id]);
    await billing.runSubscriptionMaintenance();
    await billing.runSubscriptionMaintenance();
    const [rows] = await pool.query('SELECT scope, kind FROM saas_notifications WHERE user_id = ?', [user.id]);
    assert.deepEqual(rows, [{ scope: 'trial', kind: 'j3' }]);
    const sent = [];
    await dispatchPendingEmails({ entityType: 'subscription_reminder', batchSize: 100, sender: async m => { sent.push(m.subject); return { sent: true }; } });
    assert.ok(sent.some(s => /essai gratuit expire dans 3 jours/.test(s)));
  });

  test('administration : octroi tracé et sans doublon, annulation, durée d’essai', async () => {
    const user = await register('octroi');
    const body = { user_id: user.id, plan: 'pro', days: 15, reason: 'Geste commercial', request_id: 'req-' + Date.now() };
    assert.equal((await asAdmin('post', '/accorder').send(body)).status, 201);
    assert.equal((await asAdmin('post', '/accorder').send(body)).status, 409);
    const sub = await subscription(user.id);
    assert.equal(billing.civil(sub.current_period_end), day(15));
    const [[{ total }]] = await pool.query("SELECT COUNT(*) AS total FROM pro_audit_events WHERE event_type = 'admin.saas_subscription.granted' AND entity_id = ?", [String(user.id)]);
    assert.equal(Number(total), 1);
    assert.equal((await asAdmin('post', '/abonnements/' + sub.id + '/annuler').send({ reason: 'Erreur de saisie' })).status, 200);
    assert.equal((await account(user.id)).plan, 'gratuit');
    assert.equal((await asAdmin('put', '/essai').send({ days: 14 })).status, 200);
    const trial = await register('essai14', 'pro');
    const [[{ days }]] = await pool.query('SELECT TIMESTAMPDIFF(DAY, trial_started_at, trial_ends_at) AS days FROM users WHERE id = ?', [trial.id]);
    assert.equal(Number(days), 14);
  });

  test('un rappel de paiement en attente est annulé après une annulation administrative', async () => {
    const user = await register('rappel-admin-annule');
    await abonnement.confirmerPaiementPourTests((await pay(user, 1)).payment, 1000);
    await setEnd(user.id, day(3));
    await billing.runSubscriptionMaintenance();

    const [[notification]] = await pool.query(
      "SELECT id FROM saas_notifications WHERE user_id = ? AND scope = 'subscription' AND kind = 'j3'",
      [user.id]
    );
    assert.ok(notification, 'le rappel J-3 doit être mis en file');
    assert.equal(await billing.isReminderStillRelevant(notification.id), true);

    const sub = await subscription(user.id);
    const cancelled = await asAdmin('post', '/abonnements/' + sub.id + '/annuler')
      .send({ reason: 'Annulation demandée pour le test' });
    assert.equal(cancelled.status, 200, cancelled.text);
    assert.equal(await billing.isReminderStillRelevant(notification.id), false);

    const sent = [];
    await dispatchPendingEmails({
      entityType: 'subscription_reminder',
      batchSize: 100,
      sender: async message => { sent.push(message.to); return { sent: true }; }
    });
    const [[job]] = await pool.query(
      "SELECT statut FROM email_outbox WHERE entity_type = 'subscription_reminder' AND entity_id = ?",
      [notification.id]
    );
    const [[accountRow]] = await pool.query('SELECT email FROM users WHERE id = ?', [user.id]);
    assert.equal(job.statut, 'cancelled');
    assert.equal(sent.includes(accountRow.email), false, 'aucun email d’échéance ne doit partir après l’annulation');
  });

  test('un rappel d’essai en attente est annulé après un abandon volontaire', async () => {
    const user = await register('rappel-essai-abandonne', 'pro');
    await pool.query(
      'UPDATE users SET trial_ends_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 3 DAY) WHERE id = ?',
      [user.id]
    );
    await billing.runSubscriptionMaintenance();

    const [[notification]] = await pool.query(
      "SELECT id FROM saas_notifications WHERE user_id = ? AND scope = 'trial' AND kind = 'j3'",
      [user.id]
    );
    assert.ok(notification, 'le rappel d’essai J-3 doit être mis en file');
    assert.equal(await billing.isReminderStillRelevant(notification.id), true);

    const cancelled = await request(app).put('/api/auth/plan')
      .set(auth(user)).send({ plan: 'gratuit' });
    assert.equal(cancelled.status, 200, cancelled.text);
    assert.equal(await billing.isReminderStillRelevant(notification.id), false);

    const sent = [];
    await dispatchPendingEmails({
      entityType: 'subscription_reminder',
      batchSize: 100,
      sender: async message => { sent.push(message.to); return { sent: true }; }
    });
    const [[job]] = await pool.query(
      "SELECT statut FROM email_outbox WHERE entity_type = 'subscription_reminder' AND entity_id = ?",
      [notification.id]
    );
    const [[accountRow]] = await pool.query('SELECT email FROM users WHERE id = ?', [user.id]);
    assert.equal(job.statut, 'cancelled');
    assert.equal(sent.includes(accountRow.email), false, 'aucun rappel d’essai ne doit partir après l’abandon');
  });

  test('un moyen désactivé par l’administrateur est masqué et refusé au paiement', async () => {
    const toggle = enabled => request(app).patch('/api/admin/management/payment-methods/wave').set(auth(admin)).send({ enabled });
    const off = await toggle(false);
    assert.equal(off.status, 200, off.text);
    assert.equal(off.body.available_for_saas_checkout, false);
    const user = await register('desactive');
    try {
      const options = await request(app).get('/api/abonnement/moyens-disponibles').set(auth(user));
      assert.equal(options.body.wave, false);
      const refused = await request(app).post('/api/abonnement/payer').set(auth(user)).send({ plan: 'pro', fournisseur: 'wave', duree_mois: 1 });
      assert.equal(refused.status, 503, refused.text);
      assert.equal(refused.body.code, 'MOYEN_DESACTIVE');
    } finally {
      assert.equal((await toggle(true)).body.available_for_saas_checkout, true);
    }
  });

  test('drapeau désactivé : aucun paiement n’est lancé', async () => {
    const user = await register('flag');
    process.env.SAAS_PREPAID_CHECKOUT_ENABLED = 'false';
    const res = await request(app).post('/api/abonnement/payer').set(auth(user)).send({ plan: 'pro', fournisseur: 'wave', duree_mois: 1 });
    process.env.SAAS_PREPAID_CHECKOUT_ENABLED = 'true';
    assert.equal(res.status, 503);
  });

  test('Orange Money direct et carte Flutterwave : activation seulement après relecture chez le prestataire', async () => {
    const env = {
      OM_CLIENT_ID: 'test', OM_CLIENT_SECRET: 'test', OM_MERCHANT_CODE: '123456',
      FLW_SECRET_KEY: ['FLWSECK', 'TEST', 'x'].join('_'), FLW_WEBHOOK_HASH: 'hash-de-test-webhook'
    };
    const before = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
    const previousFetch = global.fetch;
    const paid = new Map(); // référence -> montant confirmé par le prestataire simulé
    const reply = body => ({ ok: true, status: 200, json: async () => body });
    global.fetch = async (url, options = {}) => {
      const target = new URL(url);
      if (target.pathname === '/oauth/v1/token') return reply({ access_token: 'jeton' });
      if (target.pathname === '/api/eWallet/v4/qrcode') return reply({ qrCode: 'QUJD', deepLinks: { MAXIT: 'https://om.example/pay' } });
      if (target.pathname === '/api/eWallet/v1/transactions') {
        const reference = target.searchParams.get('reference');
        return reply(paid.has(reference) ? [{ reference, status: 'SUCCESS', amount: { unit: 'XOF', value: paid.get(reference) } }] : []);
      }
      if (target.pathname === '/v3/payments') return reply({ status: 'success', data: { link: 'https://card.example/pay' } });
      const tx_ref = target.searchParams.get('tx_ref');
      return reply({ status: 'success', data: { tx_ref, status: 'successful', currency: 'XOF', amount: paid.get(tx_ref) || 1 } });
    };
    Object.assign(process.env, env);
    try {
      for (const [moyen, fournisseur, hook] of [['orange_money', 'orange_money', 'orange'], ['carte', 'flutterwave', 'flutterwave']]) {
        const user = await register(moyen);
        const res = await request(app).post('/api/abonnement/payer').set(auth(user)).send({ plan: 'pro', fournisseur: moyen, duree_mois: 1 });
        assert.equal(res.status, 201, res.text);
        const [[payment]] = await pool.query('SELECT * FROM abonnement_paiements WHERE internal_reference = ?', [res.body.reference]);
        assert.equal(payment.fournisseur, fournisseur);
        const notify = () => request(app).post('/api/abonnement/webhook/' + hook + '?ref=' + res.body.reference)
          .set('verif-hash', env.FLW_WEBHOOK_HASH).send({ data: { tx_ref: res.body.reference } });
        assert.equal((await notify()).status, 200);
        assert.equal((await account(user.id)).plan, 'gratuit', 'non payé ou montant faux : rien n’est activé');
        paid.set(res.body.reference, Number(payment.montant));
        assert.equal((await notify()).status, 200);
        assert.equal((await account(user.id)).plan, 'pro');
        const end = (await subscription(user.id)).current_period_end;
        assert.equal((await notify()).status, 200);
        assert.deepEqual((await subscription(user.id)).current_period_end, end, 'rappel répété sans double prolongation');
      }
      assert.equal((await request(app).post('/api/abonnement/webhook/flutterwave').send({})).status, 401);
      const user = await register('paydunya-retire');
      assert.equal((await request(app).post('/api/abonnement/payer').set(auth(user)).send({ plan: 'pro', fournisseur: 'paydunya', duree_mois: 1 })).status, 400);
    } finally {
      global.fetch = previousFetch;
      for (const [key, value] of Object.entries(before)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    }
  });
});
