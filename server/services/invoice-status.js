const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function amountToCents(value) {
  if (typeof value === 'bigint') return value;
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const sign = match[1] === '-' ? -1n : 1n;
  const whole = BigInt(match[2]);
  const fraction = BigInt((match[3] || '').padEnd(2, '0') || '0');
  return sign * (whole * 100n + fraction);
}

/**
 * Statut financier calculé sans écriture en base.
 * today doit être la date civile YYYY-MM-DD du fuseau de l'entreprise.
 */
function resolveInvoiceStatus(invoice, today) {
  const stored = String(invoice?.statut || 'en_attente');
  if (stored === 'annulee') return 'annulee';
  if (String(invoice?.type || 'facture') !== 'facture') return stored;

  const totalCents = amountToCents(invoice?.total);
  const paidCents = amountToCents(invoice?.montant_paye ?? 0);
  if (totalCents === null || paidCents === null || totalCents <= 0n) return stored;
  if (paidCents >= totalCents) return 'payee';
  // Une facture soldée par avoir n'est ni « payée » ni « en retard ».
  const creditCents = amountToCents(invoice?.montant_avoirs_valides ?? 0) ?? 0n;
  if (creditCents > 0n && paidCents + creditCents >= totalCents) {
    return stored === 'en_retard' ? 'en_attente' : stored;
  }

  const dueDate = String(invoice?.date_echeance || '').slice(0, 10);
  const currentDate = String(today || '');
  if (ISO_DATE.test(dueDate) && ISO_DATE.test(currentDate) && dueDate < currentDate) return 'en_retard';
  return 'en_attente';
}

/** Somme SQL des avoirs validés d'une facture désignée par son alias. */
function validatedCreditsSql(alias = 'f') {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(alias)) {
    throw new TypeError('Alias SQL de facture invalide.');
  }
  return '(SELECT COALESCE(SUM(sf_av.montant), 0) FROM pro_avoirs sf_av WHERE sf_av.user_id = ' + alias +
    '.user_id AND sf_av.facture_id = ' + alias + ".id AND sf_av.statut = 'valide')";
}

/**
 * Expression SQL stricte pour les alias internes du code appelant.
 * Elle applique la même priorité que resolveInvoiceStatus et ajoute un paramètre date.
 */
function invoiceStatusSql(alias = 'f') {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(alias)) {
    throw new TypeError('Alias SQL de facture invalide.');
  }
  return 'CASE ' +
    'WHEN ' + alias + ".statut = 'annulee' THEN 'annulee' " +
    'WHEN ' + alias + ".type <> 'facture' THEN " + alias + '.statut ' +
    'WHEN ' + alias + '.total > 0 AND COALESCE(' + alias + '.montant_paye, 0) >= ' + alias + ".total THEN 'payee' " +
    'WHEN ' + alias + '.total > 0 AND ' + validatedCreditsSql(alias) + ' > 0 AND COALESCE(' + alias + '.montant_paye, 0) + ' +
      validatedCreditsSql(alias) + ' >= ' + alias + '.total THEN CASE WHEN ' + alias + ".statut = 'en_retard' THEN 'en_attente' ELSE " + alias + '.statut END ' +
    'WHEN ' + alias + '.total > 0 AND COALESCE(' + alias + '.montant_paye, 0) < ' + alias + '.total ' +
      'AND ' + alias + '.date_echeance IS NOT NULL AND ' + alias + ".date_echeance < ? THEN 'en_retard' " +
    'WHEN ' + alias + '.total > 0 AND COALESCE(' + alias + '.montant_paye, 0) < ' + alias + ".total THEN 'en_attente' " +
    'ELSE ' + alias + '.statut END';
}

module.exports = { amountToCents, resolveInvoiceStatus, invoiceStatusSql, validatedCreditsSql };
