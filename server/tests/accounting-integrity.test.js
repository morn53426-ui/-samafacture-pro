'use strict';

process.env.AUDIT_LOG_HMAC_KEY = process.env.AUDIT_LOG_HMAC_KEY || 'test-only-accounting-integrity-key-32by';
process.env.AUDIT_LOG_HMAC_KEY_VERSION = process.env.AUDIT_LOG_HMAC_KEY_VERSION || '1';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment } = require('./setup');

let userId;
let headers;
let accountIds;
let journalIds;

const entryBody = (date, amount = 100) => ({
  journal_id: journalIds.OD,
  date_ecriture: date,
  libelle: 'Écriture de test intégrité',
  lignes: [
    { compte_id: accountIds['411'], debit: amount },
    { compte_id: accountIds['701'], credit: amount }
  ]
});
const post = (path, body) => request(app).post('/api/pro' + path).set(headers).send(body);

before(async () => {
  await setupTestDatabase();
  const registration = await request(app).post('/api/auth/register').send({
    nom: 'Entreprise intégrité comptable',
    entreprise_nom: 'Entreprise intégrité comptable',
    email: emailDeTest('accounting-integrity'),
    password: 'motdepasse123',
    acceptTerms: true
  });
  assert.equal(registration.status, 201, registration.text);
  userId = Number(registration.body.user.id);
  headers = { Authorization: 'Bearer ' + registration.body.token };
  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [userId]);
  const config = await request(app).get('/api/pro/accounting/config').set(headers);
  assert.equal(config.status, 200, config.text);
  accountIds = Object.fromEntries(config.body.comptes.map(a => [a.code, Number(a.id)]));
  journalIds = Object.fromEntries(config.body.journaux.map(j => [j.code, Number(j.id)]));
});

after(async () => {
  try {
    if (userId) await nettoyerUtilisateur(userId);
  } finally {
    await teardownTestEnvironment();
  }
});

test('la numérotation est continue par journal et par année, sans trou après un échec', async () => {
  const first = await post('/accounting/entries', entryBody('2026-01-10'));
  assert.equal(first.status, 201, first.text);
  assert.match(first.body.numero, /^OD-2026-000001$/);

  const rejected = await post('/accounting/entries', { ...entryBody('2026-01-11'), lignes: [{ compte_id: accountIds['411'], debit: 10 }, { compte_id: accountIds['701'], credit: 11 }] });
  assert.equal(rejected.status, 400, rejected.text);

  const second = await post('/accounting/entries', entryBody('2026-01-12'));
  assert.equal(second.status, 201, second.text);
  assert.equal(second.body.numero, 'OD-2026-000002');

  const otherYear = await post('/accounting/entries', entryBody('2025-12-31'));
  assert.equal(otherYear.body.numero, 'OD-2025-000001');
});

test('la numérotation reste sans doublon ni trou sous concurrence', async () => {
  const results = await Promise.all(Array.from({ length: 8 }, () => post('/accounting/entries', entryBody('2026-02-01'))));
  for (const r of results) assert.equal(r.status, 201, r.text);
  const numbers = results.map(r => Number(r.body.numero.split('-')[2])).sort((a, b) => a - b);
  assert.deepEqual(numbers, [3, 4, 5, 6, 7, 8, 9, 10]);
});

test('les écritures et lignes validées sont immuables au niveau SQL', async () => {
  const [[row]] = await pool.query('SELECT id FROM pro_compta_ecritures WHERE user_id = ? LIMIT 1', [userId]);
  await assert.rejects(pool.query('UPDATE pro_compta_ecritures SET libelle = ? WHERE id = ?', ['x', row.id]), /immuable/);
  await assert.rejects(pool.query('DELETE FROM pro_compta_ecritures WHERE id = ?', [row.id]), /immuable/);
  await assert.rejects(pool.query('UPDATE pro_compta_lignes SET debit = 1 WHERE ecriture_id = ?', [row.id]), /immuable/);
  await assert.rejects(pool.query('DELETE FROM pro_compta_lignes WHERE ecriture_id = ?', [row.id]), /immuable/);
});

