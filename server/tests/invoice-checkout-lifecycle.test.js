'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {
  creerSessionWave,
  chercherSessionsWave,
  creerFacturePaydunya,
  verifierSignatureWave
} = require('../config/payments');
const {
  confirmedTerminalCheckoutStatus
} = require('../services/invoice-checkout-lifecycle');

async function withFetchStub(handler, callback) {
  const originalFetch = global.fetch;
  global.fetch = handler;
  try {
    return await callback();
  } finally {
    global.fetch = originalFetch;
  }
}

test('Wave : valide la rotation multi-signatures et la fenêtre temporelle documentée', () => {
  const signingSecret = 'wave-signing-secret-rotation-test';
  const rawBody = '{"id":"EV_ROTATION_TEST","type":"checkout.session.completed"}';
  const sign = timestamp => crypto.createHmac('sha256', signingSecret)
    .update(timestamp + rawBody)
    .digest('hex');

  const currentTimestamp = String(Math.floor(Date.now() / 1000));
  const validSignature = sign(currentTimestamp);
  const rotatedHeader = 't=' + currentTimestamp + ',v1=' + validSignature + ',v1=' + '0'.repeat(64);

  assert.equal(verifierSignatureWave(rawBody, rotatedHeader, signingSecret), true);
  assert.equal(
    verifierSignatureWave(
      rawBody,
      't=' + currentTimestamp + ',constructor=ignored,__proto__=ignored,v1=' + validSignature,
      signingSecret
    ),
    true,
    'les noms de champs hérités de Object ne doivent pas perturber le parseur'
  );
  assert.equal(
    verifierSignatureWave(rawBody, 't=' + currentTimestamp + ',v1=' + '0'.repeat(64), signingSecret),
    false
  );

  const futureTimestamp = String(Math.floor(Date.now() / 1000) + 31);
  assert.equal(
    verifierSignatureWave(rawBody, 't=' + futureTimestamp + ',v1=' + sign(futureTimestamp), signingSecret),
    false,
    'un horodatage à plus de 30 secondes dans le futur doit être rejeté'
  );

  const expiredTimestamp = String(Math.floor(Date.now() / 1000) - 301);
  assert.equal(
    verifierSignatureWave(rawBody, 't=' + expiredTimestamp + ',v1=' + sign(expiredTimestamp), signingSecret),
    false,
    'un horodatage de plus de cinq minutes dans le passé doit être rejeté'
  );
});

test('Wave : un rejet HTTP 4xx explicite est distingué d’une réponse ambiguë', async () => {
  await withFetchStub(async () => ({
    ok: false,
    status: 400,
    json: async () => ({ message: 'Invalid checkout request' })
  }), async () => {
    await assert.rejects(
      creerSessionWave({
        amount: 1000,
        reference: 'wave-reference-test',
        successUrl: 'https://staging.invalid/success',
        errorUrl: 'https://staging.invalid/error',
        credentials: { WAVE_API_KEY: 'test-key' }
      }),
      error => error.providerRejected === true && error.providerStatus === 400
    );
  });

  await withFetchStub(async () => ({
    ok: false,
    status: 503,
    json: async () => ({ message: 'Temporary provider failure' })
  }), async () => {
    await assert.rejects(
      creerSessionWave({
        amount: 1000,
        reference: 'wave-reference-test',
        successUrl: 'https://staging.invalid/success',
        errorUrl: 'https://staging.invalid/error',
        credentials: { WAVE_API_KEY: 'test-key' }
      }),
      error => error.providerRejected !== true && error.providerStatus === 503
    );
  });
});

test('Wave : une recherche de réconciliation utilise client_reference et ne fait aucun appel réel', async () => {
  let requestedUrl;
  await withFetchStub(async url => {
    requestedUrl = String(url);
    return {
      ok: true,
      json: async () => ({ result: [{ id: 'cos-test', client_reference: 'local-reference' }] })
    };
  }, async () => {
    const result = await chercherSessionsWave('local-reference', { WAVE_API_KEY: 'test-key' });
    assert.equal(result.result.length, 1);
  });

  const parsed = new URL(requestedUrl);
  assert.equal(parsed.pathname, '/v1/checkout/sessions/search');
  assert.equal(parsed.searchParams.get('client_reference'), 'local-reference');
});

