'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const { Transform, Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

/**
 * Réplication des sauvegardes vers un stockage compatible S3 (AWS S3, MinIO,
 * Scaleway, OVH, etc.) et vérification d'intégrité distante.
 *
 * — Signature AWS SigV4 calculée avec `node:crypto` (aucune dépendance externe).
 * — Aucune donnée n'est envoyée si la configuration est incomplète ou non sécurisée :
 *   HTTPS est obligatoire en production, les archives non chiffrées sont refusées.
 * — L'empreinte SHA-256 de l'archive est stockée dans les métadonnées de l'objet,
 *   puis l'objet est relu intégralement pour vérifier les octets réellement stockés.
 * — Les secrets ne sont jamais journalisés ni inclus dans les erreurs.
 */

const EMPTY_SHA256 = crypto.createHash('sha256').update('').digest('hex');
const OFFSITE_DEFAULTS = {
  prefix: 'samafacture/backups',
  region: 'us-east-1',
  retries: 3,
  timeoutMs: 120000
};

function encodeRfc3986(value) {
  return encodeURIComponent(String(value)).replace(/[!'()*]/g, (char) => (
    '%' + char.charCodeAt(0).toString(16).toUpperCase()
  ));
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function formatAmzDate(now = new Date()) {
  return now.toISOString().replace(/[:-]|\.\d{3}/g, '');
}

function normaliserPrefixe(prefix) {
  const cleaned = String(prefix || OFFSITE_DEFAULTS.prefix).replace(/^\/+|\/+$/g, '');
  const segments = cleaned.split('/').filter(Boolean);
  if (segments.some((segment) => segment === '.' || segment === '..')) {
    throw new Error('BACKUP_S3_PREFIX ne doit pas contenir de segment relatif (./ ou ../).');
  }
  return segments.join('/');
}

function estHoteLocal(hostname) {
  const host = String(hostname || '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
}

function parseBoolean(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  return String(value).trim().toLowerCase() === 'true';
}

function parsePositiveInt(value, fallback, { min = 1, max = 20 } = {}) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

function getOffsiteConfig(env = process.env) {
  const enabled = parseBoolean(env.BACKUP_OFFSITE_ENABLED, false);
  if (!enabled) return { enabled: false };

  const required = [
    'BACKUP_S3_ENDPOINT',
    'BACKUP_S3_BUCKET',
    'BACKUP_S3_ACCESS_KEY_ID',
    'BACKUP_S3_SECRET_ACCESS_KEY'
  ];
  const missing = required.filter((name) => !String(env[name] || '').trim());
  if (missing.length) {
    throw new Error(`Configuration de sauvegarde hors site incomplète : ${missing.join(', ')}.`);
  }

  let endpoint;
  try {
    endpoint = new URL(String(env.BACKUP_S3_ENDPOINT).trim());
  } catch (_err) {
    throw new Error('BACKUP_S3_ENDPOINT doit être une URL valide (ex. https://s3.eu-west-1.amazonaws.com).');
  }
  if (!['https:', 'http:'].includes(endpoint.protocol)) {
    throw new Error('BACKUP_S3_ENDPOINT doit utiliser HTTPS (ou HTTP uniquement en test local).');
  }
  if (endpoint.search || endpoint.hash) {
    throw new Error('BACKUP_S3_ENDPOINT ne doit pas contenir de paramètres ni de fragment.');
  }
  if (endpoint.protocol === 'http:') {
    const allowHttp = parseBoolean(env.BACKUP_OFFSITE_ALLOW_HTTP, false) || estHoteLocal(endpoint.hostname);
    if (env.NODE_ENV === 'production' || !allowHttp) {
      throw new Error('BACKUP_S3_ENDPOINT doit utiliser HTTPS ; HTTP est réservé aux tests locaux ou à BACKUP_OFFSITE_ALLOW_HTTP=true hors production.');
    }
  }

  const bucket = String(env.BACKUP_S3_BUCKET).trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,62}$/.test(bucket)) {
    throw new Error('BACKUP_S3_BUCKET contient des caractères invalides.');
  }

  const region = String(env.BACKUP_S3_REGION || OFFSITE_DEFAULTS.region).trim();
  if (!/^[a-z0-9-]+$/.test(region)) {
    throw new Error('BACKUP_S3_REGION contient des caractères invalides.');
  }

  const serverSideEncryption = String(env.BACKUP_S3_SERVER_SIDE_ENCRYPTION || '').trim();
  if (serverSideEncryption && !['AES256', 'aws:kms'].includes(serverSideEncryption)) {
    throw new Error('BACKUP_S3_SERVER_SIDE_ENCRYPTION doit valoir AES256 ou aws:kms.');
  }

  const basePath = endpoint.pathname && endpoint.pathname !== '/'
    ? endpoint.pathname.replace(/\/+$/, '')
    : '';

  return {
    enabled: true,
    endpoint,
    basePath,
    bucket,
    region,
    prefix: normaliserPrefixe(env.BACKUP_S3_PREFIX || OFFSITE_DEFAULTS.prefix),
    accessKeyId: String(env.BACKUP_S3_ACCESS_KEY_ID).trim(),
    secretAccessKey: String(env.BACKUP_S3_SECRET_ACCESS_KEY),
    forcePathStyle: parseBoolean(env.BACKUP_S3_FORCE_PATH_STYLE, true),
    serverSideEncryption: serverSideEncryption || null,
    kmsKeyId: String(env.BACKUP_S3_KMS_KEY_ID || '').trim() || null,
    allowUnencrypted: env.NODE_ENV !== 'production' && parseBoolean(env.BACKUP_OFFSITE_ALLOW_UNENCRYPTED, false),
    retries: parsePositiveInt(env.BACKUP_OFFSITE_RETRIES, OFFSITE_DEFAULTS.retries, { min: 1, max: 10 }),
    timeoutMs: parsePositiveInt(env.BACKUP_OFFSITE_TIMEOUT_MS, OFFSITE_DEFAULTS.timeoutMs, { min: 1000, max: 600000 })
  };
}

