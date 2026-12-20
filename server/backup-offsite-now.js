// Réplique une sauvegarde locale chiffrée vers un stockage S3 compatible, ou
// télécharge une archive distante après vérification SHA-256 avant restauration.
// Usage :
//   node backup-offsite-now.js upload [chemin/archive.sql.gz.enc]
//   node backup-offsite-now.js download <clé/objet> <dossier-cible>
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const {
  repliquerSauvegardeDistante,
  telechargerSauvegardeDistante,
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
    process.exitCode = 1;
  }
})();
