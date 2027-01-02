requireAuthPage(); renderSidebar('comptabilite');
const $ = id => document.getElementById(id);
let accounts=[], journals=[];
function fmt(v){return formatMontant(Number(v)||0);}

let activeAccountingPermissions=[];
function canAccounting(permission){
  return activeAccountingPermissions.includes('*') ||
    activeAccountingPermissions.includes(permission) ||
    (permission==='accounting.read' && activeAccountingPermissions.includes('accounting.write'));
}
function applyAccountingPermissions(){
  const canRead=canAccounting('accounting.read');
  const canWrite=canAccounting('accounting.write');
  const canClose=canAccounting('accounting.close');
  const closeForm=$('accounting-close-form');
  if(closeForm)closeForm.hidden=!canClose;
  const nav=document.querySelector('.workspace-module-nav');
  if(nav)nav.hidden=!canRead;
  document.querySelectorAll('.workspace-module-nav a[data-accounting-view-link]').forEach(link=>{link.hidden=!canRead;});
  document.querySelectorAll('#app-navigation a[href^="comptabilite.html"]').forEach(link=>{link.hidden=!canRead;});
  if(!canRead){
    document.querySelectorAll('[data-accounting-panel]').forEach(panel=>{panel.hidden=true;});
    let notice=document.querySelector('.accounting-access-denied');
    if(!notice){
      notice=document.createElement('section');
      notice.className='card accounting-access-denied';
      notice.setAttribute('role','alert');
      const title=document.createElement('h2');
      title.textContent='Accès restreint à la comptabilité';
      const message=document.createElement('p');
      message.textContent='Votre rôle ne dispose pas de la permission de consultation comptable. Contactez le propriétaire de l’entreprise pour demander un accès.';
      notice.append(title,message);
      document.querySelector('.main-content')?.appendChild(notice);
    }else{
      notice.hidden=false;
    }
    return false;
  }
  const activeView=document.querySelector('.workspace-module-nav a[data-accounting-view-link][aria-current="page"]')?.dataset.accountingViewLink||'overview';
  document.querySelectorAll('[data-accounting-panel]').forEach(panel=>{panel.hidden=panel.dataset.accountingPanel!==activeView;});
  document.querySelector('.accounting-access-denied')?.remove();
  ['account-form','mapping-form'].forEach(id=>{const form=$(id);if(form)form.hidden=!canWrite;});
  ['accounting-entry','accounting-guided'].forEach(id=>{const panel=$(id);if(panel)panel.hidden=!canWrite;});
  return true;
}
applyAccountingPermissions();
async function initializeAccountingAccess(){
  const context=await Api.get('/pro/team/companies');
  activeAccountingPermissions=Array.isArray(context.permissions)?context.permissions:[];
  if(applyAccountingPermissions())await Promise.all([loadAccounting(),loadAccountingPeriod()]);
}

async function loadAccountingPeriod(){
  const status=$('accounting-close-status');
  if(!status||!canAccounting('accounting.read'))return;
  try{
    const period=await Api.get('/pro/accounting/period');
    status.textContent=period.cloture_jusqu_au
      ? 'Clôturée jusqu’au '+period.cloture_jusqu_au
      : 'Aucune période clôturée';
  }catch(err){
    status.textContent='État de la clôture indisponible.';
  }
}

function accountingEvolutionPeriods(){
  const now=new Date();
  const iso=date=>date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0')+'-'+String(date.getDate()).padStart(2,'0');
  return Array.from({length:6},(_,index)=>{
    const first=new Date(now.getFullYear(),now.getMonth()-5+index,1);
    const last=index===5?new Date(now.getFullYear(),now.getMonth(),now.getDate()):new Date(first.getFullYear(),first.getMonth()+1,0);
    return {date:first,from:iso(first),to:iso(last)};
  });
}

async function loadAccountingEvolution(){
  const periods=accountingEvolutionPeriods();
  const result=await Api.get('/pro/accounting/evolution?from='+periods[0].from+'&to='+periods[periods.length-1].to);
  const monthly=new Map((result.evolution||[]).map(item=>[String(item.periode),item]));
  return periods.map(period=>{
    const key=period.date.getFullYear()+'-'+String(period.date.getMonth()+1).padStart(2,'0');
    const values=monthly.get(key)||{};
    return {
      date:period.date,
      debit:Number(values.total_debit)||0,
      credit:Number(values.total_credit)||0
    };
  });
}

