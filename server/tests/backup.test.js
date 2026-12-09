const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'samafacture-backup-test-'));
process.env.BACKUP_DIR = path.join(tempRoot, 'backups');

const { pool, setupTestDatabase, teardownTestEnvironment } = require('./setup');
const { executerSauvegardeQuotidienne, effectuerSauvegarde, BACKUP_DIR, resolveMysqldumpInvocation } = require('../config/backup');
const { preparerFluxGzip, restaurer } = require('../restore-backup');

const fakeDump = path.join(tempRoot, process.platform === 'win32' ? 'fake-mysqldump.cmd' : 'fake-mysqldump.sh');

function ecrireFauxDump(exitCode, delaySeconds = 0) {
  const script = process.platform === 'win32'
    ? `@echo off\r\n${delaySeconds > 0 ? `powershell -NoProfile -Command "Start-Sleep -Seconds ${delaySeconds}"\r\n` : ''}echo CREATE TABLE backup_test_fixture (id INT);\r\nexit /b ${exitCode}\r\n`
    : `#!/bin/sh\nif [ ${delaySeconds} -gt 0 ]; then sleep ${delaySeconds}; fi\nprintf 'CREATE TABLE backup_test_fixture (id INT);\\n'\nexit ${exitCode}\n`;
  fs.writeFileSync(fakeDump, script, { mode: 0o700 });
  fs.chmodSync(fakeDump, 0o700);
}

