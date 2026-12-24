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

  const dueDate = String(invoice?.date_echeance || '').slice(0, 10);
  const currentDate = String(today || '');
  if (ISO_DATE.test(dueDate) && ISO_DATE.test(currentDate) && dueDate < currentDate) return 'en_retard';
  return 'en_attente';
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
    'WHEN ' + alias + '.total > 0 AND COALESCE(' + alias + '.montant_paye, 0) < ' + alias + '.total ' +
      'AND ' + alias + '.date_echeance IS NOT NULL AND ' + alias + ".date_echeance < ? THEN 'en_retard' " +
    'WHEN ' + alias + '.total > 0 AND COALESCE(' + alias + '.montant_paye, 0) < ' + alias + ".total THEN 'en_attente' " +
    'ELSE ' + alias + '.statut END';
}

module.exports = { amountToCents, resolveInvoiceStatus, invoiceStatusSql };
