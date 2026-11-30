'use strict';

// Test unitaire pur du garde-fou essai expiré côté Socket.IO : aucune base de
// données réelle, le query est remplacé par un double contrôlable.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { appliquerExpirationEssai } = require('../realtime');

describe('Socket.IO — bascule essai expiré', () => {
  test('un essai échu repasse le socket en plan gratuit et met à jour la base', async () => {
    const calls = [];
    const account = await appliquerExpirationEssai(
      { plan: 'pro', trial_plan: 'pro', trial_status: 'trialing', trial_expired: 1 },
      12,
      async (sql, params) => { calls.push({ sql, params }); return []; }
    );

    assert.equal(account.plan, 'gratuit');
    assert.equal(account.trial_status, 'expired');
    assert.equal(calls.length, 1);
    assert.match(calls[0].sql, /SET plan = 'gratuit', trial_status = 'expired'/);
    assert.match(calls[0].sql, /trial_status = 'trialing'/);
    assert.deepEqual(calls[0].params, [12]);
  });

  test('un essai actif ne déclenche aucune écriture', async () => {
    let called = false;
    const account = await appliquerExpirationEssai(
      { plan: 'pro', trial_status: 'trialing', trial_expired: 0 },
      12,
      async () => { called = true; return []; }
    );

    assert.equal(account.plan, 'pro');
    assert.equal(called, false);
  });
});
