'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const {
  app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment
} = require('./setup');

let userId;
let token;
let accountIds;
const secondaryUserIds = [];

before(async () => {
  await setupTestDatabase();
  const registration = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Entreprise tests correspondances dépenses',
      entreprise_nom: 'Entreprise tests correspondances dépenses',
      email: emailDeTest('expense-mapping-current'),
      password: 'motdepasse123',
      acceptTerms: true
    });
  assert.equal(registration.status, 201, registration.text);
  userId = registration.body.user.id;
  token = registration.body.token;

  // Le lot teste la comptabilisation Pro sans dépendre du quota gratuit.
  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [userId]);

  const config = await request(app)
    .get('/api/pro/accounting/config')
    .set('Authorization', 'Bearer ' + token);
  assert.equal(config.status, 200, config.text);
  accountIds = Object.fromEntries(
    config.body.comptes.map(account => [account.code, account.id])
  );
  for (const code of ['521', '571', '6181', '625', '638']) {
    assert.ok(accountIds[code], 'Le compte OHADA ' + code + ' doit être initialisé.');
  }
});

after(async () => {
  try {
    for (const id of secondaryUserIds) {
      await nettoyerUtilisateur(id);
    }
    if (userId) await nettoyerUtilisateur(userId);
  } finally {
    await teardownTestEnvironment();
  }
});

function setExpenseMapping(categorie, compteId, tokenValue = token) {
  return request(app)
    .put('/api/pro/accounting/mappings')
    .set('Authorization', 'Bearer ' + tokenValue)
    .send({ type_source: 'depense', cle_source: categorie, compte_id: compteId });
}

function createExpense(payload, tokenValue = token) {
  return request(app)
    .post('/api/depenses')
    .set('Authorization', 'Bearer ' + tokenValue)
    .send(payload);
}

function postExpense(id, tokenValue = token) {
  return request(app)
    .post('/api/pro/accounting/post-expense/' + id)
    .set('Authorization', 'Bearer ' + tokenValue)
    .send({});
}

test('les catégories sont normalisées, mises à jour sans doublon et limitées aux comptes actifs de classe 6', async () => {
  const first = await setExpenseMapping('  Loyer  ', accountIds['625']);
  assert.equal(first.status, 200, first.text);

  const updated = await setExpenseMapping('LOYER', accountIds['625']);
  assert.equal(updated.status, 200, updated.text);

  const listed = await request(app)
    .get('/api/pro/accounting/mappings')
    .set('Authorization', 'Bearer ' + token);
  assert.equal(listed.status, 200, listed.text);

  const rentMappings = listed.body.correspondances.filter(mapping =>
    mapping.type_source === 'depense' && mapping.cle_source === 'loyer'
  );
  assert.equal(rentMappings.length, 1, 'la normalisation doit empêcher les doublons de catégorie');
  assert.equal(rentMappings[0].code, '625');

  const invalidClass = await setExpenseMapping('Loyer', accountIds['521']);
  assert.equal(invalidClass.status, 400, invalidClass.text);
  assert.equal(invalidClass.body.code, 'CLASSE_COMPTE_CORRESPONDANCE_INVALIDE');

  const afterRejectedUpdate = await request(app)
    .get('/api/pro/accounting/mappings')
    .set('Authorization', 'Bearer ' + token);
  const retained = afterRejectedUpdate.body.correspondances.filter(mapping =>
    mapping.type_source === 'depense' && mapping.cle_source === 'loyer'
  );
  assert.equal(retained.length, 1);
  assert.equal(retained[0].code, '625', 'un choix invalide ne doit pas écraser la correspondance active');
});

