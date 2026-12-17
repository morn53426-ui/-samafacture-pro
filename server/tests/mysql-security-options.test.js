const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildMysqlSecurityOptions, buildMysqlCliSecurityArgs } = require('../config/mysql-security-options');

function withTempDirectory(callback) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'samafacture-mysql-security-'));
  try {
    callback(directory);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

function createRsaPrivateKey() {
  return crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  }).privateKey;
}

function createRsaPublicKey() {
  return crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  }).publicKey;
}

describe('Options de sécurité MySQL pour mysql2 3.26.0', () => {
  test('sans configuration, ne réactive jamais la récupération publique non authentifiée', () => {
    const options = buildMysqlSecurityOptions({});
    assert.deepEqual(options, {});
    assert.equal(options.allowPublicKeyRetrieval, undefined);
  });

  test('épingle une clé publique RSA fournie explicitement', () => {
    withTempDirectory(directory => {
      const publicKey = createRsaPublicKey();
      const keyPath = path.join(directory, 'public_key.pem');
      fs.writeFileSync(keyPath, publicKey, { mode: 0o600 });

      const options = buildMysqlSecurityOptions({ DB_SERVER_PUBLIC_KEY_PATH: keyPath });
      assert.equal(options.serverPublicKey, publicKey);
      assert.equal(options.ssl, undefined);
      assert.equal(options.allowPublicKeyRetrieval, undefined);
    });
  });

  test('rejette un fichier inexistant ou une clé qui n’est pas RSA', () => {
    withTempDirectory(directory => {
      assert.throws(
        () => buildMysqlSecurityOptions({ DB_SERVER_PUBLIC_KEY_PATH: path.join(directory, 'absent.pem') }),
        /Clé publique RSA du serveur MySQL illisible/
      );

      const { publicKey } = crypto.generateKeyPairSync('ec', {
        namedCurve: 'prime256v1',
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
      });
      const keyPath = path.join(directory, 'ec-public.pem');
      fs.writeFileSync(keyPath, publicKey);
      assert.throws(
        () => buildMysqlSecurityOptions({ DB_SERVER_PUBLIC_KEY_PATH: keyPath }),
        /doit contenir une clé publique RSA/
      );
    });
  });

  test('configure TLS avec validation obligatoire du certificat serveur', () => {
    withTempDirectory(directory => {
      const ca = '-----BEGIN CERTIFICATE-----\nfixture-ca\n-----END CERTIFICATE-----\n';
      const caPath = path.join(directory, 'ca.pem');
      fs.writeFileSync(caPath, ca);

      const options = buildMysqlSecurityOptions({ DB_SSL_CA_PATH: caPath });
      assert.equal(options.ssl.ca, ca);
      assert.equal(options.ssl.rejectUnauthorized, true);
      assert.equal(options.serverPublicKey, undefined);
      assert.equal(options.allowPublicKeyRetrieval, undefined);
    });
  });

  test('exige la paire certificat/clé client complète et une CA de confiance', () => {
    withTempDirectory(directory => {
      const caPath = path.join(directory, 'ca.pem');
      const certPath = path.join(directory, 'client-cert.pem');
      const keyPath = path.join(directory, 'client-key.pem');
      fs.writeFileSync(caPath, '-----BEGIN CERTIFICATE-----\nca\n-----END CERTIFICATE-----');
      fs.writeFileSync(certPath, '-----BEGIN CERTIFICATE-----\nclient\n-----END CERTIFICATE-----');
      fs.writeFileSync(keyPath, createRsaPrivateKey());

      assert.throws(
        () => buildMysqlSecurityOptions({ DB_SSL_CERT_PATH: certPath }),
        /doivent être configurés ensemble/
      );
      assert.throws(
        () => buildMysqlSecurityOptions({ DB_SSL_CERT_PATH: certPath, DB_SSL_KEY_PATH: keyPath }),
        /nécessite DB_SSL_CA_PATH/
      );

      const options = buildMysqlSecurityOptions({
        DB_SSL_CA_PATH: caPath,
        DB_SSL_CERT_PATH: certPath,
        DB_SSL_KEY_PATH: keyPath
      });
      assert.equal(options.ssl.cert, fs.readFileSync(certPath, 'utf8'));
      assert.equal(options.ssl.key, fs.readFileSync(keyPath, 'utf8'));
      assert.equal(options.ssl.rejectUnauthorized, true);
    });
  });

  test('le pool applicatif et la connexion de bootstrap utilisent les mêmes options sûres', () => {
    const fs = require('node:fs');
    const dbConfig = fs.readFileSync(path.resolve(__dirname, '../config/db.js'), 'utf8');
    assert.match(dbConfig, /const mysqlSecurityOptions = buildMysqlSecurityOptions\(\)/);
    assert.equal((dbConfig.match(/\.\.\.mysqlSecurityOptions/g) || []).length, 2);
  });

  test('Docker ne transmet jamais le volume MySQL complet à l’API ou au worker PDF', () => {
    const fs = require('node:fs');
    const compose = fs.readFileSync(path.resolve(__dirname, '../../docker-compose.yml'), 'utf8');
    const serviceBlock = (name, nextName) => {
      const start = compose.indexOf(`  ${name}:\n`);
      const end = compose.indexOf(`\n  ${nextName}:\n`, start);
      assert.notEqual(start, -1, `service ${name} introuvable`);
      assert.notEqual(end, -1, `fin du service ${name} introuvable`);
      return compose.slice(start, end);
    };
    const exporter = serviceBlock('mysql-auth-key-exporter', 'redis');
    assert.match(exporter, /network_mode: none/);
    assert.match(exporter, /read_only: true/);
    assert.match(exporter, /cap_drop: \[ALL\]/);
    assert.match(exporter, /mysql_data:\/mysql-data:ro/);
    assert.match(exporter, /mysql_public_key:\/mysql-public-key/);

    for (const [name, nextName] of [['app', 'pdf-worker'], ['pdf-worker', 'nginx']]) {
      const service = serviceBlock(name, nextName);
      assert.match(service, /DB_SERVER_PUBLIC_KEY_PATH: \/run\/mysql-auth\/public_key\.pem/);
      assert.match(service, /mysql_public_key:\/run\/mysql-auth:ro/);
      assert.doesNotMatch(service, /mysql_data:/);
      assert.match(service, /mysql-auth-key-exporter:/);
    }
  });

  test('le script d’export de la clé MySQL reste exécutable par Docker Compose', () => {
    const fs = require('node:fs');
    const compose = fs.readFileSync(path.resolve(__dirname, '../../docker-compose.yml'), 'utf8');
    const start = compose.indexOf('  mysql-auth-key-exporter:\n');
    const end = compose.indexOf('\n  redis:\n', start);
    assert.notEqual(start, -1);
    assert.notEqual(end, -1);
    const exporter = compose.slice(start, end);

    // Une commande chaîne multi-ligne est découpée en arguments par Compose :
    // le script doit être un unique élément de liste.
    assert.match(exporter, /command:\s*\n\s*-\s*\|/);
    assert.doesNotMatch(exporter, /\n\s*command:\s*\|/);
    assert.match(exporter, /\$\$\(\(attempts \+ 1\)\)/);
    assert.match(exporter, /"\$\$attempts" -ge 30/);
    assert.doesNotMatch(exporter, /(^|[^$])\$attempts/m);
    assert.match(exporter, /until \[ -s \/mysql-data\/public_key\.pem \]/);
    assert.match(exporter, /cp \/mysql-data\/public_key\.pem \/mysql-public-key\/public_key\.pem/);
  });

  test('la CI épingle la clé RSA du service MySQL avant les tests', () => {
    const fs = require('node:fs');
    const workflow = fs.readFileSync(path.resolve(__dirname, '../../.github/workflows/test.yml'), 'utf8');
    assert.match(workflow, /Caching_sha2_password_rsa_public_key/);
    assert.match(workflow, /DB_SERVER_PUBLIC_KEY_PATH=\$KEY_PATH/);
    assert.match(workflow, /crypto\.createPublicKey/);
    assert.doesNotMatch(workflow, /allowPublicKeyRetrieval\s*[:=]\s*true/);
    assert.match(workflow, /--volume "\$DB_SERVER_PUBLIC_KEY_PATH:\/run\/mysql-auth\/public_key\.pem:ro"/);
    assert.match(workflow, /DB_SERVER_PUBLIC_KEY_PATH=\/run\/mysql-auth\/public_key\.pem/);

    const restoreTest = fs.readFileSync(path.resolve(__dirname, 'restore-backup-roundtrip.test.js'), 'utf8');
    const restore = fs.readFileSync(path.resolve(__dirname, '../restore-backup.js'), 'utf8');
    const backup = fs.readFileSync(path.resolve(__dirname, '../config/backup.js'), 'utf8');
    assert.match(restoreTest, /\.\.\.buildMysqlSecurityOptions\(\)/);
    assert.match(restore, /\.\.\.buildMysqlCliSecurityArgs\(\)/);
    assert.match(backup, /\.\.\.buildMysqlCliSecurityArgs\(\)/);
  });

  test('les outils CLI MySQL utilisent la clé RSA épinglée', () => withTempDirectory(directory => {
    const publicKey = createRsaPublicKey();
    const keyPath = path.join(directory, 'public_key.pem');
    fs.writeFileSync(keyPath, publicKey);
    assert.deepEqual(
      buildMysqlCliSecurityArgs({ DB_SERVER_PUBLIC_KEY_PATH: keyPath }),
      [`--server-public-key-path=${keyPath}`]
    );
  }));

  test('les outils CLI imposent TLS vérifié et transmettent la paire client facultative', () => withTempDirectory(directory => {
    const caPath = path.join(directory, 'ca.pem');
    const certPath = path.join(directory, 'client-cert.pem');
    const keyPath = path.join(directory, 'client-key.pem');
    fs.writeFileSync(caPath, '-----BEGIN CERTIFICATE-----\\nca\\n-----END CERTIFICATE-----');
    fs.writeFileSync(certPath, '-----BEGIN CERTIFICATE-----\\nclient\\n-----END CERTIFICATE-----');
    fs.writeFileSync(keyPath, createRsaPrivateKey());
    assert.deepEqual(buildMysqlCliSecurityArgs({ DB_SSL_CA_PATH: caPath }), [
      '--ssl-mode=VERIFY_IDENTITY',
      `--ssl-ca=${caPath}`
    ]);
    assert.deepEqual(buildMysqlCliSecurityArgs({
      DB_SSL_CA_PATH: caPath,
      DB_SSL_CERT_PATH: certPath,
      DB_SSL_KEY_PATH: keyPath
    }), [
      '--ssl-mode=VERIFY_IDENTITY',
      `--ssl-ca=${caPath}`,
      `--ssl-cert=${certPath}`,
      `--ssl-key=${keyPath}`
    ]);
  }));

  test('préfère TLS vérifié si une clé RSA Compose et une CA TLS sont toutes deux définies', () => {
    withTempDirectory(directory => {
      const caPath = path.join(directory, 'ca.pem');
      const keyPath = path.join(directory, 'public_key.pem');
      fs.writeFileSync(caPath, '-----BEGIN CERTIFICATE-----\nca\n-----END CERTIFICATE-----');
      fs.writeFileSync(keyPath, createRsaPublicKey());

      const options = buildMysqlSecurityOptions({
        DB_SSL_CA_PATH: caPath,
        DB_SERVER_PUBLIC_KEY_PATH: keyPath
      });
      assert.equal(options.ssl.ca, fs.readFileSync(caPath, 'utf8'));
      assert.equal(options.ssl.rejectUnauthorized, true);
      assert.equal(options.serverPublicKey, undefined);
    });
  });
});

test('l’image Docker installe les clients CLI Oracle MySQL compatibles avec caching_sha2_password', () => {
  const fs = require('node:fs');
  const dockerfile = fs.readFileSync(path.resolve(__dirname, '../../Dockerfile'), 'utf8');
  assert.match(dockerfile, /mysql-community-client/);
  assert.doesNotMatch(dockerfile, /default-mysql-client/);
  assert.match(dockerfile, /BCA43417C3B485DD128EC6D4B7B3B788A8D3785C/);
  assert.ok(dockerfile.includes('mysql-8.0'));
});
