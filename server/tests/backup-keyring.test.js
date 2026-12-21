const { test, before, after, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'samafacture-keyring-test-'));
process.env.BACKUP_DIR = path.join(tempRoot, 'backups');

const { effectuerSauvegarde } = require('../config/backup');
const { preparerFluxGzip } = require('../restore-backup');
const { parseKeyring } = require('../config/backup-keys');

const fakeDump = path.join(tempRoot, process.platform === 'win32' ? 'fake-mysqldump.cmd' : 'fake-mysqldump.sh');
const envKeys = ['NODE_ENV', 'BACKUP_ENCRYPTION_KEY', 'BACKUP_ENCRYPTION_KEYRING', 'MYSQLDUMP_PATH', 'BACKUP_OFFSITE_ENABLED'];
const envInitiale = {};

const KEY_A = crypto.randomBytes(32).toString('hex');
const KEY_B = crypto.randomBytes(32).toString('hex');
const KEY_OLD = crypto.randomBytes(32).toString('hex');

function ecrireFauxDump() {
  const script = process.platform === 'win32'
    ? '@echo off\r\necho CREATE TABLE backup_keyring_fixture (id INT);\r\nexit /b 0\r\n'
    : "#!/bin/sh\nprintf 'CREATE TABLE backup_keyring_fixture (id INT);\\n'\nexit 0\n";
  fs.writeFileSync(fakeDump, script, { mode: 0o700 });
  fs.chmodSync(fakeDump, 0o700);
}

function trousseau(current, keys) {
  return JSON.stringify({ current, keys });
}

async function sauvegarder() {
  const { path: archive } = await effectuerSauvegarde();
  return archive;
}

async function lireSql(archive) {
  const prepared = await preparerFluxGzip(archive);
  try {
    return zlib.gunzipSync(await fs.promises.readFile(prepared.gzipPath)).toString('utf8');
  } finally {
    if (prepared.temporary) await fs.promises.unlink(prepared.gzipPath).catch(() => {});
  }
}

