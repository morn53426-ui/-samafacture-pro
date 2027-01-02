requireAuthPage(); renderSidebar('achats');
const $=id=>document.getElementById(id);
let suppliers=[],products=[],warehouses=[],purchaseLines=[],activeReceipt=null;
const fmt=n=>formatMontant(Number(n)||0);
let activePermissions=[];
function can(permission){
  const implied={'purchasing.read':'purchasing.write','inventory.read':'inventory.write','products.read':'products.write'};
  return activePermissions.includes('*')||activePermissions.includes(permission)||
    Boolean(implied[permission]&&activePermissions.includes(implied[permission]));
}
function applyBuyingPermissions(){
  const setHidden=(id,hidden)=>{const node=$(id);if(node)node.hidden=!!hidden;};
  const purchasing=can('purchasing.read');
  const inventory=can('inventory.read');
  const allowed=purchasing||inventory;
  setHidden('buying-access-denied',allowed);
  setHidden('refresh-buying',!allowed);
  setHidden('buying-suppliers',!purchasing);
  setHidden('buying-orders',!purchasing);
  setHidden('purchase-orders',!purchasing);
  setHidden('buying-receipts',!purchasing||!inventory);
  setHidden('buying-warehouses',!inventory);
  setHidden('buying-adjustments',!can('inventory.write')||!can('products.read'));
  setHidden('buying-inventory',!inventory);
  setHidden('buying-movements',!inventory);
  setHidden('supplier-form',!can('purchasing.write'));
  setHidden('purchase-form',!can('purchasing.write'));
  setHidden('add-purchase-line',!can('purchasing.write'));
  setHidden('warehouse-form',!can('inventory.write'));
  setHidden('adjustment-form',!can('inventory.write'));
  setHidden('transfer-form',!can('inventory.write'));
  document.querySelectorAll('.workspace-section-nav a').forEach(link=>{
    const target=link.getAttribute('href');
    if(target==='#buying-suppliers'||target==='#buying-orders')link.hidden=!purchasing;
    if(target==='#buying-receipts')link.hidden=!purchasing||!inventory;
    if(target==='#buying-warehouses'||target==='#buying-inventory'||target==='#buying-movements')link.hidden=!inventory;
    if(target==='#buying-adjustments')link.hidden=!can('inventory.write');
  });
}

