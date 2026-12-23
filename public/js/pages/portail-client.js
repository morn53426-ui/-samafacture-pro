const token = new URLSearchParams(location.hash.slice(1)).get('token') || '';
const root = document.getElementById('portal-content');
const safe = value => String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const money = (value,currency,locale) => {
  try { return new Intl.NumberFormat(locale || 'fr-FR',{style:'currency',currency:currency==='FCFA'?'XOF':(currency||'XOF'),maximumFractionDigits:0}).format(Number(value)||0); }
  catch (_) { return (Number(value)||0).toLocaleString('fr-FR')+' '+(currency||'FCFA'); }
};
const date = value => value ? new Date(String(value).slice(0,10)+'T12:00:00').toLocaleDateString('fr-FR') : '—';
function render(data){
  const company=data.entreprise||{},client=data.client||{},summary=data.resume||{};
  document.title='Espace client — '+(company.nom||'Sunupilot');
  document.getElementById('company-name').textContent=company.nom||'Sunupilot';
  if(company.logo && /^data:image\/(png|jpe?g|webp|svg\+xml);base64,|^https:\/\//i.test(company.logo)) document.getElementById('company-logo').src=company.logo;
  const docs=(data.documents||[]);
  root.innerHTML='<section class="portal-hero"><h1>Bonjour '+safe(client.nom||'')+'</h1><p>Consultez ici vos factures, devis, échéances et décisions commerciales.</p></section>'+
    '<section class="portal-kpis"><article class="portal-kpi"><span class="portal-meta">Factures et documents</span><strong>'+Number(summary.nb_factures||0)+'</strong></article>'+
    '<article class="portal-kpi"><span class="portal-meta">Devis disponibles</span><strong>'+Number(summary.nb_devis||0)+'</strong></article>'+
    '<article class="portal-kpi"><span class="portal-meta">Solde restant dû</span><strong>'+money(summary.solde_du,company.devise,company.locale)+'</strong></article></section>'+
    '<section><div class="page-header"><div><h2>Mes documents</h2><p>Les informations sont mises à jour par votre entreprise.</p></div></div>'+
    (docs.length?docs.map(doc=>{
      const isQuote=doc.type==='devis', decision=doc.portail_decision;
      const state=decision==='accepte'?'Devis accepté':decision==='refuse'?'Devis refusé':doc.statut==='annulee'?'Annulée':doc.etat_reglement==='soldee_par_avoir'?'Soldée par avoir':doc.etat_reglement==='credit_client'?'Crédit en faveur du client':doc.etat_reglement==='soldee'&&Number(doc.montant_avoirs_valides||0)>0?'Soldée avec avoir':doc.etat_reglement==='soldee'?'Payée':doc.statut==='en_retard'?'En retard':doc.etat_reglement==='partiellement_reglee'?'Paiement partiel':doc.statut==='payee'?'Payée':isQuote?'En attente de votre réponse':'En attente de règlement';
      const lines=(doc.lignes||[]).map(line=>'<tr><td>'+safe(line.designation)+'</td><td>'+Number(line.quantite)+'</td><td>'+money(line.total_ligne,doc.devise,company.locale)+'</td></tr>').join('');
      const actions=isQuote&&!decision&&doc.statut==='en_attente'?'<div class="portal-actions"><button class="btn btn-primary" type="button" data-decision="accepte" data-id="'+Number(doc.id)+'">Accepter le devis</button><button class="btn btn-outline" type="button" data-decision="refuse" data-id="'+Number(doc.id)+'">Refuser</button></div>':
        (isQuote?'<p class="portal-meta">Votre décision : '+safe(state)+'</p>':'');
      return '<article class="portal-doc"><div class="portal-doc-head"><div><h3>'+safe(isQuote?'Devis ':'Facture ')+safe(doc.numero)+'</h3><div class="portal-meta">Émis le '+date(doc.date_emission)+(isQuote?' · Valide jusqu’au '+date(doc.date_validite):' · Échéance '+date(doc.date_echeance))+'</div></div><div><span class="portal-pill">'+safe(state)+'</span><h3 style="text-align:right;margin-top:8px">'+money(doc.total,doc.devise,company.locale)+'</h3></div></div>'+
        '<div class="portal-meta">Encaissé : '+money(doc.montant_paye,doc.devise,company.locale)+' · Avoirs validés : '+money(doc.montant_avoirs_valides||0,doc.devise,company.locale)+' · Solde dû : '+money(doc.solde,doc.devise,company.locale)+'</div>'+
        (Number(doc.solde_crediteur_client||0)>0?'<div class="portal-meta">Crédit en votre faveur : '+money(doc.solde_crediteur_client,doc.devise,company.locale)+'</div>':'')+
        '<details style="margin-top:12px"><summary>Détail des lignes</summary><table class="portal-lines"><thead><tr><th>Désignation</th><th>Qté</th><th>Total</th></tr></thead><tbody>'+lines+'</tbody></table></details>'+actions+'</article>';
    }).join(''):'<article class="portal-doc"><p>Aucun document n’est encore disponible.</p></article>')+'</section>'+
    '<section class="portal-doc"><h3>Besoin d’aide ?</h3><p class="portal-meta">Contactez directement '+safe(company.nom||'votre entreprise')+(company.telephone?' au '+safe(company.telephone):'')+(company.email?' ou par email : '+safe(company.email):'')+'.</p></section>';
  root.querySelectorAll('[data-decision]').forEach(button=>button.addEventListener('click',()=>decide(button.dataset.id,button.dataset.decision,button)));
}
async function decide(id,decision,button){
  const labels={accepte:'Confirmez-vous l’acceptation de ce devis ?',refuse:'Confirmez-vous le refus de ce devis ?'};
  if(!window.confirm(labels[decision])) return;
  button.disabled=true;
  try{
    const response=await fetch(sunupilotApiUrl('portal/quotes/'+encodeURIComponent(id)+'/decision'),{
      method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json','X-SF-Portal-Token':token},
      body:JSON.stringify({decision})
    });
    const result=await response.json();
    if(!response.ok) throw new Error(result.error||'Impossible d’enregistrer votre réponse.');
    await load();
  }catch(err){window.alert(err.message);button.disabled=false;}
}
async function load(){
  if(!/^[a-f0-9]{64}$/i.test(token)){root.innerHTML='<section class="portal-error"><h2>Lien invalide</h2><p>Demandez à votre entreprise de vous envoyer un nouveau lien personnel.</p></section>';return;}
  try{
    const response=await fetch(sunupilotApiUrl('portal/'),{headers:{Accept:'application/json','X-SF-Portal-Token':token},cache:'no-store'});
    const data=await response.json();
    if(!response.ok) throw new Error(data.error||'Votre espace est indisponible.');
    render(data);
  }catch(err){root.innerHTML='<section class="portal-error"><h2>Accès indisponible</h2><p>'+safe(err.message)+'</p><p>Contactez directement votre entreprise pour demander un nouveau lien sécurisé.</p></section>';}
}
load();
