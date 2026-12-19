// Restaure une sauvegarde gzip (.sql.gz) ou chiffrée (.sql.gz.enc).
// Utiliser une base cible vide et vérifier la sauvegarde avant toute restauration.
// Usage : npm run restore -- /chemin/vers/samafacture-....sql.gz.enc
require('dotenv').config();

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const zlib = require('zlib');
const { pipeline } = require('stream/promises');
const { Writable } = require('stream');

const { buildMysqlCliSecurityArgs } = require('./config/mysql-security-options');
const offsite = require('./config/backup-offsite');

const MAGIC = Buffer.from('SFBK1');

async function preparerFluxGzip(sourcePath) {
  if (!sourcePath.endsWith('.enc')) return { gzipPath: sourcePath, temporary: false };

  const keyText = process.env.BACKUP_ENCRYPTION_KEY || '';
  if (!/^[a-fA-F0-9]{64}$/.test(keyText)) {
    throw new Error('BACKUP_ENCRYPTION_KEY est absente ou invalide (64 caractères hexadécimaux requis).');
  }

  const stat = await fs.promises.stat(sourcePath);
  if (stat.size < MAGIC.length + 12 + 16) throw new Error('Fichier de sauvegarde chiffré trop court ou corrompu.');

  const handle = await fs.promises.open(sourcePath, 'r');
  const header = Buffer.alloc(MAGIC.length + 12);
  const tag = Buffer.alloc(16);
  try {
    await handle.read(header, 0, header.length, 0);
    await handle.read(tag, 0, tag.length, stat.size - tag.length);
  } finally {
    await handle.close();
  }

  if (!header.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('Format de sauvegarde chiffrée inconnu.');
  }

  const iv = header.subarray(MAGIC.length);
  const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(keyText, 'hex'), iv);
  decipher.setAuthTag(tag);
  const gzipPath = path.join(os.tmpdir(), `samafacture-restore-${crypto.randomBytes(12).toString('hex')}.sql.gz`);

  try {
    // Le tag GCM est vérifié avant de transmettre la moindre instruction à MySQL.
    await pipeline(
      fs.createReadStream(sourcePath, { start: header.length, end: stat.size - tag.length - 1 }),
      decipher,
      fs.createWriteStream(gzipPath, { flags: 'wx', mode: 0o600 })
    );
    return { gzipPath, temporary: true };
  } catch (err) {
    await fs.promises.unlink(gzipPath).catch(() => {});
    throw new Error(`Authentification/déchiffrement de la sauvegarde refusé : ${err.message}`);
  }
}


/** Empreinte SHA-256 hexadécimale d'un fichier. */
async function empreinteFichier(filePath) {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(filePath), hash);
  return hash.digest('hex');
}

/**
 * Vérifie l'intégrité de l'archive avant tout déchiffrement : empreinte fournie (--sha256)
 * ou, à défaut, marqueur `.offsite.json` écrit à la sauvegarde. Retourne true si une
 * empreinte de référence a été comparée.
 */
async function verifierEmpreinteReference(absolutePath, expectedSha256) {
  let expected = expectedSha256 || null;
  if (!expected) {
    const marker = await offsite.readOffsiteMarker(absolutePath);
    expected = marker && marker.sha256 ? marker.sha256 : null;
  }
  if (!expected) {
    console.warn('⚠️ Aucune empreinte SHA-256 de référence (--sha256 ou marqueur .offsite.json) : seule l’authentification AES-GCM et le CRC gzip protègent l’archive.');
    return false;
  }
  const actual = await empreinteFichier(absolutePath);
  if (actual !== String(expected).toLowerCase()) {
    throw new Error('Empreinte SHA-256 de l’archive différente de la référence : archive corrompue ou altérée. Restauration interrompue.');
  }
  console.log('✅ Empreinte SHA-256 conforme à la référence.');
  return true;
}