test('la dépense utilise le compte personnalisé et un rejeu ne recalcule pas une écriture validée', async () => {
  const mapping = await setExpenseMapping('Loyer', accountIds['625']);
  assert.equal(mapping.status, 200, mapping.text);

  const created = await createExpense({
    libelle: 'Loyer du bureau',
    montant: 875,
    categorie: ' LOYER ',
    mode_reglement: 'caisse',
    date_depense: '2026-11-22'
  });
  assert.equal(created.status, 201, created.text);

  const posted = await postExpense(created.body.depense.id);
  assert.equal(posted.status, 201, posted.text);

  const [[entry]] = await pool.query(
    "SELECT id, total_debit, total_credit FROM pro_compta_ecritures WHERE user_id = ? AND source_type = 'depense' AND source_id = ?",
    [userId, created.body.depense.id]
  );
  assert.ok(entry);
  assert.equal(Number(entry.total_debit), 875);
  assert.equal(Number(entry.total_credit), 875);

  const [lines] = await pool.query(
    'SELECT c.code, l.debit, l.credit FROM pro_compta_lignes l JOIN pro_compta_comptes c ON c.id = l.compte_id AND c.user_id = l.user_id WHERE l.user_id = ? AND l.ecriture_id = ? ORDER BY c.code',
    [userId, entry.id]
  );
  assert.deepEqual(lines.map(line => ({
    code: line.code,
    debit: Number(line.debit),
    credit: Number(line.credit)
  })), [
    { code: '571', debit: 0, credit: 875 },
    { code: '625', debit: 875, credit: 0 }
  ]);

  await setExpenseMapping('loyer', accountIds['6181']);
  const replay = await postExpense(created.body.depense.id);
  assert.equal(replay.status, 200, replay.text);
  assert.equal(replay.body.duplicate, true);

  const [unchangedLines] = await pool.query(
    'SELECT c.code FROM pro_compta_lignes l JOIN pro_compta_comptes c ON c.id = l.compte_id AND c.user_id = l.user_id WHERE l.user_id = ? AND l.ecriture_id = ? AND l.debit > 0',
    [userId, entry.id]
  );
  assert.deepEqual(unchangedLines.map(line => line.code), ['625'],
    'la nouvelle correspondance ne doit pas réécrire une dépense déjà validée');
});

test('une dépense sans catégorie utilise le compte de repli 638 sans inventer une catégorie', async () => {
  const created = await createExpense({
    libelle: 'Petite dépense non catégorisée',
    montant: 300,
    mode_reglement: 'caisse',
    date_depense: '2026-11-22'
  });
  assert.equal(created.status, 201, created.text);
  assert.equal(created.body.depense.categorie, null);

  const posted = await postExpense(created.body.depense.id);
  assert.equal(posted.status, 201, posted.text);

  const [lines] = await pool.query(
    'SELECT c.code, l.debit, l.credit FROM pro_compta_lignes l JOIN pro_compta_comptes c ON c.id = l.compte_id AND c.user_id = l.user_id JOIN pro_compta_ecritures e ON e.id = l.ecriture_id AND e.user_id = l.user_id WHERE e.user_id = ? AND e.source_type = ? AND e.source_id = ? ORDER BY c.code',
    [userId, 'depense', created.body.depense.id]
  );
  assert.deepEqual(lines.map(line => ({
    code: line.code,
    debit: Number(line.debit),
    credit: Number(line.credit)
  })), [
    { code: '571', debit: 0, credit: 300 },
    { code: '638', debit: 300, credit: 0 }
  ]);
});

