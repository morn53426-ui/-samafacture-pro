const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment } = require('./setup');

// Un champ obligatoire à la création (nom, libellé) doit le rester à la mise à jour.
// Bug trouvé lors d'une re-vérification : `{ nom: "" }` sur PUT passait `nom ?? existing.nom`,
// qui ne bloque que null/undefined — une chaîne vide explicite écrasait silencieusement la
// valeur existante, sans jamais déclencher l'erreur 400 pourtant appliquée à la création.
describe('Les champs obligatoires ne peuvent pas être vidés via PUT', () => {
  let userId, token, clientId, produitId, depenseId;

  before(async () => {
    await setupTestDatabase();
    const inscription = await request(app)
      .post('/api/auth/register')
      .send({ nom: 'Testeur Validation', email: emailDeTest('validation'), password: 'motdepasse123' , acceptTerms: true});
    userId = inscription.body.user.id;
    token = inscription.body.token;

    const client = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${token}`)
      .send({ nom: 'Client Original' });
    clientId = client.body.client.id;

    const produit = await request(app)
      .post('/api/produits')
      .set('Authorization', `Bearer ${token}`)
      .send({ nom: 'Produit Original', prix_ht: 1000, tva: 18 });
    produitId = produit.body.produit.id;

    const depense = await request(app)
      .post('/api/depenses')
      .set('Authorization', `Bearer ${token}`)
      .send({ libelle: 'Dépense Originale', montant: 500 });
    depenseId = depense.body.depense.id;
  });

  after(async () => {
    await nettoyerUtilisateur(userId);
  });

  test('PUT /clients/:id avec nom vide est refusé (400), le nom existant est conservé', async () => {
    const res = await request(app)
      .put(`/api/clients/${clientId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ nom: '' });
    assert.equal(res.status, 400);

    const detail = await request(app).get(`/api/clients/${clientId}`).set('Authorization', `Bearer ${token}`);
    assert.equal(detail.body.client.nom, 'Client Original');
  });

  test('PUT /produits/:id avec nom vide est refusé (400), le nom existant est conservé', async () => {
    const res = await request(app)
      .put(`/api/produits/${produitId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ nom: '' });
    assert.equal(res.status, 400);

    const detail = await request(app).get('/api/produits').set('Authorization', `Bearer ${token}`);
    const produit = detail.body.produits.find(p => p.id === produitId);
    assert.equal(produit.nom, 'Produit Original');
  });

  test('PUT /depenses/:id avec libellé vide est refusé (400), le libellé existant est conservé', async () => {
    const res = await request(app)
      .put(`/api/depenses/${depenseId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ libelle: '' });
    assert.equal(res.status, 400);

    const [rows] = await pool.query('SELECT libelle FROM depenses WHERE id = ?', [depenseId]);
    assert.equal(rows[0].libelle, 'Dépense Originale');
  });

  test('en revanche, omettre le champ (ne pas le fournir) laisse la valeur existante intacte, sans erreur', async () => {
    const res = await request(app)
      .put(`/api/clients/${clientId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ email: 'nouveau@exemple.com' }); // nom omis, pas vide
    assert.equal(res.status, 200);
    assert.equal(res.body.client.nom, 'Client Original');
    assert.equal(res.body.client.email, 'nouveau@exemple.com');
  });

  // Avant correctif : un montant négatif, "abc" ou {} passait le test `!montant`, puis
  // positiveNumber(..., 0) enregistrait silencieusement 0 (ou l'ancienne valeur au PUT).
  test('POST /depenses refuse un montant négatif, nul ou non numérique', async () => {
    for (const montant of [-500, 0, 'abc', {}, []]) {
      const res = await request(app)
        .post('/api/depenses')
        .set('Authorization', `Bearer ${token}`)
        .send({ libelle: 'Dépense invalide', montant });
      assert.equal(res.status, 400, `montant ${JSON.stringify(montant)} : ${res.text}`);
    }
    const [[stored]] = await pool.query(
      "SELECT COUNT(*) AS n FROM depenses WHERE user_id = ? AND libelle = 'Dépense invalide'",
      [userId]
    );
    assert.equal(Number(stored.n), 0, 'aucune dépense invalide ne doit être enregistrée');
  });

  test('POST /depenses refuse une date impossible ou mal formée (400, pas 500)', async () => {
    for (const date_depense of ['2026-02-30', '2026-13-01', 'abc', '22/11/2026']) {
      const res = await request(app)
        .post('/api/depenses')
        .set('Authorization', `Bearer ${token}`)
        .send({ libelle: 'Date invalide', montant: 100, date_depense });
      assert.equal(res.status, 400, `${date_depense} : ${res.text}`);
    }
    const accepted = await request(app)
      .post('/api/depenses')
      .set('Authorization', `Bearer ${token}`)
      .send({ libelle: 'Date valide', montant: 100, date_depense: '2026-11-22' });
    assert.equal(accepted.status, 201, accepted.text);
    assert.equal(String(accepted.body.depense.date_depense).slice(0, 10), '2026-11-22');
  });

  test('PUT /depenses/:id refuse un montant ou une date invalides au lieu de conserver l’ancienne valeur', async () => {
    for (const montant of [-1, 'abc', {}]) {
      const res = await request(app)
        .put(`/api/depenses/${depenseId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ montant });
      assert.equal(res.status, 400, `montant ${JSON.stringify(montant)} : ${res.text}`);
    }
    const invalidDate = await request(app)
      .put(`/api/depenses/${depenseId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ date_depense: '2026-02-30' });
    assert.equal(invalidDate.status, 400, invalidDate.text);

    const [rows] = await pool.query('SELECT montant FROM depenses WHERE id = ?', [depenseId]);
    assert.equal(Number(rows[0].montant), 500, 'la dépense existante reste inchangée');
  });

  test('POST /depenses refuse les montants coercés, sous-centime et les textes hors bornes', async () => {
    const [[avant]] = await pool.query('SELECT COUNT(*) AS n FROM depenses WHERE user_id = ?', [userId]);
    for (const montant of [[5], 0.001, true, { valeur: 5 }, '1e3']) {
      const res = await request(app)
        .post('/api/depenses')
        .set('Authorization', `Bearer ${token}`)
        .send({ libelle: 'Montant invalide', montant });
      assert.equal(res.status, 400, `montant ${JSON.stringify(montant)} : ${res.text}`);
    }
    const textesInvalides = [
      { libelle: 'a'.repeat(191), montant: 100 },
      { libelle: 'x', montant: 100, categorie: 'c'.repeat(101) },
      { libelle: 'y', montant: 100, notes: 'n'.repeat(2001) },
      { libelle: ['tableau'], montant: 100 },
      { libelle: 'Date coercée', montant: 100, date_depense: ['2026-11-22'] }
    ];
    for (const payload of textesInvalides) {
      const res = await request(app)
        .post('/api/depenses')
        .set('Authorization', `Bearer ${token}`)
        .send(payload);
      assert.equal(res.status, 400, `${JSON.stringify(payload).slice(0, 80)} : ${res.text}`);
    }
    const [[apres]] = await pool.query('SELECT COUNT(*) AS n FROM depenses WHERE user_id = ?', [userId]);
    assert.equal(Number(apres.n), Number(avant.n), 'aucune dépense invalide ne doit être enregistrée');

    const valide = await request(app)
      .post('/api/depenses')
      .set('Authorization', `Bearer ${token}`)
      .send({
        libelle: 'a'.repeat(190),
        montant: '10.50',
        categorie: 'c'.repeat(100),
        notes: 'n'.repeat(2000)
      });
    assert.equal(valide.status, 201, valide.text);
    assert.equal(Number(valide.body.depense.montant), 10.5);
  });

  test('PUT /depenses/:id refuse les coercions et textes hors bornes', async () => {
    for (const montant of [[5], 0.001, true]) {
      const res = await request(app)
        .put(`/api/depenses/${depenseId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ montant });
      assert.equal(res.status, 400, `montant ${JSON.stringify(montant)} : ${res.text}`);
    }
    const payloads = [
      { libelle: 'a'.repeat(191) },
      { libelle: '   ' },
      { categorie: 'c'.repeat(101) },
      { notes: 'n'.repeat(2001) },
      { date_depense: ['2026-11-22'] }
    ];
    for (const payload of payloads) {
      const res = await request(app)
        .put(`/api/depenses/${depenseId}`)
        .set('Authorization', `Bearer ${token}`)
        .send(payload);
      assert.equal(res.status, 400, `${JSON.stringify(payload).slice(0, 80)} : ${res.text}`);
    }
    const [rows] = await pool.query('SELECT libelle, montant FROM depenses WHERE id = ?', [depenseId]);
    assert.equal(rows[0].libelle, 'Dépense Originale');
    assert.equal(Number(rows[0].montant), 500);
  });
});

// Fermeture des ressources après les hooks de nettoyage métier de ce fichier.
after(teardownTestEnvironment);