function canonicaliserChemin(pathname) {
  const segments = String(pathname || '/').split('/').map((segment) => encodeRfc3986(decodeURIComponent(segment)));
  const joined = segments.join('/');
  return joined.startsWith('/') ? joined : '/' + joined;
}

function canonicaliserQuery(searchParams) {
  if (!searchParams) return '';
  const entries = searchParams instanceof URLSearchParams
    ? [...searchParams.entries()]
    : Object.entries(searchParams).filter(([, value]) => value !== undefined && value !== null)
      .map(([key, value]) => [key, String(value)]);
  return entries
    .map(([key, value]) => [encodeRfc3986(key), encodeRfc3986(value)])
    .sort(([aKey, aValue], [bKey, bValue]) => (
      aKey < bKey ? -1 : aKey > bKey ? 1 : aValue < bValue ? -1 : aValue > bValue ? 1 : 0
    ))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
}

function signerRequeteS3({
  method,
  url,
  headers = {},
  payloadHash = EMPTY_SHA256,
  accessKeyId,
  secretAccessKey,
  region,
  service = 's3',
  now = new Date()
}) {
  const amzDate = formatAmzDate(now);
  const dateStamp = amzDate.slice(0, 8);
  const lowerHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (lower === 'authorization' || lower === 'content-length') continue;
    lowerHeaders[lower] = String(value).trim().replace(/\s+/g, ' ');
  }
  lowerHeaders.host = url.host;
  lowerHeaders['x-amz-content-sha256'] = payloadHash;
  lowerHeaders['x-amz-date'] = amzDate;

  const signedHeaderNames = Object.keys(lowerHeaders).sort();
  const canonicalHeaders = signedHeaderNames
    .map((name) => `${name}:${lowerHeaders[name]}\n`)
    .join('');
  const signedHeaders = signedHeaderNames.join(';');
  const canonicalUri = canonicaliserChemin(url.pathname);
  const canonicalQuery = canonicaliserQuery(url.searchParams);
  const canonicalRequest = [
    String(method).toUpperCase(),
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest)
  ].join('\n');

  const kDate = hmacSha256('AWS4' + secretAccessKey, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return {
    headers: { ...lowerHeaders, authorization },
    canonicalRequest,
    stringToSign,
    signature,
    amzDate
  };
}

function construireUrlObjet(config, key) {
  const objectKey = String(key || '').replace(/^\/+/, '');
  if (!objectKey || objectKey.split('/').some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new Error('Clé d’objet S3 invalide.');
  }
  const encodedKey = objectKey.split('/').map(encodeRfc3986).join('/');
  const encodedBucket = encodeRfc3986(config.bucket);
  const basePath = config.basePath || '';
  if (config.forcePathStyle) {
    return new URL(`${config.endpoint.protocol}//${config.endpoint.host}${basePath}/${encodedBucket}/${encodedKey}`);
  }
  const portSuffix = config.endpoint.port ? `:${config.endpoint.port}` : '';
  return new URL(`${config.endpoint.protocol}//${config.bucket}.${config.endpoint.hostname}${portSuffix}${basePath}/${encodedKey}`);
}