test('les correspondances, dépenses et écritures restent strictement isolées entre entreprises', async () => {
  await setExpenseMapping('Transport', accountIds['6181']);
  const created = await createExpense({
    libelle: 'Transport entreprise A',
    montant: 500,
    categorie: 'Transport',
    mode_reglement: 'banque',
    date_depense: '2026-11-22'
  });
  assert.equal(created.status, 201, created.text);

  const client = await request(app)
    .post('/api/clients')
    .set('Authorization', 'Bearer ' + token)
    .send({ nom: 'Client facture privée entreprise A' });
  assert.equal(client.status, 201, client.text);

  const invoice = await request(app)
    .post('/api/factures')
    .set('Authorization', 'Bearer ' + token)
    .send({
      client_id: client.body.client.id,
      type: 'facture',
      lignes: [{ designation: 'Prestation privée entreprise A', quantite: 1, prix_unitaire: 500, tva: 0 }]
    });
  assert.equal(invoice.status, 201, invoice.text);
  const invoiceId = Number(invoice.body.facture.id);

  const payment = await request(app)
    .post('/api/factures/' + invoiceId + '/paiements')
    .set('Authorization', 'Bearer ' + token)
    .set('Idempotency-Key', 'tenant-accounting-payment-' + Date.now())
    .send({ montant: invoice.body.facture.total, methode: 'virement' });
  assert.equal(payment.status, 201, payment.text);
  const [[paymentRow]] = await pool.query(
    'SELECT id FROM paiements WHERE user_id = ? AND facture_id = ? ORDER BY id DESC LIMIT 1',
    [userId, invoiceId]
  );
  assert.ok(paymentRow, 'le paiement de l’entreprise A doit exister avant le test inter-entreprise');

  const other = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Entreprise B correspondances',
      entreprise_nom: 'Entreprise B correspondances',
      email: emailDeTest('expense-mapping-tenant-b'),
      password: 'motdepasse123',
      acceptTerms: true
    });
  assert.equal(other.status, 201, other.text);
  const otherUserId = other.body.user.id;
  secondaryUserIds.push(otherUserId);
  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [otherUserId]);

  const otherConfig = await request(app)
    .get('/api/pro/accounting/config')
    .set('Authorization', 'Bearer ' + other.body.token);
  assert.equal(otherConfig.status, 200, otherConfig.text);
  const otherAccountIds = Object.fromEntries(
    otherConfig.body.comptes.map(account => [account.code, account.id])
  );
  assert.ok(otherAccountIds['622']);
  assert.ok(otherAccountIds['411'] && otherAccountIds['701'],
    'les comptes d’écritures de l’entreprise B doivent exister');
  const otherJournal = otherConfig.body.journaux.find(journal =>
    journal.code === 'VE' && Number(journal.actif) === 1
  );
  assert.ok(otherJournal, 'le journal de ventes de l’entreprise B doit exister');

  const foreignInvoicePosting = await request(app)
    .post('/api/pro/accounting/post-invoice/' + invoiceId)
    .set('Authorization', 'Bearer ' + other.body.token)
    .send({});
  assert.equal(foreignInvoicePosting.status, 404, foreignInvoicePosting.text,
    'B ne doit pas pouvoir comptabiliser une facture appartenant à A');

  const foreignPaymentPosting = await request(app)
    .post('/api/pro/accounting/post-payment/' + paymentRow.id)
    .set('Authorization', 'Bearer ' + other.body.token)
    .send({});
  assert.equal(foreignPaymentPosting.status, 404, foreignPaymentPosting.text,
    'B ne doit pas pouvoir comptabiliser un paiement appartenant à A');

  const [[foreignPostingEntries]] = await pool.query(
    "SELECT COUNT(*) AS total FROM pro_compta_ecritures WHERE user_id = ? AND ((source_type = 'facture' AND source_id = ?) OR (source_type = 'paiement' AND source_id = ?))",
    [otherUserId, invoiceId, paymentRow.id]
  );
  assert.equal(Number(foreignPostingEntries.total), 0,
    'aucune écriture de B ne doit être créée pour une facture ou un paiement de A');

  const [[ownJournal]] = await pool.query(
    'SELECT id FROM pro_compta_journaux WHERE user_id = ? AND code = ? AND actif = 1',
    [userId, 'VE']
  );
  assert.ok(ownJournal, 'le journal de ventes de l’entreprise A doit exister');

  const foreignJournalWrite = await request(app)
    .post('/api/pro/accounting/entries')
    .set('Authorization', 'Bearer ' + token)
    .send({
      journal_id: otherJournal.id,
      date_ecriture: '2026-03-20',
      libelle: 'Tentative journal inter-entreprise',
      lignes: [
        { compte_id: accountIds['411'], debit: 125, credit: 0 },
        { compte_id: accountIds['701'], debit: 0, credit: 125 }
      ]
    });
  assert.equal(foreignJournalWrite.status, 400, foreignJournalWrite.text,
    'un journal appartenant à B ne doit pas pouvoir être utilisé par A');

  const foreignAccountWrite = await request(app)
    .post('/api/pro/accounting/entries')
    .set('Authorization', 'Bearer ' + token)
    .send({
      journal_id: ownJournal.id,
      date_ecriture: '2026-03-21',
      libelle: 'Tentative comptes inter-entreprise',
      lignes: [
        { compte_id: otherAccountIds['411'], debit: 125, credit: 0 },
        { compte_id: otherAccountIds['701'], debit: 0, credit: 125 }
      ]
    });
  assert.equal(foreignAccountWrite.status, 400, foreignAccountWrite.text,
    'les comptes de B ne doivent pas pouvoir être utilisés dans une écriture de A');

  const [[unexpectedEntries]] = await pool.query(
    'SELECT COUNT(*) AS total FROM pro_compta_ecritures WHERE user_id = ? AND libelle IN (?, ?)',
    [userId, 'Tentative journal inter-entreprise', 'Tentative comptes inter-entreprise']
  );
  assert.equal(Number(unexpectedEntries.total), 0,
    'aucune écriture ne doit être créée après une tentative inter-entreprise');

  // Contrôle positif : A crée une écriture légitime, puis les lectures de B
  // ne doivent exposer ni sa liste, ni sa balance, ni son grand livre.
  const ownEntry = await request(app)
    .post('/api/pro/accounting/entries')
    .set('Authorization', 'Bearer ' + token)
    .send({
      journal_id: ownJournal.id,
      date_ecriture: '2026-03-22',
      libelle: 'Écriture privée entreprise A',
      lignes: [
        { compte_id: accountIds['411'], libelle: 'Débit client A', debit: 200, credit: 0 },
        { compte_id: accountIds['701'], libelle: 'Crédit vente A', debit: 0, credit: 200 }
      ]
    });
  assert.equal(ownEntry.status, 201, ownEntry.text);

  const ownEntries = await request(app)
    .get('/api/pro/accounting/entries')
    .set('Authorization', 'Bearer ' + token);
  assert.equal(ownEntries.status, 200, ownEntries.text);
  assert.ok(ownEntries.body.ecritures.some(entry =>
    Number(entry.id) === Number(ownEntry.body.id)
  ), 'A doit retrouver sa propre écriture');

  const otherEntries = await request(app)
    .get('/api/pro/accounting/entries')
    .set('Authorization', 'Bearer ' + other.body.token);
  assert.equal(otherEntries.status, 200, otherEntries.text);
  assert.equal(otherEntries.body.ecritures.some(entry =>
    Number(entry.id) === Number(ownEntry.body.id)
  ), false, 'B ne doit pas lire les écritures de A');

  const ownBalance = await request(app)
    .get('/api/pro/accounting/trial-balance?from=2026-03-22&to=2026-03-22')
    .set('Authorization', 'Bearer ' + token);
  assert.equal(ownBalance.status, 200, ownBalance.text);
  const ownReceivable = ownBalance.body.balance.find(account => account.code === '411');
  const ownSales = ownBalance.body.balance.find(account => account.code === '701');
  assert.equal(Number(ownReceivable.total_debit), 200);
  assert.equal(Number(ownSales.total_credit), 200);

  const otherBalance = await request(app)
    .get('/api/pro/accounting/trial-balance?from=2026-03-22&to=2026-03-22')
    .set('Authorization', 'Bearer ' + other.body.token);
  assert.equal(otherBalance.status, 200, otherBalance.text);
  assert.equal(Number(otherBalance.body.total_debit), 0,
    'la balance de B ne doit pas inclure le débit de A');
  assert.equal(Number(otherBalance.body.total_credit), 0,
    'la balance de B ne doit pas inclure le crédit de A');

  const ownLedger = await request(app)
    .get('/api/pro/accounting/ledger?compte_id=' + accountIds['411'] + '&from=2026-03-22&to=2026-03-22')
    .set('Authorization', 'Bearer ' + token);
  assert.equal(ownLedger.status, 200, ownLedger.text);
  assert.ok(ownLedger.body.ecritures.some(entry => entry.ecriture_libelle === 'Écriture privée entreprise A'),
    'A doit retrouver son mouvement dans son grand livre');

  const foreignLedger = await request(app)
    .get('/api/pro/accounting/ledger?compte_id=' + accountIds['411'] + '&from=2026-03-22&to=2026-03-22')
    .set('Authorization', 'Bearer ' + other.body.token);
  assert.equal(foreignLedger.status, 404, foreignLedger.text,
    'B ne doit pas ouvrir le grand livre d’un compte de A');

  const isolatedList = await request(app)
    .get('/api/pro/accounting/mappings')
    .set('Authorization', 'Bearer ' + other.body.token);
  assert.equal(isolatedList.status, 200, isolatedList.text);
  assert.equal(isolatedList.body.correspondances.some(mapping =>
    mapping.type_source === 'depense' && mapping.cle_source === 'transport'
  ), false, 'l’entreprise B ne doit pas lire la correspondance de A');

  const crossTenantAccount = await setExpenseMapping('Loyer', accountIds['625'], other.body.token);
  assert.equal(crossTenantAccount.status, 404, crossTenantAccount.text,
    'un compte d’une autre entreprise ne peut pas être affecté');

  const crossTenantExpense = await postExpense(created.body.depense.id, other.body.token);
  assert.equal(crossTenantExpense.status, 404, crossTenantExpense.text,
    'une dépense d’une autre entreprise ne peut pas être comptabilisée');

  const ownMapping = await setExpenseMapping('Transport', otherAccountIds['622'], other.body.token);
  assert.equal(ownMapping.status, 200, ownMapping.text);

  const [ownRead] = await pool.query(
    'SELECT c.code FROM pro_compta_correspondances m JOIN pro_compta_comptes c ON c.id = m.compte_id AND c.user_id = m.user_id WHERE m.user_id = ? AND m.type_source = ? AND m.cle_source = ?',
    [otherUserId, 'depense', 'transport']
  );
  const [originalRead] = await pool.query(
    'SELECT c.code FROM pro_compta_correspondances m JOIN pro_compta_comptes c ON c.id = m.compte_id AND c.user_id = m.user_id WHERE m.user_id = ? AND m.type_source = ? AND m.cle_source = ?',
    [userId, 'depense', 'transport']
  );
  assert.deepEqual(ownRead.map(row => row.code), ['622']);
  assert.deepEqual(originalRead.map(row => row.code), ['6181']);
});

