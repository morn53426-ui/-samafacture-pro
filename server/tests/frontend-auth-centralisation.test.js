// Phase A de docs/security/COOKIE_SESSION_MIGRATION_PLAN.md : aucun comportement ne change, mais les
// en-têtes Bearer ne sont construits qu'à un seul endroit (public/js/api.js), pour que la bascule
// cookie du web ne puisse pas oublier une page.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PUBLIC = path.join(__dirname, '..', '..', 'public');

function fichiers(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'lib' ? [] : fichiers(p);
    return /\.(html|js)$/.test(e.name) && e.name !== 'sw.js' ? [p] : [];
  });
}

test('aucune page ne fabrique Authorization: Bearer hors de api.js', () => {
  const fautifs = fichiers(PUBLIC)
    .filter((f) => path.basename(f) !== 'api.js')
    .filter((f) => /Bearer\s*['"`]?\s*(\+|\$\{)/.test(fs.readFileSync(f, 'utf8')))
    .map((f) => path.relative(PUBLIC, f));
  assert.deepEqual(fautifs, []);
});

test('aucun fichier hors api.js ne lit ou n’écrit sf_token directement', () => {
  const fautifs = fichiers(PUBLIC)
    .filter((f) => path.basename(f) !== 'api.js')
    .filter((f) => /(get|set|remove)Item\(\s*['"]sf_token['"]/.test(fs.readFileSync(f, 'utf8')))
    .map((f) => path.relative(PUBLIC, f));
  assert.deepEqual(fautifs, []);
});

test('Api.authHeaders conserve le comportement Bearer actuel', () => {
  const src = fs.readFileSync(path.join(PUBLIC, 'js', 'api.js'), 'utf8');
  const debut = src.indexOf('  authHeaders(');
  assert.ok(debut > 0, 'authHeaders absent');
  const fin = src.indexOf('  setSession(', debut);
  const corps = src.slice(debut, fin).trim().replace(/,\s*$/, '');
  const store = { sf_token: 'jwt-test', sf_company_owner: '42' };
  const contexte = { localStorage: { getItem: (k) => store[k] ?? null } };
  const Api = vm.runInNewContext(`({ token() { return localStorage.getItem('sf_token'); }, ${corps} })`, contexte);

  assert.deepEqual({ ...Api.authHeaders() }, { 'X-Requested-With': 'SamaFacturePro', Authorization: 'Bearer jwt-test' });
  assert.deepEqual({ ...Api.authHeaders({ csrf: false }) }, { Authorization: 'Bearer jwt-test' });
  assert.equal(Api.authHeaders({ companyOwner: true })['X-SF-Company-Owner'], '42');
  assert.equal(Api.authHeaders()['X-SF-Company-Owner'], undefined);
  delete store.sf_token;
  assert.equal(Api.authHeaders().Authorization, undefined);
});
