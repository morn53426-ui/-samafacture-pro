'use strict';

const { getRedisClient, ensureRedisConnected, isRedisConfigured } = require('./redis');

const STORE_TIMEOUT_MS = 500;

/** Borne une promesse Redis pour ne jamais bloquer une requête HTTP. */
function withTimeout(promise, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), STORE_TIMEOUT_MS);
    if (typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Construit le store partagé des limiteurs de débit.
 *
 * Sans REDIS_URL (développement, tests, petite installation mono-processus),
 * on retourne un objet vide : express-rate-limit utilise alors son store
 * mémoire, exactement comme avant. Avec Redis, tous les workers du cluster
 * partagent le même compteur — indispensable pour que 10 tentatives de
 * connexion restent 10 au total et non 10 par worker.
 *
 * `passOnStoreError: true` est volontairement activé par les appelants : si
 * Redis tombe, l'authentification reste disponible (fail-open) plutôt que de
 * renvoyer une erreur 500 à tous les utilisateurs. Une alerte est journalisée
 * par le client Redis (voir config/redis.js).
 */
function createRateLimitStore(prefix) {
  if (!isRedisConfigured()) return {};
  try {
    const { RedisStore } = require('rate-limit-redis');
    // Redis est un accélérateur, pas une dépendance dure : si la connexion
    // traîne (panne, réseau partitionné), on échoue vite pour que
    // `passOnStoreError` laisse passer la requête au lieu de bloquer la
    // connexion des utilisateurs pendant que node-redis retente sans fin.
    const store = new RedisStore({
      prefix: `rl:${prefix}:`,
      sendCommand: (...args) => withTimeout(
        ensureRedisConnected().then(() => getRedisClient().sendCommand(args)),
        'Redis indisponible pour la limitation de débit'
      )
    });
    // Le constructeur lance deux chargements de scripts sans les attendre :
    // sans ce catch, un Redis injoignable produirait un rejet non géré.
    for (const pending of [store.incrementScriptSha, store.getScriptSha]) {
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    }
    return { store };
  } catch (err) {
    console.warn('⚠️ rate-limit-redis indisponible : limitation locale utilisée.', err.message);
    return {};
  }
}

module.exports = { createRateLimitStore };
