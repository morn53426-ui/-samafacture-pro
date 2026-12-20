  requireAuthPage();
  const id = new URLSearchParams(location.search).get('id');
  let user, templates;

  function partagerFactureCourante() {
    return partagerDocumentWhatsApp(window.__sfCurrentInvoice);
  }

  // L'impression doit conserver la palette papier du modèle choisi, indépendamment du thème
  // de l'application. Le thème utilisateur est restauré lorsque l'aperçu d'impression se ferme.
  let themeAvantImpression = null;
  let impressionEnCours = false;

  function preparerThemeImpression() {
    if (impressionEnCours) return;
    impressionEnCours = true;
    themeAvantImpression = document.documentElement.getAttribute('data-theme');
    document.documentElement.setAttribute('data-theme', 'light');
  }

  function restaurerThemeApresImpression() {
    if (!impressionEnCours) return;
    if (themeAvantImpression === null) {
      document.documentElement.removeAttribute('data-theme');
    } else {
      document.documentElement.setAttribute('data-theme', themeAvantImpression);
    }
    themeAvantImpression = null;
    impressionEnCours = false;
  }

  window.addEventListener('beforeprint', preparerThemeImpression);
  window.addEventListener('afterprint', restaurerThemeApresImpression);

  async function telechargerPdf(btn) {
    const restore = setButtonLoading(btn, 'Génération du PDF…');
    try {
      const res = await fetch(`${API_BASE}/factures/${id}/pdf`, {
        headers: Api.authHeaders({ csrf: false })
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Erreur ${res.status} lors de la génération du PDF.`);
      }
      const blob = await res.blob();
      if (!blob.size) throw new Error('Le PDF généré est vide. Réessayez ou utilisez l’impression du navigateur.');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = (res.headers.get('content-disposition') || '').match(/filename="(.+)"/)?.[1] || `document-${id}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Certains navigateurs démarrent la lecture du téléchargement après le clic.
      // Une révocation immédiate peut produire un PDF vide ou interrompu.
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      alert(err.message);
    } finally {
      restore();
    }
  }

  async function load() {
    // 🐛 Correctif : l'utilisateur était lu depuis Api.currentUser() (localStorage `sf_user`),
    // rempli uniquement lors d'un login/register normal dans un vrai navigateur. Or cette même
    // page est aussi ouverte par Puppeteer en headless pour générer le PDF (server/utils/pdf.js) :
    // ce flux-là n'injecte qu'un token temporaire (`sf_token`) dans localStorage, jamais `sf_user`.
    // Résultat avant ce correctif : `Api.currentUser()` valait `null` dans ce contexte, et
    // `user.devise`/`user.facture_template` levait une exception synchrone dès le chargement du
    // script — la page ne rendait jamais rien, `window.__docReady` n'était jamais posé, et
    // Puppeteer finissait par expirer après 15s (échec systématique de la génération PDF, quel
    // que soit le modèle choisi). On récupère maintenant l'utilisateur via GET /auth/me, qui ne
    // dépend que du token (présent dans les deux contextes) — et on obtient au passage des
    // données toujours à jour (logo/modèle/personnalisation tout juste enregistrés).
    const [{ user: freshUser }, { facture, lignes, qr_code }] = await Promise.all([
      Api.get('/auth/me'),
      Api.get(`/factures/${id}`)
    ]);
    user = freshUser;
    window.__sfCurrentInvoice = facture;
    templates = createFactureTemplates({
      escapeHtml,
      formatDate: (iso) => formatDate(iso, user),
      statutBadge,
      formatMontant: (n) => formatMontant(n, user.devise, user)
    });

    const isDevis = facture.type === 'devis';
    document.title = `${isDevis ? 'Devis' : 'Facture'} — Sunupilot`;
    const template = user.facture_template || 'classique';

    // Les zones de marge @page sont rendues par Chromium sur chaque feuille imprimée.
    // Elles sont injectées après le chargement des données, sans modifier l'aperçu écran.
    let printIdentityStyle = document.getElementById('sf-print-page-identity');
    if (!printIdentityStyle) {
      printIdentityStyle = document.createElement('style');
      printIdentityStyle.id = 'sf-print-page-identity';
      document.head.appendChild(printIdentityStyle);
    }
    printIdentityStyle.textContent = templates.printPageIdentityCss({ user, facture, isDevis });

    document.getElementById('doc').innerHTML = templates.renderInvoiceHtml({
      user, facture, lignes, isDevis, qrCode: qr_code, template,
      // Personnalisation (couleurs/logo/police) enregistrée par l'utilisateur — voir
      // public/parametres.html et server/routes/auth.js. Absente => rendu par défaut du modèle,
      // inchangé. C'est cette même page qui est capturée par Puppeteer pour générer le PDF
      // (server/utils/pdf.js), donc rien d'autre à modifier pour que la personnalisation
      // s'applique aussi au PDF téléchargé.
      personnalisation: user.facture_personnalisation || null
    });
    const lignesDenses = Array.isArray(lignes) &&
      lignes.length >= 20 &&
      lignes.filter(ligne => String(ligne.designation || '').length >= 160).length >=
        Math.ceil(lignes.length * 0.75);
    document.getElementById('doc').className =
      `invoice-doc tpl-${template}${template === 'classique' && lignesDenses ? ' invoice-doc--dense-print' : ''}`;

    // Signal utilisé par la génération de PDF côté serveur (Puppeteer attend cette variable
    // avant de capturer la page — voir server/routes/factures.js, route /:id/pdf).
    window.__docReady = true;
  }

  load().catch(err => showFatalError(err.message));
