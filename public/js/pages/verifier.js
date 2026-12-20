  const params = new URLSearchParams(location.search);
  const id = params.get('id');
  const code = params.get('code');
  const card = document.getElementById('result-card');


  function stampHtml(ok, isDevis = false) {
    const label = isDevis ? 'DEVIS AUTHENTIQUE' : 'FACTURE AUTHENTIQUE';
    return `<div role="status" aria-live="polite" style="max-width:340px; margin:0 auto 20px; padding:16px 14px; border:3px double ${ok ? 'var(--emerald)' : 'var(--clay, #B45353)'}; border-radius:14px; color:${ok ? 'var(--emerald)' : 'var(--clay, #B45353)'}; background:${ok ? 'var(--emerald-light, rgba(15,169,128,.08))' : 'rgba(180,83,83,.06)'}; text-align:center; transform:rotate(-1deg);">
      <div style="font-size:1.55rem; line-height:1.3; margin-bottom:4px;">${ok ? Icon('check') : Icon('x')}</div>
      <strong style="display:block; font-size:1.05rem; letter-spacing:.055em; font-weight:800;">${ok ? label : 'DOCUMENT NON VÉRIFIÉ'}</strong>
      <span style="display:block; margin-top:4px; font-size:.75rem; font-weight:600;">${ok ? 'Vérifié dans le registre Sunupilot' : 'Authenticité non confirmée'}</span>
    </div>`;
  }

  function formatDateTime(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Date indisponible';
    return new Intl.DateTimeFormat('fr-FR', {
      dateStyle: 'long',
      timeStyle: 'short'
    }).format(date);
  }

  function afficherMessageTelechargement(message) {
    let feedback = document.getElementById('download-feedback');
    if (!feedback) {
      feedback = document.createElement('p');
      feedback.id = 'download-feedback';
      feedback.style.cssText = 'margin:12px 0 0; text-align:center; font-size:.82rem; color:var(--ink-soft);';
      card.appendChild(feedback);
    }
    feedback.textContent = message;
  }

  async function verifierDroitTelechargement() {
    try {
      const headers = {
        'Accept': 'application/json',
        ...Api.authHeaders()
      };

      // Cette route est déjà protégée par requireAuth + resolveTenant + requirePermission.
      // Un simple code QR public ne donne donc jamais accès au PDF original.
      const response = await fetch(`${API_BASE}/factures/${encodeURIComponent(id)}`, {
        method: 'GET',
        headers,
        credentials: 'same-origin',
        cache: 'no-store'
      });
      if (!response.ok) return false;
      const detail = await response.json();
      return String(detail?.facture?.id) === String(id);
    } catch (_) {
      return false;
    }
  }

  async function telechargerDocumentOriginal(button, isDevis) {
    button.disabled = true;
    button.textContent = 'Préparation du PDF…';
    try {
      const headers = { 'Accept': 'application/pdf', ...Api.authHeaders({ csrf: false }) };

      const response = await fetch(`${API_BASE}/factures/${encodeURIComponent(id)}/pdf`, {
        method: 'GET',
        headers,
        credentials: 'same-origin',
        cache: 'no-store'
      });

      if ([401, 403, 404].includes(response.status)) {
        button.remove();
        afficherMessageTelechargement('Votre session ne dispose plus de l’autorisation nécessaire. Connectez-vous au compte professionnel émetteur.');
        return;
      }
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || 'Le téléchargement du PDF a échoué. Réessayez.');
      }

      const contentType = response.headers.get('content-type') || '';
      const blob = await response.blob();
      if (!contentType.toLowerCase().includes('application/pdf') || !blob.size) {
        throw new Error('Le fichier PDF reçu est vide ou invalide.');
      }

      const disposition = response.headers.get('content-disposition') || '';
      const filename = disposition.match(/filename="?([^";]+)"?/i)?.[1]
        || `${isDevis ? 'devis' : 'facture'}-${id}.pdf`;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      button.textContent = 'Téléchargement lancé';
    } catch (error) {
      afficherMessageTelechargement(error.message || 'Impossible de télécharger le document.');
      button.textContent = isDevis ? 'Télécharger le devis original' : 'Télécharger la facture originale';
    } finally {
      if (button.isConnected && button.textContent !== 'Téléchargement lancé') button.disabled = false;
    }
  }

  async function afficherTelechargementSiAutorise(isDevis) {
    const autorise = await verifierDroitTelechargement();
    if (!autorise) {
      const note = document.createElement('p');
      note.style.cssText = 'margin:16px 0 0; text-align:center; color:var(--ink-soft); font-size:.78rem;';
      note.textContent = 'Le téléchargement du document original est réservé à une session autorisée de l’entreprise émettrice.';
      card.appendChild(note);
      return;
    }

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-outline';
    button.style.cssText = 'display:block; width:100%; margin:18px auto 0;';
    button.textContent = isDevis ? 'Télécharger le devis original' : 'Télécharger la facture originale';
    button.addEventListener('click', () => telechargerDocumentOriginal(button, isDevis));
    card.appendChild(button);
  }

  async function verifier() {
    if (!id || !code || !/^[0-9]+$/.test(id) || !/^(?:[a-f0-9]{10}|[a-f0-9]{64})$/i.test(code)) {
      card.innerHTML = `${stampHtml(false)}<h1 style="margin:0 0 6px; font-family:var(--font-display); font-size:1.2rem; line-height:1.3;">Lien invalide</h1><p style="color:var(--ink-soft);">Ce lien de vérification est incomplet ou invalide.</p>`;
      return;
    }
    try {
      const data = await Api.get(`/public/verifier/${encodeURIComponent(id)}/${encodeURIComponent(code)}`);
      const isDevis = data.type === 'devis';
      const total = Math.max(0, Number(data.total) || 0);
      const montantPaye = Math.max(0, Number(data.montant_paye) || 0);
      const soldeRestant = Math.max(0, Number(data.solde_restant) || 0);
      const paiementPartiel = !isDevis &&
        montantPaye > 0 &&
        soldeRestant > 0 &&
        !['payee', 'annulee'].includes(data.statut);
      const statutHtml = paiementPartiel
        ? '<span class="badge badge-attente">Paiement partiel</span>'
        : statutBadge(data.statut);
      const montantsHtml = isDevis
        ? `<div style="display:flex; justify-content:space-between; gap:12px; padding:7px 0;"><span style="color:var(--ink-soft);">Montant proposé</span><strong class="mono">${formatMontant(total, data.devise)}</strong></div>`
        : `<div style="display:flex; justify-content:space-between; gap:12px; padding:7px 0;"><span style="color:var(--ink-soft);">Montant total</span><strong class="mono">${formatMontant(total, data.devise)}</strong></div>
          <div style="display:flex; justify-content:space-between; gap:12px; padding:7px 0;"><span style="color:var(--ink-soft);">Montant déjà payé</span><strong class="mono">${formatMontant(montantPaye, data.devise)}</strong></div>
          <div style="display:flex; justify-content:space-between; gap:12px; padding:9px 0 3px; margin-top:4px; border-top:1px solid var(--line);"><span style="color:var(--ink-soft);">Solde restant</span><strong class="mono" style="color:var(--emerald);">${formatMontant(soldeRestant, data.devise)}</strong></div>`;

      card.innerHTML = `
        ${stampHtml(true, isDevis)}
        <h1 style="margin:0 0 6px; font-family:var(--font-display); font-size:1.2rem; line-height:1.3;">Document authentique</h1>
        <p style="color:var(--ink-soft); margin-bottom:18px;">Ce ${isDevis ? 'devis' : 'facture'} correspond à un document enregistré dans Sunupilot.</p>
        <div style="text-align:left; border-top:1px solid var(--line); padding-top:12px;">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:14px; padding:7px 0;"><span style="color:var(--ink-soft);">Émetteur</span><strong style="text-align:right;">${escapeHtml(data.entreprise)}</strong></div>
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:14px; padding:7px 0;"><span style="color:var(--ink-soft);">N° ${isDevis ? 'devis' : 'facture'}</span><span class="mono">${escapeHtml(data.numero)}</span></div>
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:14px; padding:7px 0;"><span style="color:var(--ink-soft);">Date d'émission</span><span>${formatDate(data.date_emission)}</span></div>
        </div>
        <div style="margin-top:12px; padding:12px 14px; border:1px solid var(--line); border-radius:12px; background:var(--paper); text-align:left;">
          ${montantsHtml}
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; padding-top:14px;">
          <span style="color:var(--ink-soft);">Statut</span>${statutHtml}
        </div>
        <p style="margin:14px 0 0; padding-top:12px; border-top:1px solid var(--line); color:var(--ink-soft); font-size:.78rem;">
          Vérification effectuée le <time datetime="${escapeHtml(data.verifie_le)}">${escapeHtml(formatDateTime(data.verifie_le))}</time>
        </p>
      `;

      await afficherTelechargementSiAutorise(isDevis);
    } catch (err) {
      card.innerHTML = `${stampHtml(false)}<h1 style="margin:0 0 6px; font-family:var(--font-display); font-size:1.2rem; line-height:1.3;">Document introuvable</h1><p style="color:var(--ink-soft);">${escapeHtml(err.message)}</p>`;
    }
  }
  verifier();
