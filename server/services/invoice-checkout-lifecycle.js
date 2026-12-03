'use strict';

function checkoutConflict(message, code = 'CHECKOUT_DEJA_ACTIF', status = 409) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
}

/**
 * Lecture des sessions actives. L'appelant doit d'abord verrouiller la facture
 * avec SELECT ... FOR UPDATE : les réservations, paiements manuels et
 * annulations partagent ainsi la facture comme point de sérialisation.
 */
async function findActiveInvoiceCheckout(connection, userId, invoiceId) {
  const [rows] = await connection.query(
    `SELECT id, statut, expire_at
       FROM pro_invoice_checkouts
      WHERE user_id = ?
        AND facture_id = ?
        AND statut IN ('creation', 'en_attente')
        AND (
          (expire_at IS NOT NULL AND expire_at > NOW())
          OR (fournisseur = 'wave' AND created_at > DATE_SUB(NOW(), INTERVAL 35 MINUTE))
          OR (fournisseur = 'paydunya' AND created_at > DATE_SUB(NOW(), INTERVAL 1445 MINUTE))
        )
      ORDER BY created_at DESC, id DESC
      LIMIT 1`,
    [userId, invoiceId]
  );
  return rows[0] || null;
}

/**
 * Réserve le solde d'une facture pour un checkout en ligne.
 * À appeler dans une transaction : la ligne facture verrouillée sérialise
 * deux réservations ainsi que les paiements manuels et les annulations.
 */
async function reserveInvoiceCheckout(connection, {
  userId,
  invoiceId,
  provider,
  reference
}) {
  if (!['wave', 'paydunya'].includes(provider)) {
    throw checkoutConflict('Prestataire de paiement non pris en charge.', 'FOURNISSEUR_NON_SUPPORTE', 400);
  }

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

  const activeCheckout = await findActiveInvoiceCheckout(connection, userId, invoice.id);
  if (activeCheckout) {
    throw checkoutConflict(
      'Une session de paiement en ligne est déjà active pour cette facture. Attendez son expiration ou son traitement avant d’en créer une autre.'
    );
  }

  const remaining = Math.round((Number(invoice.total) - Number(invoice.montant_paye)) * 100) / 100;
  if (!Number.isFinite(remaining) || remaining <= 0) {
    throw checkoutConflict('Cette facture est déjà soldée.', 'FACTURE_DEJA_SOLDEE');
  }

  if (invoice.devise && invoice.devise !== 'FCFA' && invoice.devise !== 'XOF') {
    throw checkoutConflict(
      'Les paiements en ligne ne sont activés que pour les factures en XOF/FCFA.',
      'DEVISE_CHECKOUT_NON_SUPPORTEE'
    );
  }
  if (Math.abs(remaining - Math.round(remaining)) > 0.001) {
    throw checkoutConflict(
      'Le solde XOF doit être un montant entier avant de créer un lien Wave ou PayDunya.',
      'SOLDE_CHECKOUT_NON_ENTIER'
    );
  }

  // Wave expire par défaut ses sessions après 30 minutes. PayDunya annule
  // automatiquement une facture restée PENDING après 24 heures.
  const expiresInMinutes = provider === 'paydunya' ? 24 * 60 : 30;
  // Marge de sécurité entre l'horodatage local de réservation et la création
  // effective chez le prestataire (appel réseau). Le verrou local ne doit jamais
  // expirer avant que le lien distant cesse d'être payable.
  const reservationExpiresInMinutes = expiresInMinutes + 5;
  const [companyRows] = await connection.query(
    'SELECT entreprise_nom FROM users WHERE id = ? LIMIT 1',
    [userId]
  );
  const [inserted] = await connection.query(
    `INSERT INTO pro_invoice_checkouts
      (user_id, facture_id, fournisseur, reference_interne, montant, devise, statut, expire_at)
     VALUES (?, ?, ?, ?, ?, 'XOF', 'creation', DATE_ADD(NOW(), INTERVAL ${reservationExpiresInMinutes} MINUTE))`,
    [userId, invoice.id, provider, reference, remaining]
  );

  return {
    checkoutId: Number(inserted.insertId),
    invoice: { ...invoice, entreprise_nom: companyRows[0]?.entreprise_nom || null },
    remaining,
    expiresInMinutes
  };
}

module.exports = { findActiveInvoiceCheckout, reserveInvoiceCheckout };
