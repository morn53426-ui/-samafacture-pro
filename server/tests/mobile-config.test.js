const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { validateCapacitorConfig } = require('../../mobile/scripts/check-capacitor-config');

const mobileDir = path.resolve(__dirname, '..', '..', 'mobile');
const baseConfig = JSON.parse(fs.readFileSync(
  path.join(mobileDir, 'capacitor.config.json'),
  'utf8'
));

function validConfig(overrides = {}) {
  return {
    ...baseConfig,
    ...overrides,
    server: {
      ...baseConfig.server,
      url: 'https://facturation.sama-cloud.sn',
      ...overrides.server
    }
  };
}

test('le domaine placeholder actuel bloque la génération native', () => {
  const errors = validateCapacitorConfig(baseConfig, { mobileDir });
  assert.ok(errors.some(error => error.includes('domaine d’exemple')));
});

test('une configuration publique HTTPS valide passe la pré-vérification', () => {
  assert.deepEqual(validateCapacitorConfig(validConfig(), { mobileDir }), []);
});

test('les URL HTTP, locales, privées et suffixes DNS non publics sont refusés', () => {
  const urls = [
    'http://facturation.sama-cloud.sn',
    'https://localhost',
    'https://127.0.0.1',
    'https://192.168.1.20',
    'https://8.8.8.8',
    'https://service.local',
    'https://votredomaine.com.',
    'https://api.example',
    'https://printer.home.arpa',
    'https://device.lan',
    'https://service.corp',
    'https://host.private',
    'https://app.onion',
    'https://alt-network.alt',
    'https://resolver.arpa',
    'https://host.localdomain'
  ];

  for (const url of urls) {
    const errors = validateCapacitorConfig(validConfig({ server: { url } }), { mobileDir });
    assert.ok(errors.length > 0, url + ' doit être rejetée');
  }
});

test('les identifiants intégrés, query strings et fragments sont refusés', () => {
  for (const url of [
    'https://user:password@facturation.sama-cloud.sn',
    'https://facturation.sama-cloud.sn/?token=secret',
    'https://facturation.sama-cloud.sn/#session'
  ]) {
    const errors = validateCapacitorConfig(validConfig({ server: { url } }), { mobileDir });
    assert.ok(errors.length > 0, url + ' doit être rejetée');
  }
});

test('appId, appName, webDir et cleartext doivent être valides', () => {
  const invalid = validConfig({
    appId: 'Sama Facture',
    appName: '',
    webDir: '../missing-public-directory',
    server: { cleartext: true }
  });
  const errors = validateCapacitorConfig(invalid, { mobileDir });
  assert.ok(errors.some(error => error.includes('appId')));
  assert.ok(errors.some(error => error.includes('appName')));
  assert.ok(errors.some(error => error.includes('webDir')));
  assert.ok(errors.some(error => error.includes('cleartext')));
});

test('l’option iOS app-bound est désactivée par défaut (non testable sans appareil)', () => {
  assert.notEqual(baseConfig.ios?.limitsNavigationsToAppBoundDomains, true);
});

test('activer l’option iOS app-bound exige WKAppBoundDomains avec le domaine dans Info.plist', () => {
  const os = require('node:os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-mobile-'));
  try {
    const publicSource = path.join(mobileDir, '..', 'public');
    const publicTarget = path.join(tmp, 'public');
    if (process.platform === 'win32') {
      // Les liens symboliques exigent souvent le mode développeur ou des privilèges
      // administrateur sous Windows ; une copie suffit ici car le validateur ne lit
      // que l’existence du répertoire webDir.
      fs.cpSync(publicSource, publicTarget, { recursive: true });
    } else {
      fs.symlinkSync(publicSource, publicTarget);
    }
    const config = validConfig({ webDir: 'public', ios: { limitsNavigationsToAppBoundDomains: true } });

    // Projet iOS pas encore généré.
    let errors = validateCapacitorConfig(config, { mobileDir: tmp });
    assert.ok(errors.some(error => error.includes('Info.plist est introuvable')));

    const plistDir = path.join(tmp, 'ios', 'App', 'App');
    fs.mkdirSync(plistDir, { recursive: true });
    const plistPath = path.join(plistDir, 'Info.plist');

    // Info.plist sans la déclaration.
    fs.writeFileSync(plistPath, '<plist><dict></dict></plist>');
    errors = validateCapacitorConfig(config, { mobileDir: tmp });
    assert.ok(errors.some(error => error.includes('WKAppBoundDomains')));

    // Mauvais domaine.
    fs.writeFileSync(plistPath, '<plist><dict><key>WKAppBoundDomains</key><array><string>autre.sn</string></array></dict></plist>');
    errors = validateCapacitorConfig(config, { mobileDir: tmp });
    assert.ok(errors.some(error => error.includes('facturation.sama-cloud.sn')));

    // Déclaration correcte.
    fs.writeFileSync(plistPath, '<plist><dict><key>WKAppBoundDomains</key><array><string>facturation.sama-cloud.sn</string></array></dict></plist>');
    assert.deepEqual(validateCapacitorConfig(config, { mobileDir: tmp }), []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
