'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { verifierEmpreinteReference, lireVersionSchemaDuDump, verifierCompatibiliteSchema, lireOptions } = require('../restore-backup');
const offsite = require('../config/backup-offsite');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-restore-integrity-'));

test('empreinte de référence : archive conforme acceptée, archive altérée refusée avant toute restauration', async () => {
  const f = path.join(dir, 'samafacture-test.sql.gz');
  fs.writeFileSync(f, zlib.gzipSync('SELECT 1;'));
  const sha = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  assert.equal(await verifierEmpreinteReference(f, sha), true);
  await assert.rejects(verifierEmpreinteReference(f, 'f'.repeat(64)), /corrompue ou altérée/);
  fs.appendFileSync(f, 'x');
  await assert.rejects(verifierEmpreinteReference(f, sha), /corrompue ou altérée/);
});

test('l’empreinte est reprise du marqueur écrit à la sauvegarde', async () => {
  const f = path.join(dir, 'samafacture-marqueur.sql.gz');
  fs.writeFileSync(f, zlib.gzipSync('SELECT 2;'));
  const sha = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  await offsite.writeOffsiteMarker(f, { key: 'k', sha256: sha, size: fs.statSync(f).size, verified_at: new Date().toISOString() });
  assert.equal(await verifierEmpreinteReference(f), true);
  fs.appendFileSync(f, 'corrompu');
  await assert.rejects(verifierEmpreinteReference(f), /corrompue ou altérée/);
});

test('compatibilité : version de schéma lue dans le dump, sauvegarde plus récente refusée', async () => {
  const f = path.join(dir, 'dump.sql.gz');
  fs.writeFileSync(f, zlib.gzipSync("-- dump\nINSERT INTO `_samafacture_schema_meta` VALUES (1,40,'2026-12-19 02:00:00');\n"));
  assert.equal(await lireVersionSchemaDuDump(f), 40);
  assert.throws(() => verifierCompatibiliteSchema(40, 33), /plus récent/);
  assert.doesNotThrow(() => verifierCompatibiliteSchema(33, 33));
  assert.doesNotThrow(() => verifierCompatibiliteSchema(30, 33));
});

test('options de ligne de commande : base cible distincte et source distante', () => {
  const o = lireOptions(['--target-db=samafacture_restore_test', '--from-s3=samafacture-x.sql.gz.enc', '--sha256=ab']);
  assert.equal(o['target-db'], 'samafacture_restore_test');
  assert.equal(o['from-s3'], 'samafacture-x.sql.gz.enc');
});
