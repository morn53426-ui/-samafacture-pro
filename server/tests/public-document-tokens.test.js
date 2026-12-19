const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const request = require('supertest');
const {
  app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment
} = require('./setup');

function hashToken(token) {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

describe('Jetons publics des factures — QR minimal séparé de la consultation privée', () => {
  let userId, token, clientId, factureId, factureCode;
  const email = emailDeTest('public-tokens');

  async function createInvoice(label) {
    const response = await request(app)
      .post('/api/factures')
      .set('Authorization', `Bearer ${token}`)
      .send({
        client_id: clientId,
        type: 'facture',
        lignes: [{ designation: label, quantite: 1, prix_unitaire: 10000, tva: 0 }]
      });
    assert.equal(response.status, 201, response.text);
    return response.body.facture;
  }

  async function createConsultationLink(invoiceId) {
    const response = await request(app)
      .post(`/api/factures/${invoiceId}/lien-consultation`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    assert.equal(response.status, 201, response.text);
    const url = new URL(response.body.consultation_url);
    assert.equal(url.pathname, '/consulter.html');
    assert.equal(url.searchParams.get('id'), String(invoiceId));
    return url.searchParams.get('code');
  }

  before(async () => {
    await setupTestDatabase();
    const inscription = await request(app)
      .post('/api/auth/register')
      .send({
        nom: 'Testeur Jetons Publics',
        email,
        password: 'motdepasse123',
        entreprise_nom: 'Entreprise Jetons',
        acceptTerms: true
      });
    assert.equal(inscription.status, 201, inscription.text);
    userId = inscription.body.user.id;
    token = inscription.body.token;

    await pool.query(
      'UPDATE users SET entreprise_banque = ?, entreprise_rib = ? WHERE id = ?',
      ['Banque Secrète', 'SN00-0000-0000-0000', userId]
    );

    const client = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${token}`)
      .send({
        nom: 'Client Consultation',
        email: 'client-consultation@exemple-test.com',
        telephone: '+221770000001',
        adresse: 'Dakar'
      });
    assert.equal(client.status, 201, client.text);
    clientId = client.body.client.id;

    const facture = await createInvoice('Prestation initiale');
    factureId = facture.id;
    factureCode = facture.verification_code;
  });

  after(async () => {
    await nettoyerUtilisateur(userId);
  });

  test('le QR porte un code de 32 octets et ne révèle que des informations minimales', async () => {
    assert.match(factureCode || '', /^[a-f0-9]{64}$/);
    const res = await request(app).get(`/api/public/verifier/${factureId}/${factureCode}`);
    assert.equal(res.status, 200, res.text);
    assert.match(res.headers['cache-control'] || '', /no-store/i);
    assert.equal(Object.hasOwn(res.body, 'client_nom'), false);
    assert.equal(Object.hasOwn(res.body, 'client_email'), false);
    assert.equal(Object.hasOwn(res.body, 'entreprise_banque'), false);
    assert.equal(Object.hasOwn(res.body, 'verification_code'), false);

    const malformed = await request(app).get(`/api/public/verifier/${factureId}/code-invalide`);
    assert.equal(malformed.status, 404);
    assert.match(malformed.headers['cache-control'] || '', /no-store/i);
  });

  test('le code QR n’ouvre jamais la consultation complète', async () => {
    const res = await request(app).get(`/api/public/consulter/${factureId}/${factureCode}`);
    assert.equal(res.status, 404, 'le code QR ne doit pas être accepté par /public/consulter');
    assert.match(res.headers['cache-control'] || '', /no-store/i);
  });

  test('un jeton de consultation aléatoire est stocké haché, expire et se révoque', async () => {
    const consultToken = await createConsultationLink(factureId);
    assert.match(consultToken, /^[a-f0-9]{64}$/);
    assert.notEqual(consultToken, factureCode);
    const expectedHash = hashToken(consultToken);

    const [rows] = await pool.query(
      'SELECT token_hash FROM facture_public_tokens WHERE facture_id = ? AND user_id = ?',
      [factureId, userId]
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].token_hash, expectedHash);
    assert.equal(rows.some(row => row.token_hash === consultToken), false,
      'le jeton en clair ne doit jamais être stocké');

    const ok = await request(app).get(`/api/public/consulter/${factureId}/${consultToken}`);
    assert.equal(ok.status, 200, ok.text);
    assert.match(ok.headers['cache-control'] || '', /no-store/i);
    assert.equal(ok.body.facture.entreprise_banque, undefined);
    assert.equal(ok.body.facture.entreprise_rib, undefined);
    assert.equal(ok.body.facture.verification_code, undefined);
    assert.equal(ok.body.facture.client_nom, 'Client Consultation');
    assert.equal(ok.body.lignes.length, 1);

    // Un jeton émis pour cette facture ne doit pas donner accès à une autre facture.
    const autre = await createInvoice('Autre document');
    const croise = await request(app).get(`/api/public/consulter/${autre.id}/${consultToken}`);
    assert.equal(croise.status, 404);

    // Expiration : la ligne est conservée, mais le jeton n'est plus accepté.
    await pool.query(
      'UPDATE facture_public_tokens SET expires_at = DATE_SUB(NOW(), INTERVAL 1 DAY) WHERE facture_id = ? AND token_hash = ?',
      [factureId, expectedHash]
    );
    const expire = await request(app).get(`/api/public/consulter/${factureId}/${consultToken}`);
    assert.equal(expire.status, 404);

    // Un nouveau lien fonctionne puis peut être révoqué sans suppression de données.
    const secondToken = await createConsultationLink(factureId);
    const avantRevocation = await request(app).get(`/api/public/consulter/${factureId}/${secondToken}`);
    assert.equal(avantRevocation.status, 200, avantRevocation.text);

    const revocation = await request(app)
      .delete(`/api/factures/${factureId}/liens-consultation`)
      .set('Authorization', `Bearer ${token}`);
    assert.equal(revocation.status, 200, revocation.text);
    assert.ok(revocation.body.revoked >= 1);
    const apresRevocation = await request(app).get(`/api/public/consulter/${factureId}/${secondToken}`);
    assert.equal(apresRevocation.status, 404);
  });

  test('les anciens liens de consultation à 10 caractères restent tolérés en transition puis s’arrêtent', async () => {
    const legacyFacture = await createInvoice('Document historique');
    const legacyCode = '0123456789';

    // Simule une facture migrée avant la séparation des jetons : ancien code à 10 hex,
    // marqueur de compatibilité activé, aucun jeton de consultation encore émis.
    await pool.query(
      'UPDATE factures SET verification_code = ?, legacy_consultation_allowed = 1 WHERE id = ? AND user_id = ?',
      [legacyCode, legacyFacture.id, userId]
    );

    const verifLegacy = await request(app).get(`/api/public/verifier/${legacyFacture.id}/${legacyCode}`);
    assert.equal(verifLegacy.status, 200, verifLegacy.text);

    const consultLegacy = await request(app).get(`/api/public/consulter/${legacyFacture.id}/${legacyCode}`);
    assert.equal(consultLegacy.status, 200, consultLegacy.text);

    // Dès qu'un nouveau jeton de consultation est émis, le code QR historique ne peut plus
    // ouvrir la consultation complète.
    const nouveauJeton = await createConsultationLink(legacyFacture.id);
    const legacyApres = await request(app).get(`/api/public/consulter/${legacyFacture.id}/${legacyCode}`);
    assert.equal(legacyApres.status, 404);
    const nouveauOk = await request(app).get(`/api/public/consulter/${legacyFacture.id}/${nouveauJeton}`);
    assert.equal(nouveauOk.status, 200, nouveauOk.text);
  });

  test('un document historique sans marqueur de compatibilité n’accepte pas son code QR pour la consultation', async () => {
    const legacyFacture = await createInvoice('Document sans compatibilité');
    const legacyCode = 'abcdef0123';
    await pool.query(
      'UPDATE factures SET verification_code = ?, legacy_consultation_allowed = 0 WHERE id = ? AND user_id = ?',
      [legacyCode, legacyFacture.id, userId]
    );
    const refus = await request(app).get(`/api/public/consulter/${legacyFacture.id}/${legacyCode}`);
    assert.equal(refus.status, 404);
  });
});

after(teardownTestEnvironment);