describe('Trousseau de clés de sauvegarde (P1-9)', () => {
  before(() => {
    for (const key of envKeys) envInitiale[key] = process.env[key];
    ecrireFauxDump();
  });

  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    process.env.MYSQLDUMP_PATH = fakeDump;
    process.env.BACKUP_OFFSITE_ENABLED = 'false';
    delete process.env.BACKUP_ENCRYPTION_KEY;
    delete process.env.BACKUP_ENCRYPTION_KEYRING;
  });

  after(() => {
    for (const key of envKeys) {
      if (envInitiale[key] === undefined) delete process.env[key];
      else process.env[key] = envInitiale[key];
    }
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  test('le trousseau est validé sans jamais divulguer de matériel de clé', () => {
    assert.equal(parseKeyring(undefined), null);
    assert.equal(parseKeyring(''), null);
    assert.throws(() => parseKeyring('{pas du json'), /JSON valide/);
    assert.throws(() => parseKeyring('[]'), /forme/);
    assert.throws(() => parseKeyring(JSON.stringify({ current: 'a', keys: {} })), /aucune clé/);
    assert.throws(() => parseKeyring(trousseau('a', { a: 'trop-court' })), /64 caractères/);
    assert.throws(() => parseKeyring(trousseau('absente', { a: KEY_A })), /current/);
    assert.throws(() => parseKeyring(trousseau('a b', { 'a b': KEY_A })), /identifiant de clé invalide/);
    assert.throws(() => parseKeyring(trousseau('x'.repeat(33), { ['x'.repeat(33)]: KEY_A })), /identifiant de clé invalide/);
    try {
      parseKeyring(trousseau('a', { a: KEY_A.slice(0, 63) + 'z' }));
      assert.fail('une clé non hexadécimale doit être refusée');
    } catch (err) {
      assert.equal(err.message.includes(KEY_A.slice(0, 20)), false, 'le message ne doit pas contenir la clé');
    }
    const ok = parseKeyring(trousseau('2026-12', { '2026-12': KEY_A, '2026-06': KEY_OLD }));
    assert.equal(ok.current, '2026-12');
    assert.equal(ok.keys.size, 2);
  });

  test('régression : avec la seule clé historique, le format SFBK1 est inchangé et relisible', async () => {
    process.env.BACKUP_ENCRYPTION_KEY = KEY_A;
    const archive = await sauvegarder();
    const octets = await fs.promises.readFile(archive);
    assert.equal(octets.subarray(0, 5).toString('ascii'), 'SFBK1');
    assert.match(await lireSql(archive), /backup_keyring_fixture/);
  });

  test('avec un trousseau, l’archive SFBK2 porte l’identifiant de la clé courante', async () => {
    process.env.BACKUP_ENCRYPTION_KEYRING = trousseau('2026-12', { '2026-12': KEY_A });
    const archive = await sauvegarder();
    const octets = await fs.promises.readFile(archive);
    assert.equal(octets.subarray(0, 5).toString('ascii'), 'SFBK2');
    assert.equal(octets[5], '2026-12'.length);
    assert.equal(octets.subarray(6, 6 + '2026-12'.length).toString('ascii'), '2026-12');
    assert.match(await lireSql(archive), /backup_keyring_fixture/);
  });

  test('rotation : les archives des deux clés restent lisibles, puis l’ancienne clé retirée est signalée', async () => {
    process.env.BACKUP_ENCRYPTION_KEYRING = trousseau('k1', { k1: KEY_A });
    const archiveAvant = await sauvegarder();

    process.env.BACKUP_ENCRYPTION_KEYRING = trousseau('k2', { k2: KEY_B, k1: KEY_A });
    const archiveApres = await sauvegarder();
    const octetsApres = await fs.promises.readFile(archiveApres);
    assert.equal(octetsApres.subarray(6, 8).toString('ascii'), 'k2');
    assert.match(await lireSql(archiveAvant), /backup_keyring_fixture/);
    assert.match(await lireSql(archiveApres), /backup_keyring_fixture/);

    process.env.BACKUP_ENCRYPTION_KEYRING = trousseau('k2', { k2: KEY_B });
    await assert.rejects(preparerFluxGzip(archiveAvant), /« k1 » introuvable/);
    assert.match(await lireSql(archiveApres), /backup_keyring_fixture/);
  });

  test('une archive SFBK1 reste lisible via la clé « legacy » du trousseau', async () => {
    process.env.BACKUP_ENCRYPTION_KEY = KEY_OLD;
    const archiveHistorique = await sauvegarder();
    delete process.env.BACKUP_ENCRYPTION_KEY;

    await assert.rejects(preparerFluxGzip(archiveHistorique), /BACKUP_ENCRYPTION_KEY est absente/);
    process.env.BACKUP_ENCRYPTION_KEYRING = trousseau('k2', { k2: KEY_B, legacy: KEY_OLD });
    assert.match(await lireSql(archiveHistorique), /backup_keyring_fixture/);
  });

  test('l’identifiant de clé de l’en-tête est authentifié : le modifier invalide l’archive', async () => {
    // Même matériel sous deux identifiants : seul l'AAD distingue les deux en-têtes.
    process.env.BACKUP_ENCRYPTION_KEYRING = trousseau('k1', { k1: KEY_A, k2: KEY_A });
    const archive = await sauvegarder();
    const octets = await fs.promises.readFile(archive);
    octets[7] = '2'.charCodeAt(0); // k1 -> k2
    const falsifiee = path.join(tempRoot, 'falsifiee.sql.gz.enc');
    await fs.promises.writeFile(falsifiee, octets, { mode: 0o600 });
    await assert.rejects(preparerFluxGzip(falsifiee), /Authentification\/déchiffrement/);
  });

  test('un chiffré SFBK2 falsifié ou tronqué est refusé sans écrire de fichier clair', async () => {
    process.env.BACKUP_ENCRYPTION_KEYRING = trousseau('k1', { k1: KEY_A });
    const archive = await sauvegarder();
    const octets = await fs.promises.readFile(archive);

    const flip = Buffer.from(octets);
    flip[flip.length - 1] ^= 0x01;
    const pFlip = path.join(tempRoot, 'flip.sql.gz.enc');
    await fs.promises.writeFile(pFlip, flip, { mode: 0o600 });
    await assert.rejects(preparerFluxGzip(pFlip), /Authentification\/déchiffrement/);

    const court = path.join(tempRoot, 'court.sql.gz.enc');
    await fs.promises.writeFile(court, octets.subarray(0, 10), { mode: 0o600 });
    await assert.rejects(preparerFluxGzip(court), /trop court|corrompu/);

    const inconnu = path.join(tempRoot, 'inconnu.sql.gz.enc');
    await fs.promises.writeFile(inconnu, Buffer.concat([Buffer.from('SFBK9'), crypto.randomBytes(64)]), { mode: 0o600 });
    await assert.rejects(preparerFluxGzip(inconnu), /Format de sauvegarde chiffrée inconnu/);
  });

  test('en production, ni clé ni trousseau : aucune sauvegarde en clair', async () => {
    process.env.NODE_ENV = 'production';
    await assert.rejects(effectuerSauvegarde(), /obligatoire en production/);
  });

  test('un trousseau invalide fait échouer la sauvegarde au lieu de retomber sur du clair', async () => {
    process.env.BACKUP_ENCRYPTION_KEYRING = '{pas du json';
    await assert.rejects(effectuerSauvegarde(), /JSON valide/);
  });

  test('la validation de production accepte un trousseau valide et refuse un trousseau invalide', () => {
    const noms = ['NODE_ENV', 'JWT_SECRET', 'APP_URL', 'ALLOWED_ORIGINS', 'REDIS_URL', 'DATA_ENCRYPTION_KEY'];
    const sauvegarde = Object.fromEntries(noms.map(nom => [nom, process.env[nom]]));
    try {
      process.env.NODE_ENV = 'production';
      process.env.JWT_SECRET = 'secret-de-test-pas-utilisable-qui-depasse-32-caracteres';
      process.env.DATA_ENCRYPTION_KEY = 'cd'.repeat(32);
      process.env.APP_URL = 'https://factures.example.com';
      process.env.ALLOWED_ORIGINS = 'https://factures.example.com';
      delete process.env.REDIS_URL;
      const { validateProductionConfig } = require('../config/runtime');

      process.env.BACKUP_ENCRYPTION_KEYRING = trousseau('k1', { k1: KEY_A });
      assert.doesNotThrow(() => validateProductionConfig());

      process.env.BACKUP_ENCRYPTION_KEYRING = trousseau('absente', { k1: KEY_A });
      assert.throws(() => validateProductionConfig(), /BACKUP_ENCRYPTION_KEYRING/);

      delete process.env.BACKUP_ENCRYPTION_KEYRING;
      assert.throws(() => validateProductionConfig(), /BACKUP_ENCRYPTION_KEY/);
    } finally {
      for (const nom of noms) {
        if (sauvegarde[nom] === undefined) delete process.env[nom];
        else process.env[nom] = sauvegarde[nom];
      }
    }
  });
});
