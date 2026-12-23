const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'samafacture-offsite-test-'));
process.env.BACKUP_DIR = path.join(tempRoot, 'backups');

const {
  EMPTY_SHA256,
  getOffsiteConfig,
  signerRequeteS3,
  repliquerSauvegardeDistante,
  verifierObjetDistant,
  telechargerSauvegardeDistante,
  verifierDerniereSauvegardeDistante
} = require('../services/backup-offsite');
const { effectuerSauvegarde } = require('../config/backup');

const objects = new Map();
let dernierAutorisation = '';
let dernieresRequetes = [];
let modePanne = null; // 'put-500' | 'get-tamper'
let serveur;
let endpoint;
const envSauvegarde = {};
const envKeys = [
  'NODE_ENV', 'BACKUP_OFFSITE_ENABLED', 'BACKUP_S3_ENDPOINT', 'BACKUP_S3_REGION',
  'BACKUP_S3_BUCKET', 'BACKUP_S3_PREFIX', 'BACKUP_S3_ACCESS_KEY_ID',
  'BACKUP_S3_SECRET_ACCESS_KEY', 'BACKUP_S3_FORCE_PATH_STYLE', 'BACKUP_OFFSITE_ALLOW_HTTP',
  'BACKUP_OFFSITE_ALLOW_UNENCRYPTED', 'BACKUP_ENCRYPTION_KEY', 'MYSQLDUMP_PATH',
  'BACKUP_OFFSITE_RETRIES', 'BACKUP_RETENTION_DAYS'
];

function envTest(surcharges = {}) {
  return {
    NODE_ENV: 'test',
    BACKUP_OFFSITE_ENABLED: 'true',
    BACKUP_S3_ENDPOINT: endpoint,
    BACKUP_S3_REGION: 'us-east-1',
    BACKUP_S3_BUCKET: 'test-bucket',
    BACKUP_S3_PREFIX: 'samafacture/test',
    BACKUP_S3_ACCESS_KEY_ID: 'TESTKEY',
    BACKUP_S3_SECRET_ACCESS_KEY: 'TESTSECRET',
    BACKUP_S3_FORCE_PATH_STYLE: 'true',
    BACKUP_OFFSITE_RETRIES: '1',
    ...surcharges
  };
}

