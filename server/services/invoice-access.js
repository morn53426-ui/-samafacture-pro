'use strict';

const crypto = require('crypto');
const { pool } = require('../config/db');

// Jeton privé de consultation détaillée d'une facture : 32 octets aléatoires (256 bits),
// encodés en hexadécimal (64 caractères). Il est volontairement distinct du code court
// imprimé dans le QR code (vérification publique minimale) : posséder le QR ne donne
// jamais accès au détail du document. Seule l'empreinte SHA-256 est stockée.
const TOKEN_PATTERN = /^[a-f0-9]{64}$/;
const DEFAULT_TTL_DAYS = 30;
const MAX_TTL_DAYS = 365;

function ttlDays(value) {
  const raw = value === undefined ? process.env.INVOICE_ACCESS_TTL_DAYS : value;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_TTL_DAYS;
  return Math.min(parsed, MAX_TTL_DAYS);
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function isWellFormedToken(token) {
  return typeof token === 'string' && TOKEN_PATTERN.test(token);
}

/**
 * Crée un nouvel accès privé pour une facture du tenant. Retourne le jeton en clair UNE
 * seule fois (il n'est jamais relisible ensuite) et sa date d'expiration.
 */
async function issueInvoiceAccess({ factureId, userId, ttlDays: ttl, db = pool }) {
  const days = ttlDays(ttl);
  const token = crypto.randomBytes(32).toString('hex');
  const [result] = await db.query(
    `INSERT INTO facture_acces_publics (facture_id, user_id, token_hash, expires_at)
     SELECT f.id, f.user_id, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? DAY)
     FROM factures f WHERE f.id = ? AND f.user_id = ?`,
    [hashToken(token), days, factureId, userId]
  );
  if (!result.affectedRows) throw new Error('Document introuvable.');
  const [[row]] = await db.query('SELECT expires_at FROM facture_acces_publics WHERE token_hash = ?', [hashToken(token)]);
  return { token, expiresAt: row.expires_at };
}

/** Révoque tous les accès actifs d'une facture du tenant. Retourne le nombre d'accès révoqués. */
async function revokeInvoiceAccess({ factureId, userId, db = pool }) {
  const [result] = await db.query(
    `UPDATE facture_acces_publics SET revoked_at = UTC_TIMESTAMP()
     WHERE facture_id = ? AND user_id = ? AND revoked_at IS NULL`,
    [factureId, userId]
  );
  return result.affectedRows;
}

/**
 * Résout un jeton : retourne l'identifiant de la facture si le jeton est valide, non révoqué
 * et non expiré, sinon null. Un jeton mal formé n'atteint jamais la base de données.
 */
async function resolveInvoiceAccess({ factureId, token, db = pool }) {
  if (!isWellFormedToken(token) || !/^\d+$/.test(String(factureId))) return null;
  const [rows] = await db.query(
    `SELECT id FROM facture_acces_publics
     WHERE facture_id = ? AND token_hash = ? AND revoked_at IS NULL AND expires_at > UTC_TIMESTAMP()
     LIMIT 1`,
    [factureId, hashToken(token)]
  );
  if (!rows[0]) return null;
  await db.query(
    'UPDATE facture_acces_publics SET last_used_at = UTC_TIMESTAMP(), use_count = use_count + 1 WHERE id = ?',
    [rows[0].id]
  );
  return { accessId: rows[0].id };
}

/** URL de consultation à envoyer au client (le jeton est dans le paramètre `code`). */
function buildConsultationUrl(baseUrl, factureId, token) {
  return `${String(baseUrl).replace(/\/$/, '')}/consulter.html?id=${factureId}&code=${token}`;
}

module.exports = {
  TOKEN_PATTERN,
  hashToken,
  isWellFormedToken,
  issueInvoiceAccess,
  revokeInvoiceAccess,
  resolveInvoiceAccess,
  buildConsultationUrl
};
