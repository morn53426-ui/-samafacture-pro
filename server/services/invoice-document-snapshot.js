const SNAPSHOT_VERSION = 1;

const INVOICE_FIELDS = [
  'numero', 'type', 'date_emission', 'date_echeance', 'date_validite',
  'objet', 'reference_externe', 'conditions_reglement', 'devise', 'statut',
  'remise', 'frais_livraison', 'mode_paiement', 'commentaires',
  'sous_total', 'total_tva', 'total', 'montant_paye'
];
const ISSUER_FIELDS = [
  'nom', 'entreprise_nom', 'entreprise_logo', 'entreprise_adresse',
  'entreprise_telephone', 'entreprise_email', 'entreprise_ninea',
  'entreprise_rccm', 'entreprise_site_web', 'entreprise_banque',
  'entreprise_rib', 'entreprise_conditions_reglement',
  'entreprise_mentions_legales', 'signature_default', 'cachet_entreprise', 'facture_template',
  'facture_personnalisation', 'pays_code', 'devise', 'locale', 'langue',
  'format_date', 'fuseau_horaire'
];
const CLIENT_FIELDS = ['nom', 'email', 'telephone', 'whatsapp', 'adresse'];
const LINE_FIELDS = ['designation', 'quantite', 'prix_unitaire', 'tva', 'total_ligne'];

function pick(source, fields) {
  const result = {};
  for (const field of fields) {
    const value = source && source[field] !== undefined ? source[field] : null;
    result[field] = Buffer.isBuffer(value) ? value.toString('utf8') : value;
  }
  return result;
}

function parseOptionalJson(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch (_) {
    return null;
  }
}

function buildDocumentSnapshot({ invoice, issuer, client, lines, capturedAt = new Date().toISOString() }) {
  if (!invoice || !issuer || !client || !Array.isArray(lines)) {
    throw new TypeError('Les données de facture, émetteur, client et lignes sont obligatoires.');
  }
  const issuerSnapshot = pick(issuer, ISSUER_FIELDS);
  issuerSnapshot.facture_personnalisation = parseOptionalJson(issuerSnapshot.facture_personnalisation);
  return {
    version: SNAPSHOT_VERSION,
    captured_at: String(capturedAt),
    issuer: issuerSnapshot,
    client: pick(client, CLIENT_FIELDS),
    document: pick(invoice, INVOICE_FIELDS),
    lines: lines.map(line => pick(line, LINE_FIELDS))
  };
}

function parseDocumentSnapshot(value) {
  const parsed = parseOptionalJson(value);
  if (!parsed || parsed.version !== SNAPSHOT_VERSION ||
      !parsed.issuer || typeof parsed.issuer !== 'object' ||
      !parsed.client || typeof parsed.client !== 'object' ||
      !parsed.document || typeof parsed.document !== 'object' ||
      !Array.isArray(parsed.lines)) return null;
  return parsed;
}

function applyDocumentSnapshot(invoice, snapshot) {
  const valid = parseDocumentSnapshot(snapshot);
  if (!invoice || !valid) return { facture: invoice, issuer: null, lignes: null };
  const liveStatus = invoice.statut;
  const livePaid = invoice.montant_paye;
  const facture = {
    ...invoice,
    ...valid.document,
    statut: liveStatus,
    montant_paye: livePaid,
    client_nom: valid.client.nom,
    client_email: valid.client.email,
    client_telephone: valid.client.telephone,
    // Les coordonnées de contact ne s'impriment pas : le partage doit viser le
    // numéro actuel du client (client_whatsapp reste donc vivant).
    contact_telephone: invoice.client_telephone,
    client_adresse: valid.client.adresse,
    client_pays_code: valid.issuer.pays_code,
    entreprise_nom: valid.issuer.entreprise_nom,
    user_nom: valid.issuer.nom,
    entreprise_adresse: valid.issuer.entreprise_adresse,
    entreprise_telephone: valid.issuer.entreprise_telephone,
    entreprise_email: valid.issuer.entreprise_email,
    entreprise_logo: valid.issuer.entreprise_logo,
    entreprise_ninea: valid.issuer.entreprise_ninea,
    entreprise_rccm: valid.issuer.entreprise_rccm,
    entreprise_site_web: valid.issuer.entreprise_site_web,
    entreprise_banque: valid.issuer.entreprise_banque,
    entreprise_rib: valid.issuer.entreprise_rib,
    entreprise_conditions_reglement: valid.issuer.entreprise_conditions_reglement,
    entreprise_mentions_legales: valid.issuer.entreprise_mentions_legales,
    signature_default: valid.issuer.signature_default,
    // Un instantané antérieur au cachet ne doit pas en recevoir un après coup.
    cachet_entreprise: valid.issuer.cachet_entreprise ?? null,
    facture_template: valid.issuer.facture_template,
    facture_personnalisation: valid.issuer.facture_personnalisation
  };
  return {
    facture,
    issuer: { ...valid.issuer, cachet_entreprise: valid.issuer.cachet_entreprise ?? null },
    lignes: valid.lines.map(line => ({ ...line })),
    snapshot_captured_at: valid.captured_at
  };
}

