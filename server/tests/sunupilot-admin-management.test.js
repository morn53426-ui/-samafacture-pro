'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { app, pool, setupTestDatabase, emailDeTest, confirmerEmailCompteTest, nettoyerUtilisateur, teardownTestEnvironment } = require('./setup');
let admin=null,user=null,promotionId=null;
const originalEnv={admins:process.env.SUNUPILOT_ADMIN_USER_IDS,mfa:process.env.SUNUPILOT_ADMIN_MFA};
async function creerCompte(prefix){
 const email=emailDeTest(prefix);
 const response=await request(app).post('/api/auth/register').send({nom:prefix,email,password:'motdepasse123',acceptTerms:true});
 assert.equal(response.status,201,response.text);
 await confirmerEmailCompteTest(response.body.user.id);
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
   await pool.query('DELETE FROM sunupilot_promo_codes WHERE promotion_id=?',[promotionId]);
   await pool.query('DELETE FROM sunupilot_promotions WHERE id=?',[promotionId]);
  }
  await pool.query("DELETE FROM sunupilot_admin_settings WHERE setting_key IN ('payment:wave','page:assistant-ia.html','platform:notice')");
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
test('un blocage révoque les sessions et empêche une nouvelle connexion jusqu’au déblocage',async()=>{
 const self=await request(app).patch('/api/admin/management/users/'+admin.id+'/block').set(admin.auth).send({blocked:true,reason:'Test interdit'});
 assert.equal(self.status,409);assert.equal(self.body.code,'ADMIN_SELF_BLOCK_DENIED');
 const blocked=await request(app).patch('/api/admin/management/users/'+user.id+'/block').set(admin.auth).send({blocked:true,reason:'Vérification administrative'});
 assert.equal(blocked.status,200,blocked.text);assert.equal(blocked.body.blocked,true);
 const oldSession=await request(app).get('/api/auth/me').set(user.auth);
 assert.ok([401,403].includes(oldSession.status));
 const blockedLogin=await request(app).post('/api/auth/login').send({email:user.email,password:'motdepasse123'});
 assert.equal(blockedLogin.status,403,blockedLogin.text);assert.equal(blockedLogin.body.code,'COMPTE_BLOQUE');
 const unblocked=await request(app).patch('/api/admin/management/users/'+user.id+'/block').set(admin.auth).send({blocked:false});
 assert.equal(unblocked.status,200,unblocked.text);assert.equal(unblocked.body.blocked,false);
 const login=await request(app).post('/api/auth/login').send({email:user.email,password:'motdepasse123'});
 assert.equal(login.status,200,login.text);
});
test('les campagnes et codes promo sont créés, listés et désactivables',async()=>{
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
 const campaigns=await request(app).get('/api/admin/management/promotions').set(admin.auth);
 const campaign=campaigns.body.items.find(item=>Number(item.id)===Number(promotionId));
 assert.ok(campaign);assert.equal(Number(campaign.code_count),2);
 const disabled=await request(app).patch('/api/admin/management/codes/'+codes.body.items[0].id).set(admin.auth).send({enabled:false});
 assert.equal(disabled.status,200,disabled.text);assert.equal(disabled.body.enabled,false);
 const campaignDisabled=await request(app).patch('/api/admin/management/promotions/'+promotionId).set(admin.auth).send({status:'disabled'});
 assert.equal(campaignDisabled.status,200,campaignDisabled.text);assert.equal(campaignDisabled.body.status,'disabled');
});
test('les moyens de paiement et réductions non valides sont rejetés côté serveur',async()=>{
 const provider=await request(app).patch('/api/admin/management/payment-methods/invented').set(admin.auth).send({enabled:true});
 assert.equal(provider.status,404);
 const invalid=await request(app).post('/api/admin/management/promotions').set(admin.auth).send({name:'Trop',discount_type:'percent',discount_value:150,status:'active'});
 assert.equal(invalid.status,400);
});


