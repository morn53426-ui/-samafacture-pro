const crypto = require('crypto');

function waveConfigured(credentials = process.env) {
  return !!(credentials.WAVE_API_KEY && credentials.WAVE_SIGNING_SECRET);
}
function flutterwaveConfigured(credentials = process.env) {
  return !!(credentials.FLW_SECRET_KEY && credentials.FLW_WEBHOOK_HASH);
}
function orangeConfigured(credentials = process.env) {
  return !!(credentials.OM_CLIENT_ID && credentials.OM_CLIENT_SECRET && /^\d{6}$/.test(String(credentials.OM_MERCHANT_CODE || '')));
}
function paydunyaConfigured(credentials = process.env) {
  return !!(credentials.PAYDUNYA_MASTER_KEY && credentials.PAYDUNYA_PRIVATE_KEY && credentials.PAYDUNYA_TOKEN);
}

// ---------------------------------------------------------------------------
// Wave Checkout API — https://docs.wave.com/checkout
// ---------------------------------------------------------------------------

/** Crée une session de paiement Wave et renvoie l'URL de paiement à ouvrir. */
async function creerSessionWave({ amount, reference, successUrl, errorUrl, credentials = process.env }) {
  const res = await fetch('https://api.wave.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${credentials.WAVE_API_KEY}`,
      'Content-Type': 'application/json'
    },
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({
      amount: String(Math.round(amount)),
      currency: 'XOF',
      client_reference: reference,
      success_url: successUrl,
      error_url: errorUrl
    })
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    // Le statut HTTP reste exploitable même si le corps du refus n'est pas du JSON valide.
  }
  if (!res.ok) {
    const error = new Error(data?.message || "Impossible de créer la session de paiement Wave.");
    // Une réponse 4xx de validation/authentification confirme que Wave a rejeté
    // la requête. Un timeout, un 5xx ou un conflit restent ambigus : une session
    // peut avoir été créée malgré la perte de la réponse HTTP.
    error.providerRejected = res.status >= 400 && res.status < 500 &&
      ![408, 409, 425, 429].includes(res.status);
    error.providerStatus = res.status;
    throw error;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    const error = new Error('Réponse Wave invalide lors de la création de la session.');
    error.providerRejected = false;
    error.providerStatus = res.status;
    throw error;
  }
  return { checkoutUrl: data.wave_launch_url, sessionId: data.id };
}

/** Vérifie la signature d'un webhook Wave (header Wave-Signature: t=...,v1=...).
 *  Rejette également les timestamps de plus de 5 min dans le passé ou 30 s dans le futur,
 *  conformément à la fenêtre anti-rejeu documentée par Wave. */
function verifierSignatureWave(rawBody, signatureHeader, signingSecret = process.env.WAVE_SIGNING_SECRET) {
  // Sans secret configuré, createHmac lèverait une TypeError : le webhook public
  // répondait alors 500 au lieu de rejeter proprement (401). Même règle que PayDunya.
  if (!signingSecret || !signatureHeader) return false;
  // Wave peut inclure plusieurs valeurs v1 pendant une rotation de secret.
  // Conserver toutes les signatures au lieu d'écraser les clés dupliquées dans un objet.
  const parts = signatureHeader.split(',').reduce((acc, part) => {
    const separator = part.indexOf('=');
    if (separator === -1) return acc;
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (!Object.hasOwn(acc, key)) acc[key] = [];
    acc[key].push(value);
    return acc;
  }, Object.create(null));
  const timestamp = parts.t?.[0];
  const signatures = parts.v1 || [];
  if (!timestamp || signatures.length === 0 || !/^[0-9]+$/.test(timestamp)) return false;

  const expected = crypto
    .createHmac('sha256', signingSecret)
    .update(timestamp + rawBody)
    .digest('hex');
  const expectedBytes = Buffer.from(expected, 'hex');
  const valid = signatures.some(signature => {
    if (!/^[a-f0-9]{64}$/i.test(signature)) return false;
    const receivedBytes = Buffer.from(signature, 'hex');
    return receivedBytes.length === expectedBytes.length &&
      crypto.timingSafeEqual(expectedBytes, receivedBytes);
  });
  if (!valid) return false;

  const timestampSeconds = Number(timestamp);
  const tsMs = timestampSeconds * 1000;
  const nowMs = Date.now();
  if (!Number.isSafeInteger(timestampSeconds) ||
      !Number.isFinite(tsMs) ||
      tsMs < nowMs - 5 * 60 * 1000 ||
      tsMs > nowMs + 30 * 1000) {
    console.warn('⚠️  Webhook Wave avec un horodatage hors de la fenêtre autorisée — ignoré.');
    return false;
  }
  return true;
}

