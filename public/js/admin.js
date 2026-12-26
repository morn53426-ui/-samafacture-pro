(function(){
'use strict';
const charts=[];
const byId=id=>document.getElementById(id);
const fmtCount=value=>new Intl.NumberFormat('fr-FR',{maximumFractionDigits:0}).format(Number.isFinite(Number(value))?Number(value):0);
const safe=value=>Number.isFinite(Number(value))?Number(value):0;
const esc=value=>String(value==null?'':value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#039;');
const fmtAmount=(value,currency)=>{const code=String(currency||'XOF').toUpperCase();try{return new Intl.NumberFormat('fr-FR',{style:'currency',currency:code,maximumFractionDigits:2}).format(safe(value));}catch(_){return fmtCount(value)+' '+code;}};
const bucketLabel=value=>{if(!value)return'—';const p=String(value).split('-').map(Number);if(p.length===3)return new Intl.DateTimeFormat('fr-FR',{day:'2-digit',month:'short'}).format(new Date(Date.UTC(p[0],p[1]-1,p[2],12)));if(p.length===2)return new Intl.DateTimeFormat('fr-FR',{month:'short',year:'2-digit',timeZone:'UTC'}).format(new Date(Date.UTC(p[0],p[1]-1,15,12)));return String(value);};
function state(message,error){const el=byId('admin-state');el.hidden=false;el.classList.toggle('is-error',!!error);el.textContent=message;byId('admin-dashboard').hidden=true;}
function notice(message){byId('admin-notice').textContent=message||'';byId('admin-notice').hidden=!message;}
function resetCharts(){while(charts.length){try{charts.pop().destroy();}catch(_){}}}
function initializeDates(){const now=new Date(),to=new Date(now.getTime()-now.getTimezoneOffset()*60000).toISOString().slice(0,10),start=new Date(now);start.setDate(start.getDate()-29);const from=new Date(start.getTime()-start.getTimezoneOffset()*60000).toISOString().slice(0,10);byId('period-from').value=from;byId('period-to').value=to;}
function renderRevenue(data){
 const period=data.period_by_currency||[],all=data.all_time_by_currency||[];
 const currencies=Array.from(new Set(period.concat(all).map(row=>row.currency))).sort();
 byId('revenue-cards').innerHTML=currencies.length?currencies.map(currency=>{const current=period.find(x=>x.currency===currency),lifetime=all.find(x=>x.currency===currency);return '<div class="admin-revenue-card"><span>Encaissé sur la période · '+esc(currency)+'</span><strong>'+esc(fmtAmount(current?current.amount:0,currency))+'</strong><small>'+fmtCount(current?current.confirmed_payments:0)+' paiement(s) confirmé(s) · Total historique : '+esc(fmtAmount(lifetime?lifetime.amount:0,currency))+'</small></div>';}).join(''):'<div class="admin-revenue-card"><span>Aucun paiement d’abonnement confirmé</span><strong>0</strong><small>Les paiements en attente ou échoués sont exclus.</small></div>';
 const trend=data.trend||[];
 byId('revenue-table').innerHTML=trend.length?trend.map(row=>'<tr><td>'+esc(bucketLabel(row.bucket))+'</td><td>'+esc(row.currency)+'</td><td>'+fmtCount(row.confirmed_payments)+'</td><td>'+esc(fmtAmount(row.amount,row.currency))+'</td></tr>').join(''):'<tr><td class="admin-empty-cell" colspan="4">Aucun encaissement confirmé sur cette période.</td></tr>';
 const planRows=data.by_plan_by_currency||[],planLabels={starter:'Standard',standard:'Standard',pro:'Pro',entreprise:'Entreprise',gratuit:'Gratuit'};
 byId('revenue-plan-table').innerHTML=planRows.length?planRows.map(row=>'<tr><td>'+esc(planLabels[row.plan]||row.plan)+'</td><td>'+esc(row.currency)+'</td><td>'+fmtCount(row.confirmed_payments)+'</td><td>'+esc(fmtAmount(row.amount,row.currency))+'</td></tr>').join(''):'<tr><td class="admin-empty-cell" colspan="4">Aucun revenu d’abonnement confirmé sur cette période.</td></tr>';
 byId('recurring-note').textContent=data.recurring_metrics_note||'MRR et ARR non calculés : aucune base fiable disponible.';
}
function renderPlans(data){
 const a=data.accounts_by_plan||[],s=data.active_saas_subscriptions_by_plan||[],labels={gratuit:'Gratuit',starter:'Standard',pro:'Pro',entreprise:'Entreprise'};
 byId('plans-table').innerHTML=['gratuit','starter','pro','entreprise'].map(plan=>{const ac=a.filter(x=>plan==='starter'?(x.plan==='starter'||x.plan==='standard'):x.plan===plan).reduce((total,x)=>total+safe(x.accounts),0),sub=s.find(x=>x.plan===plan);return '<tr><td>'+labels[plan]+'</td><td>'+fmtCount(ac)+'</td><td>'+fmtCount(sub?sub.subscriptions:0)+'</td></tr>';}).join('');
}
function renderPages(rows){const list=rows||[];byId('pages-table').innerHTML=list.length?list.map(row=>'<tr><td>'+esc(row.page_path)+'</td><td>'+fmtCount(row.page_views)+'</td><td>'+fmtCount(row.estimated_sessions)+'</td></tr>').join(''):'<tr><td colspan="3" class="admin-empty-cell">Aucune visite mesurée.</td></tr>';}
let reconciliationCursor=null;
let reconciliationLoading=false;
function formatDateTime(value){
 if(!value)return'—';
 const text=String(value).replace('T',' ');
 return text.length>16?text.slice(0,16):text;
}
function reconciliationRow(row){
 const plans={starter:'Standard',standard:'Standard',pro:'Pro',entreprise:'Entreprise',gratuit:'Gratuit'};
 const providers={wave:'Wave',paydunya:'PayDunya'};
 return '<tr><td><code>'+esc(row.reference)+'</code></td><td>'+fmtCount(row.user_id)+'</td><td>'+esc(providers[row.provider]||row.provider)+'</td><td>'+esc(plans[row.plan]||row.plan)+'</td><td>'+esc(fmtAmount(row.amount,row.currency))+'</td><td>'+esc(formatDateTime(row.created_at))+'</td><td>'+esc(formatDateTime(row.paid_at))+'</td></tr>';
}
async function loadReconciliation(reset){
 if(reconciliationLoading)return;
 reconciliationLoading=true;
 const status=byId('reconciliation-status'),body=byId('reconciliation-table');
 const refresh=byId('reconciliation-refresh'),more=byId('reconciliation-more');
 refresh.disabled=true;more.disabled=true;
 if(reset){reconciliationCursor=null;body.innerHTML='<tr><td class="admin-empty-cell" colspan="7">Chargement…</td></tr>';}
 status.textContent='Chargement des paiements à rapprocher…';
 try{
  const params=new URLSearchParams({limit:'50'});
  if(!reset&&reconciliationCursor)params.set('before_id',String(reconciliationCursor));
  const data=await Api.get('/admin/payment-reconciliation?'+params.toString());
  const items=Array.isArray(data.items)?data.items:[];
  if(reset)body.innerHTML=items.length?items.map(reconciliationRow).join(''):'<tr><td class="admin-empty-cell" colspan="7">Aucun paiement à rapprocher.</td></tr>';
  else if(items.length)body.insertAdjacentHTML('beforeend',items.map(reconciliationRow).join(''));
  status.textContent=fmtCount(data.total)+' paiement(s) à rapprocher. Consultation en lecture seule ; aucune activation de forfait.';
  reconciliationCursor=data.next_before_id||null;
  more.hidden=!data.has_more;
 }catch(error){
  status.textContent=error.message||'Impossible de charger la file de rapprochement.';
  if(reset)body.innerHTML='<tr><td class="admin-empty-cell" colspan="7">La file de rapprochement est indisponible.</td></tr>';
 }finally{
  reconciliationLoading=false;refresh.disabled=false;more.disabled=false;
 }
}
async function renderCharts(data){
 resetCharts();try{await window.chartReady;}catch(_){notice('Les chiffres restent disponibles, mais le service de graphiques ne répond pas.');return;}
 if(typeof window.Chart!=='function'){notice('Les tableaux restent accessibles ; les graphiques sont indisponibles.');return;}
 const traffic=data.traffic.trend||[],signups=data.signups.trend||[],css=getComputedStyle(document.documentElement);
 const green=css.getPropertyValue('--emerald').trim()||'#0A7A45',purple=css.getPropertyValue('--navy-700').trim()||'#514D8F',grid=css.getPropertyValue('--line').trim()||'#E6E2D9',ink=css.getPropertyValue('--ink-soft').trim()||'#5B6172';
 charts.push(new Chart(byId('traffic-chart'),{type:'line',data:{labels:traffic.map(x=>bucketLabel(x.bucket)),datasets:[{label:'Pages consultées',data:traffic.map(x=>safe(x.page_views)),borderColor:green,backgroundColor:green,tension:.25,pointRadius:2},{label:'Sessions estimées',data:traffic.map(x=>safe(x.estimated_sessions)),borderColor:purple,backgroundColor:purple,tension:.25,pointRadius:2}]},options:{responsive:true,maintainAspectRatio:false,animation:false,plugins:{legend:{position:'bottom',labels:{color:ink,usePointStyle:true,boxWidth:8}}},scales:{x:{ticks:{color:ink,maxRotation:0,autoSkip:true},grid:{display:false}},y:{beginAtZero:true,ticks:{color:ink,precision:0},grid:{color:grid}}}}}));
 charts.push(new Chart(byId('signup-chart'),{type:'bar',data:{labels:signups.map(x=>bucketLabel(x.bucket)),datasets:[{label:'Nouvelles inscriptions',data:signups.map(x=>safe(x.new_accounts)),backgroundColor:green,borderRadius:5,maxBarThickness:28}]},options:{responsive:true,maintainAspectRatio:false,animation:false,plugins:{legend:{display:false}},scales:{x:{ticks:{color:ink,maxRotation:0,autoSkip:true},grid:{display:false}},y:{beginAtZero:true,ticks:{color:ink,precision:0},grid:{color:grid}}}}}));
 const revenueRows=data.revenue&&Array.isArray(data.revenue.trend)?data.revenue.trend:[];
 const currencies=Array.from(new Set(revenueRows.map(row=>row.currency))).sort();
 const revenueRoot=byId('revenue-charts');
 revenueRoot.innerHTML=currencies.length?currencies.map((currency,index)=>'<article class="admin-revenue-chart-card"><h3>Évolution des revenus · '+esc(currency)+'</h3><div class="admin-revenue-chart-wrap"><canvas id="admin-revenue-chart-'+index+'" role="img" aria-label="Évolution des revenus en '+esc(currency)+'"></canvas></div></article>').join(''):'<p class="admin-footnote">Aucun revenu confirmé à représenter sur cette période.</p>';
 currencies.forEach((currency,index)=>{
   const rows=revenueRows.filter(row=>row.currency===currency);
   const values=new Map();
   rows.forEach(row=>values.set(row.bucket,(values.get(row.bucket)||0)+safe(row.amount)));
   charts.push(new Chart(byId('admin-revenue-chart-'+index),{type:'line',data:{labels:rows.map(row=>bucketLabel(row.bucket)),datasets:[{label:'Encaissé en '+currency,data:rows.map(row=>values.get(row.bucket)||0),borderColor:green,backgroundColor:green,tension:.25,pointRadius:2}]},options:{responsive:true,maintainAspectRatio:false,animation:false,plugins:{legend:{display:false},tooltip:{callbacks:{label:context=>fmtAmount(context.parsed.y,currency)}}},scales:{x:{ticks:{color:ink,maxRotation:0,autoSkip:true},grid:{display:false}},y:{beginAtZero:true,ticks:{color:ink,callback:value=>new Intl.NumberFormat('fr-FR',{notation:'compact'}).format(value)},grid:{color:grid}}}}}));
 });
}
function render(data){
 const s=data.summary||{};
 byId('kpi-pageviews').textContent=fmtCount(s.page_views);byId('kpi-sessions').textContent=fmtCount(s.estimated_sessions);byId('kpi-accounts').textContent=fmtCount(s.registered_accounts);byId('kpi-new-accounts').textContent='Nouvelles inscriptions : '+fmtCount(s.new_accounts);byId('kpi-trials').textContent=fmtCount(s.active_trials);byId('kpi-paid-subscribers').textContent=fmtCount(s.accounts_with_confirmed_subscription_payment);byId('kpi-active-subscriptions').textContent=fmtCount(s.active_saas_subscriptions);
 byId('period-caption').textContent='Période analysée : du '+data.period.from+' au '+data.period.to+' (UTC).';
 renderRevenue(data.revenue||{});renderPlans(data.plans||{});renderPages(data.traffic&&data.traffic.top_pages);loadReconciliation(true);loadManagement();
 byId('admin-state').hidden=true;byId('admin-dashboard').hidden=false;renderCharts(data).catch(()=>notice('Impossible de construire les graphiques.'));
}
let mfaMode=null;
async function ensureMfa(){
 const access=await Api.get('/admin/access');
 if(!access.mfa_required||access.mfa_verified){byId('admin-mfa').hidden=true;return true;}
 mfaMode=access.mfa_enrolled?'verify':'enable';
 byId('admin-state').hidden=true;byId('admin-dashboard').hidden=true;byId('admin-mfa').hidden=false;
 byId('mfa-error').textContent='';
 if(mfaMode==='enable'){
  const setup=await Api.post('/admin/mfa/setup',{});
  byId('mfa-intro').textContent='Activez la double authentification pour accéder au centre administrateur.';
  byId('mfa-secret').textContent=setup.secret;byId('mfa-uri').textContent=setup.otpauth_uri;byId('mfa-setup').hidden=false;
 }else{
  byId('mfa-intro').textContent='Saisissez le code affiché par votre application d\u2019authentification.';byId('mfa-setup').hidden=true;
 }
 return false;
}
byId('mfa-form').addEventListener('submit',async event=>{
 event.preventDefault();
 try{await Api.post('/admin/mfa/'+(mfaMode==='enable'?'enable':'verify'),{code:byId('mfa-code').value});byId('mfa-code').value='';await load();}
 catch(error){byId('mfa-error').textContent=error.message||'Code incorrect.';}
});
async function load(){
 state('Chargement des indicateurs sécurisés…',false);notice('');
 try{if(!await ensureMfa())return;}catch(error){state(error.message||'Impossible de charger le centre administrateur.',true);return;}
 const params=new URLSearchParams({from:byId('period-from').value,to:byId('period-to').value});
 try{render(await Api.get('/admin/overview?'+params.toString()));}catch(error){state(error.message||'Impossible de charger le centre administrateur.',true);}
}
byId('period-form').addEventListener('submit',event=>{event.preventDefault();if(byId('period-from').value>byId('period-to').value){state('La date de début doit être antérieure ou égale à la date de fin.',true);return;}load();});
byId('reconciliation-refresh').addEventListener('click',()=>loadReconciliation(true));
byId('reconciliation-more').addEventListener('click',()=>loadReconciliation(false));

// Gestion opérationnelle des modules administrateur. Les mutations utilisent Api.request
// pour conserver l'authentification HttpOnly/Bearer, l'en-tête CSRF et les contrats communs.
const adminPatch = (path, body) => Api.request(path, { method: 'PATCH', body });
const managementLabels = {
  wave: 'Wave', paydunya: 'PayDunya',
  'abonnement.html': 'Abonnements',
  'assistant-ia.html': 'Assistant IA',
  'automatisations.html': 'Automatisations',
  'crm.html': 'CRM',
  'rapports.html': 'Rapports',
  'produits.html': 'Produits et services',
  'achats.html': 'Achats et stocks',
  'factures-recurrentes.html': 'Factures récurrentes',
  'paiements-professionnels.html': 'Paiements professionnels',
  'internationalisation.html': 'Préférences régionales',
  'support.html': 'Support',
  'aide.html': 'Centre d’aide',
  'groupe-entreprise.html': 'Groupe entreprise'
};
function setManagementStatus(message, error=false) {
 const el=byId('management-status'); if(!el)return;
 el.textContent=message; el.classList.toggle('is-error',error);
}
function renderManagementPayments(items) {
 byId('management-payments').innerHTML=(items||[]).map(item=>
  '<div class="admin-management-row"><div><strong>'+esc(managementLabels[item.provider]||item.provider)+'</strong><small>'+(item.enabled?'Configuration administrateur activée':'Configuration administrateur désactivée')+'</small></div><label class="admin-switch"><input type="checkbox" data-payment-provider="'+esc(item.provider)+'" '+(item.enabled?'checked':'')+'><span>Actif</span></label></div>'
 ).join('')||'<p class="admin-empty-cell">Aucun moyen répertorié.</p>';
}
function renderManagementPages(items) {
 byId('management-pages').innerHTML=(items||[]).map(item=>
  '<div class="admin-management-row"><strong>'+esc(managementLabels[item.page]||item.page)+'</strong><label class="admin-switch"><input type="checkbox" data-page-name="'+esc(item.page)+'" '+(item.visible?'checked':'')+'><span>Visible</span></label></div>'
 ).join('')||'<p class="admin-empty-cell">Aucune page administrable.</p>';
}
function renderManagementUsers(items) {
 byId('management-users').innerHTML=(items||[]).map(item=>{
  const blocked=Number(item.blocked)===1;
  const protectedAdmin=String(item.id)===String(Api.currentUser()?.id);
  return '<tr><td><strong>'+esc(item.nom||'Compte sans nom')+'</strong><small class="admin-user-meta">#'+esc(item.id)+' · '+esc(item.email)+'</small></td><td>'+esc(item.plan||'gratuit')+'</td><td><span class="admin-status-pill '+(blocked?'is-blocked':'is-active')+'">'+(blocked?'Bloqué':'Actif')+'</span></td><td>'+(protectedAdmin?'<span class="admin-footnote">Votre compte</span>':'<button type="button" class="admin-button admin-button-small '+(blocked?'admin-button-secondary':'admin-button-danger')+'" data-user-id="'+esc(item.id)+'" data-user-blocked="'+(blocked?'1':'0')+'">'+(blocked?'Débloquer':'Bloquer')+'</button>')+'</td></tr>';
 }).join('')||'<tr><td colspan="4" class="admin-empty-cell">Aucun utilisateur trouvé.</td></tr>';
}
function promotionStateLabel(status) {
 return status==='active'?'Active':status==='disabled'?'Désactivée':'Brouillon';
}
function renderManagementPromotions(items) {
 const rows=items||[];
 byId('management-promotions').innerHTML=rows.map(item=>{
  const discount=item.discount_type==='percent'?fmtCount(item.discount_value)+' %':fmtAmount(item.discount_value,item.currency);
  return '<tr><td><strong>'+esc(item.name)+'</strong><small class="admin-user-meta">#'+esc(item.id)+'</small></td><td>'+esc(discount)+'</td><td>'+fmtCount(item.code_count)+'</td><td>'+fmtCount(item.redemption_count)+'</td><td><span class="admin-status-pill '+(item.status==='active'?'is-active':'is-muted')+'">'+promotionStateLabel(item.status)+'</span></td><td><div class="admin-row-actions"><button type="button" class="admin-button admin-button-small admin-button-secondary" data-promo-codes="'+esc(item.id)+'">Codes</button><button type="button" class="admin-button admin-button-small" data-promo-status="'+esc(item.id)+'" data-next-status="'+(item.status==='active'?'disabled':'active')+'">'+(item.status==='active'?'Désactiver':'Activer')+'</button></div></td></tr>';
 }).join('')||'<tr><td colspan="6" class="admin-empty-cell">Aucune campagne créée.</td></tr>';
 const select=byId('management-code-promotion'),current=select.value;
 select.innerHTML='<option value="">Sélectionner une campagne</option>'+rows.map(item=>'<option value="'+esc(item.id)+'">'+esc(item.name)+' · '+promotionStateLabel(item.status)+'</option>').join('');
 if(rows.some(item=>String(item.id)===current))select.value=current;
}
async function loadManagementUsers() {
 const query=byId('management-user-query').value.trim();
 const params=new URLSearchParams({limit:'50',offset:'0'});
 if(query)params.set('q',query);
 const data=await Api.get('/admin/management/users?'+params.toString());
 renderManagementUsers(data.items);
}

// Supervision plateforme, phases 11–20. Les lectures sont indépendantes : une panne
// isolée n'empêche pas l'affichage des autres contrôles.
const opsText=(id,value)=>{const el=byId(id);if(el)el.textContent=String(value==null?'—':value);};
const opsDate=value=>{
 if(!value)return'—';
 const d=new Date(String(value).replace(' ','T')+(String(value).includes('Z')||/[+-]\d\d:\d\d$/.test(String(value))?'':'Z'));
 return Number.isNaN(d.getTime())?'—':new Intl.DateTimeFormat('fr-FR',{dateStyle:'short',timeStyle:'short'}).format(d);
};
const opsState=value=>{
 const map={up:'Opérationnel',down:'Indisponible',not_configured:'Non configuré',configured:'Configuré',
  unknown:'Non vérifié',stale_or_unreachable:'Absent ou ancien',operational:'Opérationnel',degraded:'Dégradé',
  true:'Oui',false:'Non'};
 return Object.prototype.hasOwnProperty.call(map,String(value))?map[String(value)]:String(value==null?'—':value);
};
async function opsRead(path){
 try{return {data:await Api.get(path),error:null};}
 catch(error){return {data:null,error:error.message||'Lecture impossible.'};}
}
function opsError(target,error){
 opsText(target,error||'Non disponible');
}
function opsSum(rows,key='total'){
 return (rows||[]).reduce((total,row)=>total+safe(row&&row[key]),0);
}
function renderOpsAudit(items){
 const target=byId('ops-audit-events');
 if(!target)return;
 target.innerHTML=(items||[]).map(item=>
  '<tr><td class="admin-numeric">'+esc(item.chain_sequence)+'</td><td>'+esc(opsDate(item.created_at))+'</td>'+
  '<td><strong>'+esc(item.event_type)+'</strong></td><td>'+esc(item.actor_kind)+(item.actor_user_id?' · #'+esc(item.actor_user_id):'')+'</td>'+
  '<td>'+esc(item.severity)+'</td><td>'+esc(item.outcome)+'</td></tr>'
 ).join('')||'<tr><td colspan="6" class="admin-empty-cell">Aucun événement de portée plateforme.</td></tr>';
}
function renderOpsSubscriptions(items){
 const target=byId('ops-subscriptions-table');
 if(!target)return;
 target.innerHTML=(items||[]).map(item=>
  '<tr><td>'+esc(item.plan)+'</td><td>'+esc(item.status)+'</td><td class="admin-numeric">'+fmtCount(item.total)+'</td>'+
  '<td class="admin-numeric">'+fmtCount(item.renewals_next_7_days)+'</td></tr>'
 ).join('')||'<tr><td colspan="4" class="admin-empty-cell">Aucun abonnement enregistré.</td></tr>';
}
function renderOpsAnalytics(registrations,trials){
 const allDays=new Set([...(registrations||[]).map(row=>row.day),...(trials||[]).map(row=>row.day)]);
 const target=byId('ops-analytics-table');
 if(!target)return;
 target.innerHTML=Array.from(allDays).sort().reverse().slice(0,14).map(day=>{
  const a=(registrations||[]).find(row=>row.day===day);
  const t=(trials||[]).find(row=>row.day===day);
  return '<tr><td>'+esc(day)+'</td><td class="admin-numeric">'+fmtCount(a&&a.total)+'</td><td class="admin-numeric">'+fmtCount(t&&t.total)+'</td></tr>';
 }).join('')||'<tr><td colspan="3" class="admin-empty-cell">Aucune activité sur les 30 derniers jours.</td></tr>';
}
function renderOpsDiagnostics(checks){
 const target=byId('ops-diagnostics');
 if(!target)return;
 const labels={database:'Base de données',redis:'Redis',smtp:'SMTP',offsite_backup:'Sauvegarde hors site'};
 target.innerHTML=(checks||[]).map(item=>
  '<div class="admin-management-row"><strong>'+esc(labels[item.name]||item.name)+'</strong><span class="admin-status-pill '+(item.status==='up'||item.status==='configured'?'is-active':item.status==='down'||item.status==='configuration_error'?'is-blocked':'is-muted')+'">'+esc(opsState(item.status))+'</span></div>'
 ).join('')||'<p class="admin-empty-cell">Aucun diagnostic disponible.</p>';
}
function fillPlatformNotice(notice){
 const n=notice||{};
 byId('notice-title').value=n.title||'';
 byId('notice-message').value=n.message||'';
 byId('notice-severity').value=['info','warning','maintenance'].includes(n.severity)?n.severity:'info';
 byId('notice-enabled').checked=n.enabled===true;
 const toLocal=value=>{
  if(!value)return'';
  const d=new Date(String(value).replace(' ','T')+(String(value).includes('Z')||/[+-]\d\d:\d\d$/.test(String(value))?'':'Z'));
  if(Number.isNaN(d.getTime()))return'';
  return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
 };
 byId('notice-starts').value=toLocal(n.starts_at);
 byId('notice-ends').value=toLocal(n.ends_at);
}

function renderOpsGoLive(data){
 const labels={ready:'Prêt sous réserve des validations externes',needs_review:'Revue nécessaire',blocked:'Lancement bloqué'};
 const badge=byId('ops-go-live-status');
 badge.textContent=labels[data.overall]||'État non déterminé';
 badge.classList.toggle('is-active',data.overall==='ready');
 badge.classList.toggle('is-blocked',data.overall==='blocked');
 badge.classList.toggle('is-warning',data.overall==='needs_review');
 badge.classList.toggle('is-muted',!['ready','blocked','needs_review'].includes(data.overall));
 opsText('ops-go-live-blockers',fmtCount(data.blockers));
 opsText('ops-go-live-warnings',fmtCount(data.warnings));
 opsText('ops-go-live-manual',fmtCount(data.manual));
 const statusLabels={pass:'Conforme',warning:'À vérifier',blocker:'Bloquant',manual:'Validation manuelle'};
 const classNames={pass:'is-active',warning:'is-warning',blocker:'is-blocked',manual:'is-muted'};
 const checks=Array.isArray(data.checks)?data.checks:[];
 byId('ops-go-live-checks').innerHTML=checks.map(check=>
  '<div class="admin-readiness-row"><div><strong>'+esc(check.label)+'</strong><small>'+esc(check.detail||'')+'</small>'+(check.action?'<small class="admin-readiness-action">'+esc(check.action)+'</small>':'')+'</div><span class="admin-status-pill '+(classNames[check.status]||'is-muted')+'">'+(statusLabels[check.status]||'Inconnu')+'</span></div>'
 ).join('')||'<p class="admin-empty-cell">Aucun contrôle disponible.</p>';
 opsText('ops-go-live-note',(data.note||'')+' Contrôle effectué le '+opsDate(data.checked_at)+'.');
}

async function loadManagementOperations(){
 opsText('ops-status','Actualisation de la supervision…');
 const endpoints=[
  ['security', '/admin/management/security-summary'],
  ['health', '/admin/management/system-health'],
  ['backup', '/admin/management/backup-status'],
  ['email', '/admin/management/email-status'],
  ['subscriptions', '/admin/management/subscription-overview'],
  ['analytics', '/admin/management/analytics'],
  ['audit', '/admin/management/audit-events?limit=10'],
  ['notice', '/admin/management/platform-notice'],
  ['diagnostics', '/admin/management/diagnostics'],
  ['goLive', '/admin/management/go-live-readiness']
 ];
 const values=await Promise.all(endpoints.map(async([key,path])=>[key,await opsRead(path)]));
 const result=Object.fromEntries(values);
 const security=result.security.data;
 if(security){
  opsText('ops-security-active',fmtCount(security.active));
  opsText('ops-security-critical',fmtCount(security.critical)+' critiques · '+fmtCount(security.high)+' élevées');
  opsText('ops-security-tenants',fmtCount(security.affected_tenants));
 }else{
  ['ops-security-active','ops-security-critical','ops-security-tenants'].forEach(id=>opsError(id,result.security.error));
 }
 const health=result.health.data;
 if(health){
  opsText('ops-system-status',opsState(health.status));
  opsText('ops-system-checked','Contrôlé le '+opsDate(health.checked_at));
  opsText('ops-db-status',opsState(health.database));
  opsText('ops-redis-status',opsState(health.redis));
  opsText('ops-pdf-status',opsState(health.pdf_worker));
  opsText('ops-uptime',fmtCount(Math.floor(safe(health.uptime_seconds)/3600))+' h');
  opsText('ops-memory',fmtCount(Math.round(safe(health.memory&&health.memory.rss_bytes)/1048576))+' Mio (RSS)');
 }else{
  ['ops-system-status','ops-system-checked','ops-db-status','ops-redis-status','ops-pdf-status','ops-uptime','ops-memory'].forEach(id=>opsError(id,result.health.error));
 }
 const backup=result.backup.data;
 if(backup){
  const local=backup.local||{},latest=local.latest||null,offsite=backup.offsite||{};
  opsText('ops-backup-count',fmtCount(local.archive_count)+' archive(s)');
  opsText('ops-backup-latest',latest?fmtCount(Math.round(safe(latest.age_hours)*10)/10)+' h':'Aucune archive locale détectée');
  opsText('ops-backup-local',local.enabled?'Activées':'Désactivées');
  opsText('ops-backup-time',latest?opsDate(latest.modified_at):'—');
  opsText('ops-backup-encrypted',latest?(latest.encrypted?'Oui':'Non'):'—');
  opsText('ops-backup-offsite',offsite.enabled?(offsite.configuration_valid?'Configuration présente':'Configuration invalide'):'Non configuré');
  opsText('ops-backup-remote-check',offsite.verification==='not_checked'?'Non vérifiée':'Vérifiée');
 }else{
  ['ops-backup-count','ops-backup-latest','ops-backup-local','ops-backup-time','ops-backup-encrypted','ops-backup-offsite','ops-backup-remote-check'].forEach(id=>opsError(id,result.backup.error));
 }
 const email=result.email.data;
 if(email)opsText('ops-email-status',email.configured?'SMTP configuré':'SMTP non configuré');
 else opsError('ops-email-status',result.email.error);
 const subscriptions=result.subscriptions.data;
 if(subscriptions){
  opsText('ops-active-prices',fmtCount(subscriptions.active_public_prices));
  opsText('ops-subscription-total',fmtCount(opsSum(subscriptions.subscriptions)));
  opsText('ops-mandate-total',fmtCount(opsSum(subscriptions.mandates)));
  opsText('ops-attempt-total',fmtCount(opsSum(subscriptions.payment_attempts)));
  renderOpsSubscriptions(subscriptions.subscriptions);
 }else{
  ['ops-active-prices','ops-subscription-total','ops-mandate-total','ops-attempt-total'].forEach(id=>opsError(id,result.subscriptions.error));
  renderOpsSubscriptions([]);
 }
 const analytics=result.analytics.data;
 if(analytics){
  opsText('ops-registration-total',fmtCount(opsSum(analytics.registrations)));
  opsText('ops-trial-start-total',fmtCount(opsSum(analytics.trial_starts)));
  opsText('ops-trials-active',fmtCount(analytics.summary&&analytics.summary.active_trials));
  opsText('ops-trials-expired',fmtCount(analytics.summary&&analytics.summary.expired_trials));
  renderOpsAnalytics(analytics.registrations,analytics.trial_starts);
 }else{
  ['ops-registration-total','ops-trial-start-total','ops-trials-active','ops-trials-expired'].forEach(id=>opsError(id,result.analytics.error));
  renderOpsAnalytics([],[]);
 }
 if(result.audit.data)renderOpsAudit(result.audit.data.items);
 else renderOpsAudit([]);
 if(result.notice.data)fillPlatformNotice(result.notice.data.notice);
 else opsError('notice-message-status',result.notice.error);
 if(result.diagnostics.data)renderOpsDiagnostics(result.diagnostics.data.checks);
 else opsError('ops-diagnostics',result.diagnostics.error);
 if(result.goLive.data)renderOpsGoLive(result.goLive.data);
 else opsError('ops-go-live-checks',result.goLive.error);
 opsText('ops-status','Supervision actualisée. Les vérifications distantes de sauvegarde et les tests de livraison email restent non exécutés.');
}
async function verifyPlatformAudit(){
 opsText('ops-audit-integrity','Vérification…');
 try{
  const result=await Api.get('/admin/management/audit-events/integrity');
  const badge=byId('ops-audit-integrity');
  badge.textContent=result.valid?'Intégrité valide':'Écart détecté';
  badge.classList.toggle('is-active',result.valid===true);
  badge.classList.toggle('is-blocked',result.valid!==true);
  badge.classList.toggle('is-muted',false);
  opsText('ops-audit-checked',fmtCount(result.checked)+' événement(s) vérifié(s) · '+(result.reason||'aucune anomalie'));
 }catch(error){
  const badge=byId('ops-audit-integrity');
  badge.textContent='Non vérifiable';badge.classList.remove('is-active');badge.classList.add('is-blocked');
  opsText('ops-audit-checked',error.message||'Vérification impossible');
 }
}
byId('ops-refresh').addEventListener('click',()=>loadManagementOperations());
byId('ops-audit-verify').addEventListener('click',()=>verifyPlatformAudit());
byId('ops-audit-export').addEventListener('click',async()=>{
 try{await Api.download('/admin/management/audit-events/export.csv',{filename:'sunupilot-audit-plateforme.csv',cache:'no-store'});opsText('ops-status','Export du journal plateforme généré.');}
 catch(error){opsText('ops-status',error.message||'Export du journal impossible.');}
});
byId('ops-promotions-export').addEventListener('click',async()=>{
 try{await Api.download('/admin/management/promotions/export.csv',{filename:'sunupilot-promotions.csv',cache:'no-store'});opsText('ops-status','Export des campagnes généré.');}
 catch(error){opsText('ops-status',error.message||'Export des campagnes impossible.');}
});
byId('management-platform-notice-form').addEventListener('submit',async event=>{
 event.preventDefault();
 const title=byId('notice-title').value.trim(),message=byId('notice-message').value.trim();
 const dateToIso=value=>value?new Date(value).toISOString():null;
 const status=byId('notice-message-status');
 status.textContent='Enregistrement…';
 try{
  const result=await Api.put('/admin/management/platform-notice',{
   title,message,severity:byId('notice-severity').value,
   enabled:byId('notice-enabled').checked,
   starts_at:dateToIso(byId('notice-starts').value),
   ends_at:dateToIso(byId('notice-ends').value)
  });
  status.textContent=result.notice&&result.notice.enabled?'Annonce publiée ou programmée.':'Annonce enregistrée et désactivée.';
  await loadManagementOperations();
 }catch(error){status.textContent=error.message||'Enregistrement de l’annonce impossible.';}
});


async function loadManagement() {
 try {
  const [overview,payments,pages,promotions]=await Promise.all([
   Api.get('/admin/management/overview'),
   Api.get('/admin/management/payment-methods'),
   Api.get('/admin/management/pages'),
   Api.get('/admin/management/promotions')
  ]);
  const u=overview.users||{},p=overview.promotions||{},c=overview.codes||{};
  byId('manage-users-total').textContent=fmtCount(u.total);
  byId('manage-users-detail').textContent=fmtCount(u.active)+' actifs · '+fmtCount(u.blocked)+' bloqués';
  byId('manage-promos-active').textContent=fmtCount(p.active);
  byId('manage-promos-total').textContent=fmtCount(p.total)+' campagnes';
  byId('manage-codes-active').textContent=fmtCount(c.active);
  byId('manage-codes-total').textContent=fmtCount(c.total)+' codes';
  byId('manage-discounts').textContent=(overview.discounts_by_currency||[]).map(row=>fmtAmount(row.discount_total,row.currency)).join(' · ')||'0 FCFA';
  renderManagementPayments(payments.items);
  renderManagementPages(pages.items);
  renderManagementPromotions(promotions.items);
  await loadManagementUsers();
  await loadManagementOperations();
  setManagementStatus('Paramètres et campagnes chargés. Les opérations financières restent soumises aux contrôles de disponibilité.');
 } catch(error) { setManagementStatus(error.message||'Chargement de la gestion impossible.',true); }
}
async function loadManagementCodes(promotionId) {
 const data=await Api.get('/admin/management/promotions/'+encodeURIComponent(promotionId)+'/codes');
 byId('management-codes').innerHTML=(data.items||[]).map(item=>{
  const enabled=item.status==='active';
  return '<tr><td><code>'+esc(item.code)+'</code>'+(item.reserved_user_id?'<small class="admin-user-meta">Réservé à #'+esc(item.reserved_user_id)+'</small>':'')+'</td><td>'+fmtCount(item.redemption_count)+'</td><td>'+promotionStateLabel(item.status)+'</td><td><button type="button" class="admin-button admin-button-small '+(enabled?'admin-button-danger':'admin-button-secondary')+'" data-code-id="'+esc(item.id)+'" data-code-enabled="'+(enabled?'1':'0')+'">'+(enabled?'Désactiver':'Activer')+'</button></td></tr>';
 }).join('')||'<tr><td colspan="4" class="admin-empty-cell">Aucun code pour cette campagne.</td></tr>';
}
byId('management-refresh').addEventListener('click',()=>loadManagement());
byId('management-user-search').addEventListener('submit',event=>{event.preventDefault();loadManagementUsers().catch(error=>setManagementStatus(error.message,true));});
byId('management-promotion-form').addEventListener('submit',async event=>{
 event.preventDefault();
 const form=event.currentTarget,values=new FormData(form);
 const body={
  name:values.get('name'),description:values.get('description'),discount_type:values.get('discount_type'),
  discount_value:Number(values.get('discount_value')),minimum_amount:Number(values.get('minimum_amount')||0),
  maximum_discount:values.get('maximum_discount')||null,target_plan:values.get('target_plan')||null,
  max_uses:values.get('max_uses')||null,per_user_limit:Number(values.get('per_user_limit')||1),
  starts_at:values.get('starts_at')?new Date(values.get('starts_at')).toISOString():null,
  ends_at:values.get('ends_at')?new Date(values.get('ends_at')).toISOString():null,
  new_users_only:values.get('new_users_only')==='on',status:values.get('status')
 };
 const msg=byId('management-promotion-message');
 try {
  await Api.post('/admin/management/promotions',body);
  msg.textContent='Promotion créée. Vous pouvez maintenant générer ses codes.';
  form.reset();form.elements.per_user_limit.value='1';form.elements.minimum_amount.value='0';
  await loadManagement();
 } catch(error) { msg.textContent=error.message||'Création impossible.'; }
});
byId('management-code-form').addEventListener('submit',async event=>{
 event.preventDefault();
 const values=new FormData(event.currentTarget);
 const promotionId=values.get('promotion_id');
 const body={count:Number(values.get('count')),max_uses:Number(values.get('max_uses')||1),prefix:values.get('prefix')||'',code:values.get('code')||null,reserved_user_id:values.get('reserved_user_id')||null};
 const msg=byId('management-code-message');
 try {
  const result=await Api.post('/admin/management/promotions/'+encodeURIComponent(promotionId)+'/codes',body);
  const box=byId('management-generated-codes');
  box.hidden=false;box.innerHTML='<strong>Codes générés (à copier maintenant)</strong><div>'+result.codes.map(code=>'<code>'+esc(code)+'</code>').join(' ')+'</div>';
  msg.textContent=result.codes.length+' code(s) créé(s).';
  await loadManagement();await loadManagementCodes(promotionId);
 } catch(error) { msg.textContent=error.message||'Génération impossible.'; }
});
document.addEventListener('change',async event=>{
 const target=event.target;
 if(target.matches('[data-payment-provider]')) {
  const provider=target.dataset.paymentProvider;
  try { await adminPatch('/admin/management/payment-methods/'+encodeURIComponent(provider),{enabled:target.checked});setManagementStatus('Configuration '+provider+' enregistrée. Le checkout reste indisponible.'); }
  catch(error) { target.checked=!target.checked;setManagementStatus(error.message||'Modification impossible.',true); }
 }
 if(target.matches('[data-page-name]')) {
  const page=target.dataset.pageName;
  try { await adminPatch('/admin/management/pages/'+encodeURIComponent(page),{visible:target.checked});setManagementStatus('Visibilité de la page mise à jour.'); }
  catch(error) { target.checked=!target.checked;setManagementStatus(error.message||'Modification impossible.',true); }
 }
});
document.addEventListener('click',async event=>{
 const userButton=event.target.closest('[data-user-id]');
 if(userButton) {
  const wasBlocked=userButton.dataset.userBlocked==='1';
  const reason=wasBlocked?'':window.prompt('Motif obligatoire du blocage (au moins 5 caractères) :');
  if(!wasBlocked && (!reason || reason.trim().length<5))return;
  if(!window.confirm(wasBlocked?'Confirmer le déblocage de cet utilisateur ?':'Confirmer le blocage de cet utilisateur ?'))return;
  try { await adminPatch('/admin/management/users/'+encodeURIComponent(userButton.dataset.userId)+'/block',{blocked:!wasBlocked,reason:reason||null});await loadManagement(); }
  catch(error) { setManagementStatus(error.message||'Action impossible.',true); }
  return;
 }
 const promoButton=event.target.closest('[data-promo-status]');
 if(promoButton) {
  const id=promoButton.dataset.promoStatus,nextStatus=promoButton.dataset.nextStatus;
  if(!window.confirm((nextStatus==='active'?'Activer':'Désactiver')+' cette promotion ?'))return;
  try { await adminPatch('/admin/management/promotions/'+encodeURIComponent(id),{status:nextStatus});await loadManagement(); }
  catch(error) { setManagementStatus(error.message||'Modification impossible.',true); }
  return;
 }
 const codesButton=event.target.closest('[data-promo-codes]');
 if(codesButton) {
  byId('management-code-promotion').value=codesButton.dataset.promoCodes;
  try { await loadManagementCodes(codesButton.dataset.promoCodes); }
  catch(error) { setManagementStatus(error.message||'Chargement des codes impossible.',true); }
  return;
 }
 const codeButton=event.target.closest('[data-code-id]');
 if(codeButton) {
  const enabled=codeButton.dataset.codeEnabled!=='1';
  if(!window.confirm((enabled?'Réactiver':'Désactiver')+' ce code promo ?'))return;
  try { await adminPatch('/admin/management/codes/'+encodeURIComponent(codeButton.dataset.codeId),{enabled});await loadManagement();const id=byId('management-code-promotion').value;if(id)await loadManagementCodes(id); }
  catch(error) { setManagementStatus(error.message||'Modification impossible.',true); }
 }
});

// Navigation par onglets (sections principales et sous-sections). Chaque onglet
// pilote le panneau désigné par son attribut aria-controls, sans changer les IDs
// ni les gestionnaires métier attachés aux boutons et formulaires.
function resizeVisibleCharts(){
 charts.forEach(chart=>{
  try{
   if(!chart||typeof chart.resize!=='function')return;
   const canvas=chart.canvas||(chart.ctx&&chart.ctx.canvas);
   if(canvas&&canvas.offsetParent!==null)chart.resize();
  }catch(_){/* le redimensionnement ne doit jamais bloquer la navigation */}
 });
}
function activateAdminTab(tab,focus){
 const list=tab.closest('[data-admin-tabs]');
 if(!list)return;
 const tabs=Array.from(list.querySelectorAll('[role="tab"][data-admin-tab]'));
 tabs.forEach(item=>{
  const selected=item===tab;
  item.setAttribute('aria-selected',selected?'true':'false');
  item.tabIndex=selected?0:-1;
  const panel=byId(item.getAttribute('aria-controls'));
  if(panel)panel.hidden=!selected;
 });
 if(focus)tab.focus();
 resizeVisibleCharts();
}
document.querySelectorAll('[data-admin-tabs]').forEach(list=>{
 const tabs=Array.from(list.querySelectorAll('[role="tab"][data-admin-tab]'));
 list.addEventListener('click',event=>{
  const tab=event.target.closest('[role="tab"][data-admin-tab]');
  if(tab&&list.contains(tab))activateAdminTab(tab,false);
 });
 list.addEventListener('keydown',event=>{
  const tab=event.target.closest('[role="tab"][data-admin-tab]');
  if(!tab||!list.contains(tab))return;
  const index=tabs.indexOf(tab);
  let next=null;
  if(event.key==='ArrowRight'||event.key==='ArrowDown')next=tabs[(index+1)%tabs.length];
  else if(event.key==='ArrowLeft'||event.key==='ArrowUp')next=tabs[(index-1+tabs.length)%tabs.length];
  else if(event.key==='Home')next=tabs[0];
  else if(event.key==='End')next=tabs[tabs.length-1];
  else return;
  event.preventDefault();
  if(next)activateAdminTab(next,true);
 });
});

requireAuthPage();
if(!Api.utiliseBearer() || Api.token()){initializeDates();load();}
})();
