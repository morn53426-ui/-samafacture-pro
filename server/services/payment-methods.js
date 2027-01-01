'use strict';

// Source unique des moyens de paiement SaaS : identifiants administrables, prestataire
// associé et interrupteur administrateur (désactivé tant qu'il n'a pas été activé).
const { pool } = require('../config/db');
const { waveConfigured, orangeConfigured, flutterwaveConfigured } = require('../config/payments');

const METHODS = Object.freeze({
  wave: { provider: 'wave', configured: waveConfigured },
  orange_money: { provider: 'orange_money', configured: orangeConfigured },
  carte: { provider: 'flutterwave', configured: flutterwaveConfigured }
});

async function adminEnabledMethods(conn = pool) {
  const [rows] = await conn.query(
    "SELECT setting_key, setting_value FROM sunupilot_admin_settings WHERE setting_key LIKE 'payment:%'"
  );
  const enabled = new Set();
  for (const row of rows) {
    let value = row.setting_value;
    if (typeof value === 'string') { try { value = JSON.parse(value); } catch (_) { value = null; } }
    if (value?.enabled === true) enabled.add(row.setting_key.slice('payment:'.length));
  }
  return enabled;
}

/** Disponibilité réelle d'un nouveau paiement : clés du prestataire ET activation administrateur. */
async function availableMethods(conn = pool) {
  const enabled = await adminEnabledMethods(conn);
  return Object.fromEntries(Object.entries(METHODS).map(
    ([method, m]) => [method, Boolean(m.configured()) && enabled.has(method)]
  ));
}

module.exports = { METHODS, adminEnabledMethods, availableMethods };
