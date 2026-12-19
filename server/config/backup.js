const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const { pool } = require('./db');
const { buildMysqlCliSecurityArgs } = require('./mysql-security-options');
const { captureException } = require('./monitoring');
const offsite = require('./backup-offsite');
const { sendMail, isSmtpConfigured } = require('./mailer');

const BACKUP_DIR = process.env.BACKUP_DIR
  ? path.resolve(process.env.BACKUP_DIR)
  : path.join(__dirname, '..', 'backups');
const DAILY_BACKUP_LOCK = 'samafacture:backup-daily';

const BACKUP_MAGIC = Buffer.from('SFBK1');

function getBackupEncryptionKey() {
  const value = process.env.BACKUP_ENCRYPTION_KEY;
  if (!value) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('BACKUP_ENCRYPTION_KEY est obligatoire en production ; aucune sauvegarde en clair ne sera créée.');
    }
    return null;
  }
  if (!/^[a-fA-F0-9]{64}$/.test(value)) {
    throw new Error('BACKUP_ENCRYPTION_KEY doit être une clé hexadécimale de 64 caractères (32 octets).');
  }
  return Buffer.from(value, 'hex');
}

function isBackupEnabled() {
  return process.env.BACKUP_ENABLED !== 'false';
}

function resolveMysqldumpInvocation(bin, platform = process.platform) {
  const configuredPath = String(bin || '');
  const executablePath = configuredPath.startsWith('"') && configuredPath.endsWith('"')
    ? configuredPath.slice(1, -1)
    : configuredPath;
  const shell = platform === 'win32' && /\.(?:cmd|bat)$/i.test(executablePath);

  return {
    file: shell ? '"' + executablePath + '"' : executablePath,
    shell
  };
}

/** Lance mysqldump et vérifie à la fois la fermeture du processus et celle du flux gzip.
 * Un fichier gzip partiel ne doit jamais être considéré comme une sauvegarde réussie. */
async function runMysqldump(outputPath, encryptionKey = null) {
  const bin = process.env.MYSQLDUMP_PATH || 'mysqldump';
  const args = [
    ...buildMysqlCliSecurityArgs(),
    `--host=${process.env.DB_HOST || 'localhost'}`,
    `--port=${process.env.DB_PORT || 3306}`,
    `--user=${process.env.DB_USER || 'root'}`,
    '--single-transaction',
    // MySQL 8.0.21+ otherwise requires the global PROCESS privilege.
    // The application DB account is deliberately scoped to this schema only.
    '--no-tablespaces',
    // The current application schema has no stored procedures/functions.
    // Avoid --routines, which requires global SELECT on MySQL 8.
    '--events',
    process.env.DB_NAME || 'samafacture'
  ];
  const env = { ...process.env, MYSQL_PWD: process.env.DB_PASSWORD || '' };
  // Sous Windows, les wrappers .cmd/.bat doivent être lancés via un shell.
  // MYSQLDUMP_PATH est une configuration opérateur, pas une entrée HTTP.
  const invocation = resolveMysqldumpInvocation(bin);
  const dump = spawn(invocation.file, args, {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: invocation.shell
  });
  let stderr = '';
  dump.stderr.on('data', (chunk) => {
    if (stderr.length < 8192) stderr += chunk.toString().slice(0, 8192 - stderr.length);
  });

  const exitPromise = new Promise((resolve, reject) => {
    dump.once('error', (err) => reject(new Error(`Impossible de lancer mysqldump (${bin}) : ${err.message}`)));
    dump.once('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`mysqldump a échoué (code ${code ?? 'inconnu'}, signal ${signal || 'aucun'}) : ${stderr.slice(0, 500)}`));
    });
  });

  let cipher = null;
  const gzip = zlib.createGzip();
  const output = fs.createWriteStream(outputPath, { flags: 'wx', mode: 0o600 });
  if (encryptionKey) {
    const iv = crypto.randomBytes(12);
    cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey, iv);
    output.write(Buffer.concat([BACKUP_MAGIC, iv]));
  }
  const pipePromise = encryptionKey
    ? pipeline(dump.stdout, gzip, cipher, output)
    : pipeline(dump.stdout, gzip, output);

  const results = await Promise.allSettled([exitPromise, pipePromise]);
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) {
    if (dump.exitCode === null && !dump.killed) dump.kill('SIGTERM');
    throw failed.reason;
  }

  if (cipher) {
    await fs.promises.appendFile(outputPath, cipher.getAuthTag(), { mode: 0o600 });
  }
}

