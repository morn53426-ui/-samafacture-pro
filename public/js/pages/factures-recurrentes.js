  requireAuthPage();
  renderSidebar('factures-recurrentes');

  let recurrentes = [];
  let clients = [];
  let produits = [];
  let ligneCount = 0;
  let accountTimezone = 'Africa/Dakar';

  const freqLabels = { hebdomadaire: 'Hebdomadaire', mensuelle: 'Mensuelle', annuelle: 'Annuelle' };

  async function load() {
    const [
      { recurrentes: rows },
      { clients: c },
      { produits: p },
      { user }
    ] = await Promise.all([
      Api.get('/factures-recurrentes'),
      Api.get('/clients'),
      Api.get('/produits'),
      Api.get('/auth/me')
    ]);
    recurrentes = rows;
    clients = c.filter(x => !x.offline_pending);
    produits = p.filter(x => !x.offline_pending);
    accountTimezone = user?.fuseau_horaire || 'Africa/Dakar';
    renderTable();
  }

  function renderTable() {
    document.getElementById('recurrentes-body').innerHTML = recurrentes.length ? recurrentes.map(r => `
      <tr>
        <td data-label="Libellé" style="font-weight:600;">${escapeHtml(r.libelle)}</td>
        <td data-label="Client">${escapeHtml(r.client_nom)}</td>
        <td data-label="Fréquence">${freqLabels[r.frequence] || r.frequence}</td>
        <td data-label="Prochaine génération">${formatDate(r.prochaine_date)}</td>
        <td data-label="Générées" class="mono">${r.factures_generees}</td>
        <td data-label="Statut">
          <span class="badge ${r.actif ? 'badge-payee' : 'badge-annulee'}">${r.actif ? 'Active' : 'En pause'}</span>
          ${Number(r.envoi_auto_email) === 1 ? '<small class="subscription-overline">Email auto activé</small>' : ''}
        </td>
        <td style="text-align:right; white-space:nowrap;">
          <button class="btn btn-sm btn-outline" ${sfClick('modifierRecurrente', r.id)} title="Modifier ce modèle">${Icon('edit-2')} Modifier</button>
          <button class="btn btn-sm btn-outline" ${sfClick('genererMaintenant', r.id)} title="Générer une facture immédiatement">${Icon('file-plus')} Générer maintenant</button>
          <button class="btn btn-sm btn-outline" ${sfClick('toggleActif', r.id, r.actif ? 0 : 1)}>${Icon(r.actif ? 'pause-circle' : 'play-circle')} ${r.actif ? 'Mettre en pause' : 'Réactiver'}</button>
          <button class="btn btn-sm btn-danger" ${sfClick('deleteRecurrente', r.id)}>${Icon('trash-2')} Supprimer</button>
        </td>
      </tr>
    `).join('') : `<tr><td colspan="7"><div class="empty-state"><div class="ic">${Icon('repeat')}</div>Aucune facture récurrente. Créez-en une pour automatiser vos abonnements !</div></td></tr>`;
  }

  function openModal() {
    document.getElementById('modal-title').textContent = 'Nouvelle facture récurrente';
    document.getElementById('recurrente-form').reset();
    document.getElementById('recurrente-id').value = '';
    document.getElementById('modal-error').innerHTML = '';
    document.getElementById('prochaine_date').value = dateCivileAujourdhui(accountTimezone);
    document.getElementById('client_id').innerHTML = clients.map(c => `<option value="${c.id}">${escapeHtml(c.nom)}</option>`).join('');
    document.getElementById('lignes-body').innerHTML = '';
    addLigne();
    document.getElementById('modal').style.display = 'flex';
  }
  function closeModal() { document.getElementById('modal').style.display = 'none'; }

  function modifierRecurrente(id) {
    const modele = recurrentes.find(item => Number(item.id) === Number(id));
    if (!modele) return;

    document.getElementById('modal-title').textContent = 'Modifier la facture récurrente';
    document.getElementById('recurrente-form').reset();
    document.getElementById('recurrente-id').value = modele.id;
    document.getElementById('modal-error').innerHTML = '';
    document.getElementById('client_id').innerHTML = clients
      .map(client => `<option value="${client.id}">${escapeHtml(client.nom)}</option>`)
      .join('');
    document.getElementById('libelle').value = modele.libelle || '';
    document.getElementById('client_id').value = String(modele.client_id);
    document.getElementById('frequence').value = modele.frequence || 'mensuelle';
    document.getElementById('prochaine_date').value = String(modele.prochaine_date || '').slice(0, 10);
    document.getElementById('remise').value = modele.remise ?? 0;
    document.getElementById('frais_livraison').value = modele.frais_livraison ?? 0;
    document.getElementById('mode_paiement').value = modele.mode_paiement || '';
    document.getElementById('commentaires').value = modele.commentaires || '';
    document.getElementById('envoi_auto_email').checked = Number(modele.envoi_auto_email) === 1;

    document.getElementById('lignes-body').innerHTML = '';
    (Array.isArray(modele.lignes) ? modele.lignes : []).forEach(ligne => {
      addLigne();
      const row = document.getElementById('l' + ligneCount);
      row.querySelector('.ligne-designation').value = ligne.designation || '';
      row.querySelector('.ligne-qte').value = ligne.quantite ?? 1;
      row.querySelector('.ligne-pu').value = ligne.prix_unitaire ?? 0;
      row.querySelector('.ligne-tva').value = ligne.tva ?? 0;
    });
    if (!document.getElementById('lignes-body').children.length) addLigne();

    document.getElementById('modal').style.display = 'flex';
  }

  function addLigne() {
    ligneCount++;
    const id = 'l' + ligneCount;
    const produitOptions = produits.map(p => `<option value="${p.id}" data-prix="${p.prix_ht}" data-tva="${p.tva}">${escapeHtml(p.nom)}</option>`).join('');
    const row = document.createElement('tr');
    row.id = id;
    row.innerHTML = `
      <td class="recurrent-line-article">
        <label class="recurrent-line-field" for="${id}-produit">
          <span>Produit du catalogue (optionnel)</span>
          <select id="${id}-produit" class="ligne-produit" aria-label="Produit du catalogue (optionnel)" ${sfChange('applyProduit', id, '$this')}>
            <option value="">Sélectionner un produit</option>
            ${produitOptions}
          </select>
        </label>
        <label class="recurrent-line-field" for="${id}-designation">
          <span>Désignation</span>
          <input type="text" id="${id}-designation" class="ligne-designation" aria-label="Désignation de l’article" placeholder="Saisir la désignation" required />
        </label>
      </td>
      <td data-label="Quantité"><input type="number" class="ligne-qte" aria-label="Quantité" value="1" min="0" step="1" /></td>
      <td data-label="Prix unitaire"><input type="number" class="ligne-pu" aria-label="Prix unitaire" value="0" min="0" step="1" /></td>
      <td data-label="TVA (%)"><input type="number" class="ligne-tva" aria-label="TVA en pourcentage" value="0" min="0" max="100" step="1" /></td>
      <td class="recurrent-line-actions" data-label="Actions"><button type="button" class="btn btn-sm btn-danger" aria-label="Supprimer la ligne ${ligneCount}" ${sfClick('supprimerElement', id)}>${Icon('x')}</button></td>
    `;
    document.getElementById('lignes-body').appendChild(row);
  }

  function applyProduit(rowId, select) {
    const row = document.getElementById(rowId);
    const opt = select.options[select.selectedIndex];
    if (opt.value) {
      row.querySelector('.ligne-designation').value = opt.textContent;
      row.querySelector('.ligne-pu').value = opt.dataset.prix;
      row.querySelector('.ligne-tva').value = opt.dataset.tva;
    }
  }

  function getLignes() {
    return [...document.getElementById('lignes-body').querySelectorAll('tr')].map(row => ({
      designation: row.querySelector('.ligne-designation').value,
      quantite: parseFloat(row.querySelector('.ligne-qte').value) || 0,
      prix_unitaire: parseFloat(row.querySelector('.ligne-pu').value) || 0,
      tva: parseFloat(row.querySelector('.ligne-tva').value) || 0
    })).filter(l => l.designation && l.quantite > 0);
  }

  document.getElementById('recurrente-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const lignes = getLignes();
    if (!lignes.length) {
      document.getElementById('modal-error').innerHTML = `<div class="error-box">Ajoutez au moins un article.</div>`;
      return;
    }
    const payload = {
      libelle: document.getElementById('libelle').value,
      client_id: document.getElementById('client_id').value,
      frequence: document.getElementById('frequence').value,
      prochaine_date: document.getElementById('prochaine_date').value,
      remise: parseFloat(document.getElementById('remise').value) || 0,
      frais_livraison: parseFloat(document.getElementById('frais_livraison').value) || 0,
      mode_paiement: document.getElementById('mode_paiement').value,
      commentaires: document.getElementById('commentaires').value,
      envoi_auto_email: document.getElementById('envoi_auto_email').checked,
      lignes
    };
    const restore = setButtonLoading(e.target.querySelector('button[type=submit]'), 'Enregistrement…');
    try {
      const id = document.getElementById('recurrente-id').value;
      if (id) await Api.put(`/factures-recurrentes/${id}`, payload);
      else await Api.post('/factures-recurrentes', payload);
      closeModal();
      load().catch(err => alert(err.message));
    } catch (err) {
      document.getElementById('modal-error').innerHTML = `<div class="error-box">${escapeHtml(err.message)}</div>`;
    } finally {
      restore();
    }
  });

  async function genererMaintenant(id) {
    if (!confirm('Générer une facture immédiatement à partir de ce modèle ?')) return;
    try {
      await Api.post(`/factures-recurrentes/${id}/generer`, {});
      alert('Facture générée avec succès — consultez la liste des factures.');
      load().catch(err => alert(err.message));
    } catch (err) {
      alert(err.message);
    }
  }

  async function toggleActif(id, actif) {
    try {
      await Api.put(`/factures-recurrentes/${id}`, { actif });
      load().catch(err => alert(err.message));
    } catch (err) {
      showFatalError(err.message);
    }
  }

  async function deleteRecurrente(id) {
    if (!confirm('Supprimer cette facture récurrente ? Les factures déjà générées ne seront pas supprimées.')) return;
    try {
      await Api.del(`/factures-recurrentes/${id}`);
      load().catch(err => alert(err.message));
    } catch (err) {
      showFatalError(err.message);
    }
  }

  load().catch(err => showFatalError(err.message));