const opt=(value,label)=>'<option value="'+value+'">'+escapeHtml(label)+'</option>';
function productOptions(){return '<option value="">Saisie libre</option>'+products.map(p=>opt(p.id,p.nom+' · '+(p.reference||'sans réf.'))).join('');}
function warehouseOptions(){return warehouses.map(w=>opt(w.id,w.code+' · '+w.nom)).join('');}
function addPurchaseLine(initial={}){
  const id=crypto.randomUUID();
  purchaseLines.push({id,productId:initial.productId||'',designation:initial.designation||'',qty:initial.qty||1,price:initial.price||0,tax:initial.tax||0});
  renderPurchaseLines();
}
function renderPurchaseLines(){
  $('purchase-lines').innerHTML=purchaseLines.map(line=>'<tr data-line="'+line.id+'"><td><select class="purchase-product">'+productOptions()+'</select></td><td><input class="purchase-designation" maxlength="255" value="'+escapeHtml(line.designation)+'" placeholder="Désignation"></td><td><input class="purchase-qty" type="number" min="0.001" step="0.001" value="'+line.qty+'"></td><td><input class="purchase-price" type="number" min="0" step="0.01" value="'+line.price+'"></td><td><input class="purchase-tax" type="number" min="0" max="100" step="0.01" value="'+line.tax+'"></td><td class="purchase-row-total">'+fmt(Number(line.qty)*Number(line.price)*(1+Number(line.tax)/100))+'</td><td><button type="button" class="btn btn-sm btn-outline remove-purchase-line">×</button></td></tr>').join('');
  purchaseLines.forEach(line=>{
    const row=$('purchase-lines').querySelector('[data-line="'+line.id+'"]');
    row.querySelector('.purchase-product').value=line.productId;
    row.querySelector('.purchase-product').addEventListener('change',e=>{
      const p=products.find(x=>Number(x.id)===Number(e.target.value));
      line.productId=e.target.value;
      if(p){line.designation=p.nom;line.price=Number(p.prix_achat||0);line.tax=Number(p.tva||0);}
      renderPurchaseLines();
    });
    ['designation','qty','price','tax'].forEach(key=>{
      const el=row.querySelector('.purchase-'+(key==='designation'?'designation':key==='qty'?'qty':key==='price'?'price':'tax'));
      el.addEventListener('input',e=>{line[key]=key==='designation'?e.target.value:Number(e.target.value);updatePurchaseTotals();});
    });
    row.querySelector('.remove-purchase-line').addEventListener('click',()=>{purchaseLines=purchaseLines.filter(x=>x.id!==line.id);renderPurchaseLines();});
  });
  updatePurchaseTotals();
}
function updatePurchaseTotals(){
  let total=0;
  purchaseLines.forEach(line=>{const ht=Number(line.qty||0)*Number(line.price||0);total+=ht*(1+Number(line.tax||0)/100);});
  $('purchase-total').textContent='Total TTC : '+fmt(total);
  $('purchase-lines').querySelectorAll('tr').forEach(row=>{
    const line=purchaseLines.find(x=>x.id===row.dataset.line);
    if(line) row.querySelector('.purchase-row-total').textContent=fmt(Number(line.qty)*Number(line.price)*(1+Number(line.tax)/100));
  });
}
async function loadAll(){
  // Les droits du tenant sont déterminés avant toute lecture des données métier.
  activePermissions=[];
  applyBuyingPermissions();
  const companies=await Api.get('/pro/team/companies');
  activePermissions=Array.isArray(companies.permissions)?companies.permissions:[];
  applyBuyingPermissions();
  if(!can('purchasing.read')&&!can('inventory.read'))return;
  const getIfAllowed=(permission,path,empty)=>can(permission)?Api.get(path):Promise.resolve(empty);
  const results=await Promise.all([
    getIfAllowed('purchasing.read','/pro/suppliers',{fournisseurs:[]}),
    getIfAllowed('products.read','/produits',{produits:[]}),
    getIfAllowed('inventory.read','/pro/warehouses',{entrepots:[]}),
    getIfAllowed('purchasing.read','/pro/purchase-orders',{commandes:[]}),
    getIfAllowed('inventory.read','/pro/inventory/stock',{stocks:[]}),
    getIfAllowed('inventory.read','/pro/inventory/movements',{mouvements:[]}),
    getIfAllowed('inventory.read','/pro/inventory/valuation',{valeur_totale:0,valorisation:[]})
  ]);
  suppliers=results[0].fournisseurs||[];
  products=(results[1].produits||[]).filter(p=>p.type_catalogue!=='service').filter(p=>!p.offline_pending);
  warehouses=results[2].entrepots||[];
  const orders=results[3].commandes||[];
  const stocks=results[4].stocks||[];
  const moves=results[5].mouvements||[];
  const valuation=results[6].valorisation||[];
  $('kpi-suppliers').textContent=can('purchasing.read')?suppliers.filter(s=>s.actif).length:'—';
  $('kpi-open-orders').textContent=can('purchasing.read')?orders.filter(o=>!['recue','annulee'].includes(o.statut)).length:'—';
  $('kpi-stock-value').textContent=can('inventory.read')?fmt(results[6].valeur_totale):'—';
  $('suppliers-list').innerHTML=suppliers.map(s=>'<div class="pro-list-row"><div><strong>'+escapeHtml(s.nom)+'</strong><small>'+escapeHtml(s.email||'')+' · '+escapeHtml(s.telephone||'')+' · '+escapeHtml(s.ninea||'')+'</small></div><span>'+(s.actif?'Actif':'Inactif')+'</span></div>').join('')||'<p class="pro-muted">Aucun fournisseur.</p>';
  $('purchase-supplier').innerHTML='<option value="">Sélectionner un fournisseur</option>'+suppliers.filter(s=>s.actif).map(s=>opt(s.id,s.nom)).join('');
  const wh=warehouseOptions();
  ['receipt-warehouse','adjust-warehouse','transfer-from','transfer-to'].forEach(id=>$(id).innerHTML=wh);
  ['adjust-product','transfer-product'].forEach(id=>$(id).innerHTML=products.map(p=>opt(p.id,p.nom)).join(''));
  $('receipt-order').innerHTML='<option value="">Sélectionner une commande</option>'+orders.filter(o=>!['recue','annulee'].includes(o.statut)).map(o=>opt(o.id,o.numero+' · '+o.fournisseur_nom+' · '+o.statut)).join('');
  $('purchase-orders').innerHTML='<h3>Commandes récentes</h3>'+(orders.length?orders.map(o=>{
    const cancellable=!['recue','annulee'].includes(o.statut)&&can('purchasing.write');
    const cancelButton=cancellable?'<button type="button" class="btn btn-outline btn-sm" data-cancel-purchase-order="'+Number(o.id)+'" data-order-number="'+escapeHtml(o.numero)+'" aria-label="Annuler la commande fournisseur '+escapeHtml(o.numero)+'">Annuler</button>':'';
    return '<div class="pro-list-row"><div><strong>'+escapeHtml(o.numero)+'</strong><small>'+escapeHtml(o.fournisseur_nom)+' · '+escapeHtml(o.date_commande)+' · '+fmt(o.total_ttc)+'</small></div><span>'+escapeHtml(o.statut)+'</span>'+cancelButton+'</div>';
  }).join(''):'<p class="pro-muted">Aucune commande fournisseur.</p>');
  $('warehouses-list').innerHTML=warehouses.map(w=>'<div class="pro-list-row"><strong>'+escapeHtml(w.code+' · '+w.nom)+'</strong><span>'+(w.par_defaut?'Principal':'Entrepôt')+'</span></div>').join('');
  $('stock-list').innerHTML=stocks.map(s=>{const v=valuation.find(x=>Number(x.id)===Number(s.produit_id));return '<tr><td>'+escapeHtml(s.nom)+'</td><td>'+escapeHtml(s.reference||'—')+'</td><td>'+Number(s.nb_entrepots||0)+'</td><td>'+Number(s.quantite||0)+'</td><td>'+fmt(s.prix_achat)+'</td><td>'+fmt(v?.valeur||0)+'</td></tr>';}).join('')||'<tr><td colspan="6">Aucun produit.</td></tr>';
  $('movement-list').innerHTML=moves.map(m=>'<tr><td>'+escapeHtml(String(m.created_at||'').slice(0,16))+'</td><td>'+escapeHtml(m.produit_nom)+'</td><td>'+escapeHtml(m.entrepot_nom)+'</td><td>'+escapeHtml(m.type)+'</td><td>'+Number(m.quantite)+'</td><td>'+escapeHtml(m.motif||m.reference||'')+'</td></tr>').join('')||'<tr><td colspan="6">Aucun mouvement enregistré.</td></tr>';
  if(!purchaseLines.length&&can('purchasing.write'))addPurchaseLine();
  applyBuyingPermissions();
}
$('supplier-form').addEventListener('submit',async e=>{
  e.preventDefault();
  if(!can('purchasing.write'))return;
  try{await Api.post('/pro/suppliers',{nom:$('supplier-name').value,email:$('supplier-email').value,telephone:$('supplier-phone').value,adresse:$('supplier-address').value,ninea:$('supplier-ninea').value,notes:$('supplier-notes').value});e.target.reset();await loadAll();showToast('Fournisseur ajouté.','success');}
  catch(err){showToast(err.message,'error');}
});
$('purchase-orders').addEventListener('click',async event=>{
  const button=event.target.closest('[data-cancel-purchase-order]');
  if(!button||!can('purchasing.write'))return;
  const id=Number(button.dataset.cancelPurchaseOrder);
  if(!Number.isSafeInteger(id)||id<=0){showToast('Commande invalide.','error');return;}
  const numero=button.dataset.orderNumber||String(id);
  const confirmed=window.confirm('Annuler la commande '+numero+' ? Les quantités déjà réceptionnées resteront en stock. Le reliquat ne pourra plus être réceptionné.');
  if(!confirmed)return;
  try{
    const result=await Api.post('/pro/purchase-orders/'+id+'/cancel',{});
    if(activeReceipt&&Number(activeReceipt.commande.id)===id){
      activeReceipt=null;$('receipt-lines').innerHTML='';$('submit-receipt').hidden=true;$('submit-receipt').disabled=false;
    }
    showToast('Commande '+numero+' annulée. '+Number(result.quantite_recue_conservee||0)+' unité(s) reçue(s) conservée(s), '+Number(result.quantite_restante_annulee||0)+' unité(s) restantes abandonnées.','success');
    await loadAll();
  }catch(err){showToast(err.message,'error');}
});
$('add-purchase-line').addEventListener('click',()=>addPurchaseLine());
$('purchase-form').addEventListener('submit',async e=>{
  e.preventDefault();
  if(!can('purchasing.write'))return;
  const lignes=purchaseLines.map(l=>({produit_id:l.productId?Number(l.productId):null,designation:l.designation,quantite:Number(l.qty),prix_unitaire:Number(l.price),tva:Number(l.tax)}));
  try{const r=await Api.post('/pro/purchase-orders',{fournisseur_id:Number($('purchase-supplier').value),date_commande:$('purchase-date').value,date_livraison_prevue:$('purchase-due').value||null,notes:$('purchase-notes').value,lignes});showToast('Commande '+r.numero+' créée.','success');e.target.reset();purchaseLines=[];renderPurchaseLines();await loadAll();}
  catch(err){showToast(err.message,'error');}
});
$('warehouse-form').addEventListener('submit',async e=>{
  e.preventDefault();
  if(!can('inventory.write'))return;try{await Api.post('/pro/warehouses',{code:$('warehouse-code').value,nom:$('warehouse-name').value,adresse:$('warehouse-address').value});e.target.reset();await loadAll();showToast('Entrepôt créé.','success');}catch(err){showToast(err.message,'error');}
});
function createReceiptOperationId(){
  const bytes=new Uint8Array(16);
  if(window.crypto&&typeof window.crypto.getRandomValues==='function')window.crypto.getRandomValues(bytes);
  else for(let i=0;i<bytes.length;i++)bytes[i]=Math.floor(Math.random()*256);
  return Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('');
}

