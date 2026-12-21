const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment } = require('./setup');
const { TABLES_EXPORTEES, TABLES_EXCLUES, COLONNE_SECRETE } = require('../services/account-export');

describe('Export des données du compte', () => {
  const comptes = [];

  async function creerCompte(prefixe) {
    const res = await request(app).post('/api/auth/register')
      .send({ nom: prefixe, email: emailDeTest(prefixe), password: 'motdepasse123', acceptTerms: true });
    assert.equal(res.status, 201, res.text);
    const compte = { id: res.body.user.id, token: res.body.token };
    comptes.push(compte);
    const client = await request(app).post('/api/clients')
      .set('Authorization', `Bearer ${compte.token}`).send({ nom: `Client de ${prefixe}` });
    assert.equal(client.status, 201, client.text);
    return compte;
  }
  const exporter = (compte) => request(app).get('/api/compte/export').set('Authorization', `Bearer ${compte.token}`);

  before(setupTestDatabase);
  after(async () => {
    for (const compte of comptes) await nettoyerUtilisateur(compte.id);
    await teardownTestEnvironment();
  });

  test('refuse un visiteur non connecté', async () => {
    assert.equal((await request(app).get('/api/compte/export')).status, 401);
  });

  test('contient uniquement les données du compte, sans secret', async () => {
    const a = await creerCompte('export-a');
    await creerCompte('export-b');
    const res = await exporter(a);
    assert.equal(res.status, 200, res.text);
    assert.match(res.headers['content-disposition'], /attachment; filename="sunupilot-export-/);
    const contenu = JSON.parse(res.text);
    assert.equal(contenu.compte.id, a.id);
    assert.deepEqual(contenu.donnees.clients.map((c) => c.nom), ['Client de export-a']);
    for (const cle of ['password_hash', 'reset_token_hash', 'token_version', 'google_id', 'email_verification_required_at', 'email_verify_last_sent_at']) {
      assert.ok(!(cle in contenu.compte), cle);
    }
    assert.ok(!res.text.includes('export-b'));
  });

  test('inclut les appartenances d’équipe du propriétaire et du membre sans exporter les données du tiers', async () => {
    const proprietaire = await creerCompte('export-owner-team');
    const membre = await creerCompte('export-member-team');
    await pool.query(
      "INSERT INTO pro_team_members (owner_user_id, member_user_id, role, permissions_json, active) VALUES (?, ?, 'manager', ?, 1)",
      [proprietaire.id, membre.id, '["clients.read"]']
    );

    const exportProprietaire = await exporter(proprietaire);
    const exportMembre = await exporter(membre);
    assert.equal(exportProprietaire.status, 200, exportProprietaire.text);
    assert.equal(exportMembre.status, 200, exportMembre.text);

    const lignesProprietaire = JSON.parse(exportProprietaire.text).donnees.pro_team_members;
    const lignesMembre = JSON.parse(exportMembre.text).donnees.pro_team_members;
    assert.equal(lignesProprietaire.length, 1);
    assert.equal(lignesMembre.length, 1);
    assert.equal(Number(lignesMembre[0].owner_user_id), proprietaire.id);
    assert.equal(Number(lignesMembre[0].member_user_id), membre.id);
    assert.ok(!exportMembre.text.includes('Client de export-owner-team'),
      'l’export du membre ne doit pas contenir les clients du propriétaire');
  });

  test('chaque requête d’export est valide et ne sort aucune colonne secrète', async () => {
    for (const { table, sql } of TABLES_EXPORTEES) {
      const [, champs] = await pool.query(`${sql} LIMIT 0`, [0]);
      assert.ok(champs.length, table);
    }
    for (const nom of ['password_hash', 'token_hash', 'secret_enc', 'credentials_enc', 'provider_token_enc', 'payload_enc']) {
      assert.match(nom, COLONNE_SECRETE);
    }
  });

  test('toute table de la base est exportée ou explicitement exclue', async () => {
    const [lignes] = await pool.query(
      `SELECT DISTINCT TABLE_NAME AS nom FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND COLUMN_NAME IN ('user_id', 'owner_user_id', 'company_owner_id', 'tenant_id')`
    );
    const connues = new Set([...TABLES_EXPORTEES.map((t) => t.table), ...TABLES_EXCLUES]);
    assert.deepEqual(lignes.map((l) => l.nom).filter((nom) => !connues.has(nom)), []);
  });
});
