const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
// Ces scénarios valident l'absence de SMTP : ne jamais utiliser les identifiants éventuels
// du .env local et ne jamais envoyer de vrais emails pendant les tests.
process.env.SMTP_HOST = '';
process.env.SMTP_USER = '';
process.env.SMTP_PASSWORD = '';
const { app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment } = require('./setup');
const { verifierFacturesRecurrentes } = require('../config/scheduler');
const { dispatchPendingEmails } = require('../email-outbox');
const { decryptEmailPayload } = require('../utils/email-outbox-crypto');

// L'envoi email est opt-in par modèle (envoi_auto_email, désactivé par défaut).
// Les notifications automatiques passent par l'outbox chiffrée et sont testées sans SMTP réel.
describe('Envoi automatique optionnel des factures récurrentes', () => {
  let userId, token, clientId;

  before(async () => {
    await setupTestDatabase();
    const inscription = await request(app)
      .post('/api/auth/register')
      .send({ nom: 'Testeur Auto-Email', email: emailDeTest('autoemail'), password: 'motdepasse123' , acceptTerms: true});
    userId = inscription.body.user.id;
    token = inscription.body.token;

    const client = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${token}`)
      .send({ nom: 'Client Auto-Email', email: 'client-recurrent@exemple-test.com' });
    clientId = client.body.client.id;
  });

  after(async () => {
    await nettoyerUtilisateur(userId);
  });

  test("envoi_auto_email est désactivé par défaut si non fourni à la création", async () => {
    const modele = await request(app)
      .post('/api/factures-recurrentes')
      .set('Authorization', `Bearer ${token}`)
      .send({
        client_id: clientId, libelle: 'Abonnement sans auto-email', frequence: 'mensuelle',
        prochaine_date: new Date().toISOString().slice(0, 10),
        lignes: [{ designation: 'Service', quantite: 1, prix_unitaire: 10000, tva: 18 }]
      });
    assert.equal(modele.status, 201);
    assert.equal(Number(modele.body.recurrente.envoi_auto_email), 0);
  });

  test('le vérificateur périodique génère la facture même sans email automatique, sans erreur', async () => {
    // Le modèle précédent est déjà dû (prochaine_date = aujourd'hui) et actif=1 par défaut.
    await assert.doesNotReject(verifierFacturesRecurrentes());

    const factures = await request(app)
      .get('/api/factures?type=facture')
      .set('Authorization', `Bearer ${token}`);
    const generee = factures.body.factures.find(f => f.client_id === clientId);
    assert.ok(generee, 'la facture générée automatiquement doit exister');
  });

  test('envoi_auto_email ajoute un email chiffré à l’outbox et réessaie après un échec SMTP', async () => {
    const modele = await request(app)
      .post('/api/factures-recurrentes')
      .set('Authorization', `Bearer ${token}`)
      .send({
        client_id: clientId, libelle: 'Abonnement avec auto-email', frequence: 'mensuelle',
        prochaine_date: new Date().toISOString().slice(0, 10),
        envoi_auto_email: true,
        lignes: [{ designation: 'Service', quantite: 1, prix_unitaire: 15000, tva: 18 }]
      });
    assert.equal(Number(modele.body.recurrente.envoi_auto_email), 1);

    // La génération et l'insertion outbox partagent une transaction. Aucun SMTP réel
    // n'est appelé pendant le scheduler ni pendant ce test.
    await assert.doesNotReject(verifierFacturesRecurrentes());

    const [[recurrente]] = await pool.query(
      'SELECT factures_generees FROM factures_recurrentes WHERE id = ? AND user_id = ?',
      [modele.body.recurrente.id, userId]
    );
    assert.equal(Number(recurrente.factures_generees), 1);

    const [[queued]] = await pool.query(
      `SELECT o.*
       FROM email_outbox o
       JOIN factures f ON f.id = o.entity_id AND f.user_id = o.owner_user_id
       WHERE o.owner_user_id = ? AND o.entity_type = 'recurring_invoice'
         AND f.client_id = ? AND f.total = 17700
       ORDER BY o.id DESC LIMIT 1`,
      [userId, clientId]
    );
    assert.ok(queued, 'une notification doit être créée dans la même transaction que la facture');
    assert.equal(queued.statut, 'queued');
    assert.equal(Number(queued.tentatives), 0);
    assert.equal(queued.payload_enc.includes('client-recurrent@exemple-test.com'), false);

    const payload = decryptEmailPayload(queued.payload_enc);
    assert.equal(payload.to, 'client-recurrent@exemple-test.com');
    assert.match(payload.subject, /facture/);
    assert.match(payload.text, /Consultez-la en ligne/);
    assert.equal(Number(payload.invoice_pdf_id), Number(queued.entity_id));

    const failedAttempt = await dispatchPendingEmails({
      batchSize: 5,
      entityTypes: ['recurring_invoice'],
      sender: async () => ({ sent: false, reason: 'smtp_not_configured' })
    });
    assert.deepEqual(
      { claimed: failedAttempt.claimed, sent: failedAttempt.sent, retried: failedAttempt.retried, failed: failedAttempt.failed },
      { claimed: 1, sent: 0, retried: 1, failed: 0 }
    );

    const [[afterFailure]] = await pool.query(
      'SELECT statut, tentatives, dernier_code_erreur FROM email_outbox WHERE id = ? AND owner_user_id = ?',
      [queued.id, userId]
    );
    assert.equal(afterFailure.statut, 'retry');
    assert.equal(Number(afterFailure.tentatives), 1);
    assert.equal(afterFailure.dernier_code_erreur, 'smtp_not_configured');

    await pool.query(
      'UPDATE email_outbox SET prochaine_tentative = DATE_SUB(NOW(), INTERVAL 1 SECOND) WHERE id = ? AND owner_user_id = ?',
      [queued.id, userId]
    );

    let deliveredMessage = null;
    const retryAttempt = await dispatchPendingEmails({
      batchSize: 5,
      entityTypes: ['recurring_invoice'],
      sender: async message => {
        deliveredMessage = message;
        return { sent: true };
      }
    });
    assert.equal(retryAttempt.claimed, 1);
    assert.equal(retryAttempt.sent, 1);
    assert.ok(deliveredMessage);
    assert.equal(deliveredMessage.to, 'client-recurrent@exemple-test.com');
    assert.match(deliveredMessage.text, /Consultez-la en ligne/);
    assert.equal(deliveredMessage.invoice_pdf_id, undefined);

    const [[sent]] = await pool.query(
      'SELECT statut, tentatives, envoye_le FROM email_outbox WHERE id = ? AND owner_user_id = ?',
      [queued.id, userId]
    );
    assert.equal(sent.statut, 'sent');
    assert.equal(Number(sent.tentatives), 2);
    assert.ok(sent.envoye_le);

    const secondModele = await request(app)
      .post('/api/factures-recurrentes')
      .set('Authorization', `Bearer ${token}`)
      .send({
        client_id: clientId, libelle: 'Adresse email modifiée après mise en file', frequence: 'mensuelle',
        prochaine_date: new Date().toISOString().slice(0, 10),
        envoi_auto_email: true,
        lignes: [{ designation: 'Service', quantite: 1, prix_unitaire: 2000, tva: 18 }]
      });
    assert.equal(secondModele.status, 201, secondModele.text);
    await assert.doesNotReject(verifierFacturesRecurrentes());

    const [[staleEmail]] = await pool.query(
      `SELECT o.id
       FROM email_outbox o
       JOIN factures f ON f.id = o.entity_id AND f.user_id = o.owner_user_id
       WHERE o.owner_user_id = ? AND o.entity_type = 'recurring_invoice'
         AND f.client_id = ? AND f.total = 2360
       ORDER BY o.id DESC LIMIT 1`,
      [userId, clientId]
    );
    assert.ok(staleEmail, 'une seconde notification doit être mise en file');

    await pool.query(
      'UPDATE clients SET email = ? WHERE id = ? AND user_id = ?',
      ['nouvelle-adresse@exemple-test.com', clientId, userId]
    );

    let staleRecipientAttempted = false;
    const cancelledAttempt = await dispatchPendingEmails({
      batchSize: 5,
      entityTypes: ['recurring_invoice'],
      sender: async () => {
        staleRecipientAttempted = true;
        return { sent: true };
      }
    });
    assert.equal(cancelledAttempt.claimed, 1);
    assert.equal(cancelledAttempt.cancelled, 1);
    assert.equal(cancelledAttempt.sent, 0);
    assert.equal(staleRecipientAttempted, false,
      'ne jamais livrer une facture à une ancienne adresse email du client');

    const [[cancelledEmail]] = await pool.query(
      'SELECT statut FROM email_outbox WHERE id = ? AND owner_user_id = ?',
      [staleEmail.id, userId]
    );
    assert.equal(cancelledEmail.statut, 'cancelled');
  });

  test('activer/désactiver envoi_auto_email via PUT fonctionne', async () => {
    const modele = await request(app)
      .post('/api/factures-recurrentes')
      .set('Authorization', `Bearer ${token}`)
      .send({
        client_id: clientId, libelle: 'Abonnement à modifier', frequence: 'mensuelle',
        lignes: [{ designation: 'Service', quantite: 1, prix_unitaire: 5000, tva: 18 }]
      });

    const maj = await request(app)
      .put(`/api/factures-recurrentes/${modele.body.recurrente.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ envoi_auto_email: true });
    assert.equal(Number(maj.body.recurrente.envoi_auto_email), 1);
  });
});

// Fermeture des ressources après les hooks de nettoyage métier de ce fichier.
after(teardownTestEnvironment);
