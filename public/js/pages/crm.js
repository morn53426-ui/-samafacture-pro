requireAuthPage();renderSidebar('crm');
const $=id=>document.getElementById(id);
let clients=[];
const esc=value=>String(value==null?'':value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
function fillClientOptions(){
  const opts=clients.map(c=>'<option value="'+c.id+'">'+esc(c.nom)+'</option>').join('');
  $('client_id').innerHTML=opts;$('filter-client').innerHTML='<option value="">Tous les clients</option>'+opts;$('portal-client').innerHTML=opts;
}
function formatWhen(value){return value?formatDate(value):'Sans échéance';}
async function loadActivities(){
  const qs=$('filter-client').value?'?client_id='+encodeURIComponent($('filter-client').value):'';
  const data=await Api.get('/pro/crm/activities'+qs);
  $('activities-list').innerHTML=(data.activites||[]).map(a=>'<div class="crm-task"><div><strong>'+esc(a.titre)+'</strong><small>'+esc(a.client_nom)+' · '+esc(a.type)+' · '+formatWhen(a.due_at)+'</small><p class="pro-muted">'+esc(a.description||'')+'</p></div><div><span class="badge">'+esc(a.statut)+'</span>'+(a.statut==='a_faire'?'<button class="btn btn-sm btn-outline" type="button" data-complete="'+a.id+'">Terminer</button>':'')+'</div></div>').join('')||'<p class="pro-muted">Aucune activité pour ce filtre.</p>';
  $('activities-list').querySelectorAll('[data-complete]').forEach(b=>b.addEventListener('click',async()=>{await Api.put('/pro/crm/activities/'+b.dataset.complete,{statut:'terminee'});await loadAll();}));
}
async function loadPortal(){
  const id=$('portal-client').value;if(!id){$('portal-current').textContent='Sélectionnez un client.';return;}
  const data=await Api.get('/pro/clients/'+id+'/portal');
  $('portal-current').innerHTML=data.portail_actif
    ? '<div class="pro-list-row"><strong>Portail actif</strong><span>Expire le '+formatDate(data.acces.expires_at)+'</span></div>'
    : '<p class="pro-muted">Aucun lien actif pour ce client.</p>';
}
async function loadAll(){
  const [cl,overview]=await Promise.all([Api.get('/clients?limite=100'),Api.get('/pro/crm/overview')]);
  clients=(cl.clients||[]).filter(c=>!c.offline_pending);fillClientOptions();
  const s=overview.statistiques||{};
  $('stat-activities').textContent=Number(s.total_activites||0);
  $('stat-open').textContent=Number(s.taches_ouvertes||0);
  $('stat-late').textContent=Number(s.taches_en_retard||0);
  $('upcoming-list').innerHTML=(overview.prochaines_taches||[]).map(t=>'<div class="crm-task"><div><strong>'+esc(t.titre)+'</strong><small>'+esc(t.client_nom)+' · '+formatWhen(t.due_at)+'</small></div><span class="badge">À faire</span></div>').join('')||'<p class="pro-muted">Aucune tâche en attente.</p>';
  await Promise.all([loadActivities(),loadPortal()]);
}
$('activity-form').addEventListener('submit',async e=>{
  e.preventDefault();
  try{
    const payload={client_id:Number($('client_id').value),type:$('type').value,titre:$('titre').value,description:$('description').value,due_at:$('due_at').value?new Date($('due_at').value).toISOString():null};
    await Api.post('/pro/crm/activities',payload);e.target.reset();await loadAll();showToast('Activité enregistrée.','success');
  }catch(err){showToast(err.message,'error');}
});
$('filter-client').addEventListener('change',()=>loadActivities().catch(e=>showToast(e.message,'error')));
$('portal-client').addEventListener('change',()=>loadPortal().catch(e=>showToast(e.message,'error')));
$('create-portal').addEventListener('click',async()=>{
  const id=$('portal-client').value;if(!id)return;
  try{
    const result=await Api.post('/pro/clients/'+id+'/portal',{});
    $('portal-result').innerHTML='<div class="portal-link-box"><strong>'+(result.sent?'Invitation envoyée':'Lien prêt à copier')+'</strong><p>'+esc(result.warning)+'</p><input id="portal-once-url" readonly value="'+esc(result.url)+'" style="width:100%"><button class="btn btn-sm btn-outline" id="copy-portal" type="button">Copier le lien</button></div>';
    $('copy-portal').addEventListener('click',async()=>{
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(result.url);
        else { $('portal-once-url').select(); document.execCommand('copy'); }
        showToast('Lien copié.','success');
      } catch (_) { $('portal-once-url').focus(); $('portal-once-url').select(); showToast('Sélectionnez le lien puis copiez-le.','info'); }
    });
    await loadPortal();
  }catch(err){showToast(err.message,'error');}
});
$('revoke-portal').addEventListener('click',async()=>{
  const id=$('portal-client').value;if(!id)return;
  try{await Api.del('/pro/clients/'+id+'/portal');$('portal-result').textContent='Accès révoqué.';await loadPortal();}
  catch(err){showToast(err.message,'error');}
});
$('refresh-crm').addEventListener('click',()=>loadAll().catch(e=>showFatalError(e.message)));
loadAll().catch(err=>showFatalError(err.message));
