const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  creerSessionWave,
  consulterSessionWave,
  creerFacturePaydunya,
  confirmerFacturePaydunya
} = require('../config/payments');

test('tous les appels sortants Wave et PayDunya portent un délai maximal', async () => {
  const originalFetch = global.fetch;
  const observed = [];
  global.fetch = async (url, options = {}) => {
    observed.push({ url: String(url), signal: options.signal });
    let payload = {};
    if (String(url).includes('/checkout/sessions') && options.method === 'POST') {
      payload = { wave_launch_url: 'https://wave.test/checkout', id: 'wave-session-test' };
    } else if (String(url).includes('/checkout-invoice/create')) {
      payload = { response_code: '00', response_text: 'https://paydunya.test/checkout', token: 'paydunya-token-test' };
    } else {
      payload = { status: 'completed' };
    }
    return { ok: true, json: async () => payload };
  };

  try {
    await creerSessionWave({
      amount: 100,
      reference: 'test-wave',
      successUrl: 'https://example.test/success',
      errorUrl: 'https://example.test/error',
      credentials: { WAVE_API_KEY: 'test-key' }
    });
    await consulterSessionWave('wave-session-test', { WAVE_API_KEY: 'test-key' });
    await creerFacturePaydunya({
      amount: 100,
      description: 'Test',
      reference: 'test-paydunya',
      returnUrl: 'https://example.test/success',
      cancelUrl: 'https://example.test/cancel',
      callbackUrl: 'https://example.test/callback',
      credentials: {
        PAYDUNYA_MODE: 'test',
        PAYDUNYA_MASTER_KEY: 'master',
        PAYDUNYA_PRIVATE_KEY: 'private',
        PAYDUNYA_TOKEN: 'token'
      }
    });
    await confirmerFacturePaydunya('paydunya-token-test', {
      PAYDUNYA_MODE: 'test',
      PAYDUNYA_MASTER_KEY: 'master',
      PAYDUNYA_PRIVATE_KEY: 'private',
      PAYDUNYA_TOKEN: 'token'
    });

    assert.equal(observed.length, 4, 'les quatre appels prestataires doivent être observés');
    for (const call of observed) {
      assert.ok(call.signal instanceof AbortSignal, call.url + ' doit porter un AbortSignal');
      assert.equal(call.signal.aborted, false, call.url + ' ne doit pas être déjà expiré');
    }
  } finally {
    global.fetch = originalFetch;
  }
});


test('Wave distingue les refus définitifs des statuts transitoires et des timeouts', async () => {
  const originalFetch = global.fetch;
  const input = {
    amount: 100,
    reference: 'test-wave-rejection-classification',
    successUrl: 'https://example.test/success',
    errorUrl: 'https://example.test/error',
    credentials: { WAVE_API_KEY: 'test-key' }
  };

  const cases = [
    { status: 401, expectedRejected: true },
    { status: 401, invalidJson: true, expectedRejected: true },
    { status: 403, invalidJson: true, expectedRejected: true },
    { status: 408, expectedRejected: false },
    { status: 409, expectedRejected: false },
    { status: 425, expectedRejected: false },
    { status: 429, expectedRejected: false },
    { status: 503, expectedRejected: false },
    { status: 503, invalidJson: true, expectedRejected: false }
  ];

  try {
    for (const scenario of cases) {
      global.fetch = async () => ({
        ok: false,
        status: scenario.status,
        json: async () => {
          if (scenario.invalidJson) throw new SyntaxError('Réponse Wave non JSON simulée');
          return { message: 'Réponse Wave simulée' };
        }
      });

      await assert.rejects(
        creerSessionWave(input),
        error => error.providerRejected === scenario.expectedRejected &&
          error.providerStatus === scenario.status,
        'Wave HTTP ' + scenario.status + ' doit être classé correctement'
      );
    }

    global.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => { throw new SyntaxError('Réponse Wave non JSON simulée'); }
    });
    await assert.rejects(
      creerSessionWave(input),
      error => error.providerRejected === false && error.providerStatus === 200,
      'un corps Wave illisible en HTTP 200 reste ambigu'
    );

    global.fetch = async () => {
      const timeout = new Error('Timeout simulé');
      timeout.name = 'TimeoutError';
      throw timeout;
    };
    await assert.rejects(
      creerSessionWave(input),
      error => error.providerRejected !== true && error.providerStatus === undefined,
      'un timeout réseau ne prouve pas un rejet du prestataire'
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test('PayDunya distingue le refus métier définitif des réponses HTTP ambiguës', async () => {
  const originalFetch = global.fetch;
  const input = {
    amount: 100,
    description: 'Test de classification',
    reference: 'test-paydunya-rejection-classification',
    returnUrl: 'https://example.test/success',
    cancelUrl: 'https://example.test/cancel',
    callbackUrl: 'https://example.test/callback',
    credentials: {
      PAYDUNYA_MODE: 'test',
      PAYDUNYA_MASTER_KEY: 'master',
      PAYDUNYA_PRIVATE_KEY: 'private',
      PAYDUNYA_TOKEN: 'token'
    }
  };

  const cases = [
    { ok: true, status: 200, payload: { response_code: '14', response_text: 'Refus métier' }, expectedRejected: true },
    { ok: false, status: 401, payload: { response_text: 'Identifiants refusés' }, expectedRejected: true },
    { ok: false, status: 401, payload: null, invalidJson: true, expectedRejected: true },
    { ok: false, status: 403, payload: null, invalidJson: true, expectedRejected: true },
    { ok: false, status: 408, payload: { response_text: 'Timeout HTTP' }, expectedRejected: false },
    { ok: false, status: 409, payload: { response_text: 'Conflit temporaire' }, expectedRejected: false },
    { ok: false, status: 425, payload: { response_text: 'Trop tôt' }, expectedRejected: false },
    { ok: false, status: 429, payload: { response_text: 'Limite de débit' }, expectedRejected: false },
    { ok: false, status: 503, payload: { response_text: 'Service indisponible' }, expectedRejected: false },
    { ok: false, status: 503, payload: null, invalidJson: true, expectedRejected: false },
    { ok: true, status: 200, payload: { response_text: 'Réponse sans code' }, expectedRejected: false },
    { ok: true, status: 200, payload: null, invalidJson: true, expectedRejected: false }
  ];

  try {
    for (const scenario of cases) {
      global.fetch = async () => ({
        ok: scenario.ok,
        status: scenario.status,
        json: async () => {
          if (scenario.invalidJson) throw new SyntaxError('Réponse PayDunya non JSON simulée');
          return scenario.payload;
        }
      });

      await assert.rejects(
        creerFacturePaydunya(input),
        error => error.providerRejected === scenario.expectedRejected &&
          error.providerStatus === scenario.status,
        'PayDunya (' + scenario.status + ', code ' +
          String(scenario.payload?.response_code || 'absent') + ') doit être classé correctement'
      );
    }

    global.fetch = async () => {
      const timeout = new Error('Timeout simulé');
      timeout.name = 'TimeoutError';
      throw timeout;
    };
    await assert.rejects(
      creerFacturePaydunya(input),
      error => error.providerRejected !== true && error.providerStatus === undefined,
      'un timeout réseau ne prouve pas un rejet PayDunya'
    );
  } finally {
    global.fetch = originalFetch;
  }
});
