'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const {
  app,
  pool,
  setupTestDatabase,
  emailDeTest,
  nettoyerUtilisateur,
  teardownTestEnvironment
} = require('./setup');

let userId;
let token;
let clientId;

before(async () => {
  await setupTestDatabase();

  const registration = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Entreprise test remboursement comptable',
      entreprise_nom: 'Entreprise test remboursement comptable',
      email: emailDeTest('refund-accounting-integrity'),
      password: 'motdepasse123',
      acceptTerms: true
    });
  assert.equal(registration.status, 201, registration.text);
  userId = Number(registration.body.user.id);
  token = registration.body.token;

  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [userId]);

  const accountingConfig = await request(app)
    .get('/api/pro/accounting/config')
    .set('Authorization', 'Bearer ' + token);
  assert.equal(accountingConfig.status, 200, accountingConfig.text);
  const accountCodes = new Set(accountingConfig.body.comptes.map(account => account.code));
  for (const code of ['411', '571']) {
    assert.ok(accountCodes.has(code), 'Le compte OHADA ' + code + ' doit être initialisé.');
  }

  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + token)
    .send({ nom: 'Client test remboursement comptable' });
  assert.equal(client.status, 201, client.text);
  clientId = Number(client.body.client.id);
});

after(async () => {
  try {
    if (userId) await nettoyerUtilisateur(userId);
  } finally {
    await teardownTestEnvironment();
  }
});

