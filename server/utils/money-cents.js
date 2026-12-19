'use strict';

// Arithmétique monétaire en centimes entiers (BigInt) : aucune erreur de précision flottante.
// Les montants stockés en base sont des DECIMAL(14,2) ; ils sont convertis en centimes avec
// arrondi « demi vers le haut » sur la 3e décimale, puis reconvertis en nombre à deux décimales.
const MAX_CENTS = 99999999999999n;

function toCents(value) {
  const raw = (typeof value === 'number' && Number.isFinite(value))
    ? String(value)
    : (typeof value === 'string' ? value.trim() : '');
  if (!raw || raw.length > 80) return null;
  const match = /^([+-]?)(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(raw);
  if (!match) return null;
  const negative = match[1] === '-';
  const exponent = Number(match[4] || 0);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 100) return null;
  const fraction = match[3] || '';
  const digits = BigInt((match[2] + fraction).replace(/^0+(?=\d)/, '') || '0');
  const shift = fraction.length - exponent - 2;
  let cents;
  if (shift > 0) {
    if (shift > 100) return 0n;
    const divisor = 10n ** BigInt(shift);
    const quotient = digits / divisor;
    const remainder = digits % divisor;
    cents = quotient + (remainder * 2n >= divisor ? 1n : 0n);
  } else {
    if (-shift > 100) return null;
    cents = digits * (10n ** BigInt(-shift));
  }
  if (cents > MAX_CENTS) return null;
  return negative ? -cents : cents;
}

function fromCents(cents) {
  return Number(cents) / 100;
}

function requireCents(value, label = 'Montant') {
  const cents = toCents(value);
  if (cents === null) throw new Error(`${label} invalide.`);
  return cents;
}

/** a + b en centimes, retourné comme nombre à deux décimales. */
function addAmounts(a, b) {
  return fromCents(requireCents(a) + requireCents(b));
}

/** a - b, plancher à 0 (un solde payé ne devient jamais négatif). */
function subtractAmountsFloor(a, b) {
  const result = requireCents(a) - requireCents(b);
  return fromCents(result < 0n ? 0n : result);
}

/** Somme d'une liste de montants (centimes entiers), résultat à deux décimales. */
function sumAmounts(values) {
  let total = 0n;
  for (const value of values) total += requireCents(value);
  return fromCents(total);
}

/**
 * quantité × prix unitaire, arrondi au centime (demi vers le haut) en arithmétique entière.
 * Quantité et prix acceptent jusqu'à 6 décimales ; seul le résultat est arrondi.
 */
function multiplyAmounts(quantite, prix) {
  const parse = (value) => {
    const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(String(value).trim());
    if (!m) return null;
    return BigInt(m[1] + (m[2] || '').padEnd(6, '0'));
  };
  const q = parse(quantite);
  const p = parse(prix);
  if (q === null) throw new Error('Quantité invalide.');
  if (p === null) throw new Error('Prix invalide.');
  // q et p sont mis à l'échelle 1e6 : le produit est à l'échelle 1e12, le centime à 1e10.
  const product = q * p * 100n;
  const divisor = 10n ** 12n;
  const quotient = product / divisor;
  const remainder = product % divisor;
  const result = quotient + (remainder * 2n >= divisor ? 1n : 0n);
  if (result > MAX_CENTS) throw new Error('Montant trop élevé.');
  return fromCents(result);
}

module.exports = {
  sumAmounts,
  multiplyAmounts, MAX_CENTS, toCents, fromCents, requireCents, addAmounts, subtractAmountsFloor };