/** Supprime les sauvegardes locales expirées ; le nettoyage ne doit pas invalider un dump valide. */
async function nettoyerAnciennesSauvegardes() {
  const valeurRetention = Number(process.env.BACKUP_RETENTION_DAYS ?? 14);
  // Une valeur nulle ou négative ferait passer la limite dans le futur et supprimerait
  // immédiatement toutes les archives existantes. Toute valeur non positive/invalide
  // revient donc à la rétention sûre par défaut de 14 jours.
  const retentionJours = Number.isSafeInteger(valeurRetention) && valeurRetention > 0
    ? valeurRetention
    : 14;
  const limite = Date.now() - retentionJours * 24 * 60 * 60 * 1000;
  const offsiteActive = Boolean(offsite.getOffsiteConfig()) || offsite.isOffsiteRequired();
  const fichiers = await fs.promises.readdir(BACKUP_DIR).catch(() => []);
  for (const fichier of fichiers) {
    if (!fichier.startsWith('samafacture-') || !(fichier.endsWith('.sql.gz') || fichier.endsWith('.sql.gz.enc'))) continue;
    const chemin = path.join(BACKUP_DIR, fichier);
    const stat = await fs.promises.stat(chemin).catch(() => null);
    if (stat && stat.mtimeMs < limite) {
      // Jamais de suppression locale sans copie distante vérifiée lorsque la réplication est active.
      if (offsiteActive && !(await offsite.hasVerifiedOffsiteCopy(chemin))) {
        console.warn(`⚠️  Sauvegarde locale conservée (copie distante non vérifiée) : ${fichier}`);
        continue;
      }
      await fs.promises.unlink(chemin).catch(() => {});
      await fs.promises.unlink(`${chemin}${offsite.MARKER_SUFFIX}`).catch(() => {});
      console.log(`🗑️  Ancienne sauvegarde supprimée (> ${retentionJours}j) : ${fichier}`);
    }
  }
}

/** Journalise une exécution (meilleur effort : une panne de journal ne doit jamais masquer la sauvegarde). */
async function enregistrerExecution(run) {
  try {
    const [result] = await pool.query(
      `INSERT INTO backup_runs (started_at, finished_at, statut, file_name, size_bytes, sha256, offsite_statut, offsite_key, error_message)
       VALUES (?, UTC_TIMESTAMP(), ?, ?, ?, ?, ?, ?, ?)`,
      [run.startedAt, run.statut, run.fileName || null, run.size ?? null, run.sha256 || null,
        run.offsiteStatut || 'non_configure', run.offsiteKey || null, run.error ? String(run.error).slice(0, 1000) : null]
    );
    return result.insertId;
  } catch (err) {
    console.error('Journal des sauvegardes indisponible :', err.message);
    return null;
  }
}

/** Alerte opérateur (e-mail BACKUP_ALERT_EMAIL), dédoublonnée sur BACKUP_ALERT_MIN_INTERVAL_HOURS. */
async function alerterSauvegarde(sujet, detail, runId = null) {
  console.error(`🚨 ALERTE SAUVEGARDE : ${sujet} — ${detail}`);
  const to = process.env.BACKUP_ALERT_EMAIL;
  if (!to || !isSmtpConfigured()) return false;
  const parsed = Number(process.env.BACKUP_ALERT_MIN_INTERVAL_HOURS ?? 6);
  const hours = Number.isFinite(parsed) && parsed >= 0 ? parsed : 6;
  try {
    const [[last]] = await pool.query('SELECT MAX(alerted_at) AS last FROM backup_runs');
    if (last?.last && Date.now() - new Date(`${String(last.last).replace(' ', 'T')}Z`).getTime() < hours * 3600 * 1000) return false;
  } catch (_) { /* journal indisponible : on alerte quand même */ }
  try {
    await sendMail({ to, subject: `[SunuPilot] ${sujet}`, text: `${sujet}\n\n${detail}\n\nConsultez le guide BACKUP_RESTORE_GUIDE.md.` });
    if (runId) await pool.query('UPDATE backup_runs SET alerted_at = UTC_TIMESTAMP() WHERE id = ?', [runId]).catch(() => {});
    return true;
  } catch (err) {
    console.error('Envoi de l’alerte de sauvegarde impossible :', err.message);
    return false;
  }
}