function nettoyerTexteReponse(text) {
  return String(text || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
}

function erreurRequete(message, statusCode = null) {
  const err = new Error(message);
  if (statusCode !== null) err.statusCode = statusCode;
  return err;
}

function estErreurTransitoire(err) {
  if (!err) return false;
  if (!err.statusCode) return true;
  return err.statusCode === 429 || err.statusCode >= 500;
}

function attendre(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function executerRequete(config, {
  method,
  key,
  headers = {},
  payloadHash = EMPTY_SHA256,
  body = null,
  contentLength = null
}) {
  const url = construireUrlObjet(config, key);
  const signed = signerRequeteS3({
    method,
    url,
    headers,
    payloadHash,
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    region: config.region
  });
  const requestHeaders = { ...signed.headers };
  if (contentLength !== null) requestHeaders['content-length'] = String(contentLength);
  const transport = url.protocol === 'https:' ? https : http;

  return new Promise((resolve, reject) => {
    const req = transport.request(url, {
      method,
      headers: requestHeaders,
      timeout: config.timeoutMs
    }, (res) => resolve({ req, res }));
    req.on('timeout', () => req.destroy(new Error('Délai réseau dépassé vers le stockage S3.')));
    req.on('error', (err) => reject(erreurRequete(`Requête S3 ${method} échouée : ${err.message}`)));
    if (body) {
      body.on('error', (err) => req.destroy(err));
      body.pipe(req);
    } else {
      req.end();
    }
  });
}

async function lireTexteReponse(res, maxLength = 4096) {
  const chunks = [];
  let total = 0;
  for await (const chunk of res) {
    if (total >= maxLength) continue;
    const slice = chunk.length > maxLength - total ? chunk.subarray(0, maxLength - total) : chunk;
    chunks.push(Buffer.from(slice));
    total += slice.length;
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function requeteS3Simple(config, options) {
  const { res } = await executerRequete(config, options);
  if (options.method === 'HEAD') res.resume();
  const text = options.method === 'HEAD' ? '' : await lireTexteReponse(res);
  if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
    const details = text ? ` : ${nettoyerTexteReponse(text)}` : '';
    throw erreurRequete(
      `Stockage S3 : ${options.method} ${options.key} a renvoyé HTTP ${res.statusCode || 'inconnu'}${details}.`,
      res.statusCode || null
    );
  }
  return { statusCode: res.statusCode, headers: res.headers, text };
}

async function sha256Fichier(filePath) {
  const hash = crypto.createHash('sha256');
  let size = 0;
  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => {
      size += chunk.length;
      hash.update(chunk);
    });
    stream.on('error', reject);
    stream.on('end', resolve);
  });
  return { sha256: hash.digest('hex'), size };
}

async function verifierObjetDistant(config, key, { expectedSha256 = null, expectedSize = null } = {}) {
  const head = await requeteS3Simple(config, { method: 'HEAD', key });
  const metaSha = head.headers['x-amz-meta-sha256'] ? String(head.headers['x-amz-meta-sha256']) : null;
  const remoteSize = Number(head.headers['content-length']);
  if (expectedSha256 && metaSha && metaSha !== expectedSha256) {
    throw new Error('L’empreinte SHA-256 distante ne correspond pas à la sauvegarde locale.');
  }
  if (expectedSize !== null && Number.isFinite(remoteSize) && remoteSize !== expectedSize) {
    throw new Error(`La taille distante (${remoteSize}) ne correspond pas à la sauvegarde locale (${expectedSize}).`);
  }

  const { res } = await executerRequete(config, { method: 'GET', key, payloadHash: EMPTY_SHA256 });
  if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
    const text = await lireTexteReponse(res);
    throw erreurRequete(
      `Stockage S3 : GET ${key} a renvoyé HTTP ${res.statusCode || 'inconnu'}${text ? ` : ${nettoyerTexteReponse(text)}` : ''}.`,
      res.statusCode || null
    );
  }

  const hash = crypto.createHash('sha256');
  let size = 0;
  await new Promise((resolve, reject) => {
    res.on('data', (chunk) => {
      size += chunk.length;
      hash.update(chunk);
    });
    res.on('aborted', () => reject(new Error('Téléchargement S3 interrompu avant la fin.')));
    res.on('error', reject);
    res.on('end', resolve);
  });
  const actualSha = hash.digest('hex');

  if (metaSha && actualSha !== metaSha) {
    throw new Error('Intégrité distante compromise : les octets relus ne correspondent pas à l’empreinte SHA-256 publiée.');
  }
  const referenceSha = expectedSha256 || metaSha;
  if (!referenceSha) {
    throw new Error('Aucune empreinte SHA-256 de référence n’est disponible pour vérifier la sauvegarde distante.');
  }
  if (actualSha !== referenceSha) {
    throw new Error('Intégrité distante compromise : l’empreinte SHA-256 relue diffère de l’empreinte attendue.');
  }
  if (expectedSize !== null && size !== expectedSize) {
    throw new Error(`Taille relue (${size}) différente de la taille attendue (${expectedSize}).`);
  }

  return {
    sha256: actualSha,
    size,
    etag: head.headers.etag || null
  };
}