test('les phases de supervision exposent uniquement des données plateforme agrégées et en lecture seule', async () => {
  const audit = await request(app).get('/api/admin/management/audit-events?limit=10').set(admin.auth);
  assert.equal(audit.status, 200, audit.text);
  assert.match(audit.headers['cache-control'] || '', /no-store/i);
  assert.ok(Array.isArray(audit.body.items));
  assert.ok(audit.body.pagination);
  for (const event of audit.body.items) {
    assert.ok(!('ip_address' in event));
    assert.ok(!('user_agent' in event));
    assert.ok(!('metadata_json' in event));
    assert.ok(!('tenant_id' in event));
  }

  const integrity = await request(app).get('/api/admin/management/audit-events/integrity').set(admin.auth);
  assert.equal(integrity.status, 200, integrity.text);
  assert.equal(typeof integrity.body.valid, 'boolean');
  assert.ok(Number.isInteger(integrity.body.checked));

  const security = await request(app).get('/api/admin/management/security-summary').set(admin.auth);
  assert.equal(security.status, 200, security.text);
  for (const key of ['total','active','critical','high','affected_tenants','seen_last_24h']) {
    assert.ok(Number.isFinite(Number(security.body[key])), key);
  }
  assert.equal(security.body.detail_access, 'tenant_scoped_only');
  assert.ok(!('items' in security.body));
  assert.ok(!('email' in security.body));

  const health = await request(app).get('/api/admin/management/system-health').set(admin.auth);
  assert.equal(health.status, 200, health.text);
  assert.equal(health.body.database, 'up');
  assert.ok(['up','down','not_configured'].includes(health.body.redis));
  assert.ok(['unknown','up','stale_or_unreachable'].includes(health.body.pdf_worker));

  const backup = await request(app).get('/api/admin/management/backup-status').set(admin.auth);
  assert.equal(backup.status, 200, backup.text);
  assert.ok(Number.isInteger(backup.body.local.archive_count));
  assert.equal(backup.body.offsite.verification, 'not_checked');
  assert.ok(!JSON.stringify(backup.body).match(/secret_access_key|aws_secret|password/i));

  const email = await request(app).get('/api/admin/management/email-status').set(admin.auth);
  assert.equal(email.status, 200, email.text);
  assert.equal(typeof email.body.configured, 'boolean');
  assert.equal(email.body.delivery_test, 'not_run');

  const subscriptions = await request(app).get('/api/admin/management/subscription-overview').set(admin.auth);
  assert.equal(subscriptions.status, 200, subscriptions.text);
  assert.ok(Array.isArray(subscriptions.body.subscriptions));
  assert.ok(Array.isArray(subscriptions.body.mandates));
  assert.ok(Array.isArray(subscriptions.body.payment_attempts));
  assert.equal(subscriptions.body.live_payment_action, 'disabled');

  const analytics = await request(app).get('/api/admin/management/analytics').set(admin.auth);
  assert.equal(analytics.status, 200, analytics.text);
  assert.equal(analytics.body.period_days, 30);
  assert.equal(analytics.body.timezone, 'UTC');
  assert.ok(Array.isArray(analytics.body.registrations));
  assert.ok(Array.isArray(analytics.body.trial_starts));

  const diagnostics = await request(app).get('/api/admin/management/diagnostics').set(admin.auth);
  assert.equal(diagnostics.status, 200, diagnostics.text);
  assert.equal(diagnostics.body.read_only, true);
  assert.ok(Array.isArray(diagnostics.body.checks));
  assert.match(diagnostics.body.note, /Aucun email/i);

  const auditCsv = await request(app).get('/api/admin/management/audit-events/export.csv').set(admin.auth);
  assert.equal(auditCsv.status, 200, auditCsv.text);
  assert.ok(String(auditCsv.headers['content-type'] || '').includes('text/csv'));
  assert.ok(String(auditCsv.headers['content-disposition'] || '').includes('sunupilot-audit-plateforme.csv'));

  const promotionsCsv = await request(app).get('/api/admin/management/promotions/export.csv').set(admin.auth);
  assert.equal(promotionsCsv.status, 200, promotionsCsv.text);
  assert.ok(String(promotionsCsv.headers['content-type'] || '').includes('text/csv'));
  assert.ok(String(promotionsCsv.headers['content-disposition'] || '').includes('sunupilot-promotions.csv'));
});

test('les annonces de plateforme sont validées, programmables et publiées sans HTML interprété', async () => {
  const message = '<script>alert(1)</script>Maintenance programmée';
  const saved = await request(app).put('/api/admin/management/platform-notice')
    .set(admin.auth).send({
      title: 'Maintenance SUNUPILOT',
      message,
      severity: 'maintenance',
      enabled: true
    });
  assert.equal(saved.status, 200, saved.text);
  assert.equal(saved.body.notice.message, message);
  assert.equal(saved.body.notice.enabled, true);

  const publicNotice = await request(app).get('/api/public/platform-notice');
  assert.equal(publicNotice.status, 200, publicNotice.text);
  assert.match(publicNotice.headers['cache-control'] || '', /no-store/i);
  assert.equal(publicNotice.body.notice.title, 'Maintenance SUNUPILOT');
  assert.equal(publicNotice.body.notice.message, message);
  assert.equal(publicNotice.body.notice.severity, 'maintenance');
  assert.ok(!('updated_by_user_id' in publicNotice.body.notice));

  const invalid = await request(app).put('/api/admin/management/platform-notice')
    .set(admin.auth).send({ title: 'Annonce invalide', message: 'Test', severity: 'critical', enabled: true });
  assert.equal(invalid.status, 400);

  const disabled = await request(app).put('/api/admin/management/platform-notice')
    .set(admin.auth).send({
      title: 'Maintenance SUNUPILOT',
      message,
      severity: 'maintenance',
      enabled: false
    });
  assert.equal(disabled.status, 200, disabled.text);
  assert.equal(disabled.body.notice.enabled, false);

  const hiddenNotice = await request(app).get('/api/public/platform-notice');
  assert.equal(hiddenNotice.status, 200, hiddenNotice.text);
  assert.equal(hiddenNotice.body.notice, null);
});

test('le nouveau tableau de bord rend l’annonce avec textContent et évite les caches hors ligne', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const sidebar = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'js', 'sidebar.js'), 'utf8');
  const api = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'js', 'api.js'), 'utf8');
  assert.ok(sidebar.includes('message.textContent = String(notice.message)'));
  assert.ok(sidebar.includes('heading.textContent = String(notice.title)'));
  assert.ok(api.includes("path === '/public/platform-notice'"));
  assert.ok(api.includes("const adminPrivateRead = method === 'GET'"));
  assert.ok(api.includes("if (bypassReadCache) fetchOptions.cache = 'no-store'"));
});
