  requireAuthPage();
  renderSidebar('abonnement');

  const PLAN_LABELS = {
    gratuit: 'Gratuit',
    starter: 'Standard',
    pro: 'Pro',
    entreprise: 'Entreprise'
  };

  const PLAN_DESCRIPTIONS = {
    gratuit: 'Pour démarrer et gérer vos premiers documents.',
    starter: 'Pour facturer sans limite et structurer votre activité.',
    pro: 'Pour gagner du temps avec les outils avancés de Sunupilot.',
    entreprise: 'Pour les structures qui ont besoin d’options avancées.'
  };

  let intentionPaiement = null;
  window.SF_TARIFS_ABONNEMENT = {};
  window.SF_FACTURATION_ABONNEMENT = null;

  const PLANS = [
    {
      id: 'gratuit',
      nom: 'Gratuit',
      description: 'L’essentiel pour commencer.',
      icon: 'activity',
      features: [
        'Jusqu’à 10 factures par mois',
        'Devis illimités',
        'Gestion des clients et produits'
      ]
    },
    {
      id: 'starter',
      nom: 'Standard',
      description: 'Pour une activité qui se développe.',
      icon: 'trending-up',
      comingSoon: true,
      features: [
        'Factures illimitées',
        'Devis illimités',
        'Gestion des clients et produits',
        'Renouvellement automatique facultatif après consentement explicite'
      ]
    },
    {
      id: 'pro',
      nom: 'Pro',
      description: 'Pour travailler avec des outils avancés.',
      icon: 'star',
      popular: true,
      comingSoon: true,
      features: [
        'Tous les avantages Standard',
        'Signature électronique',
        '3 modèles premium de facture',
        'Export Excel',
        'Renouvellement automatique facultatif après consentement explicite'
      ]
    },
    {
      id: 'entreprise',
      nom: 'Entreprise',
      description: 'Pour les organisations en croissance.',
      icon: 'building',
      comingSoon: true,
      features: [
        'Avantages du plan Pro',
        'Modèles exclusifs Entreprise',
        'Gestion multi-sociétés',
        'Tableau de bord consolidé',
        'Droits et accès par société',
        'Renouvellement automatique facultatif après consentement explicite'
      ]
    }
  ];

  function trialEndDate(value) {
    if (!value) return null;
    const text = String(value).trim();
    const normalized = text.includes(' ') ? text.replace(' ', 'T') + 'Z' : text;
    const date = new Date(normalized);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function renderCurrentPlan(userOrPlan) {
    const user = userOrPlan && typeof userOrPlan === 'object' ? userOrPlan : { plan: userOrPlan };
    const planId = user.plan || 'gratuit';
    const plan = PLAN_LABELS[planId] ? planId : 'gratuit';
    const trialBanner = document.getElementById('trial-banner');
    document.getElementById('current-plan-name').textContent = PLAN_LABELS[plan];
    document.getElementById('current-plan-description').textContent = PLAN_DESCRIPTIONS[plan];

    if (user.trial_status === 'trialing') {
      const end = trialEndDate(user.trial_ends_at);
      const remainingMs = end ? end.getTime() - Date.now() : 0;
      const daysLeft = Math.max(0, Math.ceil(remainingMs / 86400000));
      const trialPlan = PLAN_LABELS[user.trial_plan || plan] || PLAN_LABELS[plan];
      document.getElementById('current-plan-status').innerHTML =
        '<span class="status-dot"></span> Essai gratuit · ' + daysLeft + ' jour' + (daysLeft > 1 ? 's' : '') + ' restant' + (daysLeft > 1 ? 's' : '');
      if (trialBanner) {
        const endLabel = end ? new Intl.DateTimeFormat('fr-SN', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Africa/Dakar' }).format(end) : 'date de fin indisponible';
        trialBanner.hidden = false;
        trialBanner.innerHTML = '<div class="trial-status-copy"><span class="subscription-overline">Essai gratuit en cours</span>' +
          '<h2>Votre formule ' + escapeHtml(trialPlan) + ' est offerte pendant votre essai</h2>' +
          '<p>Fin de l’essai : <strong>' + escapeHtml(endLabel) + '</strong>. Le compteur ne redémarre pas lorsque vous changez de formule.</p>' +
          '<small>Aucune carte bancaire et aucun prélèvement automatique. À l’échéance, votre compte repasse au plan Gratuit et vos données restent conservées.</small></div>' +
          '<div class="trial-plan-switch"><label for="trial-plan-change">Changer de formule pendant l’essai</label>' +
          '<select id="trial-plan-change"><option value="starter">Standard</option><option value="pro">Pro</option><option value="entreprise">Entreprise</option></select>' +
          '<button type="button" class="btn btn-outline" id="trial-plan-change-button""' + sfClick('changeTrialPlan', '$this') + '>Appliquer sans réinitialiser le délai</button></div>';
        const select = document.getElementById('trial-plan-change');
        if (select) select.value = user.trial_plan || plan;
        const button = document.getElementById('trial-plan-change-button');
        if (button && remainingMs <= 0) button.disabled = true;
      }
    } else {
      document.getElementById('current-plan-status').innerHTML =
        '<span class="status-dot"></span> Formule associée à votre compte';
      if (trialBanner) {
        if (user.trial_status === 'expired') {
          trialBanner.hidden = false;
          trialBanner.innerHTML = '<div class="trial-status-copy"><span class="subscription-overline">Période d\'essai terminée</span><h2>Votre compte est sur le plan Gratuit</h2><p>Votre espace, vos clients, vos factures et vos documents restent conservés.</p><small>Aucun paiement ni prélèvement automatique n’a été effectué.</small></div>';
        } else {
          trialBanner.hidden = true;
          trialBanner.innerHTML = '';
        }
      }
    }
    // Le sélecteur de repli ne propose volontairement que Gratuit.
    document.getElementById('plan-select').value = 'gratuit';
  }

  function renderPlanCard(plan, user, moyens) {
    const isCurrent = user.plan === plan.id;
    const isFree = plan.id === 'gratuit';
    const isSoon = !!plan.comingSoon;
    const price = plan.id === 'gratuit' ? 0 : Number(moyens.tarifs?.[plan.id] || 0);
    const priceHtml = isFree
      ? '<span class="plan-price-free">Gratuit</span>'
      : '<span class="plan-price-value">Tarif mensuel à confirmer</span><span class="plan-price-period">par mois · renouvellement automatique prévu</span>';

    let actions = '';
    if (isCurrent) {
      actions = '<div class="plan-current-action"><span class="ic">' + Icon('check-circle') + '</span> Votre formule actuelle</div>';
    } else if (isSoon) {
      actions = '<button type="button" class="btn btn-outline plan-action" disabled><span class="ic">' + Icon('clock') + '</span> Abonnement mensuel en préparation</button>';
    } else if (isFree) {
      actions = '<div class="plan-free-note">Inclus sans frais</div>';
    } else {
      const providers = [];
      if (moyens.wave) {
        providers.push('<button type="button" class="btn btn-primary plan-action""' + sfClick('preparerPaiement', plan.id, 'wave', '$this') + '>' + Icon('smartphone') + ' Payer avec Wave</button>');
      }
      if (moyens.paydunya) {
        providers.push('<button type="button" class="btn btn-outline plan-action""' + sfClick('preparerPaiement', plan.id, 'paydunya', '$this') + '>' + Icon('credit-card') + ' Payer avec PayDunya</button>');
      }
      actions = providers.length
        ? '<div class="plan-payment-actions">' + providers.join('') + '</div>'
        : '<div class="plan-unavailable"><span class="ic">' + Icon('info') + '</span> Paiement en ligne non configuré</div>';
    }

    return '<article class="subscription-plan-card' +
      (plan.popular ? ' is-popular' : '') +
      (isCurrent ? ' is-current' : '') +
      (isSoon ? ' is-coming-soon' : '') +
      '" data-plan="' + plan.id + '">' +
      (plan.popular ? '<div class="plan-popular-ribbon">LE PLUS POPULAIRE</div>' : '') +
      '<div class="plan-card-top">' +
        '<span class="plan-icon">' + Icon(plan.icon) + '</span>' +
        (isCurrent ? '<span class="plan-current-badge">Plan actuel</span>' : '') +
        (isSoon ? '<span class="plan-soon-badge">À venir</span>' : '') +
      '</div>' +
      '<h3>' + plan.nom + '</h3>' +
      '<p class="plan-description">' + plan.description + '</p>' +
      '<div class="plan-price">' + priceHtml + '</div>' +
      '<div class="plan-divider"></div>' +
      '<p class="plan-includes">CE QUI EST INCLUS</p>' +
      '<ul class="plan-feature-list">' + plan.features.map(feature =>
        '<li><span class="ic">' + Icon('check') + '</span>' + feature + '</li>'
      ).join('') + '</ul>' +
      '<div class="plan-card-actions">' + actions + '</div>' +
    '</article>';
  }

  async function loadPlans() {
    let user = Api.currentUser() || {};
    try {
      const session = await Api.get('/auth/me');
      if (session && session.user) {
        user = session.user;
        localStorage.setItem('sf_user', JSON.stringify(user));
      }
    } catch (_) {
      // Le cache local reste un repli d'affichage ; toutes les actions restent validées par l'API.
    }
    renderCurrentPlan(user);

    let moyens;
    try {
      moyens = await Api.get('/abonnement/moyens-disponibles');
    } catch (err) {
      document.getElementById('plan-cards').innerHTML =
        '<div class="error-box">Impossible de charger les offres : ' + escapeHtml(err.message) + '</div>';
      return;
    }

    const safeMoyens = {
      wave: !!moyens.wave,
      orange_money: !!moyens.orange_money,
      carte: !!moyens.carte,
      paydunya: !!moyens.paydunya,
      tarifs: moyens.tarifs || {},
      facturation: moyens.facturation || null
    };

    window.SF_TARIFS_ABONNEMENT = safeMoyens.tarifs;
    window.SF_FACTURATION_ABONNEMENT = safeMoyens.facturation;

    document.getElementById('plan-cards').innerHTML = PLANS
      .map(plan => renderPlanCard(plan, user, safeMoyens))
      .join('');

    if (safeMoyens.facturation?.mode === 'prepaye') renderPrepaid(moyens.catalogue || [], safeMoyens, user);
    await renderSubscriptionState();

    const aucunMoyenConfigure = !safeMoyens.wave && !safeMoyens.paydunya && !safeMoyens.orange_money && !safeMoyens.carte;
    document.getElementById('plan-fallback').style.display = aucunMoyenConfigure ? 'block' : 'none';
  }

  const civilDate = value => new Intl.DateTimeFormat('fr-SN', { dateStyle: 'long', timeZone: 'UTC' })
    .format(new Date(String(value).slice(0, 10) + 'T00:00:00Z'));
  const fcfa = value => new Intl.NumberFormat('fr-SN', { maximumFractionDigits: 0 }).format(Number(value)) + ' FCFA';

  // Abonnement prépayé : formules, durées et prix viennent uniquement de la configuration serveur.
  function renderPrepaid(catalogue, moyens, user) {
    document.getElementById('offers-intro').textContent =
      'Payez une durée de 1 à 12 mois, sans prélèvement automatique. Un renouvellement avant expiration s’ajoute à votre date de fin actuelle.';
    const note = document.querySelector('.subscription-billing-note');
    if (note) note.textContent = 'Paiement par période';
    // Ces blocs décrivent le paiement récurrent encore indisponible : ils contrediraient le prépayé.
    // Les codes promo ne sont pas appliqués au paiement prépayé.
    document.querySelectorAll('.subscription-payment-methods, #subscription-promo-form').forEach(el => {
      (el.closest('.subscription-promo-preview') || el).hidden = true;
    });
    const providers = [['wave', 'Wave'], ['orange_money', 'Orange Money'], ['carte', 'Carte bancaire']].filter(([id]) => moyens[id]);
    const list = items => items.map(item => '<li>' + escapeHtml(item) + '</li>').join('');
    const cards = catalogue.filter(f => f.actif && f.durations.length).map(f => {
      const select = 'duree-' + f.plan;
      // Sans liste configurée par l'administrateur, on reprend les fonctionnalités réelles de la formule.
      const avantages = f.avantages.length ? f.avantages
        : (PLANS.find(p => p.id === f.plan)?.features || []).filter(item => !item.startsWith('Renouvellement automatique'));
      return '<article class="subscription-plan-card' + (user.plan === f.plan ? ' is-current' : '') + '" data-plan="' + escapeHtml(f.plan) + '">' +
        '<h3>' + escapeHtml(f.nom) + '</h3><p class="plan-description">' + escapeHtml(f.description) + '</p>' +
        '<div class="field"><label for="' + select + '">Durée et prix</label><select id="' + select + '">' +
        f.durations.map(d => '<option value="' + d.months + '">' + d.months + ' mois — ' + fcfa(d.amount) + '</option>').join('') + '</select></div>' +
        '<p class="plan-includes">CE QUI EST INCLUS</p><ul class="plan-feature-list">' + list(avantages) + '</ul>' +
        (f.limites.length ? '<p class="plan-includes">LIMITES</p><ul class="plan-feature-list">' + list(f.limites) + '</ul>' : '') +
        '<div class="plan-card-actions"><div class="plan-payment-actions">' +
        (providers.length
          ? providers.map(([id, label]) => '<button type="button" class="btn btn-primary plan-action" data-pay="' + id + '" data-plan="' + escapeHtml(f.plan) + '">' +
            (user.plan === f.plan ? 'Renouveler · ' : 'Souscrire · ') + label + '</button>').join('')
          : '<div class="plan-unavailable">Paiement en ligne non configuré</div>') +
        '</div></div></article>';
    });
    document.getElementById('plan-cards').innerHTML = cards.join('') || '<div class="card">Aucune formule n’est en vente pour le moment.</div>';
  }

  async function renderSubscriptionState() {
    let state;
    try { state = await Api.get('/abonnement/mon-abonnement'); } catch (_) { return; }
    const banner = document.getElementById('subscription-expiry');
    const title = state.notice?.type === 'trial_expired' ? 'Votre essai gratuit est terminé'
      : state.notice?.type === 'subscription_expired' ? 'Votre abonnement a expiré'
        : state.active ? 'Valable jusqu’au ' + civilDate(state.active.current_period_end) : '';
    banner.hidden = !title;
    if (title) {
      banner.innerHTML = '<div class="trial-status-copy"><h2>' + escapeHtml(title) + '</h2><p>' +
        (state.active
          ? 'Formule ' + escapeHtml(PLAN_LABELS[state.active.plan] || state.active.plan) + '. L’accès payant s’arrête au début de ce jour ; renouvelez avant pour cumuler la durée.'
          : 'Choisissez une formule et une durée pour retrouver les fonctionnalités payantes. Vos clients, factures et historiques sont conservés.') +
        '</p></div>';
    }
    const statuses = { en_attente: 'en attente', payee: 'payé', echouee: 'échoué', expiree: 'expiré', a_rapprocher: 'en vérification' };
    const rows = (state.periods || []).map(p => (p.statut === 'granted' ? 'Période accordée' : 'Période payée') + ' ' + (PLAN_LABELS[p.plan] || p.plan) +
      ' : du ' + civilDate(p.period_start) + ' au ' + civilDate(p.period_end))
      .concat((state.transactions || []).map(t => 'Paiement ' + fcfa(t.montant) + ' (' + (statuses[t.statut] || t.statut) + ') le ' + civilDate(t.created_at)));
    document.getElementById('subscription-history').hidden = !rows.length;
    document.getElementById('subscription-history-list').innerHTML = rows.map(row => '<li>' + escapeHtml(row) + '</li>').join('');
  }

  document.getElementById('plan-cards').addEventListener('click', async event => {
    const button = event.target.closest('[data-pay]');
    if (!button) return;
    const restore = setButtonLoading(button, 'Redirection…');
    try {
      const { checkout_url: url, qr_code: qr, reference } = await Api.post('/abonnement/payer', {
        plan: button.dataset.plan,
        fournisseur: button.dataset.pay,
        duree_mois: Number(document.getElementById('duree-' + button.dataset.plan).value)
      });
      if (!qr) { location.href = url; return; }
      // Orange Money : QR à scanner depuis un ordinateur, lien direct depuis un téléphone.
      restore();
      const box = document.getElementById('plan-msg');
      box.innerHTML = '<div class="card"><h3>Paiement Orange Money</h3><p>Scannez ce code avec Max It ou Orange Money (valable 10 minutes).</p>' +
        '<img alt="QR code de paiement Orange Money" width="220" height="220" src="data:image/png;base64,' + escapeHtml(qr) + '">' +
        '<p><a class="btn btn-primary" href="' + escapeHtml(url) + '" target="_blank" rel="noopener">Ouvrir dans l’application</a> ' +
        '<a class="btn btn-outline" href="abonnement-retour.html?ref=' + encodeURIComponent(reference) + '">J’ai payé</a></p></div>';
      box.scrollIntoView({ block: 'center' });
    } catch (err) {
      document.getElementById('plan-msg').innerHTML = '<div class="error-box">' + escapeHtml(err.message) + '</div>';
      restore();
    }
  });

  function preparerPaiement(plan, fournisseur) {
    const montant = Number(window.SF_TARIFS_ABONNEMENT?.[plan]);
    const facturation = window.SF_FACTURATION_ABONNEMENT;
    if (!facturation ||
        facturation.mode !== 'paiement_unique' ||
        facturation.renouvellement_automatique !== false ||
        facturation.expiration_automatique !== false ||
        facturation.acces_jusqua_changement_manuel !== true ||
        facturation.activation !== 'apres_confirmation') {
      document.getElementById('plan-msg').innerHTML =
        '<div class="error-box">Le paiement mensuel et son renouvellement automatique ne sont pas encore activés. Aucun paiement ne sera lancé.</div>';
      return;
    }
    if (!Number.isSafeInteger(montant) || montant <= 0) {
      document.getElementById('plan-msg').innerHTML =
        '<div class="error-box">Le tarif de cette formule est indisponible. Actualisez la page puis réessayez.</div>';
      return;
    }

    intentionPaiement = { plan, fournisseur, montant };
    document.getElementById('checkout-plan').textContent = PLAN_LABELS[plan] || plan;
    document.getElementById('checkout-amount').textContent = formatMontant(montant, 'FCFA');
    document.getElementById('checkout-provider').textContent =
      fournisseur === 'wave' ? 'Wave' : 'PayDunya';
    document.getElementById('checkout-disclosure-copy').textContent =
      'L’offre cible est mensuelle et renouvelable automatiquement. Le renouvellement ne sera activé qu’après validation d’un mandat accepté par le prestataire et consentement explicite.';
    document.getElementById('checkout-activation-copy').textContent =
      'Le plan est activé uniquement après confirmation du règlement par le fournisseur et validation côté serveur.';
    document.getElementById('checkout-agreement').checked = false;
    document.getElementById('checkout-continue').disabled = true;
    document.getElementById('checkout-message').textContent = '';
    document.getElementById('checkout-dialog').showModal();
  }

  function actualiserConfirmationPaiement() {
    document.getElementById('checkout-continue').disabled =
      !document.getElementById('checkout-agreement').checked;
  }

  function fermerPaiement() {
    const dialog = document.getElementById('checkout-dialog');
    if (dialog.open) dialog.close();
    intentionPaiement = null;
  }

  async function confirmerPaiement() {
    if (!intentionPaiement || !document.getElementById('checkout-agreement').checked) return;

    const btn = document.getElementById('checkout-continue');
    const restore = setButtonLoading(btn, 'Redirection…');
    try {
      const { checkout_url } = await Api.post('/abonnement/payer', {
        plan: intentionPaiement.plan,
        fournisseur: intentionPaiement.fournisseur
      });
      if (!checkout_url) throw new Error('Le fournisseur n’a pas retourné de lien de paiement.');
      location.href = checkout_url;
    } catch (err) {
      document.getElementById('checkout-message').innerHTML =
        '<div class="error-box">' + escapeHtml(err.message) + '</div>';
      restore();
      btn.disabled = !document.getElementById('checkout-agreement').checked;
    }
  }

  document.getElementById('checkout-dialog').addEventListener('close', () => {
    intentionPaiement = null;
  });

  async function changeTrialPlan(btn) {
    const select = document.getElementById('trial-plan-change');
    if (!select || !['starter', 'pro', 'entreprise'].includes(select.value)) return;
    const restore = setButtonLoading(btn, 'Mise à jour…');
    try {
      const { user } = await Api.put('/auth/plan', { plan: select.value });
      if (!user) throw new Error('Le serveur n’a pas renvoyé le profil mis à jour.');
      localStorage.setItem('sf_user', JSON.stringify(user));
      await loadPlans();
      document.getElementById('plan-msg').innerHTML = '<div class="success-notice">Formule mise à jour. Votre date de fin d’essai reste inchangée.</div>';
    } catch (err) {
      document.getElementById('plan-msg').innerHTML = '<div class="error-box">' + escapeHtml(err.message) + '</div>';
    } finally {
      restore();
    }
  }

  async function changePlan(btn) {
    const plan = document.getElementById('plan-select').value;
    const restore = setButtonLoading(btn, 'Mise à jour…');
    try {
      const { user } = await Api.put('/auth/plan', { plan });
      localStorage.setItem('sf_user', JSON.stringify(user));
      renderCurrentPlan(user);
      document.getElementById('plan-msg').innerHTML =
        '<div class="success-notice"><span class="ic">' + Icon('check-circle') + '</span> Formule Gratuit activée. Rechargez la page pour actualiser les options.</div>';
      await loadPlans();
    } catch (err) {
      document.getElementById('plan-msg').innerHTML = '<div class="error-box">' + escapeHtml(err.message) + '</div>';
    } finally {
      restore();
    }
  }


  const promoForm=document.getElementById('subscription-promo-form');
  if(promoForm){
    promoForm.addEventListener('submit',async event=>{
      event.preventDefault();
      const button=document.getElementById('subscription-promo-submit');
      const result=document.getElementById('subscription-promo-result');
      const restore=setButtonLoading(button,'Vérification…');
      try{
        const plan=document.getElementById('subscription-promo-plan').value;
        const code=document.getElementById('subscription-promo-code').value.trim().toUpperCase();
        const preview=await Api.post('/abonnement/code-promo/preview',{plan,code});
        const formatXof=value=>new Intl.NumberFormat('fr-SN',{maximumFractionDigits:0}).format(Number(value))+' '+preview.currency;
        result.textContent='Code valide : '+preview.code+' · Prix initial : '+formatXof(preview.amount_before)+
          ' · Réduction : '+formatXof(preview.discount_amount)+' · Total estimé : '+formatXof(preview.amount_after)+
          '. Aucun paiement n’a été lancé.';
      }catch(error){result.textContent=error.message||'Impossible de vérifier ce code promo.';}
      finally{restore();}
    });
  }

  loadPlans();
