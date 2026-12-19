'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-offsite-fail-'));
process.env.BACKUP_DIR = path.join(tempRoot, 'backups');
// Stockage injoignable : aucun accès externe, échec immédiat de la copie distante.
process.env.BACKUP_S3_BUCKET = 'bucket-de-test';
process.env.BACKUP_S3_ENDPOINT = 'http://127.0.0.1:9';
process.env.BACKUP_S3_ACCESS_KEY_ID = 'id-de-test';
process.env.BACKUP_S3_SECRET_ACCESS_KEY = 'secret-de-test';
process.env.BACKUP_S3_FORCE_PATH_STYLE = 'true';

const { pool, setupTestDatabase, teardownTestEnvironment } = require('./setup');
const { effectuerSauvegarde, BACKUP_DIR } = require('../config/backup');
const offsite = require('../config/backup-offsite');

const fakeDump = path.join(tempRoot, 'fake-mysqldump.sh');

before(async () => {
  await setupTestDatabase();
  fs.writeFileSync(fakeDump, "#!/bin/sh\nprintf 'CREATE TABLE t (id INT);\\n'\n", { mode: 0o700 });
  process.env.MYSQLDUMP_PATH = fakeDump;
  await pool.query('DELETE FROM backup_runs');
});
after(async () => {
  fs.rmSync(tempRoot, { recursive: true, force: true });
  await teardownTestEnvironment();
});

test('stockage distant indisponible : sauvegarde non validée, archive locale conservée, échec journalisé', async () => {
  await assert.rejects(effectuerSauvegarde(), (err) => {
    assert.match(err.message, /Copie distante non vérifiée/);
    assert.ok(err.localBackupPath && fs.existsSync(err.localBackupPath), 'l’archive locale doit être conservée');
    return true;
  });
  const files = fs.readdirSync(BACKUP_DIR).filter(f => f.endsWith('.sql.gz'));
  assert.equal(files.length, 1);
  assert.equal(await offsite.hasVerifiedOffsiteCopy(path.join(BACKUP_DIR, files[0])), false);
  const [[run]] = await pool.query('SELECT statut, offsite_statut, error_message FROM backup_runs ORDER BY id DESC LIMIT 1');
  assert.equal(run.statut, 'echec');
  assert.equal(run.offsite_statut, 'echec');
  assert.ok(run.error_message);
});
