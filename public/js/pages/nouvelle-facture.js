  requireAuthPage();
  renderSidebar('nouvelle-facture');

  let clients = [];
  let produits = [];
  let ligneCount = 0;
  let companyCurrency = (Api.currentUser() || {}).devise || 'FCFA';
  const ZERO_DECIMAL_CURRENCIES = new Set(['FCFA','XOF','XAF','BIF','CDF','DJF','KMF','GNF','RWF','UGX','JPY']);
  function currencyStep() {
    return ZERO_DECIMAL_CURRENCIES.has(String(companyCurrency || 'FCFA').toUpperCase()) ? '1' : '0.01';
  }

  document.getElementById('date_emission').value = dateCivileAujourdhui();

  async function init() {
    // Vérifier s'il existe un brouillon hors ligne non envoyé
    const offlineState = Api.Offline && Api.Offline.state;
    const draftItem = offlineState && offlineState.items && offlineState.items.find(
      item => item.kind === 'facture' && (item.status === 'pending' || item.status === 'failed')
    );
    if (draftItem) {
      // Pré-remplir le formulaire avec les valeurs du brouillon
      document.getElementById('client_id').value = draftItem.client_id || '';
      document.getElementById('devise').value = draftItem.devise || 'FCFA';
      document.getElementById('conditions_reglement').value = draftItem.conditions_reglement || '';
      // Remplir les lignes du brouillon
      if (draftItem.lignes && draftItem.lignes.length) {
        // Nettoyer les lignes existantes
        document.getElementById('lignes-body').innerHTML = '';
        draftItem.lignes.forEach((ligne, idx) => {
          const id = 'l' + (idx + 1);
          const row = document.createElement('tr');
          row.id = id;
          row.innerHTML = `
            <td data-label="Produit" class="ligne-produit-cell">
              <label class="ligne-mobile-label" for="${id}-produit">Produit ou service du catalogue (optionnel)</label>
              <select id="${id}-produit" class="ligne-produit">
                <option value="">Sélectionner un produit ou service</option>
                ${ligne.produit_id ? `<option value="${ligne.produit_id}" selected>${ligne.nom_produit || ''}</option>` : ''}
                ${ligne.service_id ? `<option value="${ligne.service_id}" selected>${ligne.nom_service || ''}</option>` : ''}
              </select>
            </td>
            <td data-label="Désignation" class="ligne-designation-cell">
              <label class="ligne-mobile-label" for="${id}-designation">Désignation</label>
              <input id="${id}-designation" type="text" class="ligne-designation" value="${ligne.designation || ''}" autocomplete="off" />
            </td>
            <td data-label="Quantité">
              <div class="ligne-mobile-field">
                <label class="ligne-mobile-label" for="${id}-quantite">Quantité</label>
                <input id="${id}-quantite" type="number" class="ligne-qte ligne-input-sm" value="${ligne.quantite || 1}" min="0" step="1" inputmode="decimal" />
              </div>
            </td>
            <td data-label="Prix unitaire">
              <div class="ligne-mobile-field">
                <label class="ligne-mobile-label" for="${id}-prix">Prix unitaire en ${draftItem.devise || 'FCFA'}</label>
                <input id="${id}-prix" type="number" class="ligne-pu ligne-input-sm" value="${ligne.prix_unitaire || 0}" min="0" step="${currencyStep()}" inputmode="decimal" />
              </div>
            </td>
            <td data-label="Total">
              <div class="ligne-mobile-field">
                <span class="montant-ligne">${ligne.total || 0}</span>
              </div>
            </td>
            <td data-label="Actions">
              <button type="button" class="btn btn-danger btn-sm" data-action="discard-draft" data-id="${draftItem.id}">Supprimer</button>
            </td>
          `;
          document.getElementById('lignes-body').appendChild(row);
        });
      }
      // Afficher le message de reprise
      document.getElementById('draft-notice').hidden = false;
      document.getElementById('draft-notice').innerHTML = `
        <div class="alert alert-warning">
          <strong>Brouillon récupéré !</strong> Vous avez une facture ${draftItem.status === 'failed' ? 'dont l\'envoi a échoué' : 'en attente'} du ${new Date(draftItem.createdAt).toLocaleDateString('fr-FR')}. <a href="#" class="retry-draft" data-id="${draftItem.id}">Réessayer l'envoi</a> ou <a href="#" class="delete-draft" data-id="${draftItem.id}">Supprimer le brouillon</a>.
        </div>
      `;
      // Remplacer le titre par "Reprendre brouillon"
      document.getElementById('page-title').textContent = 'Reprendre brouillon de facture';
      // Masquer le bouton de soumission normal temporairement
      document.getElementById('submit-facture-btn').hidden = true;
    }
    const [{ clients: c }, { produits: p }] = await Promise.all([
      Api.get('/clients'), Api.get('/produits')
    ]);
    clients = c; produits = p;
    document.getElementById('client_id').innerHTML = '<option value="">Sélectionner un client</option>' +
      clients.map(cl => `<option value="${cl.id}">${escapeHtml(cl.nom)}</option>`).join('');

    // Le chargement des entrepôts est indépendant : une panne de ce service ne doit pas
    // empêcher la création d'un devis, qui ne déclenche aucun mouvement de stock.
    const warehouseSelect = document.getElementById('entrepot_id');
    try {
      const { entrepots } = await Api.get('/pro/warehouses');
      const activeWarehouses = (entrepots || []).filter(entrepot => Number(entrepot.actif) === 1);
      warehouseSelect.innerHTML = '<option value="">Sélectionner un entrepôt</option>' +
        activeWarehouses.map(entrepot => `<option value="${Number(entrepot.id)}">${escapeHtml(entrepot.nom)}${Number(entrepot.par_defaut) === 1 ? ' (principal)' : ''}</option>`).join('');
      const defaultWarehouse = activeWarehouses.find(entrepot => Number(entrepot.par_defaut) === 1) || activeWarehouses[0];
      if (defaultWarehouse) warehouseSelect.value = String(defaultWarehouse.id);
      warehouseSelect.disabled = activeWarehouses.length === 0;
    } catch {
      warehouseSelect.innerHTML = '<option value="">Entrepôts indisponibles</option>';
      warehouseSelect.disabled = true;
      document.getElementById('invoice-warehouse-help').textContent =
        'Le service des entrepôts est momentanément indisponible. Vous pouvez toujours créer un devis ; une facture nécessite un entrepôt actif.';
    }
    const syncDocumentType = () => {
      const isQuote = document.querySelector('input[name=doc_type]:checked').value === 'devis';
      document.getElementById('page-title').textContent = isQuote ? 'Nouveau devis' : 'Nouvelle facture';
      document.getElementById('invoice-due-field').hidden = isQuote;
      document.getElementById('invoice-warehouse-field').hidden = isQuote;
      document.getElementById('quote-validity-field').hidden = !isQuote;
      document.getElementById('submit-facture-btn').textContent = isQuote ? 'Créer le devis' : 'Créer la facture';
    };
    document.querySelectorAll('input[name=doc_type]').forEach(r => r.addEventListener('change', syncDocumentType));
    syncDocumentType();
    const { user } = await Api.get('/auth/me');
    try {
      const context = await Api.get('/pro/company-context');
      companyCurrency = context?.devise || user?.devise || companyCurrency;
      if (context?.fuseau_horaire) {
        document.getElementById('date_emission').value = dateCivileAujourdhui(context.fuseau_horaire);
      }
    } catch (_) {
      companyCurrency = user?.devise || companyCurrency;
    }
    document.getElementById('remise').step = currencyStep();
    document.getElementById('frais_livraison').step = currencyStep();
    addLigne();
    recalc();
    if (user?.entreprise_conditions_reglement) {
      document.getElementById('conditions_reglement').value = user.entreprise_conditions_reglement;
    }
  }

  function addLigne() {
    ligneCount++;
    const id = 'l' + ligneCount;
    const produitOptions = produits.map(p => {
      const typeLabel = p.type_catalogue === 'service' ? 'Service' : p.type_catalogue === 'produit' ? 'Produit' : 'Non classé';
      return `<option value="${p.id}" data-nom="${escapeHtml(p.nom)}" data-prix="${p.prix_ht}" data-tva="${p.tva}">${typeLabel} — ${escapeHtml(p.nom)}</option>`;
    }).join('');
    const row = document.createElement('tr');
    row.id = id;
    row.innerHTML = `
      <td data-label="Produit" class="ligne-produit-cell">
        <label class="ligne-mobile-label" for="${id}-produit">Produit ou service du catalogue (optionnel)</label>
        <select id="${id}-produit" class="ligne-produit" ${sfChange('applyProduit', id, '$this')}>
          <option value="">Sélectionner un produit ou service</option>
          ${produitOptions}
        </select>
      </td>
      <td data-label="Désignation" class="ligne-designation-cell">
        <label class="ligne-mobile-label" for="${id}-designation">Désignation</label>
        <input id="${id}-designation" type="text" class="ligne-designation" placeholder="Désignation de l'article ou de la prestation" autocomplete="off" />
      </td>
      <td data-label="Quantité">
        <div class="ligne-mobile-field">
          <label class="ligne-mobile-label" for="${id}-quantite">Quantité</label>
          <input id="${id}-quantite" type="number" class="ligne-qte ligne-input-sm" value="1" min="0" step="1" inputmode="decimal" data-sf-input="recalc" />
        </div>
      </td>
      <td data-label="Prix unitaire">
        <div class="ligne-mobile-field">
          <label class="ligne-mobile-label" for="${id}-prix">Prix unitaire en ${companyCurrency}</label>
          <input id="${id}-prix" type="number" class="ligne-pu ligne-input-sm" value="0" min="0" step="${currencyStep()}" inputmode="decimal" data-sf-input="recalc" />
        </div>
      </td>
      <td data-label="TVA (%)">
        <div class="ligne-mobile-field">
          <label class="ligne-mobile-label" for="${id}-tva">TVA en pourcentage</label>
          <input id="${id}-tva" type="text" class="ligne-tva ligne-input-sm" value="0" inputmode="decimal" maxlength="6" autocomplete="off" aria-describedby="invoice-tax-help" data-sf-input="recalc" />
        </div>
      </td>
      <td data-label="Total" class="mono ligne-total" aria-label="Total de la ligne">0</td>
      <td data-label="Actions"><button type="button" class="btn btn-sm btn-danger" aria-label="Supprimer la ligne ${ligneCount}" ${sfClick('removeLigne', id)}>${Icon('x')}</button></td>
    `;
    document.getElementById('lignes-body').appendChild(row);
  }

  function applyProduit(rowId, select) {
    const row = document.getElementById(rowId);
    const opt = select.options[select.selectedIndex];
    if (opt.value) {
      row.querySelector('.ligne-designation').value = opt.dataset.nom || opt.textContent;
      row.querySelector('.ligne-pu').value = opt.dataset.prix;
      row.querySelector('.ligne-tva').value = opt.dataset.tva;
    }
    recalc();
  }

  function removeLigne(rowId) {
    document.getElementById(rowId).remove();
    recalc();
  }

  function round2(n) {
    return Math.round((n + Number.EPSILON) * 100) / 100;
  }

  function getLignes() {
    return [...document.getElementById('lignes-body').querySelectorAll('tr')].map(row => {
      const qte = parseFloat(row.querySelector('.ligne-qte').value) || 0;
      const pu = parseFloat(row.querySelector('.ligne-pu').value) || 0;
      const tvaInput = row.querySelector('.ligne-tva');
      const tauxTva = parseTvaPercent(tvaInput.value);
      const designation = row.querySelector('.ligne-designation').value;
      const produitId = row.querySelector('.ligne-produit').value;

      tvaInput.setCustomValidity(tauxTva.valid ? '' : tauxTva.error);
      tvaInput.setAttribute('aria-invalid', tauxTva.valid ? 'false' : 'true');

      const tva = tauxTva.valid ? tauxTva.value : 0;
      const total = tauxTva.valid ? round2(qte * pu * (1 + tva / 100)) : null;
      row.querySelector('.ligne-total').textContent = tauxTva.valid
        ? formatMontant(total, companyCurrency)
        : '—';

      return {
        produit_id: produitId ? Number(produitId) : null,
        designation,
        quantite: qte,
        prix_unitaire: pu,
        tva,
        total_ligne: total,
        tvaValide: tauxTva.valid,
        erreurTva: tauxTva.error,
        rowId: row.id
      };
    });
  }

  function recalc() {
    const lignes = getLignes();
    const sousTotal = round2(lignes.reduce((s, l) => s + l.quantite * l.prix_unitaire, 0));
    const remise = Math.min(Math.max(parseFloat(document.getElementById('remise').value) || 0, 0), sousTotal);
    // Un montant négatif saisi à la main ne doit ni fausser l'aperçu ni être envoyé :
    // le serveur le refuse (factures.js, parseDecimalInput).
    const livraison = Math.max(0, parseFloat(document.getElementById('frais_livraison').value) || 0);
    const ligneTvaInvalide = lignes.find(l => l.designation.trim() && l.quantite > 0 && !l.tvaValide);
    const taxError = document.getElementById('invoice-tax-error');

    document.getElementById('rec-sous-total').textContent = formatMontant(sousTotal, companyCurrency);
    document.getElementById('rec-remise').textContent = '- ' + formatMontant(remise, companyCurrency);
    document.getElementById('rec-livraison').textContent = formatMontant(livraison, companyCurrency);

    if (ligneTvaInvalide) {
      taxError.hidden = false;
      taxError.textContent = 'Le taux de TVA de chaque ligne doit être compris entre 0 et 100 %, avec au maximum deux décimales. Utilisez une virgule ou un point pour les décimales.';
      document.getElementById('rec-tva').textContent = '—';
      document.getElementById('rec-total').textContent = '—';
      return;
    }

    taxError.hidden = true;
    taxError.textContent = '';

    // La remise réduit la base imposable avant calcul de la TVA (répartie au prorata de chaque ligne),
    // pour rester cohérent avec le calcul effectué côté serveur lors de l'enregistrement.
    const totalTva = round2(lignes.reduce((s, l) => {
      const ligneHT = l.quantite * l.prix_unitaire;
      const ratio = sousTotal > 0 ? ligneHT / sousTotal : 0;
      const ligneHTNet = ligneHT - remise * ratio;
      return s + ligneHTNet * (l.tva / 100);
    }, 0));

    const total = round2(sousTotal - remise + totalTva + livraison);

    document.getElementById('rec-tva').textContent = formatMontant(totalTva, companyCurrency);
    document.getElementById('rec-total').textContent = formatMontant(total, companyCurrency);
  }

  document.getElementById('remise').addEventListener('input', recalc);
  document.getElementById('frais_livraison').addEventListener('input', recalc);

  async function submitFacture() {
    // Vérifier s'il y a un brouillon existant en file offline
    const offlineState = Api.Offline && Api.Offline.state;
    const draftItem = offlineState && offlineState.items && offlineState.items.find(
      item => item.kind === 'facture' && (item.status === 'pending' || item.status === 'failed')
    );
    const errorBox = document.getElementById('error-box');
    errorBox.innerHTML = '';
    
    // S'il y a un brouillon existant, on l'édite en file plutôt que de créer nouveau
    if (draftItem) {
      // Si le brouillon est en échec, on signale le motif
      if (draftItem.status === 'failed') {
        errorBox.innerHTML = `<div class="error-box">Ce brouillon précédent a échoué : ${draftItem.error || 'Erreur inconnue'}. ` +
          `Voulez-vous réessayer l'envoi ou créer une nouvelle facture ?</div>`;
        document.getElementById('retry-draft').onclick = () => {
          Api.Offline && Api.Offline.editQueued(draftItem.id, {
            client_id: document.getElementById('client_id').value,
            type: document.querySelector('input[name=doc_type]:checked').value,
            lignes: getLignes(),
            // Autres champs du formulaire...
          });
          location.href = 'factures.html';
        };
        document.getElementById('create-new').onclick = () => {
          // Réinitialiser et continuer normalement
          document.getElementById('draft-notice').hidden = true;
          document.getElementById('submit-facture-btn').hidden = false;
          document.getElementById('page-title').textContent = document.querySelector('input[name=doc_type]:checked').value === 'devis' ? 'Nouveau devis' : 'Nouvelle facture';
        };
      } else {
        // Brouillon en attente : on simplement édite les valeurs
        Api.Offline && Api.Offline.editQueued(draftItem.id, {
          client_id: document.getElementById('client_id').value,
          type: docType,
          lignes: getLignes(),
          // ... autres champs
        });
        location.href = 'factures.html';
      }
      return;
    }
    const lignesAvecEtat = getLignes();
    const lignesActives = lignesAvecEtat.filter(l => l.designation.trim() && l.quantite > 0);
    const ligneTvaInvalide = lignesActives.find(l => !l.tvaValide);
    if (ligneTvaInvalide) {
      errorBox.innerHTML = '<div class="error-box">Le taux de TVA doit être compris entre 0 et 100 %, avec au maximum deux décimales. Les virgules et les points sont acceptés.</div>';
      const tauxInput = document.getElementById(ligneTvaInvalide.rowId + '-tva');
      tauxInput?.focus();
      tauxInput?.reportValidity();
      return;
    }
    const lignes = lignesActives.map(({ tvaValide, erreurTva, rowId, ...ligne }) => ligne);
    const client_id = document.getElementById('client_id').value;

    if (!client_id) { errorBox.innerHTML = `<div class="error-box">Veuillez sélectionner un client.</div>`; return; }
    if (document.querySelector('input[name=doc_type]:checked').value === 'facture' && !document.getElementById('entrepot_id').value) {
      errorBox.innerHTML = `<div class="error-box">Veuillez sélectionner un entrepôt de sortie du stock.</div>`;
      return;
    }
    if (lignes.length === 0) { errorBox.innerHTML = `<div class="error-box">Ajoutez au moins un article.</div>`; return; }

    const docType = document.querySelector('input[name=doc_type]:checked').value;
    const payload = {
      client_id,
      type: docType,
      entrepot_id: docType === 'facture' ? Number(document.getElementById('entrepot_id').value) || null : null,
      date_emission: document.getElementById('date_emission').value,
      date_echeance: document.querySelector('input[name=doc_type]:checked').value === 'facture' ? document.getElementById('date_echeance').value : null,
      date_validite: document.querySelector('input[name=doc_type]:checked').value === 'devis' ? document.getElementById('date_validite').value : null,
      objet: document.getElementById('objet').value,
      reference_externe: document.getElementById('reference_externe').value,
      conditions_reglement: document.getElementById('conditions_reglement').value,
      remise: Math.max(0, parseFloat(document.getElementById('remise').value) || 0),
      frais_livraison: Math.max(0, parseFloat(document.getElementById('frais_livraison').value) || 0),
      mode_paiement: document.getElementById('mode_paiement').value,
      commentaires: document.getElementById('commentaires').value,
      lignes
    };

    const btn = document.getElementById('submit-facture-btn');
    const restore = setButtonLoading(btn, 'Création en cours…');
    try {
      const { facture, queued } = await Api.post('/factures', payload);
      if (queued) {
        // Enregistrée hors ligne : numéro provisoire, envoi automatique au retour de la connexion.
        // Le message de confirmation est affiché par Api ; on laisse le temps de le lire.
        setTimeout(() => { location.href = 'factures.html'; }, 1800);
        return;
      }
      location.href = `factures.html?highlight=${facture.id}`;
    } catch (err) {
      errorBox.innerHTML = `<div class="error-box">${escapeHtml(err.message)}</div>`;
      restore();
    }
  }

  init().catch(err => showFatalError(err.message));
