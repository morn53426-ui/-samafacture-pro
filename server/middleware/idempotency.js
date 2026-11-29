'use strict';

const crypto = require('node:crypto');
const { pool } = require('../config/db');

// Une réservation « en_cours » plus ancienne que ce délai provient d'un processus interrompu :
// elle peut être reprise sans risque de doublon (la création n'a pas été confirmée).
const RESERVATION_STALE_SECONDS = 120;
// Les reçus ne servent qu'à rejouer une file hors ligne : 30 jours couvrent largement une longue absence.
const RECEIPT_RETENTION_DAYS = 30;

function hashRequest(req) {
  const payload = JSON.stringify({
    method: req.method,
    path: req.baseUrl + req.path,
    body: req.body === undefined ? null : req.body
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

/**
 * Rend une création (POST) idempotente lorsque le client envoie l'en-tête Idempotency-Key.
 * Sans en-tête, le comportement actuel est strictement inchangé.
 *
 * - même clé + même corps : la réponse d'origine est rejouée (en-tête Idempotent-Replay: true) ;
 * - même clé + corps différent : 409 IDEMPOTENCY_KEY_CONFLIT_REQUETE ;
 * - même clé encore en cours de traitement : 409 IDEMPOTENCY_EN_COURS (le client réessaiera) ;
 * - échec (statut hors 2xx) ou erreur serveur : la réservation est libérée pour permettre un nouvel essai.
 *
 * À placer après requireAuth/resolveTenant : req.tenantId doit être renseigné.
 */
function idempotentCreate(scope) {
  return async function idempotencyMiddleware(req, res, next) {
    const rawKey = req.get('Idempotency-Key');
    if (!rawKey || req.method !== 'POST') return next();

    const key = rawKey.trim();
    if (key.length < 8 || key.length > 100) {
      return res.status(400).json({ error: 'Idempotency-Key invalide (8 à 100 caractères).' });
    }

    const tenantId = req.tenantId;
    if (!tenantId) return next();
    const requestHash = hashRequest(req);

    try {
      // Nettoyage opportuniste et borné des anciens reçus.
      if (Math.random() < 0.01) {
        pool.query(
          'DELETE FROM idempotency_receipts WHERE created_at < (NOW() - INTERVAL ? DAY) LIMIT 200',
          [RECEIPT_RETENTION_DAYS]
        ).catch(() => {});
      }

      let reserved = false;
      for (let attempt = 0; attempt < 2 && !reserved; attempt++) {
        try {
          await pool.query(
            `INSERT INTO idempotency_receipts (user_id, scope, idempotency_key, request_hash)
             VALUES (?, ?, ?, ?)`,
            [tenantId, scope, key, requestHash]
          );
          reserved = true;
        } catch (err) {
          if (err?.code !== 'ER_DUP_ENTRY') throw err;
          const [rows] = await pool.query(
            `SELECT request_hash, statut, response_status, response_body,
                    TIMESTAMPDIFF(SECOND, created_at, NOW()) AS age_seconds
             FROM idempotency_receipts WHERE user_id = ? AND scope = ? AND idempotency_key = ?`,
            [tenantId, scope, key]
          );
          const receipt = rows[0];
          if (!receipt) continue; // supprimé entre-temps : on retente la réservation

          if (receipt.request_hash !== requestHash) {
            return res.status(409).json({
              error: 'Cette Idempotency-Key a déjà été utilisée avec des paramètres différents.',
              code: 'IDEMPOTENCY_KEY_CONFLIT_REQUETE'
            });
          }
          if (receipt.statut === 'terminee') {
            res.set('Idempotent-Replay', 'true');
            let body = {};
            try { body = JSON.parse(receipt.response_body || '{}'); } catch (_) { /* corps illisible */ }
            return res.status(receipt.response_status || 200).json(body);
          }
          if (Number(receipt.age_seconds) < RESERVATION_STALE_SECONDS) {
            return res.status(409).json({
              error: 'Cette opération est déjà en cours de traitement. Réessayez dans un instant.',
              code: 'IDEMPOTENCY_EN_COURS'
            });
          }
          // Réservation abandonnée : on la libère puis on retente une fois.
          await pool.query(
            `DELETE FROM idempotency_receipts
             WHERE user_id = ? AND scope = ? AND idempotency_key = ? AND statut = 'en_cours'`,
            [tenantId, scope, key]
          );
        }
      }
      if (!reserved) {
        return res.status(409).json({
          error: 'Cette opération est déjà en cours de traitement. Réessayez dans un instant.',
          code: 'IDEMPOTENCY_EN_COURS'
        });
      }
    } catch (err) {
      return next(err);
    }

    const release = () => pool.query(
      `DELETE FROM idempotency_receipts
       WHERE user_id = ? AND scope = ? AND idempotency_key = ? AND statut = 'en_cours'`,
      [tenantId, scope, key]
    ).catch(() => {});

    const originalJson = res.json.bind(res);
    let settled = false;
    res.json = (body) => {
      if (!settled) {
        settled = true;
        if (res.statusCode >= 200 && res.statusCode < 300) {
          pool.query(
            `UPDATE idempotency_receipts
             SET statut = 'terminee', response_status = ?, response_body = ?
             WHERE user_id = ? AND scope = ? AND idempotency_key = ?`,
            [res.statusCode, JSON.stringify(body === undefined ? {} : body), tenantId, scope, key]
          ).catch(() => release());
        } else {
          // Rejet (validation, droits…) : une nouvelle tentative corrigée doit rester possible.
          release();
        }
      }
      return originalJson(body);
    };
    // Connexion coupée avant la réponse : on NE libère PAS la réservation ici. Le traitement continue
    // côté serveur et peut très bien aboutir (création validée) : libérer maintenant permettrait au renvoi
    // de la file hors ligne de créer un doublon. res.json() finalise le reçu (terminee, ou libéré si échec) ;
    // si le traitement ne répond jamais, la réservation devient reprenable après RESERVATION_STALE_SECONDS.

    next();
  };
}

module.exports = { idempotentCreate };
