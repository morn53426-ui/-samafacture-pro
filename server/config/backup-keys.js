'use strict';

// Gestion des clés de chiffrement des sauvegardes (P1-9).
//
// Deux formats d'archive coexistent :
//  - SFBK1 : MAGIC(5) | IV(12) | chiffré | tag(16). Aucun identifiant de clé. Écrit tant que
//    seul BACKUP_ENCRYPTION_KEY est configuré (comportement historique inchangé).
//  - SFBK2 : MAGIC(5) | longueur_id(1) | id(ASCII) | IV(12) | chiffré | tag(16). L'identifiant
//    de clé est authentifié par GCM (AAD) : modifier l'en-tête invalide l'archive.
//
// Le trousseau BACKUP_ENCRYPTION_KEYRING est un objet JSON :
//   {"current":"2026-12","keys":{"2026-12":"<64 hex>","2026-06":"<64 hex>"}}
// L'identifiant « legacy » peut y héberger l'ancienne clé unique pour relire les archives SFBK1
// une fois BACKUP_ENCRYPTION_KEY retirée de la configuration.

const MAGIC_V1 = Buffer.from('SFBK1');
const MAGIC_V2 = Buffer.from('SFBK2');
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const LEGACY_KEY_ID = 'legacy';
const KEY_ID_PATTERN = /^[A-Za-z0-9._-]{1,32}$/;
const HEX_KEY_PATTERN = /^[a-fA-F0-9]{64}$/;
// Taille maximale d'un en-tête SFBK2 : magic + longueur + id (32) + IV.
const MAX_HEADER_LENGTH = MAGIC_V2.length + 1 + 32 + IV_LENGTH;

/** Lit et valide BACKUP_ENCRYPTION_KEYRING. Renvoie null si la variable est absente.
 * Les messages d'erreur ne contiennent jamais de matériel de clé. */
function parseKeyring(raw = process.env.BACKUP_ENCRYPTION_KEYRING) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('BACKUP_ENCRYPTION_KEYRING doit contenir un objet JSON valide.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
    || !parsed.keys || typeof parsed.keys !== 'object' || Array.isArray(parsed.keys)) {
    throw new Error('BACKUP_ENCRYPTION_KEYRING doit avoir la forme {"current":"<id>","keys":{"<id>":"<64 hex>"}}.');
  }
  const keys = new Map();
  for (const [id, value] of Object.entries(parsed.keys)) {
    if (!KEY_ID_PATTERN.test(id)) {
      throw new Error('BACKUP_ENCRYPTION_KEYRING : identifiant de clé invalide (1 à 32 caractères parmi A-Z a-z 0-9 . _ -).');
    }
    if (typeof value !== 'string' || !HEX_KEY_PATTERN.test(value)) {
      throw new Error(`BACKUP_ENCRYPTION_KEYRING : la clé « ${id} » doit être une chaîne hexadécimale de 64 caractères (32 octets).`);
    }
    keys.set(id, Buffer.from(value, 'hex'));
  }
  if (keys.size === 0) throw new Error('BACKUP_ENCRYPTION_KEYRING ne contient aucune clé.');
  if (typeof parsed.current !== 'string' || !keys.has(parsed.current)) {
    throw new Error('BACKUP_ENCRYPTION_KEYRING : « current » doit désigner une clé présente dans « keys ».');
  }
  return { current: parsed.current, keys };
}

function readLegacyKey() {
  const value = process.env.BACKUP_ENCRYPTION_KEY;
  if (!value) return null;
  if (!HEX_KEY_PATTERN.test(value)) {
    throw new Error('BACKUP_ENCRYPTION_KEY doit être une clé hexadécimale de 64 caractères (32 octets).');
  }
  return Buffer.from(value, 'hex');
}

/** Configuration de chiffrement à l'écriture : { format, keyId, key } ou null (développement sans clé).
 * Trousseau présent => SFBK2 avec la clé courante ; sinon clé unique => SFBK1 (inchangé). */