function renderReceiptLines(){
  if(!activeReceipt)return;
  const lines=activeReceipt.lignes||[];
  $('receipt-lines').innerHTML='<div style="overflow-x:auto"><table class="data-table" style="width:100%;min-width:760px"><thead><tr><th>Produit / Désignation</th><th>Commandé</th><th>Déjà reçu</th><th>Reste</th><th>À réceptionner</th></tr></thead><tbody>'+lines.map(l=>{
    const remaining=Math.max(0,Number(l.quantite)-Number(l.quantite_recue));
    const canAssociate=!l.produit_id&&Number(l.quantite_recue)<=0;
    const association=canAssociate&&can('purchasing.write')&&can('products.read')?'<div class="receipt-product-association"><select class="receipt-product" aria-label="Produit catalogue pour '+escapeHtml(l.designation)+'"><option value="">Sélectionner un produit</option>'+products.map(p=>opt(p.id,p.nom+' · '+(p.reference||'sans réf.'))).join('')+'</select><button type="button" class="btn btn-outline btn-sm" data-associate-purchase-line="'+Number(l.id)+'" aria-label="Associer un produit à '+escapeHtml(l.designation)+'">Associer</button></div>':(!l.produit_id?'<span class="pro-note">Produit non associé ; l’association exige la lecture du catalogue et le droit de modification des achats.</span>':'');
    return '<tr data-line="'+Number(l.id)+'"><td><div>'+escapeHtml(l.designation)+association+'</div></td><td>'+Number(l.quantite)+'</td><td>'+Number(l.quantite_recue)+'</td><td>'+remaining+'</td><td><input class="receive-qty" type="number" min="0" max="'+remaining+'" step="0.001" value="0" '+(can('purchasing.write')&&can('inventory.write')&&l.produit_id&&remaining>0?'':'disabled')+'></td></tr>';
  }).join('')+'</tbody></table></div>';
  $('submit-receipt').hidden=!can('purchasing.write')||!can('inventory.write')||!lines.some(line=>Number(line.produit_id)>0&&Number(line.quantite)-Number(line.quantite_recue)>0);
}