function renderEvolutionChart(rows){
  const host=$('accounting-evolution-chart');
  if(!host)return;
  if(rows===null){
    host.innerHTML='<div class="accounting-chart-empty"><i class="ic" data-icon="alert-circle" aria-hidden="true"></i><strong>Évolution momentanément indisponible</strong><span>Les agrégats mensuels n’ont pas pu être chargés. Réessayez après actualisation.</span></div>';
    if(window.hydrateIcons)window.hydrateIcons(host);
    return;
  }
  const values=Array.isArray(rows)?rows:[];
  if(!values.some(item=>item.debit>0||item.credit>0)){
    host.innerHTML='<div class="accounting-chart-empty"><i class="ic" data-icon="bar-chart" aria-hidden="true"></i><strong>Aucune évolution disponible</strong><span>Le graphique apparaîtra dès que des écritures auront été enregistrées sur la période.</span></div>';
    if(window.hydrateIcons)window.hydrateIcons(host);
    return;
  }
  const width=760,height=270,left=58,right=18,top=18,bottom=48,plotWidth=width-left-right,plotHeight=height-top-bottom;
  const maxValue=Math.max(1,...values.flatMap(item=>[item.debit,item.credit]));
  const numberFormat=new Intl.NumberFormat('fr-FR',{notation:'compact',maximumFractionDigits:1});
  const grid=[0,1,2,3].map(step=>{
    const y=top+plotHeight-(plotHeight*step/3);
    return '<line class="accounting-chart-gridline" x1="'+left+'" y1="'+y.toFixed(1)+'" x2="'+(width-right)+'" y2="'+y.toFixed(1)+'"/><text class="accounting-chart-axis-label" x="'+(left-10)+'" y="'+(y+4).toFixed(1)+'" text-anchor="end">'+numberFormat.format(maxValue*step/3)+'</text>';
  }).join('');
  const bars=values.map((item,index)=>{
    const groupWidth=plotWidth/6,center=left+groupWidth*(index+.5),barWidth=22,gap=7;
    const debitHeight=plotHeight*item.debit/maxValue,creditHeight=plotHeight*item.credit/maxValue;
    const debitX=center-gap/2-barWidth,creditX=center+gap/2;
    const debitY=top+plotHeight-debitHeight,creditY=top+plotHeight-creditHeight;
    const label=item.date.toLocaleDateString('fr-FR',{month:'short'}).replace('.','');
    return '<g><rect class="accounting-chart-bar accounting-chart-debit" x="'+debitX.toFixed(1)+'" y="'+debitY.toFixed(1)+'" width="'+barWidth+'" height="'+Math.max(0,debitHeight).toFixed(1)+'" rx="5"><title>'+label+' — Débit : '+escapeHtml(fmt(item.debit))+'</title></rect><rect class="accounting-chart-bar accounting-chart-credit" x="'+creditX.toFixed(1)+'" y="'+creditY.toFixed(1)+'" width="'+barWidth+'" height="'+Math.max(0,creditHeight).toFixed(1)+'" rx="5"><title>'+label+' — Crédit : '+escapeHtml(fmt(item.credit))+'</title></rect><text class="accounting-chart-month" x="'+center.toFixed(1)+'" y="'+(height-17)+'" text-anchor="middle">'+escapeHtml(label)+'</text></g>';
  }).join('');
  host.innerHTML='<div class="accounting-chart-legend"><span><i class="accounting-legend-dot accounting-chart-debit"></i>Débit</span><span><i class="accounting-legend-dot accounting-chart-credit"></i>Crédit</span></div><svg class="accounting-evolution-svg" viewBox="0 0 '+width+' '+height+'" role="img" aria-labelledby="accounting-chart-svg-title accounting-chart-svg-desc"><title id="accounting-chart-svg-title">Évolution des débits et crédits</title><desc id="accounting-chart-svg-desc">Comparaison des montants mensuels issus des agrégats comptables validés des six derniers mois.</desc>'+grid+bars+'</svg>';
}

