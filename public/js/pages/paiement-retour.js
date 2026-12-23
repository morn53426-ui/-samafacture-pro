const reference = new URLSearchParams(location.search).get('reference') || '';
const state = document.getElementById('payment-state');
async function refreshPayment() {
  if (!/^[a-f0-9]{64}$/.test(reference)) { state.textContent = 'Référence de paiement invalide.'; return; }
  state.textContent = 'Vérification auprès du serveur…';
  try {
    const response = await fetch(sunupilotApiUrl('payment-webhooks/' + encodeURIComponent(reference) + '/status'), { cache: 'no-store', headers: { 'Accept': 'application/json' } });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'État indisponible.');
    const p = result.checkout;
    const paid = p.statut === 'payee';
    const pending = p.statut === 'en_attente' || p.statut === 'creation';
    state.innerHTML = '<div class="pro-list-row"><div><strong>' + (paid ? 'Paiement confirmé' : pending ? 'Paiement en cours de confirmation' : 'Paiement non confirmé') + '</strong><small>Facture ' + escapeHtml(p.facture_numero) + ' · ' + escapeHtml(p.entreprise_nom) + '</small></div><strong>' + formatMontant(p.montant,p.devise) + '</strong></div><p class="pro-note">' + (paid ? 'Le paiement a été confirmé par le prestataire et enregistré dans le système.' : pending ? 'Ne payez pas une deuxième fois. Actualisez à nouveau dans quelques instants ou contactez l’entreprise si le statut ne change pas.' : 'Aucun encaissement n’a été confirmé. Contactez l’entreprise pour une nouvelle demande de paiement.') + '</p>';
  } catch (err) {
    state.textContent = err.message;
  }
}
function escapeHtml(value) { return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch])); }
function formatMontant(value,currency) { return new Intl.NumberFormat('fr-FR',{maximumFractionDigits:0}).format(Number(value)||0) + ' ' + (currency || 'XOF'); }
document.getElementById('refresh-payment').addEventListener('click',refreshPayment);
refreshPayment();
