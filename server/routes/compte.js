const express = require('express');
const { once } = require('node:events');
const rateLimit = require('express-rate-limit');

const { pool } = require('../config/db');
const { createRateLimitStore } = require('../config/rate-limit-store');
const { requireAuth } = require('../middleware/auth');
const { exporterCompte } = require('../services/account-export');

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

module.exports = router;
