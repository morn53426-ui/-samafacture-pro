'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  normalizeApiBaseUrl,
  listHtmlFiles
} = require('./prepare-web-assets');

const MOBILE_DIR = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(MOBILE_DIR, 'capacitor.config.json');

function validateCapacitorConfig(config, options = {}) {
  const errors = [];
  const mobileDir = path.resolve(options.mobileDir || MOBILE_DIR);

  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    return ['Le fichier Capacitor doit contenir un objet JSON.'];
  }

  if (typeof config.appId !== 'string' ||
      !/^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z0-9_-]+)+$/.test(config.appId)) {
    errors.push('appId doit être un identifiant de type domaine inversé (ex. com.samafacturepro.app).');
  }
  if (typeof config.appName !== 'string' || !config.appName.trim()) {
    errors.push('appName doit contenir le nom de l’application.');
  }

  let webDir = null;
  if (typeof config.webDir !== 'string' || !config.webDir.trim()) {
    errors.push('webDir doit désigner le dossier des ressources web embarquées.');
  } else {
    webDir = path.resolve(mobileDir, config.webDir);
    if (!fs.existsSync(webDir) || !fs.statSync(webDir).isDirectory()) {
      errors.push('webDir ne pointe pas vers un dossier généré existant : ' + config.webDir);
      webDir = null;
    }
  }

  if (config.server && Object.prototype.hasOwnProperty.call(config.server, 'url')) {
    errors.push(
      'server.url ne doit pas être défini dans une version distribuée : cette option remplace les ressources locales ' +
      'et sert au live-reload. Utilisez webDir et SUNUPILOT_API_URL.'
    );
  }
  if (!config.server || config.server.cleartext !== false) {
    errors.push('server.cleartext doit être false : le trafic HTTP non chiffré est interdit.');
  }

  if (!webDir) return errors;

  const indexPath = path.join(webDir, 'index.html');
  const buildConfigPath = path.join(webDir, 'native-build-config.json');
  const nativeConfigPath = path.join(webDir, 'js', 'native-config.js');
  const serviceWorkerPath = path.join(webDir, 'sw.js');

  for (const [filePath, label] of [
    [indexPath, 'index.html'],
    [buildConfigPath, 'native-build-config.json'],
    [nativeConfigPath, 'js/native-config.js'],
    [serviceWorkerPath, 'sw.js']
  ]) {
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      errors.push('Ressource mobile manquante : ' + label + '. Exécutez npm run build:web.');
    }
  }

  if (!fs.existsSync(buildConfigPath) || !fs.existsSync(nativeConfigPath)) return errors;

  try {
    const buildConfig = JSON.parse(fs.readFileSync(buildConfigPath, 'utf8'));
    const apiBaseUrl = normalizeApiBaseUrl(buildConfig.apiBaseUrl);
    const nativeConfigSource = fs.readFileSync(nativeConfigPath, 'utf8');

    if (!nativeConfigSource.includes('SAMAFACTURE_API_URL = ' + JSON.stringify(apiBaseUrl))) {
      errors.push('js/native-config.js ne correspond pas à native-build-config.json. Relancez npm run build:web.');
    }
    if (!/SAMAFACTURE_NATIVE_APP\s*=\s*true/.test(nativeConfigSource)) {
      errors.push('js/native-config.js doit activer le mode natif SUNUPILOT_NATIVE_APP.');
    }

    if (fs.existsSync(indexPath)) {
      const indexSource = fs.readFileSync(indexPath, 'utf8');
      const nativeScriptIndex = indexSource.indexOf('<script src="/js/native-config.js"></script>');
      const apiScriptIndex = indexSource.indexOf('js/api.js');
      if (nativeScriptIndex < 0 || (apiScriptIndex >= 0 && nativeScriptIndex > apiScriptIndex)) {
        errors.push('index.html doit charger js/native-config.js avant js/api.js.');
      }
    }

    for (const htmlFile of listHtmlFiles(webDir)) {
      const html = fs.readFileSync(htmlFile, 'utf8');
      if (!html.includes('<script src="/js/native-config.js"></script>')) {
        errors.push(
          'La configuration native est absente de ' + path.relative(webDir, htmlFile) +
          '. Relancez npm run build:web.'
        );
      }
    }

    if (fs.existsSync(serviceWorkerPath)) {
      const swSource = fs.readFileSync(serviceWorkerPath, 'utf8');
      if (!swSource.includes("'/js/native-config.js'") && !swSource.includes('"/js/native-config.js"')) {
        errors.push('Le service worker mobile ne précache pas js/native-config.js.');
      }
    }
  } catch (error) {
    errors.push('Configuration de l’API mobile invalide : ' + error.message);
  }

  return errors;
}

function runPreflight() {
  let config;
  try {
    config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (error) {
    console.error('Impossible de lire mobile/capacitor.config.json : ' + error.message);
    return 1;
  }

  const errors = validateCapacitorConfig(config);
  if (errors.length) {
    console.error('Configuration mobile non prête :');
    for (const error of errors) console.error(' - ' + error);
    console.error('\nExécutez d’abord npm run build:web avec SUNUPILOT_API_URL défini, puis npm run preflight.');
    return 1;
  }

  console.log('Pré-vérification mobile réussie : ressources locales, API HTTPS, appId et webDir valides.');
  return 0;
}

if (require.main === module) {
  process.exitCode = runPreflight();
}

module.exports = { validateCapacitorConfig, runPreflight };
