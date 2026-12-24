const express = require('express');
const crypto = require('crypto');
const { pool } = require('../config/db');
const {
  verifierSignatureWave, consulterSessionWave, chercherSessionsWave,
  verifierHashPaydunya, confirmerFacturePaydunya,
  verifierHashFlutterwave, verifierTransactionFlutterwave
} = require('../config/payments');
const { decryptSecret } = require('../utils/pro-webhooks');
const { notifierUtilisateur } = require('../realtime');
const { queueWebhookEvent } = require('../utils/pro-webhooks');
const { localDateString } = require('../utils/local-date');
const { confirmedTerminalCheckoutStatus } = require('../services/invoice-checkout-lifecycle');
const { appendAuditEvent } = require('../utils/audit-ledger');
const { accountingAmountToCents } = require('./professionnel/shared');
const { getValidatedCreditNoteTotal } = require('../utils/invoice-balance');

const router = express.Router();

async function credentialsFor(userId, provider) {
  const [rows] = await pool.query(
    'SELECT credentials_enc, mode, actif FROM pro_payment_gateways WHERE user_id = ? AND fournisseur = ? LIMIT 1',
    [userId, provider]
  );
  if (!rows.length) return null;
  // L'indicateur actif bloque la création de nouvelles sessions dans
  // professionnel.js, mais ne doit pas invalider une session déjà créée :
  // ses webhooks et sa réconciliation doivent encore pouvoir aboutir.
  const credentials = JSON.parse(decryptSecret(rows[0].credentials_enc));
  return { ...credentials, PAYDUNYA_MODE: rows[0].mode || 'test' };
}

