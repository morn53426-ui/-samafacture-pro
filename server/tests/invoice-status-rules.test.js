'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { resolveInvoiceStatus, isFullySettled } = require('../services/invoice-status');
const { toCents, addAmounts, subtractAmountsFloor } = require('../utils/money-cents');
const { app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment } = require('./setup');

// ---------------------------------------------------------------------------
// Règle pure (sans base de données)
// ---------------------------------------------------------------------------
describe('Règle centralisée du statut des factures (unitaire)', () => {
  const base = { type: 'facture', total: '1000.00' };

  test('non payée : le statut manuel en_attente/en_retard est conservé, payee est refusée', () => {
    assert.deepEqual(resolveInvoiceStatus({ ...base, currentStatus: 'en_attente', requestedStatus: 'en_retard', montantPaye: '0.00' }), { statut: 'en_retard', forced: false });
    const refused = resolveInvoiceStatus({ ...base, currentStatus: 'en_attente', requestedStatus: 'payee', montantPaye: '0.00' });
    assert.equal(refused.statut, 'en_attente');
    assert.equal(refused.forced, true);
  });

  test('partiellement payée : jamais considérée comme payée', () => {
    const result = resolveInvoiceStatus({ ...base, currentStatus: 'en_attente', requestedStatus: 'payee', montantPaye: '999.99' });
    assert.notEqual(result.statut, 'payee');
  });

  test('intégralement payée ou surpayée : reste payee malgré une demande contradictoire', () => {
    for (const montantPaye of ['1000.00', '1000.01', '2500']) {
      for (const requestedStatus of ['en_attente', 'en_retard']) {
        const result = resolveInvoiceStatus({ ...base, currentStatus: 'payee', requestedStatus, montantPaye });
        assert.deepEqual(result, { statut: 'payee', forced: true }, `${montantPaye}/${requestedStatus}`);
      }
    }
  });

  test('annulée : règle distincte, demande explicite conservée même avec des encaissements', () => {
    assert.deepEqual(resolveInvoiceStatus({ ...base, currentStatus: 'payee', requestedStatus: 'annulee', montantPaye: '1000.00' }), { statut: 'annulee', forced: false });
  });

  test('réactivation d’une facture annulée soldée : retour à payee, pas à en_attente', () => {
    assert.deepEqual(resolveInvoiceStatus({ ...base, currentStatus: 'annulee', requestedStatus: 'en_attente', montantPaye: '1000.00' }), { statut: 'payee', forced: true });
    assert.deepEqual(resolveInvoiceStatus({ ...base, currentStatus: 'annulee', requestedStatus: 'en_attente', montantPaye: '0.00' }), { statut: 'en_attente', forced: false });
  });

  test('remboursement partiel ou total : le statut redevient non payé', () => {
    assert.equal(resolveInvoiceStatus({ ...base, currentStatus: 'payee', requestedStatus: 'en_attente', montantPaye: subtractAmountsFloor('1000.00', '300.00') }).statut, 'en_attente');
    assert.equal(resolveInvoiceStatus({ ...base, currentStatus: 'payee', requestedStatus: 'en_retard', montantPaye: subtractAmountsFloor('1000.00', '1000.00') }).statut, 'en_retard');
  });

  test('un devis n’est pas soumis à la règle de règlement', () => {
    assert.deepEqual(resolveInvoiceStatus({ type: 'devis', currentStatus: 'en_attente', requestedStatus: 'en_attente', montantPaye: '0', total: '100' }), { statut: 'en_attente', forced: false });
  });

  test('comparaison en centimes entiers : 0,1 + 0,2 atteint exactement 0,3', () => {
    assert.equal(addAmounts('0.1', '0.2'), 0.3);
    assert.equal(isFullySettled({ montantPaye: addAmounts('0.1', '0.2'), total: '0.30' }), true);
    assert.equal(toCents('1234.565'), 123457n);
    assert.equal(isFullySettled({ montantPaye: '0', total: '0' }), false, 'une facture à 0 n’est pas « soldée » automatiquement');
  });
});

