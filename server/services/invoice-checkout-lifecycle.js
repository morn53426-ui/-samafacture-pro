'use strict';

const { computeInvoiceBalance, getValidatedCreditNoteTotal } = require('../utils/invoice-balance');

function checkoutConflict(message, code = 'CHECKOUT_DEJA_ACTIF', status = 409) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
}

/**
 * Une réservation reste bloquante tant que le prestataire n'a pas confirmé
 * que la session est terminée. expire_at sert à déclencher une réconciliation,
 * jamais à libérer seul une facture : un webhook peut arriver après l'expiration.
 *
 * L'appelant doit d'abord verrouiller la facture avec SELECT ... FOR UPDATE.
 */
async function findActiveInvoiceCheckout(connection, userId, invoiceId) {
  const [rows] = await connection.query(
    `SELECT id, statut, expire_at, fournisseur, reference_prestataire
       FROM pro_invoice_checkouts
      WHERE user_id = ?
        AND facture_id = ?
        AND statut IN ('creation', 'en_attente')
      ORDER BY created_at DESC, id DESC
      LIMIT 1`,
    [userId, invoiceId]
  );
  return rows[0] || null;
}

async function findDraftInvoiceCreditNote(connection, userId, invoiceId) {
  const [rows] = await connection.query(
    `SELECT id, statut, montant
       FROM pro_avoirs
      WHERE user_id = ?
        AND facture_id = ?
        AND statut = 'brouillon'
      ORDER BY created_at DESC, id DESC
      LIMIT 1`,
    [userId, invoiceId]
  );
  return rows[0] || null;
}

/**
 * Ne considérer comme terminal qu'un état explicitement confirmé par le
 * prestataire. Un échec de tentative Wave n'est pas terminal : la même session
 * peut encore être utilisée pour une nouvelle tentative.
 */
function confirmedTerminalCheckoutStatus(provider, providerState) {
  if (!providerState || typeof providerState !== 'object') return null;
  const normalizedProvider = String(provider || '').toLowerCase();

  if (normalizedProvider === 'wave') {
    return providerState.checkout_status === 'expired' ? 'expiree' : null;
  }

  if (normalizedProvider === 'paydunya') {
    const status = String(providerState.status || '').toLowerCase();
    // La documentation PayDunya utilise les deux graphies anglaises selon la langue :
    // `cancelled` (FR) et `canceled` (EN). Les deux indiquent une fin confirmée.
    return ['cancelled', 'canceled', 'failed'].includes(status) ? 'expiree' : null;
  }

  return null;
}

/**
 * Réserve le solde d'une facture pour une session de paiement en ligne.
 * Doit être appelée dans une transaction qui verrouille la facture source.
 */
async function reserveInvoiceCheckout(connection, {
  userId,
  invoiceId,
  provider,
  reference
}) {
  const [rows] = await connection.query(
    `SELECT id, numero, total, montant_paye, statut, type, devise
       FROM factures
      WHERE id = ? AND user_id = ?
      FOR UPDATE`,
    [invoiceId, userId]
  );
  const invoice = rows[0];
  if (!invoice || invoice.type !== 'facture') {
    throw checkoutConflict('Facture introuvable.', 'FACTURE_INTROUVABLE', 404);
  }
  if (invoice.statut === 'annulee') {
    throw checkoutConflict('Une facture annulée ne peut pas être payée.', 'FACTURE_ANNULEE');
  }

  const active = await findActiveInvoiceCheckout(connection, userId, invoice.id);
  if (active) {
    throw checkoutConflict(
      'Une session de paiement existe déjà pour cette facture. Vérifiez son statut auprès du prestataire avant de créer un nouveau lien.'
    );
  }

  const draftCreditNote = await findDraftInvoiceCreditNote(connection, userId, invoice.id);
  if (draftCreditNote) {
    throw checkoutConflict(
      'Un avoir reste en brouillon sur cette facture. Rejetez-le ou validez-le avant de créer un checkout.',
      'AVOIR_EN_ATTENTE'
    );
  }

  const [[pendingDeposits]] = await connection.query(
    "SELECT COUNT(*) AS count, COALESCE(SUM(montant), 0) AS total FROM pro_acomptes WHERE user_id = ? AND facture_id = ? AND statut = 'a_encaisser'",
    [userId, invoice.id]
  );
  if (Number(pendingDeposits.count) > 0) {
    throw checkoutConflict(
      'Un acompte reste à encaisser sur cette facture. Encaissez-le ou annulez sa demande avant de créer un checkout.',
      'ACOMPTE_EN_ATTENTE'
    );
  }

  const validatedCredits = await getValidatedCreditNoteTotal(connection, userId, invoice.id);
  const balance = computeInvoiceBalance({
    total: invoice.total,
    montant_paye: invoice.montant_paye,
    montant_avoirs_valides: validatedCredits
  });
  if (!balance.balance_valid) {
    throw checkoutConflict('Les montants de facture ou d’avoirs validés sont incohérents.', 'MONTANTS_FACTURE_INVALIDES');
  }
  const remaining = balance.solde_restant;
  if (remaining <= 0) {
    throw checkoutConflict('Cette facture est déjà soldée par ses règlements et avoirs validés.', 'FACTURE_DEJA_SOLDEE');
  }

  const currency = String(invoice.devise || 'FCFA').toUpperCase();
  if (!['FCFA', 'XOF'].includes(currency)) {
    throw checkoutConflict(
      'Les paiements en ligne ne sont activés que pour les factures en XOF/FCFA.',
      'DEVISE_CHECKOUT_NON_SUPPORTEE'
    );
  }
  if (Math.abs(remaining - Math.round(remaining)) > 0.001) {
    throw checkoutConflict(
      'Le solde XOF doit être un montant entier avant de créer un lien de paiement en ligne.',
      'SOLDE_CHECKOUT_NON_ENTIER'
    );
  }

  // Les durées natives sont différentes : Wave expire après 30 min ; une
  // facture PayDunya PENDING peut devenir CANCELLED après 24 h.
  const expiresInMinutes = ['paydunya', 'flutterwave'].includes(provider) ? 24 * 60 : 30;
  const [inserted] = await connection.query(
    `INSERT INTO pro_invoice_checkouts
      (user_id, facture_id, fournisseur, reference_interne, montant, devise, statut, expire_at)
     VALUES (?, ?, ?, ?, ?, 'XOF', 'creation', DATE_ADD(NOW(), INTERVAL ? MINUTE))`,
    [userId, invoice.id, provider, reference, remaining, expiresInMinutes]
  );

  return {
    checkoutId: Number(inserted.insertId),
    invoice,
    remaining,
    expiresInMinutes
  };
}

module.exports = {
  checkoutConflict,
  confirmedTerminalCheckoutStatus,
  findActiveInvoiceCheckout,
  findDraftInvoiceCreditNote,
  reserveInvoiceCheckout
};