/** Consulte l'état d'une session Wave directement auprès de Wave (vérification de secours). */
async function consulterSessionWave(sessionId, credentials = process.env) {
  const res = await fetch(`https://api.wave.com/v1/checkout/sessions/${sessionId}`, {
    headers: { Authorization: `Bearer ${credentials.WAVE_API_KEY}` },
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) return null;
  return res.json();
}

/** Recherche une session par notre référence client pour récupérer une réponse Wave perdue. */
async function chercherSessionsWave(reference, credentials = process.env) {
  const url = new URL('https://api.wave.com/v1/checkout/sessions/search');
  url.searchParams.set('client_reference', String(reference));
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${credentials.WAVE_API_KEY}` },
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) return null;
  return res.json();
}

// ---------------------------------------------------------------------------
// Orange Money Sénégal en direct — https://developer.orange-sonatel.com (OM Merchant Payment)
// ---------------------------------------------------------------------------

const ORANGE_VALIDITE_SECONDES = 600;

function orangeBaseUrl(credentials = process.env) {
  return credentials.OM_MODE === 'live' ? 'https://api.orange-sonatel.com' : 'https://api.sandbox.orange-sonatel.com';
}

/** Jeton OAuth à courte durée de vie, demandé à chaque opération (pas de cache). */
async function jetonOrange(credentials) {
  const res = await fetch(`${orangeBaseUrl(credentials)}/oauth/v1/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: credentials.OM_CLIENT_ID,
      client_secret: credentials.OM_CLIENT_SECRET
    }).toString()
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.access_token) {
    const error = new Error('Authentification Orange Money refusée.');
    error.providerStatus = res.status;
    throw error;
  }
  return data.access_token;
}

/** Crée un QR code / lien de paiement Orange Money (usage unique). */
async function creerPaiementOrange({ amount, reference, successUrl, cancelUrl, callbackUrl, merchantName, credentials = process.env }) {
  let token;
  try {
    token = await jetonOrange(credentials);
  } catch (error) {
    error.providerRejected = true; // aucun paiement n'a pu être créé
    throw error;
  }
  const res = await fetch(`${orangeBaseUrl(credentials)}/api/eWallet/v4/qrcode`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Callback-Url': callbackUrl },
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({
      amount: { unit: 'XOF', value: Math.round(amount) },
      code: String(credentials.OM_MERCHANT_CODE),
      name: merchantName || 'Sunupilot',
      reference,
      metadata: { reference },
      callbackSuccessUrl: successUrl,
      callbackCancelUrl: cancelUrl,
      validity: ORANGE_VALIDITE_SECONDES
    })
  });
  const data = await res.json().catch(() => null);
  const link = data?.deepLinks?.MAXIT || data?.deepLinks?.OM || data?.shortLink || data?.deepLink;
  if (!res.ok || typeof link !== 'string' || !link.startsWith('https://')) {
    const error = new Error('Impossible de créer le paiement Orange Money.');
    error.providerRejected = res.status >= 400 && res.status < 500 &&
      ![408, 409, 425, 429].includes(res.status);
    error.providerStatus = res.status;
    throw error;
  }
  const qrCode = typeof data.qrCode === 'string' && /^[A-Za-z0-9+/=]+$/.test(data.qrCode) ? data.qrCode : null;
  return { checkoutUrl: link, providerRef: reference, qrCode };
}

/**
 * Relit auprès d'Orange la transaction réussie portant notre référence. Le rappel Orange n'est
 * pas signé : seule cette lecture permet de confirmer un paiement. Renvoie null sinon.
 */
async function chercherPaiementOrange(reference, credentials = process.env) {
  const token = await jetonOrange(credentials);
  const url = new URL(`${orangeBaseUrl(credentials)}/api/eWallet/v1/transactions`);
  url.searchParams.set('reference', String(reference));
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  const list = Array.isArray(data) ? data : data?.content;
  if (!Array.isArray(list)) return null;
  return list.find(t => t?.reference === reference && t.status === 'SUCCESS' && t.amount?.unit === 'XOF') || null;
}