async function applySuccessfulCheckout(checkoutId, providerRef, amount, method, eventId, payload) {
  const conn = await pool.getConnection();
  let emitted = null;
  try {
    await conn.beginTransaction();
    const [checkoutRows] = await conn.query(
      'SELECT * FROM pro_invoice_checkouts WHERE id = ? FOR UPDATE', [checkoutId]
    );
    const checkout = checkoutRows[0];
    if (!checkout) { await conn.rollback(); return { ignored: true }; }
    if (checkout.statut === 'payee') {
      if (eventId) {
        await conn.query(
          "UPDATE pro_payment_webhook_events SET statut = 'traite', processed_at = COALESCE(processed_at, NOW()) WHERE fournisseur = ? AND event_id = ?",
          [checkout.fournisseur, String(eventId).slice(0, 190)]
        );
      }
      await conn.commit();
      return { duplicate: true };
    }

    const [invoiceRows] = await conn.query(
      'SELECT * FROM factures WHERE id = ? AND user_id = ? FOR UPDATE',
      [checkout.facture_id, checkout.user_id]
    );
    const invoice = invoiceRows[0];
    if (!invoice || invoice.type !== 'facture' || invoice.statut === 'annulee') {
      throw new Error('Facture absente ou annulée : paiement refusé.');
    }
    const paidCents = accountingAmountToCents(amount);
    const expectedCents = accountingAmountToCents(checkout.montant);
    if (paidCents === null || paidCents <= 0n || expectedCents === null || expectedCents <= 0n || paidCents !== expectedCents) {
      throw new Error('Montant confirmé par le prestataire différent du montant attendu.');
    }
    const paidAmount = Number(paidCents) / 100;
    const totalCents = accountingAmountToCents(invoice.total);
    const previousPaidCents = accountingAmountToCents(invoice.montant_paye);
    const validatedCredits = await getValidatedCreditNoteTotal(conn, checkout.user_id, invoice.id);
    const creditCents = accountingAmountToCents(validatedCredits);
    if (totalCents === null || previousPaidCents === null || creditCents === null || creditCents > totalCents) {
      throw new Error('Les montants enregistrés sur la facture ou les avoirs validés sont invalides.');
    }
    const netTotalCents = totalCents - creditCents;
    const remainingCents = netTotalCents > previousPaidCents ? netTotalCents - previousPaidCents : 0n;
    if (paidCents > remainingCents) {
      throw new Error('Le paiement dépasse le solde restant de la facture.');
    }

    const paymentKey = 'online-' + crypto.createHash('sha256')
      .update(checkout.fournisseur + ':' + providerRef).digest('hex').slice(0, 55);
    const [insertPayment] = await conn.query(
      'INSERT IGNORE INTO paiements (user_id, facture_id, montant, methode, reference, idempotency_key) VALUES (?, ?, ?, ?, ?, ?)',
      [checkout.user_id, checkout.facture_id, paidAmount, method, providerRef, paymentKey]
    );
    const [paymentRows] = await conn.query(
      'SELECT id FROM paiements WHERE user_id = ? AND idempotency_key = ? LIMIT 1',
      [checkout.user_id, paymentKey]
    );
    if (!paymentRows.length) throw new Error('Impossible de retrouver le paiement enregistré.');

    // Partir du solde comptabilisé sur la facture, et non d'une somme de la table
    // paiements : les anciennes installations peuvent contenir un montant_paye historique
    // sans ligne de paiement détaillée. Le verrou FOR UPDATE sur la facture sérialise les
    // checkouts concurrents ; affectedRows=0 signifie que cette référence était déjà payée.
    const totalPaidCents = previousPaidCents + (insertPayment.affectedRows ? paidCents : 0n);
    const totalPaid = Number(totalPaidCents) / 100;
    const isFullyPaid = totalPaidCents >= netTotalCents;
    let isOverdue = false;
    if (invoice.date_echeance) {
      const [[account]] = await conn.query(
        'SELECT fuseau_horaire FROM users WHERE id = ? LIMIT 1',
        [checkout.user_id]
      );
      const companyLocalDate = localDateString(account?.fuseau_horaire || 'Africa/Dakar');
      isOverdue = String(invoice.date_echeance).slice(0, 10) < companyLocalDate;
    }
    const newStatus = isFullyPaid ? 'payee' : (isOverdue ? 'en_retard' : 'en_attente');
    await conn.query(
      'UPDATE factures SET montant_paye = ?, statut = ? WHERE id = ? AND user_id = ?',
      [totalPaid, newStatus, checkout.facture_id, checkout.user_id]
    );
    // Le checkout encaisse le solde restant en entier. Annuler dans la même
    // transaction les demandes d'acompte héritées qui auraient coexisté avec
    // une ancienne session avant l'activation du verrou de réservation.
    await conn.query(
      "UPDATE pro_acomptes SET statut = 'annule' WHERE user_id = ? AND facture_id = ? AND statut = 'a_encaisser'",
      [checkout.user_id, checkout.facture_id]
    );
    await conn.query(
      "UPDATE pro_invoice_checkouts SET statut = 'payee', paiement_id = ?, paid_at = NOW(), updated_at = NOW() WHERE id = ? AND user_id = ?",
      [paymentRows[0].id, checkout.id, checkout.user_id]
    );
    if (eventId) {
      await conn.query(
        "UPDATE pro_payment_webhook_events SET statut = 'traite', processed_at = NOW() WHERE fournisseur = ? AND event_id = ?",
        [checkout.fournisseur, String(eventId).slice(0, 190)]
      );
    }
    if (insertPayment.affectedRows === 1) {
      await appendAuditEvent({
        tenantId: Number(checkout.user_id),
        actorUserId: null,
        actorKind: 'system',
        eventType: 'payment.received',
        category: 'billing',
        severity: 'info',
        entityType: 'payment',
        entityId: String(paymentRows[0].id),
        outcome: 'success',
        metadata: {
          source: 'payment_webhook',
          provider: checkout.fournisseur,
          invoice_id: Number(checkout.facture_id),
          invoice_number: String(invoice.numero || '').slice(0, 100),
          checkout_id: Number(checkout.id),
          amount: paidAmount,
          currency: checkout.devise,
          method,
          invoice_status: newStatus
        }
      }, conn);
    }
    await conn.commit();
    emitted = { userId: checkout.user_id, invoiceId: checkout.facture_id, paymentId: paymentRows[0].id, amount: paidAmount, method, fullyPaid: newStatus === 'payee' };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  if (emitted) {
    const [[invoice]] = await pool.query('SELECT id, numero, total, montant_paye, statut FROM factures WHERE id = ? AND user_id = ?', [emitted.invoiceId, emitted.userId]);
    if (emitted.fullyPaid) notifierUtilisateur(emitted.userId, 'facture_payee', { facture: invoice });
    queueWebhookEvent(emitted.userId, 'payment.received', { facture_id: emitted.invoiceId, montant: emitted.amount, methode: emitted.method, paiement_id: emitted.paymentId }).catch(err => console.warn('Webhook payment.received ignoré :', err.message));
    return { received: true, invoice };
  }
  return { ignored: true };
}

/**
 * Confirme une transaction Flutterwave auprès de Flutterwave et l'applique si — et seulement si —
 * la référence, la devise et le montant correspondent exactement à la session attendue.
 * Renvoie { applied, result } ou { applied: false, reason }.
 */
async function appliquerTransactionFlutterwave(checkout, credentials, eventId, payload) {
  const tx = await verifierTransactionFlutterwave(checkout.reference_interne, credentials);
  if (!tx) return { applied: false, reason: 'indetermine' };
  if (!tx.found) return { applied: false, reason: 'introuvable' };
  const status = String(tx.status || '').toLowerCase();
  if (status !== 'successful') return { applied: false, reason: status || 'inconnu', tx };
  const paidCents = accountingAmountToCents(tx.amount);
  const expectedCents = accountingAmountToCents(checkout.montant);
  if (String(tx.tx_ref || '') !== String(checkout.reference_interne) ||
      String(tx.currency || '').toUpperCase() !== String(checkout.devise || '').toUpperCase() ||
      paidCents === null || expectedCents === null || paidCents !== expectedCents) {
    return { applied: false, reason: 'incoherent', tx };
  }
  const result = await applySuccessfulCheckout(
    checkout.id, String(tx.id || tx.flw_ref || checkout.reference_interne), Number(tx.amount), 'carte bancaire', eventId, payload || tx
  );
  return { applied: true, result };
}

async function reconcileCheckoutRecord(checkout) {
  if (!checkout || !['creation', 'en_attente'].includes(checkout.statut)) return false;
  const credentials = await credentialsFor(checkout.user_id, checkout.fournisseur);
  if (!credentials) return false;

  if (checkout.fournisseur === 'wave') {
    let session = null;
    if (checkout.reference_prestataire) {
      session = await consulterSessionWave(checkout.reference_prestataire, credentials);
    } else {
      const result = await chercherSessionsWave(checkout.reference_interne, credentials);
      const matches = Array.isArray(result?.result)
        ? result.result.filter(item => item.client_reference === checkout.reference_interne)
        : [];
      // Un résultat ambigu ne doit jamais libérer la facture ni choisir arbitrairement.
      if (matches.length === 1) session = matches[0];
      if (matches.length > 1) return false;
    }

    const sessionAmountCents = session ? accountingAmountToCents(session.amount) : null;
    const expectedAmountCents = accountingAmountToCents(checkout.montant);
    if (!session ||
        String(session.client_reference || '') !== String(checkout.reference_interne) ||
        String(session.currency || '').toUpperCase() !== String(checkout.devise || '').toUpperCase() ||
        sessionAmountCents === null || expectedAmountCents === null || sessionAmountCents !== expectedAmountCents ||
        (checkout.reference_prestataire && String(session.id) !== String(checkout.reference_prestataire))) {
      return false;
    }

    if (session.id && !checkout.reference_prestataire) {
      await pool.query(
        "UPDATE pro_invoice_checkouts SET reference_prestataire = ?, checkout_url = COALESCE(?, checkout_url), statut = 'en_attente' WHERE id = ? AND user_id = ? AND statut = 'creation'",
        [String(session.id), session.wave_launch_url || null, checkout.id, checkout.user_id]
      );
    }

    if (session.checkout_status === 'complete' && session.payment_status === 'succeeded') {
      await applySuccessfulCheckout(
        checkout.id,
        String(session.transaction_id || session.id),
        Number(session.amount),
        'wave',
        null,
        session
      );
      return true;
    }

    const terminalStatus = confirmedTerminalCheckoutStatus('wave', session);
    if (terminalStatus) {
      await pool.query(
        "UPDATE pro_invoice_checkouts SET statut = ?, updated_at = NOW() WHERE id = ? AND user_id = ? AND statut IN ('creation', 'en_attente')",
        [terminalStatus, checkout.id, checkout.user_id]
      );
      return true;
    }

    if (session.checkout_status === 'open') {
      await pool.query(
        "UPDATE pro_invoice_checkouts SET statut = 'en_attente', updated_at = NOW() WHERE id = ? AND user_id = ? AND statut = 'creation'",
        [checkout.id, checkout.user_id]
      );
    }
    return false;
  }

  if (checkout.fournisseur === 'paydunya' && checkout.reference_prestataire) {
    const confirmation = await confirmerFacturePaydunya(checkout.reference_prestataire, credentials);
    if (!confirmation || String(confirmation.response_code || '') !== '00') return false;
    const status = String(confirmation.status || '').toLowerCase();

    if (status === 'completed') {
      const confirmedAmount = Number(confirmation.invoice?.total_amount ?? confirmation.total_amount);
      if (!Number.isFinite(confirmedAmount)) return false;
      await applySuccessfulCheckout(
        checkout.id,
        String(checkout.reference_prestataire),
        confirmedAmount,
        'paydunya',
        null,
        confirmation
      );
      return true;
    }

    const terminalStatus = confirmedTerminalCheckoutStatus('paydunya', confirmation);
    if (terminalStatus) {
      await pool.query(
        "UPDATE pro_invoice_checkouts SET statut = ?, updated_at = NOW() WHERE id = ? AND user_id = ? AND statut IN ('creation', 'en_attente')",
        [terminalStatus, checkout.id, checkout.user_id]
      );
      return true;
    }
    return false;
  }

  if (checkout.fournisseur === 'flutterwave') {
    const outcome = await appliquerTransactionFlutterwave(checkout, credentials, null, null);
    if (outcome.applied) return true;
    // Un lien Flutterwave n'a pas d'état « expiré » natif : on ne libère la facture
    // qu'après l'échéance interne, quand Flutterwave ne confirme aucun paiement réussi.
    const expired = checkout.expire_at && new Date(checkout.expire_at).getTime() < Date.now();
    if (expired && ['introuvable', 'failed', 'cancelled'].includes(outcome.reason)) {
      await pool.query(
        "UPDATE pro_invoice_checkouts SET statut = 'expiree', updated_at = NOW() WHERE id = ? AND user_id = ? AND statut IN ('creation', 'en_attente')",
        [checkout.id, checkout.user_id]
      );
      return true;
    }
    return false;
  }

  // Sans token PayDunya (réponse réseau perdue), l'état est indéterminé.
  // Garder la réservation active est plus sûr que risquer un second encaissement.
  return false;
}

async function claimCheckoutReconciliation(checkout) {
  if (!checkout || !['creation', 'en_attente'].includes(checkout.statut)) return false;
  // updated_at sert de lease commune aux sondages de statut et aux opérations
  // métier (paiement manuel, acompte, remboursement, annulation, nouveau checkout).
  // La revendication atomique évite les appels provider concurrents/répétés.
  const [claim] = await pool.query(
    `UPDATE pro_invoice_checkouts
        SET updated_at = NOW()
      WHERE id = ? AND user_id = ?
        AND statut IN ('creation', 'en_attente')
        AND updated_at <= DATE_SUB(NOW(), INTERVAL 30 SECOND)`,
    [checkout.id, checkout.user_id]
  );
  return claim.affectedRows > 0;
}

async function reconcileCheckoutByReference(reference, userId = null) {
  const [rows] = userId
    ? await pool.query(
      'SELECT * FROM pro_invoice_checkouts WHERE reference_interne = ? AND user_id = ? LIMIT 1',
      [reference, userId]
    )
    : await pool.query(
      'SELECT * FROM pro_invoice_checkouts WHERE reference_interne = ? LIMIT 1',
      [reference]
    );
  const checkout = rows[0];
  if (!(await claimCheckoutReconciliation(checkout))) return false;

  try {
    return await reconcileCheckoutRecord(checkout);
  } catch (err) {
    // Une erreur réseau/provider ne constitue jamais une confirmation d'expiration.
    console.warn('Réconciliation checkout différée :', err.message);
    return false;
  }
}

async function reconcileInvoiceCheckoutsForInvoice(userId, invoiceId) {
  const [rows] = await pool.query(
    "SELECT * FROM pro_invoice_checkouts WHERE user_id = ? AND facture_id = ? AND statut IN ('creation', 'en_attente') AND expire_at IS NOT NULL AND expire_at <= NOW() ORDER BY created_at ASC, id ASC",
    [userId, invoiceId]
  );
  for (const checkout of rows) {
    if (!(await claimCheckoutReconciliation(checkout))) continue;
    try {
      await reconcileCheckoutRecord(checkout);
    } catch (err) {
      // Fail closed : conserver la réservation si le statut provider est inconnu.
      console.warn('Réconciliation checkout différée :', err.message);
    }
  }
}

router.get('/:reference/status', async (req, res, next) => {
  try {
    const reference = String(req.params.reference || '');
    if (!/^[a-f0-9]{64}$/.test(reference)) return res.status(404).json({ error: 'Session introuvable.' });
    await reconcileCheckoutByReference(reference);
    const [rows] = await pool.query(
      'SELECT c.statut, c.montant, c.devise, c.fournisseur, c.created_at, c.paid_at, f.numero AS facture_numero, COALESCE(u.entreprise_nom, u.nom) AS entreprise_nom FROM pro_invoice_checkouts c JOIN factures f ON f.id = c.facture_id AND f.user_id = c.user_id JOIN users u ON u.id = c.user_id WHERE c.reference_interne = ? LIMIT 1',
      [reference]
    );
    if (!rows.length) return res.status(404).json({ error: 'Session de paiement introuvable.' });
    res.set('Cache-Control', 'no-store');
    res.json({ checkout: rows[0] });
  } catch (err) { next(err); }
});

router.post('/wave', async (req, res) => {
  const body = req.body || {};
  const data = body.data || {};
  const eventType = body.type || body.event;
  if (eventType !== 'checkout.session.completed') return res.json({ received: true, ignored: true });

  try {
    const reference = String(data.client_reference || '');
    const [rows] = await pool.query(
      "SELECT * FROM pro_invoice_checkouts WHERE fournisseur = 'wave' AND reference_interne = ? LIMIT 1",
      [reference]
    );
    const checkout = rows[0];
    if (!checkout) return res.status(404).json({ error: 'Session de paiement inconnue.' });
    const credentials = await credentialsFor(checkout.user_id, 'wave');
    if (!credentials || !verifierSignatureWave(req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(body), req.headers['wave-signature'], credentials.WAVE_SIGNING_SECRET)) {
      return res.status(401).json({ error: 'Signature Wave invalide.' });
    }
    const sessionId = String(data.id || '');
    if (!sessionId || sessionId !== String(checkout.reference_prestataire || '')) {
      return res.status(400).json({ error: 'Référence de session Wave incohérente.' });
    }
    const session = await consulterSessionWave(sessionId, credentials);
    if (!session || session.payment_status !== 'succeeded' || session.checkout_status !== 'complete' ||
        session.client_reference !== checkout.reference_interne || session.currency !== checkout.devise) {
      return res.status(409).json({ error: 'Le prestataire ne confirme pas un paiement réussi correspondant à cette session.' });
    }
    const eventId = body.id || session.transaction_id || session.id;
    await pool.query(
      "INSERT IGNORE INTO pro_payment_webhook_events (fournisseur, event_id, payload_hash) VALUES ('wave', ?, ?)",
      [String(eventId).slice(0, 190), crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex')]
    );
    const result = await applySuccessfulCheckout(checkout.id, session.transaction_id || session.id, Number(session.amount), 'wave', eventId, body);
    res.json(result);
  } catch (err) {
    console.error('Webhook Wave facture échoué :', err.message);
    res.status(500).json({ error: 'Événement Wave non traité ; le prestataire peut réessayer.' });
  }
});

router.post('/paydunya', async (req, res) => {
  try {
    let data = req.body?.data;
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch (_) { data = null; }
    }
    if (!data) return res.status(400).json({ error: 'Corps IPN PayDunya invalide.' });
    const token = String(data.invoice?.token || data.token || '');
    if (!token) return res.status(400).json({ error: 'Token PayDunya absent.' });
    const [rows] = await pool.query(
      "SELECT * FROM pro_invoice_checkouts WHERE fournisseur = 'paydunya' AND reference_prestataire = ? LIMIT 1",
      [token]
    );
    const checkout = rows[0];
    if (!checkout) return res.status(404).json({ error: 'Session PayDunya inconnue.' });
    const credentials = await credentialsFor(checkout.user_id, 'paydunya');
    if (!credentials || !verifierHashPaydunya(data.hash, credentials.PAYDUNYA_MASTER_KEY)) {
      return res.status(401).json({ error: 'Hash IPN PayDunya invalide.' });
    }
    const confirmation = await confirmerFacturePaydunya(token, credentials);
    const status = String(confirmation?.status || '').toLowerCase();
    const responseCode = String(confirmation?.response_code || '');
    if (responseCode !== '00' || status !== 'completed') {
      return res.json({ received: true, ignored: true, provider_status: status || 'unknown' });
    }
    const confirmedAmount = Number(confirmation.invoice?.total_amount ?? confirmation.total_amount);
    if (!Number.isFinite(confirmedAmount)) return res.status(409).json({ error: 'Montant confirmé PayDunya absent.' });
    const eventId = 'paydunya-' + token;
    await pool.query(
      "INSERT IGNORE INTO pro_payment_webhook_events (fournisseur, event_id, payload_hash) VALUES ('paydunya', ?, ?)",
      [eventId, crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex')]
    );
    const result = await applySuccessfulCheckout(checkout.id, token, confirmedAmount, 'paydunya', eventId, data);
    res.json(result);
  } catch (err) {
    console.error('IPN PayDunya facture échoué :', err.message);
    res.status(500).json({ error: 'Notification PayDunya non traitée ; le prestataire peut réessayer.' });
  }
});

router.post('/flutterwave', async (req, res) => {
  try {
    const data = req.body?.data;
    const reference = String(data?.tx_ref || '');
    if (!reference) return res.status(400).json({ error: 'Référence Flutterwave absente.' });
    const [rows] = await pool.query(
      "SELECT * FROM pro_invoice_checkouts WHERE fournisseur = 'flutterwave' AND reference_interne = ? LIMIT 1",
      [reference]
    );
    const checkout = rows[0];
    if (!checkout) return res.status(404).json({ error: 'Session Flutterwave inconnue.' });
    const credentials = await credentialsFor(checkout.user_id, 'flutterwave');
    if (!credentials || !verifierHashFlutterwave(req.get('verif-hash'), credentials.FLW_WEBHOOK_HASH)) {
      return res.status(401).json({ error: 'Signature Flutterwave invalide.' });
    }
    // Le corps du webhook n'est jamais cru sur parole : l'état réel vient de l'API Flutterwave.
    const eventId = 'flutterwave-' + reference;
    await pool.query(
      "INSERT IGNORE INTO pro_payment_webhook_events (fournisseur, event_id, payload_hash) VALUES ('flutterwave', ?, ?)",
      [eventId, crypto.createHash('sha256').update(JSON.stringify(req.body)).digest('hex')]
    );
    const outcome = await appliquerTransactionFlutterwave(checkout, credentials, eventId, req.body);
    if (!outcome.applied) {
      if (outcome.reason === 'incoherent') {
        return res.status(409).json({ error: 'Transaction Flutterwave incohérente avec la session attendue.' });
      }
      return res.json({ received: true, ignored: true, provider_status: outcome.reason });
    }
    res.json(outcome.result);
  } catch (err) {
    console.error('Webhook Flutterwave facture échoué :', err.message);
    res.status(500).json({ error: 'Notification Flutterwave non traitée ; le prestataire peut réessayer.' });
  }
});

router.applySuccessfulCheckoutForTests = applySuccessfulCheckout;
router.reconcileInvoiceCheckoutsForInvoice = reconcileInvoiceCheckoutsForInvoice;
router.reconcileCheckoutByReference = reconcileCheckoutByReference;

module.exports = router;
