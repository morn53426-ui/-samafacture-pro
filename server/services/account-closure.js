// Fermeture d'un compte : l'accès est coupé, aucune pièce métier ou comptable n'est supprimée.
// Réouverture (support) : UPDATE users SET closed_at = NULL WHERE id = ? — les partages,
// clés et automatisations désactivés ci-dessous restent à réactiver par le propriétaire.
const { appendAuditEvent } = require('../utils/audit-ledger');

const DESACTIVATIONS = [
  'UPDATE users SET closed_at = UTC_TIMESTAMP(), token_version = token_version + 1, reset_token_hash = NULL, reset_token_expires = NULL WHERE id = ?',
  'UPDATE factures_recurrentes SET actif = 0 WHERE user_id = ?',
  'UPDATE pro_automations SET actif = 0 WHERE user_id = ?',
  'UPDATE pro_webhooks SET actif = 0 WHERE user_id = ?',
  'UPDATE pro_api_keys SET revoked_at = NOW() WHERE user_id = ? AND revoked_at IS NULL',
  'UPDATE pro_customer_portal_access SET revoked_at = NOW() WHERE user_id = ? AND revoked_at IS NULL',
  "UPDATE pro_payment_links SET statut = 'desactive' WHERE user_id = ? AND statut = 'actif'",
  "UPDATE pro_team_invitations SET statut = 'revoquee' WHERE user_id = ? AND statut = 'envoyee'",
  'UPDATE pro_team_members SET active = 0 WHERE owner_user_id = ?',
  'UPDATE pro_team_members SET active = 0 WHERE member_user_id = ?',
  "UPDATE pro_company_group_invitations i JOIN pro_company_groups g ON g.id = i.group_id SET i.statut = 'revoquee' WHERE g.owner_user_id = ? AND i.statut = 'envoyee'",
  'UPDATE saas_subscriptions SET auto_renew_enabled = 0 WHERE user_id = ?'
];

/** Exécute la fermeture et sa preuve signée dans la transaction fournie. */
async function fermerCompte(connexion, userId, req) {
  const [[compte]] = await connexion.query('SELECT closed_at FROM users WHERE id = ? FOR UPDATE', [userId]);
  if (!compte || compte.closed_at) return false;
  for (const sql of DESACTIVATIONS) await connexion.query(sql, [userId]);
  await appendAuditEvent({
    tenantId: userId,
    actorUserId: userId,
    actorKind: 'user',
    eventType: 'account.closed',
    category: 'security',
    severity: 'high',
    entityType: 'account',
    entityId: String(userId),
    outcome: 'success',
    ipAddress: req.ip || null,
    userAgent: req.get('user-agent') || null,
    requestId: req.requestId || null,
    metadata: { records_deleted: false }
  }, connexion);
  return true;
}

module.exports = { fermerCompte };