function getWriteEncryption() {
  const keyring = parseKeyring();
  if (keyring) return { format: 2, keyId: keyring.current, key: keyring.keys.get(keyring.current) };
  const legacy = readLegacyKey();
  if (legacy) return { format: 1, keyId: null, key: legacy };
  if (process.env.NODE_ENV === 'production') {
    throw new Error('BACKUP_ENCRYPTION_KEY (ou BACKUP_ENCRYPTION_KEYRING) est obligatoire en production ; aucune sauvegarde en clair ne sera créée.');
  }
  return null;
}

/** Construit l'en-tête (IV inclus) et les données authentifiées supplémentaires (AAD). */
function buildHeader(encryption, iv) {
  if (!Buffer.isBuffer(iv) || iv.length !== IV_LENGTH) throw new Error('IV de sauvegarde invalide.');
  if (encryption.format === 1) return { header: Buffer.concat([MAGIC_V1, iv]), aad: null };
  const id = Buffer.from(encryption.keyId, 'ascii');
  const prefix = Buffer.concat([MAGIC_V2, Buffer.from([id.length]), id]);
  return { header: Buffer.concat([prefix, iv]), aad: prefix };
}

/** Analyse l'en-tête d'une archive chiffrée à partir de ses premiers octets. */
function parseHeader(buffer) {
  if (buffer.length >= MAGIC_V1.length && buffer.subarray(0, MAGIC_V1.length).equals(MAGIC_V1)) {
    const length = MAGIC_V1.length + IV_LENGTH;
    if (buffer.length < length) throw new Error('Fichier de sauvegarde chiffré trop court ou corrompu.');
    return { version: 1, keyId: null, headerLength: length, iv: buffer.subarray(MAGIC_V1.length, length), aad: null };
  }
  if (buffer.length >= MAGIC_V2.length && buffer.subarray(0, MAGIC_V2.length).equals(MAGIC_V2)) {
    if (buffer.length < MAGIC_V2.length + 1) throw new Error('Fichier de sauvegarde chiffré trop court ou corrompu.');
    const idLength = buffer[MAGIC_V2.length];
    const prefixLength = MAGIC_V2.length + 1 + idLength;
    const length = prefixLength + IV_LENGTH;
    if (idLength < 1 || idLength > 32 || buffer.length < length) {
      throw new Error('Fichier de sauvegarde chiffré trop court ou corrompu.');
    }
    const keyId = buffer.subarray(MAGIC_V2.length + 1, prefixLength).toString('ascii');
    if (!KEY_ID_PATTERN.test(keyId)) throw new Error('Identifiant de clé de sauvegarde invalide.');
    return { version: 2, keyId, headerLength: length, iv: buffer.subarray(prefixLength, length), aad: buffer.subarray(0, prefixLength) };
  }
  throw new Error('Format de sauvegarde chiffrée inconnu.');
}

/** Choisit la clé de lecture selon l'en-tête. L'identifiant de clé n'est pas secret. */
function resolveReadKey(header) {
  const keyring = parseKeyring();
  if (header.version === 1) {
    const legacy = readLegacyKey() || (keyring && keyring.keys.get(LEGACY_KEY_ID)) || null;
    if (!legacy) {
      throw new Error(`BACKUP_ENCRYPTION_KEY est absente ou invalide (64 caractères hexadécimaux requis) ; une archive SFBK1 peut aussi être lue avec la clé « ${LEGACY_KEY_ID} » du trousseau BACKUP_ENCRYPTION_KEYRING.`);
    }
    return legacy;
  }
  const key = keyring && keyring.keys.get(header.keyId);
  if (!key) {
    throw new Error(`Clé de sauvegarde « ${header.keyId} » introuvable dans BACKUP_ENCRYPTION_KEYRING : conservez les anciennes clés tant que des archives les utilisent.`);
  }
  return key;
}

module.exports = {
  MAGIC_V1,
  MAGIC_V2,
  IV_LENGTH,
  TAG_LENGTH,
  MAX_HEADER_LENGTH,
  LEGACY_KEY_ID,
  parseKeyring,
  getWriteEncryption,
  buildHeader,
  parseHeader,
  resolveReadKey
};