test('contrepassation : écriture inverse liée, une seule fois, motif obligatoire', async () => {
  const original = await post('/accounting/entries', entryBody('2026-03-05', 250));
  assert.equal(original.status, 201, original.text);

  const noReason = await post('/accounting/entries/' + original.body.id + '/reverse', {});
  assert.equal(noReason.status, 400);
  assert.equal(noReason.body.code, 'MOTIF_OBLIGATOIRE');

  const reversed = await post('/accounting/entries/' + original.body.id + '/reverse', { motif: 'Erreur de saisie', date_ecriture: '2026-03-06' });
  assert.equal(reversed.status, 201, reversed.text);
  assert.equal(reversed.body.original_id, original.body.id);

  const [lines] = await pool.query('SELECT compte_id, debit, credit FROM pro_compta_lignes WHERE ecriture_id = ? ORDER BY id', [reversed.body.id]);
  assert.equal(Number(lines[0].credit), 250);
  assert.equal(Number(lines[1].debit), 250);

  const again = await post('/accounting/entries/' + original.body.id + '/reverse', { motif: 'Doublon' });
  assert.equal(again.status, 409);
  assert.equal(again.body.code, 'DEJA_CONTREPASSEE');
  const reverseOfReverse = await post('/accounting/entries/' + reversed.body.id + '/reverse', { motif: 'Boucle' });
  assert.equal(reverseOfReverse.status, 409);

  const [[balance]] = await pool.query(
    'SELECT COALESCE(SUM(l.debit),0) - COALESCE(SUM(l.credit),0) AS solde FROM pro_compta_lignes l WHERE l.ecriture_id IN (?, ?) AND l.compte_id = ?',
    [original.body.id, reversed.body.id, accountIds['411']]
  );
  assert.equal(Number(balance.solde), 0);
});

test('clôture : date passée uniquement, jamais reculée, bloque saisie et contrepassation datées dedans', async () => {
  const future = await post('/accounting/close-period', { cloture_jusqu_au: '2999-01-01' });
  assert.equal(future.status, 400);
  assert.equal(future.body.code, 'DATE_CLOTURE_FUTURE');

  const closed = await post('/accounting/close-period', { cloture_jusqu_au: '2026-01-31' });
  assert.equal(closed.status, 200, closed.text);

  const regression = await post('/accounting/close-period', { cloture_jusqu_au: '2026-01-15' });
  assert.equal(regression.status, 409);
  assert.equal(regression.body.code, 'CLOTURE_REGRESSION');

  const blocked = await post('/accounting/entries', entryBody('2026-01-31'));
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.code, 'PERIODE_CLOTUREE');
  const open = await post('/accounting/entries', entryBody('2026-02-01'));
  assert.equal(open.status, 201, open.text);

  const [[jan]] = await pool.query("SELECT id FROM pro_compta_ecritures WHERE user_id = ? AND date_ecriture = '2026-01-10' LIMIT 1", [userId]);
  const reverseInClosed = await post('/accounting/entries/' + jan.id + '/reverse', { motif: 'Test clôture', date_ecriture: '2026-01-20' });
  assert.equal(reverseInClosed.status, 409);
  assert.equal(reverseInClosed.body.code, 'PERIODE_CLOTUREE');
  const reverseOpen = await post('/accounting/entries/' + jan.id + '/reverse', { motif: 'Test clôture', date_ecriture: '2026-02-02' });
  assert.equal(reverseOpen.status, 201, reverseOpen.text);

  const [[events]] = await pool.query("SELECT COUNT(*) AS n FROM pro_audit_events WHERE tenant_scope_id = ? AND event_type IN ('accounting.period.closed','accounting.entry.reversed')", [userId]);
  assert.ok(Number(events.n) >= 3);
});

test('une écriture système datée dans une période clôturée est comptabilisée au premier jour ouvert', async () => {
  const { postSystemEntry } = require('../routes/professionnel/shared');
  const result = await postSystemEntry(userId, userId, 'ajustement', 987654, '2026-01-15', 'Dépense test clôture', 'OD', [
    { code: '411', debit: 40, libelle: 'Test' },
    { code: '701', credit: 40, libelle: 'Test' }
  ]);
  const [[row]] = await pool.query("SELECT DATE_FORMAT(date_ecriture, '%Y-%m-%d') AS d, numero FROM pro_compta_ecritures WHERE id = ?", [result.id]);
  assert.equal(row.d, '2026-02-01');
  assert.match(row.numero, /^OD-2026-\d{6}$/);
});


