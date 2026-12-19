'use strict';

const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const sdk = require('@aws-sdk/client-s3');
const offsite = require('../config/backup-offsite');

// Faux stockage S3 en mémoire : aucun accès réseau, aucun secret réel.
function fakeS3({ corruptSize = false, corruptHash = false } = {}) {
  const objects = new Map();
  const calls = [];
  return {
    objects,
    calls,
    async send(cmd) {
      const name = cmd.constructor.name;
      const input = cmd.input;
      calls.push(name);
      if (name === 'HeadObjectCommand') {
        const o = objects.get(input.Key);
        if (!o) { const e = new Error('NotFound'); e.name = 'NotFound'; e.$metadata = { httpStatusCode: 404 }; throw e; }
        return { ContentLength: corruptSize ? o.body.length + 1 : o.body.length, Metadata: corruptHash ? { sha256: 'bad' } : o.metadata, ChecksumSHA256: o.checksum, VersionId: 'v1', ETag: '"etag"' };
      }
      if (name === 'PutObjectCommand') {
        const chunks = [];
        for await (const c of input.Body) chunks.push(c);
        objects.set(input.Key, { body: Buffer.concat(chunks), metadata: input.Metadata, checksum: input.ChecksumSHA256 });
        return { VersionId: 'v1' };
      }
      if (name === 'GetObjectCommand') {
        const o = objects.get(input.Key);
        return { Body: Readable.from([o.body]), Metadata: o.metadata };
      }
      if (name === 'GetBucketVersioningCommand') return { Status: 'Enabled' };
      throw new Error('commande inattendue ' + name);
    }
  };
}

describe('Réplication distante des sauvegardes', () => {
  let dir, archive, config;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-offsite-'));
    archive = path.join(dir, 'samafacture-2026-12-19T02-00-00-abc123.sql.gz.enc');
    fs.writeFileSync(archive, crypto.randomBytes(2048));
    config = { bucket: 'test-bucket', prefix: 'prod/', region: 'auto', deepVerify: true };
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('la configuration est nulle sans bucket et exige les identifiants', () => {
    assert.equal(offsite.getOffsiteConfig({}), null);
    assert.throws(() => offsite.getOffsiteConfig({ BACKUP_S3_BUCKET: 'b' }), /ACCESS_KEY_ID/);
    const cfg = offsite.getOffsiteConfig({ BACKUP_S3_BUCKET: 'b', BACKUP_S3_ACCESS_KEY_ID: 'id', BACKUP_S3_SECRET_ACCESS_KEY: 's', BACKUP_S3_PREFIX: 'x' });
    assert.equal(cfg.prefix, 'x/');
  });

  test('les identifiants peuvent venir de fichiers (secrets Docker)', () => {
    const f = path.join(dir, 'secret');
    fs.writeFileSync(f, 'valeur-de-test\n');
    assert.equal(offsite.readSecret('BACKUP_S3_SECRET_ACCESS_KEY', { BACKUP_S3_SECRET_ACCESS_KEY_FILE: f }), 'valeur-de-test');
  });

  test('envoi + vérification : copie distante prouvée, marqueur écrit, objet identique', async () => {
    const client = fakeS3();
    const info = await offsite.replicateBackup(archive, { config, client, sdk });
    assert.equal(info.key, 'prod/' + path.basename(archive));
    assert.equal(info.versioning, 'actif');
    assert.equal(client.objects.get(info.key).body.equals(fs.readFileSync(archive)), true);
    assert.equal(await offsite.hasVerifiedOffsiteCopy(archive), true);
  });

  test('sans copie vérifiée, l’archive locale n’est pas supprimable', async () => {
    assert.equal(await offsite.hasVerifiedOffsiteCopy(archive), false);
  });

  test('taille distante incohérente : échec et aucun marqueur', async () => {
    await assert.rejects(offsite.replicateBackup(archive, { config, client: fakeS3({ corruptSize: true }), sdk }), /incohérente/);
    assert.equal(await offsite.hasVerifiedOffsiteCopy(archive), false);
  });

  test('empreinte distante incohérente : échec et aucun marqueur', async () => {
    await assert.rejects(offsite.replicateBackup(archive, { config, client: fakeS3({ corruptHash: true }), sdk }), /incohérente/);
    assert.equal(await offsite.hasVerifiedOffsiteCopy(archive), false);
  });

  test('panne du stockage : l’erreur remonte et l’archive locale reste intacte', async () => {
    const down = { async send() { throw new Error('connexion refusée'); } };
    const before = fs.readFileSync(archive);
    await assert.rejects(offsite.replicateBackup(archive, { config, client: down, sdk }), /connexion refusée/);
    assert.equal(fs.readFileSync(archive).equals(before), true);
    assert.equal(await offsite.hasVerifiedOffsiteCopy(archive), false);
  });

  test('un objet distant différent portant le même nom n’est jamais écrasé', async () => {
    const client = fakeS3();
    client.objects.set('prod/' + path.basename(archive), { body: Buffer.from('autre'), metadata: { sha256: 'autre' } });
    await assert.rejects(offsite.replicateBackup(archive, { config, client, sdk }), /écraser/);
    assert.equal(client.calls.includes('PutObjectCommand'), false);
  });

  test('téléchargement : empreinte vérifiée, archive altérée refusée', async () => {
    const client = fakeS3();
    const info = await offsite.replicateBackup(archive, { config, client, sdk });
    const dest = path.join(dir, 'restored.enc');
    const got = await offsite.downloadBackup(info.key, dest, {}, { config, client, sdk });
    assert.equal(got.sha256, info.sha256);
    client.objects.get(info.key).body[0] ^= 0xff;
    await assert.rejects(offsite.downloadBackup(info.key, path.join(dir, 'tampered.enc'), {}, { config, client, sdk }), /altérée|corrompue/);
    assert.equal(fs.existsSync(path.join(dir, 'tampered.enc')), false);
  });
});