test('un remboursement exécuté ajuste la facture et poste une contre-écriture idempotente', async () => {
  const [invoiceResult] = await pool.query(
    `INSERT INTO factures
      (user_id, client_id, numero, type, date_emission, statut, remise, frais_livraison,
       sous_total, total_tva, total, montant_paye)
     VALUES (?, ?, ?, 'facture', CURDATE(), 'payee', 0, 0, 1000, 0, 1000, 1000)`,
    [userId, clientId, 'REFUND-ACCOUNTING-' + Date.now()]
  );
  const invoiceId = Number(invoiceResult.insertId);
  let paymentId = null;
  let refundId = null;

  try {
    const [paymentResult] = await pool.query(
      'INSERT INTO paiements (user_id, facture_id, montant, methode) VALUES (?, ?, ?, ?)',
      [userId, invoiceId, 1000, 'Espèces']
    );
    paymentId = Number(paymentResult.insertId);

    const [refundResult] = await pool.query(
      'INSERT INTO pro_refund_requests (user_id, paiement_id, montant, motif) VALUES (?, ?, ?, ?)',
      [userId, paymentId, 300, 'Test local contre-écriture remboursement']
    );
    refundId = Number(refundResult.insertId);
    const refundUrl = '/api/pro/refunds/' + refundId + '/status';

    const missingReference = await request(app)
      .put(refundUrl)
      .set('Authorization', 'Bearer ' + token)
      .send({ statut: 'rembourse' });
    assert.equal(missingReference.status, 400, missingReference.text);

    const [[beforeExecution]] = await pool.query(
      'SELECT montant_paye, statut FROM factures WHERE id = ? AND user_id = ?',
      [invoiceId, userId]
    );
    assert.equal(Number(beforeExecution.montant_paye), 1000);
    assert.equal(beforeExecution.statut, 'payee');

    const [[refundBeforeExecution]] = await pool.query(
      'SELECT statut, reference_prestataire FROM pro_refund_requests WHERE id = ? AND user_id = ?',
      [refundId, userId]
    );
    assert.equal(refundBeforeExecution.statut, 'a_traiter');
    assert.equal(refundBeforeExecution.reference_prestataire, null);

    const [[noPrematureEntries]] = await pool.query(
      `SELECT COUNT(*) AS total
         FROM pro_compta_ecritures
        WHERE user_id = ?
          AND ((source_type = 'paiement' AND source_id = ?)
            OR (source_type = 'remboursement' AND source_id = ?))`,
      [userId, paymentId, refundId]
    );
    assert.equal(Number(noPrematureEntries.total), 0,
      'un refus sans référence ne doit créer aucune écriture comptable');

    const reference = 'TEST-REFUND-' + Date.now();
    const executed = await request(app)
      .put(refundUrl)
      .set('Authorization', 'Bearer ' + token)
      .send({ statut: 'rembourse', reference_prestataire: reference });
    assert.equal(executed.status, 200, executed.text);
    assert.equal(executed.body.statut, 'rembourse');
    assert.equal(executed.body.solde_facture_ajuste, true);

    const [[invoiceAfter]] = await pool.query(
      'SELECT montant_paye, statut FROM factures WHERE id = ? AND user_id = ?',
      [invoiceId, userId]
    );
    assert.equal(Number(invoiceAfter.montant_paye), 700);
    assert.equal(invoiceAfter.statut, 'en_attente');

    const [[refundAfter]] = await pool.query(
      'SELECT statut, reference_prestataire FROM pro_refund_requests WHERE id = ? AND user_id = ?',
      [refundId, userId]
    );
    assert.equal(refundAfter.statut, 'rembourse');
    assert.equal(refundAfter.reference_prestataire, reference);

    const [entries] = await pool.query(
      `SELECT e.id, e.source_type, e.source_id, e.total_debit, e.total_credit,
              j.code AS journal_code
         FROM pro_compta_ecritures e
         JOIN pro_compta_journaux j ON j.id = e.journal_id AND j.user_id = e.user_id
        WHERE e.user_id = ?
          AND ((e.source_type = 'paiement' AND e.source_id = ?)
            OR (e.source_type = 'remboursement' AND e.source_id = ?))
        ORDER BY e.source_type`,
      [userId, paymentId, refundId]
    );
    assert.equal(entries.length, 2, 'une écriture d’encaissement et une contre-écriture sont attendues');
    const paymentEntry = entries.find(entry => entry.source_type === 'paiement');
    const refundEntry = entries.find(entry => entry.source_type === 'remboursement');
    assert.ok(paymentEntry);
    assert.ok(refundEntry);
    assert.equal(Number(paymentEntry.total_debit), 1000);
    assert.equal(Number(paymentEntry.total_credit), 1000);
    assert.equal(Number(refundEntry.total_debit), 300);
    assert.equal(Number(refundEntry.total_credit), 300);
    assert.equal(paymentEntry.journal_code, 'CA');
    assert.equal(refundEntry.journal_code, 'CA');

    const [lines] = await pool.query(
      `SELECT e.source_type, c.code AS account_code, l.debit, l.credit
         FROM pro_compta_ecritures e
         JOIN pro_compta_lignes l ON l.ecriture_id = e.id AND l.user_id = e.user_id
         JOIN pro_compta_comptes c ON c.id = l.compte_id AND c.user_id = l.user_id
        WHERE e.user_id = ?
          AND ((e.source_type = 'paiement' AND e.source_id = ?)
            OR (e.source_type = 'remboursement' AND e.source_id = ?))
        ORDER BY e.source_type, c.code`,
      [userId, paymentId, refundId]
    );
    const normalizedLines = lines.map(line => ({
      source_type: line.source_type,
      account_code: String(line.account_code),
      debit: Number(line.debit),
      credit: Number(line.credit)
    }));
    assert.deepEqual(normalizedLines, [
      { source_type: 'paiement', account_code: '411', debit: 0, credit: 1000 },
      { source_type: 'paiement', account_code: '571', debit: 1000, credit: 0 },
      { source_type: 'remboursement', account_code: '411', debit: 300, credit: 0 },
      { source_type: 'remboursement', account_code: '571', debit: 0, credit: 300 }
    ]);

    const replay = await request(app)
      .put(refundUrl)
      .set('Authorization', 'Bearer ' + token)
      .send({ statut: 'rembourse', reference_prestataire: reference });
    assert.equal(replay.status, 404, replay.text);

    const [[afterReplay]] = await pool.query(
      'SELECT COUNT(*) AS total FROM pro_compta_ecritures WHERE user_id = ? AND source_type = ? AND source_id = ?',
      [userId, 'remboursement', refundId]
    );
    assert.equal(Number(afterReplay.total), 1,
      'un rejeu ne doit jamais dupliquer la contre-écriture du remboursement');
  } finally {
    if (paymentId) {
      // Les lignes comptables référencent le paiement et la facture : les retirer
      // avant les sources évite toute violation de clé étrangère pendant le nettoyage.
      await pool.query(
        `DELETE l
           FROM pro_compta_lignes l
           JOIN pro_compta_ecritures e ON e.id = l.ecriture_id AND e.user_id = l.user_id
          WHERE e.user_id = ?
            AND ((e.source_type = 'paiement' AND e.source_id = ?)
              OR (e.source_type = 'remboursement' AND e.source_id = ?))`,
        [userId, paymentId, refundId]
      );
      await pool.query(
        `DELETE FROM pro_compta_ecritures
          WHERE user_id = ?
            AND ((source_type = 'paiement' AND source_id = ?)
              OR (source_type = 'remboursement' AND source_id = ?))`,
        [userId, paymentId, refundId]
      );
      if (refundId) {
        await pool.query('DELETE FROM pro_refund_requests WHERE user_id = ? AND id = ?', [userId, refundId]);
      }
      await pool.query('DELETE FROM paiements WHERE user_id = ? AND id = ?', [userId, paymentId]);
    }
    await pool.query('DELETE FROM factures WHERE user_id = ? AND id = ?', [userId, invoiceId]);
  }
});

