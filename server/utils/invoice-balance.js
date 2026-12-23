'use strict';

const MAX_AMOUNT_CENTS = 99999999999999n;
const MAX_AMOUNT = 999999999999.99;

function amountToCents(value) {
  if (typeof value === 'bigint') return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || Math.abs(value) > MAX_AMOUNT) return null;
    const cents = BigInt(Math.round((value + Math.sign(value || 1) * Number.EPSILON) * 100));
    return cents <= MAX_AMOUNT_CENTS ? cents : null;
  }

  const raw = String(value ?? '').trim();
  const match = /^([+-]?)(\d+)(?:\.(\d{1,2}))?$/.exec(raw);
  if (match) {
    const sign = match[1] === '-' ? -1n : 1n;
    const whole = BigInt(match[2]);
    const fraction = BigInt((match[3] || '').padEnd(2, '0'));
    const cents = sign * (whole * 100n + fraction);
    return cents <= MAX_AMOUNT_CENTS && cents >= -MAX_AMOUNT_CENTS ? cents : null;
  }

  const numeric = Number(raw);
  if (!raw || !Number.isFinite(numeric) || Math.abs(numeric) > MAX_AMOUNT) return null;
  const cents = BigInt(Math.round((numeric + Math.sign(numeric || 1) * Number.EPSILON) * 100));
  return cents <= MAX_AMOUNT_CENTS && cents >= -MAX_AMOUNT_CENTS ? cents : null;
}

function centsToAmount(cents) {
  return Number(cents) / 100;
}

/**
 * Solde commercial d'une facture :
 * - montant_paye représente exclusivement les encaissements nets enregistrés ;
 * - les avoirs validés diminuent le TTC exigible, sans devenir des paiements ;
 * - l'excédent déjà encaissé après avoir devient un crédit client à traiter séparément.
 */
function computeInvoiceBalance({ total, montant_paye, montant_avoirs_valides = 0 }) {
  const totalCents = amountToCents(total);
  const paidCents = amountToCents(montant_paye);
  const creditNoteCents = amountToCents(montant_avoirs_valides);

  if (totalCents === null || paidCents === null || creditNoteCents === null ||
      totalCents < 0n || paidCents < 0n || creditNoteCents < 0n ||
      paidCents > totalCents) {
    return { balance_valid: false, anomalie_encaissements_superieurs_facture: paidCents !== null && totalCents !== null && paidCents > totalCents };
  }

  const netTotalCents = totalCents > creditNoteCents ? totalCents - creditNoteCents : 0n;
  const remainingCents = netTotalCents > paidCents ? netTotalCents - paidCents : 0n;
  const customerCreditCents = paidCents > netTotalCents ? paidCents - netTotalCents : 0n;
  const creditNotesExceedInvoice = creditNoteCents > totalCents;

  let settlementStatus = 'en_attente';
  if (customerCreditCents > 0n) settlementStatus = 'credit_client';
  else if (remainingCents === 0n && creditNoteCents > 0n && paidCents === 0n) settlementStatus = 'soldee_par_avoir';
  else if (remainingCents === 0n) settlementStatus = 'soldee';
  else if (paidCents > 0n) settlementStatus = 'partiellement_reglee';

  return {
    balance_valid: !creditNotesExceedInvoice,
    montant_avoirs_valides: centsToAmount(creditNoteCents),
    total_net_ttc: centsToAmount(netTotalCents),
    solde_restant: centsToAmount(remainingCents),
    solde_crediteur_client: centsToAmount(customerCreditCents),
    etat_reglement: settlementStatus,
    anomalie_avoirs_superieurs_facture: creditNotesExceedInvoice
  };
}

async function getValidatedCreditNoteTotal(connection, userId, invoiceId) {
  const [[row]] = await connection.query(
    "SELECT COALESCE(SUM(montant), 0) AS total FROM pro_avoirs WHERE user_id = ? AND facture_id = ? AND statut = 'valide'",
    [userId, invoiceId]
  );
  return row?.total ?? 0;
}

async function addInvoiceBalances(connection, userId, invoices) {
  const rows = Array.isArray(invoices) ? invoices : [];
  if (!rows.length) return [];
  const ids = [...new Set(rows.map(invoice => Number(invoice.id)).filter(id => Number.isSafeInteger(id) && id > 0))];
  const totals = new Map();

  if (ids.length) {
    const placeholders = ids.map(() => '?').join(',');
    const [creditRows] = await connection.query(
      `SELECT facture_id, COALESCE(SUM(montant), 0) AS total
         FROM pro_avoirs
        WHERE user_id = ? AND statut = 'valide' AND facture_id IN (${placeholders})
        GROUP BY facture_id`,
      [userId, ...ids]
    );
    for (const row of creditRows) totals.set(Number(row.facture_id), row.total);
  }

  return rows.map(invoice => ({
    ...invoice,
    ...computeInvoiceBalance({
      total: invoice.total,
      montant_paye: invoice.montant_paye,
      montant_avoirs_valides: totals.get(Number(invoice.id)) ?? 0
    })
  }));
}

module.exports = {
  addInvoiceBalances,
  amountToCents,
  centsToAmount,
  computeInvoiceBalance,
  getValidatedCreditNoteTotal
};
