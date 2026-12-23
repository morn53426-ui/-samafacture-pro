'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');

const MOBILE_DIR = path.resolve(__dirname, '..');
const DEFAULT_SOURCE_DIR = path.resolve(MOBILE_DIR, '..', 'public');
const DEFAULT_OUTPUT_DIR = path.join(MOBILE_DIR, 'www');
const RESERVED_SUFFIXES = [
  'localhost', 'local', 'internal', 'intranet', 'lan', 'home', 'home.arpa',
  'corp', 'private', 'test', 'example', 'invalid', 'alt', 'onion', 'arpa', 'localdomain'
];
const PLACEHOLDER_HOSTS = [
  'votredomaine.com', 'example.com', 'example.org', 'example.net'
];

function normalizeApiBaseUrl(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Définissez SUNUPILOT_API_URL, par exemple https://api.votre-domaine.sn/api.');
  }

  let url;
  try {
    url = new URL(value.trim());
  } catch (_) {
    throw new Error('SUNUPILOT_API_URL doit être une URL HTTPS valide.');
  }

  const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  if (url.protocol !== 'https:') {
    throw new Error('SUNUPILOT_API_URL doit utiliser HTTPS.');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('SUNUPILOT_API_URL ne doit contenir ni identifiants, ni paramètres, ni fragment.');
  }
  if (!hostname.includes('.') || net.isIP(hostname) !== 0) {
    throw new Error('SUNUPILOT_API_URL doit utiliser un nom de domaine DNS public, pas une adresse IP.');
  }
  if (PLACEHOLDER_HOSTS.some((host) => hostname === host || hostname.endsWith('.' + host)) ||
      RESERVED_SUFFIXES.some((suffix) => hostname === suffix || hostname.endsWith('.' + suffix))) {
    throw new Error('SUNUPILOT_API_URL utilise un domaine réservé, local ou fictif.');
  }

  const apiPath = url.pathname.replace(/\/+$/, '');
  if (apiPath !== '' && apiPath !== '/api') {
    throw new Error('SUNUPILOT_API_URL doit désigner la racine de l’API (/api), sans autre chemin.');
  }

  return url.origin + '/api';
}

function listFiles(rootDir) {
  const files = [];
  function visit(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(fullPath);
      else if (entry.isFile()) files.push(fullPath);
    }
  }
  visit(rootDir);
  return files.sort();
}

function listHtmlFiles(rootDir) {
  return listFiles(rootDir).filter((file) => /\.html?$/i.test(file));
}

function injectNativeConfig(html, fileName) {
  const scriptTag = '<script src="/js/native-config.js"></script>';
  if (html.includes(scriptTag)) return html;

  const head = /<head\b[^>]*>/i;
  if (!head.test(html)) {
    throw new Error('La page ' + fileName + ' ne contient pas de balise <head> ; injection native impossible.');
  }
  return html.replace(head, (match) => match + '\n' + scriptTag);
}

function bundleFingerprint(rootDir) {
  const hash = crypto.createHash('sha256');
  for (const file of listFiles(rootDir)) {
    if (path.relative(rootDir, file).split(path.sep).join('/') === 'sw.js') continue;
    const relative = path.relative(rootDir, file).split(path.sep).join('/');
    hash.update(relative);
    hash.update('\0');
    hash.update(fs.readFileSync(file));
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 16);
}