// ---------------------------------------------------------------------------
// PayDunya — https://developers.paydunya.com (Orange Money, carte bancaire, Wave agrégé)
// ---------------------------------------------------------------------------

function paydunyaBaseUrl(credentials = process.env) {
  return credentials.PAYDUNYA_MODE === 'live'
    ? 'https://app.paydunya.com/api/v1'
    : 'https://app.paydunya.com/sandbox-api/v1';
}

function paydunyaHeaders(credentials = process.env) {
  return {
    'Content-Type': 'application/json',
    'PAYDUNYA-MASTER-KEY': credentials.PAYDUNYA_MASTER_KEY,
    'PAYDUNYA-PRIVATE-KEY': credentials.PAYDUNYA_PRIVATE_KEY,
    'PAYDUNYA-TOKEN': credentials.PAYDUNYA_TOKEN
  };
}

/** Crée une facture de paiement PayDunya et renvoie l'URL de paiement hébergée. */
async function creerFacturePaydunya({ amount, description, reference, storeName, returnUrl, cancelUrl, callbackUrl, channels, credentials = process.env }) {
  const res = await fetch(`${paydunyaBaseUrl(credentials)}/checkout-invoice/create`, {
    method: 'POST',
    headers: paydunyaHeaders(credentials),
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({
      invoice: {
        total_amount: Math.round(amount),
        description,
        ...(Array.isArray(channels) && channels.length ? { channels } : {})
      },
      store: { name: storeName || 'SamaFacture Pro' },
      custom_data: { reference },
      actions: {
        return_url: returnUrl,
        cancel_url: cancelUrl,
        callback_url: callbackUrl
      }
    })
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    // Ne pas perdre la classification d'un 4xx explicite sur un corps illisible.
  }
  if (!res.ok || data?.response_code !== '00') {
    const error = new Error(data?.response_text || data?.description || 'Impossible de créer la facture PayDunya.');
    // Un 5xx HTTP reste ambigu : le provider peut avoir créé la facture avant
    // que la réponse soit perdue. Un rejet applicatif reçu en 2xx, ou un 4xx
    // non transitoire, est au contraire une réponse explicite de refus.
    const responseCode = String(data?.response_code ?? '').trim();
    error.providerRejected = (res.ok && responseCode !== '' && responseCode !== '00') ||
      (res.status >= 400 && res.status < 500 && ![408, 409, 425, 429].includes(res.status));
    error.providerStatus = res.status;
    throw error;
  }
  return { checkoutUrl: data.response_text, token: data.token };
}

/** Vérifie que la notification IPN vient bien de PayDunya (hash SHA-512 de la clé maître). */
function verifierHashPaydunya(hash, masterKey = process.env.PAYDUNYA_MASTER_KEY) {
  if (!hash || !masterKey) return false;
  const expected = crypto.createHash('sha512').update(masterKey).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(hash));
  } catch {
    return false;
  }
}

/**
 * Confirme le statut réel d'une facture PayDunya directement auprès de PayDunya (API
 * "confirm"), plutôt que de faire confiance au contenu de la notification IPN.
 *
 * Important : contrairement à Wave (signature HMAC calculée sur le corps de la requête),
 * le "hash" envoyé par PayDunya dans son IPN est TOUJOURS le même (sha512 de la clé maître
 * du compte marchand) — il prouve seulement que l'appelant connaît cette clé, mais ne signe
 * pas le contenu (montant, référence, statut) de la notification. Un attaquant qui a
 * intercepté une seule notification légitime (ou effectué un vrai paiement d'un centime)
 * connaît ce hash pour toujours et pourrait forger une notification "complétée" pour
 * n'importe quelle référence/montant. On ne crédite donc jamais un paiement sur la seule
 * foi de l'IPN : on interroge PayDunya pour obtenir le statut authentique avant de confirmer.
 */
