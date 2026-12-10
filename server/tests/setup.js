// Configuration partagée par tous les fichiers de test. Doit être importé en tout premier
// (avant tout autre require du projet), pour que les variables d'environnement soient en
// place avant que db.js ne crée son pool de connexions.
process.env.NODE_ENV = 'test';
// Empêche server/config/secrets.js d'écrire un JWT_SECRET dans le vrai fichier .env pendant
// les tests — n'importe quelle valeur suffit ici, elle n'a pas besoin d'être secrète.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'secret-de-test-ne-jamais-utiliser-en-production';
// Toujours utiliser une base séparée de la base réelle pour les tests : ils créent et
// suppriment des données librement. DB_NAME doit être défini AVANT le require('dotenv')
// plus bas pour que dotenv ne l'écrase pas (dotenv ne remplace jamais une variable déjà
// définie dans process.env).
process.env.DB_NAME = process.env.TEST_DB_NAME || 'samafacture_test';

const path = require('path');
const http = require('http');
const { after } = require('node:test');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { app } = require('../app');
const { initDatabase, pool } = require('../config/db');
const { closeBrowser } = require('../utils/pdf');

let initialized = false;
let testHttpServer = null;
let testHttpServerPromise = null;

/**
 * Démarre un serveur HTTP éphémère uniquement pour les tests qui utilisent Puppeteer.
 * Supertest peut tester `app` sans écouter sur un port, mais Chromium doit pouvoir
 * naviguer vers une vraie URL et charger les fichiers statiques + l'API. Le serveur
 * écoute sur 127.0.0.1 et un port aléatoire pour éviter tout conflit avec le serveur
 * de développement (4000). `unref()` permet au processus de test de se terminer
 * normalement sans teardown global fragile.
 */
async function ensureTestHttpServer() {
  if (testHttpServerPromise) return testHttpServerPromise;
  testHttpServerPromise = new Promise((resolve, reject) => {
    testHttpServer = http.createServer(app);
    testHttpServer.once('error', reject);
    testHttpServer.listen(0, '127.0.0.1', () => {
      testHttpServer.unref();
      const address = testHttpServer.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Impossible de déterminer le port du serveur HTTP de test.'));
        return;
      }
      process.env.PDF_BASE_URL = `http://127.0.0.1:${address.port}`;
      resolve(process.env.PDF_BASE_URL);
    });
  });
  return testHttpServerPromise;
}

/** Initialise la base de test (créée automatiquement si elle n'existe pas encore). */
async function setupTestDatabase() {
  if (initialized) return;
  await initDatabase();
  // Disponible pour les tests PDF/email qui passent par Puppeteer. Le serveur est
  // volontairement indépendant de PORT=4000 et n'altère jamais le serveur de production.
  await ensureTestHttpServer();
  initialized = true;
}

/** Génère un email unique à chaque appel, pour que les tests ne se percutent jamais. */
function emailDeTest(prefixe = 'test') {
  return `${prefixe}-${Date.now()}-${Math.floor(Math.random() * 100000)}@exemple-test.com`;
}

/**
 * Supprime un utilisateur de test et tout ce qui lui est rattaché (cascade via les clés
 * étrangères : clients, produits, factures, dépenses...). À appeler dans un `after()`
 * pour ne pas laisser de données de test s'accumuler dans la base.
 */
