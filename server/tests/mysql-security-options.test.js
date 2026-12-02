const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildMysqlSecurityOptions } = require('../config/mysql-security-options');

function withTempDirectory(callback) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'samafacture-mysql-security-'));
  try {
    callback(directory);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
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
      fs.writeFileSync(keyPath, '-----BEGIN PRIVATE KEY-----\nprivate\n-----END PRIVATE KEY-----');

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

  test('refuse une configuration TLS et une clé RSA concurrentes', () => {
    withTempDirectory(directory => {
      const caPath = path.join(directory, 'ca.pem');
      const keyPath = path.join(directory, 'public_key.pem');
      fs.writeFileSync(caPath, '-----BEGIN CERTIFICATE-----\nca\n-----END CERTIFICATE-----');
      fs.writeFileSync(keyPath, createRsaPublicKey());

      assert.throws(
        () => buildMysqlSecurityOptions({
          DB_SSL_CA_PATH: caPath,
          DB_SERVER_PUBLIC_KEY_PATH: keyPath
        }),
        /soit DB_SSL_CA_PATH, soit DB_SERVER_PUBLIC_KEY_PATH/
      );
    });
  });
});
