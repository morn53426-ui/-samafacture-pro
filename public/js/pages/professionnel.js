requireAuthPage();
renderSidebar('professionnel');

let clientsCache = [];
let invoicesCache = [];
let establishmentsCache = [];
let cashRegistersCache = [];
let documentsCache = [];
let customRolesCache = [];
let currentPaymentLink = '';

function el(id) { return document.getElementById(id); }
function setList(id, html) { el(id).innerHTML = html || '<p class="pro-muted">Aucune donnée pour le moment.</p>'; }
function optionList(rows, label, value) {
  return '<option value="">Choisir</option>' + rows.map(r => '<option value="' + escapeHtml(r[value]) + '">' + escapeHtml(r[label]) + '</option>').join('');
}
function statusPill(text) { return '<span class="pro-status">' + escapeHtml(text || '—') + '</span>'; }
let auditPage = 1;
let auditTotalPages = 1;
let auditRequestSequence = 0;

function auditFilterParams() {
  const params = new URLSearchParams();
  const fields = {
    q: el('audit-search').value.trim(),
    category: el('audit-category').value,
    severity: el('audit-severity').value,
    from: el('audit-from').value,
    to: el('audit-to').value,
    event_type: el('audit-event-type').value.trim()
  };
  Object.entries(fields).forEach(([key, value]) => {
    if (value) params.set(key, value);
  });
  return params;
}

async function loadAuditEvents(page = 1) {
  if (!can('audit.read')) return;
  const requestSequence = ++auditRequestSequence;
  const params = auditFilterParams();
  params.set('page', String(page));
  params.set('limit', '25');
  setList('audit-list', '<p class="pro-muted">Chargement du registre sécurisé…</p>');
  try {
    const response = await Api.get('/pro/audit-events?' + params.toString());
    if (requestSequence !== auditRequestSequence) return;
    const events = Array.isArray(response.events) ? response.events : [];
    const pagination = response.pagination || {};
    auditPage = Number(pagination.page || page);
    auditTotalPages = Math.max(1, Number(pagination.total_pages || 1));
    setList('audit-list', events.map(event => {
      const identity = event.actor_user_id
        ? 'Utilisateur #' + event.actor_user_id
        : (event.actor_kind === 'system' ? 'Système' : 'Anonyme');
      const entity = [event.entity_type, event.entity_id ? '#' + event.entity_id : '']
        .filter(Boolean).join(' ');
      const metadata = event.metadata && typeof event.metadata === 'object'
        ? JSON.stringify(event.metadata).slice(0, 320) : '';
      const fingerprint = String(event.event_hash || '').slice(0, 16);
      return '<div class="pro-list-row"><div><strong>' +
        escapeHtml(event.event_type) + ' · ' + escapeHtml(entity || '—') +
        '</strong><small>' + formatDate(event.created_at) + ' · ' +
        escapeHtml(identity) + ' · ' + escapeHtml(event.category) + ' · ' +
        escapeHtml(event.outcome) + '</small><small>Risque : ' +
        escapeHtml(event.severity) + (event.ip_address ? ' · IP ' + escapeHtml(event.ip_address) : '') +
        (metadata ? ' · ' + escapeHtml(metadata) : '') +
        (fingerprint ? ' · Empreinte ' + escapeHtml(fingerprint) + '…' : '') +
        '</small></div>' + statusPill(event.severity) + '</div>';
    }).join(''));
    el('audit-pagination-info').textContent = events.length
      ? 'Page ' + auditPage + ' / ' + auditTotalPages + ' · ' +
        Number(pagination.total || 0).toLocaleString('fr-FR') + ' événement(s)'
      : 'Aucun événement correspondant aux filtres.';
    el('audit-prev').disabled = auditPage <= 1;
    el('audit-next').disabled = auditPage >= auditTotalPages;
  } catch (err) {
    if (requestSequence !== auditRequestSequence) return;
    setList('audit-list', '<p class="pro-muted">' + escapeHtml(err.message || 'Lecture du registre impossible.') + '</p>');
    el('audit-pagination-info').textContent = 'Registre indisponible.';
    el('audit-prev').disabled = true;
    el('audit-next').disabled = true;
  }
}

async function verifyAuditIntegrity() {
  if (!can('audit.read')) return;
  const button = el('audit-integrity-check');
  const status = el('audit-integrity-status');
  button.disabled = true;
  status.textContent = 'Vérification de la chaîne en cours…';
  try {
    const result = await Api.get('/pro/audit-events/integrity');
    if (result.valid) {
      status.textContent = 'Chaîne valide · ' +
        Number(result.checked || 0).toLocaleString('fr-FR') +
        ' événement(s) vérifié(s) · contrôle effectué le ' + formatDate(result.checked_at);
      status.dataset.integrity = 'valid';
    } else {
      status.textContent = 'Anomalie d’intégrité détectée : ' + String(result.reason || 'cause inconnue') +
        ' · séquence ' + String(result.failedSequence || 'non précisée');
      status.dataset.integrity = 'invalid';
    }
  } catch (err) {
    status.textContent = 'Vérification impossible : ' + String(err.message || 'erreur inconnue');
    status.dataset.integrity = 'error';
  } finally {
    button.disabled = false;
  }
}