test('une méthode canonique orange_money est comptabilisée en banque et remboursée dans le même journal', async () => {
  const suffix = Date.now();
  const [invoiceResult] = await pool.query(
    `INSERT INTO factures
      (user_id, client_id, numero, type, date_emission, statut, remise, frais_livraison,
       sous_total, total_tva, total, montant_paye)
     VALUES (?, ?, ?, 'facture', CURDATE(), 'payee', 0, 0, 1000, 0, 1000, 1000)`,
    [userId, clientId, 'REFUND-ORANGE-MONEY-' + suffix]
  );
  const invoiceId = Number(invoiceResult.insertId);
  const [paymentResult] = await pool.query(
    'INSERT INTO paiements (user_id, facture_id, montant, methode) VALUES (?, ?, ?, ?)',
    [userId, invoiceId, 1000, 'orange_money']
  );
  const paymentId = Number(paymentResult.insertId);
  const [refundResult] = await pool.query(
    'INSERT INTO pro_refund_requests (user_id, paiement_id, montant, motif) VALUES (?, ?, ?, ?)',
    [userId, paymentId, 250, 'Test de compatibilité Orange Money']
  );
  const refundId = Number(refundResult.insertId);

  const executed = await request(app)
    .put('/api/pro/refunds/' + refundId + '/status')
    .set('Authorization', 'Bearer ' + token)
    .send({
      statut: 'rembourse',
      reference_prestataire: 'ORANGE-REFUND-' + suffix
    });
  assert.equal(executed.status, 200, executed.text);

  const [entries] = await pool.query(
    `SELECT e.source_type, e.total_debit, e.total_credit, j.code AS journal_code
       FROM pro_compta_ecritures e
       JOIN pro_compta_journaux j ON j.id = e.journal_id AND j.user_id = e.user_id
      WHERE e.user_id = ?
        AND ((e.source_type = 'paiement' AND e.source_id = ?)
          OR (e.source_type = 'remboursement' AND e.source_id = ?))
      ORDER BY e.source_type`,
    [userId, paymentId, refundId]
  );
  assert.equal(entries.length, 2);
  const paymentEntry = entries.find(entry => entry.source_type === 'paiement');
  const refundEntry = entries.find(entry => entry.source_type === 'remboursement');
  assert.ok(paymentEntry);
  assert.ok(refundEntry);
  assert.equal(Number(paymentEntry.total_debit), 1000);
  assert.equal(Number(paymentEntry.total_credit), 1000);
  assert.equal(Number(refundEntry.total_debit), 250);
  assert.equal(Number(refundEntry.total_credit), 250);
  assert.equal(paymentEntry.journal_code, 'BQ');
  assert.equal(refundEntry.journal_code, 'BQ');

  const [lines] = await pool.query(
    `SELECT e.source_type, c.code AS account_code, l.debit, l.credit
       FROM pro_compta_ecritures e
       JOIN pro_compta_lignes l ON l.ecriture_id = e.id AND l.user_id = e.user_id
       JOIN pro_compta_comptes c ON c.id = l.compte_id AND c.user_id = l.user_id
      WHERE e.user_id = ?
        AND ((e.source_type = 'paiement' AND e.source_id = ?)
          OR (e.source_type = 'remboursement' AND e.source_id = ?))
      ORDER BY e.source_type, c.code`,
    [userId, paymentId, refundId]
  );
  assert.deepEqual(lines.map(line => ({
    source_type: line.source_type,
    account_code: String(line.account_code),
    debit: Number(line.debit),
    credit: Number(line.credit)
  })), [
    { source_type: 'paiement', account_code: '411', debit: 0, credit: 1000 },
    { source_type: 'paiement', account_code: '521', debit: 1000, credit: 0 },
    { source_type: 'remboursement', account_code: '411', debit: 250, credit: 0 },
    { source_type: 'remboursement', account_code: '521', debit: 0, credit: 250 }
  ]);
});
