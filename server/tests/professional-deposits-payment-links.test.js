'use strict';

// B-06 : la génération du QR code doit échouer avant le commit pour ne jamais
// laisser un lien de paiement orphelin dont le jeton n'a pas été retourné.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const QRCode = require('qrcode');
const {
  app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment
} = require('./setup');

let userId;
let token;
let clientId;

async function createInvoice(amount, type = 'facture') {
  const res = await request(app)
    .post('/api/factures')
    .set('Authorization', 'Bearer ' + token)
    .send({
      client_id: clientId,
      type,
      lignes: [{ designation: 'Prestation ' + type, quantite: 1, prix_unitaire: amount, tva: 0 }]
    });
  assert.equal(res.status, 201, res.text);
  return Number(res.body.facture.id);
}

before(async () => {
  await setupTestDatabase();
  const registration = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Compte acomptes pro',
      entreprise_nom: 'Compte acomptes pro',
      email: emailDeTest('professional-deposits'),
      password: 'motdepasse123',
      acceptTerms: true
    });
  assert.equal(registration.status, 201, registration.text);
  userId = Number(registration.body.user.id);
  token = registration.body.token;
  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [userId]);

  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + token)
    .send({ nom: 'Client acomptes pro' });
  assert.equal(client.status, 201, client.text);
  clientId = Number(client.body.client.id);
});

after(async () => {
  try {
    if (userId) {
      // pro_acomptes protège la facture (ON DELETE RESTRICT) : les supprimer avant l'utilisateur.
      await pool.query('DELETE FROM pro_acomptes WHERE user_id = ?', [userId]);
      await nettoyerUtilisateur(userId);
    }
  } finally {
    await teardownTestEnvironment();
  }
});

test('un acompte déjà encaissé ne réduit pas deux fois le solde disponible', async () => {
  const invoiceId = await createInvoice(1000);

  const first = await request(app)
    .post('/api/pro/deposits')
    .set('Authorization', 'Bearer ' + token)
    .send({ facture_id: invoiceId, montant: 400 });
  assert.equal(first.status, 201, first.text);

  const received = await request(app)
    .post('/api/pro/deposits/' + first.body.id + '/receive')
    .set('Authorization', 'Bearer ' + token)
    .send({ methode: 'Espèces' });
  assert.equal(received.status, 200, received.text);

  const [[invoice]] = await pool.query(
    'SELECT montant_paye FROM factures WHERE id = ? AND user_id = ?',
    [invoiceId, userId]
  );
  assert.equal(Number(invoice.montant_paye), 400,
    'l’acompte encaissé est déjà compté dans montant_paye');

  const second = await request(app)
    .post('/api/pro/deposits')
    .set('Authorization', 'Bearer ' + token)
    .send({ facture_id: invoiceId, montant: 600 });
  assert.equal(second.status, 201, second.text,
    'le solde restant (600) doit pouvoir être réservé par un second acompte');
});

test('un acompte encore à encaisser réserve bien le solde restant', async () => {
  const invoiceId = await createInvoice(1000);

  const pending = await request(app)
    .post('/api/pro/deposits')
    .set('Authorization', 'Bearer ' + token)
    .send({ facture_id: invoiceId, montant: 500 });
  assert.equal(pending.status, 201, pending.text);

  const tooMuch = await request(app)
    .post('/api/pro/deposits')
    .set('Authorization', 'Bearer ' + token)
    .send({ facture_id: invoiceId, montant: 600 });
  assert.equal(tooMuch.status, 400, tooMuch.text,
    'un acompte en attente doit continuer de réserver les 500 déjà demandés');

  const exactly = await request(app)
    .post('/api/pro/deposits')
    .set('Authorization', 'Bearer ' + token)
    .send({ facture_id: invoiceId, montant: 500 });
  assert.equal(exactly.status, 201, exactly.text);
});

test('un lien de paiement est refusé sur un devis ou une facture annulée', async () => {
  const devisId = await createInvoice(1000, 'devis');
  const devisLink = await request(app)
    .post('/api/pro/payment-links')
    .set('Authorization', 'Bearer ' + token)
    .send({ facture_id: devisId, montant: 100 });
  assert.equal(devisLink.status, 404, devisLink.text);

  const cancelledId = await createInvoice(1000);
  await pool.query(
    "UPDATE factures SET statut = 'annulee' WHERE id = ? AND user_id = ?",
    [cancelledId, userId]
  );
  const cancelledLink = await request(app)
    .post('/api/pro/payment-links')
    .set('Authorization', 'Bearer ' + token)
    .send({ facture_id: cancelledId, montant: 100 });
  assert.equal(cancelledLink.status, 404, cancelledLink.text);

  const validId = await createInvoice(1000);
  const validLink = await request(app)
    .post('/api/pro/payment-links')
    .set('Authorization', 'Bearer ' + token)
    .send({ facture_id: validId, montant: 100 });
  assert.equal(validLink.status, 201, validLink.text);
});

