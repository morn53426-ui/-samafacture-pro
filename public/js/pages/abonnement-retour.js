  requireAuthPage();
  const card = document.getElementById('result-card');
  const ref = new URLSearchParams(location.search).get('ref');

  function renderStatut(statut, plan, reference) {
    if (statut === 'payee') {
      card.innerHTML = `
        <div class="stat-icon icon-emerald" style="width:52px;height:52px;font-size:1.6rem;margin:0 auto 14px;">${Icon('check')}</div>
        <h3>Paiement confirmé</h3>
        <p style="color:var(--ink-soft);">Votre abonnement <strong>${escapeHtml(plan)}</strong> est actif. Votre profil et vos options ont été actualisés.</p>
        <p><a href="abonnement.html">Voir la date d’expiration</a></p>
        <a href="parametres.html" class="btn btn-primary" style="margin-top:10px; display:inline-flex;">Voir mes paramètres</a>
      `;
    } else if (statut === 'a_rapprocher') {
      card.innerHTML = `
        <div class="stat-icon icon-gold" style="width:52px;height:52px;font-size:1.6rem;margin:0 auto 14px;">${Icon('clipboard-check')}</div>
        <h3>Paiement reçu — vérification requise</h3>
        <p style="color:var(--ink-soft);">Le fournisseur a confirmé le règlement, mais votre forfait n'est pas activé automatiquement. Cette ancienne transaction doit être rapprochée d'une période d'abonnement valide. Votre plan actuel reste inchangé. Communiquez au support la référence ci-dessous :</p>
        <p style="margin:12px 0; padding:10px; border-radius:8px; background:var(--cream); overflow-wrap:anywhere;"><code>${escapeHtml(reference)}</code></p>
        <a href="parametres.html" class="btn btn-outline" style="margin-top:10px; display:inline-flex;">Retour aux paramètres</a>
      `;
    } else if (statut === 'echouee' || statut === 'expiree') {
      card.innerHTML = `
        <div class="stat-icon icon-clay" style="width:52px;height:52px;font-size:1.6rem;margin:0 auto 14px;">${Icon('x')}</div>
        <h3>Paiement non abouti</h3>
        <p style="color:var(--ink-soft);">Le paiement n'a pas pu être confirmé. Vous pouvez réessayer depuis les paramètres.</p>
      `;
    } else {
      card.innerHTML = `
        <div class="stat-icon icon-gold" style="width:52px;height:52px;font-size:1.6rem;margin:0 auto 14px;">${Icon('clock')}</div>
        <h3>Paiement en cours de traitement</h3>
        <p style="color:var(--ink-soft);">Cela peut prendre quelques instants. Cette page se met à jour automatiquement.</p>
      `;
    }
  }

  async function verifier() {
    if (!ref) {
      card.innerHTML = `<div class="empty-state"><div class="ic">${Icon('x')}</div>Référence de paiement manquante.</div>`;
      return;
    }
    try {
      const { statut, plan } = await Api.get(`/abonnement/statut/${encodeURIComponent(ref)}`);

      if (statut === 'payee') {
        // /auth/me est la source de vérité du profil après confirmation serveur du paiement.
        // Api.currentUser() lit localStorage uniquement : sans cette synchronisation, les
        // menus et fonctions Pro peuvent rester affichés comme Gratuit après un paiement réussi.
        try {
          const { user } = await Api.get('/auth/me');
          if (user) Api.updateUser(user);
          renderStatut(statut, user?.plan || plan, ref);
        } catch (profileError) {
          console.warn('Paiement confirmé, mais le profil local n’a pas pu être actualisé :', profileError);
          renderStatut(statut, plan, ref);
        }
        return;
      }

      renderStatut(statut, plan);
      if (statut === 'en_attente') setTimeout(verifier, 4000); // repasse vérifier périodiquement
    } catch (err) {
      card.innerHTML = `<div class="empty-state"><div class="ic">${Icon('x')}</div>${escapeHtml(err.message)}</div>`;
    }
  }
  verifier();