async function repliquerSauvegardeDistante(fichier, { env = process.env } = {}) {
  const config = getOffsiteConfig(env);
  if (!config.enabled) {
    throw new Error('La réplication hors site est désactivée (BACKUP_OFFSITE_ENABLED=true requis).');
  }
  const resolvedPath = path.resolve(String(fichier || ''));
  const stat = await fs.promises.stat(resolvedPath);
  if (!stat.isFile()) throw new Error('La sauvegarde à répliquer doit être un fichier.');
  if (!stat.size) throw new Error('La sauvegarde à répliquer est vide.');

  const isEncrypted = resolvedPath.endsWith('.sql.gz.enc');
  if (!isEncrypted && !config.allowUnencrypted) {
    throw new Error('Refus de répliquer une sauvegarde non chiffrée (.sql.gz.enc attendu).');
  }

  const { sha256, size } = await sha256Fichier(resolvedPath);
  if (size !== stat.size) {
    throw new Error('La taille de la sauvegarde a changé pendant la préparation de la réplication.');
  }

  const objectKey = `${config.prefix}/${path.basename(resolvedPath)}`;
  const headers = {
    'content-type': 'application/octet-stream',
    'x-amz-meta-sha256': sha256,
    'x-amz-meta-size': String(size),
    'x-amz-meta-created-at': new Date().toISOString(),
    'x-amz-meta-source': 'sunupilot-backup'
  };
  if (config.serverSideEncryption) {
    headers['x-amz-server-side-encryption'] = config.serverSideEncryption;
    if (config.serverSideEncryption === 'aws:kms' && config.kmsKeyId) {
      headers['x-amz-server-side-encryption-aws-kms-key-id'] = config.kmsKeyId;
    }
  }

  let derniereErreur = null;
  for (let tentative = 1; tentative <= config.retries; tentative += 1) {
    try {
      const upload = await requeteS3Simple(config, {
        method: 'PUT',
        key: objectKey,
        headers,
        payloadHash: sha256,
        body: fs.createReadStream(resolvedPath),
        contentLength: size
      });
      const verification = await verifierObjetDistant(config, objectKey, {
        expectedSha256: sha256,
        expectedSize: size
      });
      const manifest = await publierManifesteDerniereSauvegarde(config, {
        key: objectKey,
        fileName: path.basename(resolvedPath),
        size,
        sha256,
        backupCreatedAt: stat.mtime.toISOString()
      });
      return {
        bucket: config.bucket,
        key: objectKey,
        size,
        sha256,
        etag: upload.headers.etag || verification.etag || null,
        verified: true,
        manifestKey: manifest.manifestKey,
        manifestVerified: true
      };
    } catch (err) {
      derniereErreur = err;
      if (tentative >= config.retries || !estErreurTransitoire(err)) break;
      await attendre(tentative * 200);
    }
  }
  throw new Error(`Réplication et vérification distantes échouées (${config.bucket}/${objectKey}) : ${derniereErreur.message}`);
}


/**
 * Publie un pointeur compact vers la dernière sauvegarde dont les octets distants
 * viennent d'être relus et vérifiés. Il permet à un moniteur indépendant du VPS
 * de contrôler la fraîcheur sans lister tout le bucket.
 */
