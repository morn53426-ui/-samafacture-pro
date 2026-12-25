  requireAuthPage();
  renderSidebar('clients');

  let clients = [];
  let currentPage = 1;
  let currentQuery = new URLSearchParams(location.search).get('q') || '';
  document.getElementById('search').value = currentQuery;

  async function load(q, page) {
    if (q !== undefined) currentQuery = q;
    if (page !== undefined) currentPage = page;
    const qs = new URLSearchParams({ page: currentPage });
    if (currentQuery) qs.set('q', currentQuery);
    const { clients: rows, pagination } = await Api.get('/clients?' + qs.toString());
    clients = rows;
    // Badges d'état hors ligne : matcher avec state.items
    const offlineItems = (Api.Offline && Api.Offline.state && Api.Offline.state.items) || [];
    renderTable(offlineItems);
    renderPagination('pagination', pagination, (p) => load(undefined, p));
  }

  function renderTable(offlineItems = []) {
    const offlineMap = new Map();
    offlineItems.forEach(item => {
      offlineMap.set(String(item.id), item);
    });
    document.getElementById('clients-body').innerHTML = clients.length ? clients.map(c => {
      const offline = offlineMap.get(String(c.id)) || {};
      const isFailed = offline.status === 'failed';
      const isPending = offline.status === 'pending' && !isFailed;
      const badgeHtml = isFailed
        ? `<span class="offline-badge offline-badge-failed" title="Échec : ${offline.error || ''}">Échec</span>`
        : isPending
          ? `<span class="offline-badge offline-badge-pending" title="En attente">En attente</span>`
          : '';
      const canEditDelete = isPending ? '' : (isFailed
        ? `data-action="retry" data-id="${c.id}" class="btn-action-retry"`
        : `data-action="never-attempt" title="Cette saisie n'a pas encore été envoyée au serveur" aria-label="Non envoyée"`);
      return `
        <tr class="row-clickable" tabindex="0" role="button" aria-label="Modifier ${escapeHtml(c.nom)}"
            ${sfClick('editClient', c.id)}${sfKeydown('editClient', c.id)}>
          <td data-label="Client">
            <div class="client-cell">
              <div class="avatar" style="width:32px;height:32px;font-size:0.72rem;">${escapeHtml(initials(c.nom))}</div>
              <div class="client-name">${escapeHtml(c.nom)}</div>
            </div>
            ${badgeHtml}
          </td>
        <td data-label="Contact">${escapeHtml(c.telephone || c.email) || '—'}</td>
        <td data-label="Montant dû" class="mono" style="color:${c.total_du > 0 ? 'var(--clay-text)' : 'var(--ink-soft)'};">${formatMontant(c.total_du)}</td>
        <td data-label="Total facturé" class="mono">${formatMontant(c.total_facture)}</td>
        <td data-label="Actions" style="text-align:right;" data-sf-stop="true">
          ${isPending ? `
            <button class="btn btn-sm btn-outline" ${sfClick('editClient', c.id)}>${Icon('edit-3')} Modifier</button>
            <button class="btn btn-sm btn-danger" data-action="retry" data-id="${c.id}">${Icon('repeat')} Réessayer</button>
            <button class="btn btn-sm btn-danger" data-action="discard" data-id="${c.id}">${Icon('trash-2')} Supprimer</button>
          ` : isFailed ? `
            <button class="btn btn-sm btn-outline" ${sfClick('editClient', c.id)}>${Icon('edit-3')} Modifier</button>
            <button class="btn btn-sm btn-danger" data-action="retry" data-id="${c.id}">${Icon('repeat')} Réessayer</button>
            <button class="btn btn-sm btn-danger" data-action="discard" data-id="${c.id}">${Icon('trash-2')} Supprimer</button>
          ` : `
            <button class="btn btn-sm btn-outline" ${sfClick('editClient', c.id)}>${Icon('edit-3')} Modifier</button>
            <button class="btn btn-sm btn-danger" ${sfClick('deleteClient', c.id)}>${Icon('trash-2')} Supprimer</button>
          `}
        </td>
      </tr>
    `).join('') : `<tr><td colspan="5"><div class="empty-state"><div class="ic">${Icon('users')}</div>Aucun client. Ajoutez votre premier client !</div></td></tr>`;
  }

  document.getElementById('search').addEventListener('input', (e) => load(e.target.value, 1));

  function openModal() {
    document.getElementById('modal-title').textContent = 'Nouveau client';
    document.getElementById('client-form').reset();
    document.getElementById('client-id').value = '';
    document.getElementById('modal-error').innerHTML = '';
    document.getElementById('modal').style.display = 'flex';
  }
  function closeModal() { document.getElementById('modal').style.display = 'none'; }

  function editClient(id) {
    const c = clients.find(c => c.id === id);
    document.getElementById('modal-title').textContent = 'Modifier le client';
    document.getElementById('client-id').value = c.id;
    document.getElementById('nom').value = c.nom || '';
    document.getElementById('telephone').value = c.telephone || '';
    document.getElementById('whatsapp').value = c.whatsapp || '';
    document.getElementById('email').value = c.email || '';
    document.getElementById('adresse').value = c.adresse || '';
    document.getElementById('notes').value = c.notes || '';
    document.getElementById('modal-error').innerHTML = '';
    document.getElementById('modal').style.display = 'flex';
  }

  async function deleteClient(id) {
    if (!confirm('Supprimer ce client ? Toutes ses factures et devis associés seront également supprimés définitivement.')) return;
    try {
      await Api.del(`/clients/${id}`);
      load().catch(err => alert(err.message));
    } catch (err) {
      alert(err.message);
    }
  }

  document.getElementById('client-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('client-id').value;
    const payload = {
      nom: document.getElementById('nom').value,
      telephone: document.getElementById('telephone').value,
      whatsapp: document.getElementById('whatsapp').value,
      email: document.getElementById('email').value,
      adresse: document.getElementById('adresse').value,
      notes: document.getElementById('notes').value
    };
    const restore = setButtonLoading(e.target.querySelector('button[type=submit]'), 'Enregistrement…');
    try {
      if (id) await Api.put(`/clients/${id}`, payload);
      else await Api.post('/clients', payload);
      closeModal();
      load().catch(err => alert(err.message));
    } catch (err) {
      document.getElementById('modal-error').innerHTML = `<div class="error-box">${escapeHtml(err.message)}</div>`;
    } finally {
      restore();
    }
  });

  // Gestionnaire pour les actions dans la liste clients (réessayer, supprimer, non-envoyé)
  document.getElementById('clients-table').addEventListener('click', (e) => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const id = target.dataset.id;
    const action = target.dataset.action;
    if (action === 'retry') {
      // Réessayer l'élément dans la file offline
      if (window.confirm('Réessayer l\'envoi de ce client ? Il sera transmis au serveur.')) {
        Api.Offline && Api.Offline.retry && Api.Offline.retry(id);
        load().catch(err => alert(err.message));
      }
    } else if (action === 'discard') {
      // Supprimer de la file sans envoyer au serveur
      if (window.confirm('Supprimer définitivement cet client de la file hors ligne ? Il ne sera pas envoyé au serveur.')) {
        Api.Offline && Api.Offline.deleteQueued && Api.Offline.deleteQueued(id);
        load().catch(err => alert(err.message));
      }
    } else if (action === 'never-attempt') {
      // Informations : cette saisie n'a pas encore été envoyée
      showToast('Cette saisie n\'a pas encore été envoyée au serveur', 'info');
    }
  });

  load().catch(err => showFatalError(err.message));
