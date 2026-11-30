'use strict';

// Tests unitaires purs (aucune base de données, aucun serveur HTTP) :
// - le robots.txt généré ne doit pas oublier les pages privées ;
// - le défaut DB_POOL_SIZE doit être identique dans le runtime, les exemples
//   d'environnement et la configuration Compose.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SERVER_DIR = path.join(__dirname, '..');
const ROOT_DIR = path.join(SERVER_DIR, '..');
const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');

describe('robots.txt généré', () => {
  const source = read(SERVER_DIR, 'app.js');

  test('la route générée interdit toutes les pages privées, y compris les documents par lien', () => {
    const privatePaths = [
      '/api/',
      '/dashboard.html',
      '/clients.html',
      '/factures.html',
      '/devis.html',
      '/factures-recurrentes.html',
      '/facture-detail.html',
      '/finances.html',
      '/assistant-ia.html',
      '/facture-ia.html',
      '/abonnement.html',
      '/parametres.html',
      '/consulter.html',
      '/verifier.html'
    ];
    for (const p of privatePaths) {
      assert.ok(source.includes(`'${p}'`), `chemin manquant dans ROBOTS_DISALLOW_PATHS : ${p}`);
    }
  });

  test('la route générée est enregistrée avant express.static', () => {
    const routeIndex = source.indexOf("app.get('/robots.txt'");
    const staticIndex = source.indexOf('app.use(express.static(PUBLIC_DIR');
    assert.ok(routeIndex >= 0, 'route /robots.txt introuvable');
    assert.ok(staticIndex >= 0, 'express.static introuvable');
    assert.ok(routeIndex < staticIndex, 'la route générée doit précéder express.static');
  });
});

describe('DB_POOL_SIZE — défaut unique', () => {
  test('le runtime utilise 25 connexions par défaut', () => {
    const source = read(SERVER_DIR, 'config', 'runtime.js');
    assert.match(source, /dbPoolSize:\s*positiveInt\(process\.env\.DB_POOL_SIZE,\s*25,/);
  });

  test('les exemples d’environnement et Compose utilisent la même valeur', () => {
    const rootEnv = read(ROOT_DIR, '.env.example');
    const serverEnv = read(SERVER_DIR, '.env.example');
    const compose = read(ROOT_DIR, 'docker-compose.yml');

    assert.match(rootEnv, /^DB_POOL_SIZE=25$/m);
    assert.match(serverEnv, /#\s*DB_POOL_SIZE=25\s/);
    assert.equal((compose.match(/\$\{DB_POOL_SIZE:-25\}/g) || []).length, 2);
    assert.doesNotMatch(compose, /\$\{DB_POOL_SIZE:-10\}/);
  });
});