async async function publierManifesteDerniereSauvegarde(config, backup) {
  const manifestKey = `${config.prefix}/_monitor/latest.json`;
  const manifest = {
    schemaVersion: 1,
    bucket: config.bucket,
    key: backup.key,
    fileName: backup.fileName,
    size: backup.size,
    sha256: backup.sha256,
    backupCreatedAt: backup.backupCreatedAt,
    verifiedAt: new Date().toISOString()
  };
  const body = Buffer.from(JSON.stringify(manifest) + '\\n', 'utf8');
  const digest = sha256Hex(body);
  await requeteS3Simple(config, {
    method: 'PUT',
    key: manifestKey,
    headers: {
      'content-type': 'application/json',
      'x-amz-meta-sha256': digest,
      'x-amz-meta-size': String(body.length),
      'x-amz-meta-source': 'sunupilot-backup-manifest'
    },
    payloadHash: digest,
    body: Readable.from([body]),
    contentLength: body.length
  });

  // Relit le petit manifeste après publication : ne jamais annoncer une nouvelle
  // sauvegarde au moniteur si le pointeur distant n'a pas été confirmé.
  const lu = await requeteS3Simple(config, {
    method: 'GET',
    key: manifestKey,
    payloadHash: EMPTY_SHA256
  });
  if (lu.text !== body.toString('utf8')) {
    throw new Error('Le manifeste de supervision distant ne correspond pas au manifeste publié.');
  }
  return { ...manifest, manifestKey };
}

async function lireManifesteDerniereSauvegarde(config) {
  const manifestKey = `${config.prefix}/_monitor/latest.json`;
  const { text } = await requeteS3Simple(config, {
    method: 'GET',
    key: manifestKey,
    payloadHash: EMPTY_SHA256
  });

  let manifest;
  try {
    manifest = JSON.parse(text);
  } catch (_err) {
    throw new Error('Le manifeste de supervision distant est absent ou invalide.');
  }

  const prefixArchive = `${config.prefix}/`;
  const nomArchive = typeof manifest?.key === 'string' ? path.basename(manifest.key) : '';
  const dateSauvegarde = Date.parse(manifest?.backupCreatedAt);
  if (
    manifest?.schemaVersion !== 1 ||
    manifest.bucket !== config.bucket ||
    typeof manifest.key !== 'string' ||
    manifest.key !== `${prefixArchive}${nomArchive}` ||
    !/^samafacture-[A-Za-z0-9._-]+\\.sql\\.gz\\.enc$/.test(nomArchive) ||
    manifest.fileName !== nomArchive ||
    !Number.isSafeInteger(manifest.size) ||
    manifest.size <= 0 ||
    typeof manifest.sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/i.test(manifest.sha256) ||
    !Number.isFinite(dateSauvegarde) ||
    !Number.isFinite(Date.parse(manifest?.verifiedAt))
  ) {
    throw new Error('Le manifeste de supervision distant ne respecte pas le format attendu.');
  }

  return { ...manifest, manifestKey };
}

/**
 * Contrôle à exécuter depuis une machine de supervision indépendante du VPS.
 * Le contrôle relit intégralement l'archive (pas seulement les métadonnées S3),
 * compare SHA-256 et taille, puis vérifie le RPO maximal autorisé.
 */
async function verifierDerniereSauvegardeDistante({
  env = process.env,
  now = new Date(),
  maxAgeHours = null
} = {}) {
  const config = getOffsiteConfig(env);
  if (!config.enabled) {
    throw new Error('La réplication hors site est désactivée (BACKUP_OFFSITE_ENABLED=true requis).');
  }

  const limiteAge = Number(
    maxAgeHours ?? env.BACKUP_OFFSITE_MAX_AGE_HOURS ?? 30
  );
  if (!Number.isInteger(limiteAge) || limiteAge < 1 || limiteAge > 720) {
    throw new Error('BACKUP_OFFSITE_MAX_AGE_HOURS doit être un entier compris entre 1 et 720.');
  }

  const manifest = await lireManifesteDerniereSauvegarde(config);
  const ageMs = now.getTime() - Date.parse(manifest.backupCreatedAt);
  if (ageMs < -5 * 60 * 1000) {
    throw new Error('L’horodatage de la dernière sauvegarde distante est dans le futur.');
  }
  if (ageMs > limiteAge * 60 * 60 * 1000) {
    throw new Error(
      `La dernière sauvegarde hors site date de ${(ageMs / 3600000).toFixed(1)} h ; seuil autorisé : ${limiteAge} h.`
    );
  }

  const integrity = await verifierObjetDistant(config, manifest.key, {
    expectedSha256: manifest.sha256,
    expectedSize: manifest.size
  });
  return {
    bucket: manifest.bucket,
    key: manifest.key,
    size: integrity.size,
    sha256: integrity.sha256,
    backupCreatedAt: manifest.backupCreatedAt,
    verifiedAt: manifest.verifiedAt,
    ageHours: Math.max(0, ageMs / 3600000),
    manifestKey: manifest.manifestKey,
    verified: true
  };
}