function refreshMappingAccountOptions(){
  const [sourceType]= $('mapping-key').value.split(':');
  const expectedClass=sourceType==='vente'?7:6;
  const current=String($('mapping-account').value||'');
  const eligible=accounts.filter(account=>Number(account.classe)===expectedClass && Number(account.actif)===1);
  $('mapping-account').innerHTML=eligible.map(account=>'<option value="'+account.id+'">'+escapeHtml(account.code+' · '+account.libelle)+'</option>').join('');
  if(eligible.some(account=>String(account.id)===current)) $('mapping-account').value=current;
}
function renderAccountingMappings(data){
  const labels={
    produit:'Vente — produit catalogue',
    service:'Vente — service catalogue',
    non_classe:'Vente — fiche non classée',
    saisie_libre:'Vente — saisie libre',
    frais_livraison:'Vente — livraison',
    __default__:'Dépense — repli autres charges externes (638)'
  };
  const rows=(data.correspondances||[]).map(mapping=>{
    const label=mapping.type_source==='vente'?(labels[mapping.cle_source]||mapping.cle_source):'Dépense';
    return '<tr><td>'+escapeHtml(label)+'</td><td>'+escapeHtml(mapping.cle_source)+'</td><td>'+escapeHtml(mapping.code+' · '+mapping.libelle)+'</td><td>'+(mapping.actif?'Actif':'Inactif')+'</td></tr>';
  });
  (data.categories_depenses||[]).forEach(category=>{
    rows.push('<tr><td>Dépense — catégorie</td><td>'+escapeHtml(category.categorie)+'</td><td>'+escapeHtml(category.code?category.code+' · '+category.libelle:'Non configuré')+'</td><td>'+(category.personnalisee?'Personnalisé':'Compte par défaut')+'</td></tr>');
  });
  $('mappings-list').innerHTML=rows.join('')||'<tr><td colspan="4">Aucune correspondance.</td></tr>';
}
function addLine(line={}) {
  const row=document.createElement('tr');
  row.innerHTML='<td><select class="line-account" aria-label="Compte comptable de la ligne d’écriture" required></select></td><td><input class="line-label" aria-label="Libellé de la ligne d’écriture" maxlength="255" placeholder="Libellé" value="'+escapeHtml(line.libelle||'')+'"></td><td><input class="line-debit" aria-label="Montant au débit de la ligne d’écriture" type="number" min="0" step="0.01" value="'+(line.debit||'')+'"></td><td><input class="line-credit" aria-label="Montant au crédit de la ligne d’écriture" type="number" min="0" step="0.01" value="'+(line.credit||'')+'"></td><td><button class="btn btn-sm btn-outline line-remove" type="button" aria-label="Supprimer la ligne">×</button></td>';
  const select=row.querySelector('.line-account');
  select.innerHTML='<option value="">Compte…</option>'+accounts.map(a=>'<option value="'+a.id+'">'+escapeHtml(a.code+' · '+a.libelle)+'</option>').join('');
  if(line.compte_id) select.value=String(line.compte_id);
  row.querySelectorAll('input').forEach(input=>input.addEventListener('input',updateTotals));
  row.querySelector('.line-remove').addEventListener('click',()=>{row.remove();updateTotals();});
  $('entry-lines').appendChild(row); updateTotals();
}
function updateTotals(){
  const rows=[...$('entry-lines').querySelectorAll('tr')];
  const debit=rows.reduce((s,r)=>s+(Number(r.querySelector('.line-debit').value)||0),0);
  const credit=rows.reduce((s,r)=>s+(Number(r.querySelector('.line-credit').value)||0),0);
  $('entry-total').textContent='Débit '+fmt(debit)+' · Crédit '+fmt(credit)+' · Écart '+fmt(Math.abs(debit-credit));
}
async function loadAccounting(){
  const chartPanel=$('accounting-evolution-chart')?.closest('[data-accounting-panel]');
  const showEvolution=Boolean(chartPanel&&!chartPanel.hidden);
  const evolutionPromise=showEvolution?loadAccountingEvolution().catch(()=>null):Promise.resolve(null);
  const canWriteAccounting=canAccounting('accounting.write');
  const [cfg,balance,entries,invoices,payments,expenses,mappingData,evolution]=await Promise.all([
    Api.get('/pro/accounting/config'),Api.get('/pro/accounting/trial-balance'),
    Api.get('/pro/accounting/entries'),
    canWriteAccounting?Api.get('/factures?type=facture'):Promise.resolve({factures:[]}),
    canWriteAccounting?Api.get('/pro/payments'):Promise.resolve({paiements:[]}),
    canWriteAccounting?Api.get('/depenses'):Promise.resolve({depenses:[]}),
    Api.get('/pro/accounting/mappings'),evolutionPromise
  ]);
  accounts=cfg.comptes||[]; journals=cfg.journaux||[];
  $('journals-list').innerHTML=journals.map(j=>'<tr><td class="mono">'+escapeHtml(j.code||'—')+'</td><td>'+escapeHtml(j.libelle||'—')+'</td><td>'+(j.actif===false||Number(j.actif)===0?'Inactif':'Actif')+'</td></tr>').join('')||'<tr><td colspan="3">Aucun journal configuré.</td></tr>';
  $('accounting-overview-balance').textContent=balance.equilibree?'Équilibrée':'À contrôler';
  $('accounting-overview-journals').textContent=String(journals.length);
  $('accounting-overview-accounts').textContent=String(accounts.length);
  refreshMappingAccountOptions();
  renderAccountingMappings(mappingData);
  $('accounts-list').innerHTML=accounts.map(a=>'<tr><td class="mono">'+escapeHtml(a.code)+'</td><td>'+escapeHtml(a.libelle)+'</td><td>Classe '+escapeHtml(String(a.classe))+'</td><td>'+escapeHtml(a.nature==='credit'?'Crédit':'Débit')+'</td><td>'+(a.lettrable?'Oui':'Non')+'</td><td>'+(a.actif?'Actif':'Inactif')+'</td></tr>').join('')||'<tr><td colspan="6">Aucun compte.</td></tr>';
  $('entry-journal').innerHTML=journals.map(j=>'<option value="'+j.id+'">'+escapeHtml(j.code+' · '+j.libelle)+'</option>').join('');
  $('ledger-account').innerHTML=accounts.map(a=>'<option value="'+a.id+'">'+escapeHtml(a.code+' · '+a.libelle)+'</option>').join('');
  if(!$('entry-lines').children.length){addLine();addLine();}
  $('kpi-debit').textContent=fmt(balance.total_debit);$('kpi-credit').textContent=fmt(balance.total_credit);
  $('kpi-balance').textContent=balance.equilibree?'Équilibrée':'À contrôler';
  $('trial-balance').innerHTML=(balance.balance||[]).map(a=>'<tr><td>'+escapeHtml(a.code)+'</td><td>'+escapeHtml(a.libelle)+'</td><td>'+fmt(a.total_debit)+'</td><td>'+fmt(a.total_credit)+'</td><td>'+fmt(a.solde)+'</td></tr>').join('')||'<tr><td colspan="5">Aucun compte.</td></tr>';
  $('entries-list').innerHTML=(entries.ecritures||[]).map(e=>'<tr><td>'+escapeHtml(e.date_ecriture)+'</td><td>'+escapeHtml(e.numero)+'</td><td>'+escapeHtml(e.journal_code)+'</td><td>'+escapeHtml(e.libelle)+'</td><td>'+fmt(e.total_debit)+'</td><td>'+fmt(e.total_credit)+'</td></tr>').join('')||'<tr><td colspan="6">Aucune écriture.</td></tr>';
  if(showEvolution)renderEvolutionChart(evolution);
  $('post-invoice').innerHTML='<option value="">Sélectionner</option>'+(invoices.factures||[]).filter(f=>!f.offline_pending&&f.statut!=='annulee').map(f=>'<option value="'+f.id+'">'+escapeHtml(f.numero+' · '+f.client_nom)+'</option>').join('');
  $('post-payment').innerHTML='<option value="">Sélectionner</option>'+(payments.paiements||[]).map(p=>'<option value="'+p.id+'">'+escapeHtml(p.numero+' · '+p.client_nom+' · '+p.montant)+'</option>').join('');
  $('post-expense').innerHTML='<option value="">Sélectionner</option>'+(expenses.depenses||[]).map(e=>'<option value="'+e.id+'">'+escapeHtml(e.libelle+' · '+e.montant)+'</option>').join('');
}
$('account-form').addEventListener('submit',async e=>{
  e.preventDefault();
  const payload={
    code:$('account-code').value.trim(),
    libelle:$('account-label').value.trim(),
    classe:Number($('account-class').value),
    nature:$('account-nature').value,
    lettrable:$('account-reconcile').checked
  };
  try{
    await Api.post('/pro/accounting/accounts',payload);
    e.target.reset();
    showToast('Compte ajouté au plan de comptes.','success');
    await loadAccounting();
  }catch(err){showToast(err.message,'error');}
});
$('mapping-key').addEventListener('change',()=>{
  const custom=$('mapping-key').value==='depense:custom';
  $('mapping-category-field').hidden=!custom;
  $('mapping-category').required=custom;
  refreshMappingAccountOptions();
});
$('mapping-form').addEventListener('submit',async e=>{
  e.preventDefault();
  const [type_source,selectedKey]=$('mapping-key').value.split(':');
  const cle_source=selectedKey==='custom'
    ? $('mapping-category').value.trim().normalize('NFKC').toLowerCase().replace(/\s+/g,' ').slice(0,100)
    : selectedKey;
  const compte_id=Number($('mapping-account').value);
  if(!cle_source||!compte_id){showToast('Indiquez une catégorie et un compte valides.','error');return;}
  try{
    await Api.put('/pro/accounting/mappings',{type_source,cle_source,compte_id});
    $('mapping-category').value='';
    showToast('Correspondance comptable enregistrée. Les écritures existantes sont inchangées.','success');
    await loadAccounting();
  }catch(err){showToast(err.message,'error');}
});
$('add-line').addEventListener('click',()=>addLine());
$('entry-form').addEventListener('submit',async e=>{
  e.preventDefault();
  const lignes=[...$('entry-lines').querySelectorAll('tr')].map(r=>({compte_id:Number(r.querySelector('.line-account').value),libelle:r.querySelector('.line-label').value,debit:Number(r.querySelector('.line-debit').value)||0,credit:Number(r.querySelector('.line-credit').value)||0}));
  try{
    const result=await Api.post('/pro/accounting/entries',{journal_id:Number($('entry-journal').value),date_ecriture:$('entry-date').value,reference:$('entry-reference').value,libelle:$('entry-label').value,lignes});
    showToast('Écriture '+result.numero+' validée.','success');$('entry-label').value='';$('entry-reference').value='';$('entry-lines').innerHTML='';addLine();addLine();await loadAccounting();
  }catch(err){showToast(err.message,'error');}
});
async function post(path,id){if(!id)throw new Error('Sélectionnez un élément.');const r=await Api.post('/pro/accounting/'+path+'/'+id,{});showToast(r.duplicate?'Écriture déjà existante.':'Écriture comptable créée.','success');await loadAccounting();}
$('post-invoice-btn').addEventListener('click',()=>post('post-invoice',$('post-invoice').value).catch(e=>showToast(e.message,'error')));
$('post-payment-btn').addEventListener('click',()=>post('post-payment',$('post-payment').value).catch(e=>showToast(e.message,'error')));
$('post-expense-btn').addEventListener('click',()=>post('post-expense',$('post-expense').value).catch(e=>showToast(e.message,'error')));
$('refresh-accounting').addEventListener('click',()=>loadAccounting().catch(e=>showFatalError(e.message)));
$('accounting-close-form').addEventListener('submit',async event=>{
  event.preventDefault();
  if(!canAccounting('accounting.close')){
    showToast('Seul le propriétaire ou l’administrateur peut clôturer une période.','error');
    return;
  }
  const date=$('accounting-close-date').value;
  if(!date)return;
  if(!window.confirm('Confirmer la clôture définitive jusqu’au '+date+' ? Cette opération ne peut pas être annulée.'))return;
  const button=event.currentTarget.querySelector('button[type="submit"]');
  if(button)button.disabled=true;
  try{
    const result=await Api.post('/pro/accounting/close-period',{cloture_jusqu_au:date});
    showToast('Période clôturée jusqu’au '+result.cloture_jusqu_au+'.','success');
    event.currentTarget.reset();
    await loadAccountingPeriod();
  }catch(err){
    showToast(err.message,'error');
  }finally{
    if(button)button.disabled=false;
  }
});
$('load-ledger').addEventListener('click',async()=>{
  try{const r=await Api.get('/pro/accounting/ledger?compte_id='+$('ledger-account').value);
  $('ledger-result').innerHTML='<p><strong>'+escapeHtml(r.compte.code+' · '+r.compte.libelle)+'</strong> — Solde de période : '+fmt(r.solde_periode)+'</p><div style="overflow-x:auto"><table class="data-table" style="width:100%;min-width:600px"><thead><tr><th>Date</th><th>Écriture</th><th>Libellé</th><th>Débit</th><th>Crédit</th><th>Solde</th></tr></thead><tbody>'+(r.ecritures||[]).map(x=>'<tr><td>'+escapeHtml(x.date_ecriture)+'</td><td>'+escapeHtml(x.numero)+'</td><td>'+escapeHtml(x.libelle)+'</td><td>'+fmt(x.debit)+'</td><td>'+fmt(x.credit)+'</td><td>'+fmt(x.solde_progressif)+'</td></tr>').join('')+'</tbody></table></div>';}
  catch(err){showToast(err.message,'error');}
});
$('entry-date').value=new Date().toISOString().slice(0,10);
initializeAccountingAccess().catch(err=>showFatalError(err.message));
