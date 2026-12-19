'use strict';

const { toCents } = require('../utils/money-cents');

// Règle métier centralisée du statut d'une facture, appliquée côté serveur (jamais seulement
// dans l'interface). Les montants sont comparés en centimes entiers.
//
//  - Devis : hors périmètre, le statut demandé est conservé tel quel.
//  - annulee : état explicite et distinct. Une facture annulée le reste tant qu'elle n'est pas
//    réactivée explicitement ; elle est exclue des créances. Si des encaissements existent,
//    ils restent enregistrés (montant_paye) et doivent être régularisés par remboursement.
//  - Montant encaissé >= total (total > 0) : la facture est « payee », quelle que soit la
//    demande manuelle (surpaiement inclus). C'est ce qui rend impossible le retour manuel d'une
//    facture soldée à « en_attente » ou « en_retard », y compris après annulation puis réactivation.
//  - Montant encaissé < total : jamais « payee ». Un remboursement qui fait repasser le montant
//    encaissé sous le total ramène la facture à « en_attente » ou « en_retard » (échéance dépassée).
//  - Les avoirs (pro_avoirs) sont des documents distincts : ils ne modifient ni montant_paye ni
//    le statut de la facture (limite documentée dans docs/STATUTS_FACTURES.md).
const STATUTS = ['en_attente', 'payee', 'en_retard', 'annulee'];

function isFullySettled({ montantPaye, total }) {
  const paid = toCents(montantPaye);
  const due = toCents(total);
  if (paid === null || due === null) return false;
  return due > 0n && paid >= due;
}

function unpaidStatus({ requestedStatus, currentStatus, dateEcheance, today }) {
  if (requestedStatus === 'en_attente' || requestedStatus === 'en_retard') return requestedStatus;
  if (currentStatus === 'en_attente' || currentStatus === 'en_retard') return currentStatus;
  if (dateEcheance && today && String(dateEcheance).slice(0, 10) < String(today).slice(0, 10)) return 'en_retard';
  return 'en_attente';
}

/**
 * @returns {{ statut: string, forced: boolean }}
 *   forced = true quand le statut demandé a été corrigé pour rester cohérent avec les montants.
 */
function resolveInvoiceStatus({ type = 'facture', currentStatus, requestedStatus, montantPaye, total, dateEcheance, today }) {
  const requested = requestedStatus === undefined || requestedStatus === null ? currentStatus : requestedStatus;
  if (!STATUTS.includes(requested)) throw new Error('Statut invalide.');
  if (type !== 'facture') return { statut: requested, forced: false };
  if (requested === 'annulee') return { statut: 'annulee', forced: false };
  // Une facture annulée n'est réactivée que par une demande explicite d'un autre statut.
  if (isFullySettled({ montantPaye, total })) {
    return { statut: 'payee', forced: requested !== 'payee' };
  }
  if (requested === 'payee') return { statut: unpaidStatus({ requestedStatus: null, currentStatus: currentStatus === 'payee' ? null : currentStatus, dateEcheance, today }), forced: true };
  return { statut: unpaidStatus({ requestedStatus: requested, currentStatus, dateEcheance, today }), forced: false };
}

module.exports = { STATUTS, isFullySettled, resolveInvoiceStatus };