async function downloadAuditExport(format) {
  if (!can('audit.export')) return;
  const button = el(format === 'pdf' ? 'audit-export-pdf' : 'audit-export-csv');
  const params = auditFilterParams();
  const headers = Api.authHeaders({ companyOwner: true, csrf: false });
  button.disabled = true;
  try {
    const response = await fetch('/api/pro/audit-events/export.' + format + '?' + params.toString(), {
      method: 'GET',
      headers,
      cache: 'no-store'
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Export du registre impossible.');
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = format === 'pdf'
      ? 'samafacture-registre-audit.pdf'
      : 'samafacture-registre-audit.csv';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Export du registre généré.', 'success');
  } catch (err) {
    alert(err.message);
  } finally {
    button.disabled = false;
  }
}

let activePermissions = ['*'];
function can(permission) {
  const implied = {
    'clients.read':'clients.write', 'products.read':'products.write',
    'invoices.read':'invoices.write', 'payments.read':'payments.write',
    'expenses.read':'expenses.write', 'documents.read':'documents.write',
    'sales.read':'sales.write', 'cash.read':'cash.write',
    'team.read':'team.manage', 'integrations.read':'integrations.manage',
    'automations.read':'automations.manage'
  };
  return activePermissions.includes('*') || activePermissions.includes(permission) ||
    (implied[permission] && activePermissions.includes(implied[permission]));
}
async function optionalApiGet(path) {
  try { return await Api.get(path); }
  catch (err) {
    if (String(err.message || '').includes('Cette action n’est pas autorisée')) return { _forbidden: true };
    throw err;
  }
}
function applyModulePermissions() {
  const setHidden = (id, hidden) => { const node = el(id); if (node) node.hidden = !!hidden; };
  setHidden('pro-sales', !can('sales.read') && !can('sales.write') && !can('invoices.write'));
  setHidden('order-form', !can('sales.write'));
  setHidden('credit-form', !can('invoices.write'));
  setHidden('deposit-form', !can('payments.write'));
  setHidden('pro-clients', !can('clients.read') && !can('clients.write'));
  if (!can('clients.write')) document.querySelectorAll('#statement-form button[type="button"]').forEach(button => { button.hidden = true; });
  setHidden('pro-payments', !can('payments.read') && !can('payments.write'));
  setHidden('link-form', !can('payments.write'));
  setHidden('pro-team', !can('team.read') && !can('team.manage'));
  setHidden('invite-form', !can('team.manage'));
  setHidden('role-form', !can('team.manage'));
  setHidden('pro-management', !can('cash.read') && !can('cash.write'));
  setHidden('establishment-form', !can('cash.write'));
  setHidden('register-form', !can('cash.write'));
  setHidden('cash-operation-form', !can('cash.write'));
  setHidden('pro-documents', !can('documents.read') && !can('documents.write'));
  setHidden('document-form', !can('documents.write'));
  setHidden('signature-form', !can('documents.write'));
  setHidden('pro-reports', !can('reports.read'));
  setHidden('pro-automation', !can('automations.read') && !can('automations.manage'));
  setHidden('automation-form', !can('automations.manage'));
  setHidden('pro-integrations', !can('integrations.read') && !can('integrations.manage'));
  setHidden('api-key-form', !can('integrations.manage'));
  setHidden('webhook-form', !can('integrations.manage'));
  setHidden('pro-audit', !can('audit.read'));
  setHidden('audit-section', !can('audit.read'));
  setHidden('audit-export-csv', !can('audit.export'));
  setHidden('audit-export-pdf', !can('audit.export'));
  if (!can('sales.write')) document.querySelectorAll('#orders-list button').forEach(button => { button.hidden = true; });
  if (!can('invoices.write')) document.querySelectorAll('#credits-list button').forEach(button => { button.hidden = true; });
  if (!can('payments.write')) document.querySelectorAll('#payments-list button, #refunds-list button, #deposits-list button').forEach(button => { button.hidden = true; });
  if (!can('team.manage')) document.querySelectorAll('#team-list button').forEach(button => { button.hidden = true; });
  if (!can('integrations.manage')) document.querySelectorAll('#api-keys-list button, #webhooks-list button').forEach(button => { button.hidden = true; });
  if (!can('automations.manage')) {
    document.querySelectorAll('#automations-list .pro-switch, #automations-list button').forEach(control => {
      control.hidden = true;
      if ('disabled' in control) control.disabled = true;
    });
  }
}

el('audit-filters').addEventListener('submit', event => {
  event.preventDefault();
  loadAuditEvents(1);
});
el('audit-reset').addEventListener('click', () => {
  el('audit-filters').reset();
  loadAuditEvents(1);
});
el('audit-prev').addEventListener('click', () => {
  if (auditPage > 1) loadAuditEvents(auditPage - 1);
});
el('audit-next').addEventListener('click', () => {
  if (auditPage < auditTotalPages) loadAuditEvents(auditPage + 1);
});
el('audit-integrity-check').addEventListener('click', verifyAuditIntegrity);
el('audit-export-csv').addEventListener('click', () => downloadAuditExport('csv'));
el('audit-export-pdf').addEventListener('click', () => downloadAuditExport('pdf'));

async function loadWorkspace() {
  try {
    // Ne pas charger de données métier ni afficher des actions avant de connaître
    // les permissions effectives de l'entreprise sélectionnée.
    activePermissions = [];
    applyModulePermissions();
    const companies = await Api.get('/pro/team/companies');
    activePermissions = Array.isArray(companies.permissions) ? companies.permissions : [];
    applyModulePermissions();

    const getIfAllowed = (permission, path, emptyResponse) =>
      can(permission) ? optionalApiGet(path) : Promise.resolve(emptyResponse);
    const results = await Promise.all([
      getIfAllowed('sales.read', '/pro/orders', { commandes: [] }),
      getIfAllowed('sales.read', '/pro/delivery-notes', { bons_livraison: [] }),
      getIfAllowed('sales.read', '/pro/credit-notes', { avoirs: [] }),
      getIfAllowed('payments.read', '/pro/deposits', { acomptes: [] }),
      getIfAllowed('team.read', '/pro/team', { roles: [], membres: [], invitations: [] }),
      getIfAllowed('cash.read', '/pro/establishments', { etablissements: [] }),
      getIfAllowed('cash.read', '/pro/cash/registers', { caisses: [] }),
      getIfAllowed('payments.read', '/pro/payments', { paiements: [], remboursements: [] }),
      getIfAllowed('payments.read', '/pro/payment-links', { liens: [] }),
      getIfAllowed('documents.read', '/pro/documents', { documents: [] }),
      getIfAllowed('automations.read', '/pro/automations', { automatisations: [] }),
      getIfAllowed('integrations.read', '/pro/integrations/api-keys', { cles: [] }),
      getIfAllowed('integrations.read', '/pro/integrations/webhooks', { webhooks: [] }),
      getIfAllowed('clients.read', '/clients?page=1&limite=100', { clients: [] }),
      getIfAllowed('invoices.read', '/factures?type=facture&page=1&limite=100', { factures: [] }),
      getIfAllowed('cash.read', '/pro/cash/operations', { operations: [] })
    ]);
    const [orders, delivery, credits, deposits, team, branches, registers, payments, links, docs, automations, keys, webhooks, clients, invoices, cashOps] = results;
    customRolesCache = team.roles || [];
    el('invite-custom-role').innerHTML = '<option value="">Choisir un rôle enregistré</option>' + customRolesCache.map(r => '<option value="' + r.id + '">' + escapeHtml(r.nom) + '</option>').join('');
    clientsCache = clients.clients || [];
    invoicesCache = invoices.factures || [];
    establishmentsCache = branches.etablissements || [];
    cashRegistersCache = registers.caisses || [];
    documentsCache = docs.documents || [];

    el('kpi-orders').textContent = (orders.commandes || []).length;
    el('kpi-deliveries').textContent = (delivery.bons_livraison || []).length;
    el('kpi-refunds').textContent = (payments.remboursements || []).filter(x => x.statut === 'a_traiter' || x.statut === 'approuve').length;
    el('kpi-documents').textContent = documentsCache.length;

    const clientsOptions = optionList(clientsCache, 'nom', 'id');
    ['order-client','statement-client','document-client'].forEach(id => {
      const current = el(id).value;
      el(id).innerHTML = (id === 'document-client' ? '<option value="">Aucun</option>' : '<option value="">Choisir un client</option>') + clientsCache.map(c => '<option value="' + c.id + '">' + escapeHtml(c.nom) + '</option>').join('');
      el(id).value = current;
    });
    const invoiceOptions = '<option value="">Choisir une facture</option>' + invoicesCache.map(f => '<option value="' + f.id + '">' + escapeHtml(f.numero) + ' — ' + escapeHtml(f.client_nom || '') + ' — ' + formatMontant(f.total) + '</option>').join('');
    el('credit-invoice').innerHTML = invoiceOptions;
    el('deposit-invoice').innerHTML = invoiceOptions;
    el('link-invoice').innerHTML = invoiceOptions;
    el('document-invoice').innerHTML = '<option value="">Aucune</option>' + invoicesCache.map(f => '<option value="' + f.id + '">' + escapeHtml(f.numero) + '</option>').join('');

    setList('orders-list', (orders.commandes || []).map(o => '<div class="pro-list-row"><div><strong>' + escapeHtml(o.numero) + '</strong><small>' + escapeHtml(o.client_nom) + ' · ' + formatDate(o.date_commande) + ' · ' + formatMontant(o.total, o.devise) + '</small></div><div>' + statusPill(o.statut) + '<button class="btn btn-sm btn-outline""' + sfClick('createDelivery', o.id) + '>Bon de livraison</button></div></div>').join(''));
    setList('delivery-list', (delivery.bons_livraison || []).map(d => '<div class="pro-list-row"><div><strong>' + escapeHtml(d.numero) + '</strong><small>' + escapeHtml(d.destinataire || d.client_nom || '') + ' · ' + formatDate(d.date_livraison) + '</small></div>' + statusPill(d.statut) + '</div>').join(''));
    setList('credits-list', (credits.avoirs || []).map(a => '<div class="pro-list-row"><div><strong>' + escapeHtml(a.numero) + '</strong><small>Facture ' + escapeHtml(a.facture_numero) + ' · ' + formatMontant(a.montant) + '</small></div><div>' + statusPill(a.statut) + (a.statut === 'brouillon' ? '<button class="btn btn-sm btn-outline""' + sfClick('updateCredit', a.id, 'valide') + '>Valider</button>' : '') + '</div></div>').join(''));

    setList('deposits-list', (deposits.acomptes || []).map(d => '<div class="pro-list-row"><div><strong>' + escapeHtml(d.numero) + '</strong><small>Facture ' + escapeHtml(d.facture_numero) + ' · ' + formatMontant(d.montant) + ' · ' + formatDate(d.date_emission) + '</small></div><div>' + statusPill(d.statut) + (d.statut === 'a_encaisser' ? '<button class="btn btn-sm btn-outline""' + sfClick('receiveDeposit', d.id) + '>Marquer encaissé</button>' : '') + '</div></div>').join(''));
    setList('team-list', [
      ...(team.membres || []).map(m => '<div class="pro-list-row"><div><strong>' + escapeHtml(m.nom) + '</strong><small>' + escapeHtml(m.email) + ' · ' + escapeHtml(m.role) + '</small></div>' + statusPill(m.active ? 'Actif' : 'Désactivé') + '<button class="btn btn-sm btn-outline""' + sfClick('removeMember', m.id) + '>Désactiver</button></div>'),
      ...(team.invitations || []).map(i => '<div class="pro-list-row"><div><strong>' + escapeHtml(i.email) + '</strong><small>Invitation · ' + escapeHtml(i.role) + ' · expire ' + formatDate(i.expire_at) + '</small></div>' + statusPill(i.statut) + '</div>')
    ].join(''));
    setList('establishment-list', (establishmentsCache || []).map(b => '<div class="pro-list-row"><div><strong>' + escapeHtml(b.nom) + '</strong><small>' + escapeHtml(b.code || '') + ' · ' + escapeHtml(b.adresse || '') + '</small></div>' + statusPill(b.actif ? 'Actif' : 'Inactif') + '</div>').join(''));
    el('register-branch').innerHTML = '<option value="">Aucun établissement</option>' + establishmentsCache.map(b => '<option value="' + b.id + '">' + escapeHtml(b.nom) + '</option>').join('');
    el('cash-register').innerHTML = '<option value="">Choisir</option>' + cashRegistersCache.map(c => '<option value="' + c.id + '">' + escapeHtml(c.nom) + '</option>').join('');
    setList('register-list', cashRegistersCache.map(c => '<div class="pro-list-row"><div><strong>' + escapeHtml(c.nom) + '</strong><small>' + escapeHtml(c.etablissement_nom || 'Sans établissement') + ' · ' + escapeHtml(c.devise) + '</small></div><strong>' + formatMontant(c.solde_actuel, c.devise) + '</strong></div>').join(''));
    setList('cash-operations-list', (cashOps.operations || []).slice(0, 15).map(o => '<div class="pro-list-row"><div><strong>' + escapeHtml(o.caisse_nom) + '</strong><small>' + escapeHtml(o.motif) + ' · ' + formatDate(o.operation_date) + '</small></div><strong class="' + (o.type === 'entree' ? 'pro-positive' : 'pro-negative') + '">' + (o.type === 'entree' ? '+' : '−') + formatMontant(o.montant) + '</strong></div>').join(''));
    setList('payments-list', (payments.paiements || []).map(p => '<div class="pro-list-row"><div><strong>' + escapeHtml(p.numero) + ' · ' + escapeHtml(p.client_nom) + '</strong><small>' + escapeHtml(p.methode) + ' · ' + formatDate(p.date_paiement) + '</small></div><div><strong>' + formatMontant(p.montant) + '</strong><button class="btn btn-sm btn-outline""' + sfClick('requestRefund', p.id, p.montant) + '>Demander remboursement</button></div></div>').join(''));
    setList('refunds-list', (payments.remboursements || []).map(r => '<div class="pro-list-row"><div><strong>Demande #' + r.id + ' · Paiement #' + r.paiement_id + '</strong><small>' + formatMontant(r.montant) + ' · ' + escapeHtml(r.motif) + ' · ' + formatDate(r.created_at) + '</small></div><div>' + statusPill(r.statut) + (r.statut === 'a_traiter' ? '<button class="btn btn-sm btn-outline""' + sfClick('updateRefund', r.id, 'approuve') + '>Approuver</button><button class="btn btn-sm btn-outline""' + sfClick('updateRefund', r.id, 'rejete') + '>Rejeter</button>' : '') + (r.statut === 'approuve' ? '<button class="btn btn-sm btn-primary""' + sfClick('updateRefund', r.id, 'rembourse') + '>Confirmer remboursé</button>' : '') + '</div></div>').join(''));
    setList('payment-links-list', (links.liens || []).map(l => '<div class="pro-list-row"><div><strong>' + escapeHtml(l.numero) + '</strong><small>' + formatMontant(l.montant, l.devise) + ' · ' + formatDate(l.created_at) + '</small></div>' + statusPill(l.statut) + '</div>').join(''));
    setList('documents-list', documentsCache.map(d => '<div class="pro-list-row"><div><strong>' + escapeHtml(d.nom_fichier) + '</strong><small>' + Math.ceil(d.taille_octets / 1024) + ' Ko · ' + formatDate(d.created_at) + (d.signature_nom ? ' · Signé par ' + escapeHtml(d.signature_nom) : '') + '</small></div><button class="btn btn-sm btn-outline""' + sfClick('downloadDocument', d.id) + '>Télécharger</button></div>').join(''));
    el('signature-document').innerHTML = optionList(documentsCache, 'nom_fichier', 'id');
    setList('automations-list', (automations.automatisations || []).map(a => '<div class="pro-list-row"><div><strong>' + escapeHtml(a.nom) + '</strong><small>' + escapeHtml(a.type) + ' · prochaine exécution ' + formatDate(a.prochaine_execution) + '</small></div><label class="pro-switch"><input type="checkbox" ' + (a.actif ? 'checked' : '') + sfChange('toggleAutomation', a.id, '$checked') + ' /> Actif</label></div>').join(''));
    setList('api-keys-list', (keys.cles || []).map(k => '<div class="pro-list-row"><div><strong>' + escapeHtml(k.nom) + '</strong><small>' + escapeHtml((k.scopes || []).join(', ')) + ' · ' + formatDate(k.created_at) + '</small></div>' + statusPill(k.revoked_at ? 'Révoquée' : 'Active') + (!k.revoked_at ? '<button class="btn btn-sm btn-outline""' + sfClick('revokeKey', k.id) + '>Révoquer</button>' : '') + '</div>').join(''));
    setList('webhooks-list', (webhooks.webhooks || []).map(w => '<div class="pro-list-row"><div><strong>' + escapeHtml(w.url) + '</strong><small>' + escapeHtml((w.evenements || []).join(', ')) + '</small></div><button class="btn btn-sm btn-outline""' + sfClick('testWebhook', w.id) + '>Tester</button><button class="btn btn-sm btn-outline""' + sfClick('deleteWebhook', w.id) + '>Supprimer</button></div>').join(''));
    // Les listes ci-dessus viennent d'être reconstruites : réappliquer les droits
    // pour masquer aussi les boutons et commutateurs créés dynamiquement.
    applyModulePermissions();
    if (can('audit.read')) await loadAuditEvents(1);

    const select = el('company-select');
    const previous = localStorage.getItem('sf_company_owner') || '';
    select.innerHTML = '<option value="">Mon espace personnel</option>' + (companies.entreprises || []).map(c => '<option value="' + c.id + '">' + escapeHtml(c.entreprise_nom || c.nom || ('Entreprise ' + c.id)) + ' · ' + escapeHtml(c.role) + '</option>').join('');
    select.value = previous;
  } catch (err) {
    if (String(err.message || '').includes('Vous ne faites pas partie de cette entreprise') && localStorage.getItem('sf_company_owner')) {
      localStorage.removeItem('sf_company_owner');
      return loadWorkspace();
    }
    showFatalError(err.message);
  }
}

async function copyPaymentLink() {
  if (!currentPaymentLink) return;
  try { await navigator.clipboard.writeText(currentPaymentLink); showToast('Lien copié.', 'success'); }
  catch (_) { window.prompt('Copiez ce lien :', currentPaymentLink); }
}

async function createDelivery(id) {
  try { await Api.post('/pro/orders/' + id + '/delivery-note', {}); showToast('Bon de livraison créé.', 'success'); await loadWorkspace(); }
  catch (e) { alert(e.message); }
}
async function receiveDeposit(id) {
  const methode = prompt('Méthode de règlement (espèces, virement, Wave, etc.) :');
  if (!methode) return;
  const reference = prompt('Référence du règlement (facultatif) :') || '';
  try { await Api.post('/pro/deposits/' + id + '/receive', { methode, reference }); await loadWorkspace(); showToast('Acompte encaissé et ajouté au solde de la facture.', 'success'); }
  catch (e) { alert(e.message); }
}
async function updateCredit(id, status) {
  try { await Api.put('/pro/credit-notes/' + id + '/status', { statut: status }); await loadWorkspace(); }
  catch (e) { alert(e.message); }
}
async function updateRefund(id, statut) {
  let reference_prestataire = '';
  if (statut === 'rembourse') { reference_prestataire = prompt('Référence du remboursement réellement exécuté auprès du prestataire :') || ''; if (!reference_prestataire) return; }
  try { await Api.put('/pro/refunds/' + id + '/status', { statut, reference_prestataire }); await loadWorkspace(); showToast('Statut de remboursement mis à jour.', 'success'); }
  catch (e) { alert(e.message); }
}
async function requestRefund(id, max) {
  const montant = Number(prompt('Montant à demander en remboursement (maximum ' + max + ')', max));
  if (!Number.isFinite(montant) || montant <= 0) return;
  const motif = prompt('Motif du remboursement :');
  if (!motif) return;
  try { await Api.post('/pro/payments/' + id + '/refunds', { montant, motif }); showToast('Demande de remboursement enregistrée.', 'success'); await loadWorkspace(); }
  catch (e) { alert(e.message); }
}
async function sendReminder(canal) {
  const clientId = el('statement-client').value;
  if (!clientId) return alert('Choisissez un client.');
  try {
    const result = await Api.post('/pro/clients/' + clientId + '/remind', { canal });
    if (result.url) window.location.assign(result.url);
    else alert(result.message);
  } catch (e) { alert(e.message); }
}
async function toggleAutomation(id, actif) {
  try { await Api.put('/pro/automations/' + id, { actif }); await loadWorkspace(); }
  catch (e) { alert(e.message); }
}
async function removeMember(id) {
  if (!confirm('Désactiver ce membre ?')) return;
  try { await Api.del('/pro/team/' + id); await loadWorkspace(); } catch (e) { alert(e.message); }
}
async function revokeKey(id) {
  if (!confirm('Révoquer cette clé API ? Les applications qui l’utilisent ne pourront plus se connecter.')) return;
  try { await Api.del('/pro/integrations/api-keys/' + id); await loadWorkspace(); } catch (e) { alert(e.message); }
}
async function deleteWebhook(id) {
  if (!confirm('Supprimer ce webhook ?')) return;
  try { await Api.del('/pro/integrations/webhooks/' + id); await loadWorkspace(); } catch (e) { alert(e.message); }
}
async function testWebhook(id) {
  try { const r = await Api.post('/pro/integrations/webhooks/' + id + '/test', {}); alert('Test ajouté à la file. Référence : ' + r.delivery_id); } catch (e) { alert(e.message); }
}
async function downloadDocument(id) {
  try {
    const headers = Api.authHeaders({ companyOwner: true });
    const response = await fetch(API_BASE + '/pro/documents/' + id + '/download', { headers });
    if (!response.ok) throw new Error('Téléchargement impossible.');
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'document-' + id; a.click();
    URL.revokeObjectURL(url);
  } catch (e) { alert(e.message); }
}
async function loadMargins() {
  const qs = new URLSearchParams();
  if (el('margin-from').value) qs.set('from', el('margin-from').value);
  if (el('margin-to').value) qs.set('to', el('margin-to').value);
  try {
    const data = await Api.get('/pro/reports/margins?' + qs.toString());
    setList('analysis-result', data.marges.map(m => '<div class="pro-list-row"><div><strong>' + escapeHtml(m.designation) + '</strong><small>Qté : ' + m.quantite + ' · Coût estimé : ' + formatMontant(m.cout_estime) + '</small></div><div><strong>' + formatMontant(m.marge_estimee) + '</strong><small>' + (m.marge_pourcent === null ? 'Coût inconnu' : m.marge_pourcent.toFixed(1) + ' %') + '</small></div></div>').join('') + '<p class="pro-note">' + escapeHtml(data.avertissement) + '</p>');
  } catch (e) { alert(e.message); }
}
async function loadForecast() {
  try {
    const data = await Api.get('/pro/reports/forecast');
    setList('analysis-result', '<p class="pro-note">' + escapeHtml(data.methode) + '</p>' + data.previsions.map(p => '<div class="pro-list-row"><strong>' + escapeHtml(p.mois) + '</strong><strong>' + formatMontant(p.encaissements_estimes) + '</strong></div>').join(''));
  } catch (e) { alert(e.message); }
}
async function loadCustomReport() {
  try {
    const data = await Api.get('/pro/reports/custom?group_by=month');
    setList('analysis-result', data.rows.map(r => '<div class="pro-list-row"><strong>' + escapeHtml(r.label) + '</strong><span>' + r.nb_factures + ' facture(s) · ' + formatMontant(r.total) + ' · encaissé ' + formatMontant(r.encaisse) + '</span></div>').join(''));
  } catch (e) { alert(e.message); }
}

el('company-select').addEventListener('change', e => {
  if (e.target.value) localStorage.setItem('sf_company_owner', e.target.value);
  else localStorage.removeItem('sf_company_owner');
  window.dispatchEvent(new Event('sf-company-changed'));
  loadWorkspace();
});

el('order-form').addEventListener('submit', async e => {
  e.preventDefault();
  const payload = { client_id: Number(el('order-client').value), lignes: [{ designation: el('order-designation').value, quantite: Number(el('order-qty').value), prix_unitaire: Number(el('order-price').value) }] };
  try { await Api.post('/pro/orders', payload); e.target.reset(); await loadWorkspace(); showToast('Commande créée.', 'success'); } catch (err) { alert(err.message); }
});
el('deposit-form').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    await Api.post('/pro/deposits', { facture_id: Number(el('deposit-invoice').value), montant: Number(el('deposit-amount').value) });
    e.target.reset(); await loadWorkspace(); showToast('Demande d’acompte créée.', 'success');
  } catch (err) { alert(err.message); }
});