async function nettoyerUtilisateur(userId) {
  if (!userId) return;
  // Les demandes de remboursement protègent le paiement référencé (ON DELETE RESTRICT).
  // Les supprimer explicitement avant l'utilisateur permet ensuite aux cascades des
  // factures et paiements de s'exécuter sans contourner l'intégrité référentielle.
  console.log('[test-user-cleanup] user=' + userId + ' refunds:start');
  await pool.query('DELETE FROM pro_refund_requests WHERE user_id = ?', [userId]);
  console.log('[test-user-cleanup] user=' + userId + ' refunds:done');
  // Les commandes professionnelles référencent les clients avec ON DELETE RESTRICT.
  // Les supprimer d'abord évite que la cascade users -> clients soit bloquée.
  // Certaines écritures comptables de remboursement relient simultanément les
  // lignes aux paiements/factures (ON DELETE SET NULL) et aux écritures comptables
  // (ON DELETE CASCADE). Supprimer ces lignes explicitement avant les parents évite
  // une cascade croisée pendant le nettoyage d'un compte de test.
  console.log('[test-user-cleanup] user=' + userId + ' accounting-lines:start');
  await pool.query('DELETE FROM pro_compta_lignes WHERE user_id = ?', [userId]);
  console.log('[test-user-cleanup] user=' + userId + ' accounting-lines:done');
  console.log('[test-user-cleanup] user=' + userId + ' accounting-entries:start');
  await pool.query('DELETE FROM pro_compta_ecritures WHERE user_id = ?', [userId]);
  console.log('[test-user-cleanup] user=' + userId + ' accounting-entries:done');
  console.log('[test-user-cleanup] user=' + userId + ' orders:start');
  await pool.query('DELETE FROM pro_commandes WHERE user_id = ?', [userId]);
  console.log('[test-user-cleanup] user=' + userId + ' orders:done');
  console.log('[test-user-cleanup] user=' + userId + ' user:start');
  await pool.query('DELETE FROM users WHERE id = ?', [userId]);
  console.log('[test-user-cleanup] user=' + userId + ' user:done');
  console.log('[test-user-cleanup] user=' + userId + ' user:done');
}


/**
 * Ferme les ressources créées par le fichier de test courant.
 * Le hook est enregistré par chaque test APRÈS ses propres hooks de nettoyage.
 */
async function teardownTestEnvironment() {
  let cleanupError = null;

  // Ferme le navigateur Chromium partagé (utils/pdf.js) s'il a été lancé par ce fichier.
  // On conserve l'erreur éventuelle, mais on doit toujours fermer le serveur HTTP et MySQL.
  try {
    await closeBrowser();
  } catch (err) {
    cleanupError = err;
  }

  const server = testHttpServer;
  if (server) {
    try {
      if (server.listening) {
        await new Promise((resolve, reject) => {
          server.close(err => err ? reject(err) : resolve());
          // server.close() attend les connexions existantes. En teardown, aucune requête
          // ne doit survivre au fichier de test : ferme explicitement les sockets pour
          // éviter qu'un keep-alive Supertest/Puppeteer bloque le worker node --test.
          server.closeAllConnections?.();
          server.closeIdleConnections?.();
        });
      }
    } catch (err) {
      cleanupError ||= err;
    } finally {
      testHttpServer = null;
      testHttpServerPromise = null;
    }
  }

  try {
    await pool.end();
  } catch (err) {
    if (!/closed|pool/i.test(String(err && err.message))) cleanupError ||= err;
  } finally {
    initialized = false;
  }

  if (cleanupError) throw cleanupError;
}

/**
 * Neutralise les données laissées par les autres fichiers de test avant un scénario
 * de migration destructif. Ces scénarios simulent une ancienne version du schéma et
 * vérifient qu'aucune donnée réelle ne serait perdue ; la base de test partagée
 * contient pourtant des essais, des dépenses bancaires et des écritures créés par les
 * fichiers précédents. Remettre ces marqueurs à leur valeur neutre permet de tester
 * la migration elle-même sans confondre ces données de test avec un historique métier
 * à préserver. Les lignes sont conservées : seules les colonnes concernées changent.
 */
async function neutraliserDonneesAvantMigration() {
  await pool.query(
    "UPDATE depenses SET mode_reglement = 'caisse' " +
    "WHERE mode_reglement IS NOT NULL AND mode_reglement <> 'caisse'"
  );
  await pool.query(
    "UPDATE users SET trial_plan = NULL, trial_started_at = NULL, trial_ends_at = NULL, " +
    "trial_status = 'not_started' " +
    "WHERE trial_status <> 'not_started' OR trial_plan IS NOT NULL " +
    "OR trial_started_at IS NOT NULL OR trial_ends_at IS NOT NULL"
  );
  await pool.query('DELETE FROM pro_compta_facture_events');
}

module.exports = {
  app,
  pool,
  setupTestDatabase,
  emailDeTest,
  nettoyerUtilisateur,
  neutraliserDonneesAvantMigration,
  teardownTestEnvironment
};

