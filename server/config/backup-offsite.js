'use strict';

// Réplication hors serveur des sauvegardes chiffrées vers un stockage compatible S3.
//
// Principes :
//  - une sauvegarde n'est « réussie » que lorsque sa copie distante existe ET a été vérifiée
//    (taille, empreinte SHA-256 calculée localement, checksum renvoyé par le stockage) ;
//  - aucune sauvegarde locale n'est supprimée tant que sa copie distante n'est pas vérifiée
//    (un marqueur `<archive>.offsite.json` atteste cette vérification) ;
//  - aucun secret n'est enregistré dans le dépôt : les identifiants viennent de l'environnement
//    ou de fichiers (`BACKUP_S3_*_FILE`, secrets Docker) ;
//  - le client S3 n'est chargé qu'à l'usage (le SDK reste optionnel pour les installations
//    qui n'activent pas la réplication distante).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');

const MARKER_SUFFIX = '.offsite.json';

function readSecret(name, env = process.env) {
  const direct = env[name];
  if (direct) return String(direct).trim();
  const filePath = env[`${name}_FILE`];
  if (!filePath) return '';
  try {
    return fs.readFileSync(filePath, 'utf8').trim();
  } catch (err) {
    throw new Error(`Impossible de lire ${name}_FILE : ${err.message}`);
  }
}

/** Retourne la configuration distante, ou null lorsque la réplication n'est pas configurée. */
function getOffsiteConfig(env = process.env) {
  const bucket = String(env.BACKUP_S3_BUCKET || '').trim();
  if (!bucket) return null;
  const accessKeyId = readSecret('BACKUP_S3_ACCESS_KEY_ID', env);
  const secretAccessKey = readSecret('BACKUP_S3_SECRET_ACCESS_KEY', env);
  if (!accessKeyId || !secretAccessKey) {
    throw new Error('BACKUP_S3_BUCKET est défini mais BACKUP_S3_ACCESS_KEY_ID / BACKUP_S3_SECRET_ACCESS_KEY (ou leurs variantes _FILE) sont absents.');
  }
  const prefix = String(env.BACKUP_S3_PREFIX || 'samafacture/').replace(/^\/+/, '');
  return {
    bucket,
    prefix: prefix && !prefix.endsWith('/') ? `${prefix}/` : prefix,
    region: String(env.BACKUP_S3_REGION || 'auto').trim(),
    endpoint: String(env.BACKUP_S3_ENDPOINT || '').trim() || undefined,
    forcePathStyle: env.BACKUP_S3_FORCE_PATH_STYLE === 'true',
    accessKeyId,
    secretAccessKey,
    deepVerify: env.BACKUP_OFFSITE_DEEP_VERIFY === 'true'
  };
}

function isOffsiteRequired(env = process.env) {
  return env.BACKUP_OFFSITE_REQUIRED === 'true';
}

function createS3Client(config) {
  let S3Client;
  try {
    ({ S3Client } = require('@aws-sdk/client-s3'));
  } catch (err) {
    throw new Error('Le paquet @aws-sdk/client-s3 est requis pour la réplication distante (npm install dans server/).');
  }
  return new S3Client({
    region: config.region,
    endpoint: config.endpoint,
    forcePathStyle: config.forcePathStyle,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey }
  });
}

async function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(filePath), hash);
  return hash.digest();
}

function commands() {
  // Chargées à l'usage : voir createS3Client.
  return require('@aws-sdk/client-s3');
}

/**
 * Envoie l'archive puis vérifie la copie distante. Lève une erreur si la copie n'est pas
 * prouvée (objet absent, taille ou empreinte différentes).
 * `deps` permet d'injecter un faux client dans les tests : { client, sdk }.
 */
async function uploadAndVerify(filePath, config, deps = {}) {
  const sdk = deps.sdk || commands();
  const client = deps.client || createS3Client(config);
  const fileName = path.basename(filePath);
  const key = `${config.prefix}${fileName}`;
  const stat = await fs.promises.stat(filePath);
  if (!stat.size) throw new Error('Archive locale vide : rien à répliquer.');
  const digest = await sha256File(filePath);
  const sha256Hex = digest.toString('hex');
  const sha256B64 = digest.toString('base64');

  // Objet immuable par nom : ne jamais écraser une archive distante existante.
  let existing = null;
  try {
    existing = await client.send(new sdk.HeadObjectCommand({ Bucket: config.bucket, Key: key }));
  } catch (err) {
    const status = err?.$metadata?.httpStatusCode;
    if (!(status === 404 || err?.name === 'NotFound' || err?.name === 'NoSuchKey')) throw err;
  }
  let versionId = null;
  if (existing) {
    if (existing.Metadata?.sha256 !== sha256Hex) {
      throw new Error(`Une archive distante différente existe déjà sous ${key} : transfert refusé pour ne rien écraser.`);
    }
    versionId = existing.VersionId || null;
  } else {
    const put = await client.send(new sdk.PutObjectCommand({
      Bucket: config.bucket,
      Key: key,
      Body: fs.createReadStream(filePath),
      ContentLength: stat.size,
      ContentType: 'application/octet-stream',
      ChecksumSHA256: sha256B64,
      Metadata: { sha256: sha256Hex }
    }));
    versionId = put?.VersionId || null;
  }

  // Vérification indépendante de l'envoi : l'objet doit exister avec la bonne taille et l'empreinte attendue.
  const head = await client.send(new sdk.HeadObjectCommand({ Bucket: config.bucket, Key: key, ChecksumMode: 'ENABLED' }));
  if (Number(head.ContentLength) !== stat.size) {
    throw new Error(`Copie distante incohérente : ${head.ContentLength} octets au lieu de ${stat.size}.`);
  }
  if (head.Metadata?.sha256 !== sha256Hex) {
    throw new Error('Copie distante incohérente : empreinte SHA-256 différente de l’archive locale.');
  }
  if (head.ChecksumSHA256 && head.ChecksumSHA256 !== sha256B64) {
    throw new Error('Copie distante incohérente : checksum SHA-256 du stockage différent.');
  }

  if (config.deepVerify) {
    const got = await client.send(new sdk.GetObjectCommand({ Bucket: config.bucket, Key: key }));
    const hash = crypto.createHash('sha256');
    await pipeline(got.Body, hash);
    if (hash.digest('hex') !== sha256Hex) throw new Error('Vérification approfondie : le contenu relu depuis le stockage diffère.');
  }

  let versioning = 'inconnu';
  try {
    const v = await client.send(new sdk.GetBucketVersioningCommand({ Bucket: config.bucket }));
    versioning = v?.Status === 'Enabled' ? 'actif' : 'inactif';
  } catch (_) { /* droit non accordé : le versionnement reste à vérifier côté fournisseur */ }

  return {
    key,
    bucket: config.bucket,
    sha256: sha256Hex,
    size: stat.size,
    version_id: head.VersionId || versionId,
    etag: head.ETag || null,
    versioning,
    verified_at: new Date().toISOString()
  };
}