$('load-receipt-lines').addEventListener('click',async()=>{
  const id=$('receipt-order').value;if(!id){showToast('Choisissez une commande.','error');return;}
  try{
    const data=await Api.get('/pro/purchase-orders/'+id);activeReceipt={...data,operationId:createReceiptOperationId(),submitting:false};
    renderReceiptLines();
  }catch(err){showToast(err.message,'error');}
});
$('receipt-lines').addEventListener('click',async event=>{
  const button=event.target.closest('[data-associate-purchase-line]');
  if(!button||!can('purchasing.write')||!activeReceipt||activeReceipt.submitting)return;
  const row=button.closest('tr[data-line]');
  const productId=Number(row?.querySelector('.receipt-product')?.value);
  const lineId=Number(button.dataset.associatePurchaseLine);
  if(!Number.isSafeInteger(productId)||productId<=0){showToast('Sélectionnez un produit du catalogue.','error');return;}
  const orderId=Number(activeReceipt.commande.id);
  button.disabled=true;
  try{
    await Api.put('/pro/purchase-orders/'+orderId+'/lines/'+lineId+'/product',{produit_id:productId});
    const data=await Api.get('/pro/purchase-orders/'+orderId);
    activeReceipt={...data,operationId:activeReceipt.operationId,submitting:false};
    renderReceiptLines();
    showToast('Produit associé à la ligne.','success');
  }catch(err){button.disabled=false;showToast(err.message,'error');}
});
$('submit-receipt').addEventListener('click',async()=>{
  if(!can('purchasing.write')||!can('inventory.write')||!activeReceipt||activeReceipt.submitting)return;
  const lignes=[...$('receipt-lines').querySelectorAll('tr[data-line]')].map(row=>({ligne_id:Number(row.dataset.line),quantite:Number(row.querySelector('.receive-qty').value)})).filter(l=>l.quantite>0);
  if(!lignes.length){showToast('Saisissez au moins une quantité à réceptionner.','error');return;}
  activeReceipt.submitting=true;$('submit-receipt').disabled=true;
  try{const r=await Api.post('/pro/purchase-orders/'+activeReceipt.commande.id+'/receive',{operation_id:activeReceipt.operationId,entrepot_id:Number($('receipt-warehouse').value),date_reception:$('receipt-date').value||undefined,lignes});showToast('Réception '+r.reference+(r.repeated?' déjà enregistrée.':' enregistrée.'),'success');activeReceipt=null;$('receipt-lines').innerHTML='';$('submit-receipt').hidden=true;$('submit-receipt').disabled=false;await loadAll();}
  catch(err){if(activeReceipt)activeReceipt.submitting=false;$('submit-receipt').disabled=false;showToast(err.message,'error');}
});
$('adjustment-form').addEventListener('submit',async e=>{
  e.preventDefault();if(!can('inventory.write'))return;try{await Api.post('/pro/inventory/adjustments',{produit_id:Number($('adjust-product').value),entrepot_id:Number($('adjust-warehouse').value),quantite:Number($('adjust-qty').value),motif:$('adjust-reason').value});e.target.reset();await loadAll();showToast('Ajustement enregistré.','success');}catch(err){showToast(err.message,'error');}
});
$('transfer-form').addEventListener('submit',async e=>{
  e.preventDefault();if(!can('inventory.write'))return;try{const r=await Api.post('/pro/inventory/transfers',{produit_id:Number($('transfer-product').value),entrepot_source_id:Number($('transfer-from').value),entrepot_destination_id:Number($('transfer-to').value),quantite:Number($('transfer-qty').value)});e.target.reset();await loadAll();showToast('Transfert '+r.reference+' enregistré.','success');}catch(err){showToast(err.message,'error');}
});
$('refresh-buying').addEventListener('click',()=>loadAll().catch(err=>showFatalError(err.message)));
const today=dateCivileAujourdhui();$('purchase-date').value=today;$('receipt-date').value=today;
loadAll().catch(err=>showFatalError(err.message));
