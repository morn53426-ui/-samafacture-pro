'use strict';
// Double authentification (TOTP, RFC 6238) des administrateurs plateforme. Aucune dépendance :
// HMAC-SHA1, 6 chiffres, pas de 30 s, tolérance ±1 pas.
const crypto = require('node:crypto');

const PAS_SECONDES = 30;
const CHIFFRES = 6;
const DUREE_PREUVE_MS = 30 * 60 * 1000;
const COOKIE = 'sf_admin_mfa';
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32(buffer) {
  let bits = 0; let valeur = 0; let sortie = '';
  for (const octet of buffer) {
    valeur = (valeur << 8) | octet; bits += 8;
    while (bits >= 5) { sortie += ALPHABET[(valeur >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) sortie += ALPHABET[(valeur << (5 - bits)) & 31];
  return sortie;
}
function debase32(texte) {
  let bits = 0; let valeur = 0; const octets = [];
  for (const c of String(texte).toUpperCase().replace(/=+$/, '')) {
    const i = ALPHABET.indexOf(c);
    if (i < 0) throw new TypeError('Secret invalide.');
    valeur = (valeur << 5) | i; bits += 5;
    if (bits >= 8) { octets.push((valeur >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(octets);
}

function genererSecret() { return base32(crypto.randomBytes(20)); }

function code(secretBase32, pas) {
  const compteur = Buffer.alloc(8);
  compteur.writeBigUInt64BE(BigInt(pas));
  const h = crypto.createHmac('sha1', debase32(secretBase32)).update(compteur).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 10 ** CHIFFRES).padStart(CHIFFRES, '0');
}

/** Renvoie le pas TOTP correspondant au code saisi, ou null. */
function verifierCode(secretBase32, saisi, maintenant = Date.now()) {
  const texte = String(saisi || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(texte)) return null;
  const courant = Math.floor(maintenant / 1000 / PAS_SECONDES);
  for (const pas of [courant, courant - 1, courant + 1]) {
    const attendu = Buffer.from(code(secretBase32, pas));
    if (crypto.timingSafeEqual(attendu, Buffer.from(texte))) return pas;
  }
  return null;
}

function uriOtpauth(secret, email) {
  const libelle = encodeURIComponent(`SamaFacture Pro:${email}`);
  return `otpauth://totp/${libelle}?secret=${secret}&issuer=SamaFacture%20Pro&algorithm=SHA1&digits=${CHIFFRES}&period=${PAS_SECONDES}`;
}

function cleChiffrement() {
  const secret = process.env.DATA_ENCRYPTION_KEY || process.env.JWT_SECRET;
  if (!secret) throw new Error('DATA_ENCRYPTION_KEY ou JWT_SECRET est requis.');
  return crypto.createHash('sha256').update(String(secret) + '|samafacture-pro|admin-totp-v1').digest();
}
function chiffrerSecret(secret) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', cleChiffrement(), iv);
  const data = Buffer.concat([c.update(secret, 'utf8'), c.final()]);
  return ['v1', iv.toString('hex'), c.getAuthTag().toString('hex'), data.toString('hex')].join(':');
}
function dechiffrerSecret(chiffre) {
  const [v, iv, tag, data] = String(chiffre || '').split(':');
  if (v !== 'v1' || !data) throw new Error('Secret TOTP illisible.');
  const d = crypto.createDecipheriv('aes-256-gcm', cleChiffrement(), Buffer.from(iv, 'hex'));
  d.setAuthTag(Buffer.from(tag, 'hex'));
  return Buffer.concat([d.update(Buffer.from(data, 'hex')), d.final()]).toString('utf8');
}

// Preuve de contrôle : liée au compte ET à la session en cours (la déconnexion l'invalide).
function signer(userId, jetonSession, expire) {
  const empreinte = crypto.createHash('sha256').update(String(jetonSession)).digest('hex').slice(0, 32);
  const corps = `${Number(userId)}.${empreinte}.${expire}`;
  const sig = crypto.createHmac('sha256', cleChiffrement()).update(corps).digest('hex');
  return `${corps}.${sig}`;
}
function emettrePreuve(userId, jetonSession, maintenant = Date.now()) {
  return signer(userId, jetonSession, maintenant + DUREE_PREUVE_MS);
}
function preuveValide(preuve, userId, jetonSession, maintenant = Date.now()) {
  const [id, , expire, sig] = String(preuve || '').split('.');
  if (!sig || Number(expire) < maintenant) return false;
  const attendu = signer(userId, jetonSession, Number(expire));
  const a = Buffer.from(attendu); const b = Buffer.from(String(preuve));
  return a.length === b.length && crypto.timingSafeEqual(a, b) && String(Number(id)) === String(Number(userId));
}

module.exports = {
  COOKIE, DUREE_PREUVE_MS, genererSecret, verifierCode, uriOtpauth,
  chiffrerSecret, dechiffrerSecret, emettrePreuve, preuveValide, code
};
