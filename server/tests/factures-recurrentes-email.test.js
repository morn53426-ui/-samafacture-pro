const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const request = require('supertest');
// Ces scénarios valident l'absence de SMTP : ne jamais utiliser les identifiants éventuels
// du .env local et ne jamais envoyer de vrais emails pendant les tests.
process.env.SMTP_HOST = '';
process.env.SMTP_USER = '';
process.env.SMTP_PASSWORD = '';
const { app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment } = require('./setup');
const { verifierFacturesRecurrentes } = require('../config/scheduler');
const { decryptEmailPayload } = require('../utils/email-outbox-crypto');
const { dispatchPendingEmails } = require('../email-outbox');

// L'envoi automatique par email d'une facture récurrente générée est opt-in par modèle
// (envoi_auto_email, désactivé par défaut) — fonctionnalité absente à l'origine (les
// factures récurrentes étaient générées mais jamais notifiées au client).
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

    const [[queued]] = await pool.query(
      "SELECT COUNT(*) AS total FROM email_outbox WHERE owner_user_id = ? AND entity_type = 'recurring_invoice'",
      [userId]
    );
    assert.equal(Number(queued.total), 0, 'un modèle sans option email ne doit rien ajouter à l’outbox');
  });

  test('envoi_auto_email=true met le message en file avec idempotence et contenu chiffré', async () => {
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

    // Aucun SMTP réel n'est appelé pendant les tests : le générateur doit mettre le message
    // en file, et le worker le remettra plus tard avec sa politique de reprises.
    await assert.doesNotReject(verifierFacturesRecurrentes());

    const [[recurrente]] = await pool.query(
      'SELECT factures_generees FROM factures_recurrentes WHERE id = ?',
      [modele.body.recurrente.id]
    );
    assert.equal(Number(recurrente.factures_generees), 1);

    const [[invoice]] = await pool.query(
      'SELECT id, verification_code FROM factures WHERE user_id = ? AND client_id = ? ORDER BY id DESC LIMIT 1',
      [userId, clientId]
    );
    assert.ok(invoice, 'la facture récurrente doit être enregistrée avant sa notification');

    const [[outbox]] = await pool.query(
      "SELECT id, owner_user_id, entity_type, entity_id, idempotency_key, payload_enc, statut, tentatives " +
      "FROM email_outbox WHERE entity_type = 'recurring_invoice' AND entity_id = ?",
      [invoice.id]
    );
    assert.ok(outbox, 'le message doit être persisté dans l’outbox');
    assert.equal(Number(outbox.owner_user_id), Number(userId));
    assert.equal(Number(outbox.entity_id), Number(invoice.id));
    assert.equal(outbox.statut, 'queued', 'l’email reste en file tant qu’aucun transport ne confirme la remise');
    assert.equal(Number(outbox.tentatives), 0);
    assert.match(outbox.idempotency_key, /^[a-f0-9]{64}$/);
    assert.doesNotMatch(outbox.payload_enc, /client-recurrent@exemple-test/,
      'le destinataire ne doit pas apparaître en clair dans le contenu chiffré');

    const payload = decryptEmailPayload(outbox.payload_enc);
    assert.equal(payload.to, 'client-recurrent@exemple-test.com');
    assert.match(payload.subject, /vous a envoyé une facture/);
    assert.match(payload.text, /Consultez-le en ligne/);
    assert.match(payload.html, /consulter.html/);

    // Le lien email utilise un jeton de consultation dédié (64 hex, stocké haché),
    // jamais le code QR de vérification publique minimale.
    const lien = new URL(payload.text.match(/https?:\/\/\S+consulter\.html\S+/)[0]);
    const jetonEmail = lien.searchParams.get('code');
    assert.match(jetonEmail, /^[a-f0-9]{64}$/);
    assert.match(invoice.verification_code, /^[a-f0-9]{64}$/);
    assert.notEqual(jetonEmail, invoice.verification_code);
    const [tokens] = await pool.query(
      'SELECT token_hash FROM facture_public_tokens WHERE facture_id = ? AND user_id = ?',
      [invoice.id, userId]
    );
    assert.ok(tokens.some((row) => row.token_hash === crypto.createHash('sha256').update(jetonEmail, 'utf8').digest('hex')),
      'le jeton du lien récurrent doit être stocké sous forme de hash SHA-256');
    const consultation = await request(app).get(`/api/public/consulter/${invoice.id}/${jetonEmail}`);
    assert.equal(consultation.status, 200, consultation.text);
    const qrRefuse = await request(app).get(`/api/public/consulter/${invoice.id}/${invoice.verification_code}`);
    assert.equal(qrRefuse.status, 404, 'le code QR ne doit pas ouvrir la consultation complète');

    const retryAttempt = await dispatchPendingEmails({
      entityType: 'recurring_invoice',
      sender: async message => {
        assert.equal(message.to, 'client-recurrent@exemple-test.com');
        assert.ok(Array.isArray(message.attachments), 'le PDF doit être ajouté au moment de la livraison');
        assert.ok(Buffer.isBuffer(message.attachments[0].content));
        assert.equal(message.attachments[0].contentType, 'application/pdf');
        return { sent: false, reason: 'smtp_temporarily_unavailable' };
      }
    });
    assert.equal(retryAttempt.claimed, 1);
    assert.equal(retryAttempt.retried, 1);

    const [[retryRow]] = await pool.query(
      'SELECT statut, tentatives FROM email_outbox WHERE id = ?',
      [outbox.id]
    );
    assert.equal(retryRow.statut, 'retry');
    assert.equal(Number(retryRow.tentatives), 1);

    await pool.query(
      'UPDATE email_outbox SET prochaine_tentative = DATE_SUB(NOW(), INTERVAL 1 SECOND) WHERE id = ?',
      [outbox.id]
    );
    const successfulAttempt = await dispatchPendingEmails({
      entityType: 'recurring_invoice',
      sender: async message => {
        assert.equal(message.to, 'client-recurrent@exemple-test.com');
        assert.ok(Buffer.isBuffer(message.attachments[0].content));
        return { sent: true };
      }
    });
    assert.equal(successfulAttempt.sent, 1);

    const [[sentRow]] = await pool.query(
      'SELECT statut, tentatives, envoye_le FROM email_outbox WHERE id = ?',
      [outbox.id]
    );
    assert.equal(sentRow.statut, 'sent');
    assert.equal(Number(sentRow.tentatives), 2);
    assert.ok(sentRow.envoye_le);
  });

  test('un email en attente est annulé si la facture est annulée avant livraison', async () => {
    const modele = await request(app)
      .post('/api/factures-recurrentes')
      .set('Authorization', `Bearer ${token}`)
      .send({
        client_id: clientId,
        libelle: 'Abonnement annulé avant remise email',
        frequence: 'mensuelle',
        prochaine_date: new Date().toISOString().slice(0, 10),
        envoi_auto_email: true,
        lignes: [{ designation: 'Service annulable', quantite: 1, prix_unitaire: 7777, tva: 0 }]
      });
    assert.equal(modele.status, 201, modele.text);

    await assert.doesNotReject(verifierFacturesRecurrentes());

    const [[outbox]] = await pool.query(
      "SELECT id, entity_id FROM email_outbox " +
      "WHERE owner_user_id = ? AND entity_type = 'recurring_invoice' AND statut = 'queued' " +
      "ORDER BY id DESC LIMIT 1",
      [userId]
    );
    assert.ok(outbox, 'la génération doit enregistrer le message avant sa livraison');

    const cancelled = await request(app)
      .put(`/api/factures/${outbox.entity_id}/statut`)
      .set('Authorization', `Bearer ${token}`)
      .send({ statut: 'annulee' });
    assert.equal(cancelled.status, 200, cancelled.text);

    let senderCalled = false;
    const delivery = await dispatchPendingEmails({
      entityType: 'recurring_invoice',
      sender: async () => {
        senderCalled = true;
        return { sent: true };
      }
    });

    assert.equal(delivery.claimed, 1);
    assert.equal(delivery.cancelled, 1);
    assert.equal(delivery.sent, 0);
    assert.equal(senderCalled, false, 'une facture annulée ne doit jamais être transmise au client');

    const [[cancelledOutbox]] = await pool.query(
      'SELECT statut, dernier_code_erreur FROM email_outbox WHERE id = ?',
      [outbox.id]
    );
    assert.equal(cancelledOutbox.statut, 'cancelled');
    assert.equal(cancelledOutbox.dernier_code_erreur, 'entity_inactive');
  });

  test('un email en attente est annulé si l’adresse du client change avant livraison', async () => {
    const emailInitial = 'client-recurrent@exemple-test.com';
    const modele = await request(app)
      .post('/api/factures-recurrentes')
      .set('Authorization', `Bearer ${token}`)
      .send({
        client_id: clientId,
        libelle: 'Abonnement adresse modifiée',
        frequence: 'mensuelle',
        prochaine_date: new Date().toISOString().slice(0, 10),
        envoi_auto_email: true,
        lignes: [{ designation: 'Service changement email', quantite: 1, prix_unitaire: 8888, tva: 0 }]
      });
    assert.equal(modele.status, 201, modele.text);

    await assert.doesNotReject(verifierFacturesRecurrentes());
    const [[outbox]] = await pool.query(
      "SELECT id, entity_id FROM email_outbox " +
      "WHERE owner_user_id = ? AND entity_type = 'recurring_invoice' AND statut = 'queued' " +
      "ORDER BY id DESC LIMIT 1",
      [userId]
    );
    assert.ok(outbox, 'la génération doit enregistrer le message en file');

    const changement = await request(app)
      .put(`/api/clients/${clientId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ email: 'client-recurrent-nouveau@exemple-test.com' });
    assert.equal(changement.status, 200, changement.text);

    let senderCalled = false;
    const delivery = await dispatchPendingEmails({
      entityType: 'recurring_invoice',
      sender: async () => {
        senderCalled = true;
        return { sent: true };
      }
    });
    assert.equal(delivery.claimed, 1);
    assert.equal(delivery.cancelled, 1);
    assert.equal(delivery.sent, 0);
    assert.equal(senderCalled, false, 'l’ancien destinataire ne doit pas recevoir le message après changement d’adresse');
    const [[cancelledOutbox]] = await pool.query(
      'SELECT statut, dernier_code_erreur FROM email_outbox WHERE id = ?',
      [outbox.id]
    );
    assert.equal(cancelledOutbox.statut, 'cancelled');
    assert.equal(cancelledOutbox.dernier_code_erreur, 'entity_inactive');

    const restauration = await request(app)
      .put(`/api/clients/${clientId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ email: emailInitial });
    assert.equal(restauration.status, 200, restauration.text);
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