// ---------------------------------------------------------------------------
// Intégration API (base MySQL requise)
// ---------------------------------------------------------------------------
describe('Statuts des factures via l’API', () => {
  let userId, token, clientId;
  const auth = () => ({ Authorization: 'Bearer ' + token });

  async function creerFacture(total) {
    const res = await request(app).post('/api/factures').set(auth()).send({
      client_id: clientId, type: 'facture',
      lignes: [{ designation: 'Prestation', quantite: 1, prix_unitaire: total, tva: 0 }]
    });
    assert.equal(res.status, 201, res.text);
    return res.body.facture.id;
  }
  const payer = (id, montant) => request(app).post(`/api/factures/${id}/paiements`).set(auth()).send({ montant, methode: 'Espèces' });
  const changer = (id, statut, extra = {}) => request(app).put(`/api/factures/${id}/statut`).set(auth()).send({ statut, ...extra });
  const lire = async (id) => (await pool.query('SELECT statut, montant_paye, total FROM factures WHERE id = ?', [id]))[0][0];

  before(async () => {
    await setupTestDatabase();
    const reg = await request(app).post('/api/auth/register').send({
      nom: 'Statuts', email: emailDeTest('statuts'), password: 'motdepasse123', acceptTerms: true
    });
    userId = reg.body.user.id;
    token = reg.body.token;
    const client = await request(app).post('/api/clients').set(auth()).send({ nom: 'Client Statuts' });
    clientId = client.body.client.id;
  });

  after(async () => {
    await nettoyerUtilisateur(userId);
    await teardownTestEnvironment();
  });

  test('non payée : payee refusée (409) et statut manuel en_retard accepté', async () => {
    const id = await creerFacture(1000);
    assert.equal((await changer(id, 'payee')).status, 409);
    assert.equal((await changer(id, 'en_retard')).status, 200);
    assert.equal((await lire(id)).statut, 'en_retard');
  });

  test('partiellement payée : refus de payee, soldes inchangés', async () => {
    const id = await creerFacture(1000);
    assert.equal((await payer(id, 400)).status, 201);
    assert.equal((await changer(id, 'payee')).status, 409);
    const row = await lire(id);
    assert.equal(Number(row.montant_paye), 400);
    assert.notEqual(row.statut, 'payee');
  });

  test('intégralement payée : un retour manuel à en_attente/en_retard est neutralisé', async () => {
    const id = await creerFacture(1000);
    assert.equal((await payer(id, 1000)).status, 201);
    assert.equal((await lire(id)).statut, 'payee');
    for (const statut of ['en_attente', 'en_retard']) {
      const res = await changer(id, statut);
      assert.equal(res.status, 200, res.text);
      assert.equal(res.body.facture.statut, 'payee');
      assert.equal(res.body.statut_corrige, true);
    }
    assert.equal(Number((await lire(id)).montant_paye), 1000);
  });

  test('surpayée (données historiques) : le statut reste payee', async () => {
    const id = await creerFacture(1000);
    await pool.query('UPDATE factures SET montant_paye = 1200, statut = ? WHERE id = ?', ['payee', id]);
    const res = await changer(id, 'en_attente');
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.facture.statut, 'payee');
  });

  test('annulée puis réactivée : une facture soldée redevient payee, sans perdre ses paiements', async () => {
    const id = await creerFacture(1000);
    await payer(id, 1000);
    assert.equal((await changer(id, 'annulee')).status, 200);
    assert.equal((await lire(id)).statut, 'annulee');
    const reactivated = await changer(id, 'en_attente');
    assert.equal(reactivated.status, 200, reactivated.text);
    assert.equal(reactivated.body.facture.statut, 'payee');
    const [[count]] = await pool.query('SELECT COUNT(*) AS n FROM paiements WHERE facture_id = ?', [id]);
    assert.equal(Number(count.n), 1);
  });

  test('annulée sans paiement puis réactivée : retour à en_attente', async () => {
    const id = await creerFacture(500);
    assert.equal((await changer(id, 'annulee')).status, 200);
    const res = await changer(id, 'en_attente');
    assert.equal(res.body.facture.statut, 'en_attente');
  });

  test('remboursement total puis partiel : la facture n’est plus considérée payée', async () => {
    await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [userId]);
    for (const [refunded, expectedPaid] of [[1000, 0], [300, 700]]) {
      const id = await creerFacture(1000);
      assert.equal((await payer(id, 1000)).status, 201);
      const [[payment]] = await pool.query('SELECT id FROM paiements WHERE facture_id = ?', [id]);
      const [refund] = await pool.query(
        'INSERT INTO pro_refund_requests (user_id, paiement_id, montant, motif) VALUES (?, ?, ?, ?)',
        [userId, payment.id, refunded, 'Test statut']
      );
      const done = await request(app).put(`/api/pro/refunds/${refund.insertId}/status`).set(auth())
        .send({ statut: 'rembourse', reference_prestataire: 'TEST-' + id });
      assert.equal(done.status, 200, done.text);
      const row = await lire(id);
      assert.equal(Number(row.montant_paye), expectedPaid);
      assert.notEqual(row.statut, 'payee', `remboursement de ${refunded}`);
    }
  });

  test('protection concurrente : statut_attendu périmé refusé (409)', async () => {
    const id = await creerFacture(1000);
    const stale = await changer(id, 'en_retard', { statut_attendu: 'payee' });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, 'STATUT_MODIFIE');
    const ok = await changer(id, 'en_retard', { statut_attendu: 'en_attente' });
    assert.equal(ok.status, 200, ok.text);
  });

  test('changements concurrents : l’état final reste cohérent avec les montants', async () => {
    const id = await creerFacture(1000);
    await payer(id, 1000);
    await Promise.all(['en_attente', 'en_retard', 'en_attente', 'en_retard'].map(s => changer(id, s)));
    assert.equal((await lire(id)).statut, 'payee');
  });
});
