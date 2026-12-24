  requireAuthPage();
  renderSidebar('factures');

  let currentStatut = '';
  let currentPage = 1;

  async function load(page) {
    if (page !== undefined) currentPage = page;
    const qs = new URLSearchParams({ type: 'facture', page: currentPage });
    if (currentStatut) qs.set('statut', currentStatut);
    const { factures, pagination } = await Api.get('/factures?' + qs.toString());
    renderBillingRows(factures);
    renderPagination('pagination', pagination, (p) => load(p));
  }

  function filterStatut(s) {
    currentStatut = s;
    document.querySelectorAll('[data-filter]').forEach(b => {
      const active = b.dataset.filter === s;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    load(1);
  }

  function openPayModal(id) {
    // reset() doit précéder l'assignation : il restaure chaque contrôle à sa valeur par
    // défaut, et le champ caché #pay-facture-id n'a pas d'attribut value (il repasserait à '').
    document.getElementById('pay-form').reset();
    document.getElementById('pay-facture-id').value = id;
    document.getElementById('pay-error').innerHTML = '';
    const facture = (window.__sfBillingInvoices || []).find(item => String(item.id) === String(id));
    const context = document.getElementById('pay-context');
    const amount = document.getElementById('pay-montant');
    const hint = document.getElementById('pay-remaining-hint');
    if (facture) {
      const restant = facture.solde_restant !== undefined && facture.solde_restant !== null
        ? Math.max(0, Number(facture.solde_restant) || 0)
        : Math.max(0, Math.round((Number(facture.total || 0) - Number(facture.montant_paye || 0) + Number.EPSILON) * 100) / 100);
      document.getElementById('pay-currency').textContent = facture.devise || 'FCFA';
      context.innerHTML = '<span>Facture <strong>' + escapeHtml(facture.numero) + '</strong></span><span>Client : ' + escapeHtml(facture.client_nom || '—') + '</span><span class="payment-context-balance">Solde restant : <strong>' + formatMontant(restant, facture.devise) + '</strong></span>';
      amount.max = String(restant);
      amount.value = restant > 0 ? String(restant) : '';
      hint.textContent = restant > 0 ? 'Vous pouvez enregistrer un règlement partiel ou total.' : '';
    } else {
      context.textContent = '';
      amount.removeAttribute('max');
      hint.textContent = '';
    }
    document.getElementById('pay-modal').style.display = 'flex';
  }
  function closePayModal() { document.getElementById('pay-modal').style.display = 'none'; }

  document.getElementById('pay-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('pay-facture-id').value;
    const restore = setButtonLoading(e.target.querySelector('button[type=submit]'), 'Enregistrement…');
    try {
      await Api.post(`/factures/${id}/paiements`, {
        montant: parseFloat(document.getElementById('pay-montant').value),
        methode: document.getElementById('pay-methode').value,
        reference: document.getElementById('pay-reference').value
      });
      closePayModal();
      load().catch(err => alert(err.message));
    } catch (err) {
      document.getElementById('pay-error').innerHTML = `<div class="error-box">${escapeHtml(err.message)}</div>`;
    } finally {
      restore();
    }
  });

  function printFacture(id) {
    window.open(`facture-detail.html?id=${id}`, '_blank');
  }

  function openSendModal(id, clientEmail, action) {
    document.getElementById('send-modal-title').textContent = action === 'relancer' ? 'Envoyer une relance' : 'Envoyer par email';
    document.getElementById('send-facture-id').value = id;
    document.getElementById('send-action').value = action;
    document.getElementById('send-email').value = clientEmail || '';
    document.getElementById('send-error').innerHTML = '';
    document.getElementById('send-modal').style.display = 'flex';
  }
  function closeSendModal() { document.getElementById('send-modal').style.display = 'none'; }

  document.getElementById('send-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('send-facture-id').value;
    const action = document.getElementById('send-action').value;
    const email = document.getElementById('send-email').value;
    const restore = setButtonLoading(e.target.querySelector('button[type=submit]'), 'Envoi en cours…');
    try {
      const { sent_to } = await Api.post(`/factures/${id}/${action}`, { email });
      closeSendModal();
      showSuccessNotice(`Email envoyé à ${sent_to} ✓`);
    } catch (err) {
      document.getElementById('send-error').innerHTML = `<div class="error-box">${escapeHtml(err.message)}</div>`;
    } finally {
      restore();
    }
  });

  async function dupliquerFacture(id) {
    try {
      const { facture } = await Api.post(`/factures/${id}/dupliquer`, {});
      load().catch(err => alert(err.message));
      showSuccessNotice(`Facture dupliquée : ${facture.numero} ✓`);
    } catch (err) {
      showFatalError(err.message);
    }
  }

  loadBillingSummary();
  load().catch(err => showFatalError(err.message));
