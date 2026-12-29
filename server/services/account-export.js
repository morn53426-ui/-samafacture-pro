// Export portable des données d'un compte (droit d'accès / portabilité).
// Liste blanche explicite de tables : une nouvelle table rattachée à un utilisateur doit être
// ajoutée ici ou dans TABLES_EXCLUES (vérifié par tests/account-export.test.js).

const parUtilisateur = (table, colonne = 'user_id') => ({ table, sql: `SELECT * FROM ${table} WHERE ${colonne} = ?` });
const parParent = (table, parent, cle, colonne = 'user_id') => ({
  table,
  sql: `SELECT e.* FROM ${table} e JOIN ${parent} p ON p.id = e.${cle} WHERE p.${colonne} = ?`
});

const TABLES_EXPORTEES = [
  ...[
    'clients', 'produits', 'factures', 'factures_recurrentes', 'paiements', 'depenses',
    'compteurs_numerotation', 'facture_usage_mensuelle', 'abonnement_paiements',
    'assistant_conversations', 'pro_acomptes', 'pro_api_keys', 'pro_audit_logs',
    'pro_automation_runs', 'pro_automations', 'pro_avoirs', 'pro_bons_livraison',
    'pro_caisse_operations', 'pro_caisses', 'pro_commandes', 'pro_commandes_fournisseurs',
    'pro_commandes_fournisseurs_lignes', 'pro_compta_comptes', 'pro_compta_correspondances',
    'pro_compta_contrepassations', 'pro_compta_ecritures', 'pro_compta_facture_events',
    'pro_compta_journaux', 'pro_compta_lignes', 'pro_compta_periodes', 'pro_compta_sequences', 'pro_crm_activities', 'pro_customer_portal_access', 'pro_documents',
    'pro_entrepots', 'pro_etablissements', 'pro_fournisseurs', 'pro_invoice_checkouts',
    'pro_mouvements_stock', 'pro_payment_gateways', 'pro_payment_links',
    'pro_portal_quote_decisions', 'pro_receptions_achats', 'pro_receptions_achats_lignes',
    'pro_refund_requests', 'pro_stocks_entrepots', 'pro_team_invitations', 'pro_team_roles',
    'pro_webhook_deliveries', 'pro_webhooks', 'saas_subscriptions',
    'facture_document_snapshots',
    'saas_notifications', 'saas_subscription_audit_events', 'saas_subscription_consents', 'saas_subscription_mandates'
  ].map((table) => parUtilisateur(table)),
  parUtilisateur('pro_audit_events', 'tenant_id'),
  parUtilisateur('pro_company_groups', 'owner_user_id'),
  parUtilisateur('pro_company_group_companies', 'company_owner_id'),
  // Inclure les appartenances détenues et celles de l'utilisateur membre dans son export.
  { table: 'pro_team_members', sql: 'SELECT * FROM pro_team_members WHERE ? IN (owner_user_id, member_user_id)' },
  parParent('facture_lignes', 'factures', 'facture_id'),
  parParent('assistant_messages', 'assistant_conversations', 'conversation_id'),
  parParent('pro_company_group_invitations', 'pro_company_groups', 'group_id', 'owner_user_id'),
  parParent('saas_subscription_periods', 'saas_subscriptions', 'subscription_id'),
  parParent('saas_subscription_payment_attempts', 'saas_subscriptions', 'subscription_id')
];

// Tables techniques ou secrètes, volontairement absentes de l'export.
const TABLES_EXCLUES = [
  'users', // exportée à part, sous la clé « compte »
  'email_outbox', // contenu chiffré avec des liens d'accès à usage unique
  'idempotency_receipts', // cache technique des réponses de l'API
  'facture_public_tokens', // empreintes de liens publics d'accès : jamais exportées
  'pro_audit_chain_heads',
  'pro_company_group_invitation_verifications', // jetons uniquement
  'pro_team_invitation_verifications', // jetons uniquement
  'sunupilot_admin_settings', // configuration plateforme, pas une donnée exportable d'un compte
  'sunupilot_promotions', // campagnes globales de la plateforme
  'sunupilot_promo_codes', // codes globaux ou réservés à d'autres comptes
  'sunupilot_promo_redemptions' // registre de consommation global des promotions
];

// Aucun secret, empreinte de jeton ou lien d'accès ne doit sortir du serveur.
const COLONNE_SECRETE = /(password|token|secret|totp|credentials|email_verification_required_at|email_verify_last_sent_at|_enc$|^google_id$|^request_hash$|^checkout_url$|_sha256$)/i;
const EXCEPTIONS = new Set(['terms_sha256']);
const TAILLE_LOT = 200;

function nettoyer(ligne) {
  const propre = {};
  for (const [colonne, valeur] of Object.entries(ligne)) {
    if (COLONNE_SECRETE.test(colonne) && !EXCEPTIONS.has(colonne)) continue;
    // Les pièces jointes binaires sont encodées pour rester récupérables.
    propre[colonne] = Buffer.isBuffer(valeur) ? { encodage: 'base64', donnees: valeur.toString('base64') } : valeur;
  }
  return propre;
}

/**
 * Écrit l'export JSON par morceaux, sur une connexion en lecture cohérente.
 * `ecrire` doit résoudre quand le morceau suivant peut être produit.
 */
async function exporterCompte(connexion, userId, ecrire) {
  const [[compte]] = await connexion.query('SELECT * FROM users WHERE id = ?', [userId]);
  await ecrire(`{"format":"sunupilot-export","version":1,"genere_le":${JSON.stringify(new Date().toISOString())},` +
    `"compte":${JSON.stringify(nettoyer(compte))},"donnees":{`);

  for (let i = 0; i < TABLES_EXPORTEES.length; i += 1) {
    const { table, sql } = TABLES_EXPORTEES[i];
    await ecrire(`${i ? ',' : ''}${JSON.stringify(table)}:[`);
    // Les documents peuvent peser plusieurs Mo : un seul à la fois en mémoire.
    const lot = table === 'pro_documents' ? 1 : TAILLE_LOT;
    for (let debut = 0; ; debut += lot) {
      const [lignes] = await connexion.query(`${sql} LIMIT ? OFFSET ?`, [userId, lot, debut]);
      if (lignes.length) {
        await ecrire((debut ? ',' : '') + lignes.map((l) => JSON.stringify(nettoyer(l))).join(','));
      }
      if (lignes.length < lot) break;
    }
    await ecrire(']');
  }
  await ecrire('}}');
}

module.exports = { exporterCompte, TABLES_EXPORTEES, TABLES_EXCLUES, COLONNE_SECRETE };
