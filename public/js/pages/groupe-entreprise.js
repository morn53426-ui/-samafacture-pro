requireAuthPage();
renderSidebar('groupe-entreprise');

const root=document.getElementById('group-content');
const statusRoot=document.getElementById('group-status');
const currentUser=Api.currentUser()||{};
let companyPage=1;
const companyPageSize=20;
function actualiserGroupe(){ load(companyPage); }

function setGroupNavigation(visible){
  const navigation=document.getElementById('group-section-nav');
  if(navigation)navigation.hidden=!visible;
}
function message(text,kind='info'){
  statusRoot.innerHTML='<div class="'+(kind==='error'?'error-box':'group-note')+'">'+escapeHtml(text)+'</div>';
}
function money(value,currency){
  return formatMontant(Number(value||0),currency||'FCFA');
}
function emailStatusLabel(item){
  const status=item.email_statut;
  if(status==='sent')return 'Email envoyé'+(item.email_envoye_le?' le '+formatDate(item.email_envoye_le):'');
  if(status==='processing')return 'Envoi email en cours';
  if(status==='retry')return 'Envoi temporairement bloqué — nouvelle tentative programmée';
  if(status==='failed')return 'Échec après plusieurs tentatives ('+Number(item.tentatives_email||0)+')';
  if(status==='cancelled')return 'Envoi annulé : invitation acceptée, révoquée ou expirée';
  if(status==='queued')return 'Email placé dans la file d’envoi';
  return 'État de l’email indisponible';
}
async function copyInvitationLink(invitationId,button){
  button.disabled=true;
  try{
    const result=await Api.get('/pro/company-group/invitations/'+invitationId+'/link');
    const link=String(result.invitation_url||'');
    if(!link)throw new Error('Le lien sécurisé n’est plus disponible.');
    if(navigator.clipboard?.writeText && window.isSecureContext){
      await navigator.clipboard.writeText(link);
    }else{
      const field=document.createElement('textarea');
      field.value=link;
      field.setAttribute('readonly','');
      field.style.position='fixed';
      field.style.left='-9999px';
      document.body.appendChild(field);
      field.select();
      const copied=document.execCommand('copy');
      field.remove();
      if(!copied)throw new Error('La copie automatique est indisponible sur ce navigateur.');
    }
    message('Lien sécurisé copié. Transmettez-le au propriétaire de la société invitée.');
  }catch(err){
    message(err.message||'Impossible de récupérer le lien sécurisé.','error');
  }finally{
    button.disabled=false;
  }
}

function renderCreate(){
  setGroupNavigation(false);
  root.innerHTML=`
    <section class="group-panel">
      <h2>Créer votre groupe</h2>
      <p class="group-muted">La société associée à votre compte sera la société principale. Vous pourrez ensuite inviter les propriétaires des autres sociétés.</p>
      <form id="create-group-form" class="group-form">
        <div class="field"><label for="group-name">Nom du groupe</label><input id="group-name" maxlength="190" required value="${escapeHtml(currentUser.entreprise_nom||'Groupe d’entreprises')}" /></div>
        <button class="btn btn-primary" type="submit">Créer le groupe</button>
      </form>
    </section>`;
  document.getElementById('create-group-form').addEventListener('submit',async event=>{
    event.preventDefault();
    const button=event.currentTarget.querySelector('button');
    button.disabled=true;
    try{
      await Api.post('/pro/company-group',{nom:document.getElementById('group-name').value.trim()});
      await load();
    }catch(err){message(err.message,'error');button.disabled=false;}
  });
}


function renderMembership(membership){
  setGroupNavigation(false);
  const group=membership.groupe||{};
  root.innerHTML=`
    <section class="group-panel">
      <h2>Votre société est rattachée à un groupe</h2>
      <p class="group-muted">Groupe : <strong>${escapeHtml(group.nom||'Groupe')}</strong></p>
      <div class="group-note">${group.actif
        ? 'Le propriétaire du groupe dispose d’un accès administrateur à l’espace de votre société. Vos données restent dans votre compte séparé.'
        : 'La formule Entreprise du propriétaire du groupe n’est plus active. L’accès au groupe est suspendu jusqu’à sa réactivation.'}</div>
      ${membership.peut_quitter?'<button class="btn btn-outline group-danger" id="leave-group" type="button" style="margin-top:16px">Quitter ce groupe</button>':''}
    </section>`;
  document.getElementById('leave-group')?.addEventListener('click',async()=>{
    if(!confirm('Quitter ce groupe ? Le propriétaire perdra son accès à votre société, mais toutes vos données resteront dans votre compte.'))return;
    try{
      const result=await Api.del('/pro/company-group/leave');
      localStorage.removeItem('sf_company_group_member');
      message(result.message||'Votre société a quitté le groupe.');
      await load();
    }catch(err){message(err.message,'error');}
  });
}