test('l’évolution comptable agrège les totaux par mois et isole les entreprises', async () => {
  assert.ok(accountIds['411'] && accountIds['701'], 'Les comptes de test doivent exister.');
  const [[journal]] = await pool.query(
    'SELECT id FROM pro_compta_journaux WHERE user_id = ? AND code = ? AND actif = 1',
    [userId, 'VE']
  );
  assert.ok(journal, 'Le journal des ventes doit être initialisé.');

  const createEntry = (date, amount, label) => request(app)
    .post('/api/pro/accounting/entries')
    .set('Authorization', 'Bearer ' + token)
    .send({
      journal_id: journal.id,
      date_ecriture: date,
      libelle: label,
      lignes: [
        { compte_id: accountIds['411'], libelle: label, debit: amount, credit: 0 },
        { compte_id: accountIds['701'], libelle: label, debit: 0, credit: amount }
      ]
    });

  for (const [date, amount, label] of [
    ['2026-01-15', 100, 'Vente janvier 1'],
    ['2026-01-28', 50, 'Vente janvier 2'],
    ['2026-02-04', 250, 'Vente février']
  ]) {
    const created = await createEntry(date, amount, label);
    assert.equal(created.status, 201, created.text);
  }

  const evolution = await request(app)
    .get('/api/pro/accounting/evolution?from=2026-01-01&to=2026-02-28')
    .set('Authorization', 'Bearer ' + token);
  assert.equal(evolution.status, 200, evolution.text);
  assert.deepEqual(evolution.body.evolution.map(row => ({
    periode: row.periode,
    debit: Number(row.total_debit),
    credit: Number(row.total_credit),
    entries: Number(row.nombre_ecritures)
  })), [
    { periode: '2026-01', debit: 150, credit: 150, entries: 2 },
    { periode: '2026-02', debit: 250, credit: 250, entries: 1 }
  ]);

  const invalidPeriod = await request(app)
    .get('/api/pro/accounting/evolution?from=2026-02-28&to=2026-01-01')
    .set('Authorization', 'Bearer ' + token);
  assert.equal(invalidPeriod.status, 400, invalidPeriod.text);

  const tooLongPeriod = await request(app)
    .get('/api/pro/accounting/evolution?from=2020-01-01&to=2027-12-31')
    .set('Authorization', 'Bearer ' + token);
  assert.equal(tooLongPeriod.status, 400, tooLongPeriod.text);

  const maxPeriod = await request(app)
    .get('/api/pro/accounting/evolution?from=2026-01-01&to=2027-12-31')
    .set('Authorization', 'Bearer ' + token);
  assert.equal(maxPeriod.status, 200, maxPeriod.text);

  const other = await request(app)
    .post('/api/auth/register')
    .send({
      nom: 'Entreprise B évolution comptable',
      entreprise_nom: 'Entreprise B évolution comptable',
      email: emailDeTest('accounting-evolution-tenant-b'),
      password: 'motdepasse123',
      acceptTerms: true
    });
  assert.equal(other.status, 201, other.text);
  const otherUserId = other.body.user.id;
  secondaryUserIds.push(otherUserId);
  // Ce endpoint appartient à l’espace comptable Pro : le second tenant doit aussi
  // disposer de la même formule pour que le test vérifie bien l’isolation, pas l’accès.
  await pool.query("UPDATE users SET plan = 'pro' WHERE id = ?", [otherUserId]);

  const isolated = await request(app)
    .get('/api/pro/accounting/evolution?from=2026-01-01&to=2026-02-28')
    .set('Authorization', 'Bearer ' + other.body.token);
  assert.equal(isolated.status, 200, isolated.text);
  assert.deepEqual(isolated.body.evolution, [],
    'Une entreprise ne doit jamais voir les mouvements comptables d’une autre.');
});

