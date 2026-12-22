  requireAuthPage();
  renderSidebar('devis');

  let currentPage = 1;
  async function load(page) {
    if (page !== undefined) currentPage = page;
    const { factures, pagination } = await Api.get(`/factures?type=devis&page=${currentPage}`);
    window.__sfBillingQuotes = factures;
    document.getElementById('devis-body').innerHTML = factures.length ? factures.map(f => `
      <tr>
        <td data-label="N°" class="mono">${escapeHtml(f.numero)}</td>
        <td data-label="Client">${escapeHtml(f.client_nom)}</td>
        <td data-label="Émission">${formatDate(f.date_emission)}</td>
        <td data-label="Total" class="mono">${formatMontant(f.total, f.devise)}</td>
        <td data-label="Statut">${statutBadge(f.statut)}</td>
        <td data-label="Actions" class="devis-actions-cell">
          <button class="btn btn-sm btn-outline" ${sfClick('printFacture', f.id)}>${Icon('printer')} Imprimer</button>
          <button class="btn btn-sm btn-outline" ${sfClick('openSendModal', f.id, f.client_email || '')}>${Icon('mail')} Email</button>
          <button class="btn btn-sm btn-outline is-whatsapp" title="Partager par WhatsApp" ${sfClick('partagerDevis', f.id)}>${Icon('message-circle')} WhatsApp</button>
          <button class="btn btn-sm btn-outline" ${sfClick('dupliquerDevis', f.id)}>${Icon('copy')} Dupliquer</button>
          <button class="btn btn-sm btn-primary" ${sfClick('transformer', f.id)}>${Icon('arrow-right')} Facture</button>
        </td>
      </tr>
    `).join('') : `<tr><td colspan="6"><div class="empty-state"><div class="ic">${Icon('file-stack')}</div>Aucun devis pour l'instant</div></td></tr>`;
    renderPagination('pagination', pagination, (p) => load(p));
  }

  let quoteToTransformId = null;

  async function transformer(id) {
    const modal = document.getElementById('quote-warehouse-modal');
    const select = document.getElementById('quote-warehouse-select');
    const error = document.getElementById('quote-warehouse-error');
    const button = document.getElementById('confirm-quote-warehouse');
    error.innerHTML = '';
    button.disabled = true;
    select.innerHTML = '<option value="">Chargement des entrepôts…</option>';
    try {
      const { entrepots } = await Api.get('/pro/warehouses');
      const activeWarehouses = (entrepots || []).filter(item => Number(item.actif) === 1);
      select.innerHTML = '<option value="">Sélectionner un entrepôt</option>' +
        activeWarehouses.map(item => `<option value="${Number(item.id)}">${escapeHtml(item.nom)}${Number(item.par_defaut) === 1 ? ' (principal)' : ''}</option>`).join('');
      const preferred = activeWarehouses.find(item => Number(item.par_defaut) === 1) || activeWarehouses[0];
      if (!preferred) throw new Error('Aucun entrepôt actif. Créez ou réactivez un entrepôt avant de convertir ce devis.');
      select.value = String(preferred.id);
      quoteToTransformId = Number(id);
      button.disabled = false;
      modal.style.display = 'flex';
    } catch (err) {
      showFatalError(err.message);
    }
  }

  function closeQuoteWarehouseModal() {
    document.getElementById('quote-warehouse-modal').style.display = 'none';
    quoteToTransformId = null;
  }

  document.getElementById('confirm-quote-warehouse').addEventListener('click', async () => {
    const select = document.getElementById('quote-warehouse-select');
    const button = document.getElementById('confirm-quote-warehouse');
    const error = document.getElementById('quote-warehouse-error');
    const entrepotId = Number(select.value);
    if (!Number.isSafeInteger(entrepotId) || entrepotId <= 0 || !quoteToTransformId) {
      error.innerHTML = '<div class="error-box">Sélectionnez un entrepôt valide.</div>';
      return;
    }
    const restore = setButtonLoading(button, 'Conversion en cours…');
    try {
      await Api.post(`/factures/${quoteToTransformId}/transformer-en-facture`, { entrepot_id: entrepotId });
      closeQuoteWarehouseModal();
      location.href = 'factures.html';
    } catch (err) {
      error.innerHTML = `<div class="error-box">${escapeHtml(err.message)}</div>`;
    } finally {
      restore();
    }
  });

  function partagerDevis(id) {
    return partagerDocumentWhatsApp((window.__sfBillingQuotes || []).find(item => Number(item.id) === Number(id)));
  }

  function printFacture(id) {
    window.open(`facture-detail.html?id=${id}`, '_blank');
  }

  function openSendModal(id, clientEmail) {
    document.getElementById('send-facture-id').value = id;
    document.getElementById('send-email').value = clientEmail || '';
    document.getElementById('send-error').innerHTML = '';
    document.getElementById('send-modal').style.display = 'flex';
  }
  function closeSendModal() { document.getElementById('send-modal').style.display = 'none'; }

  document.getElementById('send-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('send-facture-id').value;
    const email = document.getElementById('send-email').value;
    const restore = setButtonLoading(e.target.querySelector('button[type=submit]'), 'Envoi en cours…');
    try {
      const { sent_to } = await Api.post(`/factures/${id}/envoyer`, { email });
      closeSendModal();
      showSuccessNotice(`Email envoyé à ${sent_to} ✓`);
    } catch (err) {
      document.getElementById('send-error').innerHTML = `<div class="error-box">${escapeHtml(err.message)}</div>`;
    } finally {
      restore();
    }
  });

  async function dupliquerDevis(id) {
    try {
      const { facture } = await Api.post(`/factures/${id}/dupliquer`, {});
      load().catch(err => alert(err.message));
      showSuccessNotice(`Devis dupliqué : ${facture.numero} ✓`);
    } catch (err) {
      showFatalError(err.message);
    }
  }

  load().catch(err => showFatalError(err.message));
