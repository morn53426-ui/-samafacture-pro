'use strict';

// Régressions des acomptes et liens de paiement professionnels :
//  - un acompte déjà encaissé était de nouveau déduit du solde disponible (double comptage
//    avec factures.montant_paye), bloquant un second acompte sur le reste de la facture ;
//  - un lien de paiement pouvait être créé sur un devis ou une facture annulée.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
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