test('acomptes et liens de paiement refusent un facture_id invalide ou coercé', async () => {
  const invoiceId = await createInvoice(1000);
  const invalidIds = [undefined, null, '', 'abc', '0', -1, 1.5, [invoiceId], { id: invoiceId }, true];
  for (const endpoint of ['deposits', 'payment-links']) {
    const table = endpoint === 'deposits' ? 'pro_acomptes' : 'pro_payment_links';
    const [[avant]] = await pool.query(
      `SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ? AND facture_id = ?`,
      [userId, invoiceId]
    );
    for (const facture_id of invalidIds) {
      const payload = { montant: 100 };
      if (facture_id !== undefined) payload.facture_id = facture_id;
      const res = await request(app)
        .post('/api/pro/' + endpoint)
        .set('Authorization', 'Bearer ' + token)
        .send(payload);
      assert.equal(res.status, 400, `${endpoint} facture_id=${JSON.stringify(facture_id)} : ${res.text}`);
    }
    const [[apres]] = await pool.query(
      `SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ? AND facture_id = ?`,
      [userId, invoiceId]
    );
    assert.equal(Number(apres.n), Number(avant.n), `${endpoint} : aucune ligne ne doit être créée pour un identifiant invalide`);
  }
});

test('un lien de paiement refuse une durée d’expiration invalide et accepte 1 à 90 jours', async () => {
  const invoiceId = await createInvoice(1000);
  for (const expire_jours of ['abc', -1, 0, 1.5, 91, [30], true, {}]) {
    const res = await request(app)
      .post('/api/pro/payment-links')
      .set('Authorization', 'Bearer ' + token)
      .send({ facture_id: invoiceId, montant: 100, expire_jours });
    assert.equal(res.status, 400, `expire_jours=${JSON.stringify(expire_jours)} : ${res.text}`);
  }
  const [[invalides]] = await pool.query(
    'SELECT COUNT(*) AS n FROM pro_payment_links WHERE user_id = ? AND facture_id = ?',
    [userId, invoiceId]
  );
  assert.equal(Number(invalides.n), 0);

  const sansExpiration = await request(app)
    .post('/api/pro/payment-links')
    .set('Authorization', 'Bearer ' + token)
    .send({ facture_id: invoiceId, montant: 100 });
  assert.equal(sansExpiration.status, 201, sansExpiration.text);
  const [[ligneSansExpiration]] = await pool.query(
    'SELECT expire_at FROM pro_payment_links WHERE id = ? AND user_id = ?',
    [sansExpiration.body.id, userId]
  );
  assert.equal(ligneSansExpiration.expire_at, null);

  const avecExpiration = await request(app)
    .post('/api/pro/payment-links')
    .set('Authorization', 'Bearer ' + token)
    .send({ facture_id: invoiceId, montant: 100, expire_jours: '30' });
  assert.equal(avecExpiration.status, 201, avecExpiration.text);
  const [[ligneAvecExpiration]] = await pool.query(
    'SELECT expire_at FROM pro_payment_links WHERE id = ? AND user_id = ?',
    [avecExpiration.body.id, userId]
  );
  const expireAt = new Date(ligneAvecExpiration.expire_at).getTime();
  assert.ok(Number.isFinite(expireAt), 'expire_at doit être renseigné');
  assert.ok(Math.abs(expireAt - (Date.now() + 30 * 86400000)) < 120000,
    'expire_at doit correspondre à 30 jours');
});

test('un acompte refuse une date d’émission invalide au lieu de prendre la date du jour', async () => {
  const invoiceId = await createInvoice(1000);
  for (const date_emission of ['2026-02-30', 'abc', '22/11/2026', ['2026-11-22'], 20261122]) {
    const res = await request(app)
      .post('/api/pro/deposits')
      .set('Authorization', 'Bearer ' + token)
      .send({ facture_id: invoiceId, montant: 100, date_emission });
    assert.equal(res.status, 400, `date_emission=${JSON.stringify(date_emission)} : ${res.text}`);
  }
  const [[invalides]] = await pool.query(
    'SELECT COUNT(*) AS n FROM pro_acomptes WHERE user_id = ? AND facture_id = ?',
    [userId, invoiceId]
  );
  assert.equal(Number(invalides.n), 0);

  const valide = await request(app)
    .post('/api/pro/deposits')
    .set('Authorization', 'Bearer ' + token)
    .send({ facture_id: invoiceId, montant: 100, date_emission: '2026-11-22' });
  assert.equal(valide.status, 201, valide.text);
  const [[deposit]] = await pool.query(
    'SELECT date_emission FROM pro_acomptes WHERE id = ? AND user_id = ?',
    [valide.body.id, userId]
  );
  assert.equal(String(deposit.date_emission).slice(0, 10), '2026-11-22');
});

test('B-06 : un échec de génération du QR annule le lien de paiement', async () => {
  const invoiceId = await createInvoice(1000);
  const originalToDataURL = QRCode.toDataURL;
  QRCode.toDataURL = async () => { throw new Error('Génération QR indisponible'); };
  let res;
  try {
    res = await request(app)
      .post('/api/pro/payment-links')
      .set('Authorization', 'Bearer ' + token)
      .send({ facture_id: invoiceId, montant: 100 });
  } finally {
    QRCode.toDataURL = originalToDataURL;
  }
  assert.equal(res.status, 500, res.text);
  const [[row]] = await pool.query(
    'SELECT COUNT(*) AS n FROM pro_payment_links WHERE user_id = ? AND facture_id = ?',
    [userId, invoiceId]
  );
  assert.equal(Number(row.n), 0,
    'le lien ne doit pas être validé si le QR code n’a pas pu être généré');

  const retry = await request(app)
    .post('/api/pro/payment-links')
    .set('Authorization', 'Bearer ' + token)
    .send({ facture_id: invoiceId, montant: 100 });
  assert.equal(retry.status, 201, retry.text);
});