async function telechargerSauvegardeDistante(key, destinationDir, { env = process.env, expectedSha256 = null } = {}) {
  const config = getOffsiteConfig(env);
  if (!config.enabled) {
    throw new Error('La réplication hors site est désactivée (BACKUP_OFFSITE_ENABLED=true requis).');
  }
  const objectKey = String(key || '').replace(/^\/+/, '');
  const segments = objectKey.split('/');
  if (!objectKey || segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new Error('Clé d’objet S3 invalide.');
  }
  const basename = path.basename(objectKey);
  if (!/^samafacture-[A-Za-z0-9._-]+\.sql\.gz(?:\.enc)?$/.test(basename)) {
    throw new Error('Nom d’archive distant refusé : archive samafacture .sql.gz(.enc) attendue.');
  }
  if (!basename.endsWith('.sql.gz.enc') && !config.allowUnencrypted) {
    throw new Error('Refus de télécharger une archive non chiffrée.');
  }

  const dir = path.resolve(String(destinationDir || ''));
  await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
  const finalPath = path.join(dir, basename);
  const tempPath = `${finalPath}.part-${crypto.randomBytes(8).toString('hex')}`;
  try {
    await fs.promises.access(finalPath, fs.constants.F_OK);
    throw new Error(`Le fichier cible existe déjà : ${finalPath}`);
  } catch (err) {
    if (err && err.code !== 'ENOENT') throw err;
  }

  const head = await requeteS3Simple(config, { method: 'HEAD', key: objectKey });
  const metaSha = head.headers['x-amz-meta-sha256'] ? String(head.headers['x-amz-meta-sha256']) : null;
  const referenceSha = expectedSha256 || metaSha;
  if (!referenceSha) {
    throw new Error('Aucune empreinte SHA-256 distante disponible : téléchargement refusé.');
  }
  if (expectedSha256 && metaSha && expectedSha256 !== metaSha) {
    throw new Error('L’empreinte SHA-256 des métadonnées distantes diffère de l’empreinte attendue.');
  }

  let hash;
  let size = 0;
  try {
    const { res } = await executerRequete(config, { method: 'GET', key: objectKey, payloadHash: EMPTY_SHA256 });
    if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
      const text = await lireTexteReponse(res);
      throw erreurRequete(
        `Stockage S3 : GET ${objectKey} a renvoyé HTTP ${res.statusCode || 'inconnu'}${text ? ` : ${nettoyerTexteReponse(text)}` : ''}.`,
        res.statusCode || null
      );
    }
    hash = crypto.createHash('sha256');
    const compteur = new Transform({
      transform(chunk, _encoding, callback) {
        size += chunk.length;
        hash.update(chunk);
        callback(null, chunk);
      }
    });
    await pipeline(res, compteur, fs.createWriteStream(tempPath, { flags: 'wx', mode: 0o600 }));
    const actualSha = hash.digest('hex');
    if (actualSha !== referenceSha) {
      throw new Error('Intégrité compromise : l’archive téléchargée ne correspond pas à l’empreinte SHA-256 attendue.');
    }
    if (metaSha && actualSha !== metaSha) {
      throw new Error('Intégrité compromise : l’archive téléchargée ne correspond pas aux métadonnées distantes.');
    }
    await fs.promises.rename(tempPath, finalPath);
    return { path: finalPath, size, sha256: actualSha, key: objectKey };
  } catch (err) {
    await fs.promises.unlink(tempPath).catch(() => {});
    throw err;
  }
}

module.exports = {
  EMPTY_SHA256,
  encodeRfc3986,
  formatAmzDate,
  getOffsiteConfig,
  signerRequeteS3,
  construireUrlObjet,
  sha256Fichier,
  verifierObjetDistant,
  repliquerSauvegardeDistante,
  verifierDerniereSauvegardeDistante,
  telechargerSauvegardeDistante
};
