  requireAuthPage();
  const id = new URLSearchParams(location.search).get('id');
  let user, templates;
  let factureCourante, lignesCourantes, qrCodeCourant, isDevisCourant, templateCourant;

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

  function renderCurrentInvoice() {
    document.getElementById('doc').innerHTML = templates.renderInvoiceHtml({
      user,
      facture: factureCourante,
      lignes: lignesCourantes,
      isDevis: isDevisCourant,
      qrCode: qrCodeCourant,
      template: templateCourant,
      personnalisation: user.facture_personnalisation || null
    });
    const lignesDenses = Array.isArray(lignesCourantes) &&
      lignesCourantes.length >= 20 &&
      lignesCourantes.filter(ligne => String(ligne.designation || '').length >= 160).length >=
        Math.ceil(lignesCourantes.length * 0.75);
    document.getElementById('doc').className =
      `invoice-doc tpl-${templateCourant}${templateCourant === 'classique' && lignesDenses ? ' invoice-doc--dense-print' : ''}`;
  }

  async function enregistrerAffichageTampon(checkbox) {
    if (!factureCourante || isDevisCourant) return;
    const ancienneValeur = Number(factureCourante.afficher_tampon_statut ?? 1) !== 0;
    const nouvelleValeur = checkbox.checked;
    if (ancienneValeur === nouvelleValeur) return;

    checkbox.disabled = true;
    try {
      await Api.put(`/factures/${id}/options-affichage`, {
        afficher_tampon_statut: nouvelleValeur
      });
      // Conserver le statut financier déjà résolu par GET /:id : cette route ne change
      // que la préférence de rendu et ne doit jamais recalculer ou remplacer le statut.
      factureCourante = {
        ...factureCourante,
        afficher_tampon_statut: nouvelleValeur ? 1 : 0
      };
      window.__sfCurrentInvoice = factureCourante;
      renderCurrentInvoice();
    } catch (err) {
      checkbox.checked = ancienneValeur;
      alert(err.message);
    } finally {
      checkbox.disabled = false;
    }
  }

  // Ajuste automatiquement la densité d'impression : une facture moyenne qui dépasse
  // de peu une feuille A4 resserre ses espacements (polices et contenus intacts) pour
  // garder le pied de page sur la même feuille. Les documents très longs conservent
  // leur densité normale et paginent sur plusieurs feuilles sans chevauchement.
  function adapterDensiteImpression() {
    const doc = document.getElementById('doc');
    if (!doc) return;
    // Mesure toujours la hauteur de référence (sans densité) pour rester idempotent :
    // appliquer/retirer la classe en fonction de la hauteur déjà dense ferait osciller le rendu.
    doc.classList.remove('invoice-doc--dense-print');
    const hauteurReference = doc.getBoundingClientRect().height;
    doc.classList.toggle('invoice-doc--dense-print', hauteurReference > 1024 && hauteurReference <= 1500);
  }
  window.__sfAdapterImpression = adapterDensiteImpression;
  window.addEventListener('beforeprint', adapterDensiteImpression);
  const requeteImpression = window.matchMedia ? window.matchMedia('print') : null;
  if (requeteImpression) {
    if (requeteImpression.addEventListener) requeteImpression.addEventListener('change', adapterDensiteImpression);
    else if (requeteImpression.addListener) requeteImpression.addListener(adapterDensiteImpression);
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

    isDevisCourant = facture.type === 'devis';
    factureCourante = facture;
    lignesCourantes = lignes;
    qrCodeCourant = qr_code;
    templateCourant = user.facture_template || 'classique';
    document.title = `${isDevisCourant ? 'Devis' : 'Facture'} — Sunupilot`;

    // Les zones de marge @page sont rendues par Chromium sur chaque feuille imprimée.
    // Elles sont appliquées après le chargement des données, sans modifier l'aperçu écran.
    appliquerIdentiteImpression(templates.printPageIdentityCss({ user, facture, isDevis: isDevisCourant }));

    const stampField = document.getElementById('invoice-stamp-toggle-field');
    const stampCheckbox = document.getElementById('invoice-stamp-visible');
    if (stampField && stampCheckbox) {
      stampField.hidden = isDevisCourant;
      stampCheckbox.checked = Number(facture.afficher_tampon_statut ?? 1) !== 0;
      stampCheckbox.addEventListener('change', () => {
        enregistrerAffichageTampon(stampCheckbox);
      });
    }

    renderCurrentInvoice();

    // Signal utilisé par la génération de PDF côté serveur (Puppeteer attend cette variable
    // avant de capturer la page — voir server/routes/factures.js, route /:id/pdf).
    window.__docReady = true;
  }

  load().catch(err => showFatalError(err.message));