describe('Sauvegarde hors site S3 compatible', () => {
  before(async () => {
    for (const key of envKeys) envSauvegarde[key] = process.env[key];
    serveur = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        const url = new URL(req.url, 'http://127.0.0.1');
        const key = url.pathname;
        dernieresRequetes.push(req.method + ' ' + key);
        if (req.headers.authorization) dernierAutorisation = req.headers.authorization;

        if (req.method === 'PUT') {
          if (modePanne === 'put-500') {
            res.writeHead(500, { 'Content-Type': 'application/xml' });
            res.end('<Error><Code>InternalError</Code><Message>Panne simulée</Message></Error>');
            return;
          }
          const body = Buffer.concat(chunks);
          objects.set(key, { body, headers: { ...req.headers } });
          res.writeHead(200, { ETag: '"' + crypto.createHash('md5').update(body).digest('hex') + '"' });
          res.end();
          return;
        }
        const stored = objects.get(key);
        if (!stored) {
          res.writeHead(404, { 'Content-Type': 'application/xml' });
          res.end('<Error><Code>NoSuchKey</Code></Error>');
          return;
        }
        if (req.method === 'HEAD') {
          res.writeHead(200, {
            'Content-Length': stored.body.length,
            ETag: '"' + crypto.createHash('md5').update(stored.body).digest('hex') + '"',
            'x-amz-meta-sha256': stored.headers['x-amz-meta-sha256']
          });
          res.end();
          return;
        }
        if (req.method === 'GET') {
          let body = stored.body;
          if (modePanne === 'get-tamper') {
            body = Buffer.from(body);
            body[0] ^= 0x01;
          }
          res.writeHead(200, { 'Content-Length': body.length });
          res.end(body);
          return;
        }
        res.writeHead(405);
        res.end();
      });
    });
    await new Promise((resolve) => serveur.listen(0, '127.0.0.1', resolve));
    endpoint = `http://127.0.0.1:${serveur.address().port}`;
  });

  after(async () => {
    for (const key of envKeys) {
      if (envSauvegarde[key] === undefined) delete process.env[key];
      else process.env[key] = envSauvegarde[key];
    }
    await new Promise((resolve) => serveur.close(resolve));
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  test('la signature SigV4 correspond au vecteur de référence AWS S3', () => {
    const signed = signerRequeteS3({
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      headers: { range: 'bytes=0-9' },
      payloadHash: EMPTY_SHA256,
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      region: 'us-east-1',
      now: new Date('2013-05-24T00:00:00Z')
    });
    assert.equal(signed.signature, 'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
    assert.match(signed.headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/20130524\/us-east-1\/s3\/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=/);
  });

  test('la configuration refuse les variables absentes et HTTP en production', () => {
    assert.throws(
      () => getOffsiteConfig({ BACKUP_OFFSITE_ENABLED: 'true' }),
      /Configuration de sauvegarde hors site incomplète/
    );
    assert.throws(
      () => getOffsiteConfig({
        NODE_ENV: 'production',
        BACKUP_OFFSITE_ENABLED: 'true',
        BACKUP_S3_ENDPOINT: 'http://s3.example.com',
        BACKUP_S3_BUCKET: 'bucket-test',
        BACKUP_S3_ACCESS_KEY_ID: 'cle',
        BACKUP_S3_SECRET_ACCESS_KEY: 'secret'
      }),
      /BACKUP_S3_ENDPOINT doit utiliser HTTPS/
    );
    assert.equal(getOffsiteConfig({ BACKUP_OFFSITE_ENABLED: 'false' }).enabled, false);
  });

  test('réplique une archive chiffrée avec métadonnées, vérifie les octets distants et la télécharge contrôlée', async () => {
    const archive = path.join(tempRoot, 'samafacture-2026-12-19T02-00-00-test.sql.gz.enc');
    const contenu = crypto.randomBytes(2048);
    await fs.promises.writeFile(archive, contenu, { mode: 0o600 });
    const shaAttendu = crypto.createHash('sha256').update(contenu).digest('hex');

    const resultat = await repliquerSauvegardeDistante(archive, { env: envTest() });
    assert.equal(resultat.verified, true);
    assert.equal(resultat.sha256, shaAttendu);
    assert.equal(resultat.size, contenu.length);
    assert.equal(resultat.key, 'samafacture/test/samafacture-2026-12-19T02-00-00-test.sql.gz.enc');

    const objet = objects.get('/test-bucket/' + resultat.key);
    assert.ok(objet, 'objet attendu en style chemin /bucket/clé');
    assert.deepEqual(objet.body, contenu);
    assert.equal(objet.headers['x-amz-meta-sha256'], shaAttendu);
    assert.equal(objet.headers['x-amz-meta-size'], String(contenu.length));
    assert.match(objet.headers.authorization, /^AWS4-HMAC-SHA256 Credential=TESTKEY\/\d{8}\/us-east-1\/s3\/aws4_request/);
    assert.match(objet.headers.authorization, /SignedHeaders=[^,]*host/);
    assert.match(objet.headers.authorization, /x-amz-content-sha256/);
    assert.equal(objet.headers['x-amz-content-sha256'], shaAttendu);
    assert.equal(dernierAutorisation.includes('TESTSECRET'), false, 'le secret ne doit jamais apparaître dans les en-têtes');
    const cleChemin = '/test-bucket/' + resultat.key;
    assert.deepEqual(
      dernieresRequetes.filter((ligne) => ligne.endsWith(cleChemin)),
      [
        'PUT ' + cleChemin,
        'HEAD ' + cleChemin,
        'GET ' + cleChemin
      ],
      'la réplication doit envoyer puis relire l’objet pour vérifier son intégrité'
    );

    const cible = path.join(tempRoot, 'telechargement');
    const telecharge = await telechargerSauvegardeDistante(resultat.key, cible, { env: envTest() });
    assert.equal(telecharge.path, path.join(cible, path.basename(archive)));
    assert.equal(telecharge.sha256, shaAttendu);
    assert.deepEqual(await fs.promises.readFile(telecharge.path), contenu);
    const restes = (await fs.promises.readdir(cible)).filter((nom) => nom.includes('.part-'));
    assert.deepEqual(restes, [], 'aucun fichier partiel ne doit rester après un téléchargement réussi');
  });

  test('publie un manifeste de dernière sauvegarde et vérifie SHA-256, taille et fraîcheur depuis un moniteur externe', async () => {
    const archive = path.join(tempRoot, 'samafacture-2026-12-23T02-00-00-monitor.sql.gz.enc');
    const contenu = crypto.randomBytes(1024);
    await fs.promises.writeFile(archive, contenu, { mode: 0o600 });

    const resultat = await repliquerSauvegardeDistante(archive, { env: envTest() });
    assert.equal(resultat.verified, true);
    assert.equal(resultat.manifestVerified, true);
    assert.equal(resultat.manifestKey, 'samafacture/test/_monitor/latest.json');

    const storedManifest = objects.get('/test-bucket/' + resultat.manifestKey);
    assert.ok(storedManifest, 'le pointeur distant doit être publié après la vérification de l’archive');
    const manifest = JSON.parse(storedManifest.body.toString('utf8'));
    assert.equal(manifest.key, resultat.key);
    assert.equal(manifest.sha256, resultat.sha256);
    assert.equal(manifest.size, resultat.size);
    assert.equal(manifest.bucket, 'test-bucket');

    const controle = await verifierDerniereSauvegardeDistante({
      env: envTest(),
      maxAgeHours: 1
    });
    assert.equal(controle.verified, true);
    assert.equal(controle.sha256, resultat.sha256);
    assert.equal(controle.size, resultat.size);

    await assert.rejects(
      verifierDerniereSauvegardeDistante({
        env: envTest(),
        maxAgeHours: 1,
        now: new Date(Date.now() + 2 * 60 * 60 * 1000)
      }),
      /dernière sauvegarde hors site date de/
    );
  });

  test('détecte une corruption distante à la vérification et refuse le téléchargement sans laisser de fichier partiel', async () => {
    const archive = path.join(tempRoot, 'samafacture-2026-12-19T03-00-00-corruption.sql.gz.enc');
    const contenu = crypto.randomBytes(512);
    await fs.promises.writeFile(archive, contenu, { mode: 0o600 });
    const shaAttendu = crypto.createHash('sha256').update(contenu).digest('hex');
    const key = 'samafacture/test/' + path.basename(archive);
    objects.set('/test-bucket/' + key, {
      body: contenu,
      headers: { 'x-amz-meta-sha256': shaAttendu, authorization: 'test' }
    });

    modePanne = 'get-tamper';
    try {
      await assert.rejects(
        verifierObjetDistant(getOffsiteConfig(envTest()), key, {
          expectedSha256: shaAttendu,
          expectedSize: contenu.length
        }),
        /Intégrité distante compromise/
      );
      const cible = path.join(tempRoot, 'telechargement-corrompu');
      await assert.rejects(
        telechargerSauvegardeDistante(key, cible, { env: envTest() }),
        /Intégrité compromise/
      );
      const restants = await fs.promises.readdir(cible).catch(() => []);
      assert.deepEqual(restants, [], 'aucune archive ni fichier partiel ne doit rester après refus d’intégrité');
    } finally {
      modePanne = null;
    }
  });

  test('refuse de répliquer une archive non chiffrée en production et conserve l’archive locale si S3 échoue', async () => {
    const nonChiffree = path.join(tempRoot, 'samafacture-non-chiffree.sql.gz');
    await fs.promises.writeFile(nonChiffree, 'contenu non chiffré');
    await assert.rejects(
      repliquerSauvegardeDistante(nonChiffree, { env: envTest({
        NODE_ENV: 'production',
        BACKUP_S3_ENDPOINT: 'https://s3.example.com'
      }) }),
      /Refus de répliquer une sauvegarde non chiffrée/
    );

    for (const [key, value] of Object.entries(envTest())) process.env[key] = value;
    process.env.BACKUP_ENCRYPTION_KEY = 'ab'.repeat(32);
    const fakeDump = path.join(tempRoot, process.platform === 'win32' ? 'fake-dump.cmd' : 'fake-dump.sh');
    if (process.platform === 'win32') {
      fs.writeFileSync(fakeDump, '@echo off\r\necho CREATE TABLE backup_test_fixture (id INT);\r\nexit /b 0\r\n', { mode: 0o700 });
    } else {
      fs.writeFileSync(fakeDump, '#!/bin/sh\necho "CREATE TABLE backup_test_fixture (id INT);"\nexit 0\n', { mode: 0o700 });
    }
    process.env.MYSQLDUMP_PATH = fakeDump;
    await fs.promises.mkdir(process.env.BACKUP_DIR, { recursive: true });

    const succes = await effectuerSauvegarde();
    assert.ok(succes.path.endsWith('.sql.gz.enc'));
    assert.equal(succes.offsite.verified, true);
    assert.equal(objects.has('/test-bucket/' + succes.offsite.key), true);

    const avantPanne = new Set(await fs.promises.readdir(process.env.BACKUP_DIR));
    modePanne = 'put-500';
    try {
      await assert.rejects(effectuerSauvegarde(), /réplication distante échouée/);
    } finally {
      modePanne = null;
    }
    const apresPanne = await fs.promises.readdir(process.env.BACKUP_DIR);
    const nouvelles = apresPanne.filter((nom) => !avantPanne.has(nom) && nom.endsWith('.sql.gz.enc'));
    assert.equal(nouvelles.length, 1, 'l’archive locale valide doit être conservée malgré l’échec S3');
    const restesTmp = apresPanne.filter((nom) => nom.endsWith('.tmp'));
    assert.deepEqual(restesTmp, [], 'aucun fichier temporaire ne doit rester');
  });
});

test('la CLI hors site se charge et échoue proprement quand la réplication est désactivée', () => {
  const { spawnSync } = require('node:child_process');
  const run = spawnSync(process.execPath, ['backup-offsite-now.js', 'check'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, BACKUP_OFFSITE_ENABLED: 'false', BACKUP_OFFSITE_HEALTHCHECK_URL: '' },
    encoding: 'utf8'
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /Opération hors site échouée/);
  assert.doesNotMatch(run.stderr, /SyntaxError/);
});