test('une clôture concurrente est sérialisée avec les écritures système', async () => {
  const closeConn = await pool.getConnection();
  const postingConn = await pool.getConnection();
  let closeTransactionOpen = false;
  let postingTransactionOpen = false;
  let postingSettled = false;
  let postingError = null;

  try {
    // Reproduire l'ordre de verrouillage de POST /accounting/close-period :
    // verrou entreprise, puis enregistrement de la date de clôture.
    await closeConn.beginTransaction();
    closeTransactionOpen = true;
    await closeConn.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [userId]);
    await closeConn.query(
      'INSERT INTO pro_compta_periodes (user_id, cloture_jusqu_au, acteur_user_id) VALUES (?, ?, ?) ' +
      'ON DUPLICATE KEY UPDATE cloture_jusqu_au = VALUES(cloture_jusqu_au), acteur_user_id = VALUES(acteur_user_id)',
      [userId, '2026-04-30', userId]
    );

    await postingConn.beginTransaction();
    postingTransactionOpen = true;

    const { postSystemEntry } = require('../routes/professionnel/shared');
    const posting = postSystemEntry(
      userId,
      userId,
      'ajustement_concurrent',
      Math.floor(Date.now() / 10),
      '2026-04-15',
      'Écriture système pendant clôture concurrente',
      'OD',
      [
        { code: '411', debit: 40, credit: 0, libelle: 'Client' },
        { code: '701', debit: 0, credit: 40, libelle: 'Vente' }
      ],
      postingConn
    ).then(result => {
      postingSettled = true;
      return result;
    }, error => {
      postingSettled = true;
      postingError = error;
      throw error;
    });

    // Laisser au traitement système le temps d'atteindre le verrou : on s'arrête dès que le moteur SQL signale
    // une mise en attente (LOCK WAIT, verrou explicite ou de clé étrangère), sinon après un délai borné.
    // L'assertion décisive est ci-dessous : il ne doit pas se terminer tant que la clôture n'est pas validée.
    const deadline = Date.now() + 2000;
    let blocked = false;
    while (!blocked && !postingSettled && Date.now() < deadline) {
      const [[waiting]] = await pool.query("SELECT COUNT(*) AS n FROM information_schema.INNODB_TRX WHERE trx_state = 'LOCK WAIT'");
      blocked = Number(waiting.n) > 0;
      if (!blocked) await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal(postingSettled, false,
      'une écriture système doit attendre la transaction qui clôture la période (erreur: ' + (postingError && postingError.message) + ')');

    await closeConn.commit();
    closeTransactionOpen = false;

    const result = await posting;
    await postingConn.commit();
    postingTransactionOpen = false;

    const [[stored]] = await pool.query(
      "SELECT DATE_FORMAT(date_ecriture, '%Y-%m-%d') AS date_ecriture FROM pro_compta_ecritures WHERE id = ? AND user_id = ?",
      [result.id, userId]
    );
    assert.equal(stored.date_ecriture, '2026-05-01',
      'l’écriture système doit être décalée au premier jour ouvert après la clôture');
  } finally {
    if (closeTransactionOpen) await closeConn.rollback().catch(() => {});
    if (postingTransactionOpen) await postingConn.rollback().catch(() => {});
    closeConn.release();
    postingConn.release();
  }
});

test('une écriture manuelle ou une contrepassation datée dans le futur est refusée, la date du jour est acceptée', async () => {
  const tomorrow = new Date(Date.now() + 36 * 3600 * 1000).toISOString().slice(0, 10);
  const future = await post('/accounting/entries', entryBody(tomorrow));
  assert.equal(future.status, 400, future.text);
  assert.equal(future.body.code, 'DATE_FUTURE');

  const today = await post('/accounting/entries', entryBody(new Date().toISOString().slice(0, 10)));
  assert.equal(today.status, 201, today.text);

  const reverseFuture = await post('/accounting/entries/' + today.body.id + '/reverse', { motif: 'Test date future', date_ecriture: tomorrow });
  assert.equal(reverseFuture.status, 400, reverseFuture.text);
  assert.equal(reverseFuture.body.code, 'DATE_FUTURE');
});

test('une écriture système ne peut pas être datée dans le futur', async () => {
  const { postSystemEntry } = require('../routes/professionnel/shared');
  const lines = [{ code: '411', debit: 40, libelle: 'Test' }, { code: '701', credit: 40, libelle: 'Test' }];
  const future = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  for (const sourceType of ['ajustement_futur', 'remboursement']) {
    await assert.rejects(
      postSystemEntry(userId, userId, sourceType, 987001, future, 'Opération future', 'OD', lines),
      { code: 'DATE_FUTURE' }
    );
  }
  const [[row]] = await pool.query('SELECT COUNT(*) AS n FROM pro_compta_ecritures WHERE user_id = ? AND source_id = 987001', [userId]);
  assert.equal(Number(row.n), 0);
});