test('les écritures manuelles arrondissent les demi-centimes exactement et refusent les montants hors plafond', async () => {
  const [[journal]] = await pool.query(
    'SELECT id FROM pro_compta_journaux WHERE user_id = ? AND code = ? AND actif = 1',
    [userId, 'OD']
  );
  assert.ok(journal, 'Le journal des opérations diverses doit être initialisé.');

  const created = await request(app)
    .post('/api/pro/accounting/entries')
    .set('Authorization', 'Bearer ' + token)
    .send({
      journal_id: journal.id,
      date_ecriture: '2026-03-15',
      libelle: 'Test arrondi décimal exact',
      lignes: [
        { compte_id: accountIds['411'], libelle: 'Débit arrondi', debit: 1.005, credit: 0 },
        { compte_id: accountIds['701'], libelle: 'Crédit arrondi', debit: 0, credit: 1.005 }
      ]
    });
  assert.equal(created.status, 201, created.text);

  const [[entry]] = await pool.query(
    'SELECT total_debit, total_credit FROM pro_compta_ecritures WHERE id = ? AND user_id = ?',
    [created.body.id, userId]
  );
  assert.equal(Number(entry.total_debit), 1.01);
  assert.equal(Number(entry.total_credit), 1.01);

  const [lines] = await pool.query(
    'SELECT debit, credit FROM pro_compta_lignes WHERE ecriture_id = ? AND user_id = ? ORDER BY id',
    [created.body.id, userId]
  );
  assert.deepEqual(lines.map(line => ({
    debit: Number(line.debit),
    credit: Number(line.credit)
  })), [
    { debit: 1.01, credit: 0 },
    { debit: 0, credit: 1.01 }
  ]);

  const oversized = await request(app)
    .post('/api/pro/accounting/entries')
    .set('Authorization', 'Bearer ' + token)
    .send({
      journal_id: journal.id,
      date_ecriture: '2026-03-16',
      libelle: 'Test plafond comptable',
      lignes: [
        { compte_id: accountIds['411'], debit: 1000000000000, credit: 0 },
        { compte_id: accountIds['701'], debit: 0, credit: 1000000000000 }
      ]
    });
  assert.equal(oversized.status, 400, oversized.text);
});