/** Copie distante vérifiée de l'archive ; lève si la configuration l'exige et que la copie n'est pas prouvée. */
async function repliquerHorsServeur(fichier) {
  const config = offsite.getOffsiteConfig();
  if (!config) {
    if (offsite.isOffsiteRequired()) {
      throw new Error('BACKUP_OFFSITE_REQUIRED=true mais aucun stockage distant n’est configuré (BACKUP_S3_*).');
    }
    return { statut: 'non_configure' };
  }
  const info = await offsite.replicateBackup(fichier, { config });
  console.log(`☁️  Copie distante vérifiée : ${info.key} (${(info.size / 1024).toFixed(0)} Ko, SHA-256 ${info.sha256.slice(0, 12)}…, versionnement ${info.versioning})`);
  return { statut: 'verifie', info };
}

/** Effectue une sauvegarde. En cas d'échec, l'appelant reçoit une erreur explicite. */
async function effectuerSauvegarde() {
  const encryptionKey = getBackupEncryptionKey();
  // Le volume peut avoir été créé avec le mode Docker 0755. Les noms et archives
  // de sauvegarde ne doivent être accessibles qu'au compte applicatif.
  await fs.promises.mkdir(BACKUP_DIR, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') {
    const backupDirStat = await fs.promises.stat(BACKUP_DIR);
    if (!backupDirStat.isDirectory()) {
      throw new Error('BACKUP_DIR doit désigner un répertoire.');
    }
    await fs.promises.chmod(BACKUP_DIR, 0o700);
  }
  const horodatage = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const suffixe = require('crypto').randomBytes(3).toString('hex');
  const extension = encryptionKey ? '.sql.gz.enc' : '.sql.gz';
  const fichier = path.join(BACKUP_DIR, `samafacture-${horodatage}-${suffixe}${extension}`);
  const fichierTemporaire = `${fichier}.tmp`;

  const startedAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
  let stat;
  try {
    // Le fichier définitif n'apparaît qu'après un dump, gzip et chiffrement terminés.
    await runMysqldump(fichierTemporaire, encryptionKey);
    const temporaireStat = await fs.promises.stat(fichierTemporaire);
    if (!temporaireStat.size) throw new Error('mysqldump a produit un fichier vide.');

    // Renommage atomique sur le même volume : les outils de sauvegarde ne voient jamais
    // une archive partielle sous son nom définitif.
    await fs.promises.rename(fichierTemporaire, fichier);
    stat = await fs.promises.stat(fichier);
    console.log(`💾 Sauvegarde de la base effectuée : ${fichier} (${(stat.size / 1024).toFixed(0)} Ko)${encryptionKey ? ' — chiffrée AES-256-GCM' : ' — non chiffrée (développement uniquement)'}`);
  } catch (err) {
    console.error('⚠️  Échec de la sauvegarde :', err.message);
    captureException(err);
    await fs.promises.unlink(fichierTemporaire).catch(() => {});
    await fs.promises.unlink(fichier).catch(() => {});
    const runId = await enregistrerExecution({ startedAt, statut: 'echec', fileName: path.basename(fichier), error: err.message });
    await alerterSauvegarde('Échec de la sauvegarde de la base', err.message, runId);
    throw err;
  }

  // Phase distante : une panne ici ne supprime JAMAIS l'archive locale (seule copie disponible).
  let remote;
  try {
    remote = await repliquerHorsServeur(fichier);
  } catch (err) {
    console.error('⚠️  Copie distante non prouvée — sauvegarde NON validée :', err.message);
    captureException(err);
    const runId = await enregistrerExecution({
      startedAt, statut: 'echec', fileName: path.basename(fichier), size: stat.size, offsiteStatut: 'echec', error: err.message
    });
    await alerterSauvegarde('Copie distante de la sauvegarde non vérifiée', `${err.message} — l’archive locale ${path.basename(fichier)} est conservée.`, runId);
    const wrapped = new Error(`Copie distante non vérifiée : ${err.message}`);
    wrapped.localBackupPath = fichier;
    throw wrapped;
  }

  await enregistrerExecution({
    startedAt,
    statut: 'succes',
    fileName: path.basename(fichier),
    size: stat.size,
    sha256: remote.info?.sha256,
    offsiteStatut: remote.statut,
    offsiteKey: remote.info?.key
  });
  if (remote.statut === 'non_configure' && process.env.NODE_ENV === 'production') {
    await alerterSauvegarde(
      'Sauvegardes uniquement locales',
      'Aucun stockage distant n’est configuré (BACKUP_S3_*) : une perte du serveur détruirait aussi les sauvegardes.'
    );
  }
  await nettoyerAnciennesSauvegardes().catch((err) => {
    console.warn('Nettoyage des anciennes sauvegardes ignoré :', err.message);
  });
  return { path: fichier, size: stat.size, offsite: remote.statut, offsiteKey: remote.info?.key || null };
}