test('PayDunya : une réponse fonctionnelle négative est reconnue comme rejet explicite', async () => {
  await withFetchStub(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ response_code: '01', response_text: 'Invalid merchant configuration' })
  }), async () => {
    await assert.rejects(
      creerFacturePaydunya({
        amount: 1000,
        description: 'Facture test',
        reference: 'paydunya-reference-test',
        storeName: 'SamaFacture test',
        returnUrl: 'https://staging.invalid/return',
        cancelUrl: 'https://staging.invalid/cancel',
        callbackUrl: 'https://staging.invalid/api/payment-webhooks/paydunya',
        credentials: {
          PAYDUNYA_MODE: 'test',
          PAYDUNYA_MASTER_KEY: 'master-test',
          PAYDUNYA_PRIVATE_KEY: 'private-test',
          PAYDUNYA_TOKEN: 'token-test'
        }
      }),
      error => error.providerRejected === true
    );
  });

  await withFetchStub(async () => ({
    ok: false,
    status: 503,
    json: async () => ({ response_code: '01', response_text: 'Temporary provider failure' })
  }), async () => {
    await assert.rejects(
      creerFacturePaydunya({
        amount: 1000,
        description: 'Facture test',
        reference: 'paydunya-reference-test',
        storeName: 'SamaFacture test',
        returnUrl: 'https://staging.invalid/return',
        cancelUrl: 'https://staging.invalid/cancel',
        callbackUrl: 'https://staging.invalid/api/payment-webhooks/paydunya',
        credentials: {
          PAYDUNYA_MODE: 'test',
          PAYDUNYA_MASTER_KEY: 'master-test',
          PAYDUNYA_PRIVATE_KEY: 'private-test',
          PAYDUNYA_TOKEN: 'token-test'
        }
      }),
      error => error.providerRejected !== true && error.providerStatus === 503
    );
  });
  await withFetchStub(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ response_text: 'Unexpected gateway response without a response code' })
  }), async () => {
    await assert.rejects(
      creerFacturePaydunya({
        amount: 1000,
        description: 'Facture test',
        reference: 'paydunya-ambiguous-reference-test',
        storeName: 'SamaFacture test',
        returnUrl: 'https://staging.invalid/return',
        cancelUrl: 'https://staging.invalid/cancel',
        callbackUrl: 'https://staging.invalid/api/payment-webhooks/paydunya',
        credentials: {
          PAYDUNYA_MODE: 'test',
          PAYDUNYA_MASTER_KEY: 'master-test',
          PAYDUNYA_PRIVATE_KEY: 'private-test',
          PAYDUNYA_TOKEN: 'token-test'
        }
      }),
      error => error.providerRejected !== true && error.providerStatus === 200
    );
  });
});

test('seul un état terminal confirmé par le prestataire libère un checkout', () => {
  assert.equal(
    confirmedTerminalCheckoutStatus('wave', { checkout_status: 'expired', payment_status: 'cancelled' }),
    'expiree'
  );
  assert.equal(
    confirmedTerminalCheckoutStatus('wave', { checkout_status: 'failed', payment_status: 'failed' }),
    null,
    'un échec de tentative Wave peut être suivi d’une nouvelle tentative'
  );
  assert.equal(
    confirmedTerminalCheckoutStatus('wave', { checkout_status: 'complete', payment_status: 'succeeded' }),
    null
  );
  assert.equal(confirmedTerminalCheckoutStatus('paydunya', { status: 'cancelled' }), 'expiree');
  assert.equal(confirmedTerminalCheckoutStatus('paydunya', { status: 'canceled' }), 'expiree');
  assert.equal(confirmedTerminalCheckoutStatus('paydunya', { status: 'failed' }), 'expiree');
  assert.equal(confirmedTerminalCheckoutStatus('paydunya', { status: 'pending' }), null);
});
