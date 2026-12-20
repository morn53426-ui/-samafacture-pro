  const faq = [
    {
      q: "Comment créer ma première facture ?",
      r: "Allez dans « Nouvelle facture » dans le menu, sélectionnez un client (ou créez-en un via « Clients »), ajoutez une ou plusieurs lignes d'articles, puis cliquez sur « Créer le document ». Le total (sous-total, TVA, remise, livraison) se calcule automatiquement."
    },
    {
      q: "Comment transformer un devis en facture ?",
      r: "Depuis la page « Devis », cliquez sur le bouton « → Facture » à côté du devis concerné. Un nouveau numéro de facture lui sera attribué automatiquement."
    },
    {
      q: "Comment enregistrer un paiement reçu ?",
      r: "Sur la page « Factures », cliquez sur « Encaisser » à côté de la facture concernée, indiquez le montant et le mode de paiement (Wave, Orange Money, carte bancaire, espèces...). Le statut de la facture passe automatiquement à « Payée » une fois le montant total réglé."
    },
    {
      q: "Comment exporter une facture en PDF ?",
      r: "Ouvrez la facture puis cliquez sur « Imprimer ». Dans la fenêtre d'impression de votre navigateur, choisissez « Enregistrer en PDF » comme imprimante de destination."
    },
    {
      q: "Puis-je changer la devise affichée sur mes factures ?",
      r: "Oui, dans « Paramètres », vous pouvez choisir entre FCFA, EUR et USD. Ce réglage s'applique à l'ensemble de vos documents."
    },
    {
      q: "Comment ajouter mon logo et mes coordonnées d'entreprise ?",
      r: "Rendez-vous dans « Paramètres » pour renseigner le nom, l'adresse, le téléphone et l'email de votre entreprise. Ces informations apparaissent automatiquement sur vos factures et devis."
    },
    {
      q: "Comment suivre mes dépenses et mon bénéfice ?",
      r: "La section « Dépenses » permet d'enregistrer vos sorties d'argent. La page « Rapports » affiche ensuite vos recettes, dépenses, bénéfice net et TVA collectée sur la période de votre choix, avec export CSV."
    },
    {
      q: "Puis-je réinitialiser toutes mes données de test ?",
      r: "Oui, dans « Paramètres » → « Zone dangereuse », le bouton « Réinitialiser le tableau de bord » supprime définitivement clients, produits, factures, devis et dépenses, sans toucher à votre compte ni à vos informations d'entreprise."
    },
    {
      q: "Mes données sont-elles sécurisées ?",
      r: "Vos données sont stockées dans votre propre base MySQL et l'accès à l'application nécessite une authentification par mot de passe (chiffré) et jeton de session. Consultez la page « Confidentialité » pour plus de détails."
    }
  ];

  function render(list) {
    document.getElementById('faq-list').innerHTML = list.length ? list.map((item, i) => `
      <div class="card" style="margin-bottom:12px; cursor:pointer;" ${sfClick('toggle', i)}>
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <h3 style="margin:0;">${item.q}</h3>
          <span id="chevron-${i}" style="color:var(--ink-soft); display:inline-flex; transition:transform var(--dur-base) var(--ease-standard);">${Icon('chevron-down')}</span>
        </div>
        <div id="answer-${i}" style="display:none; margin-top:10px; color:var(--ink-soft);">${item.r}</div>
      </div>
    `).join('') : `<div class="empty-state"><div class="ic">${Icon('search')}</div>Aucun résultat pour cette recherche</div>`;
  }

  function toggle(i) {
    const el = document.getElementById(`answer-${i}`);
    const chevron = document.getElementById(`chevron-${i}`);
    const open = el.style.display !== 'none';
    el.style.display = open ? 'none' : 'block';
    chevron.style.transform = open ? 'rotate(0deg)' : 'rotate(180deg)';
  }

  document.getElementById('search').addEventListener('input', (e) => {
    const q = e.target.value.toLowerCase();
    render(faq.filter(item => item.q.toLowerCase().includes(q) || item.r.toLowerCase().includes(q)));
  });

  render(faq);
