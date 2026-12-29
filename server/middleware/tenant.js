const { pool } = require('../config/db');
const { isEnterprisePlan } = require('../utils/plans');
const { expireSubscriptionIfDue } = require('../services/saas-billing');

const ROLE_PERMISSIONS = {
  proprietaire: ['*'],
  administrateur: ['*'],
  manager: ['dashboard.read', 'clients.read', 'clients.write', 'products.read', 'products.write', 'invoices.read', 'invoices.write', 'payments.read', 'payments.write', 'expenses.read', 'expenses.write', 'reports.read', 'documents.read', 'documents.write', 'sales.read', 'sales.write', 'purchasing.read', 'purchasing.write', 'inventory.read', 'inventory.write', 'accounting.read', 'accounting.write', 'cash.read', 'cash.write', 'team.read', 'crm.read', 'crm.write', 'localization.read', 'localization.write', 'audit.read', 'security.alerts.read', 'security.alerts.manage', 'security.investigations.read', 'security.investigations.manage'],
  comptable: ['dashboard.read', 'clients.read', 'products.read', 'invoices.read', 'payments.read', 'payments.write', 'expenses.read', 'expenses.write', 'reports.read', 'accounting.read', 'accounting.write', 'documents.read', 'documents.write', 'audit.read', 'security.alerts.read', 'security.investigations.read'],
  commercial: ['dashboard.read', 'clients.read', 'clients.write', 'products.read', 'invoices.read', 'invoices.write', 'sales.read', 'sales.write', 'crm.read', 'crm.write', 'documents.read'],
  caissier: ['dashboard.read', 'clients.read', 'invoices.read', 'payments.read', 'payments.write', 'cash.read', 'cash.write'],
  employe: ['dashboard.read', 'clients.read', 'products.read', 'invoices.read', 'sales.read'],
  lecture_seule: ['dashboard.read', 'clients.read', 'products.read', 'invoices.read', 'payments.read', 'expenses.read', 'reports.read', 'documents.read', 'sales.read', 'cash.read', 'team.read']
};

// Liste blanche des permissions réellement contrôlées par l'API. Toute valeur
// inconnue, mal formée ou non textuelle est écartée (fail-closed). La clôture
// comptable (`accounting.close`) reste volontairement réservée aux rôles à
// joker (propriétaire/administrateur) : elle n'est pas délégable par une liste
// explicite. Le sentinel interne `admin.only` n'est jamais une permission.
const ALLOWED_PERMISSIONS = new Set([
  'dashboard.read', 'clients.read', 'clients.write', 'products.read', 'products.write',
  'invoices.read', 'invoices.write', 'payments.read', 'payments.write',
  'expenses.read', 'expenses.write', 'reports.read', 'documents.read', 'documents.write',
  'sales.read', 'sales.write', 'cash.read', 'cash.write', 'team.read', 'team.manage',
  'integrations.read', 'integrations.manage', 'automations.read', 'automations.manage',
  'purchasing.read', 'purchasing.write', 'inventory.read', 'inventory.write',
  'accounting.read', 'accounting.write', 'crm.read', 'crm.write',
  'localization.read', 'localization.write', 'audit.read', 'audit.export',
  'security.alerts.read', 'security.alerts.manage', 'security.investigations.read', 'security.investigations.manage'
]);

function sanitizePermissionList(list) {
  return [...new Set(list.filter(p => typeof p === 'string' && ALLOWED_PERMISSIONS.has(p)))];
}

