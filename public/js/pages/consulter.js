  const params = new URLSearchParams(location.search);
  const id = params.get('id');
  const code = params.get('code');

  async function load() {
    if (!id || !code) {
      document.getElementById('doc').innerHTML = `<div class="empty-state"><div class="ic">${Icon('x')}</div>Ce lien est incomplet ou invalide.</div>`;
      return;
    }
    try {
      const data = await Api.get(`/public/consulter/${encodeURIComponent(id)}/${encodeURIComponent(code)}`);
      const facture = data.facture;
      const user = {
        nom: facture.user_nom,
        entreprise_nom: facture.entreprise_nom,
        entreprise_adresse: facture.entreprise_adresse,
        entreprise_telephone: facture.entreprise_telephone,
        entreprise_email: facture.entreprise_email,
        entreprise_logo: facture.entreprise_logo,
        entreprise_ninea: facture.entreprise_ninea,
        entreprise_rccm: facture.entreprise_rccm,
        entreprise_site_web: facture.entreprise_site_web,
        entreprise_conditions_reglement: facture.entreprise_conditions_reglement,
        entreprise_mentions_legales: facture.entreprise_mentions_legales,
        signature_default: facture.signature_default,
        cachet_entreprise: facture.cachet_entreprise
      };
      const templates = createFactureTemplates({
        escapeHtml,
        formatDate,
        statutBadge,
        formatMontant: (montant) => formatMontant(montant, facture.devise)
      });

      document.getElementById('doc').innerHTML = templates.renderInvoiceHtml({
        user,
        facture,
        lignes: data.lignes,
        isDevis: facture.type === 'devis',
        qrCode: null,
        template: facture.facture_template || 'classique',
        personnalisation: facture.facture_personnalisation
      });
    } catch (err) {
      document.getElementById('doc').innerHTML = `<div class="empty-state"><div class="ic">${Icon('x')}</div>${escapeHtml(err.message)}</div>`;
    }
  }
  load();