/** Archive locale du jour qui n'a pas encore de copie distante vérifiée (reprise après panne du stockage). */
async function trouverSauvegardeLocaleSansCopieDistante() {
  const today = new Date().toISOString().slice(0, 10);
  const fichiers = (await fs.promises.readdir(BACKUP_DIR).catch(() => []))
    .filter((f) => f.startsWith(`samafacture-${today}`) && (f.endsWith('.sql.gz') || f.endsWith('.sql.gz.enc')))
    .sort()
    .reverse();
  for (const f of fichiers) {
    const chemin = path.join(BACKUP_DIR, f);
    if (!(await offsite.hasVerifiedOffsiteCopy(chemin))) return chemin;
  }
  return null;
}

/** Verrou distribué : la date n'est mise à jour QU'APRÈS un dump terminé et non vide.
 * Si mysqldump échoue ou si un worker s'arrête, le verrou est libéré et l'essai suivant
 * (au prochain contrôle horaire) pourra recommencer. */
async function executerSauvegardeQuotidienne() {
  if (!isBackupEnabled()) return false;

  const conn = await pool.getConnection();
  let lockAcquired = false;
  try {
    const [[lock]] = await conn.query('SELECT GET_LOCK(?, 0) AS acquired', [DAILY_BACKUP_LOCK]);
    if (Number(lock?.acquired) !== 1) return false;
    lockAcquired = true;

    await conn.query(
      "INSERT IGNORE INTO backup_meta (id, derniere_sauvegarde) VALUES (1, '1970-01-01')"
    );
    const [[row]] = await conn.query(
      'SELECT derniere_sauvegarde FROM backup_meta WHERE id = 1'
    );
    const aujourdHui = new Date().toISOString().slice(0, 10);
    const derniere = row?.derniere_sauvegarde
      ? String(row.derniere_sauvegarde).slice(0, 10)
      : '';

    if (derniere === aujourdHui) return false;

    // Reprise : si l'archive du jour existe déjà mais n'a pas de copie distante vérifiée,
    // on retente seulement la copie (pas de nouveau dump à chaque contrôle horaire).
    const enAttente = offsite.getOffsiteConfig() ? await trouverSauvegardeLocaleSansCopieDistante() : null;
    if (enAttente) {
      const startedAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
      try {
        const info = await offsite.replicateBackup(enAttente);
        await enregistrerExecution({ startedAt, statut: 'succes', fileName: path.basename(enAttente), size: info.size, sha256: info.sha256, offsiteStatut: 'verifie', offsiteKey: info.key });
      } catch (err) {
        const runId = await enregistrerExecution({ startedAt, statut: 'echec', fileName: path.basename(enAttente), offsiteStatut: 'echec', error: err.message });
        await alerterSauvegarde('Nouvelle tentative de copie distante échouée', err.message, runId);
        throw err;
      }
    } else {
      await effectuerSauvegarde();
    }
    await conn.query(
      'UPDATE backup_meta SET derniere_sauvegarde = ? WHERE id = 1',
      [aujourdHui]
    );
    return true;
  } finally {
    if (lockAcquired) {
      await conn.query('SELECT RELEASE_LOCK(?)', [DAILY_BACKUP_LOCK]).catch(() => {});
    }
    conn.release();
  }
}

function startBackupScheduler() {
  if (!isBackupEnabled()) {
    console.log('💾 Sauvegarde automatique désactivée (BACKUP_ENABLED=false).');
    return;
  }

  const parsedHour = Number(process.env.BACKUP_HOUR ?? 2);
  const heureCible = Number.isInteger(parsedHour) && parsedHour >= 0 && parsedHour <= 23
    ? parsedHour
    : 2;

  async function verifier(forceHour = false) {
    if (!forceHour && new Date().getHours() < heureCible) return;
    try {
      const effectuée = await executerSauvegardeQuotidienne();
      if (effectuée) console.log('💾 Sauvegarde quotidienne terminée et enregistrée.');
    } catch (err) {
      console.error('⚠️  Sauvegarde quotidienne non validée ; une nouvelle tentative sera faite au prochain contrôle :', err.message);
      captureException(err);
    }
  }

  const auDemarrage = process.env.BACKUP_ON_STARTUP === 'true';
  verifier(auDemarrage);
  const timer = setInterval(() => verifier(false), 60 * 60 * 1000);
  timer.unref();
}

module.exports = {
  startBackupScheduler,
  effectuerSauvegarde,
  executerSauvegardeQuotidienne,
  BACKUP_DIR,
  resolveMysqldumpInvocation,
  nettoyerAnciennesSauvegardes,
  trouverSauvegardeLocaleSansCopieDistante
};
