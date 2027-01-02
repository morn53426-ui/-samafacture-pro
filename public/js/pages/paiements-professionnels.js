requireAuthPage();
renderSidebar('paiements-pro');
const $ = id => document.getElementById(id);
let gatewayData = [];
let activePermissions=[];
function can(permission){
  const implied={'invoices.read':'invoices.write','integrations.read':'integrations.manage','payments.read':'payments.write'};
  return activePermissions.includes('*')||activePermissions.includes(permission)||
    Boolean(implied[permission]&&activePermissions.includes(implied[permission]));
}
function applyPaymentPermissions(){
  const canGateway=can('integrations.read')||can('integrations.manage');
  const canCheckout=can('invoices.read')&&can('payments.write');
  $('payment-gateway-section').hidden=!canGateway;
  $('gateway-form').hidden=!can('integrations.manage');
  $('payment-checkout-section').hidden=!canCheckout;
  $('payments-access-denied').hidden=canGateway||canCheckout;
}
activePermissions=[];
applyPaymentPermissions();
function showGatewayFields() {
  const wave = $('gateway-provider').value === 'wave';
  $('wave-fields').hidden = !wave;
  $('wave-secret-field').hidden = !wave;
  $('flutterwave-fields').hidden = $('gateway-provider').value !== 'flutterwave';
}
$('gateway-provider').addEventListener('change', showGatewayFields);
showGatewayFields();
async function loadGateways() {
  if(!can('integrations.read')&&!can('integrations.manage'))return;
  const data = await Api.get('/pro/payment-gateways');
  gatewayData = data.gateways || [];
  $('gateway-status').innerHTML = gatewayData.length
    ? gatewayData.map(g => '<div class="pro-list-row"><strong>' + escapeHtml(g.fournisseur.toUpperCase()) + '</strong><span>' + (g.actif ? 'Configuré' : 'Désactivé') + ' · ' + escapeHtml(g.mode || 'live') + ' · secrets masqués</span></div>').join('')
    : '<p class="pro-muted">Aucun compte marchand configuré.</p>';
  if (!data.encryption_ready) $('gateway-status').innerHTML += '<p class="pro-note" style="color:var(--danger)">DATA_ENCRYPTION_KEY est absente sur le serveur : ajoutez-la avant de stocker des identifiants.</p>';
}
$('gateway-form').addEventListener('submit', async event => {
  event.preventDefault();
  if(!can('integrations.manage'))return;
  const provider = $('gateway-provider').value;
  const payload = provider === 'wave'
    ? { api_key: $('wave-key').value, signing_secret: $('wave-secret').value }
    : { secret_key: $('flw-secret').value, webhook_hash: $('flw-hash').value };
  try {
    await Api.put('/pro/payment-gateways/' + provider, payload);
    $('gateway-form').reset(); showGatewayFields(); await loadGateways();
    showToast('Compte marchand enregistré de manière chiffrée.', 'success');
  } catch (err) { showToast(err.message, 'error'); }
});
async function loadInvoices() {
  if(!can('invoices.read')||!can('payments.write'))return;
  const data = await Api.get('/factures?type=facture');
  const balanceDue = f => f.solde_restant !== undefined && f.solde_restant !== null
    ? Math.max(0, Number(f.solde_restant) || 0)
    : Math.max(0, Number(f.total) - Number(f.montant_paye));
  const invoices = (data.factures || []).filter(f => !f.offline_pending && f.statut !== 'annulee' && balanceDue(f) > 0);
  $('checkout-invoice').innerHTML = '<option value="">Sélectionner une facture</option>' + invoices.map(f =>
    '<option value="' + Number(f.id) + '">' + escapeHtml(f.numero) + ' · ' + escapeHtml(f.client_nom || '') + ' · Solde ' + formatMontant(balanceDue(f), f.devise) + '</option>'
  ).join('');
}
$('checkout-form').addEventListener('submit', async event => {
  event.preventDefault();
  if(!can('payments.write')||!can('invoices.read'))return;
  const invoiceId = Number($('checkout-invoice').value);
  if (!invoiceId) return;
  try {
    const result = await Api.post('/pro/invoices/' + invoiceId + '/checkout', { fournisseur: $('checkout-provider').value });
    $('checkout-result').innerHTML = '<div class="pro-list-row"><div><strong>Lien de paiement créé</strong><small>' + escapeHtml(result.fournisseur.toUpperCase()) + ' · ' + formatMontant(result.montant, result.devise) + ' · expire après ' + Number(result.expires_in_minutes) + ' min</small></div><a class="btn btn-primary" href="' + escapeHtml(result.checkout_url) + '" target="_blank" rel="noopener noreferrer">Ouvrir le paiement</a></div><p class="pro-note">La redirection de retour ne confirme pas le paiement. Le statut est mis à jour uniquement après webhook signé et vérification auprès du prestataire.</p>';
  } catch (err) { showToast(err.message, 'error'); }
});
async function initializePaymentWorkspace(){
  const companies=await Api.get('/pro/team/companies');
  activePermissions=Array.isArray(companies.permissions)?companies.permissions:[];
  applyPaymentPermissions();
  await Promise.all([loadGateways(),loadInvoices()]);
}
initializePaymentWorkspace().catch(err => showFatalError(err.message));
