const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const request = require('supertest');
const { app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment } = require('./setup');
const { hashToken } = require('../services/invoice-access');

// P0 — Le QR code imprimé sur une facture ne doit jamais ouvrir la consultation détaillée.
// Ces tests exigent une vraie base MySQL (comme les autres tests d'intégration).
describe('Confidentialité des QR codes et jetons privés de consultation', () => {
  const RIB = 'SN08 SN0100152000048500003035';
  const BANQUE = 'Banque Test Confidentielle';
  const CLIENT_EMAIL = 'client-prive@exemple-test.com';
  const CLIENT_TEL = '+221771112233';
  let ownerId, ownerToken, otherId, otherToken, factureId, qrCode, privateToken;

  before(async () => {
    await setupTestDatabase();
    const owner = await request(app).post('/api/auth/register').send({
      nom: 'Proprietaire QR', email: emailDeTest('qr-owner'), password: 'motdepasse123',
      entreprise_nom: 'Entreprise QR', acceptTerms: true
    });
    ownerId = owner.body.user.id;
    ownerToken = owner.body.token;
    await pool.query('UPDATE users SET entreprise_banque = ?, entreprise_rib = ? WHERE id = ?', [BANQUE, RIB, ownerId]);

    const other = await request(app).post('/api/auth/register').send({
      nom: 'Autre Entreprise', email: emailDeTest('qr-other'), password: 'motdepasse123', acceptTerms: true
    });
    otherId = other.body.user.id;
    otherToken = other.body.token;

    const client = await request(app).post('/api/clients').set('Authorization', `Bearer ${ownerToken}`)
      .send({ nom: 'Client Confidentiel', email: CLIENT_EMAIL, telephone: CLIENT_TEL, adresse: 'Dakar Plateau' });
    const facture = await request(app).post('/api/factures').set('Authorization', `Bearer ${ownerToken}`).send({
      client_id: client.body.client.id, type: 'facture',
      lignes: [{ designation: 'Prestation', quantite: 1, prix_unitaire: 10000, tva: 0 }]
    });
    assert.equal(facture.status, 201, facture.text);
    factureId = facture.body.facture.id;
    qrCode = facture.body.facture.verification_code;

    const access = await request(app).post(`/api/factures/${factureId}/acces-public`)
      .set('Authorization', `Bearer ${ownerToken}`).send({});
    assert.equal(access.status, 201, access.text);
    privateToken = new URL(access.body.url).searchParams.get('code');
  });

  after(async () => {
    await nettoyerUtilisateur(ownerId);
    await nettoyerUtilisateur(otherId);
    await teardownTestEnvironment();
  });

  test('le QR code permet toujours une vérification publique limitée', async () => {
    const res = await request(app).get(`/api/public/verifier/${factureId}/${qrCode}`);
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.entreprise, 'Entreprise QR');
    assert.equal(Number(res.body.total), 10000);
  });

  test('le même code QR ne donne plus accès à la consultation détaillée', async () => {
    const res = await request(app).get(`/api/public/consulter/${factureId}/${qrCode}`);
    assert.equal(res.status, 404, res.text);
    assert.equal(res.body.facture, undefined);
    assert.equal(res.body.lignes, undefined);
  });

  test('la vérification publique n’expose ni données client ni coordonnées bancaires', async () => {
    const res = await request(app).get(`/api/public/verifier/${factureId}/${qrCode}`);
    const raw = JSON.stringify(res.body);
    for (const secret of [CLIENT_EMAIL, CLIENT_TEL, 'Client Confidentiel', 'Dakar Plateau', RIB, BANQUE]) {
      assert.equal(raw.includes(secret), false, 'fuite dans /verifier : ' + secret);
    }
  });

  test('la consultation détaillée ne renvoie jamais banque, RIB, e-mail ni téléphone du client', async () => {
    const res = await request(app).get(`/api/public/consulter/${factureId}/${privateToken}`);
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.facture.client_nom, 'Client Confidentiel');
    const raw = JSON.stringify(res.body);
    for (const secret of [CLIENT_EMAIL, CLIENT_TEL, RIB, BANQUE]) {
      assert.equal(raw.includes(secret), false, 'fuite dans /consulter : ' + secret);
    }
    for (const field of ['entreprise_banque', 'entreprise_rib', 'client_email', 'client_telephone', 'verification_code']) {
      assert.equal(Object.hasOwn(res.body.facture, field), false, field);
    }
  });

  test('les réponses publiques sont non cachables', async () => {
    for (const url of [`/api/public/verifier/${factureId}/${qrCode}`, `/api/public/consulter/${factureId}/${privateToken}`, `/api/public/consulter/${factureId}/nimporte`]) {
      const res = await request(app).get(url);
      assert.match(res.headers['cache-control'] || '', /no-store/, url);
      assert.equal(res.headers['referrer-policy'], 'no-referrer');
    }
  });

  test('le jeton privé fait 32 octets et seule son empreinte est stockée', async () => {
    assert.match(privateToken, /^[a-f0-9]{64}$/);
    const [rows] = await pool.query('SELECT token_hash FROM facture_acces_publics WHERE facture_id = ?', [factureId]);
    assert.ok(rows.length >= 1);
    assert.ok(rows.some(row => row.token_hash === hashToken(privateToken)));
    assert.equal(rows.some(row => row.token_hash === privateToken), false, 'le jeton ne doit pas être stocké en clair');
  });

  test('un jeton valide pour une autre facture est refusé', async () => {
    const res = await request(app).get(`/api/public/consulter/${factureId + 999999}/${privateToken}`);
    assert.equal(res.status, 404);
  });

  test('un jeton expiré est refusé', async () => {
    const access = await request(app).post(`/api/factures/${factureId}/acces-public`).set('Authorization', `Bearer ${ownerToken}`).send({});
    const token = new URL(access.body.url).searchParams.get('code');
    assert.equal((await request(app).get(`/api/public/consulter/${factureId}/${token}`)).status, 200);
    await pool.query('UPDATE facture_acces_publics SET expires_at = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 MINUTE) WHERE token_hash = ?', [hashToken(token)]);
    assert.equal((await request(app).get(`/api/public/consulter/${factureId}/${token}`)).status, 404);
  });

  test('un utilisateur d’une autre entreprise ne peut ni émettre ni révoquer un accès', async () => {
    const issue = await request(app).post(`/api/factures/${factureId}/acces-public`).set('Authorization', `Bearer ${otherToken}`).send({});
    assert.equal(issue.status, 404);
    const revoke = await request(app).delete(`/api/factures/${factureId}/acces-public`).set('Authorization', `Bearer ${otherToken}`);
    assert.equal(revoke.status, 404);
    assert.equal((await request(app).get(`/api/public/consulter/${factureId}/${privateToken}`)).status, 200,
      'l’autre entreprise ne doit pas avoir pu révoquer le lien');
  });

  test('sans authentification, l’émission et la révocation sont refusées', async () => {
    assert.equal((await request(app).post(`/api/factures/${factureId}/acces-public`).send({})).status, 401);
    assert.equal((await request(app).delete(`/api/factures/${factureId}/acces-public`)).status, 401);
  });

  test('un jeton mal formé ou un ancien code court est refusé', async () => {
    for (const code of ['abc', 'a1b2c3d4e5', 'z'.repeat(64), '../etc/passwd']) {
      const res = await request(app).get(`/api/public/consulter/${factureId}/${encodeURIComponent(code)}`);
      assert.equal(res.status, 404, code);
    }
  });

  test('un jeton révoqué est refusé', async () => {
    const revoke = await request(app).delete(`/api/factures/${factureId}/acces-public`).set('Authorization', `Bearer ${ownerToken}`);
    assert.equal(revoke.status, 200, revoke.text);
    assert.ok(revoke.body.revoked >= 1);
    assert.equal((await request(app).get(`/api/public/consulter/${factureId}/${privateToken}`)).status, 404);
    // La vérification par QR reste disponible après révocation des accès détaillés.
    assert.equal((await request(app).get(`/api/public/verifier/${factureId}/${qrCode}`)).status, 200);
  });

  // Doit rester le dernier test : il épuise le quota du limiteur public de cette IP de test.
  test('les tentatives automatisées sont limitées (429)', async () => {
    let limited = false;
    for (let i = 0; i < 80 && !limited; i += 1) {
      const res = await request(app).get(`/api/public/consulter/${factureId}/${crypto.randomBytes(32).toString('hex')}`);
      if (res.status === 429) limited = true;
    }
    assert.equal(limited, true, 'le limiteur doit répondre 429 après trop de tentatives');
  });
});
