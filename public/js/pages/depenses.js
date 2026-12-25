  requireAuthPage();
  renderSidebar('depenses');

  let depenses = [];
  async function load() {
    const { depenses: rows } = await Api.get('/depenses');
    depenses = rows;
    // Badges d état hors ligne : matcher avec state.items
    const offlineItems = (Api.Offline && Api.Offline.state && Api.Offline.state.items) || [];
    // Construction de la table avec badges offline
    document.getElementById('depenses-body').innerHTML = depenses.length ? depenses.map(d => {
      const offline = offlineItems.find(o => String(o.id) === String(d.id)) || {};
      const isFailed = offline.status === 'failed';
      const isPending = offline.status === 'pending' && !isFailed;
      const badgeHtml = isFailed
        ? `<span class="offline-badge offline-badge-failed" title="Échec : ${offline.error || ''}">Échec</span>`
        : isPending
          ? `<span class="offline-badge offline-badge-pending" title="En attente">En attente</span>`
          : '';
      const actionButtons = isPending
        ? `<button class="btn btn-sm btn-outline" data-action="retry" data-id="${d.id}">${Icon('repeat')} Réessayer</button>
            <button class="btn btn-sm btn-danger" data-action="discard" data-id="${d.id}">${Icon('trash-2')} Supprimer</button>`
        : isFailed
          ? `<button class="btn btn-sm btn-outline" data-action="retry" data-id="${d.id}">${Icon('repeat')} Réessayer</button>
            <button class="btn btn-sm btn-danger" data-action="discard" data-id="${d.id}">${Icon('trash-2')} Supprimer</button>`
          : `${Number(d.comptabilisee) ? '<span class="workspace-data-type">Comptabilisée</span>' : `<button class="btn btn-sm btn-outline" data-action="edit" data-id="${d.id}">${Icon('edit-3')} Modifier</button> <button class="btn btn-sm btn-danger" data-action="delete" data-id="${d.id}">${Icon('trash-2')} Supprimer</button>`}`;
      return `
        <tr>
          <td data-label="Libellé" class="depense-libelle">${escapeHtml(d.libelle)}</td>
          <td data-label="Catégorie">${escapeHtml(d.categorie) || '—'}</td>
          <td data-label="Règlement">${d.mode_reglement === 'banque' ? 'Banque (521)' : 'Caisse (571)'}</td>
          <td data-label="Date">${formatDate(d.date_depense)}</td>
          <td data-label="Montant" class="mono" style="color:var(--clay-text);">${formatMontant(d.montant)}</td>
          <td data-label="Actions" class="depense-actions-cell">
            ${actionButtons}
          </td>
        </tr>
    `).join('') : `<tr><td colspan="6"><div class="empty-state"><div class="ic">${Icon('wallet')}</div>Aucune dépense enregistrée</div></td></tr>`;
  }

  function openModal() {
    document.getElementById('modal-title').textContent = 'Nouvelle dépense';
    document.getElementById('depense-form').reset();
    document.getElementById('depense-id').value = '';
    document.getElementById('date_depense').value = dateCivileAujourdhui();
    document.getElementById('mode_reglement').value = 'caisse';
    document.getElementById('modal-error').innerHTML = '';
    document.getElementById('modal').style.display = 'flex';
  }
  function closeModal() { document.getElementById('modal').style.display = 'none'; }

  function editDepense(id) {
    const d = depenses.find(d => d.id === id);
    document.getElementById('modal-title').textContent = 'Modifier la dépense';
    document.getElementById('depense-id').value = d.id;
    document.getElementById('libelle').value = d.libelle;
    document.getElementById('montant').value = d.montant;
    document.getElementById('date_depense').value = d.date_depense;
    document.getElementById('categorie').value = d.categorie || '';
    document.getElementById('notes').value = d.notes || '';
    document.getElementById('mode_reglement').value = d.mode_reglement || 'caisse';
    document.getElementById('modal').style.display = 'flex';
  }

  async function deleteDepense(id) {
    if (!confirm('Supprimer cette dépense ?')) return;
    try {
      await Api.del(`/depenses/${id}`);
      load().catch(err => alert(err.message));
    } catch (err) {
      alert(err.message);
    }
  }

  document.getElementById('depense-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('depense-id').value;
    const payload = {
      libelle: document.getElementById('libelle').value,
      montant: parseFloat(document.getElementById('montant').value) || 0,
      date_depense: document.getElementById('date_depense').value,
      categorie: document.getElementById('categorie').value,
      mode_reglement: document.getElementById('mode_reglement').value,
      notes: document.getElementById('notes').value
    };
    const restore = setButtonLoading(e.target.querySelector('button[type=submit]'), 'Enregistrement…');
    try {
      if (id) await Api.put(`/depenses/${id}`, payload);
      else await Api.post('/depenses', payload);
      closeModal();
      load().catch(err => alert(err.message));
    } catch (err) {
      document.getElementById('modal-error').innerHTML = `<div class="error-box">${escapeHtml(err.message)}</div>`;
    } finally {
      restore();
    }
  });

  load().catch(err => showFatalError(err.message));

  // Gestionnaire pour les actions dans la liste des dépenses (réessayer, supprimer, modifier)
  document.getElementById('depenses-body').addEventListener('click', (e) => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const id = target.dataset.id;
    const action = target.dataset.action;
    if (action === 'retry') {
      if (window.confirm('Réessayer l\'envoi de cette dépense ? Il sera transmis au serveur.')) {
        Api.Offline && Api.Offline.retry && Api.Offline.retry(id);
        load().catch(err => alert(err.message));
      }
    } else if (action === 'discard') {
      if (window.confirm('Supprimer définitivement cette dépense de la file hors ligne ? Elle ne sera pas envoyée au serveur.')) {
        Api.Offline && Api.Offline.deleteQueued && Api.Offline.deleteQueued(id);
        load().catch(err => alert(err.message));
      }
    }
  });
