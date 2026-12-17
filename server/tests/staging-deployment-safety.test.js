'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const compose = fs.readFileSync(path.join(ROOT, 'docker-compose.staging.yml'), 'utf8');
const envExample = fs.readFileSync(path.join(ROOT, '.env.staging.example'), 'utf8');
const caddyfile = fs.readFileSync(path.join(ROOT, 'deploy/Caddyfile.staging'), 'utf8');
const runbook = fs.readFileSync(path.join(ROOT, 'RUNBOOK_RELEASE.md'), 'utf8');

describe('staging — isolation réseau et conservation des données', () => {
  test('Caddy staging utilise un port HTTPS séparé et son autorité TLS locale', () => {
    assert.match(envExample, /^STAGING_HTTPS_PORT=8443$/m);
    assert.match(compose, /STAGING_HTTPS_PORT:-8443\}:443/);
    assert.doesNotMatch(compose, /["'](?:80:80|443:443|443:443\/udp)["']/);
    assert.match(compose, /APP_URL: "https:\/\/\$\{STAGING_DOMAIN[^\n]+STAGING_HTTPS_PORT/);
    assert.match(compose, /\.\/deploy\/Caddyfile\.staging:/);
    assert.match(caddyfile, /auto_https off/);
    assert.match(caddyfile, /tls internal/);
    assert.match(caddyfile, /reverse_proxy nginx:80/);
  });

  test('le runbook redémarre staging sans détruire ses volumes ou ses sauvegardes', () => {
    const section = runbook.slice(runbook.indexOf('## 9. Staging'));
    assert.ok(section.includes(' down\n'), 'le redémarrage doit arrêter la stack sans option -v');
    assert.doesNotMatch(section, /^\s*docker compose[^\n]*\bdown\s+-v\b/im);
    assert.doesNotMatch(section, /^\s*docker (?:volume rm|system prune)\b/im);
    assert.match(section, /volumes.*conservés/i);
    assert.match(section, /STAGING_HTTPS_PORT/);
  });

  test('le worker PDF partage le JWT de staging et les secrets de production ne sont pas hérités', () => {
    const appBlock = compose.slice(compose.indexOf('  app:'), compose.indexOf('\n  pdf-worker:'));
    const workerBlock = compose.slice(compose.indexOf('  pdf-worker:'), compose.indexOf('\n  mailhog:'));

    assert.match(appBlock, /JWT_SECRET: \$\{JWT_SECRET:\?Définissez JWT_SECRET dans \.env\.staging\}/);
    assert.match(workerBlock, /JWT_SECRET: \$\{JWT_SECRET:\?Définissez JWT_SECRET dans \.env\.staging\}/,
      'le worker PDF signe le jeton temporaire avec JWT_SECRET et doit utiliser la clé de staging');
    assert.match(workerBlock, /DATA_ENCRYPTION_KEY: \$\{DATA_ENCRYPTION_KEY:\?Définissez DATA_ENCRYPTION_KEY dans \.env\.staging\}/);

    assert.match(appBlock, /AUDIT_LOG_HMAC_KEY: "\$\{AUDIT_LOG_HMAC_KEY:-\}"/,
      'la clé d’audit de production héritée via server/.env doit être neutralisée');
    assert.match(appBlock, /AUDIT_LOG_HMAC_KEY_VERSION: "\$\{AUDIT_LOG_HMAC_KEY_VERSION:-1\}"/);
    assert.match(appBlock, /AUDIT_LOG_HMAC_KEYRING: "\$\{AUDIT_LOG_HMAC_KEYRING:-\}"/);
    assert.match(appBlock, /SUNUPILOT_ANALYTICS_PURGE_ENABLED: "\$\{SUNUPILOT_ANALYTICS_PURGE_ENABLED:-false\}"/);
    assert.match(appBlock, /SUNUPILOT_ANALYTICS_RETENTION_DAYS: "\$\{SUNUPILOT_ANALYTICS_RETENTION_DAYS:-395\}"/);
    assert.match(appBlock, /RESTORE_ALLOW_NON_EMPTY: "false"/);
    assert.match(envExample, /^AUDIT_LOG_HMAC_KEY=$/m);
  });
});