function renderGroup(data,dashboard){
  setGroupNavigation(true);
  const group=data.groupe;
  const activeViewName=document.querySelector('.enterprise-console-view small');
  if(activeViewName)activeViewName.textContent=group?.nom||currentUser.entreprise_nom||'Groupe multi-sociétés';
  const companies=data.societes||[];
  const companyPagination=data.pagination||dashboard?.pagination||null;
  const totalCompanies=Number(companyPagination?.total??companies.length);
  const currentCompanyPage=Number(companyPagination?.page||companyPage||1);
  const totalCompanyPages=Number(companyPagination?.totalPages||1);
  const metricsByCompany=new Map((dashboard?.societes||[]).map(company=>[Number(company.id),company]));
  const invitations=data.invitations||[];
  const alertes=dashboard?.alertes||[];
  const invoiceCurrencies=dashboard?.factures_par_devise||[];
  const expenseCurrencies=dashboard?.depenses_par_devise||[];
  const stockCurrencies=dashboard?.stocks_par_devise||[];
  const cashCurrencies=dashboard?.caisses_par_devise||[];
  const currencies=[...new Set([
    ...invoiceCurrencies.map(row=>row.devise),
    ...expenseCurrencies.map(row=>row.devise),
    ...stockCurrencies.map(row=>row.devise),
    ...cashCurrencies.map(row=>row.devise)
  ].filter(Boolean))].sort();

  const currencySummaries=currencies.map(currency=>{
    const invoice=invoiceCurrencies.find(row=>row.devise===currency)||{};
    const expense=expenseCurrencies.find(row=>row.devise===currency)||{};
    const stock=stockCurrencies.find(row=>row.devise===currency)||{};
    const cash=cashCurrencies.find(row=>row.devise===currency)||{};
    return {currency,invoice,expense,stock,cash};
  });

  // Détail financier par devise : les chiffres restent distincts, même si
  // le tableau de bord principal présente six cartes de synthèse.
  const currencyCards=currencySummaries.map(({currency,invoice,expense,stock,cash})=>{
    const invoiceCount=Number(invoice.nombre_factures||0);
    const unpaidCount=Number(invoice.nombre_impayees||0);
    const overdueCount=Number(invoice.nombre_en_retard||0);
    const stockAlerts=Number(stock.ruptures_stock||0)+Number(stock.stocks_faibles||0);
    return `
      <section class="group-currency-card" aria-label="Indicateurs en ${escapeHtml(currency)}">
        <h3>${escapeHtml(currency)}</h3>
        <div class="group-metric-section-label">Indicateurs principaux</div>
        <div class="group-metric-grid group-metric-grid-primary">
          <div class="group-metric"><small>Chiffre d’affaires facturé</small><strong>${money(invoice.total_facture,currency)}</strong><em>${invoiceCount} facture(s)</em></div>
          <div class="group-metric"><small>Montant encaissé</small><strong>${money(invoice.total_encaisse,currency)}</strong><em>Somme enregistrée sur les factures</em></div>
          <div class="group-metric"><small>Factures impayées</small><strong>${money(invoice.total_impaye,currency)}</strong><em>${unpaidCount} facture(s) avec solde restant</em></div>
          <div class="group-metric"><small>Factures en retard</small><strong>${money(invoice.total_en_retard,currency)}</strong><em>${overdueCount} facture(s) échue(s)</em></div>
        </div>
        <details class="group-secondary-details">
          <summary>Voir les indicateurs de dépenses, caisses et stocks</summary>
          <div class="group-metric-grid group-metric-grid-secondary">
            <div class="group-metric"><small>Dépenses enregistrées</small><strong>${money(expense.total_depenses,currency)}</strong><em>${Number(expense.nombre_depenses||0)} dépense(s)</em></div>
            <div class="group-metric"><small>Solde des caisses actives</small><strong>${money(cash.solde_total,currency)}</strong><em>${Number(cash.nombre_caisses||0)} caisse(s) suivie(s)</em></div>
            <div class="group-metric"><small>Valeur estimée du stock</small><strong>${money(stock.valeur_stock_estimee,currency)}</strong><em>${Number(stock.nombre_produits||0)} produit(s) au catalogue</em></div>
            <div class="group-metric"><small>Alertes de stock</small><strong>${stockAlerts}</strong><em>${Number(stock.ruptures_stock||0)} rupture(s) · ${Number(stock.stocks_faibles||0)} stock(s) faible(s)</em></div>
          </div>
        </details>
      </section>`;
  }).join('');

  const trendByCurrency=new Map();
  for(const row of dashboard?.performance_mensuelle||[]){
    const currency=row.devise||'INCONNUE';
    if(!trendByCurrency.has(currency))trendByCurrency.set(currency,new Map());
    const monthMap=trendByCurrency.get(currency);
    const item=monthMap.get(row.mois)||{mois:row.mois,total:0,nombre:0};
    item.total+=Number(row.total_facture||0);
    item.nombre+=Number(row.nombre_factures||0);
    monthMap.set(row.mois,item);
  }
  const trendHtml=[...trendByCurrency.entries()].map(([currency,months])=>{
    const values=[...months.values()].sort((a,b)=>a.mois.localeCompare(b.mois));
    const peak=Math.max(1,...values.map(item=>item.total));
    const bars=values.map(item=>{
      const width=Math.max(2,Math.round(item.total/peak*100));
      const date=new Date(item.mois+'-01T00:00:00Z');
      const label=Number.isNaN(date.getTime())?item.mois:date.toLocaleDateString('fr-FR',{month:'short',year:'2-digit',timeZone:'UTC'});
      return `<div class="group-performance-row"><span>${escapeHtml(label)}</span><div class="group-performance-track" role="img" aria-label="${escapeHtml(money(item.total,currency))} facturés"><div class="group-performance-fill" style="width:${width}%"></div></div><strong>${escapeHtml(money(item.total,currency))}</strong></div>`;
    }).join('');
    return `<div class="group-performance-currency"><h3>${escapeHtml(currency)}</h3>${bars}</div>`;
  }).join('');

  const renderMetricRows=(rows,valueKey,noteBuilder)=>{
    const maxValue=Math.max(1,...rows.map(row=>Number(row[valueKey]||0)));
    return rows.length?rows.map(row=>{
      const value=Number(row[valueKey]||0);
      const width=value>0?Math.max(2,Math.min(100,Math.round(value/maxValue*100))):0;
      return `<div class="enterprise-dashboard-metric-row">
        <div class="enterprise-dashboard-metric-heading"><span>${escapeHtml(row.devise||'INCONNUE')}</span><strong>${escapeHtml(money(value,row.devise))}</strong></div>
        <div class="enterprise-dashboard-track" aria-hidden="true"><span style="width:${width}%"></span></div>
        <small>${escapeHtml(noteBuilder(row))}</small>
      </div>`;
    }).join(''):'<div class="group-empty enterprise-dashboard-empty">Aucune donnée disponible pour le moment.</div>';
  };
  const renderDashboardCard=(title,description,icon,content,action='')=>`
    <article class="enterprise-dashboard-card">
      <header class="enterprise-dashboard-card-heading">
        <span class="enterprise-dashboard-card-icon"><i class="ic" data-icon="${icon}"></i></span>
        <div><h3>${title}</h3><p>${description}</p></div>
      </header>
      <div class="enterprise-dashboard-card-body">${content}</div>
      ${action?'<a class="enterprise-dashboard-card-link" href="'+action+'">Voir le module <span aria-hidden="true">→</span></a>':''}
    </article>`;
  const collectionsHtml=invoiceCurrencies.length?invoiceCurrencies.map(row=>{
    const total=Number(row.total_facture||0);
    const paid=Number(row.total_encaisse||0);
    const outstanding=Number(row.total_impaye||0);
    const ratio=total>0?Math.max(0,Math.min(100,Math.round(paid/total*100))):0;
    return `<div class="enterprise-collection-row">
      <div class="enterprise-collection-donut" style="--ratio:${ratio}%" role="img" aria-label="${ratio}% encaissé en ${escapeHtml(row.devise||'INCONNUE')}"><span>${ratio}%</span></div>
      <div class="enterprise-collection-copy"><div><strong>${escapeHtml(row.devise||'INCONNUE')}</strong><b>${escapeHtml(money(paid,row.devise))}</b></div><small>Encaissé · ${escapeHtml(money(outstanding,row.devise))} restant</small></div>
    </div>`;
  }).join(''):'<div class="group-empty enterprise-dashboard-empty">Aucun encaissement enregistré.</div>';
  const receivablesHtml=invoiceCurrencies.length?invoiceCurrencies.map(row=>{
    const outstanding=Number(row.total_impaye||0);
    const overdue=Number(row.total_en_retard||0);
    const ratio=outstanding>0?Math.max(0,Math.min(100,Math.round(overdue/outstanding*100))):0;
    return `<div class="enterprise-receivable-row">
      <div><span>${escapeHtml(row.devise||'INCONNUE')}</span><strong>${escapeHtml(money(outstanding,row.devise))}</strong></div>
      <div class="enterprise-dashboard-track enterprise-dashboard-track-warning" aria-hidden="true"><span style="width:${ratio}%"></span></div>
      <small>${Number(row.nombre_impayees||0)} facture(s) impayée(s) · ${escapeHtml(money(overdue,row.devise))} en retard</small>
    </div>`;
  }).join(''):'<div class="group-empty enterprise-dashboard-empty">Aucune facture impayée.</div>';
  const stockCashHtml=currencySummaries.length?currencySummaries.map(item=>{
    const stockAlerts=Number(item.stock.ruptures_stock||0)+Number(item.stock.stocks_faibles||0);
    return `<div class="enterprise-stock-cash-row">
      <strong>${escapeHtml(item.currency)}</strong>
      <div><span>Valeur estimée du stock</span><b>${escapeHtml(money(item.stock.valeur_stock_estimee,item.currency))}</b></div>
      <div><span>Solde des caisses actives</span><b>${escapeHtml(money(item.cash.solde_total,item.currency))}</b></div>
      <small>${Number(item.stock.nombre_produits||0)} produit(s) · ${stockAlerts} alerte(s) · Alertes de stock · ${Number(item.cash.nombre_caisses||0)} caisse(s)</small>
    </div>`;
  }).join(''):'<div class="group-empty enterprise-dashboard-empty">Aucune donnée de stock ou de caisse.</div>';
  const dashboardCards=[
    renderDashboardCard('Chiffre d’affaires facturé','Factures non annulées, par devise.','file-text',
      renderMetricRows(invoiceCurrencies,'total_facture',row=>Number(row.nombre_factures||0)+' facture(s)')),
    renderDashboardCard('Encaissements','Sommes enregistrées sur les factures.','hand-coins',collectionsHtml),
    renderDashboardCard('Dépenses enregistrées','Dépenses saisies, par devise.','receipt',
      renderMetricRows(expenseCurrencies,'total_depenses',row=>Number(row.nombre_depenses||0)+' dépense(s)'),'depenses.html'),
    renderDashboardCard('Factures impayées & retards','Reste à recouvrer, par devise.','wallet',receivablesHtml,'rapports.html'),
    renderDashboardCard('Évolution des ventes','Performance sur les six derniers mois, par devise.','trending-up',
      trendHtml||'<div class="group-empty enterprise-dashboard-empty">Aucune facture émise sur la période.</div>','rapports.html'),
    renderDashboardCard('Stocks & trésorerie','Valorisation estimée et soldes des caisses actives.','package',stockCashHtml,'achats.html')
  ].join('');

  const alertHtml=alertes.map(item=>{
    const isInvoice=item.type==='factures_en_retard';
    const title=isInvoice?'Factures en retard':'Stock à surveiller';
    const detail=isInvoice
      ? Number(item.nombre||0)+' facture(s) · '+money(item.montant,item.devise)+' à recouvrer'
      : Number(item.ruptures||0)+' rupture(s) · '+Number(item.stocks_faibles||0)+' stock(s) faible(s)';
    const openAction=Number(item.societe_id)>0&&!item.societe_is_primary
      ? '<button class="btn btn-outline" type="button" data-open="'+Number(item.societe_id)+'">Ouvrir la filiale</button>'
      : '';
    return `<article class="group-alert"><div><strong>${escapeHtml(title)} — ${escapeHtml(item.societe||'Société')}</strong><small>${escapeHtml(detail)}</small></div>${openAction}</article>`;
  }).join('');

  const companyHtml=companies.map(company=>{
    const metrics=metricsByCompany.get(Number(company.id))||{};
    const invoiceSummary=(metrics.factures||[]).map(row=>`<div>${escapeHtml(row.devise||'INCONNUE')} : facturé ${escapeHtml(money(row.total,row.devise))} · encaissé ${escapeHtml(money(row.encaisse,row.devise))} · impayé ${escapeHtml(money(row.impaye,row.devise))}</div>`).join('')||'<div>Aucune facture</div>';
    const expenseSummary=(metrics.depenses||[]).map(row=>`<div>${escapeHtml(row.devise||'INCONNUE')} : ${escapeHtml(money(row.total,row.devise))}</div>`).join('')||'<div>Aucune dépense</div>';
    const cashSummary=(metrics.caisses||[]).map(row=>`<div>${escapeHtml(row.devise||'INCONNUE')} : ${escapeHtml(money(row.solde,row.devise))} (${Number(row.nombre||0)} caisse(s))</div>`).join('')||'<div>Aucune caisse active</div>';
    const stockSummary=(metrics.stock||[]).map(row=>`<div>${escapeHtml(row.devise||'INCONNUE')} : ${Number(row.ruptures||0)} rupture(s), ${Number(row.stocks_faibles||0)} faible(s) · valeur ${escapeHtml(money(row.valeur_estimee,row.devise))}</div>`).join('')||'<div>Aucun produit</div>';
    return `
      <article class="group-company">
        <div class="group-company-main">
          <strong>${escapeHtml(company.entreprise_nom||company.contact_nom||'Société')}</strong>
          <small>${company.is_primary?'Société principale':'Société rattachée'} · ${escapeHtml(company.pays_code||'')} · ${escapeHtml(company.devise||'')}</small>
          <small>${escapeHtml(company.email||'')} · NINEA/RCCM : ${escapeHtml(company.entreprise_ninea||company.entreprise_rccm||'Non renseigné')}</small>
          <div class="group-company-summary">
            <div class="group-company-kpi"><small>Facturation / encaissements / impayés</small>${invoiceSummary}</div>
            <div class="group-company-kpi"><small>Dépenses</small>${expenseSummary}</div>
            <div class="group-company-kpi"><small>Trésorerie des caisses</small>${cashSummary}</div>
            <div class="group-company-kpi"><small>Stock</small>${stockSummary}</div>
          </div>
        </div>
        <div class="group-actions">
          ${company.is_primary?'':'<button class="btn btn-outline" type="button" data-open="'+Number(company.id)+'">Ouvrir</button><button class="btn btn-outline group-danger" type="button" data-remove="'+Number(company.id)+'">Retirer</button>'}
        </div>
      </article>`;
  }).join('');

  root.innerHTML=`
    <section class="group-panel group-overview enterprise-overview" id="group-overview" aria-labelledby="group-overview-title">
      <div class="group-overview-heading">
        <div>
          <div class="group-section-eyebrow">Vue consolidée</div>
          <h2 id="group-overview-title">${escapeHtml(group.nom)}</h2>
          <p class="group-muted">Vue financière des ${totalCompanies} société(s) rattachée(s). Les comptes, utilisateurs et données restent séparés ; les montants ne sont jamais additionnés entre devises.</p>
        </div>
        <span class="group-status-chip"><i class="ic" data-icon="check-circle" aria-hidden="true"></i> Groupe actif</span>
      </div>
      <div class="group-overview-kpis" aria-label="Résumé du groupe">
        <article class="group-overview-kpi"><span>Sociétés rattachées</span><strong>${totalCompanies}</strong><small>Société principale incluse</small></article>
        <article class="group-overview-kpi"><span>Invitations en cours</span><strong>${invitations.length}</strong><small>Accès en attente de confirmation</small></article>
        <article class="group-overview-kpi"><span>Alertes à examiner</span><strong>${alertes.length}</strong><small>Factures ou stocks à surveiller</small></article>
        <article class="group-overview-kpi"><span>Devises suivies</span><strong>${currencies.length}</strong><small>Indicateurs gardés séparés par devise</small></article>
      </div>
      <div class="enterprise-dashboard-grid">${dashboardCards}</div>
      <section class="enterprise-currency-breakdown" aria-labelledby="enterprise-currency-breakdown-title">
        <div class="enterprise-currency-breakdown-heading">
          <div><h3 id="enterprise-currency-breakdown-title">Indicateurs détaillés par devise</h3><p>Les montants ne sont jamais additionnés entre devises.</p></div>
        </div>
        <div class="group-dashboard-grid">${currencyCards||'<div class="group-empty">Les indicateurs par devise apparaîtront dès que les sociétés auront enregistré des opérations.</div>'}</div>
      </section>
      <p class="group-disclaimer">${escapeHtml(dashboard?.note||'Les montants sont présentés séparément par devise.')}</p>
    </section>
    <section class="group-panel" id="group-alerts" aria-labelledby="group-alerts-title">
      <div class="group-panel-heading"><div><h2 id="group-alerts-title">Alertes du groupe</h2><p class="group-muted">Factures échues et niveaux de stock nécessitant une vérification.</p></div><span class="group-section-count">${alertes.length}</span></div>
      <div class="group-alert-list">${alertHtml||'<div class="group-empty">Aucune alerte de facture échue ou de stock critique détectée.</div>'}</div>
    </section>
    <section class="group-panel" id="group-performance" aria-labelledby="group-performance-title">
      <div class="group-panel-heading"><div><h2 id="group-performance-title">Performance sur les six derniers mois</h2><p class="group-muted">Montant des factures émises par mois, regroupé par devise. Les factures annulées sont exclues.</p></div></div>
      <div class="group-performance">${trendHtml||'<div class="group-empty">Aucune facture émise sur la période disponible.</div>'}</div>
    </section>
    <section class="group-panel" id="group-companies" aria-labelledby="group-companies-title">
      <div class="group-panel-heading"><div><h2 id="group-companies-title">Sociétés du groupe</h2><p class="group-muted">${totalCompanies} société(s) rattachée(s), société principale incluse. Affichage de ${companyPagination?.from||0} à ${companyPagination?.to||companies.length}.</p></div></div>
      <div class="group-company-list">${companyHtml||'<div class="group-empty">Aucune société sur cette page.</div>'}</div>
      ${companyPagination&&totalCompanyPages>1?'<nav class="group-company-pagination" aria-label="Pagination des sociétés"><button class="btn btn-outline btn-sm" type="button" id="group-company-prev" '+(companyPagination.hasPrevious?'':'disabled')+'>Précédent</button><span aria-live="polite">Page '+currentCompanyPage+' sur '+totalCompanyPages+'</span><button class="btn btn-outline btn-sm" type="button" id="group-company-next" '+(companyPagination.hasNext?'':'disabled')+'>Suivant</button></nav>':''}
    </section>
    <section class="group-panel" id="group-invitations" aria-labelledby="group-invitations-title">
      <div class="group-panel-heading"><div><h2 id="group-invitations-title">Inviter une société</h2><p class="group-muted">Le propriétaire de la société invitée doit accepter l’accès administrateur avant que ses données soient visibles par le groupe. L’invitation expire après 7 jours.</p></div></div>
      <form id="invite-company-form" class="group-form">
        <div class="field"><label for="company-email">Email du propriétaire de la société</label><input id="company-email" type="email" maxlength="190" required placeholder="direction@entreprise.com" /></div>
        <button class="btn btn-primary" type="submit">Envoyer l’invitation</button>
      </form>
      <div id="latest-invitation" style="margin-top:14px"></div>
      ${invitations.length?`<h3 style="margin:20px 0 0">Invitations en attente</h3><div class="group-invite-list">${invitations.map(item=>`
        <div class="group-invite"><div><strong>${escapeHtml(item.invited_email)}</strong><small class="group-muted">Expire le ${escapeHtml(formatDate(item.expire_at))}</small><small class="group-muted">${escapeHtml(emailStatusLabel(item))}</small></div><div class="group-actions"><button class="btn btn-outline" type="button" data-copy-invitation="${Number(item.id)}">Copier le lien</button>${item.email_statut==='failed'?'<button class="btn btn-outline" type="button" data-retry-email="'+Number(item.id)+'">Relancer l’email</button>':''}<button class="btn btn-outline group-danger" type="button" data-revoke="${Number(item.id)}">Révoquer</button></div></div>`).join('')}</div>`:''}
    </section>`;
  if(typeof window.hydrateIcons==='function')window.hydrateIcons(root);
  document.getElementById('group-company-prev')?.addEventListener('click',()=>load(currentCompanyPage-1));
  document.getElementById('group-company-next')?.addEventListener('click',()=>load(currentCompanyPage+1));


  document.getElementById('invite-company-form').addEventListener('submit',async event=>{
    event.preventDefault();
    const button=event.currentTarget.querySelector('button');
    button.disabled=true;
    try{
      const result=await Api.post('/pro/company-group/invitations',{email:document.getElementById('company-email').value.trim()});
      const emailStatus=result.email_envoye
        ? '<span>Email envoyé et confirmé.</span>'
        : '<span>'+escapeHtml(result.avertissement||'Invitation créée. Son email sera traité par la file d’envoi sécurisée.')+'</span>';
      await load();
      const latestInvitation=document.getElementById('latest-invitation');
      if(latestInvitation){
        latestInvitation.innerHTML=
          '<div class="group-note" role="status" aria-live="polite">Invitation créée pour '+
          escapeHtml(result.email)+'. <a href="'+escapeHtml(result.invitation_url)+
          '" target="_blank" rel="noopener">Ouvrir le lien sécurisé</a>'+
          '<p class="group-invitation-mail-status">'+emailStatus+'</p></div>';
      }
    }catch(err){message(err.message,'error');}
    finally{button.disabled=false;}
  });
  root.querySelectorAll('[data-open]').forEach(button=>button.addEventListener('click',()=>{
    localStorage.setItem('sf_company_owner',String(button.dataset.open));
    location.href='dashboard.html';
  }));
  root.querySelectorAll('[data-remove]').forEach(button=>button.addEventListener('click',async()=>{
    const id=button.dataset.remove;
    if(!confirm('Retirer cette société du groupe ? Ses données resteront dans son compte indépendant.'))return;
    button.disabled=true;
    try{await Api.del('/pro/company-group/companies/'+id);await load();}
    catch(err){message(err.message,'error');button.disabled=false;}
  }));
  root.querySelectorAll('[data-copy-invitation]').forEach(button=>button.addEventListener('click',async()=>{
    await copyInvitationLink(button.dataset.copyInvitation,button);
  }));
  root.querySelectorAll('[data-retry-email]').forEach(button=>button.addEventListener('click',async()=>{
    const id=button.dataset.retryEmail;
    if(!confirm('Remettre cet email dans la file d’envoi ?'))return;
    button.disabled=true;
    try{
      const result=await Api.post('/pro/company-group/invitations/'+id+'/retry-email',{});
      message(result.message||'Email remis dans la file d’envoi sécurisée.');
      await load();
    }catch(err){
      message(err.message||'Impossible de relancer cet email.','error');
      button.disabled=false;
    }
  }));
  root.querySelectorAll('[data-revoke]').forEach(button=>button.addEventListener('click',async()=>{
    button.disabled=true;
    try{await Api.del('/pro/company-group/invitations/'+button.dataset.revoke);await load();}
    catch(err){message(err.message,'error');button.disabled=false;}
  }));
}
async function load(requestedPage=companyPage){
  if(Number.isSafeInteger(Number(requestedPage))&&Number(requestedPage)>0)companyPage=Number(requestedPage);
  setGroupNavigation(false);
  root.setAttribute('aria-busy','true');
  try{
    if(currentUser.plan==='entreprise'){
      const pageQuery='?page='+encodeURIComponent(companyPage)+'&limit='+companyPageSize;
      const data=await Api.get('/pro/company-group'+pageQuery);
      if(data.groupe){
        const maxPage=Math.max(1,Number(data.pagination?.totalPages||1));
        if(companyPage>maxPage&&companyPage!==maxPage)return load(maxPage);
        const dashboard=await Api.get('/pro/company-group/dashboard'+pageQuery);
        renderGroup(data,dashboard);
        return;
      }
    }
    const membership=await Api.get('/pro/company-group/membership');
    if(membership.membre){
      localStorage.setItem('sf_company_group_member','true');
      renderMembership(membership);
      return;
    }
    localStorage.removeItem('sf_company_group_member');
    if(currentUser.plan==='entreprise'){renderCreate();return;}
    root.innerHTML='<section class="group-panel"><h2>Formule Entreprise requise</h2><p class="group-muted">La gestion des groupes et filiales est réservée à la formule Entreprise.</p><a class="btn btn-primary" href="abonnement.html">Voir les formules</a></section>';
  }catch(err){message(err.message,'error');}
  finally{root.setAttribute('aria-busy','false');}
}
load();
