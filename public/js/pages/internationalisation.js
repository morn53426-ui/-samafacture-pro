requireAuthPage();renderSidebar('internationalisation');
const $=id=>document.getElementById(id);
let options={};
function fillSelect(id,values,labels={}){
  $(id).innerHTML=(values||[]).map(v=>'<option value="'+escapeHtml(v)+'">'+escapeHtml(labels[v]||v)+'</option>').join('');
}
function refreshCountryLabels(){
  const selected=$('pays_code').value;
  const language=$('langue').value==='en'?'en':'fr';
  let labels={};
  try {
    const names=new Intl.DisplayNames([language],{type:'region'});
    labels=Object.fromEntries((options.pays||[]).map(code=>[code,names.of(code)||code]));
  } catch (_) {
    labels=Object.fromEntries((options.pays||[]).map(code=>[code,code]));
  }
  fillSelect('pays_code',options.pays||[],labels);
  if ((options.pays||[]).includes(selected)) $('pays_code').value=selected;
}
function refreshPreview(){
  const locale=$('langue').value==='en'?'en-US':'fr-FR';
  const currency=$('devise').value||'FCFA';
  const format=$('format_date').value||'dd/MM/yyyy';
  const timeZone=$('fuseau_horaire').value||'UTC';
  const sample=new Date(Date.UTC(2026,10,12,12,0,0));
  const options={year:'numeric',month:'2-digit',day:'2-digit',timeZone};
  const dateLocale=format==='yyyy-MM-dd'?'en-CA':format==='MM/dd/yyyy'?'en-US':'en-GB';
  $('sample-date').textContent=new Intl.DateTimeFormat(dateLocale,options).format(sample);
  $('sample-money').textContent=(1250000).toLocaleString(locale,{maximumFractionDigits:2})+' '+currency;
}
async function load(){
  const data=await Api.get('/pro/localization');
  options=data.options||{};
  const p=data.parametres||{};
  fillSelect('pays_code',options.pays||[]);
  fillSelect('devise',options.devises||[]);
  fillSelect('fuseau_horaire',options.fuseaux||[]);
  fillSelect('format_date',options.formats_date||[]);
  fillSelect('regime_fiscal',options.regimes_fiscaux||[],{standard:'Standard',simplifie:'Régime simplifié',franchise:'Franchise',autre:'Autre'});
  Object.keys(p).forEach(key=>{if($(key))$(key).value=p[key];});
  refreshCountryLabels();
  refreshPreview();
}
$('langue').addEventListener('change',()=>{refreshCountryLabels();refreshPreview();});
['devise','format_date','fuseau_horaire'].forEach(id=>$(id).addEventListener('change',refreshPreview));
$('save-localization').addEventListener('click',async()=>{
  const button=$('save-localization');button.disabled=true;
  try{
    const payload={pays_code:$('pays_code').value,langue:$('langue').value,devise:$('devise').value,fuseau_horaire:$('fuseau_horaire').value,format_date:$('format_date').value,regime_fiscal:$('regime_fiscal').value};
    const data=await Api.put('/pro/localization',payload);
    const user=Api.currentUser()||{};
    Object.assign(user,payload,{locale:data.parametres.locale});
    localStorage.setItem('sf_user',JSON.stringify(user));
    $('localization-status').innerHTML='<p class="success-box">Paramètres enregistrés. La devise des prochains documents et les formats de l’interface ont été actualisés.</p>';
    refreshPreview();
  }catch(err){$('localization-status').innerHTML='<p class="error-box">'+escapeHtml(err.message)+'</p>';}
  finally{button.disabled=false;}
});
load().catch(err=>showFatalError(err.message));
