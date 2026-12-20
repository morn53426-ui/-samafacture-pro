'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const {
  DEFAULT_HEARTBEAT_FILENAME,
  resolveHeartbeatFile,
  resolveMaxAgeMs,
  writeHeartbeat,
  removeHeartbeat,
  isHeartbeatFresh
} = require('../pdf-worker-health');

async function withTempDirectory(fn) {
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), 'sf-pdf-health-'));
  try {
    return await fn(directory);
  } finally {
    await fsp.rm(directory, { recursive: true, force: true });
  }
}

test('le chemin du battement de cœur est configurable avec une valeur par défaut', () => {
  assert.equal(
    resolveHeartbeatFile({ PDF_WORKER_HEARTBEAT_FILE: ' /tmp/custom-heartbeat ' }),
    '/tmp/custom-heartbeat'
  );
  const fallback = resolveHeartbeatFile({});
  assert.equal(path.basename(fallback), DEFAULT_HEARTBEAT_FILENAME);
});

test('la durée de fraîcheur est bornée à une valeur sûre', () => {
  assert.equal(resolveMaxAgeMs({ PDF_WORKER_HEARTBEAT_MAX_AGE_MS: '60000' }), 60000);
  assert.equal(resolveMaxAgeMs({ PDF_WORKER_HEARTBEAT_MAX_AGE_MS: '0' }), 180000);
  assert.equal(resolveMaxAgeMs({ PDF_WORKER_HEARTBEAT_MAX_AGE_MS: 'abc' }), 180000);
  assert.equal(resolveMaxAgeMs({}), 180000);
});

test('un battement de cœur absent ou trop ancien est signalé comme non sain', () => withTempDirectory(async directory => {
  const file = path.join(directory, 'heartbeat');
  assert.equal(await isHeartbeatFresh({ file, maxAgeMs: 1000 }), false);

  await writeHeartbeat(file);
  assert.equal(await isHeartbeatFresh({ file, maxAgeMs: 60000 }), true);
  // Date fixée à une demi-seconde : mtimeMs est alors fractionnaire et Math.floor(mtimeMs)
  // vaut exactement `now`. Sans troncature, now - mtimeMs vaudrait -0,5 ms et la sonde
  // déclarerait ce battement frais périmé (test déterministe, indépendant de la précision du FS).
  const demiSeconde = 1_800_000_000.5;
  await fsp.utimes(file, demiSeconde, demiSeconde);
  assert.equal(
    await isHeartbeatFresh({ file, maxAgeMs: 60000, now: Math.floor(demiSeconde * 1000) }),
    true,
    'un mtime fractionnaire ne doit pas faire passer un battement frais pour périmé'
  );
  // Horloge système légèrement en retard sur l'horodatage du fichier (observé sous Windows) :
  // un écart de quelques millisecondes vers le futur ne doit pas invalider un battement frais.
  assert.equal(
    await isHeartbeatFresh({ file, maxAgeMs: 60000, now: Math.floor(demiSeconde * 1000) - 2 }),
    true,
    'un léger décalage d’horloge vers le futur ne doit pas invalider un battement frais'
  );
  // Un mtime lointainement dans le futur (horloge fausse) ne doit pas masquer un worker bloqué.
  assert.equal(
    await isHeartbeatFresh({ file, maxAgeMs: 60000, now: Math.floor(demiSeconde * 1000) - 3_600_000 }),
    false,
    'un mtime lointainement dans le futur doit être refusé'
  );
  assert.equal(await isHeartbeatFresh({ file, maxAgeMs: 1000, now: Date.now() + 5000 }), false);

  await removeHeartbeat(file);
  assert.equal(await isHeartbeatFresh({ file, maxAgeMs: 60000 }), false);
}));

test('la sonde CLI renvoie 0 pour un battement frais et 1 sinon', () => withTempDirectory(async directory => {
  const file = path.join(directory, 'heartbeat');
  const script = path.resolve(__dirname, '../pdf-worker-health.js');
  const env = {
    ...process.env,
    PDF_WORKER_HEARTBEAT_FILE: file,
    PDF_WORKER_HEARTBEAT_MAX_AGE_MS: '60000'
  };

  const missing = spawnSync(process.execPath, [script], { env, encoding: 'utf8' });
  assert.equal(missing.status, 1);

  await writeHeartbeat(file);
  const fresh = spawnSync(process.execPath, [script], { env, encoding: 'utf8' });
  assert.equal(fresh.status, 0);
}));

test('le service pdf-worker expose un healthcheck actif basé sur le battement de cœur', () => {
  const compose = fs.readFileSync(path.resolve(__dirname, '../../docker-compose.yml'), 'utf8');
  const start = compose.indexOf('  pdf-worker:\n');
  const end = compose.indexOf('\n  nginx:\n', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const service = compose.slice(start, end);
  assert.match(service, /healthcheck:\n\s+test: \["CMD", "node", "pdf-worker-health\.js"\]/);
  assert.doesNotMatch(service, /disable: true/);

  const worker = fs.readFileSync(path.resolve(__dirname, '../workers/pdf-worker.js'), 'utf8');
  assert.match(worker, /writeHeartbeat\(heartbeatFile\)/);
  assert.match(worker, /removeHeartbeat\(heartbeatFile\)/);
});