describe('Sauvegardes automatiques', () => {
  before(async () => {
    await setupTestDatabase();
    await fs.promises.mkdir(BACKUP_DIR, { recursive: true });
  });

  after(async () => {
    await teardownTestEnvironment();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  test('prépare les wrappers mysqldump Windows avec shell et chemin cité', () => {
    assert.deepEqual(
      resolveMysqldumpInvocation('C:\\Program Files\\MySQL\\mysqldump.cmd', 'win32'),
      { file: '"C:\\Program Files\\MySQL\\mysqldump.cmd"', shell: true }
    );
    assert.deepEqual(
      resolveMysqldumpInvocation('"C:\\Program Files\\MySQL\\mysqldump.BAT"', 'win32'),
      { file: '"C:\\Program Files\\MySQL\\mysqldump.BAT"', shell: true }
    );
    assert.deepEqual(
      resolveMysqldumpInvocation('C:\\Program Files\\MySQL\\mysqldump.exe', 'win32'),
      { file: 'C:\\Program Files\\MySQL\\mysqldump.exe', shell: false }
    );
    assert.deepEqual(
      resolveMysqldumpInvocation('/usr/bin/mysqldump', 'linux'),
      { file: '/usr/bin/mysqldump', shell: false }
    );
    assert.deepEqual(
      resolveMysqldumpInvocation('mysqldump.cmd', 'linux'),
      { file: 'mysqldump.cmd', shell: false }
    );
  });


  test('protège le répertoire et les fichiers de sauvegarde par des permissions privées', async (t) => {
    if (process.platform === 'win32') {
      t.skip('Les bits POSIX de permission ne sont pas disponibles sous Windows.');
      return;
    }
    const savedMode = process.env.NODE_ENV;
    const savedKey = process.env.BACKUP_ENCRYPTION_KEY;
    const savedDump = process.env.MYSQLDUMP_PATH;
    let generatedPath = null;
    try {
      process.env.NODE_ENV = 'test';
      delete process.env.BACKUP_ENCRYPTION_KEY;
      ecrireFauxDump(0);
      process.env.MYSQLDUMP_PATH = fakeDump;
      await fs.promises.chmod(BACKUP_DIR, 0o755);

      const result = await effectuerSauvegarde();
      generatedPath = result.path;
      const dirStat = await fs.promises.stat(BACKUP_DIR);
      const fileStat = await fs.promises.stat(result.path);
      assert.equal(dirStat.mode & 0o777, 0o700,
        'le dossier des sauvegardes doit être privé au compte applicatif');
      assert.equal(fileStat.mode & 0o777, 0o600,
        'l’archive doit rester lisible uniquement par le compte applicatif');
    } finally {
      if (generatedPath) await fs.promises.unlink(generatedPath).catch(() => {});
      if (savedMode === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = savedMode;
      if (savedKey === undefined) delete process.env.BACKUP_ENCRYPTION_KEY;
      else process.env.BACKUP_ENCRYPTION_KEY = savedKey;
      if (savedDump === undefined) delete process.env.MYSQLDUMP_PATH;
      else process.env.MYSQLDUMP_PATH = savedDump;
    }
  });

  test('un échec de mysqldump ne marque pas la journée comme sauvegardée et permet une nouvelle tentative', async () => {
    const hier = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const aujourdHui = new Date().toISOString().slice(0, 10);
    await pool.query(
      'INSERT INTO backup_meta (id, derniere_sauvegarde) VALUES (1, ?) ON DUPLICATE KEY UPDATE derniere_sauvegarde = VALUES(derniere_sauvegarde)',
      [hier]
    );

    ecrireFauxDump(9);
    process.env.MYSQLDUMP_PATH = fakeDump;
    await assert.rejects(executerSauvegardeQuotidienne(), /mysqldump a échoué/);

    const [[apresEchec]] = await pool.query('SELECT derniere_sauvegarde FROM backup_meta WHERE id = 1');
    assert.equal(String(apresEchec.derniere_sauvegarde).slice(0, 10), hier);
    assert.equal((await fs.promises.readdir(BACKUP_DIR)).filter(name => name.endsWith('.sql.gz')).length, 0);
    assert.equal((await fs.promises.readdir(BACKUP_DIR)).filter(name => name.endsWith('.tmp')).length, 0,
      'une sauvegarde échouée ne doit laisser aucun fichier temporaire visible');

    ecrireFauxDump(0);
    const success = await executerSauvegardeQuotidienne();
    assert.equal(success, true);
    const [[apresSucces]] = await pool.query('SELECT derniere_sauvegarde FROM backup_meta WHERE id = 1');
    assert.equal(String(apresSucces.derniere_sauvegarde).slice(0, 10), aujourdHui);
    assert.equal((await fs.promises.readdir(BACKUP_DIR)).filter(name => name.endsWith('.sql.gz')).length, 1);
    assert.equal((await fs.promises.readdir(BACKUP_DIR)).filter(name => name.endsWith('.tmp')).length, 0,
      'le fichier temporaire doit être renommé, jamais conservé');

    const doublon = await executerSauvegardeQuotidienne();
    assert.equal(doublon, false, 'une seule sauvegarde quotidienne doit être enregistrée');
  });

  test('une archive ne devient visible qu’après la fin du dump temporaire', async () => {
    ecrireFauxDump(0, 2);
    process.env.MYSQLDUMP_PATH = fakeDump;
    delete process.env.BACKUP_ENCRYPTION_KEY;

    const fichiersAvant = new Set(await fs.promises.readdir(BACKUP_DIR));
    const operation = effectuerSauvegarde();
    await new Promise(resolve => setTimeout(resolve, 150));

    const enCours = (await fs.promises.readdir(BACKUP_DIR)).filter(name => !fichiersAvant.has(name));
    assert.equal(enCours.some(name => name.endsWith('.sql.gz') && !name.endsWith('.tmp')), false,
      'aucune archive définitive ne doit apparaître avant la fin de mysqldump');
    assert.equal(enCours.some(name => name.endsWith('.sql.gz.tmp')), true,
      'le dump doit rester dans un fichier temporaire pendant son exécution');

    const resultat = await operation;
    assert.ok(resultat.path.endsWith('.sql.gz'));
    const apres = await fs.promises.readdir(BACKUP_DIR);
    assert.equal(apres.some(name => name.endsWith('.sql.gz.tmp')), false,
      'le fichier temporaire doit disparaître après publication atomique');
    assert.ok(apres.includes(path.basename(resultat.path)));
  });

  test('le mode production refuse de créer une sauvegarde non chiffrée sans clé', async () => {
    const savedMode = process.env.NODE_ENV;
    const savedKey = process.env.BACKUP_ENCRYPTION_KEY;
    process.env.NODE_ENV = 'production';
    delete process.env.BACKUP_ENCRYPTION_KEY;
    try {
      const before = await fs.promises.readdir(BACKUP_DIR);
      await assert.rejects(effectuerSauvegarde(), /obligatoire en production/);
      assert.deepEqual(await fs.promises.readdir(BACKUP_DIR), before, 'aucun nouveau fichier de sauvegarde ne doit être créé');
    } finally {
      process.env.NODE_ENV = savedMode;
      if (savedKey === undefined) delete process.env.BACKUP_ENCRYPTION_KEY;
      else process.env.BACKUP_ENCRYPTION_KEY = savedKey;
    }
  });

  test('une sauvegarde avec clé est chiffrée et déchiffrable avant restauration', async () => {
    ecrireFauxDump(0);
    process.env.MYSQLDUMP_PATH = fakeDump;
    process.env.BACKUP_ENCRYPTION_KEY = 'ab'.repeat(32);

    const result = await effectuerSauvegarde();
    assert.ok(result.path.endsWith('.sql.gz.enc'));
    assert.equal((await fs.promises.readdir(BACKUP_DIR)).some(name => name.endsWith('.tmp')), false,
      'l’archive chiffrée finale ne doit être visible qu’après le renommage atomique');

    const prepared = await preparerFluxGzip(result.path);
    try {
      assert.equal(prepared.temporary, true);
      const sql = zlib.gunzipSync(await fs.promises.readFile(prepared.gzipPath)).toString('utf8');
      assert.match(sql, /CREATE TABLE backup_test_fixture/);

      const tamperedPath = path.join(tempRoot, 'tampered.sql.gz.enc');
      const encrypted = await fs.promises.readFile(result.path);
      encrypted[encrypted.length - 1] ^= 0x01;
      await fs.promises.writeFile(tamperedPath, encrypted, { mode: 0o600 });
      await assert.rejects(preparerFluxGzip(tamperedPath), /Authentification\/déchiffrement/);
    } finally {
      await fs.promises.unlink(prepared.gzipPath).catch(() => {});
      delete process.env.BACKUP_ENCRYPTION_KEY;
    }
  });
  test('une nouvelle sauvegarde conserve les archives historiques sans limite d’âge', async () => {
    const savedKey = process.env.BACKUP_ENCRYPTION_KEY;
    const savedMode = process.env.NODE_ENV;
    const savedDumpPath = process.env.MYSQLDUMP_PATH;
    const archiveExistante = path.join(BACKUP_DIR, 'samafacture-protection-retention.sql.gz');

    process.env.NODE_ENV = 'test';
    delete process.env.BACKUP_ENCRYPTION_KEY;
    ecrireFauxDump(0);
    process.env.MYSQLDUMP_PATH = fakeDump;
    await fs.promises.writeFile(archiveExistante, 'archive historique', { mode: 0o600 });
    const dateAncienne = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);
    await fs.promises.utimes(archiveExistante, dateAncienne, dateAncienne);

    try {
      await effectuerSauvegarde();
      const archiveStat = await fs.promises.stat(archiveExistante);
      assert.equal(archiveStat.size, Buffer.byteLength('archive historique'));
      assert.ok(archiveStat.mtimeMs < Date.now() - 14 * 24 * 60 * 60 * 1000,
        'une archive vieille de plus de 14 jours doit rester intacte');
    } finally {
      await fs.promises.unlink(archiveExistante).catch(() => {});
      if (savedKey === undefined) delete process.env.BACKUP_ENCRYPTION_KEY;
      else process.env.BACKUP_ENCRYPTION_KEY = savedKey;
      if (savedMode === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = savedMode;
      if (savedDumpPath === undefined) delete process.env.MYSQLDUMP_PATH;
      else process.env.MYSQLDUMP_PATH = savedDumpPath;
    }
  });



  test('la production interdit le contournement du contrôle de base cible vide', async () => {
    const keys = [
      'NODE_ENV', 'RESTORE_ALLOW_NON_EMPTY', 'DB_USER', 'DB_PASSWORD',
      'DB_MIGRATION_USER', 'DB_MIGRATION_PASSWORD', 'DB_NAME'
    ];
    const original = Object.fromEntries(keys.map(key => [key, process.env[key]]));
    const sourcePath = path.join(tempRoot, 'restore-production-guard.sql.gz');
    try {
      process.env.NODE_ENV = 'production';
      process.env.RESTORE_ALLOW_NON_EMPTY = 'true';
      process.env.DB_USER = 'runtime_user';
      process.env.DB_PASSWORD = 'runtime-password-test';
      process.env.DB_MIGRATION_USER = 'migration_user';
      process.env.DB_MIGRATION_PASSWORD = 'migration-password-test';
      process.env.DB_NAME = 'restore_guard_test';
      await fs.promises.writeFile(sourcePath, 'fixture de test', { mode: 0o600 });

      await assert.rejects(
        restaurer(sourcePath),
        /RESTORE_ALLOW_NON_EMPTY=true est interdit en production/
      );
    } finally {
      await fs.promises.unlink(sourcePath).catch(() => {});
      for (const [key, value] of Object.entries(original)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  test('la sauvegarde production refuse de réutiliser le compte runtime', async () => {
    const keys = [
      'NODE_ENV', 'DB_USER', 'DB_PASSWORD', 'DB_MIGRATION_USER', 'DB_MIGRATION_PASSWORD',
      'DB_BACKUP_USER', 'DB_BACKUP_PASSWORD', 'BACKUP_ENCRYPTION_KEY', 'MYSQLDUMP_PATH'
    ];
    const original = Object.fromEntries(keys.map(key => [key, process.env[key]]));
    try {
      process.env.NODE_ENV = 'production';
      process.env.DB_USER = 'runtime_user';
      process.env.DB_PASSWORD = 'runtime-password-not-used';
      process.env.DB_MIGRATION_USER = 'migration_user';
      process.env.DB_MIGRATION_PASSWORD = 'migration-password-not-used';
      delete process.env.DB_BACKUP_USER;
      delete process.env.DB_BACKUP_PASSWORD;
      process.env.BACKUP_ENCRYPTION_KEY = 'cd'.repeat(32);
      ecrireFauxDump(0);
      process.env.MYSQLDUMP_PATH = fakeDump;

      const before = await fs.promises.readdir(BACKUP_DIR);
      await assert.rejects(effectuerSauvegarde(), /DB_BACKUP_USER\/DB_BACKUP_PASSWORD/);
      assert.deepEqual(await fs.promises.readdir(BACKUP_DIR), before,
        'aucun fichier de sauvegarde ne doit être créé avec le compte SQL runtime');
    } finally {
      for (const [key, value] of Object.entries(original)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  test('la production refuse un compte mysqldump identique au compte runtime', async () => {
    const keys = [
      'NODE_ENV', 'BACKUP_ENCRYPTION_KEY', 'DB_USER', 'DB_PASSWORD',
      'DB_MIGRATION_USER', 'DB_MIGRATION_PASSWORD',
      'DB_BACKUP_USER', 'DB_BACKUP_PASSWORD'
    ];
    const original = Object.fromEntries(keys.map(key => [key, process.env[key]]));
    process.env.NODE_ENV = 'production';
    process.env.BACKUP_ENCRYPTION_KEY = 'cd'.repeat(32);
    process.env.DB_USER = 'samafacture_runtime';
    process.env.DB_PASSWORD = 'runtime-password-test';
    process.env.DB_MIGRATION_USER = 'samafacture_migrator';
    process.env.DB_MIGRATION_PASSWORD = 'migration-password-test';
    process.env.DB_BACKUP_USER = 'samafacture_runtime';
    process.env.DB_BACKUP_PASSWORD = 'runtime-password-test';

    try {
      const before = await fs.promises.readdir(BACKUP_DIR);
      await assert.rejects(
        effectuerSauvegarde(),
        /compte de lecture distinct des comptes runtime et migration/
      );
      assert.deepEqual(
        await fs.promises.readdir(BACKUP_DIR),
        before,
        'aucune archive ne doit être créée quand le rôle backup est confondu avec le runtime'
      );
    } finally {
      for (const [key, value] of Object.entries(original)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

});