async function loadInvoiceDocumentSnapshot(executor, userId, invoiceId) {
  const [rows] = await executor.query(
    'SELECT snapshot_json FROM facture_document_snapshots WHERE facture_id = ? AND user_id = ? LIMIT 1',
    [invoiceId, userId]
  );
  return parseDocumentSnapshot(rows[0]?.snapshot_json);
}

/**
 * À appeler dans la transaction de création/émission du document.
 * Les anciennes pièces sans instantané ne sont jamais rétro-remplies à partir
 * des profils actuels : elles restent explicitement en mode historique non figé.
 */
async function captureInvoiceDocumentSnapshot(executor, userId, invoiceId, { replace = false } = {}) {
  const [invoiceRows] = await executor.query(
    'SELECT id, client_id, numero, type, date_emission, date_echeance, date_validite, objet, reference_externe, ' +
    'conditions_reglement, devise, statut, remise, frais_livraison, mode_paiement, commentaires, ' +
    'sous_total, total_tva, total, montant_paye FROM factures ' +
    'WHERE id = ? AND user_id = ? LIMIT 1 FOR UPDATE',
    [invoiceId, userId]
  );
  const invoice = invoiceRows[0];
  if (!invoice) throw new Error('Document introuvable pour créer son instantané historique.');

  const [snapshotRows] = await executor.query(
    'SELECT snapshot_json FROM facture_document_snapshots WHERE facture_id = ? AND user_id = ? LIMIT 1 FOR UPDATE',
    [invoiceId, userId]
  );
  const existing = parseDocumentSnapshot(snapshotRows[0]?.snapshot_json);
  if (existing && !replace) return existing;

  const [issuerRows] = await executor.query(
    'SELECT nom, entreprise_nom, entreprise_logo, entreprise_adresse, entreprise_telephone, entreprise_email, ' +
    'entreprise_ninea, entreprise_rccm, entreprise_site_web, entreprise_banque, entreprise_rib, ' +
    'entreprise_conditions_reglement, entreprise_mentions_legales, signature_default, cachet_entreprise, facture_template, ' +
    'facture_personnalisation, pays_code, devise, locale, langue, format_date, fuseau_horaire ' +
    'FROM users WHERE id = ? LIMIT 1 FOR UPDATE',
    [userId]
  );
  const issuer = issuerRows[0];
  if (!issuer) throw new Error('Profil de l’émetteur introuvable pour créer son instantané.');

  const [clientRows] = await executor.query(
    'SELECT nom, email, telephone, whatsapp, adresse FROM clients WHERE id = ? AND user_id = ? LIMIT 1 FOR UPDATE',
    [invoice.client_id, userId]
  );
  const client = clientRows[0];
  if (!client) throw new Error('Client introuvable pour créer son instantané.');

  const [lines] = await executor.query(
    'SELECT designation, quantite, prix_unitaire, tva, total_ligne FROM facture_lignes WHERE facture_id = ? ORDER BY id ASC',
    [invoiceId]
  );
  const snapshot = buildDocumentSnapshot({ invoice, issuer, client, lines });
  if (snapshotRows.length) {
    await executor.query(
      'UPDATE facture_document_snapshots SET snapshot_json = ?, captured_at = NOW() WHERE facture_id = ? AND user_id = ?',
      [JSON.stringify(snapshot), invoiceId, userId]
    );
  } else {
    await executor.query(
      'INSERT INTO facture_document_snapshots (facture_id, user_id, snapshot_json, captured_at) VALUES (?, ?, ?, NOW())',
      [invoiceId, userId, JSON.stringify(snapshot)]
    );
  }
  return snapshot;
}

module.exports = {
  SNAPSHOT_VERSION,
  buildDocumentSnapshot,
  parseDocumentSnapshot,
  applyDocumentSnapshot,
  loadInvoiceDocumentSnapshot,
  captureInvoiceDocumentSnapshot
};