/** Lit la version de schéma inscrite dans le dump (table _samafacture_schema_meta), ou null. */
async function lireVersionSchemaDuDump(gzipPath) {
  const motif = /INSERT INTO `_samafacture_schema_meta` VALUES \(1,(\d+),/;
  let reste = '';
  let version = null;
  const sink = new Writable({
    write(chunk, _enc, cb) {
      if (version === null) {
        const texte = reste + chunk.toString('utf8');
        const m = motif.exec(texte);
        if (m) version = Number(m[1]);
        reste = texte.slice(-200);
      }
      cb();
    }
  });
  await pipeline(fs.createReadStream(gzipPath), zlib.createGunzip(), sink);
  return version;
}

/** Refuse une sauvegarde produite par une version plus récente de l'application. */
function verifierCompatibiliteSchema(versionDump, versionCourante) {
  if (versionDump === null) {
    console.warn('⚠️ Version de schéma introuvable dans la sauvegarde : compatibilité non vérifiée.');
    return;
  }
  if (versionDump > versionCourante) {
    throw new Error(`La sauvegarde est au schéma v${versionDump}, plus récent que cette application (v${versionCourante}). Déployez d’abord la version correspondante de l’application.`);
  }
  console.log(`✅ Schéma de la sauvegarde v${versionDump} compatible (application v${versionCourante}).`);
}

function lireOptions(argv) {
  const options = { positional: [] };
  for (const arg of argv) {
    const m = /^--([a-z0-9-]+)(?:=(.*))?$/.exec(arg);
    if (m) options[m[1]] = m[2] === undefined ? true : m[2];
    else options.positional.push(arg);
  }
  return options;
}

async function verifierBaseRestaurationVide(mysqlBin, connectionArgs, databaseName) {
  if (process.env.RESTORE_ALLOW_NON_EMPTY === 'true') {
    // Opération potentiellement destructive : confirmation explicite par le nom exact de la base.
    if (process.env.RESTORE_CONFIRM_DB !== databaseName) {
      throw new Error(`RESTORE_ALLOW_NON_EMPTY=true exige aussi RESTORE_CONFIRM_DB=${databaseName} (nom exact de la base cible) : validation explicite avant toute opération destructive.`);
    }
    console.warn('⚠️ RESTORE_ALLOW_NON_EMPTY=true et RESTORE_CONFIRM_DB confirmée : la vérification de la base cible non vide est désactivée.');
    return;
  }

  const query = [
    'SELECT',
    '(SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()) +',
    '(SELECT COUNT(*) FROM information_schema.routines WHERE routine_schema = DATABASE()) +',
    '(SELECT COUNT(*) FROM information_schema.events WHERE event_schema = DATABASE()) +',
    '(SELECT COUNT(*) FROM information_schema.triggers WHERE trigger_schema = DATABASE())'
  ].join(' ');
  const args = [
    ...connectionArgs,
    `--database=${databaseName}`,
    '--batch',
    '--skip-column-names',
    `--execute=${query}`
  ];
  const output = await new Promise((resolve, reject) => {
    const mysql = spawn(mysqlBin, args, {
      env: { ...process.env, MYSQL_PWD: process.env.DB_PASSWORD || '' },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    mysql.stdout.on('data', chunk => {
      if (stdout.length < 1024) stdout += chunk.toString().slice(0, 1024 - stdout.length);
    });
    mysql.stderr.on('data', chunk => {
      if (stderr.length < 4096) stderr += chunk.toString().slice(0, 4096 - stderr.length);
    });
    mysql.once('error', err => reject(new Error(`Impossible de vérifier la base cible avec mysql : ${err.message}`)));
    mysql.once('close', (code, signal) => {
      if (code !== 0) {
        reject(new Error(`Vérification de la base cible impossible (code ${code ?? 'inconnu'}, signal ${signal || 'aucun'}) : ${stderr.slice(0, 500)}`));
      } else {
        resolve(stdout.trim());
      }
    });
  });

  if (!/^\d+$/.test(output)) {
    throw new Error('mysql n’a pas renvoyé un nombre valide pendant la vérification de la base cible.');
  }
  const count = Number(output);
  if (!Number.isSafeInteger(count)) {
    throw new Error('Le nombre d’objets de la base cible dépasse la plage prise en charge.');
  }
  if (count > 0) {
    throw new Error(
      `La base cible "${databaseName}" contient déjà ${count} objet(s) SQL (tables, vues, routines, événements ou déclencheurs). Restauration interrompue pour éviter d’écraser des données. Utilisez une base vide ou définissez explicitement RESTORE_ALLOW_NON_EMPTY=true après avoir vérifié la cible.`
    );
  }
}

async function verifierArchiveGzipValide(gzipPath) {
  // Lire et décompresser toute l'archive avant l'import. Une erreur de CRC/flux
  // ne doit pas arriver après que MySQL ait déjà exécuté une partie du dump.
  const sink = new Writable({
    write(_chunk, _encoding, callback) {
      callback();
    }
  });
  await pipeline(
    fs.createReadStream(gzipPath),
    zlib.createGunzip(),
    sink
  );
}

async function restaurer(sourcePath, options = {}) {
  if (!sourcePath) throw new Error('Indiquez le chemin du fichier de sauvegarde.');
  const absolutePath = path.resolve(sourcePath);
  await fs.promises.access(absolutePath, fs.constants.R_OK);
  // 1. Intégrité du fichier, avant tout déchiffrement.
  await verifierEmpreinteReference(absolutePath, options.sha256);

  const mysqlBin = process.env.MYSQL_PATH || 'mysql';
  const databaseName = process.env.DB_NAME || 'samafacture';
  const connectionArgs = [
    ...buildMysqlCliSecurityArgs(),
    `--host=${process.env.DB_HOST || 'localhost'}`,
    `--port=${process.env.DB_PORT || 3306}`,
    `--user=${process.env.DB_USER || 'root'}`
  ];

  // Une restauration contenant des DROP TABLE ne doit jamais remplacer par accident
  // une base déjà utilisée. L'exception exige une variable d'environnement explicite.
  await verifierBaseRestaurationVide(mysqlBin, connectionArgs, databaseName);

  const prepared = await preparerFluxGzip(absolutePath);
  try {
    await verifierArchiveGzipValide(prepared.gzipPath);
    // 2. Compatibilité : refuser une sauvegarde plus récente que l'application.
    const { CURRENT_SCHEMA_VERSION } = require('./config/db');
    verifierCompatibiliteSchema(await lireVersionSchemaDuDump(prepared.gzipPath), CURRENT_SCHEMA_VERSION);
    const args = [...connectionArgs, `--database=${databaseName}`];
    const mysql = spawn(mysqlBin, args, {
      env: { ...process.env, MYSQL_PWD: process.env.DB_PASSWORD || '' },
      stdio: ['pipe', 'inherit', 'inherit']
    });

    const exitPromise = new Promise((resolve, reject) => {
      mysql.once('error', reject);
      mysql.once('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`mysql a échoué avec le code ${code}.`));
      });
    });
    const importPromise = pipeline(
      fs.createReadStream(prepared.gzipPath),
      zlib.createGunzip(),
      mysql.stdin
    );
    const results = await Promise.allSettled([exitPromise, importPromise]);
    const failed = results.find((result) => result.status === 'rejected');
    if (failed) {
      if (mysql.exitCode === null && !mysql.killed) mysql.kill('SIGTERM');
      throw failed.reason;
    }
  } finally {
    if (prepared.temporary) await fs.promises.unlink(prepared.gzipPath).catch(() => {});
  }
}
if (require.main === module) {
  (async () => {
    const options = lireOptions(process.argv.slice(2));
    // Base cible distincte : permet un test de restauration sans toucher la base de production.
    if (typeof options['target-db'] === 'string') process.env.DB_NAME = options['target-db'];
    let source = options.positional[0];
    let temporaire = null;
    if (typeof options['from-s3'] === 'string') {
      temporaire = path.join(os.tmpdir(), `samafacture-s3-${crypto.randomBytes(8).toString('hex')}${options['from-s3'].endsWith('.enc') ? '.sql.gz.enc' : '.sql.gz'}`);
      const got = await offsite.downloadBackup(options['from-s3'], temporaire, { expectedSha256: options.sha256 });
      console.log(`☁️  Archive distante téléchargée et vérifiée (SHA-256 ${got.sha256.slice(0, 12)}…).`);
      source = temporaire;
    }
    try {
      await restaurer(source, { sha256: typeof options.sha256 === 'string' ? options.sha256 : undefined });
    } finally {
      if (temporaire) await fs.promises.unlink(temporaire).catch(() => {});
    }
  })()
    .then(() => { console.log('Restauration terminée.'); process.exit(0); })
    .catch((err) => {
      console.error('Restauration échouée :', err.message);
      process.exit(1);
    });
}

module.exports = { restaurer, preparerFluxGzip, verifierEmpreinteReference, lireVersionSchemaDuDump, verifierCompatibiliteSchema, lireOptions };
