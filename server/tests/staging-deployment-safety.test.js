'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const compose = fs.readFileSync(path.join(ROOT, 'docker-compose.staging.yml'), 'utf8');
const envExample = fs.readFileSync(path.join(ROOT, '.env.staging.example'), 'utf8');
const caddyfile = fs.readFileSync(path.join(ROOT, 'deploy/Caddyfile.staging'), 'utf8');
const runbook = fs.readFileSync(path.join(ROOT, 'docs/guides/RUNBOOK_RELEASE.md'), 'utf8');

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
});
