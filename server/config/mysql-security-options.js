const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function getEnvPath(env, name) {
  const value = env[name];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function readPemFile(filePath, label, pattern) {
  const resolvedPath = path.resolve(filePath);
  let content;
  try {
    content = fs.readFileSync(resolvedPath, 'utf8');
  } catch (err) {
    throw new Error(`${label} illisible (${resolvedPath}) : ${err.message}`, { cause: err });
  }

  if (!content.trim() || !pattern.test(content)) {
    throw new Error(`${label} invalide : le fichier doit contenir une clé ou un certificat PEM.`);
  }
  return content;
}

/**
 * Construit les seules options d'authentification MySQL autorisées pour les
 * connexions TCP : TLS avec CA vérifiée, ou clé RSA publique du serveur épinglée.
 *
 * mysql2 3.26.0 interdit volontairement la récupération non authentifiée de la
 * clé publique RSA. Ne jamais ajouter allowPublicKeyRetrieval:true ici : cela
 * réintroduirait l'exposition du mot de passe sur un serveur usurpé.
 */
function buildMysqlSecurityOptions(env = process.env) {
  const serverPublicKeyPath = getEnvPath(env, 'DB_SERVER_PUBLIC_KEY_PATH');
  const sslCaPath = getEnvPath(env, 'DB_SSL_CA_PATH');
  const sslCertPath = getEnvPath(env, 'DB_SSL_CERT_PATH');
  const sslKeyPath = getEnvPath(env, 'DB_SSL_KEY_PATH');

  // TLS authentifié est prioritaire si les deux valeurs sont définies (ex. Compose + .env).
  if (Boolean(sslCertPath) !== Boolean(sslKeyPath)) {
    throw new Error('DB_SSL_CERT_PATH et DB_SSL_KEY_PATH doivent être configurés ensemble.');
  }
  if ((sslCertPath || sslKeyPath) && !sslCaPath) {
    throw new Error('Un certificat client MySQL nécessite DB_SSL_CA_PATH pour vérifier le serveur.');
  }

  if (sslCaPath) {
    const ca = readPemFile(sslCaPath, 'Certificat CA MySQL', /-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----/);
    const ssl = { ca, rejectUnauthorized: true };

    if (sslCertPath && sslKeyPath) {
      ssl.cert = readPemFile(
        sslCertPath,
        'Certificat client MySQL',
        /-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----/
      );
      ssl.key = readPemFile(
        sslKeyPath,
        'Clé privée du client MySQL',
        /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----[\s\S]+-----END (?:RSA |EC )?PRIVATE KEY-----/
      );
    }

    return { ssl };
  }

  if (serverPublicKeyPath) {
    const serverPublicKey = readPemFile(
      serverPublicKeyPath,
      'Clé publique RSA du serveur MySQL',
      /-----BEGIN (?:RSA )?PUBLIC KEY-----[\s\S]+-----END (?:RSA )?PUBLIC KEY-----/
    );
    let parsedKey;
    try {
      parsedKey = crypto.createPublicKey(serverPublicKey);
    } catch (err) {
      throw new Error('DB_SERVER_PUBLIC_KEY_PATH ne contient pas une clé publique valide.', { cause: err });
    }
    if (parsedKey.asymmetricKeyType !== 'rsa') {
      throw new Error('DB_SERVER_PUBLIC_KEY_PATH doit contenir une clé publique RSA.');
    }

    // mysql2 chiffre directement avec cette clé de confiance et ne demande pas
    // une clé publique non vérifiée au serveur.
    return { serverPublicKey };
  }

  // Pas de mode de sécurité explicite : les serveurs utilisant l'authentification
  // RSA complète échoueront avec mysql2 3.26.0 plutôt que de divulguer le secret.
  return {};
}


/**
 * Options équivalentes pour les outils MySQL en ligne de commande (mysql,
 * mysqldump). Le TLS vérifié est prioritaire ; sinon la clé RSA épinglée est
 * transmise avec --server-public-key-path. Ne jamais activer --get-server-public-key.
 */
function buildMysqlCliSecurityArgs(env = process.env) {
  const options = buildMysqlSecurityOptions(env);
  const sslCaPath = getEnvPath(env, 'DB_SSL_CA_PATH');
  const sslCertPath = getEnvPath(env, 'DB_SSL_CERT_PATH');
  const sslKeyPath = getEnvPath(env, 'DB_SSL_KEY_PATH');
  const serverPublicKeyPath = getEnvPath(env, 'DB_SERVER_PUBLIC_KEY_PATH');

  if (options.ssl) {
    const args = [
      '--ssl-mode=VERIFY_IDENTITY',
      `--ssl-ca=${sslCaPath}`
    ];
    if (sslCertPath && sslKeyPath) {
      args.push(`--ssl-cert=${sslCertPath}`, `--ssl-key=${sslKeyPath}`);
    }
    return args;
  }

  if (options.serverPublicKey) {
    return [`--server-public-key-path=${serverPublicKeyPath}`];
  }

  return [];
}

module.exports = { buildMysqlSecurityOptions, buildMysqlCliSecurityArgs };
