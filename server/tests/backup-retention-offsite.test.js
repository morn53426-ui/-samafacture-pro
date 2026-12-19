'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Doit précéder le require : BACKUP_DIR est lu à l'import.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-retention-'));
process.env.BACKUP_DIR = dir;
process.env.BACKUP_RETENTION_DAYS = '14';
process.env.BACKUP_S3_BUCKET = 'bucket-de-test';
process.env.BACKUP_S3_ACCESS_KEY_ID = 'id-de-test';
process.env.BACKUP_S3_SECRET_ACCESS_KEY = 'secret-de-test';
const { nettoyerAnciennesSauvegardes } = require('../config/backup');
const offsite = require('../config/backup-offsite');

test('rétention : une ancienne archive sans copie distante vérifiée est conservée, une archive répliquée est supprimée', async () => {
  const vieux = new Date(Date.now() - 40 * 24 * 3600 * 1000);
  const sansCopie = path.join(dir, 'samafacture-2026-01-01T00-00-00-aaaaaa.sql.gz.enc');
  const avecCopie = path.join(dir, 'samafacture-2026-01-02T00-00-00-bbbbbb.sql.gz.enc');
  for (const f of [sansCopie, avecCopie]) { fs.writeFileSync(f, 'x'.repeat(100)); fs.utimesSync(f, vieux, vieux); }
  await offsite.writeOffsiteMarker(avecCopie, { key: 'p/b', sha256: 'a'.repeat(64), size: 100, verified_at: new Date().toISOString() });

  await nettoyerAnciennesSauvegardes();

  assert.equal(fs.existsSync(sansCopie), true, 'sans copie distante vérifiée : jamais supprimée');
  assert.equal(fs.existsSync(avecCopie), false);
  assert.equal(fs.existsSync(avecCopie + offsite.MARKER_SUFFIX), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('rétention : un marqueur dont la taille ne correspond plus n’autorise pas la suppression', async () => {
  const d2 = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-retention2-'));
  const f = path.join(d2, 'samafacture-2026-01-03T00-00-00-cccccc.sql.gz.enc');
  fs.writeFileSync(f, 'y'.repeat(50));
  await offsite.writeOffsiteMarker(f, { key: 'p/c', sha256: 'b'.repeat(64), size: 999, verified_at: new Date().toISOString() });
  assert.equal(await offsite.hasVerifiedOffsiteCopy(f), false);
  fs.rmSync(d2, { recursive: true, force: true });
});
