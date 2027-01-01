  requireAuthPage();
  const id = new URLSearchParams(location.search).get('id');
  let user, templates;

  function partagerFactureCourante() {
    return partagerDocumentWhatsApp(window.__sfCurrentInvoice);
  }

  // Découpe une suite de règles CSS de premier niveau (ex. @page { ... } @page:first { ... })
  // en conservant les chaînes CSS et leurs échappements.
  function decouperReglesCss(css) {
    const regles = [];
    let debut = 0;
    let profondeur = 0;
    let guillemet = null;
    let echappe = false;
    for (let i = 0; i < css.length; i += 1) {
      const caractere = css[i];
      if (echappe) { echappe = false; continue; }
      if (guillemet) {
        if (caractere === '\\') echappe = true;
        else if (caractere === guillemet) guillemet = null;
        continue;
      }
      if (caractere === '"' || caractere === "'") { guillemet = caractere; continue; }
      if (caractere === '{') profondeur += 1;
      else if (caractere === '}') {
        profondeur -= 1;
        if (profondeur === 0) {
          const regle = css.slice(debut, i + 1).trim();
          if (regle) regles.push(regle);
          debut = i + 1;
        }
      }
    }
    return regles;
  }

  // Les marges @page sont propres à l'entreprise et au document : leurs règles sont insérées
  // via CSSOM dans la feuille externe (css/facture-detail.css), sans bloc <style> injecté,
  // pour rester compatibles avec une CSP style-src sans 'unsafe-inline'.
  function appliquerIdentiteImpression(css) {
    const link = document.getElementById('sf-print-page-identity');
    const sheet = link && link.sheet;
    if (!sheet) {
      console.warn('Feuille de style d’impression introuvable : identité de page non répétée.');
      return;
    }
    for (const regle of decouperReglesCss(css)) {
      try {
        sheet.insertRule(regle, sheet.cssRules.length);
      } catch (err) {
        console.warn('Règle d’impression ignorée : ' + err.message);
      }
    }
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
      await Api.download(`/factures/${id}/pdf`, {
        filename: `document-${id}.pdf`,
        preferDisposition: true,
        errorMessage: (res) => `Erreur ${res.status} lors de la génération du PDF.`,
        validate: (blob) => {
          if (!blob.size) throw new Error('Le PDF généré est vide. Réessayez ou utilisez l’impression du navigateur.');
        }
      });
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
    const [{ user: freshUser }, { facture, lignes, qr_code, issuer }] = await Promise.all([
      Api.get('/auth/me'),
      Api.get(`/factures/${id}`)
    ]);
    // Une pièce émise utilise l'identité, le logo, le modèle et la personnalisation
    // figés à l'émission. Les documents historiques sans instantané gardent le repli actuel.
    user = issuer ? { ...freshUser, ...issuer } : freshUser;
    window.__sfCurrentInvoice = facture;
    templates = createFactureTemplates({
      escapeHtml,
      formatDate: (iso) => formatDate(iso, user),
      statutBadge,
      // La devise est figée par document : afficher celle de la facture, pas celle du
      // réglage courant de l'utilisateur (elle peut différer pour un document historique
      // ou créé via une autre intégration). user.devise ne sert que de repli.
      formatMontant: (n) => formatMontant(n, facture.devise || user.devise, user)
    });

    const isDevis = facture.type === 'devis';
    document.title = `${isDevis ? 'Devis' : 'Facture'} — Sunupilot`;
    const template = user.facture_template || 'classique';

    // Les zones de marge @page sont rendues par Chromium sur chaque feuille imprimée.
    // Elles sont appliquées après le chargement des données, sans modifier l'aperçu écran.
    appliquerIdentiteImpression(templates.printPageIdentityCss({ user, facture, isDevis }));

    function renderDocument() {
      document.getElementById('doc').innerHTML = templates.renderInvoiceHtml({
        user, facture, lignes, isDevis, qrCode: qr_code, template,
        // Personnalisation (couleurs/logo/police) enregistrée par l'utilisateur — voir
        // public/parametres.html et server/routes/auth.js. Absente => rendu par défaut du modèle,
        // inchangé. C'est cette même page qui est capturée par Puppeteer pour générer le PDF
        // (server/utils/pdf.js), donc rien d'autre à modifier pour que la personnalisation
        // s'applique aussi au PDF téléchargé.
        personnalisation: user.facture_personnalisation || null
      });
    }
    renderDocument();
    const lignesDenses = Array.isArray(lignes) &&
      lignes.length >= 20 &&
      lignes.filter(ligne => String(ligne.designation || '').length >= 160).length >=
        Math.ceil(lignes.length * 0.75);
    document.getElementById('doc').className =
      `invoice-doc tpl-${template}${template === 'classique' && lignesDenses ? ' invoice-doc--dense-print' : ''}`;

    // Option d'affichage du tampon d'impayé, enregistrée par facture : un changement
    // ici met à jour l'aperçu, l'impression et le prochain PDF sans toucher au statut.
    const toggleContainer = document.getElementById('toolbar-stamp-toggle');
    const toggle = document.getElementById('afficher-tampon-non-paye');
    if (!isDevis) {
      toggleContainer.hidden = false;
      toggle.checked = Number(facture.afficher_tampon_non_paye ?? 1) !== 0;
      toggle.addEventListener('change', async () => {
        const voulu = toggle.checked;
        toggle.disabled = true;
        try {
          const { facture: miseAJour } = await Api.request(`/factures/${id}/affichage-tampon`, {
            method: 'PATCH',
            body: { afficher_tampon_non_paye: voulu }
          });
          facture.afficher_tampon_non_paye = miseAJour.afficher_tampon_non_paye;
          window.__sfCurrentInvoice = facture;
          renderDocument();
        } catch (err) {
          toggle.checked = !voulu;
          if (typeof showToast === 'function') showToast(err.message, 'error');
        } finally {
          toggle.disabled = false;
        }
      });
    }

    // Signal utilisé par la génération de PDF côté serveur (Puppeteer attend cette variable
    // avant de capturer la page — voir server/routes/factures.js, route /:id/pdf).
    window.__docReady = true;
  }

  load().catch(err => showFatalError(err.message));
