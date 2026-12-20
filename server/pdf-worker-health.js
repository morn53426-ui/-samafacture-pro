'use strict';

const fs = require('fs/promises');
const os = require('os');
const path = require('path');

const DEFAULT_HEARTBEAT_FILENAME = 'samafacture-pdf-worker-heartbeat';
const DEFAULT_MAX_AGE_MS = 180000;
// Sur certains systèmes (granularité de l'horloge Windows, arrondi du système de
// fichiers), l'horodatage d'un fichier fraîchement écrit peut être légèrement en
// avance sur Date.now(). On tolère ce décalage borné, sans accepter un mtime
// lointainement dans le futur qui masquerait un worker réellement bloqué.
const FUTURE_CLOCK_TOLERANCE_MS = 5000;

function resolveHeartbeatFile(env = process.env) {
  const configured = typeof env.PDF_WORKER_HEARTBEAT_FILE === 'string'
    ? env.PDF_WORKER_HEARTBEAT_FILE.trim()
    : '';
  return configured || path.join(os.tmpdir(), DEFAULT_HEARTBEAT_FILENAME);
}

function resolveMaxAgeMs(env = process.env) {
  const configured = Number(env.PDF_WORKER_HEARTBEAT_MAX_AGE_MS);
  return Number.isSafeInteger(configured) && configured > 0 ? configured : DEFAULT_MAX_AGE_MS;
}

async function writeHeartbeat(file) {
  await fs.writeFile(file, JSON.stringify({
    pid: process.pid,
    at: new Date().toISOString()
  }), { mode: 0o600 });
}

async function removeHeartbeat(file) {
  await fs.rm(file, { force: true });
}

async function isHeartbeatFresh({
  file,
  maxAgeMs = DEFAULT_MAX_AGE_MS,
  now = Date.now()
} = {}) {
  if (!file || !Number.isFinite(maxAgeMs) || maxAgeMs <= 0) return false;
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile()) return false;
    // stat.mtimeMs peut être fractionnaire (précision nanoseconde) alors que Date.now()
    // est entier : juste après l'écriture, l'âge calculé peut valoir -0,5 ms et la sonde
    // déclarerait à tort un battement frais comme périmé. On tronque donc le mtime et on
    // tolère un léger décalage d'horloge vers le futur.
    const age = now - Math.floor(stat.mtimeMs);
    return age <= maxAgeMs && age >= -FUTURE_CLOCK_TOLERANCE_MS;
  } catch (_) {
    return false;
  }
}

async function main() {
  const fresh = await isHeartbeatFresh({
    file: resolveHeartbeatFile(),
    maxAgeMs: resolveMaxAgeMs()
  });
  if (!fresh) {
    console.error('Worker PDF inactif : battement de cœur absent ou trop ancien.');
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error('Sonde du worker PDF en erreur :', err.message);
    process.exitCode = 1;
  });
}

module.exports = {
  DEFAULT_HEARTBEAT_FILENAME,
  DEFAULT_MAX_AGE_MS,
  resolveHeartbeatFile,
  resolveMaxAgeMs,
  writeHeartbeat,
  removeHeartbeat,
  isHeartbeatFresh
};
