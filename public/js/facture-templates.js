// Modèles de facture — extrait de facture-detail.html pour être réutilisé tel quel par la
// génération de PDF côté serveur (Puppeteer charge cette même page en headless, donc ce
// fichier tourne dans les deux cas dans un vrai navigateur : aucune réécriture nécessaire).
//
// `createFactureTemplates(helpers)` reçoit { escapeHtml, formatMontant, formatDate, statutBadge }
// (déjà disponibles globalement via js/api.js) plutôt que de les redéfinir ici.
function createFactureTemplates(helpers) {
  const { escapeHtml, formatMontant, formatDate, statutBadge } = helpers;


  // --- Personnalisation (couleurs / logo / police) --------------------------------------------
  // Objet optionnel `personnalisation` reçu par chaque renderXxx (voir renderInvoiceHtml en bas de
  // fichier). Absent ou vide => rendu strictement identique à avant (rétrocompatible avec
  // server/utils/pdf.js et les appels existants qui ne le passent pas encore).
  // Clés reconnues (toutes optionnelles) :
  //   couleur_principale : couleur d'accent — remplace la couleur de filet/bordure des totaux sur
  //     les 12 modèles qui utilisent totalsRowsHtml (les 3 modèles à bloc de totaux entièrement
  //     illustré — Créatif, Prestige — gardent leur propre palette, cf. RAPPORT_MODELES.md ; le
  //     tableau détaillé et les bandeaux propres à chaque modèle ne sont volontairement pas
  //     recolorés, pour ne pas casser l'identité visuelle travaillée modèle par modèle).
  //   couleur_secondaire : couleur du tampon "Payée / Non payée / Devis" (footerHtml).
  //   couleur_texte, police, taille_texte, epaisseur_texte : appliqués globalement via un
  //     conteneur englobant (n'écrasent pas les couleurs/tailles déjà fixées explicitement par un
  //     modèle, ex. les libellés en var(--ink-soft)).
  //   logo_taille : 'petit' | 'moyen' | 'grand' — redimensionne le logo proportionnellement à la
  //     taille prévue par chaque modèle, sans jamais dépasser son cadre (évite tout débordement).
  // Couleurs attendues au format hex (#rgb/#rrggbb) ou rgb()/rgba() — toute autre valeur est
  // ignorée silencieusement par sanitizeCssColor plutôt qu'injectée dans le HTML (ce fichier est
  // rejoué tel quel par Puppeteer pour la génération PDF).
  // Échelles volontairement resserrées : certains modèles logent le logo dans un cadre de taille
  // fixe (cercle, carré blanc...) sans `overflow:hidden` — un facteur trop grand le ferait déborder
  // visuellement de son cadre.
  const LOGO_ECHELLES = { petit: 0.85, moyen: 1, grand: 1.15 };

  // Polices proposées : uniquement des piles "web-safe" (aucun fichier de police à charger côté
  // Puppeteer pour la génération PDF, donc rendu garanti identique à l'écran et sur le PDF).
  const POLICES_AUTORISEES = {
    defaut: null,
    sans: 'Arial, Helvetica, sans-serif',
    serif: "Georgia, 'Times New Roman', serif",
    mono: "'Courier New', Courier, monospace"
  };
  const TAILLES_TEXTE = { petit: '92%', normal: '100%', grand: '110%' };
  const EPAISSEURS_TEXTE = { normal: '400', moyen: '500', gras: '700' };

  // Une valeur de couleur ne quitte cette fonction que si elle ressemble strictement à une couleur
  // CSS (hex ou rgb/rgba) : ce fichier est rejoué tel quel par Puppeteer pour générer les PDF, donc
  // toute valeur non reconnue est ignorée plutôt qu'injectée dans un attribut style="".
  function sanitizeCssColor(valeur) {
    if (typeof valeur !== 'string') return null;
    const v = valeur.trim();
    if (/^#[0-9a-fA-F]{3}$|^#[0-9a-fA-F]{6}$/.test(v)) return v;
    if (/^rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*(,\s*[\d.]+\s*)?\)$/.test(v)) return v;
    return null;
  }

  /** Couleur d'accent (bordures de totaux, filets...). Repli sur la couleur propre au modèle. */
  function accentColor(personnalisation, fallback) {
    const c = personnalisation && sanitizeCssColor(personnalisation.couleur_principale);
    return c || fallback;
  }

  /** Couleur secondaire (tampon "Payée"/"Non payée"...). Repli : pas de couleur = classe CSS d'origine. */
  function secondaryColor(personnalisation, fallback) {
    const c = personnalisation && sanitizeCssColor(personnalisation.couleur_secondaire);
    return c || fallback;
  }

  // Enveloppe le HTML d'un modèle dans un conteneur qui porte la police, la taille de texte,
  // l'épaisseur et la couleur de texte par défaut choisies par l'utilisateur. N'affecte que les
  // éléments qui n'imposent pas déjà leur propre couleur/police inline (la plupart des libellés de
  // statut et des accents propres à chaque modèle restent inchangés, par conception).
  function wrapPersonnalisation(html, personnalisation) {
    if (!personnalisation) return html;
    const decls = [];
    const police = POLICES_AUTORISEES[personnalisation.police];
    if (police) {
      // Les modèles utilisent parfois var(--font-display) dans leurs titres inline.
      // Poser les variables sur le conteneur fait suivre le choix de police à ces titres
      // comme au texte courant, au lieu de ne changer que les éléments qui héritent.
      decls.push(`--font-display:${police}`);
      decls.push(`--font-body:${police}`);
      decls.push(`font-family:${police}`);
    }
    const taille = TAILLES_TEXTE[personnalisation.taille_texte];
    if (taille) decls.push(`font-size:${taille}`);
    const epaisseur = EPAISSEURS_TEXTE[personnalisation.epaisseur_texte];
    if (epaisseur) decls.push(`font-weight:${epaisseur}`);
    const couleurTexte = sanitizeCssColor(personnalisation.couleur_texte);
    if (couleurTexte) decls.push(`color:${couleurTexte}`);
    if (!decls.length) return html;
    return `<div style="${decls.join('; ')};">${html}</div>`;
  }

  function qrCodeHtml(qrCode, size) {
    if (!qrCode) return '';
    return `
      <div style="text-align:center; flex-shrink:0;">
        <img src="${qrCode}" alt="QR code de vérification" style="width:${size}px; height:${size}px;" />
        <div style="font-size:0.6rem; color:var(--ink-soft); margin-top:2px;">Scanner pour vérifier</div>
      </div>
    `;
  }

  function signatureHtml(user, maxWidth) {
    return user.signature_default
      ? `<div style="margin-top:10px;"><img src="${escapeHtml(user.signature_default)}" alt="Signature" style="max-width:${maxWidth}px; max-height:70px; object-fit:contain;" /></div>`
      : '';
  }

  // Cachet importé par l'entreprise : affiché tel quel, à côté de sa signature.
  function cachetHtml(user) {
    return user.cachet_entreprise
      ? `<img class="sf-doc-cachet" src="${escapeHtml(user.cachet_entreprise)}" alt="Cachet de l’entreprise" />`
      : '';
  }

  function logoHtml(user, maxSize, personnalisation, maxWidth = maxSize) {
    if (!user.entreprise_logo) return '';
    // Échelle relative à la taille prévue par le modèle (jamais une valeur absolue) : le logo
    // reste toujours à l'intérieur du cadre que chaque modèle lui a réservé.
    const echelle = LOGO_ECHELLES[personnalisation && personnalisation.logo_taille] || 1;
    const taille = Math.round(maxSize * echelle);
    const largeur = Math.round(maxWidth * echelle);
    // `inline-block` préserve l'alignement centré ou à droite des modèles qui placent le logo
    // dans un conteneur textuel ; `width/height:auto` conserve les proportions d'un logo large
    // ou haut sans le déformer. Le cadre éventuel est fourni par logoFrameHtml().
    return `<img class="sf-doc-logo-img" src="${escapeHtml(user.entreprise_logo)}" alt="Logo" style="display:inline-block;vertical-align:middle;width:auto;height:auto;max-width:${largeur}px;max-height:${taille}px;object-fit:contain;filter:drop-shadow(0 0 1px rgba(15,23,42,.35));" />`;
  }

  // Cadre autour du logo. Il épouse la forme réelle de l'image (carrée ou en bandeau) et
  // grandit avec elle en « grand » au lieu de la rogner. Une légère marge intérieure et une
  // pastille opaque gardent le logo lisible sur un bandeau sombre.
  function logoFrameHtml(user, maxSize, personnalisation, options) {
    if (!user.entreprise_logo) return '';
    const cadre = options || {};
    const padding = Number(cadre.padding) || 0;
    const border = Number(cadre.border) || 0;
    const radius = cadre.radius === undefined ? 0 : cadre.radius;
    const style = [
      'display:inline-flex',
      'align-items:center',
      'justify-content:center',
      'flex:0 0 auto',
      'vertical-align:middle',
      // Le cadre n'impose pas de largeur fixe : un logo carré obtient une pastille carrée,
      // un logo en bandeau obtient une pastille plus large au lieu d'un grand carré vide.
      // La taille passée à logoHtml sert de largeur maximale à l'image, pas de dimension du cadre.
      `padding:${padding}px`,
      `border:${border}px solid ${cadre.borderColor || 'transparent'}`,
      `border-radius:${typeof radius === 'number' ? radius + 'px' : radius}`,
      `background:${cadre.background || 'transparent'}`,
      'box-sizing:border-box',
      'overflow:hidden',
      'max-width:100%'
    ].join(';');
    return `<span class="sf-doc-logo" style="${style}">${logoHtml(user, maxSize, personnalisation, cadre.maxWidth)}</span>`;
  }

  function lignesRowsHtml(lignes) {
    return (Array.isArray(lignes) ? lignes : []).map(l => `
      <tr class="sf-document-line">
        <td class="sf-doc-description" data-label="Désignation">${escapeHtml(l.designation || '')}</td>
        <td class="mono sf-doc-qty${String(l.quantite ?? '').length > 7 ? ' sf-doc-qty-long' : ''}" data-label="Quantité">${escapeHtml(l.quantite ?? '')}</td>
        <td class="mono sf-doc-unit-price" data-label="Prix unitaire HT">${formatMontant(Number(l.prix_unitaire) || 0)}</td>
        <td class="mono sf-doc-tax-rate" data-label="TVA">${escapeHtml(l.tva ?? 0)}%</td>
        <td class="mono sf-doc-line-total" data-label="Montant TTC">${formatMontant(Number(l.total_ligne) || 0)}</td>
      </tr>
    `).join('');
  }

  function totalsRowsHtml(facture, borderColor, personnalisation) {
    const accent = accentColor(personnalisation, borderColor);
    const discount = Math.max(0, Number(facture.remise) || 0);
    const delivery = Math.max(0, Number(facture.frais_livraison) || 0);
    return `
      <div class="sf-totals">
        <div class="sf-total-row"><span>Sous-total HT</span><span class="mono">${formatMontant(facture.sous_total)}</span></div>
        ${discount > 0 ? `<div class="sf-total-row"><span>Remise</span><span class="mono">− ${formatMontant(discount)}</span></div>` : ''}
        ${delivery > 0 ? `<div class="sf-total-row"><span>Frais de livraison</span><span class="mono">${formatMontant(delivery)}</span></div>` : ''}
        <div class="sf-total-row"><span>TVA</span><span class="mono">${formatMontant(facture.total_tva)}</span></div>
        <div class="sf-total-row sf-total-grand" style="border-top:2px solid ${accent};">
          <span>Total TTC</span><strong class="mono">${formatMontant(facture.total)}</strong>
        </div>
      </div>
    `;
  }

  function clientBlockHtml(facture) {
    return `
      <div style="font-weight:700;">${escapeHtml(facture.client_nom)}</div>
      <div style="color:var(--ink-soft); font-size:0.85rem;">
        ${escapeHtml(facture.client_adresse)}<br/>
        ${escapeHtml(facture.client_telephone)} ${facture.client_email ? '· ' + escapeHtml(facture.client_email) : ''}
      </div>
    `;
  }

  function creditNoteSettlementHtml(facture, isDevis) {
    if (isDevis) return '';
    const credits = Math.max(0, Number(facture.montant_avoirs_valides) || 0);
    const customerCredit = Math.max(0, Number(facture.solde_crediteur_client) || 0);
    if (credits <= 0 && customerCredit <= 0) return '';

    const total = Math.max(0, Number(facture.total) || 0);
    const netTotal = Math.max(0, Number(facture.total_net_ttc ?? (total - credits)) || 0);
    const paid = Math.max(0, Number(facture.montant_paye) || 0);
    const due = Math.max(0, Number(facture.solde_restant ?? (netTotal - paid)) || 0);

    return `
      <section class="sf-credit-note-settlement">
        <div class="sf-credit-note-title">Régularisation commerciale</div>
        <div class="sf-credit-note-row"><span>Avoirs validés TTC</span><strong class="mono">${formatMontant(credits)}</strong></div>
        <div class="sf-credit-note-row"><span>TTC net après avoirs</span><strong class="mono">${formatMontant(netTotal)}</strong></div>
        <div class="sf-credit-note-row"><span>Encaissements nets enregistrés</span><strong class="mono">${formatMontant(paid)}</strong></div>
        <div class="sf-credit-note-row sf-credit-note-row-total"><strong>Solde dû</strong><strong class="mono">${formatMontant(due)}</strong></div>
        ${customerCredit > 0 ? `<div class="sf-credit-note-row sf-credit-note-client-credit"><strong>Crédit en faveur du client</strong><strong class="mono">${formatMontant(customerCredit)}</strong></div>` : ''}
        <div class="sf-credit-note-footnote">Synthèse TTC de suivi commercial. La ventilation HT et TVA des avoirs doit être justifiée séparément sur la pièce d'avoir.</div>
      </section>
    `;
  }

  function invoiceSettlementSummary(facture) {
    const total = Math.max(0, Number(facture.total) || 0);
    const credits = Math.max(0, Number(facture.montant_avoirs_valides) || 0);
    const netTotal = Math.max(0, Number(facture.total_net_ttc ?? (total - credits)) || 0);
    const paid = Math.max(0, Number(facture.montant_paye) || 0);
    const due = Math.max(0, Number(facture.solde_restant ?? (netTotal - paid)) || 0);
    const customerCredit = Math.max(0, Number(facture.solde_crediteur_client ?? (paid - netTotal)) || 0);

    let state = facture.etat_reglement;
    if (!state) {
      if (customerCredit > 0) state = 'credit_client';
      else if (due === 0 && credits > 0 && paid === 0) state = 'soldee_par_avoir';
      else if (due === 0) state = 'soldee';
      else if (paid > 0) state = 'partiellement_reglee';
      else state = 'en_attente';
    }
    return { state, total, credits, netTotal, paid, due, customerCredit };
  }

  function paymentStampLabel(facture, isDevis) {
    if (isDevis) return 'Devis';
    const summary = invoiceSettlementSummary(facture);
    if (facture.statut === 'annulee') return 'Annulée';
    if (summary.state === 'soldee_par_avoir') return 'Soldée par avoir';
    if (summary.state === 'credit_client') return 'Crédit client';
    if (summary.state === 'soldee' && summary.credits > 0) return 'Soldée avec avoir';
    if (summary.state === 'soldee' || facture.statut === 'payee') return 'Payée';
    if (facture.statut === 'en_retard' && summary.due > 0) return 'En retard';
    return summary.paid > 0 ? 'Paiement partiel' : 'Non payée';
  }

  function paymentStampClass(facture, isDevis) {
    return ['Payée', 'Soldée par avoir', 'Soldée avec avoir'].includes(paymentStampLabel(facture, isDevis))
      ? ''
      : 'stamp-clay';
  }

  function financialStatusBadge(facture, isDevis) {
    if (isDevis) return statutBadge(facture.statut);
    const summary = invoiceSettlementSummary(facture);
    if (facture.statut === 'en_retard' && summary.due > 0) {
      return statutBadge('en_retard');
    }
    if (!['soldee_par_avoir', 'credit_client', 'soldee', 'partiellement_reglee'].includes(summary.state)) {
      return statutBadge(facture.statut);
    }
    const label = paymentStampLabel(facture, false);
    const modifier = ['credit_client', 'partiellement_reglee'].includes(summary.state)
      ? 'badge-attente'
      : 'badge-payee';
    return `<span class="badge ${modifier}">${escapeHtml(label)}</span>`;
  }

  function footerHtml(user, facture, isDevis, stampClass, qrCode, personnalisation, extraClass = '', verificationClass = '') {
    return `
      <div class="sf-doc-footer${extraClass ? ' ' + extraClass : ''}" style="display:flex; justify-content:space-between; align-items:flex-end; margin-top:40px; gap:16px;">
        <div style="max-width:55%; color:var(--ink-soft); font-size:0.85rem;">
          ${facture.commentaires ? `<div>${escapeHtml(facture.commentaires)}</div>` : ''}
          ${facture.mode_paiement ? `<div style="margin-top:6px;">Mode de paiement : ${escapeHtml(facture.mode_paiement)}</div>` : ''}
          ${user.cachet_entreprise ? `<div class="sf-doc-visa">${signatureHtml(user, 180)}${cachetHtml(user)}</div>` : signatureHtml(user, 180)}
        </div>
        <div class="sf-doc-footer-actions${verificationClass ? ' ' + verificationClass : ''}" style="display:flex; align-items:flex-end; gap:14px;">
          ${qrCodeHtml(qrCode, 64)}
          <div class="stamp ${stampClass}"${secondaryColor(personnalisation, null) ? ` style="border-color:${secondaryColor(personnalisation, null)}; color:${secondaryColor(personnalisation, null)};"` : ''}>
            ${paymentStampLabel(facture, isDevis)}
          </div>
        </div>
      </div>
    `;
  }

  // --- Compositions des 31 modèles ---------------------------------------------------------
  // Chaque modèle combine un en-tête, un bloc client, un tableau et un bloc de totaux ; les
  // couleurs et la typographie viennent de la classe .m-t-<id> (public/css/style.css).
  const COMPOSITIONS = {
    classique: { head: 'line', dark: false, parties: 'cols', table: 'lines', total: 'line' },
    moderne: { head: 'bar', dark: true, parties: 'cards', table: 'pill', total: 'solid' },
    minimaliste: { head: 'giant', dark: false, parties: 'cols', table: 'lines', total: 'big' },
    elegant: { head: 'center', dark: false, parties: 'cols', table: 'lines', total: 'line' },
    corporate: { head: 'split', dark: true, parties: 'strip', table: 'solid', total: 'card' },
    creatif: { head: 'blob', dark: false, parties: 'cards', table: 'rows', total: 'solid' },
    prestige: { head: 'stack', dark: true, parties: 'rail', table: 'lines', total: 'solid' },
    heritage: { head: 'frame', dark: false, parties: 'cols', table: 'boxed', total: 'card' },
    diamant: { head: 'stripe', dark: false, parties: 'strip', table: 'pill', total: 'card' },
    epure: { head: 'giant', dark: false, parties: 'strip', table: 'zebra', total: 'line' },
    azur: { head: 'diagonal', dark: true, parties: 'cards', table: 'zebra', total: 'card' },
    circuit: { head: 'grid', dark: true, parties: 'strip', table: 'boxed', total: 'solid' },
    platine: { head: 'center', dark: false, parties: 'strip', table: 'pill', total: 'card' },
    atelier: { head: 'side', dark: false, parties: 'rail', table: 'solid', total: 'card' },
    saveurs: { head: 'blob', dark: false, parties: 'cols', table: 'dotted', total: 'big' },
    executive: { head: 'bar', dark: true, parties: 'rail', table: 'solid', total: 'card' },
    institution: { head: 'side', dark: false, parties: 'strip', table: 'boxed', total: 'line' },
    signature: { head: 'stripe', dark: false, parties: 'cols', table: 'lines', total: 'big' },
    consolide: { head: 'grid', dark: true, parties: 'strip', table: 'zebra', total: 'card' },
    nova: { head: 'card', dark: true, parties: 'cards', table: 'rows', total: 'solid' },
    nordique: { head: 'line', dark: false, parties: 'cards', table: 'rows', total: 'card' },
    luxe: { head: 'frame', dark: true, parties: 'cols', table: 'lines', total: 'big' },
    tech: { head: 'diagonal', dark: true, parties: 'strip', table: 'pill', total: 'solid' },
    horizon: { head: 'card', dark: false, parties: 'rail', table: 'zebra', total: 'card' },
    eclipse: { head: 'side', dark: false, parties: 'cards', table: 'pill', total: 'solid' },
    saphir: { head: 'split', dark: true, parties: 'cards', table: 'lines', total: 'solid' },
    conseil: { head: 'stripe', dark: false, parties: 'rail', table: 'solid', total: 'line' },
    imperial: { head: 'frame', dark: true, parties: 'strip', table: 'solid', total: 'card' },
    panorama: { head: 'stack', dark: false, parties: 'strip', table: 'zebra', total: 'solid' },
    groupe: { head: 'grid', dark: false, parties: 'cols', table: 'boxed', total: 'card' },
    majeste: { head: 'center', dark: false, parties: 'rail', table: 'boxed', total: 'big' }
  };
  // En-têtes qui courent jusqu'aux bords du document (contrat des règles d'impression).
  const ENTETES_PLEINE_LARGEUR = new Set(['bar', 'split', 'diagonal', 'stripe', 'stack', 'side', 'grid']);

  function logoModeleHtml(id, user, composition, personnalisation) {
    // Zone large : un logo horizontal garde une hauteur lisible, un logo carré reste carré.
    const hauteur = 72;
    const largeur = 200;
    // Fond sombre ou teinté : pastille blanche, pour que le logo garde ses vraies couleurs.
    if (composition.dark || ['creatif', 'atelier', 'institution', 'signature'].includes(id)) {
      return logoFrameHtml(user, hauteur, personnalisation, { maxWidth: largeur, padding: 8, background: '#fff', radius: 10 });
    }
    return logoHtml(user, hauteur, personnalisation, largeur);
  }

  // Classes historiques conservées pour les règles d'impression A4 ciblées de style.css.
  const CLASSES_IMPRESSION = {
    consolide: {
      head: 'sf-consolide-header', parties: 'sf-consolide-meta', client: 'sf-consolide-client',
      totals: 'sf-consolide-totals', footer: 'sf-consolide-footer'
    },
    signature: {
      head: 'sf-signature-header', parties: 'sf-signature-meta', client: 'sf-signature-references',
      totals: 'sf-signature-totals', footer: 'sf-signature-footer'
    },
    platine: {
      head: 'sf-platine-header', parties: 'sf-platine-meta',
      totals: 'sf-platine-totals', footer: 'sf-platine-footer', verification: 'sf-platine-verification'
    },
    luxe: {
      head: 'sf-luxe-header', parties: 'sf-luxe-client-grid', totals: 'sf-luxe-totals'
    },
    tech: {
      head: 'sf-tech-header', parties: 'sf-tech-meta', client: 'sf-tech-client',
      totals: 'sf-tech-totals'
    }
  };

  function composeModele(id) {
    const composition = COMPOSITIONS[id];
    const theme = 'm-t-' + id;
    const legacy = CLASSES_IMPRESSION[id] || {};
    return function renderModele(user, facture, lignes, isDevis, qrCode, personnalisation) {
      const contact = [user.entreprise_telephone, user.entreprise_email].filter(Boolean).map(escapeHtml).join(' · ');
      const societe = `<div class="m-co">${logoModeleHtml(id, user, composition, personnalisation)}<div class="m-co-text">
          <div class="m-name">${escapeHtml(user.entreprise_nom || user.nom)}</div>
          <div class="m-sub">${escapeHtml(user.entreprise_adresse || '')}</div>
          <div class="m-sub">${contact}</div></div></div>`;
      const titre = `<div class="m-doc" style="text-align:right;"><h1 class="m-title">${isDevis ? 'DEVIS' : 'FACTURE'}</h1>
          <div class="m-ref">${escapeHtml(facture.numero)}</div></div>`;
      const bord = ENTETES_PLEINE_LARGEUR.has(composition.head) ? ' style="margin:-40px -40px 26px;"' : '';
      const executive = id === 'executive' ? ' sf-executive-header' : '';
      const entete = `<div class="m-head m-h-${composition.head}${composition.dark ? ' m-dark' : ''} ${theme}${executive}${legacy.head ? ' ' + legacy.head : ''}"${bord}>${societe}${titre}</div>`;

      const dates = `<span>Date d’émission :</span> ${formatDate(facture.date_emission)}<br/><span>${isDevis ? 'Validité du devis :' : 'Échéance de paiement :'}</span> ${formatDate(facture.date_echeance)}`;
      const parties = `<div class="m-parties m-p-${composition.parties} ${theme}${legacy.parties ? ' ' + legacy.parties : ''}">
          <div class="m-client${legacy.client ? ' ' + legacy.client : ''}"><div class="m-label">Facturé à</div>${clientBlockHtml(facture)}</div>
          <div class="m-dates">${dates}</div>
          <div class="m-status">${financialStatusBadge(facture, isDevis)}</div>
        </div>`;

      const tableau = `<table class="m-table m-tb-${composition.table} ${theme}">
          <thead><tr><th>Désignation</th><th>Qté</th><th>Prix U.</th><th>TVA</th><th>Total</th></tr></thead>
          <tbody>${lignesRowsHtml(lignes)}</tbody>
        </table>`;

      const accent = id === 'classique' ? 'var(--navy-950)' : 'var(--m-accent)';
      const totaux = `<div class="m-total-wrap ${theme}${legacy.totals ? ' ' + legacy.totals : ''}"><div class="m-tot m-tot--${composition.total}">${totalsRowsHtml(facture, accent, personnalisation)}</div></div>`;

      return entete + parties + tableau + totaux +
        footerHtml(user, facture, isDevis, paymentStampClass(facture, isDevis), qrCode, personnalisation, legacy.footer || '', legacy.verification || '');
    };
  }

  function documentMetaHtml(facture, isDevis, includeDates = false, user = null, renderedHtml = '', template = '') {
    const fields = [];
    if (facture.objet) fields.push(['Objet', escapeHtml(facture.objet)]);
    if (facture.reference_externe) fields.push(['Référence client / commande', escapeHtml(facture.reference_externe)]);
    if (includeDates) {
      // Les modèles Minimaliste et Saveurs ont déjà la date d'émission dans leur en-tête ;
      // on ne complète que la date qui leur manquait pour éviter les doublons visuels.
      fields.push([isDevis ? 'Validité du devis' : 'Échéance de paiement', formatDate(isDevis ? facture.date_validite : facture.date_echeance)]);
    }
    // Certains modèles privilégient un en-tête graphique plus compact. Les coordonnées
    // manquantes sont ajoutées ici, sans dupliquer celles déjà présentes dans l'en-tête.
    const rendered = String(renderedHtml || '');
    if (user?.entreprise_telephone) {
      const phone = escapeHtml(user.entreprise_telephone);
      if (!rendered.includes(phone)) fields.push(['Téléphone de l’entreprise', phone]);
    }
    if (user?.entreprise_email) {
      const email = escapeHtml(user.entreprise_email);
      if (!rendered.includes(email)) fields.push(['Email de l’entreprise', email]);
    }
    if (!fields.length) return '';
    const variantClass = template === 'consolide' ? ' sf-doc-meta-consolide' : template === 'signature' ? ' sf-doc-meta-signature' : template === 'platine' ? ' sf-doc-meta-platine' : '';
    return `
      <section class="sf-doc-meta${variantClass}" aria-label="Informations du document">
        ${fields.map(([label, value]) => `
          <div class="sf-doc-meta-item">
            <div class="sf-doc-meta-label">${label}</div>
            <div class="sf-doc-meta-value">${value}</div>
          </div>
        `).join('')}
      </section>
    `;
  }

  function taxBreakdownHtml(facture, lignes, template = '') {
    if (!Array.isArray(lignes) || lignes.length < 2) return '';
    const subtotal = Math.max(0, Number(facture.sous_total) || 0);
    const discount = Math.min(Math.max(0, Number(facture.remise) || 0), subtotal);
    const groups = new Map();
    for (const line of lignes) {
      const rate = Number(line.tva) || 0;
      const base = Math.max(0, (Number(line.quantite) || 0) * (Number(line.prix_unitaire) || 0));
      const netBase = subtotal > 0 ? base - discount * (base / subtotal) : base;
      const group = groups.get(rate) || { base: 0, tax: 0 };
      group.base += netBase;
      group.tax += netBase * rate / 100;
      groups.set(rate, group);
    }
    if (groups.size < 2) return '';
    const rows = [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([rate, values]) => `
      <div class="sf-doc-tax-row">
        <span>TVA ${rate}% <span class="sf-doc-tax-base">· base ${formatMontant(Math.round(values.base * 100) / 100)}</span></span>
        <strong class="mono">${formatMontant(Math.round(values.tax * 100) / 100)}</strong>
      </div>
    `).join('');
    const variantClass = template === 'platine' ? ' sf-doc-tax-platine' : '';
    return `
      <section class="sf-doc-tax${variantClass}" aria-label="Détail de la TVA par taux">
        <div class="sf-doc-tax-title">Détail de la TVA par taux</div>
        ${rows}
        <div class="sf-doc-tax-total"><span>Total TVA</span><strong class="mono">${formatMontant(facture.total_tva)}</strong></div>
      </section>
    `;
  }

  function documentSupplementHtml(user, facture, isDevis, template = '') {
    const total = Math.max(0, Number(facture.total) || 0);
    const credits = Math.max(0, Number(facture.montant_avoirs_valides) || 0);
    const netTotal = Math.max(0, Number(facture.total_net_ttc ?? (total - credits)) || 0);
    const paid = Math.max(0, Number(facture.montant_paye) || 0);
    const remaining = Math.max(0, Number(facture.solde_restant ?? (netTotal - paid)) || 0);
    const terms = facture.conditions_reglement || user.entreprise_conditions_reglement || '';
    const bankDetails = [
      user.entreprise_banque ? ['Banque', escapeHtml(user.entreprise_banque)] : null,
      user.entreprise_rib ? ['RIB / IBAN / compte', escapeHtml(user.entreprise_rib)] : null
    ].filter(Boolean);
    // SVG inline : rendu fiable dans l’aperçu, Chromium, le PDF et l'impression
    // sans dépendance au chargement d'une bibliothèque d'icônes.
    const legalContactIcon = (type) => {
      const drawing = type === 'mail'
        ? '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>'
        : '<path d="M7.2 3.5h2.5l1.2 4.2-1.8 1.3a14.3 14.3 0 0 0 5.9 5.9l1.3-1.8 4.2 1.2v2.5a1.7 1.7 0 0 1-1.8 1.7A16.9 16.9 0 0 1 5.5 5.3a1.7 1.7 0 0 1 1.7-1.8Z"/>';
      return `<svg class="sf-doc-legal-icon" data-icon="${type}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${drawing}</svg>`;
    };
    const legalContactItem = (type, value, accessibleLabel) => {
      const normalized = String(value ?? '').trim();
      if (!normalized) return null;
      return `<span class="sf-doc-legal-item sf-doc-legal-item-${type}" role="group" aria-label="${accessibleLabel}">${legalContactIcon(type)}<span class="sf-doc-legal-value">${escapeHtml(normalized)}</span></span>`;
    };
    const legalDetails = [
      user.entreprise_ninea ? 'NINEA : ' + escapeHtml(user.entreprise_ninea) : null,
      user.entreprise_rccm ? 'RCCM : ' + escapeHtml(user.entreprise_rccm) : null,
      legalContactItem('phone', user.entreprise_telephone, 'Téléphone de l’entreprise'),
      legalContactItem('mail', user.entreprise_email, 'Adresse e-mail de l’entreprise'),
      user.entreprise_site_web ? escapeHtml(user.entreprise_site_web) : null
    ].filter(Boolean);
    const legalMentions = user.entreprise_mentions_legales
      ? escapeHtml(user.entreprise_mentions_legales).replace(/\r?\n/g, '<br/>')
      : '';

    const variantClass = template === 'consolide' ? ' sf-doc-extras-consolide' : template === 'signature' ? ' sf-doc-extras-signature' : template === 'platine' ? ' sf-doc-extras-platine' : template === 'majeste' ? ' sf-doc-extras-majeste' : '';
    return `
      <div class="sf-doc-extras${variantClass}">
        ${!isDevis ? `
          <section class="sf-extra-panel sf-payment-summary" aria-label="Situation du règlement">
            <div class="sf-payment-metric">
              <span class="sf-extra-title">Déjà réglé</span>
              <strong class="sf-payment-value">${formatMontant(paid)}</strong>
            </div>
            <div class="sf-payment-metric sf-payment-balance">
              <span class="sf-extra-title">Reste à payer</span>
              <strong class="sf-payment-value">${formatMontant(remaining)}</strong>
            </div>
          </section>
        ` : ''}
        ${terms ? `
          <section class="sf-extra-panel">
            <div class="sf-extra-title">${isDevis ? 'Conditions et validité de l’offre' : 'Conditions de règlement'}</div>
            <div class="sf-extra-body">${escapeHtml(terms).replace(/\r?\n/g, '<br/>')}</div>
          </section>
        ` : ''}
        ${bankDetails.length ? `
          <section class="sf-extra-panel">
            <div class="sf-extra-title">Coordonnées de règlement</div>
            <div class="sf-bank-grid">
              ${bankDetails.map(([label, value]) => `<div class="sf-bank-item"><span>${label}</span><strong>${value}</strong></div>`).join('')}
            </div>
          </section>
        ` : ''}
        ${isDevis ? `
          <section class="sf-extra-panel sf-acceptance-panel">
            <div class="sf-extra-title">Bon pour accord — acceptation du devis</div>
            <p class="sf-acceptance-copy">Je confirme accepter le contenu, les quantités, les prix et les conditions indiqués dans le présent devis.</p>
            <div class="sf-acceptance-grid">
              <div class="sf-sign-field"><span class="sf-sign-label">Nom et fonction</span><span class="sf-sign-line"></span></div>
              <div class="sf-sign-field"><span class="sf-sign-label">Date</span><span class="sf-sign-line"></span></div>
              <div class="sf-sign-field"><span class="sf-sign-label">Signature et cachet</span><span class="sf-sign-line"></span></div>
            </div>
          </section>
        ` : ''}
        ${legalDetails.length || legalMentions ? `
          <section class="sf-doc-legal">
            ${legalDetails.length ? `<div>${legalDetails.join(' · ')}</div>` : ''}
            ${legalMentions ? `<div class="sf-doc-legal-mentions">${legalMentions}</div>` : ''}
          </section>
        ` : ''}
      </div>
    `;
  }


  const RENDERERS = Object.fromEntries(Object.keys(COMPOSITIONS).map((id) => [id, composeModele(id)]));

  // Construit les zones d'en-tête des marges de page CSS (Paged Media).
  // Chromium les répète sur chaque feuille imprimée, sans ajouter de DOM au document.
  // Les données dynamiques sont encodées comme chaînes CSS, et non concaténées en HTML.
  function cssQuotedString(value) {
    let output = '"';
    for (const character of String(value ?? '')) {
      const codePoint = character.codePointAt(0);
      if (character === '"' || character === '\\') {
        output += '\\' + character;
      } else if (codePoint <= 0x1F || codePoint === 0x7F) {
        output += '\\' + codePoint.toString(16) + ' ';
      } else {
        output += character;
      }
    }
    return output + '"';
  }

  function printPageIdentityCss({ user, facture, isDevis }) {
    const companyName = user?.entreprise_nom || user?.nom || 'SamaFacture';
    const documentType = isDevis ? 'DEVIS' : 'FACTURE';
    const documentNumber = facture?.numero || '';
    const reference = documentNumber
      ? documentType + ' · ' + documentNumber
      : documentType;

    return [
      '@page {',
      '  @top-left {',
      '    content: ' + cssQuotedString(companyName) + ';',
      '    color: #64748b;',
      '    font-family: "Geist", Arial, sans-serif;',
      '    font-size: 7pt;',
      '    font-weight: 500;',
      '    vertical-align: bottom;',
      '    padding-bottom: 1mm;',
      '    border-bottom: 0.25mm solid #cbd5e1;',
      '  }',
      '  @top-right {',
      '    content: ' + cssQuotedString(reference) + ';',
      '    color: #334155;',
      '    font-family: "Geist", Arial, sans-serif;',
      '    font-size: 7pt;',
      '    font-weight: 700;',
      '    text-align: right;',
      '    vertical-align: bottom;',
      '    padding-bottom: 1mm;',
      '    border-bottom: 0.25mm solid #cbd5e1;',
      '  }',
      '}',
      // Le bandeau complet du modèle identifie déjà la première page :
      // réserver la ligne répétée aux feuilles de continuation.
      '@page:first {',
      '  @top-left { content: none; border: 0; }',
      '  @top-right { content: none; border: 0; }',
      '}'
    ].join('\n');
  }

  function renderInvoiceHtml({ user, facture, lignes, isDevis, qrCode, template, personnalisation }) {
    const render = RENDERERS[template] || RENDERERS.classique;
    // Un devis porte une date de validité, jamais une échéance de paiement.
    // Les 24 modèles partagent le même champ d'affichage pour garder une présentation cohérente.
    const facturePourRendu = isDevis
      ? { ...facture, date_echeance: facture.date_validite || null }
      : facture;
    let html = render(user, facturePourRendu, lignes, isDevis, qrCode, personnalisation);
    // Les modèles Créatif et Corporate avaient deux dates séparées par une flèche,
    // sans en préciser la nature. Nommer explicitement émission et échéance/validité.
    const secondDateLabel = isDevis ? 'Validité du devis' : 'Échéance de paiement';
    html = html.replace(/<div data-sf-dates>([^<]+) → ([^<]+)<\/div>/g,
      '<div><span>Date d’émission :</span> $1<br/><span>' + secondDateLabel + ' :</span> $2</div>');
    html = html.replace(/<div style="font-size:0\.85rem;">([^<]+) → ([^<]+)<\/div>/,
      '<div><span>Date d’émission :</span> $1<br/><span>' + secondDateLabel + ' :</span> $2</div>');
    // Uniformiser les intitulés de dates dans tous les en-têtes historiques des 24 modèles.
    // Certains anciens modèles emploient un libellé court ou ajoutent un deux-points.
    // On remplace uniquement le texte du nœud HTML, jamais les commentaires ni les conditions libres.
    const dateEmissionLabel = 'Date d’émission :';
    const dateLimiteLabel = isDevis ? 'Validité du devis :' : 'Échéance de paiement :';
    html = html
      .replace(/>\s*(?:ÉMISSION|Émis le|Date d’émission|Date d'émission|Date d’édition|Date d'édition)\s*:?\s*</gi,
        '>' + dateEmissionLabel + '<')
      .replace(/>\s*(?:ÉCHÉANCE DE PAIEMENT|ÉCHÉANCE|À régler avant le|Échéance|DATE LIMITE)\s*:?\s*</gi,
        '>' + dateLimiteLabel + '<')
      .replace(/>\s*(?:VALIDITÉ DU DEVIS|VALIDITÉ|Valable jusqu’au|Valable jusqu'au|Validité)\s*:?\s*</gi,
        '>' + dateLimiteLabel + '<');
    if (isDevis) {
      // Le modèle Corporate possède aussi un titre composite "Émission / Échéance".
      // Le corriger pour ne laisser aucune notion de règlement sur un devis.
      html = html.replace(/Émission\s*\/\s*Échéance/gi, 'Émission / Validité du devis');
    }

    // Le bloc de références est partagé par les 24 modèles modèles pour conserver les mêmes
    // informations métier dans chaque facture/devis et dans le PDF Puppeteer.
    const meta = documentMetaHtml(facture, isDevis, false, user, html, template);
    const firstTable = html.indexOf('<table');
    if (meta && firstTable >= 0) html = html.slice(0, firstTable) + meta + html.slice(firstTable);

    // Les libellés précisent maintenant que les prix unitaires sont HT et les montants de
    // lignes TTC. Les tableaux gardent leurs couleurs et leur identité visuelle.
    html = html
      .replace(/<th([^>]*)>Prix U\.<\/th>/g, '<th$1>Prix unitaire HT</th>')
      .replace(/<th([^>]*)>Total<\/th>/g, '<th$1>Montant TTC</th>');

    const tableEnd = html.indexOf('</table>');
    const taxBreakdown = taxBreakdownHtml(facture, lignes, template);
    if (taxBreakdown && tableEnd >= 0) {
      const insertAt = tableEnd + '</table>'.length;
      html = html.slice(0, insertAt) + taxBreakdown + html.slice(insertAt);
    }

    html += creditNoteSettlementHtml(facture, isDevis);
    html += documentSupplementHtml(user, facture, isDevis, template);
    // Le même tableau de lignes reçoit une classe stable pour la mise en page écran et A4.
    html = html.replace(/<table\b([^>]*)>/i, (match, attributes) => {
      const existingClass = attributes.match(/\bclass=["']([^"']*)["']/i);
      const templateTableClass = template === 'platine' ? ' sf-platine-table' : (template === 'luxe' ? ' sf-luxe-table' : (template === 'tech' ? ' sf-tech-table' : ''));
      if (existingClass) {
        const nextClass = (existingClass[1] + ' sf-document-table' + templateTableClass).trim();
        return match.replace(existingClass[0], 'class="' + nextClass + '"').replace(/<table\b/i, '<table aria-label="Détail des lignes du document"');
      }
      return '<table class="sf-document-table' + templateTableClass + '" aria-label="Détail des lignes du document"' + attributes + '>';
    });

    // Le même moteur sert à l'écran, à l'impression et au PDF serveur.
    return wrapPersonnalisation(html, personnalisation);
  }

  return { renderInvoiceHtml, printPageIdentityCss, RENDERERS };
}

// Export CommonJS additionnel, utilisé uniquement par les tests Node (server/tests/templates.test.js).
// Sans effet dans le navigateur : `module` n'y est pas défini, donc ce bloc ne s'exécute jamais côté client.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { createFactureTemplates };
}
