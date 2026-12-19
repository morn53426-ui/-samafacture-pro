'use strict';

const crypto = require('node:crypto');
const { encryptEmailPayload } = require('../utils/email-outbox-crypto');
const { escapeHtmlEmail, sanitizeEmailHeader } = require('../utils/email-escape');
const { formatAmountWithCurrency } = require('../utils/money-format');
const { ensureVerificationCode, createConsultationToken } = require('./public-document-tokens');

/**
 * Ajoute l'email d'une facture récurrente à l'outbox dans la même transaction
 * que la génération de la facture. Le PDF est reconstruit par le worker au moment
 * de l'envoi : aucun binaire ni destinataire n'est stocké en clair dans la file.
 */
async function queueRecurringInvoiceEmail(conn, { invoiceId, userId, baseUrl }) {
  const [rows] = await conn.query(
    `SELECT f.id, f.numero, f.total, f.devise, f.verification_code,
            c.nom AS client_nom, c.email AS client_email,
            u.entreprise_nom, u.nom AS user_nom
     FROM factures f
     JOIN clients c ON c.id = f.client_id AND c.user_id = f.user_id
     JOIN users u ON u.id = f.user_id
     WHERE f.id = ? AND f.user_id = ?`,
    [invoiceId, userId]
  );
  const facture = rows[0];
  if (!facture) throw new Error('Facture récurrente introuvable pour la mise en file email.');

  const destinataire = String(facture.client_email || '').trim();
  if (!destinataire) {
    return { queued: false, reason: 'client_email_missing' };
  }

  // Le QR de vérification reste un identifiant public minimal ; le lien de consultation
  // complète envoyé par email utilise un jeton dédié, stocké uniquement sous forme de hash.
  await ensureVerificationCode(conn, userId, facture);
  const { token: consultationToken } = await createConsultationToken(conn, userId, facture.id);

  const normalizedBaseUrl = String(baseUrl || 'http://localhost:4000').replace(/\/$/, '');
  const consultUrl = normalizedBaseUrl + '/consulter.html?id=' + facture.id + '&code=' + consultationToken;
  const emetteur = facture.entreprise_nom || facture.user_nom;
  const label = 'facture';
  const montantFormate = formatAmountWithCurrency(facture.total, facture.devise);

  const payload = {
    to: destinataire,
    subject: sanitizeEmailHeader(`${emetteur} vous a envoyé une ${label} — ${facture.numero}`),
    text: `Bonjour ${facture.client_nom},\n\n${emetteur} vous a envoyé une ${label} d'un montant de ${montantFormate}.\n\nConsultez-le en ligne : ${consultUrl}\n\nMerci de votre confiance.`,
    html: `<p>Bonjour ${escapeHtmlEmail(facture.client_nom)},</p><p><strong>${escapeHtmlEmail(emetteur)}</strong> vous a envoyé une ${label} (${escapeHtmlEmail(facture.numero)}) d'un montant de <strong>${escapeHtmlEmail(montantFormate)}</strong>.</p><p><a href="${escapeHtmlEmail(consultUrl)}" style="display:inline-block;padding:10px 18px;background:#0FA980;color:#fff;border-radius:8px;text-decoration:none;">Consulter la ${label}</a></p><p>Ou copiez ce lien : ${escapeHtmlEmail(consultUrl)}</p>`
  };

  const idempotencyKey = crypto
    .createHash('sha256')
    .update('recurring_invoice:' + String(invoiceId) + ':email:v1')
    .digest('hex');

  await conn.query(
    `INSERT INTO email_outbox
       (owner_user_id, entity_type, entity_id, idempotency_key, payload_enc, statut, tentatives, prochaine_tentative)
     VALUES (?, 'recurring_invoice', ?, ?, ?, 'queued', 0, NOW())`,
    [userId, invoiceId, idempotencyKey, encryptEmailPayload(payload)]
  );

  return { queued: true };
}

module.exports = { queueRecurringInvoiceEmail };