function parsePermissions(value, role) {
  // Aucune permission explicite enregistrée : appliquer les droits par défaut
  // du rôle uniquement si ce rôle est connu. Un rôle inconnu n'obtient rien.
  if (value === null || value === undefined || value === '') {
    const rolePermissions = typeof role === 'string' ? ROLE_PERMISSIONS[role] : null;
    return Array.isArray(rolePermissions) ? [...rolePermissions] : [];
  }
  let parsed = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch (_) {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  return sanitizePermissionList(parsed);
}

async function resolveTenant(req, res, next) {
  try {
    req.actorId = Number(req.user.id);
    req.tenantId = req.actorId;
    req.companyMembership = null;
    req.permissions = ROLE_PERMISSIONS.proprietaire;

    const isInviteAcceptance = (req.baseUrl || '').endsWith('/pro') && ((req.path || '').startsWith('/team/invitations/accept') || (req.path || '').startsWith('/company-group/invitations/accept'));
    // La sélection d’entreprise est transmise par toutes les routes API authentifiées,
    // pas uniquement /pro : clients, factures, produits, rapports et assistant doivent
    // tous lire le même espace lorsque le membre a sélectionné une entreprise.
    const requestedOwner = isInviteAcceptance ? null : req.get('X-SF-Company-Owner');
    if (requestedOwner) {
      if (!/^\d+$/.test(requestedOwner)) return res.status(400).json({ error: 'Sélection d’entreprise invalide.' });
      const selectedOwner = Number(requestedOwner);
      if (selectedOwner === req.actorId) {
        // Le membre peut toujours revenir à son espace personnel.
        req.tenantId = req.actorId;
        req.companyMembership = null;
        req.permissions = ROLE_PERMISSIONS.proprietaire;
      } else {
        // Les droits d'un espace partagé suivent l'abonnement du propriétaire, même absent.
        await expireSubscriptionIfDue(selectedOwner);
        const [rows] = await pool.query(
          'SELECT m.owner_user_id, m.role, m.permissions_json FROM pro_team_members m JOIN users o ON o.id = m.owner_user_id ' +
          'WHERE m.member_user_id = ? AND m.owner_user_id = ? AND m.active = 1 AND o.closed_at IS NULL LIMIT 1',
          [req.actorId, selectedOwner]
        );
        if (rows.length) {
          req.tenantId = Number(rows[0].owner_user_id);
          req.companyMembership = rows[0];
          req.permissions = parsePermissions(rows[0].permissions_json, rows[0].role);
        } else {
          // Accès groupe : le propriétaire du groupe ne peut ouvrir une société liée
          // qu'après l'acceptation explicite de l'invitation par le propriétaire de celle-ci.
          const [groupRows] = await pool.query(
            `SELECT gc.company_owner_id AS owner_user_id,
                    'administrateur' AS role,
                    '["*"]' AS permissions_json,
                    g.id AS company_group_id,
                    group_owner.plan AS group_plan
             FROM pro_company_group_companies gc
             JOIN pro_company_groups g ON g.id = gc.group_id
             JOIN users group_owner ON group_owner.id = g.owner_user_id
             JOIN users company ON company.id = gc.company_owner_id AND company.closed_at IS NULL
             WHERE g.owner_user_id = ? AND gc.company_owner_id = ?
               AND (group_owner.trial_status <> 'trialing'
                    OR (group_owner.trial_ends_at IS NOT NULL AND group_owner.trial_ends_at > UTC_TIMESTAMP()))
             LIMIT 1`,
            [req.actorId, selectedOwner]
          );
          if (!groupRows.length || !isEnterprisePlan(groupRows[0].group_plan)) {
            return res.status(403).json({ error: 'L’accès multi-sociétés nécessite une formule Entreprise active et une invitation acceptée.' });
          }
          req.tenantId = Number(groupRows[0].owner_user_id);
          req.companyMembership = groupRows[0];
          req.permissions = ['*'];
        }
      }
    }
    next();
  } catch (err) {
    next(err);
  }
}

function permissionForRequest(req) {
  const base = req.baseUrl || '';
  const path = req.path || '/';
  const method = req.method;

  if (base.endsWith('/dashboard')) return 'dashboard.read';
  if (base.endsWith('/clients')) return method === 'GET' ? 'clients.read' : 'clients.write';
  if (base.endsWith('/produits')) return method === 'GET' ? 'products.read' : 'products.write';
  if (base.endsWith('/depenses')) return method === 'GET' ? 'expenses.read' : 'expenses.write';
  if (base.endsWith('/rapports')) return 'reports.read';
  if (base.endsWith('/factures-recurrentes')) return method === 'GET' ? 'invoices.read' : 'invoices.write';
  if (base.endsWith('/pro') && path.startsWith('/company-group')) return null;
  if (base.endsWith('/factures')) {
    if (/\/paiements(?:\/|$)/.test(path)) return method === 'GET' ? 'payments.read' : 'payments.write';
    return method === 'GET' ? 'invoices.read' : 'invoices.write';
  }
  if (base.endsWith('/pro')) {
    // Expose uniquement le code devise du tenant actif aux membres qui doivent
    // afficher les montants, sans leur ouvrir les autres paramètres internationaux.
    if (path === '/company-context') return null;
    if (path.startsWith('/team/invitations/accept') || path.startsWith('/team/companies')) return null;
    if (path.startsWith('/team')) return method === 'GET' ? 'team.read' : 'team.manage';
    if (/^\/invoices\/\d+\/checkout(?:\/|$)/.test(path)) return 'payments.write';
    if (/^\/checkouts\/[^/]+\/status$/.test(path)) return method === 'GET' ? 'payments.read' : 'admin.only';
    if (path.startsWith('/payment-gateways')) return method === 'GET' ? 'integrations.read' : 'integrations.manage';
    if (path.startsWith('/payments') || path.startsWith('/payment-links') || path.startsWith('/refunds') || path.startsWith('/deposits')) {
      return method === 'GET' ? 'payments.read' : 'payments.write';
    }
    if (path.startsWith('/cash') || path.startsWith('/establishments')) return method === 'GET' ? 'cash.read' : 'cash.write';
    if (path.startsWith('/documents')) return method === 'GET' ? 'documents.read' : 'documents.write';
    if (path.startsWith('/reports')) return 'reports.read';
    if (path.startsWith('/integrations')) return method === 'GET' ? 'integrations.read' : 'integrations.manage';
    if (path.startsWith('/automations')) return method === 'GET' ? 'automations.read' : 'automations.manage';
    if (path.startsWith('/crm')) return method === 'GET' ? 'crm.read' : 'crm.write';
    if (path.startsWith('/localization')) return method === 'GET' ? 'localization.read' : 'localization.write';
    if (path.startsWith('/accounting/close-period')) return 'accounting.close';
    if (path.startsWith('/accounting')) return method === 'GET' ? 'accounting.read' : 'accounting.write';
    if (path.startsWith('/suppliers')) return method === 'GET' ? 'purchasing.read' : 'purchasing.write';
    if (path.startsWith('/purchase-orders')) {
      // Une réception augmente le stock physique : elle exige donc les droits
      // d'écriture des achats ET de l'inventaire, y compris en appel API direct.
      if (method === 'POST' && /^\/purchase-orders\/\d+\/receive\/?$/.test(path)) {
        return ['purchasing.write', 'inventory.write'];
      }
      return method === 'GET' ? 'purchasing.read' : 'purchasing.write';
    }
    if (path.startsWith('/warehouses') || path.startsWith('/inventory')) return method === 'GET' ? 'inventory.read' : 'inventory.write';
    if (path === '/security/assignees' && method === 'GET') return 'security.assignees.read';
    if (path.startsWith('/security/alerts')) return method === 'GET' ? 'security.alerts.read' : 'security.alerts.manage';
    if (path.startsWith('/security/investigations')) return method === 'GET' ? 'security.investigations.read' : 'security.investigations.manage';
    if (path.startsWith('/audit-events/export.')) return method === 'GET' ? 'audit.export' : 'admin.only';
    if (path.startsWith('/audit-events')) return method === 'GET' ? 'audit.read' : 'admin.only';
    if (path.startsWith('/audit')) return 'audit.read';
    if (path.startsWith('/clients')) return method === 'GET' ? 'clients.read' : 'clients.write';
    if (path.startsWith('/credit-notes')) return method === 'GET' ? 'sales.read' : 'invoices.write';
    if (path.startsWith('/orders') || path.startsWith('/delivery-notes')) return method === 'GET' ? 'sales.read' : 'sales.write';
    return 'admin.only';
  }
  // Refus par défaut : un nouveau routeur monté derrière ce middleware ne doit jamais
  // devenir accessible à tous les membres par oubli d'une règle explicite.
  return 'admin.only';
}

function requirePermission(req, res, next) {
  const permission = permissionForRequest(req);
  if (permission === 'security.assignees.read') {
    // Liste des assignables : lisible dès qu'un droit de lecture/gestion sécurité est détenu.
    const readableSecurityPermissions = [
      'security.alerts.read', 'security.alerts.manage',
      'security.investigations.read', 'security.investigations.manage'
    ];
    const granted = Array.isArray(req.permissions) ? req.permissions : [];
    if (granted.includes('*') || readableSecurityPermissions.some(item => granted.includes(item))) return next();
    return res.status(403).json({ error: 'Cette action n’est pas autorisée pour votre rôle.' });
  }
  const writeImpliesRead = {
    'clients.read': 'clients.write',
    'products.read': 'products.write',
    'invoices.read': 'invoices.write',
    'payments.read': 'payments.write',
    'expenses.read': 'expenses.write',
    'documents.read': 'documents.write',
    'sales.read': 'sales.write',
    'cash.read': 'cash.write',
    'team.read': 'team.manage',
    'integrations.read': 'integrations.manage',
    'automations.read': 'automations.manage',
    'purchasing.read': 'purchasing.write',
    'inventory.read': 'inventory.write',
    'accounting.read': 'accounting.write',
    'crm.read': 'crm.write',
    'localization.read': 'localization.write',
    'security.alerts.read': 'security.alerts.manage',
    'security.investigations.read': 'security.investigations.manage'
  };
  const requiredPermissions = Array.isArray(permission) ? permission : [permission];
  const grantedPermissions = Array.isArray(req.permissions)
    ? req.permissions.filter(p => typeof p === 'string')
    : [];
  const allowed = requiredPermissions.every(required => {
    if (required === null) return true;
    if (typeof required !== 'string' || !required) return false;
    return grantedPermissions.includes('*') || grantedPermissions.includes(required) ||
      (writeImpliesRead[required] && grantedPermissions.includes(writeImpliesRead[required]));
  });
  if (allowed) return next();
  return res.status(403).json({ error: 'Cette action n’est pas autorisée pour votre rôle.' });
}

module.exports = { resolveTenant, requirePermission, permissionForRequest, parsePermissions, ROLE_PERMISSIONS };
