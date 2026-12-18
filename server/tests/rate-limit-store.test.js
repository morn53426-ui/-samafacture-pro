'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createRateLimitStore } = require('../config/rate-limit-store');

describe('store des limiteurs de débit', () => {
  test('sans REDIS_URL, retourne un objet vide (store mémoire conservé)', () => {
    const previous = process.env.REDIS_URL;
    delete process.env.REDIS_URL;
    try {
      assert.deepEqual(createRateLimitStore('test'), {});
    } finally {
      if (previous === undefined) delete process.env.REDIS_URL;
      else process.env.REDIS_URL = previous;
    }
  });

  // Le chemin Redis est couvert par la CI (service Redis) : construire un
  // RedisStore déclenche immédiatement le chargement des scripts Lua, donc un
  // test unitaire avec une fausse URL tenterait de se connecter indéfiniment.
});
