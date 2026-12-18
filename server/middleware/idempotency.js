'use strict';

const crypto = require('node:crypto');
const { pool } = require('../config/db');

const RESERVATION_STALE_SECONDS = 120;
// Le corps de réponse est purgé de façon opportuniste après 30 jours ; la clé reste conservée.
const RECEIPT_RETENTION_DAYS = 30;

function hashRequest(req) {
  const payload = JSON.stringify({
    method: req.method,
    path: req.baseUrl + req.path,
    body: req.body === undefined ? null : req.body
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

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

    let conn;
    let released = false;
    const release = () => {
      if (released || !conn) return;
      released = true;
      conn.release();
    };
    const afterCommitCallbacks = [];
    const rollback = async () => {
      if (!conn) return;
      try { await conn.rollback(); } finally { release(); }
    };

    try {
      conn = await pool.getConnection();
      await conn.beginTransaction();

      // Les routes produits et dépenses verrouillent déjà la ligne users avec FOR UPDATE.
      // Acquérir ce verrou AVANT l'INSERT du reçu respecte le même ordre que la création
      // métier : la vérification FK sur idempotency_receipts prend sinon un verrou partagé
      // sur users, pouvant former un cycle avec le verrou exclusif pris ensuite par la route.
      if (scope === 'produits' || scope === 'depenses') {
        await conn.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [tenantId]);
      }

      try {
        await conn.query(
          `INSERT INTO idempotency_receipts (user_id, scope, idempotency_key, request_hash)
           VALUES (?, ?, ?, ?)`,
          [tenantId, scope, key, requestHash]
        );
      } catch (err) {
        if (err?.code !== 'ER_DUP_ENTRY') throw err;

        // FOR UPDATE effectue une lecture courante après l'attente éventuelle sur
        // l'index unique : une transaction concurrente terminée est alors visible.
        const [rows] = await conn.query(
          `SELECT request_hash, statut, response_status, response_body,
                  TIMESTAMPDIFF(SECOND, created_at, NOW()) AS age_seconds
           FROM idempotency_receipts
           WHERE user_id = ? AND scope = ? AND idempotency_key = ?
           FOR UPDATE`,
          [tenantId, scope, key]
        );
        const receipt = rows[0];
        if (!receipt) {
          throw new Error('Reçu idempotence introuvable après conflit de clé unique.');
        }

        await rollback();

        if (receipt.request_hash !== requestHash) {
          return res.status(409).json({
            error: 'Cette Idempotency-Key a déjà été utilisée avec des paramètres différents.',
            code: 'IDEMPOTENCY_KEY_CONFLIT_REQUETE'
          });
        }

        if (receipt.statut === 'terminee') {
          if (!receipt.response_body) {
            return res.status(409).json({
              error: 'Cette opération a déjà été exécutée, mais sa réponse a expiré. Vérifiez l’historique avant toute nouvelle saisie.',
              code: 'IDEMPOTENCY_REPONSE_EXPIREE'
            });
          }
          res.set('Idempotent-Replay', 'true');
          let body;
          try { body = JSON.parse(receipt.response_body); } catch (_) {
            return res.status(409).json({
              error: 'Le reçu de cette opération est illisible. Vérifiez l’historique avant toute nouvelle saisie.',
              code: 'IDEMPOTENCY_REPONSE_ILLISIBLE'
            });
          }
          return res.status(receipt.response_status || 200).json(body);
        }

        if (Number(receipt.age_seconds) < RESERVATION_STALE_SECONDS) {
          return res.status(409).json({
            error: 'Cette opération est déjà en cours de traitement. Réessayez dans un instant.',
            code: 'IDEMPOTENCY_EN_COURS'
          });
        }

        // Un ancien reçu « en_cours » peut provenir de l'ancienne implémentation :
        // la création métier a peut-être déjà été validée dans une transaction séparée.
        // Il est donc interdit de le supprimer puis de rejouer aveuglément le POST.
        return res.status(409).json({
          error: 'L’état de cette opération ancienne est indéterminé. Vérifiez l’historique ou contactez le support avant de réessayer.',
          code: 'IDEMPOTENCY_ETAT_INDETERMINE'
        });
      }

      // La réservation et la création métier partagent désormais exactement la même
      // transaction MySQL. Un arrêt du worker avant la réponse annule automatiquement
      // les deux au moment où MySQL ferme la connexion.
      req.idempotencyConnection = conn;
      req.idempotencyAfterCommit = (callback) => {
        if (typeof callback === 'function') afterCommitCallbacks.push(callback);
      };
    } catch (err) {
      try { await rollback(); } catch (_) {}
      return next(err);
    }

    const originalJson = res.json.bind(res);
    let settled = false;
    res.json = (body) => {
      if (settled) return originalJson(body);
      settled = true;

      const status = res.statusCode;
      (async () => {
        try {
          if (status >= 200 && status < 300) {
            const responseBody = JSON.stringify(body === undefined ? {} : body);
            const [result] = await conn.query(
              `UPDATE idempotency_receipts
               SET statut = 'terminee', response_status = ?, response_body = ?
               WHERE user_id = ? AND scope = ? AND idempotency_key = ? AND statut = 'en_cours'`,
              [status, responseBody, tenantId, scope, key]
            );
            if (!result.affectedRows) {
              throw new Error('Impossible de finaliser le reçu idempotence dans la transaction métier.');
            }
            await conn.commit();
            for (const callback of afterCommitCallbacks) {
              try { callback(); } catch (callbackError) {
                console.error('Erreur après validation d’une création idempotente :', callbackError.message);
              }
            }

            // Purge opportuniste (1 % des créations réussies) : on efface les corps de réponse
            // de plus de 30 jours, potentiellement porteurs de données client. La clé et son
            // empreinte sont conservées pour interdire un doublon ; ce délai n'est pas une échéance stricte.
            if (Math.random() < 0.01) {
              pool.query(
                `UPDATE idempotency_receipts
                 SET response_body = NULL
                 WHERE statut = 'terminee'
                   AND response_body IS NOT NULL
                   AND created_at < (NOW() - INTERVAL ? DAY)
                 LIMIT 200`,
                [RECEIPT_RETENTION_DAYS]
              ).catch(() => {});
            }
          } else {
            await conn.rollback();
          }
          release();
          originalJson(body);
        } catch (err) {
          try { await conn.rollback(); } catch (_) {}
          release();
          // Le gestionnaire d'erreurs Express reçoit l'erreur avant que des en-têtes
          // soient envoyés. settled évite de tenter une seconde finalisation.
          next(err);
        }
      })();

      return res;
    };

    next();
  };
}

module.exports = { idempotentCreate };
