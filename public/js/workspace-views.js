(() => {
  'use strict';
  const file=(location.pathname.split('/').pop()||'').toLowerCase();
  const params=new URLSearchParams(location.search);
  const heading=(title,description)=>{
    const h=document.querySelector('.main-content .page-header h1');
    const p=document.querySelector('.main-content .page-header p');
    if(h)h.textContent=title;
    if(p)p.textContent=description;
    document.title=title+' — Sunupilot';
  };
  const active=(selector,attr,value)=>{
    document.querySelectorAll(selector).forEach(link=>{
      const yes=link.getAttribute(attr)===value;
      if(yes){link.setAttribute('aria-current','page');link.classList.add('is-active');}
      else{link.removeAttribute('aria-current');link.classList.remove('is-active');}
    });
  };
  if(file==='comptabilite.html'){
    const views={
      overview:['Comptabilité OHADA','Synthèse comptable et accès rapides.'],
      accounts:['Plan comptable','Consultez les comptes et leurs correspondances comptables.'],
      journals:['Journaux','Consultez les journaux disponibles pour votre entreprise.'],
      entries:['Écritures comptables','Saisissez et comptabilisez les opérations de votre entreprise.'],
      ledger:['Grand livre','Consultez les mouvements détaillés d’un compte.'],
      balance:['Balance générale','Contrôlez les mouvements et les soldes comptables.'],
      statements:['États financiers','État des fonctionnalités réellement disponibles.'],
      reports:['Rapports','Accédez aux rapports disponibles dans l’application.']
    };
    const req=params.get('view')||'overview', view=Object.prototype.hasOwnProperty.call(views,req)?req:'overview';
    document.querySelectorAll('[data-accounting-panel]').forEach(el=>el.hidden=el.dataset.accountingPanel!==view);
    active('[data-accounting-view-link]','data-accounting-view-link',view);
    heading(...views[view]);
  }
  if(file==='professionnel.html'){
    const views={
      overview:['Espace professionnel','Informations et réglages de l’entreprise, de l’équipe et des intégrations.'],
      users:['Utilisateurs','Invitez et gérez les membres autorisés de votre espace.'],
      roles:['Rôles et permissions','Définissez les droits associés aux rôles personnalisés.'],
      configurations:['Configurations','Gérez les intégrations, les clés API et les webhooks.'],
      'pro-sales':['Ventes et documents commerciaux','Commandes clients, bons de livraison et avoirs.'],
      'pro-clients':['Clients et relances','Historique, relevés de compte et rappels de paiement.'],
      'pro-payments':['Paiements et remboursements','Liens de paiement et suivi des remboursements.'],
      'pro-management':['Établissements et caisses','Gérez les points de vente, les caisses et les mouvements.'],
      'pro-documents':['Documents et signatures','Pièces jointes, archivage et signature interne.'],
      'pro-reports':['Marges et analyses','Consultez les marges estimées et rapports disponibles.'],
      'pro-automation':['Automatisations','Relances planifiées et facturation récurrente.'],
      'pro-integrations':['API et intégrations','Clés API, webhooks et connexions.'],
      'pro-audit':['Journal d’audit','Consultez le registre des activités sensibles.']
    };
    const req=params.get('view')||'overview', view=Object.prototype.hasOwnProperty.call(views,req)?req:'overview';
    document.querySelectorAll('[data-professional-overview-only]').forEach(el=>el.hidden=view!=='overview');
    document.querySelectorAll('[data-professional-panel]').forEach(el=>{
      let show=view.startsWith('pro-')&&el.id===view;
      if(view==='users'||view==='roles')show=el.id==='pro-team';
      if(view==='configurations')show=el.id==='pro-integrations'||el.id==='pro-automation';
      el.hidden=!show;
    });
    document.querySelectorAll('[data-professional-subpanel]').forEach(el=>{
      const type=el.dataset.professionalSubpanel;
      if(view==='users')el.hidden=type!=='users';
      else if(view==='roles')el.hidden=type!=='roles';
      else el.hidden=false;
    });
    active('[data-professional-view-link]','data-professional-view-link',view);
    heading(...views[view]);
  }
  if(file==='parametres.html'){
    const views={
      company:['Informations de l’entreprise','Identité, coordonnées professionnelles et informations légales.'],
      parameters:['Paramètres','Facturation, documents, personnalisation et lisibilité.'],
      subscription:['Abonnement et formule','Consultez le plan actuellement associé à votre compte.'],
      reset:['Données et réinitialisation','Zone sensible : vérifiez attentivement les conséquences avant toute action.']
    };
    const req=params.get('view');
    if(req&&Object.prototype.hasOwnProperty.call(views,req)){
      document.querySelectorAll('[data-settings-panel]').forEach(el=>el.hidden=el.dataset.settingsPanel!==req);
      const nav=document.querySelector('.settings-section-nav');if(nav)nav.hidden=true;
      const save=document.querySelector('[data-settings-save]');if(save)save.hidden=req!=='company'&&req!=='parameters';
      const formCard=document.querySelector('.settings-main-card');if(formCard)formCard.hidden=req==='subscription'||req==='reset';
      heading(...views[req]);
    }
  }
})();
