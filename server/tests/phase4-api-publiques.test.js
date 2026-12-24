const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment } = require('./setup');

// Couvre les deux fuites corrigées en Phase 4 (voir AUDIT_PRODUCTION.md §2.1 et §2.2). Même
// schéma que les autres fichiers d'intégration : nécessite une vraie base MySQL, donc non
// exécuté dans cet environnement — à lancer avec `npm test`.
describe('Phase 4 — API publiques : plus de fuite de données internes', () => {
  let userId, token, clientId, factureId, factureCode, devisId, devisCode;
  const email = emailDeTest('phase4');

  before(async () => {
    await setupTestDatabase();

    const inscription = await request(app)
      .post('/api/auth/register')
      .send({ nom: 'Testeur Phase4', email, password: 'motdepasse123', entreprise_nom: 'Boutique Phase4' , acceptTerms: true});
    userId = inscription.body.user.id;
    token = inscription.body.token;

    const client = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${token}`)
      .send({ nom: 'Client Public Test', email: 'client-public@exemple-test.com', telephone: '+221770000000', adresse: 'Dakar' });
    clientId = client.body.client.id;

    const facture = await request(app)
      .post('/api/factures')
      .set('Authorization', `Bearer ${token}`)
      .send({
        client_id: clientId,
        type: 'facture',
        date_emission: '2026-08-01',
        lignes: [{ designation: 'Prestation test', quantite: 1, prix_unitaire: 10000, tva: 18 }]
      });
    factureId = facture.body.facture.id;
    factureCode = facture.body.facture.verification_code;
    assert.ok(factureCode, 'la facture de test doit avoir un verification_code (généré à la création)');
    await pool.query('UPDATE factures SET devise = ?, montant_paye = ? WHERE id = ?', ['EUR', 3500, factureId]);

    const devis = await request(app).post('/api/factures').set('Authorization', `Bearer ${token}`).send({
      client_id: clientId, type: 'devis', date_validite: '2026-12-31',
      conditions_reglement: 'Offre valable jusqu’à la date indiquée.',
      lignes: [{ designation: 'Devis public test', quantite: 1, prix_unitaire: 25000, tva: 18 }]
    });
    assert.equal(devis.status, 201, devis.text);
    devisId = devis.body.facture.id;
    devisCode = devis.body.facture.verification_code;
    await pool.query('UPDATE factures SET devise = ? WHERE id = ?', ['USD', devisId]);
    // Ces modifications SQL directes simulent des documents historiques, sans instantané.
    await pool.query('DELETE FROM facture_document_snapshots WHERE facture_id IN (?, ?)', [factureId, devisId]);
  });

  after(async () => {
    await nettoyerUtilisateur(userId);
  });

  test('GET /public/verifier expose les montants et l’heure de vérification sans données client', async () => {
    const res = await request(app).get(`/api/public/verifier/${factureId}/${factureCode}`);
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.numero != null, true);
    assert.equal(res.body.type, 'facture');
    assert.equal(Number(res.body.total), 11800);
    assert.equal(res.body.devise, 'EUR');
    assert.equal(Number(res.body.montant_paye), 3500);
    assert.equal(Number(res.body.solde_restant), 8300);
    assert.ok(Number.isFinite(Date.parse(res.body.verifie_le)), 'verifie_le doit être un horodatage ISO valide');
    assert.equal(res.body.entreprise, 'Boutique Phase4');
    for (const field of ['verification_code', 'user_id', 'client_id', 'client_nom', 'client_email', 'client_telephone', 'client_adresse', 'lignes']) {
      assert.equal(Object.hasOwn(res.body, field), false, field + ' ne doit pas être exposé par la vérification publique');
    }
  });

  test('GET /public/verifier fonctionne aussi pour un devis et rejette un mauvais code', async () => {
    const devis = await request(app).get(`/api/public/verifier/${devisId}/${devisCode}`);
    assert.equal(devis.status, 200, devis.text);
    assert.equal(devis.body.type, 'devis');
    assert.equal(devis.body.devise, 'USD');
    assert.equal(Number(devis.body.montant_paye), 0);
    assert.equal(devis.body.solde_restant, null, 'un devis n’a pas de solde à payer');

    const invalide = await request(app).get(`/api/public/verifier/${factureId}/mauvais-code`);
    assert.equal(invalide.status, 404);
  });

  test('le PDF original reste inaccessible sans authentification', async () => {
    const res = await request(app).get(`/api/factures/${factureId}/pdf`);
    assert.equal(res.status, 401, res.text);
    assert.notEqual(res.headers['content-type'], 'application/pdf');
  });

  test('le code QR ne donne pas accès à la consultation complète ; un jeton dédié est requis', async () => {
    const refusQr = await request(app).get(`/api/public/consulter/${factureId}/${factureCode}`);
    assert.equal(refusQr.status, 404, 'le code QR ne doit pas ouvrir /public/consulter');

    const lien = await request(app)
      .post(`/api/factures/${factureId}/lien-consultation`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    assert.equal(lien.status, 201, lien.text);
    const consultationToken = new URL(lien.body.consultation_url).searchParams.get('code');
    assert.match(consultationToken || '', /^[a-f0-9]{64}$/i);
    assert.equal(consultationToken, lien.body.consultation_url.split('code=')[1]);
    const [[storedToken]] = await pool.query(
      'SELECT token_hash FROM facture_public_tokens WHERE facture_id = ? AND user_id = ? LIMIT 1',
      [factureId, userId]
    );
    assert.ok(storedToken, 'le hash du jeton doit être conservé');
    assert.notEqual(storedToken.token_hash, consultationToken, 'seul le hash doit être stocké, jamais le jeton en clair');

    const res = await request(app).get(`/api/public/consulter/${factureId}/${consultationToken}`);
    assert.equal(res.status, 200, res.text);
    assert.match(res.headers['cache-control'] || '', /no-store/i);
    assert.equal(res.body.facture.verification_code, undefined, 'verification_code ne doit pas apparaître dans la réponse publique');
    assert.equal(res.body.facture.user_id, undefined);
    assert.equal(res.body.facture.client_id, undefined);
    assert.equal(res.body.facture.id, undefined);
    assert.equal(res.body.facture.created_at, undefined);
    assert.equal(res.body.facture.entreprise_banque, undefined, 'les coordonnées bancaires ne doivent jamais sortir de l’API publique');
    assert.equal(res.body.facture.entreprise_rib, undefined, 'le RIB ne doit jamais sortir de l’API publique');
    // Les champs réellement utilisés par public/consulter.html doivent, eux, toujours être là.
    assert.ok(res.body.facture.numero, 'numero doit toujours être présent');
    assert.ok(res.body.facture.client_nom, 'client_nom doit toujours être présent');
    assert.equal(res.body.facture.client_nom, 'Client Public Test');
    assert.equal(Number(res.body.facture.total), 11800);
    assert.equal(res.body.facture.devise, 'EUR', 'la devise retournée doit être celle du document');
    assert.equal(res.body.facture.facture_template, 'classique');
    assert.equal(res.body.lignes.length, 1);
    assert.equal(res.body.lignes[0].designation, 'Prestation test');
    assert.equal(res.body.lignes[0].id, undefined, 'les colonnes id/facture_id des lignes ne sont plus exposées non plus');
    assert.equal(lien.body.consultation_url.includes(factureCode), false,
      'le lien de consultation ne doit jamais réutiliser le code QR');
  });

  test('la consultation publique d’un devis expose sa validité et sa devise', async () => {
    const lien = await request(app)
      .post(`/api/factures/${devisId}/lien-consultation`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    assert.equal(lien.status, 201, lien.text);
    const devisConsultationToken = new URL(lien.body.consultation_url).searchParams.get('code');
    const res = await request(app).get(`/api/public/consulter/${devisId}/${devisConsultationToken}`);
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.facture.type, 'devis');
    assert.equal(String(res.body.facture.date_validite).slice(0, 10), '2026-12-31');
    assert.equal(res.body.facture.devise, 'USD');
    assert.equal(res.body.facture.conditions_reglement, 'Offre valable jusqu’à la date indiquée.');
  });
  test('GET /public/consulter avec un mauvais code renvoie toujours 404 (comportement inchangé)', async () => {
    const res = await request(app).get(`/api/public/consulter/${factureId}/mauvais-code`);
    assert.equal(res.status, 404);
  });

  test('GET /auth/me ne renvoie plus reset_token_hash ni reset_token_expires', async () => {
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.user.reset_token_hash, undefined);
    assert.equal(res.body.user.reset_token_expires, undefined);
    assert.equal(res.body.user.password_hash, undefined, 'toujours absent, comportement déjà correct avant');
  });
});

// Fermeture des ressources après les hooks de nettoyage métier de ce fichier.
after(teardownTestEnvironment);
