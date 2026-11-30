const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const tenantSource = fs.readFileSync(
  path.join(__dirname, '..', 'middleware', 'tenant.js'),
  'utf8'
);

test('les permissions des avoirs séparent création, lecture et validation', () => {
  assert.match(
    tenantSource,
    /if \(path\.startsWith\('\/credit-notes'\)\) \{[\s\S]*?if \(method === 'GET'\) return 'sales\.read';[\s\S]*?if \(path\.endsWith\('\/status'\)\) return 'accounting\.write';[\s\S]*?return 'sales\.write';/
  );
  assert.match(
    tenantSource,
    /comptable:\s*\[[^\]]*'accounting\.write'[^\]]*'sales\.read'/
  );
  assert.match(
    tenantSource,
    /commercial:\s*\[[^\]]*'sales\.write'[^\]]*\]/
  );
  assert.doesNotMatch(
    tenantSource,
    /commercial:\s*\[[^\]]*'accounting\.write'/
  );
});
