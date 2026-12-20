'use strict';

const crypto = require('node:crypto');

/**
 * Jetons publics des documents (QR d'authenticité et lien de consultation).
 *
 * Deux usages strictement séparés :
 *  - le code du QR (`verification_code`) sert uniquement à /api/public/verifier et
 *    n'expose aucune donnée client, aucune ligne et aucune coordonnée bancaire ;
 *  - les liens de consultation complète utilisent des jetons aléatoires de 32 octets
 *    (64 caractères hexadécimaux), stockés uniquement sous forme de hash SHA-256,
 *    avec expiration et révocation possibles.
 *
 * Les factures historiques créées avant cette séparation conservent leur ancien code
 * à 10 caractères hexadécimaux pour la vérification QR. La consultation publique via
 * ce code historique reste tolérée uniquement pour ces documents et seulement jusqu'à
 * l'émission d'un nouveau jeton de consultation (colonne legacy_consultation_allowed).
 */

const PUBLIC_TOKEN_PATTERN = /^[a-f0-9]{64}$/i;
const LEGACY_VERIFICATION_CODE_PATTERN = /^[a-f0-9]{10}$/i;
const VERIFICATION_CODE_PATTERN = /^(?:[a-f0-9]{10}|[a-f0-9]{64})$/i;
const TOKEN_PURPOSE_CONSULT = 'consult';

function generatePublicToken() {
  return crypto.randomBytes(32).toString('hex');
}

function generateVerificationCode() {
  return generatePublicToken();
}

function hashPublicToken(token) {
  return crypto.createHash('sha256').update(String(token), 'utf8').digest('hex');
}

function consultationTokenTtlDays() {
  const raw = Number(process.env.PUBLIC_CONSULT_TOKEN_TTL_DAYS);
  if (!Number.isInteger(raw) || raw < 1 || raw > 365) return 90;
  return raw;
}

function isValidVerificationCode(code) {
  return typeof code === 'string' && VERIFICATION_CODE_PATTERN.test(code);
}

function isPublicTokenFormat(token) {
  return typeof token === 'string' && PUBLIC_TOKEN_PATTERN.test(token);
}

function isLegacyVerificationCode(code) {
  return typeof code === 'string' && LEGACY_VERIFICATION_CODE_PATTERN.test(code);
}

/**
 * Assure la présence d'un code QR stable pour une facture. Les nouveaux documents
 * reçoivent 32 octets aléatoires ; un document historique sans code en reçoit un
 * également. Un code historique à 10 caractères déjà imprimé n'est jamais remplacé.
 */
async function ensureVerificationCode(executor, userId, facture) {
  if (facture && isValidVerificationCode(String(facture.verification_code || ''))) {
    return String(facture.verification_code);
  }
  const code = generateVerificationCode();
  const [result] = await executor.query(
    'UPDATE factures SET verification_code = ? WHERE id = ? AND user_id = ? AND (verification_code IS NULL OR verification_code = \'\')',
    [code, facture.id, userId]
  );
  if (result && Number(result.affectedRows) === 0) {
    const [rows] = await executor.query(
      'SELECT verification_code FROM factures WHERE id = ? AND user_id = ? LIMIT 1',
      [facture.id, userId]
    );
    if (rows[0] && isValidVerificationCode(String(rows[0].verification_code || ''))) {
      return String(rows[0].verification_code);
    }
  }
  facture.verification_code = code;
  return code;
}

/**
 * Émet un jeton de consultation complète. Seul le hash est conservé en base ; le
 * jeton en clair n'est renvoyé qu'une fois au créateur du lien (email ou partage).
 */
async function createConsultationToken(executor, userId, factureId) {
  const token = generatePublicToken();
  const tokenHash = hashPublicToken(token);
  const ttlDays = consultationTokenTtlDays();
  await executor.query(
    `INSERT INTO facture_public_tokens (facture_id, user_id, purpose, token_hash, expires_at)
     VALUES (?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? DAY))`,
    [factureId, userId, TOKEN_PURPOSE_CONSULT, tokenHash, ttlDays]
  );
  return { token, tokenHash, expiresInDays: ttlDays };
}

/** Révoque tous les liens de consultation actifs d'une facture, sans rien supprimer. */
async function revokeConsultationTokens(executor, userId, factureId) {
  const [result] = await executor.query(
    `UPDATE facture_public_tokens
     SET revoked_at = NOW()
     WHERE facture_id = ? AND user_id = ? AND purpose = ? AND revoked_at IS NULL`,
    [factureId, userId, TOKEN_PURPOSE_CONSULT]
  );
  return Number(result.affectedRows || 0);
}

/**
 * Vérifie un jeton de consultation et retourne l'identifiant de la facture associée.
 * Accepte aussi l'ancien code de vérification à 10 hexadécimaux uniquement pour les
 * factures historiques explicitement marquées et tant qu'aucun nouveau lien n'a été émis.
 */
async function resolveConsultationAccess(executor, factureId, token) {
  if (!token || !/^\d+$/.test(String(factureId))) return false;

  if (isPublicTokenFormat(token)) {
    const tokenHash = hashPublicToken(token);
    const [rows] = await executor.query(
      `SELECT t.id
       FROM facture_public_tokens t
       JOIN factures f ON f.id = t.facture_id AND f.user_id = t.user_id
       WHERE t.token_hash = ? AND t.facture_id = ? AND t.purpose = ?
         AND t.revoked_at IS NULL
         AND (t.expires_at IS NULL OR t.expires_at > NOW())
       LIMIT 1`,
      [tokenHash, factureId, TOKEN_PURPOSE_CONSULT]
    );
    return rows.length > 0;
  }

  if (isLegacyVerificationCode(token)) {
    const [rows] = await executor.query(
      `SELECT f.id
       FROM factures f
       WHERE f.id = ? AND f.verification_code = ? AND f.legacy_consultation_allowed = 1
         AND NOT EXISTS (
           SELECT 1 FROM facture_public_tokens t
           WHERE t.facture_id = f.id AND t.purpose = ?
         )
       LIMIT 1`,
      [factureId, token, TOKEN_PURPOSE_CONSULT]
    );
    return rows.length > 0;
  }

  return false;
}

module.exports = {
  PUBLIC_TOKEN_PATTERN,
  LEGACY_VERIFICATION_CODE_PATTERN,
  VERIFICATION_CODE_PATTERN,
  generatePublicToken,
  generateVerificationCode,
  hashPublicToken,
  isValidVerificationCode,
  isPublicTokenFormat,
  isLegacyVerificationCode,
  ensureVerificationCode,
  createConsultationToken,
  revokeConsultationTokens,
  resolveConsultationAccess,
  consultationTokenTtlDays
};