async function writeOffsiteMarker(filePath, info) {
  const markerPath = `${filePath}${MARKER_SUFFIX}`;
  const temp = `${markerPath}.tmp`;
  await fs.promises.writeFile(temp, JSON.stringify(info, null, 2), { mode: 0o600 });
  await fs.promises.rename(temp, markerPath);
  return markerPath;
}

async function readOffsiteMarker(filePath) {
  try {
    return JSON.parse(await fs.promises.readFile(`${filePath}${MARKER_SUFFIX}`, 'utf8'));
  } catch (_) {
    return null;
  }
}

/** Une archive locale peut être supprimée uniquement si sa copie distante a été vérifiée. */
async function hasVerifiedOffsiteCopy(filePath) {
  const marker = await readOffsiteMarker(filePath);
  if (!marker || !marker.verified_at || !marker.key || !marker.sha256) return false;
  try {
    const stat = await fs.promises.stat(filePath);
    return Number(marker.size) === stat.size;
  } catch (_) {
    return false;
  }
}

async function replicateBackup(filePath, deps = {}) {
  const config = deps.config || getOffsiteConfig();
  if (!config) throw new Error('Réplication distante non configurée (BACKUP_S3_BUCKET absent).');
  const info = await uploadAndVerify(filePath, config, deps);
  await writeOffsiteMarker(filePath, info);
  return info;
}

/**
 * Télécharge une archive distante dans destPath et vérifie son empreinte SHA-256
 * (empreinte attendue passée en paramètre, sinon métadonnée de l'objet).
 */
async function downloadBackup(key, destPath, options = {}, deps = {}) {
  const config = deps.config || getOffsiteConfig();
  if (!config) throw new Error('Stockage distant non configuré (BACKUP_S3_BUCKET absent).');
  const sdk = deps.sdk || commands();
  const client = deps.client || createS3Client(config);
  const fullKey = key.startsWith(config.prefix) ? key : `${config.prefix}${key}`;
  const got = await client.send(new sdk.GetObjectCommand({ Bucket: config.bucket, Key: fullKey }));
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(destPath, { flags: 'wx', mode: 0o600 });
  const { Transform } = require('stream');
  const tee = new Transform({ transform(chunk, _enc, cb) { hash.update(chunk); cb(null, chunk); } });
  try {
    await pipeline(got.Body, tee, out);
  } catch (err) {
    await fs.promises.unlink(destPath).catch(() => {});
    throw err;
  }
  const actual = hash.digest('hex');
  const expected = options.expectedSha256 || got.Metadata?.sha256;
  if (!expected) {
    await fs.promises.unlink(destPath).catch(() => {});
    throw new Error('Aucune empreinte de référence : fournissez --sha256 ou utilisez une archive créée par cette application.');
  }
  if (actual !== String(expected).toLowerCase()) {
    await fs.promises.unlink(destPath).catch(() => {});
    throw new Error('Empreinte SHA-256 de l’archive téléchargée différente de la référence : archive corrompue ou altérée.');
  }
  return { path: destPath, sha256: actual, key: fullKey };
}

/** Liste les archives distantes (plus récentes d'abord). */
async function listRemoteBackups(deps = {}) {
  const config = deps.config || getOffsiteConfig();
  if (!config) return [];
  const sdk = deps.sdk || commands();
  const client = deps.client || createS3Client(config);
  const items = [];
  let token;
  do {
    const page = await client.send(new sdk.ListObjectsV2Command({ Bucket: config.bucket, Prefix: config.prefix, ContinuationToken: token }));
    for (const obj of page.Contents || []) {
      if (/\.sql\.gz(\.enc)?$/.test(obj.Key)) items.push({ key: obj.Key, size: obj.Size, last_modified: obj.LastModified });
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return items.sort((a, b) => new Date(b.last_modified) - new Date(a.last_modified));
}

module.exports = {
  MARKER_SUFFIX,
  readSecret,
  getOffsiteConfig,
  isOffsiteRequired,
  uploadAndVerify,
  replicateBackup,
  downloadBackup,
  listRemoteBackups,
  writeOffsiteMarker,
  readOffsiteMarker,
  hasVerifiedOffsiteCopy
};
