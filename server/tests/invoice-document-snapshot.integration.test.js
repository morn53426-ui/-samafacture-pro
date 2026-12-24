const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const {
  app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment
} = require('./setup');

let userId;
let token;
let clientId;
let invoiceId;

before(async () => {
  await setupTestDatabase();
  const signup = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Test Snapshot',
      email: emailDeTest('invoice-document-snapshot'),
      password: 'motdepasse123',
      entreprise_nom: 'Entreprise émettrice initiale',
      acceptTerms: true
    });
  assert.equal(signup.status, 201, signup.text);
  userId = signup.body.user.id;
  token = signup.body.token;

  await pool.query("UPDATE users SET plan = 'pro', entreprise_nom = ?, entreprise_adresse = ?, entreprise_telephone = ?, entreprise_email = ? WHERE id = ?",
    ['Entreprise émettrice initiale', 'Dakar initial', '+221770000001', 'initial@example.test', userId]);

  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + token)
    .send({ nom: 'Client initial', email: 'client-initial@example.test', telephone: '+221780000001', adresse: 'Saint-Louis initial' });
  assert.equal(client.status, 201, client.text);
  clientId = client.body.client.id;

  const accounting = await request(app)
    .get('/api/pro/accounting/config')
    .set('Authorization', 'Bearer ' + token);
  assert.equal(accounting.status, 200, accounting.text);
  const salesAccount = accounting.body.comptes.find(account => account.code === '706');
  assert.ok(salesAccount, 'Le compte de ventes 706 doit être disponible pour la fixture.');
  const mapping = await request(app)
    .put('/api/pro/accounting/mappings')
    .set('Authorization', 'Bearer ' + token)
    .send({ type_source: 'vente', cle_source: 'saisie_libre', compte_id: salesAccount.id });
  assert.equal(mapping.status, 200, mapping.text);
});

after(async () => {
  if (userId) await nettoyerUtilisateur(userId);
  await teardownTestEnvironment();
});

test('une facture émise conserve le profil émetteur, le client et les lignes après modification des profils', async () => {
  const created = await request(app)
    .post('/api/factures')
    .set('Authorization', 'Bearer ' + token)
    .send({
      client_id: clientId,
      type: 'facture',
      date_emission: '2020-01-01',
      date_echeance: '2020-01-02',
      lignes: [{ designation: 'Prestation figée', quantite: 1, prix_unitaire: 10000, tva: 18 }]
    });
  assert.equal(created.status, 201, created.text);
  invoiceId = created.body.facture.id;

  await pool.query(
    'UPDATE users SET entreprise_nom = ?, entreprise_adresse = ?, entreprise_telephone = ?, entreprise_email = ? WHERE id = ?',
    ['Entreprise modifiée', 'Nouvelle adresse', '+221770000099', 'new@example.test', userId]
  );
  await pool.query(
    'UPDATE clients SET nom = ?, email = ?, telephone = ?, adresse = ? WHERE id = ? AND user_id = ?',
    ['Client modifié', 'client-new@example.test', '+221780000099', 'Nouvelle ville', clientId, userId]
  );

  const detail = await request(app)
    .get('/api/factures/' + invoiceId)
    .set('Authorization', 'Bearer ' + token);
  assert.equal(detail.status, 200, detail.text);
  assert.equal(detail.body.issuer.entreprise_nom, 'Entreprise émettrice initiale');
  assert.equal(detail.body.issuer.entreprise_adresse, 'Dakar initial');
  assert.equal(detail.body.facture.client_nom, 'Client initial');
  assert.equal(detail.body.facture.client_email, 'client-initial@example.test');
  assert.equal(detail.body.lignes[0].designation, 'Prestation figée');
  assert.equal(detail.body.facture.statut, 'en_retard');

  const filtered = await request(app)
    .get('/api/factures?statut=en_retard')
    .set('Authorization', 'Bearer ' + token);
  assert.equal(filtered.status, 200, filtered.text);
  assert.ok(filtered.body.factures.some(row => Number(row.id) === Number(invoiceId)));

  const [[snapshotRow]] = await pool.query(
    'SELECT COUNT(*) AS total FROM facture_document_snapshots WHERE facture_id = ? AND user_id = ?',
    [invoiceId, userId]
  );
  assert.equal(Number(snapshotRow.total), 1);
  assert.equal(Object.prototype.hasOwnProperty.call(detail.body.facture, 'document_snapshot'), false);
});
