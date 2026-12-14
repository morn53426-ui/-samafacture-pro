const express = require('express');
const bcrypt = require('bcryptjs');
const { once } = require('node:events');
const rateLimit = require('express-rate-limit');

const { pool } = require('../config/db');
const { createRateLimitStore } = require('../config/rate-limit-store');
const { requireAuth } = require('../middleware/auth');
const { exporterCompte } = require('../services/account-export');
const { fermerCompte } = require('../services/account-closure');
const { clearSessionCookie } = require('../utils/session-cookie');

const router = express.Router();

const exportLimiter = rateLimit({
  ...createRateLimitStore('compte-export'),
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `user:${req.user.id}`,
  message: { error: 'Trop d’exports demandés. Réessayez dans une heure.' }
});

/**
 * @openapi
 * /compte/export:
 *   get:
 *     summary: Télécharger toutes les données du compte connecté (JSON, sans secrets).
 *     tags: [Compte]
 *     responses:
 *       200: { description: "Fichier JSON en pièce jointe." }
 *       401: { description: "Authentification requise." }
 *       429: { description: "Trop d'exports demandés." }
 */
router.get('/export', requireAuth, exportLimiter, async (req, res, next) => {
  let connexion;
  try {
    connexion = await pool.getConnection();
    await connexion.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    const jour = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="sunupilot-export-${jour}.json"`);
    res.setHeader('Cache-Control', 'no-store');
    await exporterCompte(connexion, req.user.id, async (morceau) => {
      if (res.destroyed) throw new Error('Téléchargement interrompu.');
      if (!res.write(morceau)) {
        // Un client trop lent ne doit pas retenir indéfiniment une connexion MySQL.
        await once(res, 'drain', { signal: AbortSignal.timeout(30_000) });
      }
    });
    res.end();
  } catch (err) {
    // Une fois le flux commencé, on coupe la connexion : un fichier tronqué ne doit pas
    // apparaître comme un téléchargement réussi.
    if (res.headersSent) res.destroy(err);
    else next(err);
  } finally {
    if (connexion) {
      await connexion.query('COMMIT').catch(() => {});
      connexion.release();
    }
  }
});

const clotureLimiter = rateLimit({
  ...createRateLimitStore('compte-cloture'),
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `user:${req.user.id}`,
  message: { error: 'Trop de tentatives. Réessayez dans une heure.' }
});

/**
 * @openapi
 * /compte/cloture:
 *   post:
 *     summary: Fermer le compte connecté (accès coupé, pièces comptables conservées).
 *     tags: [Compte]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [confirmation]
 *             properties:
 *               confirmation: { type: string, description: "Adresse email du compte." }
 *               password: { type: string, description: "Requis sauf pour un compte lié à Google." }
 *     responses:
 *       204: { description: "Compte fermé." }
 *       400: { description: "Confirmation incorrecte." }
 *       403: { description: "Mot de passe incorrect." }
 */
router.post('/cloture', requireAuth, clotureLimiter, async (req, res, next) => {
  let connexion;
  try {
    const { confirmation, password } = req.body || {};
    const [[compte]] = await pool.query('SELECT email, password_hash, google_id FROM users WHERE id = ?', [req.user.id]);
    if (String(confirmation || '').trim().toLowerCase() !== compte.email.toLowerCase()) {
      return res.status(400).json({ error: 'Saisissez l’adresse email du compte pour confirmer.' });
    }
    // Un compte Google n'a pas forcément de mot de passe connu de son propriétaire.
    if (!compte.google_id && !(await bcrypt.compare(String(password || ''), compte.password_hash))) {
      return res.status(403).json({ error: 'Mot de passe incorrect.' });
    }
    connexion = await pool.getConnection();
    await connexion.beginTransaction();
    await fermerCompte(connexion, Number(req.user.id), req);
    await connexion.commit();
    clearSessionCookie(res);
    res.status(204).end();
  } catch (err) {
    if (connexion) await connexion.rollback().catch(() => {});
    next(err);
  } finally {
    if (connexion) connexion.release();
  }
});

module.exports = router;