function addNativeConfigToServiceWorker(swPath, fingerprint) {
  if (!fs.existsSync(swPath)) {
    throw new Error('public/sw.js est absent : impossible de préparer le cache hors ligne mobile.');
  }

  let source = fs.readFileSync(swPath, 'utf8');
  const shellFiles = /const\s+SHELL_FILES\s*=\s*\[([\s\S]*?)\];/.exec(source);
  if (!shellFiles) {
    throw new Error('La liste SHELL_FILES de public/sw.js est introuvable.');
  }
  if (!shellFiles[1].includes("'/js/native-config.js'") &&
      !shellFiles[1].includes('"/js/native-config.js"')) {
    const index = shellFiles.index + shellFiles[0].lastIndexOf(']');
    source = source.slice(0, index) + "  '/js/native-config.js',\n" + source.slice(index);
  }

  const cacheName = /const\s+CACHE_NAME\s*=\s*(['"])([^'"]+)\1/.exec(source);
  if (!cacheName) throw new Error('CACHE_NAME est introuvable dans public/sw.js.');
  source = source.replace(cacheName[0], "const CACHE_NAME = '" + cacheName[2] + '-native-' + fingerprint + "'");

  const pagesCache = /const\s+PAGES_CACHE\s*=\s*(['"])([^'"]+)\1/.exec(source);
  if (pagesCache) {
    source = source.replace(pagesCache[0], "const PAGES_CACHE = '" + pagesCache[2] + '-native-' + fingerprint + "'");
  }

  fs.writeFileSync(swPath, source, 'utf8');
}

function prepareMobileWebAssets(options = {}) {
  const sourceDir = path.resolve(options.sourceDir || DEFAULT_SOURCE_DIR);
  const outputDir = path.resolve(options.outputDir || DEFAULT_OUTPUT_DIR);
  const apiBaseUrl = normalizeApiBaseUrl(
    options.apiUrl === undefined ? process.env.SUNUPILOT_API_URL : options.apiUrl
  );

  if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
    throw new Error('Le dossier source public/ est introuvable : ' + sourceDir);
  }
  if (sourceDir === outputDir || outputDir.startsWith(sourceDir + path.sep)) {
    throw new Error('Le dossier de sortie mobile/www ne peut pas être situé dans public/.');
  }
  if (!fs.existsSync(path.join(sourceDir, 'index.html'))) {
    throw new Error('public/index.html est introuvable.');
  }

  // Toujours repartir des sources : aucun fichier généré ne doit réécrire public/.
  fs.rmSync(outputDir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(outputDir), { recursive: true });
  fs.cpSync(sourceDir, outputDir, { recursive: true });

  const htmlFiles = listHtmlFiles(outputDir);
  if (htmlFiles.length === 0) throw new Error('Aucune page HTML trouvée dans public/.');

  for (const file of htmlFiles) {
    const html = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, injectNativeConfig(html, path.relative(outputDir, file)), 'utf8');
  }

  const jsDir = path.join(outputDir, 'js');
  fs.mkdirSync(jsDir, { recursive: true });
  const configSource = [
    "'use strict';",
    "(function (root) {",
    "  root.SAMAFACTURE_API_URL = " + JSON.stringify(apiBaseUrl) + ";",
    "  root.SAMAFACTURE_NATIVE_APP = true;",
    "})(window);",
    ''
  ].join('\n');
  fs.writeFileSync(path.join(jsDir, 'native-config.js'), configSource, 'utf8');
  fs.writeFileSync(
    path.join(outputDir, 'native-build-config.json'),
    JSON.stringify({ apiBaseUrl }, null, 2) + '\n',
    'utf8'
  );

  const fingerprint = bundleFingerprint(outputDir);
  addNativeConfigToServiceWorker(path.join(outputDir, 'sw.js'), fingerprint);

  return { outputDir, apiBaseUrl, htmlFiles: htmlFiles.length, fingerprint };
}

if (require.main === module) {
  try {
    const result = prepareMobileWebAssets();
    console.log('Ressources mobiles préparées dans ' + result.outputDir);
    console.log('API configurée : ' + result.apiBaseUrl);
    console.log(result.htmlFiles + ' pages HTML configurées pour Capacitor.');
    console.log('Identifiant du bundle : ' + result.fingerprint);
  } catch (error) {
    console.error('Préparation mobile impossible : ' + error.message);
    process.exitCode = 1;
  }
}

module.exports = {
  normalizeApiBaseUrl,
  listFiles,
  listHtmlFiles,
  injectNativeConfig,
  bundleFingerprint,
  prepareMobileWebAssets
};