el('credit-form').addEventListener('submit', async e => {
  e.preventDefault();
  try { await Api.post('/pro/credit-notes', { facture_id: Number(el('credit-invoice').value), montant: Number(el('credit-amount').value), motif: el('credit-reason').value }); e.target.reset(); await loadWorkspace(); showToast('Avoir créé en brouillon.', 'success'); } catch (err) { alert(err.message); }
});
el('statement-form').addEventListener('submit', async e => {
  e.preventDefault();
  const clientId = el('statement-client').value;
  try {
    const data = await Api.get('/pro/clients/' + clientId + '/statement');
    setList('statement-result', '<div class="pro-statement-balance"><span>Solde client</span><strong>' + formatMontant(data.solde) + '</strong></div>' + data.factures.map(f => '<div class="pro-list-row"><div><strong>' + escapeHtml(f.numero) + '</strong><small>' + formatDate(f.date_emission) + ' · ' + escapeHtml(f.statut) + '</small></div><span>' + formatMontant(f.total) + ' · payé net ' + formatMontant(f.montant_paye) + '</span></div>').join('') + '<h4>Paiements</h4>' + data.paiements.map(p => '<div class="pro-list-row"><span>' + escapeHtml(p.numero) + ' · ' + escapeHtml(p.methode) + '</span><strong>' + formatMontant(p.montant) + '</strong></div>').join('') + '<h4>Remboursements exécutés</h4>' + (data.remboursements || []).map(r => '<div class="pro-list-row"><span>' + escapeHtml(r.numero) + ' · ' + escapeHtml(r.reference_prestataire || r.motif) + '</span><strong>−' + formatMontant(r.montant) + '</strong></div>').join(''));
  } catch (err) { alert(err.message); }
});
el('link-form').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const result = await Api.post('/pro/payment-links', { facture_id: Number(el('link-invoice').value), montant: Number(el('link-amount').value), expire_jours: el('link-expiry').value || null });
    currentPaymentLink = result.url;
    el('new-payment-link').hidden = false;
    el('new-payment-link').innerHTML = '<strong>Lien créé</strong><p><a href="' + escapeHtml(result.url) + '" target="_blank" rel="noopener">' + escapeHtml(result.url) + '</a></p><img alt="QR code de paiement" src="' + result.qr_code + '" style="width:180px;height:180px;object-fit:contain;" /><p class="pro-note">Demande de paiement à partager. Le paiement doit être confirmé via le prestataire ou enregistré manuellement après vérification.</p><button class="btn btn-sm btn-outline" type="button" data-sf-click="copyPaymentLink">Copier le lien</button>';
    await loadWorkspace();
  } catch (err) { alert(err.message); }
});
el('invite-role').addEventListener('change', () => { el('invite-custom-role-wrap').hidden = el('invite-role').value !== 'personnalise'; });
el('invite-form').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const role = el('invite-role').value;
    const customRole = role === 'personnalise' ? customRolesCache.find(r => String(r.id) === String(el('invite-custom-role').value)) : null;
    if (role === 'personnalise' && !customRole) return alert('Choisissez un rôle personnalisé enregistré.');
    const payload = { email: el('invite-email').value, role };
    if (customRole) payload.permissions = customRole.permissions || [];
    const result = await Api.post('/pro/team/invitations', payload);
    el('invite-result').hidden = false;
    el('invite-result').innerHTML = '<strong>Invitation créée</strong><p>' + escapeHtml(result.message || 'Le lien a été placé dans la file d’envoi sécurisée.') + '</p>';
    e.target.reset(); await loadWorkspace();
  } catch (err) { alert(err.message); }
});
el('role-form').addEventListener('submit', async e => {
  e.preventDefault();
  const permissions = Array.from(e.target.querySelectorAll('input[type=checkbox]:checked')).map(i => i.value);
  try { await Api.post('/pro/team/roles', { nom: el('role-name').value, permissions }); e.target.reset(); await loadWorkspace(); showToast('Rôle enregistré.', 'success'); } catch (err) { alert(err.message); }
});
el('establishment-form').addEventListener('submit', async e => {
  e.preventDefault();
  try { await Api.post('/pro/establishments', { nom: el('establishment-name').value, code: el('establishment-code').value, adresse: el('establishment-address').value }); e.target.reset(); await loadWorkspace(); } catch (err) { alert(err.message); }
});
el('register-form').addEventListener('submit', async e => {
  e.preventDefault();
  try { await Api.post('/pro/cash/registers', { nom: el('register-name').value, etablissement_id: el('register-branch').value || null, solde_initial: Number(el('register-balance').value) }); e.target.reset(); await loadWorkspace(); } catch (err) { alert(err.message); }
});
el('cash-operation-form').addEventListener('submit', async e => {
  e.preventDefault();
  try { await Api.post('/pro/cash/registers/' + el('cash-register').value + '/operations', { type: el('cash-type').value, montant: Number(el('cash-amount').value), motif: el('cash-reason').value }); e.target.reset(); await loadWorkspace(); } catch (err) { alert(err.message); }
});
async function fileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Lecture du fichier impossible.'));
    reader.readAsDataURL(file);
  });
}
el('document-form').addEventListener('submit', async e => {
  e.preventDefault();
  const file = el('document-file').files[0];
  if (!file) return;
  try {
    const content = await fileAsDataUrl(file);
    await Api.post('/pro/documents', { nom_fichier: file.name, mime_type: file.type, contenu_base64: content, facture_id: el('document-invoice').value || null, client_id: el('document-client').value || null });
    e.target.reset(); await loadWorkspace(); showToast('Document archivé.', 'success');
  } catch (err) { alert(err.message); }
});
el('signature-form').addEventListener('submit', async e => {
  e.preventDefault();
  const file = el('signature-file').files[0], id = el('signature-document').value;
  if (!file || !id) return;
  try {
    const data = await fileAsDataUrl(file);
    await Api.post('/pro/documents/' + id + '/signature', { nom: el('signature-name').value, signature_data: data });
    e.target.reset(); await loadWorkspace(); showToast('Signature interne enregistrée.', 'success');
  } catch (err) { alert(err.message); }
});
el('automation-form').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    await Api.post('/pro/automations', { type: 'relance_impayes_email', nom: el('automation-name').value, configuration: { jours_retard: Number(el('automation-days').value), frequence_jours: Number(el('automation-frequency').value) } });
    e.target.reset(); await loadWorkspace(); showToast('Automatisation enregistrée.', 'success');
  } catch (err) { alert(err.message); }
});
el('api-key-form').addEventListener('submit', async e => {
  e.preventDefault();
  const scopes = Array.from(e.target.querySelectorAll('input[type=checkbox]:checked')).map(i => i.value);
  try {
    const result = await Api.post('/pro/integrations/api-keys', { nom: el('api-key-name').value, scopes });
    el('api-key-result').hidden = false;
    el('api-key-result').innerHTML = '<strong>Clé API créée</strong><p><code>' + escapeHtml(result.token) + '</code></p><p>Copiez-la maintenant. Elle ne sera plus affichée.</p>';
    e.target.reset(); await loadWorkspace();
  } catch (err) { alert(err.message); }
});
el('webhook-form').addEventListener('submit', async e => {
  e.preventDefault();
  const evenements = Array.from(e.target.querySelectorAll('input[type=checkbox]:checked')).map(i => i.value);
  try {
    const result = await Api.post('/pro/integrations/webhooks', { url: el('webhook-url').value, evenements });
    alert('Webhook créé. Secret de signature à conserver : ' + result.secret);
    e.target.reset(); await loadWorkspace();
  } catch (err) { alert(err.message); }
});

loadWorkspace();
