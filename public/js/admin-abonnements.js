// Onglet « Abonnements » du centre administrateur. Le serveur vérifie les droits à chaque appel.
(function () {
  const byId = id => document.getElementById(id);
  const tab = byId('tab-saas');
  if (!tab) return;
  let catalogue = [];

  const status = (text) => { byId('saas-status').textContent = text; };
  const lines = value => value.split('\n').map(line => line.trim()).filter(Boolean);
  const cell = text => { const td = document.createElement('td'); td.textContent = text; return td; };

  function fillPlanForm() {
    const form = byId('saas-plan-form');
    const formule = catalogue.find(f => f.plan === form.elements.plan.value);
    if (!formule) return;
    form.elements.nom.value = formule.nom;
    form.elements.description.value = formule.description;
    form.elements.avantages.value = formule.avantages.join('\n');
    form.elements.limites.value = formule.limites.join('\n');
    form.elements.actif.checked = formule.actif;
  }

  async function loadCatalogue() {
    const data = await Api.get('/admin/saas/catalogue');
    catalogue = data.formules;
    byId('saas-trial-form').elements.days.value = data.jours_essai;
    byId('saas-prices').replaceChildren(...catalogue.map(f => {
      const li = document.createElement('li');
      li.textContent = f.nom + ' : ' + (f.durations.map(d => d.months + ' mois = ' + d.amount + ' FCFA').join(' · ') || 'aucun prix publié');
      return li;
    }));
    fillPlanForm();
    if (!data.checkout_active) status('Le paiement en ligne est désactivé sur ce serveur (SAAS_PREPAID_CHECKOUT_ENABLED).');
  }

  const describe = {
    abonnement: i => ['Compte ' + i.user_id, i.email, i.plan, i.statut || 'essai', String(i.current_period_end || i.trial_ends_at).slice(0, 10)],
    paiement: i => ['Compte ' + i.user_id, i.email, i.plan + ' · ' + (i.interval_months || '—') + ' mois', i.montant + ' ' + i.devise, i.statut, String(i.created_at).slice(0, 10)],
    notification: i => ['Compte ' + i.user_id, i.email, i.scope + ' ' + i.kind, String(i.period_end).slice(0, 10), i.statut || '—', i.dernier_code_erreur || '']
  };

  async function loadRows() {
    const path = byId('saas-view').value;
    const data = await Api.get('/admin/saas' + path);
    const kind = path === '/paiements' ? 'paiement' : path === '/notifications' ? 'notification' : 'abonnement';
    const rows = data.items.concat(data.essais || []).map(item => {
      const tr = document.createElement('tr');
      tr.append(...describe[kind](item).map(cell));
      if (kind === 'abonnement' && item.statut === 'active') {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'admin-button admin-button-secondary';
        button.textContent = 'Annuler';
        button.addEventListener('click', () => run(async () => {
          const reason = window.prompt('Motif de l’annulation (les jours restants sont perdus pour le client) :');
          if (!reason) return;
          await Api.post('/admin/saas/abonnements/' + item.id + '/annuler', { reason });
          await loadRows();
        }));
        const td = document.createElement('td');
        td.append(button);
        tr.append(td);
      }
      return tr;
    });
    if (!rows.length) { const tr = document.createElement('tr'); tr.append(cell('Aucun élément.')); rows.push(tr); }
    byId('saas-rows').replaceChildren(...rows);
  }

  async function run(task) {
    try { await task(); } catch (error) { status(error.message || 'Opération impossible.'); }
  }

  function onSubmit(id, handler) {
    byId(id).addEventListener('submit', event => {
      event.preventDefault();
      const form = event.currentTarget;
      run(async () => { await handler(form.elements); status('Enregistré.'); await loadCatalogue(); await loadRows(); });
    });
  }

  onSubmit('saas-price-form', f => Api.put('/admin/saas/tarifs/' + f.plan.value + '/' + f.months.value,
    { amount: f.amount.value === '' ? null : Number(f.amount.value) }));
  onSubmit('saas-plan-form', f => Api.put('/admin/saas/formules/' + f.plan.value, {
    nom: f.nom.value, description: f.description.value, avantages: lines(f.avantages.value), limites: lines(f.limites.value), actif: f.actif.checked
  }));
  onSubmit('saas-trial-form', f => Api.put('/admin/saas/essai', { days: Number(f.days.value) }));
  let requestId = null;
  onSubmit('saas-grant-form', async f => {
    requestId = requestId || 'grant-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    await Api.post('/admin/saas/accorder', { user_id: Number(f.user_id.value), plan: f.plan.value, days: Number(f.days.value), reason: f.reason.value, request_id: requestId });
    requestId = null;
  });
  byId('saas-plan-form').elements.plan.addEventListener('change', fillPlanForm);
  byId('saas-view').addEventListener('change', () => run(loadRows));
  tab.addEventListener('click', () => run(async () => { await loadCatalogue(); await loadRows(); }));
})();
