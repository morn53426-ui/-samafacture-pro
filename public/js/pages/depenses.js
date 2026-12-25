  requireAuthPage();
  renderSidebar('depenses');

  let depenses = [];
  async function load() {
    const { depenses: rows } = await Api.get('/depenses');
    depenses = rows;
    document.getElementById('depenses-body').innerHTML = depenses.length ? depenses.map(d => `
      <tr>
        <td data-label="Libellé" class="depense-libelle">${escapeHtml(d.libelle)}</td>
        <td data-label="Catégorie">${escapeHtml(d.categorie) || '—'}</td>
        <td data-label="Règlement">${d.mode_reglement === 'banque' ? 'Banque (521)' : 'Caisse (571)'}</td>
        <td data-label="Date">${formatDate(d.date_depense)}</td>
        <td data-label="Montant" class="mono" style="color:var(--clay-text);">${formatMontant(d.montant)}</td>
        <td data-label="Actions" class="depense-actions-cell">
          ${Number(d.comptabilisee) ? '<span class="workspace-data-type">Comptabilisée</span>' : `<button class="btn btn-sm btn-outline" ${sfClick('editDepense', d.id)}>${Icon('edit-3')} Modifier</button> <button class="btn btn-sm btn-danger" ${sfClick('deleteDepense', d.id)}>${Icon('trash-2')} Supprimer</button>`}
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
