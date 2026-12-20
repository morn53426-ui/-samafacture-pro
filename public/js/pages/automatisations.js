requireAuthPage();renderSidebar('automatisations');
const $=id=>document.getElementById(id);
let activePermissions=[];
function can(permission){
  const implied={'automations.read':'automations.manage'};
  return activePermissions.includes('*')||activePermissions.includes(permission)||
    Boolean(implied[permission]&&activePermissions.includes(implied[permission]));
}
function applyAutomationPermissions(){
  const canRead=can('automations.read');
  const canManage=can('automations.manage');
  $('automation-create-section').hidden=!canManage;
  $('automation-list-section').hidden=!canRead&&!canManage;
  $('refresh').hidden=!canRead&&!canManage;
  $('automation-access-denied').hidden=canRead||canManage;
}
activePermissions=[];
applyAutomationPermissions();
function configVisibility(){
  const type=$('type').value;
  $('config-arrears').hidden=type!=='relance_impayes_email';
  $('config-quotes').hidden=type!=='relance_devis_email';
  $('config-stock').hidden=type!=='alerte_stock_email';
}
$('type').addEventListener('change',configVisibility);configVisibility();
const labels={relance_impayes_email:'Relance impayés email',relance_devis_email:'Rappel de devis',alerte_stock_email:'Alerte de stock'};
function render(rows){
  $('automation-list').innerHTML=(rows||[]).map(a=>{
    const cfg=a.configuration||{};
    let detail=labels[a.type]||a.type;
    if(a.type==='relance_impayes_email')detail+=' · '+Number(cfg.jours_retard||7)+' jours de retard · répétition '+Number(cfg.frequence_jours||7)+' j';
    if(a.type==='relance_devis_email')detail+=' · '+Number(cfg.jours_avant_expiration||5)+' jours avant échéance';
    if(a.type==='alerte_stock_email')detail+=' · Seuils définis sur les produits';
    const actions=can('automations.manage')?'<div class="automation-actions"><button class="btn btn-sm '+(a.actif?'btn-outline':'btn-primary')+'" data-toggle="'+a.id+'" data-active="'+(a.actif?0:1)+'">'+(a.actif?'Désactiver':'Activer')+'</button><button class="btn btn-sm btn-danger" data-delete="'+a.id+'">Supprimer</button></div>':'<span class="pro-muted">Lecture seule</span>';
    return '<div class="automation-row"><div><strong>'+escapeHtml(a.nom)+'</strong><p class="pro-muted">'+escapeHtml(detail)+'</p><small>Dernière exécution : '+(a.derniere_execution?formatDate(a.derniere_execution):'Jamais')+' · Prochaine : '+(a.prochaine_execution?formatDate(a.prochaine_execution):'Désactivée')+' · Résultat : '+escapeHtml(a.dernier_resultat||'—')+'</small></div>'+actions+'</div>';
  }).join('')||'<p class="pro-muted">Aucune automatisation. Créez votre première règle ci-dessus.</p>';
  $('automation-list').querySelectorAll('[data-toggle]').forEach(b=>b.addEventListener('click',async()=>{try{await Api.put('/pro/automations/'+b.dataset.toggle,{actif:b.dataset.active==='1'});await load();}catch(e){showToast(e.message,'error');}}));
  $('automation-list').querySelectorAll('[data-delete]').forEach(b=>b.addEventListener('click',async()=>{if(!confirm('Supprimer définitivement cette règle ?'))return;try{await Api.del('/pro/automations/'+b.dataset.delete);await load();}catch(e){showToast(e.message,'error');}}));
}
async function load(){
  activePermissions=[];
  applyAutomationPermissions();
  const companies=await Api.get('/pro/team/companies');
  activePermissions=Array.isArray(companies.permissions)?companies.permissions:[];
  applyAutomationPermissions();
  if(!can('automations.read')&&!can('automations.manage')){render([]);return;}
  const data=await Api.get('/pro/automations');
  render(data.automatisations||[]);
}
$('automation-form').addEventListener('submit',async e=>{
  e.preventDefault();
  if(!can('automations.manage'))return;
  const type=$('type').value;
  const configuration=type==='relance_impayes_email'
    ? {jours_retard:Number($('jours-retard').value),frequence_jours:Number($('frequence').value)}
    : type==='relance_devis_email'
      ? {jours_avant_expiration:Number($('jours-validite').value),frequence_jours:Number($('frequence-devis').value)}
      : {frequence_jours:Number($('frequence-stock').value)};
  try{await Api.post('/pro/automations',{type,nom:$('nom').value,configuration});$('nom').value='';await load();showToast('Automatisation créée.','success');}
  catch(err){showToast(err.message,'error');}
});
$('refresh').addEventListener('click',()=>load().catch(e=>showFatalError(e.message)));
load().catch(err=>showFatalError(err.message));