async function confirmerFacturePaydunya(token, credentials = process.env) {
  const res = await fetch(`${paydunyaBaseUrl(credentials)}/checkout-invoice/confirm/${encodeURIComponent(token)}`, {
    headers: paydunyaHeaders(credentials),
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) return null;
  return res.json();
}

// ---------------------------------------------------------------------------
// Flutterwave (carte bancaire) — https://developer.flutterwave.com/docs/flutterwave-standard
// Le mode sandbox est déterminé par la clé (FLWSECK_TEST-...) : même API, clés de test.
// ---------------------------------------------------------------------------

const FLUTTERWAVE_BASE_URL = 'https://api.flutterwave.com/v3';

/** « test » si la clé secrète est une clé de test Flutterwave, sinon « live ». */
function flutterwaveMode(credentials = process.env) {
  return /^FLWSECK_TEST/i.test(String(credentials.FLW_SECRET_KEY || '')) ? 'test' : 'live';
}

function flutterwaveHeaders(credentials = process.env) {
  return {
    Authorization: `Bearer ${credentials.FLW_SECRET_KEY}`,
    'Content-Type': 'application/json'
  };
}

/** Crée un lien de paiement par carte (Flutterwave Standard). tx_ref = notre référence interne. */
async function creerPaiementFlutterwave({ amount, currency = 'XOF', reference, description, title, customerEmail, customerName, redirectUrl, credentials = process.env }) {
  const res = await fetch(`${FLUTTERWAVE_BASE_URL}/payments`, {
    method: 'POST',
    headers: flutterwaveHeaders(credentials),
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({
      tx_ref: reference,
      amount: Math.round(amount),
      currency,
      redirect_url: redirectUrl,
      payment_options: 'card',
      customer: { email: customerEmail, name: customerName || 'Client' },
      customizations: { title: title || 'Paiement de facture', description: description || 'Paiement de facture' }
    })
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    // Le statut HTTP reste exploitable même si le corps n'est pas du JSON valide.
  }
  if (!res.ok || data?.status !== 'success') {
    const error = new Error(data?.message || 'Impossible de créer le paiement par carte Flutterwave.');
    // Même règle que Wave : seul un rejet 4xx explicite libère la réservation.
    error.providerRejected = res.status >= 400 && res.status < 500 &&
      ![408, 409, 425, 429].includes(res.status);
    error.providerStatus = res.status;
    throw error;
  }
  const link = data?.data?.link;
  if (typeof link !== 'string' || !link.startsWith('https://')) {
    const error = new Error('Réponse Flutterwave invalide lors de la création du paiement.');
    error.providerRejected = false;
    error.providerStatus = res.status;
    throw error;
  }
  return { checkoutUrl: link, providerRef: reference };
}

/** Vérifie l'en-tête « verif-hash » du webhook : égal au hash secret saisi dans le tableau de bord Flutterwave. */
function verifierHashFlutterwave(headerValue, secretHash = process.env.FLW_WEBHOOK_HASH) {
  if (!headerValue || !secretHash) return false;
  const digest = value => crypto.createHash('sha256').update(String(value)).digest();
  return crypto.timingSafeEqual(digest(headerValue), digest(secretHash));
}

/**
 * Interroge Flutterwave pour confirmer une transaction par notre tx_ref.
 * Renvoie { found: false } si aucune transaction n'existe encore, null si l'état est indéterminé.
 */
async function verifierTransactionFlutterwave(reference, credentials = process.env) {
  const url = new URL(`${FLUTTERWAVE_BASE_URL}/transactions/verify_by_reference`);
  url.searchParams.set('tx_ref', String(reference));
  const res = await fetch(url, {
    headers: flutterwaveHeaders(credentials),
    signal: AbortSignal.timeout(15000)
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    return null;
  }
  if (res.status === 404 || (data?.status === 'error' && /no transaction/i.test(String(data?.message || '')))) {
    return { found: false };
  }
  if (!res.ok || data?.status !== 'success' || !data.data || typeof data.data !== 'object') return null;
  return { found: true, ...data.data };
}

module.exports = {
  waveConfigured, paydunyaConfigured, flutterwaveConfigured,
  orangeConfigured, creerPaiementOrange, chercherPaiementOrange, ORANGE_VALIDITE_SECONDES,
  creerSessionWave, verifierSignatureWave, consulterSessionWave, chercherSessionsWave,
  creerFacturePaydunya, verifierHashPaydunya, confirmerFacturePaydunya,
  flutterwaveMode, creerPaiementFlutterwave, verifierHashFlutterwave, verifierTransactionFlutterwave
};
