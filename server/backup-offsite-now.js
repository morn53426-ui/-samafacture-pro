// Réplique une sauvegarde locale chiffrée vers un stockage S3 compatible, ou
// télécharge une archive distante après vérification SHA-256 avant restauration.
// Usage :
//   node backup-offsite-now.js upload [chemin/archive.sql.gz.enc]
//   node backup-offsite-now.js check
//   node backup-offsite-now.js download <clé/objet> <dossier-cible>
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const {
  repliquerSauvegardeDistante,
  telechargerSauvegardeDistante,
  verifierDerniereSauvegardeDistante,
  getOffsiteConfig
} = require('./services/backup-offsite');

const backupDir = process.env.BACKUP_DIR
  ? path.resolve(process.env.BACKUP_DIR)
  : path.join(__dirname, 'backups');

async function trouverDerniereArchive() {
  const fichiers = (await fs.promises.readdir(backupDir))
    .filter((name) => /^samafacture-.*\.sql\.gz(?:\.enc)?$/.test(name))
    .sort();
  if (!fichiers.length) throw new Error(`Aucune archive de sauvegarde trouvée dans ${backupDir}.`);
  return path.join(backupDir, fichiers[fichiers.length - 1]);
}

(async () => {
  const [action = 'upload', ...args] = process.argv.slice(2);
  try {
    getOffsiteConfig();
    if (action === 'upload') {
      const fichier = args[0] ? path.resolve(args[0]) : await trouverDerniereArchive();
      const result = await repliquerSauvegardeDistante(fichier);
      console.log(`Archive répliquée et vérifiée : ${result.bucket}/${result.key}`);
      console.log(`Taille : ${result.size} octets — SHA-256 : ${result.sha256}`);
    } else if (action === 'check') {
      const result = await verifierDerniereSauvegardeDistante();
      const healthcheckUrl = String(process.env.BACKUP_OFFSITE_HEALTHCHECK_URL || '').trim();
      if (healthcheckUrl) {
        const target = new URL(healthcheckUrl);
        if (target.protocol !== 'https:') throw new Error('URL de supervision HTTPS obligatoire.');
        const response = await fetch(target, { signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw new Error(`Échec du signalement de contrôle : HTTP ${response.status}`);
      }
      console.log(JSON.stringify({
        status: 'ok',
        bucket: result.bucket,
        key: result.key,
        size: result.size,
        sha256: result.sha256,
        backupCreatedAt: result.backupCreatedAt,
        ageHours: Number(result.ageHours.toFixed(2)),
        verified: result.verified
      }, null, 2));
    } else if (action === 'download') {
      const [key, destDir] = args;
      if (!key || !destDir) throw new Error('Usage : npm run backup:offsite:download -- <clé/objet> <dossier-cible>');
      const result = await telechargerSauvegardeDistante(key, destDir);
      console.log(`Archive téléchargée et vérifiée : ${result.path}`);
      console.log(`Taille : ${result.size} octets — SHA-256 : ${result.sha256}`);
    } else {
      throw new Error('Action inconnue : utilisez « upload » ou « download ».');
    }
  } catch (err) {
    console.error('Opération hors site échouée :', err.message);
    const healthcheckUrl = String(process.env.BACKUP_OFFSITE_HEALTHCHECK_URL || '').trim();
    if (healthcheckUrl) {
      try {
        const target = new URL(healthcheckUrl);
        if (target.protocol !== 'https:') throw new Error('URL de supervision HTTPS obligatoire.');
        target.pathname = `${target.pathname.replace(/\\/+$/, '')}/fail`;
        const response = await fetch(target, { signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
      } catch (notifyError) {
        console.error('Échec du signalement au service de supervision :', notifyError.message);
      }
    }
    process.exitCode = 1;
  }
})();
