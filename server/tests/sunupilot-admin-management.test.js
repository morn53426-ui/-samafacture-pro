'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { app, pool, setupTestDatabase, emailDeTest, confirmerEmailCompteTest, nettoyerUtilisateur, teardownTestEnvironment } = require('./setup');
let admin=null,user=null,promotionId=null,priceVersionId=null;
const originalEnv={admins:process.env.SUNUPILOT_ADMIN_USER_IDS,mfa:process.env.SUNUPILOT_ADMIN_MFA};
async function creerCompte(prefix){
 const email=emailDeTest(prefix);
 const response=await request(app).post('/api/auth/register').send({nom:prefix,email,password:'motdepasse123',acceptTerms:true});
 assert.equal(response.status,201,response.text);
 await confirmerEmailCompteTest(response.body.user.id);
 // Les comptes créés pour ces tests ne doivent pas créer d'essais actifs partagés
 // avec les tests de migration qui vérifient la conservation des données historiques.
 await pool.query("UPDATE users SET trial_plan=NULL,trial_started_at=NULL,trial_ends_at=NULL,trial_status='not_started' WHERE id=?",[response.body.user.id]);
 return {id:response.body.user.id,email,token:response.body.token,auth:{Authorization:'Bearer '+response.body.token}};
}
before(async()=>{
 await setupTestDatabase();
 process.env.SUNUPILOT_ADMIN_MFA='off';
 admin=await creerCompte('sunupilot-admin-management');
 user=await creerCompte('sunupilot-user-management');
 process.env.SUNUPILOT_ADMIN_USER_IDS=String(admin.id);
});
after(async()=>{
 try{
  if(promotionId){
   await pool.query('DELETE FROM sunupilot_promo_redemptions WHERE promotion_id=?',[promotionId]);
   await pool.query('DELETE FROM sunupilot_promo_codes WHERE promotion_id=?',[promotionId]);
   await pool.query('DELETE FROM sunupilot_promotions WHERE id=?',[promotionId]);
  }
  if(priceVersionId)await pool.query('DELETE FROM saas_subscription_price_versions WHERE id=?',[priceVersionId]);
  await pool.query("DELETE FROM sunupilot_admin_settings WHERE setting_key IN ('payment:wave','page:assistant-ia.html','page:rapports.html','page:automatisations.html','page:crm.html','page:achats.html','page:factures-recurrentes.html','page:paiements-professionnels.html','page:internationalisation.html','page:groupe-entreprise.html','platform:notice')");
  if(user)await nettoyerUtilisateur(user.id);
  if(admin)await nettoyerUtilisateur(admin.id);
 }finally{
  if(originalEnv.admins===undefined)delete process.env.SUNUPILOT_ADMIN_USER_IDS;else process.env.SUNUPILOT_ADMIN_USER_IDS=originalEnv.admins;
  if(originalEnv.mfa===undefined)delete process.env.SUNUPILOT_ADMIN_MFA;else process.env.SUNUPILOT_ADMIN_MFA=originalEnv.mfa;
  await teardownTestEnvironment();
 }
});
test('les routes de gestion sont protégées par la liste blanche administrateur',async()=>{
 const denied=await request(app).get('/api/admin/management/overview').set(user.auth);
 assert.equal(denied.status,403);assert.equal(denied.body.code,'ADMIN_ACCESS_DENIED');
 const allowed=await request(app).get('/api/admin/management/overview').set(admin.auth);
 assert.equal(allowed.status,200,allowed.text);assert.ok(allowed.body.users);assert.ok(allowed.body.promotions);
});
test('les moyens de paiement sont configurables sans activer le checkout SaaS réel',async()=>{
 const changed=await request(app).patch('/api/admin/management/payment-methods/wave').set(admin.auth).send({enabled:true});
 assert.equal(changed.status,200,changed.text);assert.equal(changed.body.enabled,true);assert.equal(changed.body.available_for_saas_checkout,false);
 const settings=await request(app).get('/api/admin/management/payment-methods').set(admin.auth);
 const wave=settings.body.items.find(item=>item.provider==='wave');
 assert.equal(wave.enabled,true);assert.equal(wave.available_for_saas_checkout,false);
 const publicOptions=await request(app).get('/api/abonnement/moyens-disponibles').set(user.auth);
 assert.equal(publicOptions.status,200,publicOptions.text);assert.equal(publicOptions.body.wave,false);assert.equal(publicOptions.body.paydunya,false);
});
test('le masquage d’une page est persisté et les accès web/API ciblés sont refusés',async()=>{
 const hidden=await request(app).patch('/api/admin/management/pages/assistant-ia.html').set(admin.auth).send({visible:false});
 assert.equal(hidden.status,200,hidden.text);assert.equal(hidden.body.visible,false);
 const visible=await request(app).get('/api/public/page-visibility');
 assert.equal(visible.status,200,visible.text);assert.ok(visible.body.hidden_pages.includes('assistant-ia.html'));
 const htmlAccess=await request(app).get('/assistant-ia.html').set(user.auth);
 assert.equal(htmlAccess.status,404);assert.equal(htmlAccess.body.code,'PAGE_HIDDEN');
 const apiAccess=await request(app).get('/api/assistant').set(user.auth);
 assert.equal(apiAccess.status,404);assert.equal(apiAccess.body.code,'PAGE_HIDDEN');
 const adminAccess=await request(app).get('/assistant-ia.html').set(admin.auth);
 assert.notEqual(adminAccess.status,404);
 const restored=await request(app).patch('/api/admin/management/pages/assistant-ia.html').set(admin.auth).send({visible:true});
 assert.equal(restored.status,200);assert.equal(restored.body.visible,true);
});
test('masquer Rapports ne bloque pas les API partagées par le tableau de bord et Finances',async()=>{
 const hidden=await request(app).patch('/api/admin/management/pages/rapports.html').set(admin.auth).send({visible:false});
 assert.equal(hidden.status,200,hidden.text);
 try{
  const html=await request(app).get('/rapports.html').set(user.auth);
  assert.equal(html.status,404,html.text);
  assert.equal(html.body.code,'PAGE_HIDDEN');

  // Ces deux lectures sont aussi utilisées par le tableau de bord et Finances.
  const sales=await request(app).get('/api/rapports/ventes?group_by=month').set(user.auth);
  assert.equal(sales.status,200,sales.text);
  assert.ok(Array.isArray(sales.body.rows));

  const accounting=await request(app).get('/api/rapports/comptabilite').set(user.auth);
  assert.equal(accounting.status,200,accounting.text);
  assert.ok(Object.prototype.hasOwnProperty.call(accounting.body,'recettes'));

  // L'export Excel est propre à la page Rapports et reste bloqué avec elle.
  const exportExcel=await request(app).get('/api/rapports/export-excel').set(user.auth);
  assert.equal(exportExcel.status,404,exportExcel.text);
  assert.equal(exportExcel.body.code,'PAGE_HIDDEN');
 }finally{
  const restored=await request(app).patch('/api/admin/management/pages/rapports.html').set(admin.auth).send({visible:true});
  assert.equal(restored.status,200,restored.text);
 }
});
test('masquer un module bloque ses API dédiées sans couper les API partagées',async()=>{
 const cases=[
  {page:'automatisations.html',apis:[{path:'/api/pro/automations'}]},
  {page:'crm.html',apis:[
   {path:'/api/pro/crm/overview'},
   {path:'/api/pro/clients/999999/portal'},
   {path:'/api/pro/clients/%31/portal'},
   {path:'/api/pro/clients/1.0/portal'}
  ]},
  {page:'achats.html',apis:[
   {path:'/api/pro/suppliers'},
   {path:'/api/pro/purchase-orders'},
   {path:'/api/pro/inventory/stock'}
  ]},
  {page:'factures-recurrentes.html',apis:[{path:'/api/factures-recurrentes'}]},
  {page:'paiements-professionnels.html',apis:[
   {path:'/api/pro/payment-gateways'},
   {method:'post',path:'/api/pro/invoices/999999/checkout',body:{fournisseur:'wave'}},
   {method:'post',path:'/api/pro/invoices/%31/checkout',body:{fournisseur:'wave'}},
   {method:'post',path:'/api/pro/invoices/1.0/checkout',body:{fournisseur:'wave'}}
  ]},
  {page:'internationalisation.html',apis:[{path:'/api/pro/localization'}]},
  {page:'groupe-entreprise.html',apis:[{path:'/api/pro/company-group/membership'}]}
 ];
 const hidden=[];
 try{
  for(const item of cases){
   const changed=await request(app).patch('/api/admin/management/pages/'+item.page)
    .set(admin.auth).send({visible:false});
   assert.equal(changed.status,200,item.page+' '+changed.text);
   hidden.push(item.page);

   for(const api of item.apis){
    const response=api.method==='post'
      ? await request(app).post(api.path).set(user.auth).send(api.body||{})
      : await request(app).get(api.path).set(user.auth);
    assert.equal(response.status,404,api.path+' should be hidden: '+response.text);
    assert.equal(response.body.code,'PAGE_HIDDEN');
   }
  }

  // Ces ressources servent aussi à d'autres écrans (factures, devis, achats).
  for(const path of ['/api/clients','/api/produits','/api/pro/warehouses']){
   const response=await request(app).get(path).set(user.auth);
   assert.equal(response.status,200,path+' doit rester partagé: '+response.text);
  }

  // Le relevé client est utilisé hors du CRM : seule la route portail est bloquée.
  const statement=await request(app).get('/api/pro/clients/999999/statement').set(user.auth);
  assert.notEqual(statement.body.code,'PAGE_HIDDEN');
 }finally{
  for(const page of hidden){
   const restored=await request(app).patch('/api/admin/management/pages/'+page)
    .set(admin.auth).send({visible:true});
   assert.equal(restored.status,200,page+' restore: '+restored.text);
  }
 }
});
test('un blocage révoque les sessions et suspend aussi les clés API jusqu’au déblocage',async()=>{
 const self=await request(app).patch('/api/admin/management/users/'+admin.id+'/block').set(admin.auth).send({blocked:true,reason:'Test interdit'});
 assert.equal(self.status,409);assert.equal(self.body.code,'ADMIN_SELF_BLOCK_DENIED');

 // Une clé API est une authentification indépendante du JWT : elle doit être suspendue aussi.
 const keyCreated=await request(app).post('/api/pro/integrations/api-keys').set(user.auth)
  .send({nom:'Clé API blocage compte',scopes:['clients:read']});
 assert.equal(keyCreated.status,201,keyCreated.text);
 const apiKeyHeaders={'X-SamaFacture-Key':keyCreated.body.token};
 const beforeBlock=await request(app).get('/api/v1/health').set(apiKeyHeaders);
 assert.equal(beforeBlock.status,200,beforeBlock.text);

 const blocked=await request(app).patch('/api/admin/management/users/'+user.id+'/block').set(admin.auth).send({blocked:true,reason:'Vérification administrative'});
 assert.equal(blocked.status,200,blocked.text);assert.equal(blocked.body.blocked,true);
 const oldSession=await request(app).get('/api/auth/me').set(user.auth);
 assert.ok([401,403].includes(oldSession.status));
 const blockedLogin=await request(app).post('/api/auth/login').send({email:user.email,password:'motdepasse123'});
 assert.equal(blockedLogin.status,403,blockedLogin.text);assert.equal(blockedLogin.body.code,'COMPTE_BLOQUE');
 const blockedApi=await request(app).get('/api/v1/health').set(apiKeyHeaders);
 assert.equal(blockedApi.status,403,blockedApi.text);
 assert.equal(blockedApi.body.code,'COMPTE_BLOQUE');

 const unblocked=await request(app).patch('/api/admin/management/users/'+user.id+'/block').set(admin.auth).send({blocked:false});
 assert.equal(unblocked.status,200,unblocked.text);assert.equal(unblocked.body.blocked,false);
 const login=await request(app).post('/api/auth/login').send({email:user.email,password:'motdepasse123'});
 assert.equal(login.status,200,login.text);
 const apiKeyAfterUnblock=await request(app).get('/api/v1/health').set(apiKeyHeaders);
 assert.equal(apiKeyAfterUnblock.status,200,apiKeyAfterUnblock.text);
 // Le blocage a incrémenté token_version : le jeton initial n'est plus valide.
 user.auth={Authorization:'Bearer '+login.body.token};
});
test('les campagnes et codes promo sont créés, listés et désactivables',async()=>{
 const fractionalMinimum=await request(app).post('/api/admin/management/promotions').set(admin.auth).send({
  name:'Seuil fractionnaire invalide',discount_type:'percent',discount_value:20,
  currency:'XOF',minimum_amount:0.5,status:'active'
 });
 assert.equal(fractionalMinimum.status,400,fractionalMinimum.text);

 const fractionalMaximum=await request(app).post('/api/admin/management/promotions').set(admin.auth).send({
  name:'Plafond fractionnaire invalide',discount_type:'percent',discount_value:20,
  currency:'XOF',minimum_amount:0,maximum_discount:10.5,status:'active'
 });
 assert.equal(fractionalMaximum.status,400,fractionalMaximum.text);

 const excessPercentPrecision=await request(app).post('/api/admin/management/promotions').set(admin.auth).send({
  name:'Pourcentage trop précis',discount_type:'percent',discount_value:20.125,
  currency:'XOF',minimum_amount:0,status:'active'
 });
 assert.equal(excessPercentPrecision.status,400,excessPercentPrecision.text);

 const created=await request(app).post('/api/admin/management/promotions').set(admin.auth).send({
  name:'Campagne tests',description:'Réduction de lancement',discount_type:'percent',discount_value:20,
  currency:'XOF',minimum_amount:0,per_user_limit:1,target_plan:'pro',status:'active'
 });
 assert.equal(created.status,201,created.text);promotionId=created.body.id;
 const generated=await request(app).post('/api/admin/management/promotions/'+promotionId+'/codes').set(admin.auth).send({count:2,prefix:'TEST'});
 assert.equal(generated.status,201,generated.text);assert.equal(generated.body.codes.length,2);assert.notEqual(generated.body.codes[0],generated.body.codes[1]);
 const [oneTimeRows]=await pool.query('SELECT max_uses FROM sunupilot_promo_codes WHERE promotion_id=?',[promotionId]);
 assert.ok(oneTimeRows.every(row=>Number(row.max_uses)===1),'un code généré est limité à une utilisation par défaut');
 const codes=await request(app).get('/api/admin/management/promotions/'+promotionId+'/codes').set(admin.auth);
 assert.equal(codes.status,200,codes.text);assert.equal(codes.body.items.length,2);

 // Le prix est ajouté uniquement dans la base de test : l'aperçu doit calculer côté serveur
 // et ne doit ni réserver le code, ni créer une ligne de consommation.
 const [[version]] = await pool.query(
  "SELECT COALESCE(MAX(version),0)+1 AS next_version FROM saas_subscription_price_versions WHERE plan='pro'"
 );
 const [price]=await pool.query(
  "INSERT INTO saas_subscription_price_versions (plan,version,interval_months,amount,currency,tax_included,statut,valid_from,valid_until) VALUES ('pro',?,1,15000,'XOF',0,'active',NULL,NULL)",
  [version.next_version]
 );
 priceVersionId=price.insertId;

 // Un tarif XOF fractionnaire doit être rejeté et non arrondi silencieusement.
 await pool.query('UPDATE saas_subscription_price_versions SET amount=15000.50 WHERE id=?',[priceVersionId]);
 const fractionalPricePreview=await request(app).post('/api/abonnement/code-promo/preview')
  .set(user.auth).send({plan:'pro',code:generated.body.codes[0]});
 assert.equal(fractionalPricePreview.status,409,fractionalPricePreview.text);
 assert.equal(fractionalPricePreview.body.code,'SAAS_PRICE_INVALID');
 await pool.query('UPDATE saas_subscription_price_versions SET amount=15000 WHERE id=?',[priceVersionId]);

 const preview=await request(app).post('/api/abonnement/code-promo/preview').set(user.auth).send({plan:'pro',code:generated.body.codes[0]});
 assert.equal(preview.status,200,preview.text);
 assert.equal(preview.body.amount_before,15000);
 assert.equal(preview.body.discount_amount,3000);
 assert.equal(preview.body.amount_after,12000);
 assert.equal(preview.body.checkout_available,false);
 const [[redemptions]]=await pool.query(
  'SELECT COUNT(*) AS total FROM sunupilot_promo_redemptions WHERE promotion_id=?',[promotionId]
 );
 assert.equal(Number(redemptions.total),0,'un aperçu ne doit jamais consommer ou réserver le code');

 // 8,2 % de 15 000 F doit donner 1 230 F, sans perte due aux flottants.
 await pool.query('UPDATE sunupilot_promotions SET discount_value=8.20 WHERE id=?',[promotionId]);
 const exactPercent=await request(app).post('/api/abonnement/code-promo/preview')
  .set(user.auth).send({plan:'pro',code:generated.body.codes[0]});
 assert.equal(exactPercent.body.discount_amount,1230,exactPercent.text);
 await pool.query('UPDATE sunupilot_promotions SET discount_value=20 WHERE id=?',[promotionId]);

 // Simuler une consommation déjà confirmée sans lancer de checkout réel :
 // le même code doit ensuite être refusé dès que son quota est atteint.
 const usedCode=codes.body.items.find(item=>item.code===generated.body.codes[0]);
 assert.ok(usedCode,'le code à consommer doit figurer dans la liste de codes');
 await pool.query(
  "INSERT INTO sunupilot_promo_redemptions (promotion_id,promo_code_id,user_id,checkout_key,amount_before,discount_amount,amount_after,currency,status) VALUES (?,?,?,?,?,?,?,'XOF','applied')",
  [promotionId,usedCode.id,user.id,('promo-test-'+promotionId+'-'+user.id).padEnd(64,'x'),15000,3000,12000]
 );
 const exhausted=await request(app).post('/api/abonnement/code-promo/preview')
  .set(user.auth).send({plan:'pro',code:generated.body.codes[0]});
 assert.equal(exhausted.status,409,exhausted.text);
 assert.equal(exhausted.body.code,'PROMO_LIMIT_REACHED');

 const [[codeStatus]]=await pool.query(
  'SELECT status FROM sunupilot_promo_codes WHERE code=?',[generated.body.codes[0]]
 );
 assert.equal(codeStatus.status,'active');

 const campaigns=await request(app).get('/api/admin/management/promotions').set(admin.auth);
 const campaign=campaigns.body.items.find(item=>Number(item.id)===Number(promotionId));
 assert.ok(campaign);assert.equal(Number(campaign.code_count),2);
 const disabled=await request(app).patch('/api/admin/management/codes/'+codes.body.items[0].id).set(admin.auth).send({enabled:false});
 assert.equal(disabled.status,200,disabled.text);assert.equal(disabled.body.enabled,false);
 const campaignDisabled=await request(app).patch('/api/admin/management/promotions/'+promotionId).set(admin.auth).send({status:'disabled'});
 assert.equal(campaignDisabled.status,200,campaignDisabled.text);assert.equal(campaignDisabled.body.status,'disabled');
});
test('les phases de supervision exposent des indicateurs en lecture seule',async()=>{
 const paths=[
  '/api/admin/management/security-summary',
  '/api/admin/management/system-health',
  '/api/admin/management/backup-status',
  '/api/admin/management/email-status',
  '/api/admin/management/subscription-overview',
  '/api/admin/management/analytics',
  '/api/admin/management/audit-events?limit=5',
  '/api/admin/management/audit-events/integrity',
  '/api/admin/management/diagnostics'
 ];
 const responses=await Promise.all(paths.map(path=>request(app).get(path).set(admin.auth)));
 for(let i=0;i<responses.length;i++){
  assert.equal(responses[i].status,200,paths[i]+' '+responses[i].text);
  assert.match(responses[i].headers['cache-control']||'',/no-store/);
 }
 assert.equal(responses[4].body.live_payment_action,'disabled');
 assert.equal(responses[5].body.period_days,30);
 assert.equal(responses[8].body.read_only,true);
});
test('une annonce plateforme peut être publiée puis désactivée',async()=>{
 const updated=await request(app).put('/api/admin/management/platform-notice').set(admin.auth).send({
  title:'Maintenance planifiée',message:'Une courte maintenance est prévue.',severity:'maintenance',
  enabled:true,starts_at:null,ends_at:null
 });
 assert.equal(updated.status,200,updated.text);
 assert.equal(updated.body.notice.enabled,true);
 const publicNotice=await request(app).get('/api/public/platform-notice');
 assert.equal(publicNotice.status,200,publicNotice.text);
 assert.equal(publicNotice.body.notice.title,'Maintenance planifiée');
 assert.equal(publicNotice.body.notice.severity,'maintenance');
 const disabled=await request(app).put('/api/admin/management/platform-notice').set(admin.auth).send({
  title:'Maintenance planifiée',message:'Une courte maintenance est prévue.',severity:'maintenance',
  enabled:false,starts_at:null,ends_at:null
 });
 assert.equal(disabled.status,200,disabled.text);
 const hidden=await request(app).get('/api/public/platform-notice');
 assert.equal(hidden.status,200);
 assert.equal(hidden.body.notice,null);
});
test('le rapport de préparation au lancement est protégé et distingue les contrôles manuels',async()=>{
 const denied=await request(app).get('/api/admin/management/go-live-readiness').set(user.auth);
 assert.equal(denied.status,403);
 const response=await request(app).get('/api/admin/management/go-live-readiness').set(admin.auth);
 assert.equal(response.status,200,response.text);
 assert.equal(response.body.read_only,true);
 assert.ok(['blocked','needs_review','ready'].includes(response.body.overall));
 assert.ok(Array.isArray(response.body.checks));
 assert.ok(response.body.checks.some(check=>check.id==='restore_drill'&&check.status==='manual'));
 assert.ok(response.body.checks.some(check=>check.id==='saas_checkout'&&check.status==='warning'));
 assert.equal(JSON.stringify(response.body).includes(process.env.JWT_SECRET||'__never_match__'),false);
 assert.match(response.headers['cache-control']||'',/no-store/);

 // APP_URL ne doit jamais remplacer ALLOWED_ORIGINS : le middleware CORS de production
 // n'autorise pas les origines cross-origin si la liste explicite est absente.
 const originalAppUrl=process.env.APP_URL;
 const originalAllowedOrigins=process.env.ALLOWED_ORIGINS;
 try{
  process.env.APP_URL='https://sunupilot.example/';
  delete process.env.ALLOWED_ORIGINS;
  const withoutAllowlist=await request(app).get('/api/admin/management/go-live-readiness').set(admin.auth);
  assert.equal(withoutAllowlist.status,200,withoutAllowlist.text);
  const missingCors=withoutAllowlist.body.checks.find(check=>check.id==='cors');
  assert.equal(missingCors.status,'warning');
  assert.match(missingCors.detail,/ALLOWED_ORIGINS est absent/);

  process.env.ALLOWED_ORIGINS='https://sunupilot.example,capacitor://localhost';
  const withAllowlist=await request(app).get('/api/admin/management/go-live-readiness').set(admin.auth);
  assert.equal(withAllowlist.status,200,withAllowlist.text);
  const configuredCors=withAllowlist.body.checks.find(check=>check.id==='cors');
  assert.equal(configuredCors.status,'pass');
  assert.match(configuredCors.detail,/explicitement autorisée/);

  // Un URL HTTPS avec chemin n'est pas un Origin navigateur et ne doit pas être accepté.
  process.env.ALLOWED_ORIGINS='https://sunupilot.example,https://trusted.example/path';
  const malformedAllowlist=await request(app).get('/api/admin/management/go-live-readiness').set(admin.auth);
  assert.equal(malformedAllowlist.status,200,malformedAllowlist.text);
  const malformedCors=malformedAllowlist.body.checks.find(check=>check.id==='cors');
  assert.equal(malformedCors.status,'warning');
 }finally{
  if(originalAppUrl===undefined)delete process.env.APP_URL;else process.env.APP_URL=originalAppUrl;
  if(originalAllowedOrigins===undefined)delete process.env.ALLOWED_ORIGINS;else process.env.ALLOWED_ORIGINS=originalAllowedOrigins;
 }
});
test('les moyens de paiement et réductions non valides sont rejetés côté serveur',async()=>{
 const provider=await request(app).patch('/api/admin/management/payment-methods/invented').set(admin.auth).send({enabled:true});
 assert.equal(provider.status,404);
 const invalid=await request(app).post('/api/admin/management/promotions').set(admin.auth).send({name:'Trop',discount_type:'percent',discount_value:150,status:'active'});
 assert.equal(invalid.status,400);
});
test('le masquage d’une API ne se contourne pas en changeant la casse de l’URL',async()=>{
 const hidden=await request(app).patch('/api/admin/management/pages/assistant-ia.html').set(admin.auth).send({visible:false});
 assert.equal(hidden.status,200,hidden.text);
 try{
  const response=await request(app).get('/API/Assistant').set(user.auth);
  assert.equal(response.status,404,response.text);assert.equal(response.body.code,'PAGE_HIDDEN');
 }finally{
  await request(app).patch('/api/admin/management/pages/assistant-ia.html').set(admin.auth).send({visible:true});
 }
});
test('la page abonnement ne peut pas etre masquee',async()=>{
 const response=await request(app).patch('/api/admin/management/pages/abonnement.html').set(admin.auth).send({visible:false});
 assert.equal(response.status,404,response.text);
});
