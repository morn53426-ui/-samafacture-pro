  requireAuthPage();
  renderSidebar('produits');

  let produits = [];
  let currentPage = 1;
  let companyCurrency = (Api.currentUser() || {}).devise || 'FCFA';
  let companyCurrencyLoaded = false;
  const ZERO_DECIMAL_CURRENCIES = new Set(['FCFA','XOF','XAF','BIF','CDF','DJF','KMF','GNF','RWF','UGX','JPY']);

  function currencyStep() {
    return ZERO_DECIMAL_CURRENCIES.has(String(companyCurrency || 'FCFA').toUpperCase()) ? '1' : '0.01';
  }

  async function syncCompanyCurrency() {
    if (!companyCurrencyLoaded) {
      companyCurrencyLoaded = true;
      try {
        const context = await Api.get('/pro/company-context');
        companyCurrency = context?.devise || companyCurrency;
      } catch (_) {
        // Les rôles sans accès aux paramètres internationaux gardent la devise de session.
      }
    }
    document.getElementById('currency-prix-ht').textContent = companyCurrency;
    document.getElementById('currency-prix-achat').textContent = companyCurrency;
    document.getElementById('prix_ht').step = currencyStep();
    document.getElementById('prix_achat').step = currencyStep();
  }
  async function load(page) {
    if (page !== undefined) currentPage = page;
    await syncCompanyCurrency();
    const { produits: rows, pagination } = await Api.get(`/produits?page=${currentPage}`);
    produits = rows;
    // Badges d état hors ligne : matcher avec state.items
    const offlineItems = (Api.Offline && Api.Offline.state && Api.Offline.state.items) || [];
    // Construction de la table avec badges offline
    document.getElementById('produits-body').innerHTML = produits.length ? produits.map(p => {
      const offline = offlineItems.find(o => String(o.id) === String(p.id)) || {};
      const isFailed = offline.status === 'failed';
      const isPending = offline.status === 'pending' && !isFailed;
      const badgeHtml = isFailed
        ? `<span class="offline-badge offline-badge-failed" title="Échec : ${offline.error || ''}">Échec</span>`
        : isPending
          ? `<span class="offline-badge offline-badge-pending" title="En attente">En attente</span>`
          : '';
      const actionButtons = isPending
        ? `<button class="btn btn-sm btn-outline" data-action="retry" data-id="${p.id}">${Icon('repeat')} Réessayer</button>
            <button class="btn btn-sm btn-danger" data-action="discard" data-id="${p.id}">${Icon('trash-2')} Supprimer</button>`
        : isFailed
          ? `<button class="btn btn-sm btn-outline" data-action="retry" data-id="${p.id}">${Icon('repeat')} Réessayer</button>
            <button class="btn btn-sm btn-danger" data-action="discard" data-id="${p.id}">${Icon('trash-2')} Supprimer</button>`
          : `<button class="${sfClick('editProduit', p.id)}">${Icon('edit-3')} Modifier</button>
            <button ${sfClick('deleteProduit', p.id)}>${Icon('trash-2')} Supprimer</button>`;
      return `
        <tr class="row-clickable" tabindex="0" role="button" aria-label="Modifier ${escapeHtml(p.nom)}"
            ${sfClick('editProduit', p.id)}${sfKeydown('editProduit', p.id)}>
          <td data-label="Nom" class="product-name">${escapeHtml(p.nom)}</td>
          <td data-label="Type">${p.type_catalogue === 'produit' ? 'Produit' : p.type_catalogue === 'service' ? 'Service' : 'Non classé'}</td>
          <td data-label="Référence" class="mono">${escapeHtml(p.reference) || '—'}</td>
          <td data-label="Prix HT" class="mono">${formatMontant(p.prix_ht, companyCurrency)}</td>
          <td data-label="Prix d'achat" class="mono">${formatMontant(p.prix_achat || 0, companyCurrency)}</td>
          <td data-label="TVA" class="mono">${p.tva}%</td>
          <td data-label="Stock" class="mono">${p.type_catalogue === 'service' ? '—' : p.stock}</td>
          <td data-label="Actions" style="text-align:right;" data-sf-stop="true">
            ${actionButtons}
          </td>
        </tr>
      `;
    }).join('') : `<tr><td colspan="8"><div class="empty-state"><div class="ic">${Icon('package')}</div>Aucune fiche dans le catalogue. Ajoutez un produit ou un service !</div></td></tr>`;
    renderPagination('pagination', pagination, (p) => load(p));
  }

  function syncCatalogueTypeFields() {
    const isService = document.getElementById('type_catalogue').value === 'service';
    const stockFields = document.getElementById('stock-fields');
    stockFields.hidden = isService;
    stockFields.setAttribute('aria-hidden', String(isService));
    for (const fieldId of ['stock', 'stock_minimum']) {
      const field = document.getElementById(fieldId);
      field.disabled = isService;
      if (isService) field.value = '0';
    }
  }

  document.getElementById('type_catalogue').addEventListener('change', syncCatalogueTypeFields);

  function openModal() {
    document.getElementById('modal-title').textContent = 'Nouvelle fiche du catalogue';
    document.getElementById('produit-form').reset();
    document.getElementById('produit-id').value = '';
    document.getElementById('type_catalogue').value = 'produit';
    document.getElementById('modal-error').innerHTML = '';
    syncCatalogueTypeFields();
    document.getElementById('modal').style.display = 'flex';
  }
  function closeModal() { document.getElementById('modal').style.display = 'none'; }

  function editProduit(id) {
    const p = produits.find(p => p.id === id);
    document.getElementById('modal-title').textContent = 'Modifier la fiche du catalogue';
    document.getElementById('produit-id').value = p.id;
    document.getElementById('type_catalogue').value = p.type_catalogue || 'non_classe';
    document.getElementById('nom').value = p.nom || '';
    document.getElementById('reference').value = p.reference || '';
    document.getElementById('prix_ht').value = p.prix_ht;
    document.getElementById('tva').value = p.tva;
    document.getElementById('prix_achat').value = p.prix_achat || 0;
    document.getElementById('stock').value = p.stock;
    document.getElementById('stock_minimum').value = p.stock_minimum || 0;
    document.getElementById('categorie').value = p.categorie || '';
    document.getElementById('description').value = p.description || '';
    syncCatalogueTypeFields();
    document.getElementById('modal').style.display = 'flex';
  }

  async function deleteProduit(id) {
    if (!confirm('Supprimer ce produit ?')) return;
    try {
      await Api.del(`/produits/${id}`);
      load().catch(err => alert(err.message));
    } catch (err) {
      alert(err.message);
    }
  }

  document.getElementById('produit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('produit-id').value;
    const catalogueType = document.getElementById('type_catalogue').value;
    const payload = {
      nom: document.getElementById('nom').value,
      type_catalogue: catalogueType,
      reference: document.getElementById('reference').value,
      prix_ht: parseFloat(document.getElementById('prix_ht').value) || 0,
      prix_achat: parseFloat(document.getElementById('prix_achat').value) || 0,
      tva: parseFloat(document.getElementById('tva').value) || 0,
      stock: catalogueType === 'service' ? 0 : (parseFloat(document.getElementById('stock').value) || 0),
      stock_minimum: catalogueType === 'service' ? 0 : (parseFloat(document.getElementById('stock_minimum').value) || 0),
      categorie: document.getElementById('categorie').value,
      description: document.getElementById('description').value
    };
    const restore = setButtonLoading(e.target.querySelector('button[type=submit]'), 'Enregistrement…');
    try {
      if (id) await Api.put(`/produits/${id}`, payload);
      else await Api.post('/produits', payload);
      closeModal();
      load().catch(err => alert(err.message));
    } catch (err) {
      document.getElementById('modal-error').innerHTML = `<div class="error-box">${escapeHtml(err.message)}</div>`;
    } finally {
      restore();
    }
  });

  load().catch(err => showFatalError(err.message));

  // Gestionnaire pour les actions dans la liste produits (réessayer, supprimer)
  document.getElementById('produits-body').addEventListener('click', (e) => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const id = target.dataset.id;
    const action = target.dataset.action;
    if (action === 'retry') {
      if (window.confirm('Réessayer l\'envoi de ce produit ? Il sera transmis au serveur.')) {
        Api.Offline && Api.Offline.retry && Api.Offline.retry(id);
        load().catch(err => alert(err.message));
      }
    } else if (action === 'discard') {
      if (window.confirm('Supprimer définitivement ce produit de la file hors ligne ? Il ne sera pas envoyé au serveur.')) {
        Api.Offline && Api.Offline.deleteQueued && Api.Offline.deleteQueued(id);
        load().catch(err => alert(err.message));
      }
    }
  });
