'use strict';

// Intégrité comptable (SYSCOHADA) : numérotation continue, clôture de période.
// Toutes les fonctions reçoivent la connexion de la transaction qui insère l'écriture,
// afin qu'un échec annule aussi le numéro alloué (aucun trou dans la séquence).

const { localDateString } = require('./local-date');

function futureDateError() {
  const err = new Error('La date d’une écriture comptable ne peut pas être postérieure à aujourd’hui.');
  err.status = 400;
  err.code = 'DATE_FUTURE';
  return err;
}

function periodClosedError(closedThrough) {
  const err = new Error('Cette date appartient à une période comptable clôturée (jusqu’au ' + closedThrough + ').');
  err.status = 409;
  err.code = 'PERIODE_CLOTUREE';
  return err;
}

async function getClosedThrough(conn, userId, forUpdate = false) {
  const [rows] = await conn.query(
    "SELECT DATE_FORMAT(cloture_jusqu_au, '%Y-%m-%d') AS d FROM pro_compta_periodes WHERE user_id = ? LIMIT 1" +
      (forUpdate ? ' FOR UPDATE' : ''),
    [userId]
  );
  return rows.length ? rows[0].d : null;
}

function isoDay(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

// Une écriture reflète une opération réalisée : pas de date postérieure au jour courant (fuseau de l'entreprise).
function assertNotFuture(date, timezone, now = new Date()) {
  if (isoDay(date) > localDateString(timezone || 'Africa/Dakar', now)) throw futureDateError();
}

async function assertPeriodOpen(conn, userId, date) {
  const closed = await getClosedThrough(conn, userId, true);
  if (closed && isoDay(date) <= closed) throw periodClosedError(closed);
}

// Écritures générées par le système (factures, paiements, dépenses) : une opération métier ne doit
// pas échouer parce que sa date tombe dans une période clôturée ; elle est comptabilisée le premier jour ouvert.
async function firstOpenDate(conn, userId, date) {
  const closed = await getClosedThrough(conn, userId, true);
  const day = isoDay(date);
  if (!closed || day > closed) return day;
  const [[row]] = await conn.query("SELECT DATE_FORMAT(DATE_ADD(?, INTERVAL 1 DAY), '%Y-%m-%d') AS d", [closed]);
  return row.d;
}

// Numéro continu par société, journal et année : CODE-AAAA-000001.
async function allocateEntryNumber(conn, userId, journalId, date) {
  const year = Number(isoDay(date).slice(0, 4));
  await conn.query(
    'INSERT INTO pro_compta_sequences (user_id, journal_id, annee, dernier) VALUES (?, ?, ?, LAST_INSERT_ID(1)) ' +
    'ON DUPLICATE KEY UPDATE dernier = LAST_INSERT_ID(dernier + 1)',
    [userId, journalId, year]
  );
  const [[seq]] = await conn.query('SELECT LAST_INSERT_ID() AS n');
  const [[journal]] = await conn.query('SELECT code FROM pro_compta_journaux WHERE id = ? AND user_id = ? LIMIT 1', [journalId, userId]);
  const code = String((journal && journal.code) || 'JNL').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || 'JNL';
  return code + '-' + year + '-' + String(seq.n).padStart(6, '0');
}

module.exports = { isoDay, allocateEntryNumber, assertNotFuture, assertPeriodOpen, firstOpenDate, getClosedThrough, periodClosedError };
