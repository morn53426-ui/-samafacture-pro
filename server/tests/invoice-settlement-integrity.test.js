const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const {
  app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment
} = require('./setup');

describe('Intégrité des règlements de facture', () => {
  let userId;
  let token;
  let clientId;

  before(async () => {
    await setupTestDatabase();
    const registration = await request(app)
      .post('/api/auth/register')
      .send({
        nom: 'Compte intégrité règlements',
        email: emailDeTest('invoice-settlement-integrity'),
        password: 'motdepasse123',
        acceptTerms: true
      });
    assert.equal(registration.status, 201, registration.text);
    userId = registration.body.user.id;
    token = registration.body.token;
    await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [userId]);

    const client = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${token}`)
      .send({ nom: 'Client règlements' });
    assert.equal(client.status, 201, client.text);
    clientId = client.body.client.id;
  });

  after(async () => {
    await nettoyerUtilisateur(userId);
  });

  async function createDocument(type = 'facture', amount = 1000, targetClientId = clientId) {
    const response = await request(app)
      .post('/api/factures')
      .set('Authorization', `Bearer ${token}`)
      .send({
        client_id: targetClientId,
        type,
        lignes: [{ designation: 'Prestation', quantite: 1, prix_unitaire: amount, tva: 0 }]
      });
    assert.equal(response.status, 201, response.text);
    return response.body.facture;
  }

  test('le relevé client signale le paiement d’une facture annulée', async () => {
    const client = await request(app).post('/api/clients').set('Authorization', `Bearer ${token}`).send({ nom: 'Client relevé annulé' });
    const facture = await createDocument('facture', 300, client.body.client.id);
    const paiement = await request(app).post(`/api/factures/${facture.id}/paiements`)
      .set('Authorization', `Bearer ${token}`).send({ montant: 100, methode: 'Virement' });
    assert.equal(paiement.status, 201, paiement.text);
    const lire = () => request(app).get(`/api/pro/clients/${client.body.client.id}/statement`).set('Authorization', `Bearer ${token}`);
    assert.equal(Number((await lire()).body.paiements[0].facture_annulee), 0);
    // État historique posé directement : on teste l'affichage, pas la procédure d'annulation.
    await pool.query("UPDATE factures SET statut = 'annulee' WHERE id = ? AND user_id = ?", [facture.id, userId]);
    const apres = await lire();
    assert.equal(Number(apres.body.paiements[0].facture_annulee), 1);
    assert.equal(Number(apres.body.total_paye), 0);
  });

  test('une facture impayée ne peut pas être forcée au statut payée', async () => {
    const facture = await createDocument('facture', 1500);
    const response = await request(app)
      .put(`/api/factures/${facture.id}/statut`)
      .set('Authorization', `Bearer ${token}`)
      .send({ statut: 'payee' });

    assert.equal(response.status, 409, response.text);
    assert.equal(response.body.code, 'PAIEMENT_INCOMPLET');
    const [[stored]] = await pool.query(
      'SELECT statut, montant_paye FROM factures WHERE id = ? AND user_id = ?',
      [facture.id, userId]
    );
    assert.equal(stored.statut, 'en_attente');
    assert.equal(Number(stored.montant_paye), 0);
  });

  test('une clé de paiement concurrente ne crée qu’un règlement et ne peut pas être réutilisée sur une autre facture', async () => {
    const factureA = await createDocument('facture', 1000);
    const factureB = await createDocument('facture', 1000);
    const key = `payment-key-${Date.now()}-invoice`;
    const payA = () => request(app)
      .post(`/api/factures/${factureA.id}/paiements`)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', key)
      .send({ montant: 250, methode: '  Espèces  ', reference: '  reçu  ' });

    const [first, concurrentReplay] = await Promise.all([payA(), payA()]);
    assert.ok([200, 201].includes(first.status), first.text);
    assert.ok([200, 201].includes(concurrentReplay.status), concurrentReplay.text);
    assert.equal(first.body.facture.id, factureA.id);
    assert.equal(concurrentReplay.body.facture.id, factureA.id);

    const [[storedPayment]] = await pool.query(
      'SELECT COUNT(*) AS n, SUM(montant) AS total FROM paiements WHERE user_id = ? AND idempotency_key = ?',
      [userId, key]
    );
    assert.equal(Number(storedPayment.n), 1);
    assert.equal(Number(storedPayment.total), 250);

    const reused = await request(app)
      .post(`/api/factures/${factureB.id}/paiements`)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', key)
      .send({ montant: 250, methode: 'Espèces' });
    assert.equal(reused.status, 409, reused.text);
    assert.equal(reused.body.code, 'IDEMPOTENCY_KEY_REUTILISEE');
  });

  test('deux paiements partiels concurrents avec des clés différentes ne dépassent jamais le solde', async () => {
    const facture = await createDocument('facture', 1000);
    const requestPayment = (suffix) => request(app)
      .post(`/api/factures/${facture.id}/paiements`)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', `concurrent-balance-${Date.now()}-${suffix}`)
      .send({ montant: 600, methode: 'virement', reference: `RACE-${suffix}` });

    const [first, second] = await Promise.all([
      requestPayment('A'),
      requestPayment('B')
    ]);

    assert.deepEqual(
      [first.status, second.status].sort((a, b) => a - b),
      [201, 400],
      'une requête doit être validée et l’autre refusée après relecture du solde sous verrou'
    );

    const [[stored]] = await pool.query(
      `SELECT
         f.montant_paye,
         f.statut,
         (SELECT COUNT(*) FROM paiements p WHERE p.user_id = f.user_id AND p.facture_id = f.id) AS payment_count,
         (SELECT COALESCE(SUM(p.montant), 0) FROM paiements p WHERE p.user_id = f.user_id AND p.facture_id = f.id) AS payments_total
       FROM factures f
       WHERE f.id = ? AND f.user_id = ?`,
      [facture.id, userId]
    );

    assert.equal(Number(stored.payment_count), 1, 'un seul règlement concurrent doit être enregistré');
    assert.equal(Number(stored.payments_total), 600);
    assert.equal(Number(stored.montant_paye), 600);
    assert.equal(stored.statut, 'en_attente');
    assert.ok(Number(stored.montant_paye) <= Number(facture.total), 'le total encaissé ne doit jamais dépasser le TTC');
  });

  test('les montants de paiement sont normalisés au centime avant le calcul du solde', async () => {
    const facture = await createDocument('facture', 10.01);
    const first = await request(app)
      .post(`/api/factures/${facture.id}/paiements`)
      .set('Authorization', `Bearer ${token}`)
      .send({ montant: 5.005, methode: 'Espèces' });
    assert.equal(first.status, 201, first.text);
    assert.equal(Number(first.body.facture.montant_paye), 5.01);

    const second = await request(app)
      .post(`/api/factures/${facture.id}/paiements`)
      .set('Authorization', `Bearer ${token}`)
      .send({ montant: 5, methode: 'Espèces' });
    assert.equal(second.status, 201, second.text);
    assert.equal(Number(second.body.facture.montant_paye), 10.01);
    assert.equal(second.body.facture.statut, 'payee');

    const status = await request(app)
      .put(`/api/factures/${facture.id}/statut`)
      .set('Authorization', `Bearer ${token}`)
      .send({ statut: 'payee' });
    assert.equal(status.status, 200, status.text);
  });

  test('un avoir validé réduit le solde dû et le plafond de règlement sans devenir un encaissement', async () => {
    const facture = await createDocument('facture', 1000);
    const draft = await request(app)
      .post('/api/pro/credit-notes')
      .set('Authorization', `Bearer ${token}`)
      .send({ facture_id: facture.id, montant: 300, motif: 'Réduction commerciale après facturation' });
    assert.equal(draft.status, 201, draft.text);

    const beforeValidation = await request(app)
      .get(`/api/factures/${facture.id}`)
      .set('Authorization', `Bearer ${token}`);
    assert.equal(beforeValidation.status, 200, beforeValidation.text);
    assert.equal(Number(beforeValidation.body.facture.solde_restant), 1000,
      'un avoir en brouillon ne doit pas réduire la créance');

    const validated = await request(app)
      .put(`/api/pro/credit-notes/${draft.body.id}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ statut: 'valide' });
    assert.equal(validated.status, 200, validated.text);
    assert.equal(Number(validated.body.montant_avoirs_valides), 300);
    assert.equal(Number(validated.body.total_net_ttc), 700);
    assert.equal(Number(validated.body.solde_restant), 700);
    assert.equal(Number(validated.body.solde_crediteur_client), 0);

    const cancellation = await request(app)
      .put(`/api/factures/${facture.id}/statut`)
      .set('Authorization', `Bearer ${token}`)
      .send({ statut: 'annulee' });
    assert.equal(cancellation.status, 409, cancellation.text);
    assert.equal(cancellation.body.code, 'AVOIR_VALIDE_BLOQUE_ANNULATION');

    const accountingSummary = await request(app)
      .get('/api/rapports/comptabilite')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(accountingSummary.status, 200, accountingSummary.text);
    assert.ok(Number(accountingSummary.body.factures_ttc_hors_annulees) >= 1000);
    assert.equal(Number(accountingSummary.body.avoirs_valides_ttc), 300);
    assert.equal(
      Number(accountingSummary.body.ventes_nettes_ttc_apres_avoirs),
      Number(accountingSummary.body.factures_ttc_hors_annulees) - 300
    );
    assert.equal(accountingSummary.body.ventilation_tva_avoirs_disponible, false);

    const salesSummary = await request(app)
      .get(`/api/pro/reports/custom?group_by=client&client_id=${clientId}`)
      .set('Authorization', `Bearer ${token}`);
    assert.equal(salesSummary.status, 200, salesSummary.text);
    assert.equal(salesSummary.body.rows.length, 1);
    assert.equal(Number(salesSummary.body.rows[0].avoirs_valides_ttc), 300);
    assert.equal(
      Number(salesSummary.body.rows[0].ventes_nettes_ttc),
      Number(salesSummary.body.rows[0].total_facture_ttc) - 300
    );

    const overpayment = await request(app)
      .post(`/api/factures/${facture.id}/paiements`)
      .set('Authorization', `Bearer ${token}`)
      .send({ montant: 800, methode: 'Espèces' });
    assert.equal(overpayment.status, 400, overpayment.text);

    const payment = await request(app)
      .post(`/api/factures/${facture.id}/paiements`)
      .set('Authorization', `Bearer ${token}`)
      .send({ montant: 700, methode: 'Espèces' });
    assert.equal(payment.status, 201, payment.text);
    assert.equal(Number(payment.body.facture.montant_paye), 700,
      'montant_paye doit contenir uniquement le paiement effectivement reçu');
    assert.equal(Number(payment.body.facture.montant_avoirs_valides), 300);
    assert.equal(Number(payment.body.facture.solde_restant), 0);
    assert.equal(payment.body.facture.etat_reglement, 'soldee');
  });

  test('un avoir intégral ne devient pas un paiement et ne permet pas le statut payée', async () => {
    const facture = await createDocument('facture', 1000);
    const draft = await request(app)
      .post('/api/pro/credit-notes')
      .set('Authorization', `Bearer ${token}`)
      .send({ facture_id: facture.id, montant: 1000, motif: 'Annulation totale de la vente par réduction' });
    assert.equal(draft.status, 201, draft.text);

    const validated = await request(app)
      .put(`/api/pro/credit-notes/${draft.body.id}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ statut: 'valide' });
    assert.equal(validated.status, 200, validated.text);
    assert.equal(validated.body.etat_reglement, 'soldee_par_avoir');
    assert.equal(Number(validated.body.solde_restant), 0);

    const paidStatus = await request(app)
      .put(`/api/factures/${facture.id}/statut`)
      .set('Authorization', `Bearer ${token}`)
      .send({ statut: 'payee' });
    assert.equal(paidStatus.status, 409, paidStatus.text);
    assert.equal(paidStatus.body.code, 'FACTURE_SOLDEE_PAR_AVOIR');

    const detail = await request(app)
      .get(`/api/factures/${facture.id}`)
      .set('Authorization', `Bearer ${token}`);
    assert.equal(detail.status, 200, detail.text);
    assert.equal(detail.body.facture.etat_reglement, 'soldee_par_avoir');
    assert.equal(Number(detail.body.facture.montant_paye), 0);
    assert.equal(detail.body.facture.statut, 'en_attente');
  });

  test('un avoir validé après règlement fait apparaître un crédit client sans rembourser fictivement le paiement', async () => {
    const facture = await createDocument('facture', 1000);
    const payment = await request(app)
      .post(`/api/factures/${facture.id}/paiements`)
      .set('Authorization', `Bearer ${token}`)
      .send({ montant: 1000, methode: 'Virement', reference: 'REGLEMENT-AVANT-AVOIR' });
    assert.equal(payment.status, 201, payment.text);

    const draft = await request(app)
      .post('/api/pro/credit-notes')
      .set('Authorization', `Bearer ${token}`)
      .send({ facture_id: facture.id, montant: 250, motif: 'Réduction accordée après paiement' });
    assert.equal(draft.status, 201, draft.text);

    const validated = await request(app)
      .put(`/api/pro/credit-notes/${draft.body.id}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ statut: 'valide' });
    assert.equal(validated.status, 200, validated.text);
    assert.equal(Number(validated.body.solde_restant), 0);
    assert.equal(Number(validated.body.solde_crediteur_client), 250);
    assert.equal(validated.body.etat_reglement, 'credit_client');

    const detail = await request(app)
      .get(`/api/factures/${facture.id}`)
      .set('Authorization', `Bearer ${token}`);
    assert.equal(detail.status, 200, detail.text);
    assert.equal(Number(detail.body.facture.montant_paye), 1000,
      'valider un avoir ne doit pas modifier le montant réellement encaissé');
    assert.equal(Number(detail.body.facture.solde_crediteur_client), 250);

    const [[cash]] = await pool.query(
      'SELECT COUNT(*) AS total FROM pro_refund_requests r JOIN paiements p ON p.id = r.paiement_id WHERE p.user_id = ? AND p.facture_id = ?',
      [userId, facture.id]
    );
    assert.equal(Number(cash.total), 0,
      'un avoir ne doit pas créer une demande de remboursement automatique');
  });

  test('un avoir validé réduit le solde dû sans diminuer les encaissements', async () => {
    const statementClient = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${token}`)
      .send({ nom: 'Client relevé isolé avoir' });
    assert.equal(statementClient.status, 201, statementClient.text);
    const statementClientId = statementClient.body.client.id;
    const facture = await createDocument('facture', 1000, statementClientId);
    const paiement = await request(app)
      .post(`/api/factures/${facture.id}/paiements`)
      .set('Authorization', `Bearer ${token}`)
      .send({ montant: 400, methode: 'Virement', reference: 'TEST-ACOMPTE-AVOIR' });
    assert.equal(paiement.status, 201, paiement.text);

    const avoir = await request(app)
      .post('/api/pro/credit-notes')
      .set('Authorization', `Bearer ${token}`)
      .send({ facture_id: facture.id, montant: 200, motif: 'Réduction commerciale validée après facturation' });
    assert.equal(avoir.status, 201, avoir.text);

    const beforeValidation = await request(app)
      .get('/api/factures?type=facture')
      .set('Authorization', `Bearer ${token}`);
    const draftInvoice = beforeValidation.body.factures.find(row => Number(row.id) === Number(facture.id));
    assert.equal(Number(draftInvoice.solde_restant), 600,
      'un avoir en brouillon ne doit pas réduire la créance');

    const validation = await request(app)
      .put(`/api/pro/credit-notes/${avoir.body.id}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ statut: 'valide' });
    assert.equal(validation.status, 200, validation.text);
    assert.equal(Number(validation.body.montant_avoirs_valides), 200);
    assert.equal(Number(validation.body.total_net_ttc), 800);
    assert.equal(Number(validation.body.solde_restant), 400);
    assert.equal(Number(validation.body.solde_crediteur_client), 0);

    const afterValidation = await request(app)
      .get('/api/factures?type=facture')
      .set('Authorization', `Bearer ${token}`);
    const adjustedInvoice = afterValidation.body.factures.find(row => Number(row.id) === Number(facture.id));
    assert.equal(Number(adjustedInvoice.total), 1000);
    assert.equal(Number(adjustedInvoice.montant_paye), 400,
      'un avoir ne doit jamais être comptabilisé comme un encaissement');
    assert.equal(Number(adjustedInvoice.solde_restant), 400);
    assert.equal(Number(adjustedInvoice.total_net_ttc), 800);

    const excessivePayment = await request(app)
      .post(`/api/factures/${facture.id}/paiements`)
      .set('Authorization', `Bearer ${token}`)
      .send({ montant: 401, methode: 'Virement' });
    assert.equal(excessivePayment.status, 400, excessivePayment.text);

    const finalPayment = await request(app)
      .post(`/api/factures/${facture.id}/paiements`)
      .set('Authorization', `Bearer ${token}`)
      .send({ montant: 400, methode: 'Virement' });
    assert.equal(finalPayment.status, 201, finalPayment.text);
    assert.equal(Number(finalPayment.body.facture.montant_paye), 800);
    assert.equal(Number(finalPayment.body.facture.solde_restant), 0);
    assert.equal(finalPayment.body.facture.statut, 'payee');

    const statement = await request(app)
      .get(`/api/pro/clients/${statementClientId}/statement`)
      .set('Authorization', `Bearer ${token}`);
    assert.equal(statement.status, 200, statement.text);
    assert.equal(Number(statement.body.total_avoirs), 200);
    assert.equal(Number(statement.body.solde), 0);
    assert.equal(statement.body.avoirs.length, 1);
  });

  test('un avoir validé après encaissement intégral crée un crédit client et non un faux remboursement', async () => {
    const facture = await createDocument('facture', 1000);
    const paiement = await request(app)
      .post(`/api/factures/${facture.id}/paiements`)
      .set('Authorization', `Bearer ${token}`)
      .send({ montant: 1000, methode: 'Espèces', reference: 'TEST-CREDIT-CLIENT' });
    assert.equal(paiement.status, 201, paiement.text);

    const avoir = await request(app)
      .post('/api/pro/credit-notes')
      .set('Authorization', `Bearer ${token}`)
      .send({ facture_id: facture.id, montant: 250, motif: 'Réduction commerciale après règlement' });
    assert.equal(avoir.status, 201, avoir.text);
    const validation = await request(app)
      .put(`/api/pro/credit-notes/${avoir.body.id}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ statut: 'valide' });
    assert.equal(validation.status, 200, validation.text);
    assert.equal(Number(validation.body.solde_restant), 0);
    assert.equal(Number(validation.body.solde_crediteur_client), 250);
    assert.equal(validation.body.etat_reglement, 'credit_client');

    const detail = await request(app)
      .get(`/api/factures/${facture.id}`)
      .set('Authorization', `Bearer ${token}`);
    assert.equal(detail.status, 200, detail.text);
    assert.equal(Number(detail.body.facture.montant_paye), 1000);
    assert.equal(Number(detail.body.facture.total_net_ttc), 750);
    assert.equal(Number(detail.body.facture.solde_crediteur_client), 250);

    const [[payments]] = await pool.query(
      'SELECT COUNT(*) AS n FROM paiements WHERE user_id = ? AND facture_id = ?',
      [userId, facture.id]
    );
    assert.equal(Number(payments.n), 1,
      'la validation de l’avoir ne doit pas créer ou simuler un remboursement en espèces');
  });

  test('un devis et une facture annulée ne peuvent pas recevoir de règlement', async () => {
    const devis = await createDocument('devis', 1000);
    const paiementDevis = await request(app)
      .post(`/api/factures/${devis.id}/paiements`)
      .set('Authorization', `Bearer ${token}`)
      .send({ montant: 100, methode: 'Espèces' });
    assert.equal(paiementDevis.status, 409, paiementDevis.text);
    assert.equal(paiementDevis.body.code, 'FACTURE_NON_ENCAISSABLE');

    const facture = await createDocument('facture', 1000);
    const annulation = await request(app)
      .put(`/api/factures/${facture.id}/statut`)
      .set('Authorization', `Bearer ${token}`)
      .send({ statut: 'annulee' });
    assert.equal(annulation.status, 200, annulation.text);

    const paiementAnnule = await request(app)
      .post(`/api/factures/${facture.id}/paiements`)
      .set('Authorization', `Bearer ${token}`)
      .send({ montant: 100, methode: 'Espèces' });
    assert.equal(paiementAnnule.status, 409, paiementAnnule.text);
    assert.equal(paiementAnnule.body.code, 'FACTURE_NON_ENCAISSABLE');
  });
});

after(teardownTestEnvironment);
