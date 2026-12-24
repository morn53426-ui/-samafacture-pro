'use strict';

// DB-01 : si l'initialisation du schéma échoue après SET FOREIGN_KEY_CHECKS = 0,
// la connexion ne doit jamais retourner au pool avec les contrôles FK désactivés.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pool, setupTestDatabase, teardownTestEnvironment } = require('./setup');
const { initializeDatabaseOnce } = require('../config/db');

before(async () => {
  await setupTestDatabase();
});

after(async () => {
  await teardownTestEnvironment();
});

function schemaTemporaireEnEchec() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunupilot-db01-'));
  const schemaPath = path.join(dir, 'schema.sql');
  fs.writeFileSync(schemaPath, [
    'SET FOREIGN_KEY_CHECKS = 0;',
    'SELECT * FROM table_inexistante_db01;'
  ].join('\n'));
  return { dir, schemaPath };
}

function connexionSimulee({ echecRestauration = false } = {}) {
  const calls = [];
  const etat = { released: 0, destroyed: 0 };
  return {
    calls,
    etat,
    async query(sql) {
      calls.push(sql);
      if (echecRestauration && /SET FOREIGN_KEY_CHECKS = 1/i.test(sql)) {
        throw new Error('échec restauration FK simulé');
      }
      if (/GET_LOCK/i.test(sql)) return [[{ acquis: 1 }]];
      if (/SELECT version FROM _samafacture_schema_meta/i.test(sql)) return [[]];
      if (/FROM table_inexistante_db01/i.test(sql)) {
        throw Object.assign(new Error("Table 'table_inexistante_db01' doesn't exist"), { code: 'ER_NO_SUCH_TABLE' });
      }
      return [[]];
    },
    release() { etat.released += 1; },
    destroy() { etat.destroyed += 1; }
  };
}

test('DB-01 : un échec d’initialisation restaure FOREIGN_KEY_CHECKS avant de libérer la connexion', async () => {
  const { dir, schemaPath } = schemaTemporaireEnEchec();
  const conn = connexionSimulee();
  try {
    await assert.rejects(
      initializeDatabaseOnce({ connectionPool: { getConnection: async () => conn }, schemaPath }),
      /table_inexistante_db01/
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  assert.ok(
    conn.calls.some(sql => /SET FOREIGN_KEY_CHECKS = 1/i.test(sql)),
    'FOREIGN_KEY_CHECKS doit être restauré dans le finally'
  );
  assert.equal(conn.etat.released, 1, 'la connexion restaurée doit être rendue au pool');
  assert.equal(conn.etat.destroyed, 0);
});

test('DB-01 : si la restauration échoue, la connexion est détruite et non libérée', async () => {
  const { dir, schemaPath } = schemaTemporaireEnEchec();
  const conn = connexionSimulee({ echecRestauration: true });
  try {
    await assert.rejects(
      initializeDatabaseOnce({ connectionPool: { getConnection: async () => conn }, schemaPath }),
      /table_inexistante_db01/
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  assert.equal(conn.etat.destroyed, 1, 'une connexion dont les FK ne peuvent être restaurées doit être détruite');
  assert.equal(conn.etat.released, 0, 'elle ne doit pas retourner au pool');
});

test('DB-01 : une connexion du pool réel refuse une insertion orpheline après initialisation', async () => {
  const conn = await pool.getConnection();
  try {
    const [[row]] = await conn.query('SELECT @@FOREIGN_KEY_CHECKS AS fk');
    assert.equal(Number(row.fk), 1);
    await assert.rejects(
      conn.query(
        'INSERT INTO pro_payment_links (user_id, facture_id, token_hash, montant, devise) VALUES (?, ?, ?, ?, ?)',
        [999999999, 999999999, 'db01'.padEnd(64, '0'), 1, 'XOF']
      ),
      err => err && (err.code === 'ER_NO_REFERENCED_ROW_2' || err.errno === 1452)
    );
  } finally {
    conn.release();
  }
});
