  requireAuthPage();
  renderSidebar('parametres');

  let currentLogo = null;
  let currentSignature = null;
  const invoiceTemplatePreviewState = {
    renderer: null,
    user: null,
    facture: null,
    lignes: [],
    templateId: 'classique',
    documentType: 'facture',
    scale: 1,
    triggerElement: null
  };

  // Déclarée avant toute fonction d'initialisation qui l'utilise.
  const PERSO_COULEURS = ['couleur_principale', 'couleur_secondaire', 'couleur_texte'];

  // --- Galerie visuelle des 31 modèles ----------------------------------------------
  const INVOICE_TEMPLATE_META = [
    { id: 'classique', name: 'Classique', description: 'Sobre et professionnel sur fond papier, encre noire, seule l\'émeraude signale les totaux.', tier: 'all' },
    { id: 'moderne', name: 'Moderne', description: 'En-tête sobre sur fond papier, logo centré, émeraude uniquement sur le total TTC.', tier: 'all' },
    { id: 'minimaliste', name: 'Minimaliste', description: 'Noir et blanc sur fond papier, lecture épurée, aucune couleur saturée.', tier: 'all' },
    { id: 'elegant', name: 'Élégant', description: 'Seul un trait fin en émeraude rappelle la sophistication ; pas de gold saturé.', tier: 'pro' },
    { id: 'corporate', name: 'Corporate', description: 'Structure claire en gris papier ; l\'émeraude marque les indicateurs de statut.', tier: 'pro' },
    { id: 'creatif', name: 'Créatif', description: 'Mise en page épurée sans pilules arrondies extrêmes ni icônes décoratives ; émeraude en accent discret.', tier: 'pro' },
    { id: 'prestige', name: 'Prestige', description: 'Fond papier avec seulement un trait émeraude ; l\'or n\'est plus saturé sur l\'ensemble.', tier: 'enterprise' },
    { id: 'heritage', name: 'Héritage', description: 'Style papier à en-tête sobre ; pas de cadres doubles épaqués, seulement un trait émeraude.', tier: 'enterprise' },
    { id: 'diamant', name: 'Diamant', description: 'Minimalisme total ; seulement un trait très fin en émeraude comme touche finale.', tier: 'enterprise' },
    { id: 'executive', name: 'Exécutif', description: 'En-tête sobre ; le label "série exécutive" s\'affiche en case-sensitive, pas en uppercase large-tracked. Émeraude seule pour les statuts.', tier: 'enterprise' },
    { id: 'institution', name: 'Institution', description: 'Présentation formelle sobre ; "Document commercial" en case-sensitive. Seules des touches discrètes d\'émeraude.', tier: 'enterprise' },
    { id: 'signature', name: 'Signature', description: 'Style editorial sobre ; pas de vert profond ni de bronze saturé. L\'émeraude signale seulement Payée/Validé.', tier: 'enterprise' },
    { id: 'consolide', name: 'Consolidé', description: 'Vue synthétique pour le suivi de gestion ; les métadonnées utilisent une seule accentuation en émeraude.', tier: 'enterprise' },
    { id: 'epure', name: 'Épuré', description: 'Grande typographie sur fond papier ; aucune couleur saturée, seulement émeraude pour les totaux.', tier: 'all' },
    { id: 'azur', name: 'Azur', description: 'Formes géométriques sobres sur fond papier ; les accents ne sont plus des bleus néon mais émeraude discrète.', tier: 'all' },
    { id: 'circuit', name: 'Circuit', description: 'Pour les métiers d\'informatique ; identité sobre sans motif pointillé ni verts technologiques saturés. Émeraude seul repère.', tier: 'all' },
    { id: 'atelier', name: 'Atelier', description: 'Tons terre atténués ; pas d\'orange saturé, seulement une touche très discrète d\'émeraude.', tier: 'all' },
    { id: 'saveurs', name: 'Saveurs', description: 'Style chaleureux sans argile saturée ni dasheées épaisses ; émeraude seule sur les totaux.', tier: 'all' },
    { id: 'platine', name: 'Platine', description: 'Logo, vérification QR et signature numérique ; pas de pilules border-radius:999px ni icônes data-icon.', tier: 'enterprise' },
    { id: 'nova', name: 'Nova', description: 'Bandeau sobre sur fond papier ; l\'accent turquoise néon a disparu, remplacé par une seule ligne émeraude.', tier: 'all' },
    { id: 'nordique', name: 'Nordique', description: 'Mise en page aérée, tons neutres, typographie douce ; pas de Georgia serif ni uppercase large-tracked.', tier: 'all' },
    { id: 'luxe', name: 'Luxe', description: 'Présentation sobre, fond papier ; pas de noir graphite ni or champagne saturés. Juste une touche émeraude.', tier: 'all' },
    { id: 'tech', name: 'Tech', description: 'Style sobre sans bleu cyan néon ni références "TECH / BUSINESS" uppercase. Émeraude seule comme accent.', tier: 'all' },
    { id: 'horizon', name: 'Horizon', description: 'Bleu professionnel atténué remplacé par papier ; seulement un trait émeraude comme repère visuel.', tier: 'all' },
    { id: 'eclipse', name: 'Éclipse', description: 'Profondeur sobre sur fond papier ; pas de verts saturés. Uniquement un trait émeraude comme accent.', tier: 'pro' },
    { id: 'saphir', name: 'Saphir', description: 'Présentation sobre sans bleu premium saturé. Émeraude seule comme unique accent sur les totaux.', tier: 'pro' },
    { id: 'conseil', name: 'Conseil', description: 'Mise en page sobre pour les prestations ; pas de tons chauds saturés. Juste une touche émeraude.', tier: 'pro' },
    { id: 'imperial', name: 'Impérial', description: 'Cadre sobre sombre ; pas d\'or champagne ni de tons chauds. Seule une touche très discrète d\'émeraude.', tier: 'enterprise' },
    { id: 'panorama', name: 'Panorama', description: 'Blocs sobre pour dossiers B2B ; pas de blocs turquoise saturés. Juste une touche émeraude.', tier: 'enterprise' },
    { id: 'groupe', name: 'Groupe', description: 'Hiérarchie structurée pour organisations multi-entités ; sobre, pas de bleus saturated. Juste émeraude.', tier: 'enterprise' },
    { id: 'majeste', name: 'Majesté', description: 'En-tête sobre, double filet raffiné ; pas de tons marron/rouge saturés. Juste une touche émeraude discrète.', tier: 'enterprise' }
  ];
  const PRO_TEMPLATE_IDS = new Set(['elegant', 'corporate', 'creatif', 'eclipse', 'saphir', 'conseil']);
  const ENTERPRISE_TEMPLATE_IDS = new Set(['prestige', 'heritage', 'diamant', 'platine', 'executive', 'institution', 'signature', 'consolide', 'imperial', 'panorama', 'groupe', 'majeste']);

  function canUseInvoiceTemplate(plan, templateId) {
    if (ENTERPRISE_TEMPLATE_IDS.has(templateId)) return plan === 'entreprise';
    if (PRO_TEMPLATE_IDS.has(templateId)) return plan === 'pro' || plan === 'entreprise';
    return true;
  }

  function renderInvoiceTemplateGallery(user, selectedTemplate) {
    const gallery = document.getElementById('invoice-template-gallery');
    const templateSelect = document.getElementById('facture_template');
    if (!gallery || typeof createFactureTemplates !== 'function') return;

    const previewUser = {
      ...user,
      entreprise_nom: document.getElementById('entreprise_nom')?.value || user.entreprise_nom || 'Votre entreprise',
      entreprise_logo: currentLogo,
      entreprise_adresse: document.getElementById('entreprise_adresse')?.value || user.entreprise_adresse || '',
      entreprise_telephone: document.getElementById('entreprise_telephone')?.value || user.entreprise_telephone || '',
      entreprise_email: document.getElementById('entreprise_email')?.value || user.entreprise_email || '',
      entreprise_ninea: document.getElementById('entreprise_ninea')?.value || user.entreprise_ninea || '',
      entreprise_rccm: document.getElementById('entreprise_rccm')?.value || user.entreprise_rccm || '',
      entreprise_site_web: document.getElementById('entreprise_site_web')?.value || user.entreprise_site_web || '',
      entreprise_banque: document.getElementById('entreprise_banque')?.value || user.entreprise_banque || '',
      entreprise_rib: document.getElementById('entreprise_rib')?.value || user.entreprise_rib || '',
      entreprise_conditions_reglement: document.getElementById('entreprise_conditions_reglement')?.value || user.entreprise_conditions_reglement || '',
      entreprise_mentions_legales: document.getElementById('entreprise_mentions_legales')?.value || user.entreprise_mentions_legales || '',
      signature_default: currentSignature,
      devise: document.getElementById('devise')?.value || user.devise || 'FCFA'
    };
    const renderer = createFactureTemplates({
      escapeHtml,
      formatDate,
      statutBadge,
      formatMontant: (amount) => formatMontant(amount, previewUser.devise)
    });
    const factureApercu = {
      numero: 'FAC-APERÇU-001',
      client_nom: 'Client exemple',
      client_adresse: 'Dakar, Sénégal',
      client_telephone: '+221 77 000 00 00',
      client_email: 'client@exemple.sn',
      date_emission: '2026-11-15',
      date_echeance: '2026-12-15',
      date_validite: '2026-12-15',
      objet: 'Prestation de services',
      reference_externe: 'BC-EXEMPLE-001',
      conditions_reglement: 'Paiement à réception de facture.',
      statut: 'en_attente',
      sous_total: 150000,
      total_tva: 27000,
      remise: 0,
      frais_livraison: 0,
      total: 177000,
      montant_paye: 0,
      commentaires: 'Document de démonstration : les informations et montants sont fictifs.',
      mode_paiement: 'Virement bancaire'
    };
    const lignesApercu = [
      { designation: 'Prestation de conseil et accompagnement', quantite: 1, prix_unitaire: 100000, tva: 18, total_ligne: 118000 },
      { designation: 'Frais de mise en service', quantite: 1, prix_unitaire: 50000, tva: 18, total_ligne: 59000 }
    ];
    invoiceTemplatePreviewState.renderer = renderer;
    invoiceTemplatePreviewState.user = previewUser;
    invoiceTemplatePreviewState.facture = factureApercu;
    invoiceTemplatePreviewState.lignes = lignesApercu;
    const plan = user.plan || 'gratuit';
    gallery.innerHTML = INVOICE_TEMPLATE_META.map(meta => {
      const selected = selectedTemplate === meta.id;
      const allowed = canUseInvoiceTemplate(plan, meta.id);
      const tierLabel = meta.tier === 'pro' ? 'Pro' : meta.tier === 'enterprise' ? 'Entreprise' : 'Tous les plans';
      const lockLabel = meta.tier === 'pro' ? 'Réservé au plan Pro' : 'Réservé au plan Entreprise';
      const html = renderer.renderInvoiceHtml({
        user: previewUser,
        facture: factureApercu,
        lignes: lignesApercu,
        isDevis: false,
        qrCode: null,
        template: meta.id,
        personnalisation: readPersonnalisationPayload()
      });
      return `
        <article class="invoice-template-card${selected ? ' is-selected' : ''}${allowed ? '' : ' is-locked'}" data-template-card="${meta.id}">
          <div class="invoice-template-card-heading">
            <div>
              <h3>${escapeHtml(meta.name)}</h3>
              <p>${escapeHtml(meta.description)}</p>
            </div>
            <span class="invoice-template-tier tier-${meta.tier}">${escapeHtml(tierLabel)}</span>
          </div>
          <div class="invoice-template-preview-window" aria-label="Aperçu du modèle ${escapeHtml(meta.name)}">
            <div class="invoice-template-preview-canvas" aria-hidden="true">
              <div class="invoice-doc tpl-${meta.id}">${html}</div>
            </div>
            <button type="button" class="invoice-template-preview-trigger" data-open-template-preview="${meta.id}" aria-label="Ouvrir l’aperçu détaillé du modèle ${escapeHtml(meta.name)}">
              <span>Voir en grand · A4</span>
            </button>
            <span class="invoice-template-preview-watermark">APERÇU</span>
          </div>
          <div class="invoice-template-card-footer">
            ${allowed
              ? `<button type="button" class="btn ${selected ? 'btn-primary' : 'btn-outline'} invoice-template-choice" data-select-template="${meta.id}" aria-pressed="${String(selected)}">${selected ? 'Modèle sélectionné' : 'Choisir ce modèle'}</button>`
              : `<span class="invoice-template-locked-label"><i class="ic" data-icon="lock" aria-hidden="true"></i>${escapeHtml(lockLabel)}</span>`}
          </div>
        </article>`;
    }).join('');

    updateInvoiceTemplatePreviewScales();
    gallery.querySelectorAll('[data-select-template]').forEach(button => {
      button.addEventListener('click', () => {
        templateSelect.value = button.dataset.selectTemplate;
        updateInvoiceTemplateSelection();
      });
    });
    gallery.querySelectorAll('[data-open-template-preview]').forEach(button => {
      button.addEventListener('click', () =>
        openInvoiceTemplatePreview(button.dataset.openTemplatePreview, button));
    });
  }

  function updateInvoiceTemplateSelection() {
    const selectedTemplate = document.getElementById('facture_template')?.value || 'classique';
    document.querySelectorAll('[data-template-card]').forEach(card => {
      const selected = card.dataset.templateCard === selectedTemplate;
      card.classList.toggle('is-selected', selected);
      const button = card.querySelector('[data-select-template]');
      if (button) {
        button.classList.toggle('btn-primary', selected);
        button.classList.toggle('btn-outline', !selected);
        button.setAttribute('aria-pressed', String(selected));
        button.textContent = selected ? 'Modèle sélectionné' : 'Choisir ce modèle';
      }
    });
  }

  function updateInvoiceTemplatePreviewScales() {
    document.querySelectorAll('.invoice-template-preview-window').forEach(windowElement => {
      const canvas = windowElement.querySelector('.invoice-template-preview-canvas');
      if (!canvas) return;
      const scale = Math.min((windowElement.clientWidth - 16) / 794, 0.48);
      canvas.style.transform = 'translateX(-50%) scale(' + scale.toFixed(4) + ')';
      windowElement.style.height = Math.round(1123 * scale) + 'px';
    });
  }

  function renderInvoiceTemplatePreviewDocument() {
    const state = invoiceTemplatePreviewState;
    const documentElement = document.getElementById('invoice-template-preview-document');
    if (!state.renderer || !documentElement) return;
    const isQuote = state.documentType === 'devis';
    const sample = {
      ...state.facture,
      numero: isQuote ? 'DEV-APERÇU-001' : 'FAC-APERÇU-001',
      date_validite: state.facture.date_validite || '2026-12-15'
    };
    const html = state.renderer.renderInvoiceHtml({
      user: state.user,
      facture: sample,
      lignes: state.lignes,
      isDevis: isQuote,
      qrCode: null,
      template: state.templateId,
      personnalisation: readPersonnalisationPayload()
    });
    documentElement.className = 'invoice-template-preview-full-page invoice-doc tpl-' + state.templateId;
    documentElement.innerHTML = html;
    const meta = INVOICE_TEMPLATE_META.find(item => item.id === state.templateId);
    document.getElementById('invoice-template-preview-name').textContent = (meta?.name || 'Modèle') + (isQuote ? ' — Devis' : ' — Facture');
    document.getElementById('invoice-template-preview-description').textContent =
      (meta?.description || '') + ' · Aperçu fictif A4 avec vos informations d’entreprise.';
    document.getElementById('invoice-template-preview-invoice').setAttribute('aria-pressed', String(!isQuote));
    document.getElementById('invoice-template-preview-quote').setAttribute('aria-pressed', String(isQuote));
    const plan = state.user?.plan || 'gratuit';
    const allowed = canUseInvoiceTemplate(plan, state.templateId);
    const useButton = document.getElementById('invoice-template-preview-use');
    useButton.disabled = !allowed;
    useButton.textContent = allowed ? 'Utiliser ce modèle' : 'Disponible avec une formule supérieure';
  }

  function updateInvoiceTemplatePreviewZoom() {
    const stage = document.getElementById('invoice-template-preview-stage');
    const wrapper = document.getElementById('invoice-template-preview-scaled');
    const page = document.getElementById('invoice-template-preview-document');
    if (!stage || !wrapper || !page) return;
    const scale = Math.max(0.28, Math.min(1.5, invoiceTemplatePreviewState.scale || 1));
    wrapper.style.width = Math.round(794 * scale) + 'px';
    wrapper.style.height = Math.round(1123 * scale) + 'px';
    page.style.transform = 'scale(' + scale.toFixed(3) + ')';
    document.getElementById('invoice-template-preview-zoom-level').textContent = Math.round(scale * 100) + ' %';
  }

  function fitInvoiceTemplatePreview() {
    const stage = document.getElementById('invoice-template-preview-stage');
    if (!stage) return;
    invoiceTemplatePreviewState.scale = Math.min(1, Math.max(0.28, (stage.clientWidth - 32) / 794));
    updateInvoiceTemplatePreviewZoom();
  }

  function openInvoiceTemplatePreview(templateId, triggerElement) {
    const meta = INVOICE_TEMPLATE_META.find(item => item.id === templateId);
    if (!meta) return;
    const modal = document.getElementById('invoice-template-preview-modal');
    invoiceTemplatePreviewState.triggerElement =
      triggerElement instanceof HTMLElement
        ? triggerElement
        : document.activeElement instanceof HTMLElement ? document.activeElement : null;
    invoiceTemplatePreviewState.templateId = templateId;
    invoiceTemplatePreviewState.documentType = 'facture';
    renderInvoiceTemplatePreviewDocument();
    modal.style.display = 'flex';
    requestAnimationFrame(() => {
      fitInvoiceTemplatePreview();
      document.getElementById('invoice-template-preview-close')?.focus();
    });
  }

  function closeInvoiceTemplatePreview() {
    const modal = document.getElementById('invoice-template-preview-modal');
    if (!modal || getComputedStyle(modal).display === 'none') return;

    modal.style.display = 'none';
    const trigger = invoiceTemplatePreviewState.triggerElement;
    const templateId = invoiceTemplatePreviewState.templateId;
    invoiceTemplatePreviewState.triggerElement = null;

    // Attendre que le navigateur ait retiré la fenêtre de l’arbre de rendu
    // avant de restaurer le focus, notamment après une fermeture au clavier.
    requestAnimationFrame(() => {
      const currentTrigger = Array.from(
        document.querySelectorAll('[data-open-template-preview]')
      ).find(element => element.dataset.openTemplatePreview === templateId);
      const target = trigger?.isConnected ? trigger : currentTrigger;
      if (!target) return;

      target.focus({ preventScroll: true });
      // Si le nœud initial a été remplacé pendant l’ouverture, reprendre
      // le focus sur le bouton actuellement présent dans la galerie.
      if (document.activeElement !== target && currentTrigger && currentTrigger !== target) {
        currentTrigger.focus({ preventScroll: true });
      }
    });
  }

  function handleInvoiceTemplatePreviewKeydown(event) {
    const modal = document.getElementById('invoice-template-preview-modal');
    if (!modal || getComputedStyle(modal).display === 'none') return;

    if (event.key === 'Escape') {
      event.preventDefault();
      closeInvoiceTemplatePreview();
      return;
    }
    if (event.key !== 'Tab') return;

    const selector = [
      'a[href]', 'area[href]', 'input:not([disabled])', 'select:not([disabled])',
      'textarea:not([disabled])', 'button:not([disabled])',
      '[contenteditable="true"]', '[tabindex]:not([tabindex="-1"])'
    ].join(',');
    const focusable = Array.from(modal.querySelectorAll(selector)).filter(element =>
      !element.hidden &&
      element.getAttribute('aria-hidden') !== 'true' &&
      element.getClientRects().length > 0 &&
      getComputedStyle(element).visibility !== 'hidden'
    );

    if (!focusable.length) {
      event.preventDefault();
      modal.focus();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!modal.contains(document.activeElement)) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  document.addEventListener('keydown', handleInvoiceTemplatePreviewKeydown);
  document.getElementById('invoice-template-preview-close')?.addEventListener('click', closeInvoiceTemplatePreview);
  document.getElementById('invoice-template-preview-modal')?.addEventListener('click', event => {
    if (event.target === event.currentTarget) closeInvoiceTemplatePreview();
  });
  document.getElementById('invoice-template-preview-invoice')?.addEventListener('click', () => {
    invoiceTemplatePreviewState.documentType = 'facture';
    renderInvoiceTemplatePreviewDocument();
  });
  document.getElementById('invoice-template-preview-quote')?.addEventListener('click', () => {
    invoiceTemplatePreviewState.documentType = 'devis';
    renderInvoiceTemplatePreviewDocument();
  });
  document.getElementById('invoice-template-preview-zoom-in')?.addEventListener('click', () => {
    invoiceTemplatePreviewState.scale = Math.min(1.5, invoiceTemplatePreviewState.scale + 0.16);
    updateInvoiceTemplatePreviewZoom();
  });
  document.getElementById('invoice-template-preview-zoom-out')?.addEventListener('click', () => {
    invoiceTemplatePreviewState.scale = Math.max(0.28, invoiceTemplatePreviewState.scale - 0.16);
    updateInvoiceTemplatePreviewZoom();
  });
  document.getElementById('invoice-template-preview-zoom-fit')?.addEventListener('click', fitInvoiceTemplatePreview);
  document.getElementById('invoice-template-preview-use')?.addEventListener('click', () => {
    const state = invoiceTemplatePreviewState;
    if (!canUseInvoiceTemplate(state.user?.plan || 'gratuit', state.templateId)) return;
    const select = document.getElementById('facture_template');
    select.value = state.templateId;
    updateInvoiceTemplateSelection();
    closeInvoiceTemplatePreview();
    document.querySelector('[data-template-card="' + state.templateId + '"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  document.getElementById('facture_template')?.addEventListener('change', updateInvoiceTemplateSelection);
  document.getElementById('entreprise_nom')?.addEventListener('input', () => {
    const user = Api.currentUser() || {};
    renderInvoiceTemplateGallery(user, document.getElementById('facture_template').value);
  });
  window.addEventListener('resize', () => {
    updateInvoiceTemplatePreviewScales();
    const modal = document.getElementById('invoice-template-preview-modal');
    if (modal && getComputedStyle(modal).display !== 'none') fitInvoiceTemplatePreview();
  });
  // -------------------------------------------------------------------------------


  function fill() {
    const u = Api.currentUser();
    if (!u) {
      // Web : le cookie HttpOnly n'est pas lisible ; un profil absent du cache local ne
      // signifie pas absence de session. On vérifie auprès du serveur avant de conclure.
      // Hors ligne, hasSession() retombe sur le cache local.
      Api.hasSession().then((ok) => {
        if (ok && Api.currentUser()) { fill(); return; }
        if (!ok) {
          Api.clearSession({ remote: false });
          location.href = 'login.html';
        }
      });
      return;
    }
    document.getElementById('entreprise_nom').value = u.entreprise_nom || '';
    document.getElementById('entreprise_adresse').value = u.entreprise_adresse || '';
    document.getElementById('entreprise_telephone').value = u.entreprise_telephone || '';
    document.getElementById('entreprise_email').value = u.entreprise_email || '';
    document.getElementById('entreprise_ninea').value = u.entreprise_ninea || '';
    document.getElementById('entreprise_rccm').value = u.entreprise_rccm || '';
    document.getElementById('entreprise_site_web').value = u.entreprise_site_web || '';
    document.getElementById('entreprise_banque').value = u.entreprise_banque || '';
    document.getElementById('entreprise_rib').value = u.entreprise_rib || '';
    document.getElementById('entreprise_conditions_reglement').value = u.entreprise_conditions_reglement || '';
    document.getElementById('entreprise_mentions_legales').value = u.entreprise_mentions_legales || '';
    document.getElementById('devise').value = u.devise || 'FCFA';
    document.getElementById('facture_template').value = u.facture_template || 'classique';
    fillPersonnalisation(u.facture_personnalisation || null);
    const planLabels = { gratuit: 'Gratuit', starter: 'Starter', pro: 'Pro', entreprise: 'Entreprise' };
    document.getElementById('plan-actuel-label').textContent = planLabels[u.plan] || 'Gratuit';
    currentLogo = u.entreprise_logo || null;
    currentSignature = u.signature_default || null;
    renderLogoPreview();
    renderSignaturePreview();
    updateLivePreviewName();
    renderInvoiceTemplateGallery(u, u.facture_template || 'classique');
  }
  fill();

  // --- Personnalisation du modèle (couleurs / logo / police) ---------------------------------
  // Clés reconnues par le serveur (server/routes/auth.js) et le moteur de rendu
  // (public/js/facture-templates.js) : couleur_principale, couleur_secondaire, couleur_texte,
  // police, taille_texte, epaisseur_texte, logo_taille. Une case décochée = pas de valeur envoyée
  // pour cette couleur (le modèle garde son apparence d'origine).

  function fillPersonnalisation(perso) {
    for (const cle of PERSO_COULEURS) {
      const checkbox = document.getElementById(`perso_${cle}_active`);
      const input = document.getElementById(`perso_${cle}`);
      const valeur = perso && perso[cle];
      checkbox.checked = !!valeur;
      input.disabled = !valeur;
      if (valeur && /^#[0-9a-fA-F]{6}$/.test(valeur)) input.value = valeur;
      updatePersoColorValue(cle);
    }
    document.getElementById('perso_logo_taille').value = (perso && perso.logo_taille) || '';
    document.getElementById('perso_police').value = (perso && perso.police) || '';
    document.getElementById('perso_taille_texte').value = (perso && perso.taille_texte) || '';
    document.getElementById('perso_epaisseur_texte').value = (perso && perso.epaisseur_texte) || '';
  }

  function togglePersoColor(cle) {
    const active = document.getElementById(`perso_${cle}_active`).checked;
    document.getElementById(`perso_${cle}`).disabled = !active;
    updatePersoColorValue(cle);
  }

  function updatePersoColorValue(cle) {
    const active = document.getElementById(`perso_${cle}_active`).checked;
    const input = document.getElementById(`perso_${cle}`);
    document.getElementById(`perso_${cle}_value`).textContent = active ? input.value : 'Par défaut';
  }

  /** Construit l'objet facture_personnalisation à partir du formulaire (ou null si tout est par défaut). */
  function readPersonnalisationPayload() {
    const perso = {};
    for (const cle of PERSO_COULEURS) {
      if (document.getElementById(`perso_${cle}_active`).checked) {
        perso[cle] = document.getElementById(`perso_${cle}`).value;
      }
    }
    const police = document.getElementById('perso_police').value;
    const tailleTexte = document.getElementById('perso_taille_texte').value;
    const epaisseurTexte = document.getElementById('perso_epaisseur_texte').value;
    const logoTaille = document.getElementById('perso_logo_taille').value;
    if (police) perso.police = police;
    if (tailleTexte) perso.taille_texte = tailleTexte;
    if (epaisseurTexte) perso.epaisseur_texte = epaisseurTexte;
    if (logoTaille) perso.logo_taille = logoTaille;
    return Object.keys(perso).length ? perso : null;
  }

  function updateLivePreviewName() {
    const nom = document.getElementById('entreprise_nom').value;
    document.getElementById('lp-company-name').textContent = nom || 'Votre entreprise';
  }
  document.getElementById('entreprise_nom').addEventListener('input', updateLivePreviewName);

  function renderLogoPreview() {
    const preview = document.getElementById('logo-preview');
    const overlay = document.getElementById('logo-thumb-overlay');
    const removeBtn = document.getElementById('logo-remove-btn');
    const mockLogo = document.getElementById('lp-mock-logo');
    if (currentLogo) {
      preview.innerHTML = `<img src="${escapeHtml(currentLogo)}" alt="Logo" />`;
      mockLogo.innerHTML = `<img src="${escapeHtml(currentLogo)}" alt="Logo" />`;
      overlay.textContent = 'Changer';
      removeBtn.style.display = 'inline-flex';
    } else {
      preview.innerHTML = `<span class="logo-thumb-placeholder">${Icon('building')}</span>`;
      mockLogo.innerHTML = Icon('building');
      overlay.textContent = 'Ajouter';
      removeBtn.style.display = 'none';
    }
  }

  function logoFeedback(message, type) {
    const box = document.getElementById('logo-feedback');
    box.innerHTML = message ? `<div class="logo-feedback ${type}">${escapeHtml(message)}</div>` : '';
  }

  // Glisser-déposer sur la zone de logo (frontend uniquement — lecture locale du fichier).
  const logoDropzone = document.getElementById('logo-dropzone');
  ['dragenter', 'dragover'].forEach(evt => {
    logoDropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      logoDropzone.classList.add('dragover');
    });
  });
  ['dragleave', 'dragend'].forEach(evt => {
    logoDropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      logoDropzone.classList.remove('dragover');
    });
  });
  logoDropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    logoDropzone.classList.remove('dragover');
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) processLogoFile(file);
  });

  function renderSignaturePreview() {
    const preview = document.getElementById('signature-preview');
    const removeBtn = document.getElementById('signature-remove-btn');
    if (currentSignature) {
      preview.innerHTML = `<img src="${escapeHtml(currentSignature)}" alt="Signature" style="width:100%; height:100%; object-fit:contain;" />`;
      removeBtn.style.display = 'inline-flex';
    } else {
      preview.innerHTML = `<span style="color:var(--ink-soft); font-size:0.7rem;">Aucune signature</span>`;
      removeBtn.style.display = 'none';
    }
  }

  function handleLogoUpload(event) {
    const file = event.target.files[0];
    if (!file) return;
    processLogoFile(file);
    event.target.value = ''; // permet de resélectionner le même fichier ensuite
  }

  function processLogoFile(file) {
    if (!file.type.startsWith('image/')) { logoFeedback('Veuillez choisir un fichier image (PNG ou JPG).', 'error'); return; }
    if (file.size > 2 * 1024 * 1024) { logoFeedback('Image trop volumineuse (2 Mo maximum).', 'error'); return; }

    const reader = new FileReader();
    reader.onload = () => {
      currentLogo = reader.result;
      renderLogoPreview();
      logoFeedback('Logo mis à jour ✓ N\'oubliez pas d\'enregistrer.', 'success');
    };
    reader.onerror = () => logoFeedback('Impossible de lire ce fichier, veuillez réessayer.', 'error');
    reader.readAsDataURL(file);
  }

  function removeLogo() {
    currentLogo = null;
    renderLogoPreview();
    logoFeedback('Logo retiré. N\'oubliez pas d\'enregistrer.', 'success');
  }

  function handleSignatureUpload(event) {
    const file = event.target.files[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) { alert('Veuillez choisir un fichier image.'); return; }
    if (file.size > 2 * 1024 * 1024) { alert('Image trop volumineuse (2 Mo maximum).'); return; }

    const reader = new FileReader();
    reader.onload = () => {
      currentSignature = reader.result;
      renderSignaturePreview();
    };
    reader.readAsDataURL(file);
  }

  function removeSignature() {
    currentSignature = null;
    renderSignaturePreview();
  }

  const entrepriseForm = document.getElementById('entreprise-form');
  const entrepriseSaveButton = document.getElementById('entreprise-save-button') || entrepriseForm?.querySelector('button[type=submit]');

  function showEntrepriseMessage(message, type = 'success') {
    const msg = document.getElementById('msg');
    if (!msg) return;
    msg.innerHTML = '';
    const box = document.createElement('div');
    box.className = type === 'error' ? 'error-box' : 'success-box';
    box.setAttribute('role', type === 'error' ? 'alert' : 'status');
    box.setAttribute('aria-live', 'polite');
    box.textContent = message;
    msg.appendChild(box);
  }

  if (entrepriseForm) {
    entrepriseForm.addEventListener('invalid', (e) => {
      const field = e.target;
      if (field && field.id === 'entreprise_email') {
        showEntrepriseMessage('L’adresse email de l’entreprise est invalide. Corrigez-la avant d’enregistrer.', 'error');
      }
    }, true);
  }

  if (entrepriseForm) entrepriseForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    e.stopPropagation();

    if (entrepriseSaveButton?.disabled) return;

    // Tout ce qui suit — y compris la construction du payload — est maintenant à l'intérieur
    // du try/catch/finally. Avant ce correctif, setButtonLoading() et la construction du
    // payload s'exécutaient AVANT le bloc try : la moindre exception à cet endroit (site
    // servi depuis un cache obsolète, extension navigateur qui modifie le DOM, champ
    // manquant après une future modification du formulaire...) remontait sans être
    // interceptée, sans aucun message, et sans jamais réactiver le bouton — exactement le
    // symptôme « le bouton ne fait aucune action ». Un try/finally englobant garantit
    // désormais qu'un message s'affiche et que le bouton se réactive dans TOUS les cas,
    // quelle que soit la cause de l'échec.
    let restore = () => {};
    try {
      restore = setButtonLoading(entrepriseSaveButton, 'Enregistrement…');
      showEntrepriseMessage('Enregistrement en cours…', 'success');

      const templateField = document.getElementById('facture_template');
      const template = templateField?.value || 'classique';
      const payload = {
        entreprise_nom: document.getElementById('entreprise_nom')?.value || '',
        entreprise_logo: currentLogo,
        signature_default: currentSignature,
        entreprise_adresse: document.getElementById('entreprise_adresse')?.value || '',
        entreprise_telephone: document.getElementById('entreprise_telephone')?.value || '',
        entreprise_email: document.getElementById('entreprise_email')?.value || '',
        entreprise_ninea: document.getElementById('entreprise_ninea')?.value || '',
        entreprise_rccm: document.getElementById('entreprise_rccm')?.value || '',
        entreprise_site_web: document.getElementById('entreprise_site_web')?.value || '',
        entreprise_banque: document.getElementById('entreprise_banque')?.value || '',
        entreprise_rib: document.getElementById('entreprise_rib')?.value || '',
        entreprise_conditions_reglement: document.getElementById('entreprise_conditions_reglement')?.value || '',
        entreprise_mentions_legales: document.getElementById('entreprise_mentions_legales')?.value || '',
        devise: document.getElementById('devise')?.value || 'FCFA',
        facture_template: template,
        facture_personnalisation: readPersonnalisationPayload()
      };

      const result = await Api.put('/auth/entreprise', payload);
      if (!result?.user) throw new Error('Le serveur a confirmé la requête mais n’a pas renvoyé le profil utilisateur.');

      localStorage.setItem('sf_user', JSON.stringify(result.user));
      // Re-synchronise immédiatement l'interface avec la valeur réellement acceptée par le serveur.
      if (templateField) templateField.value = result.user.facture_template || template;
      fillPersonnalisation(result.user.facture_personnalisation || null);
      showEntrepriseMessage('Informations enregistrées avec succès ✓', 'success');
    } catch (err) {
      // Visible dans la console navigateur (F12) pour diagnostiquer un futur cas encore non
      // prévu, en plus du message affiché à l'utilisateur.
      console.error('[SunupilotPro] Échec de l’enregistrement des paramètres entreprise :', err);
      showEntrepriseMessage(err?.message || 'Impossible d’enregistrer les modifications.', 'error');
    } finally {
      restore();
    }
  });

  async function afficherStatutEmail() {
    const statut = document.getElementById('email-statut');
    try {
      const { user } = await Api.get('/auth/me');
      const verifie = Boolean(user.email_verified_at);
      statut.textContent = verifie ? `${user.email} est confirmée.` : `${user.email} n’est pas encore confirmée.`;
      document.getElementById('email-renvoi').classList.toggle('u-d-none', verifie);
    } catch (err) { /* l'information reste facultative */ }
  }
  async function renvoyerVerificationEmail() {
    const statut = document.getElementById('email-statut');
    try {
      const { message } = await Api.post('/auth/renvoyer-verification', {});
      statut.textContent = message;
    } catch (err) { statut.textContent = err.message; }
  }
  afficherStatutEmail();

  async function exporterMesDonnees() {
    const bouton = document.getElementById('export-compte');
    const message = document.getElementById('export-msg');
    bouton.disabled = true;
    message.textContent = 'Préparation du fichier…';
    try {
      await Api.download('/compte/export', {
        filename: 'sunupilot-export.json',
        errorMessage: "Impossible d’exporter les données."
      });
      message.textContent = 'Fichier téléchargé.';
    } catch (err) {
      message.textContent = err.message;
    } finally {
      bouton.disabled = false;
    }
  }

  function ouvrirClotureModal() {
    document.getElementById('cloture-msg').textContent = '';
    document.getElementById('cloture-modal').style.display = 'flex';
    document.getElementById('cloture-confirmation').focus();
  }
  function fermerClotureModal() {
    document.getElementById('cloture-password').value = '';
    document.getElementById('cloture-modal').style.display = 'none';
  }

  async function fermerMonCompte() {
    const message = document.getElementById('cloture-msg');
    try {
      await Api.post('/compte/cloture', {
        confirmation: document.getElementById('cloture-confirmation').value,
        password: document.getElementById('cloture-password').value
      });
      await Api.logout();
      window.location.href = '/';
    } catch (err) {
      message.textContent = err.message;
    }
  }

  function openResetModal() {
    document.getElementById('reset-modal-error').innerHTML = '';
    document.getElementById('reset-modal').style.display = 'flex';
  }
  function closeResetModal() { document.getElementById('reset-modal').style.display = 'none'; }

  async function confirmReset() {
    try {
      await Api.del('/auth/donnees');
      closeResetModal();
      document.getElementById('reset-msg').innerHTML = `<div style="background:var(--emerald-light); color:var(--emerald); padding:10px 14px; border-radius:8px; margin:12px 0; font-size:0.85rem;">Le tableau de bord a été réinitialisé ✓</div>`;
    } catch (err) {
      document.getElementById('reset-modal-error').innerHTML = `<div class="error-box">${escapeHtml(err.message)}</div>`;
    }
  }
