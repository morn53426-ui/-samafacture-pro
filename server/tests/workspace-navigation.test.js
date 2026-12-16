'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describe, test } = require('node:test');

const PUBLIC_DIR = path.resolve(__dirname, '../../public');
const pages = [
  'factures.html',
  'devis.html',
  'clients.html',
  'produits.html',
  'achats.html',
  'comptabilite.html',
  'depenses.html',
  'rapports.html',
  'crm.html',
  'automatisations.html',
  'paiements-professionnels.html',
  'parametres.html',
  'factures-recurrentes.html',
  'assistant-ia.html',
  'internationalisation.html',
  'finances.html'
];

const sidebarScript = fs.readFileSync(path.join(PUBLIC_DIR, 'js', 'sidebar.js'), 'utf8');
const sidebarStyles = fs.readFileSync(path.join(PUBLIC_DIR, 'css', 'style.css'), 'utf8');
const enterpriseStyles = fs.readFileSync(path.join(PUBLIC_DIR, 'css', 'enterprise-workspace.css'), 'utf8');
const iconCatalogue = fs.readFileSync(path.join(PUBLIC_DIR, 'js', 'icons.js'), 'utf8');

function readPage(file) {
  return fs.readFileSync(path.join(PUBLIC_DIR, file), 'utf8');
}

describe('Navigation et structure des pages métier', () => {
  for (const file of pages) {
    test(file + ' expose le même point d’accès au contenu principal', () => {
      const html = readPage(file);
      assert.match(html, /css\/workspace-polish\.css/,
        'La feuille de style commune doit être chargée.');
      assert.match(html, /class="workspace-skip-link" href="#main-content"/,
        'Un lien clavier doit permettre de passer directement au contenu.');
      assert.match(html, /<main\b[^>]*id="main-content"[^>]*tabindex="-1"/,
        'Le contenu principal doit être un repère focusable.');
    });
  }


  test('le centre Entreprise aligne le rail et le contenu sur la largeur responsive', () => {
    assert.ok(enterpriseStyles.includes('width: var(--sidebar-collapsed-w) !important'));
    assert.ok(enterpriseStyles.includes('width: calc(100% - var(--sidebar-collapsed-w))'));
    assert.ok(enterpriseStyles.includes('margin-left: var(--sidebar-collapsed-w) !important'));
  });




  test('le bandeau Entreprise reste sur une seule rangée sur écran intermédiaire', () => {
    assert.ok(enterpriseStyles.includes('@media (min-width: 901px) and (max-width: 1100px)'));
    assert.ok(enterpriseStyles.includes('flex-wrap: nowrap !important'));
    assert.ok(enterpriseStyles.includes('height: 54px'));
    assert.ok(enterpriseStyles.includes('min-width: 118px'));
  });

  test('toutes les icônes appelées par la navigation existent dans le catalogue SVG', () => {
    const definitions = new Set(
      [...iconCatalogue.matchAll(/^\s*(?:['"]([^'"]+)['"]|([A-Za-z][\w-]*))\s*:/gm)]
        .map(match => match[1] || match[2])
    );
    const used = new Set([
      ...[...sidebarScript.matchAll(/\bIcon\(([^)]*)\)/g)]
        .flatMap(([, args]) => [...args.matchAll(/['"]([^'"]+)['"]/g)].map(match => match[1])),
      ...[...sidebarScript.matchAll(/\bicon:\s*['"]([^'"]+)['"]/g)].map(match => match[1])
    ]);

    assert.ok(definitions.size > 0, 'Le catalogue SVG doit contenir des icônes.');
    assert.ok(used.size > 0, 'La navigation doit référencer des icônes.');
    for (const name of used) {
      assert.ok(definitions.has(name), 'Icône manquante dans icons.js : ' + name);
    }
  });

  test('la navigation ne plante pas quand le stockage local ou le point de montage manque', () => {
    assert.match(sidebarScript, /try\s*\{\s*return localStorage\.getItem\('sf_company_group_member'\) === 'true';\s*\}\s*catch\s*\{\s*return false;/);
    assert.match(sidebarScript, /const sidebarRoot = document\.getElementById\('sidebar-root'\);\s*if \(sidebarRoot\) sidebarRoot\.outerHTML = html;/);
  });

  test('Achats & stocks permet de rejoindre directement chacune des opérations', () => {
    const html = readPage('achats.html');
    const nav = html.match(/<nav class="workspace-section-nav"[^>]*>([\s\S]*?)<\/nav>/);
    assert.ok(nav, 'La navigation rapide des opérations doit être présente.');
    const links = [...nav[1].matchAll(/href="#([^"]+)"/g)].map(match => match[1]);
    assert.equal(links.length, 7, 'Les sept opérations doivent être accessibles.');
    for (const id of links) {
      assert.match(html, new RegExp('\\bid="' + id + '"'),
        'Le raccourci #' + id + ' doit cibler une section existante.');
    }
  });

  test('l’espace professionnel relie les six domaines aux modules OHADA et Achats existants', () => {
    const html = readPage('professionnel.html');
    const navStart = html.indexOf('<nav class="pro-workspace-guide"');
    const navEnd = html.indexOf('</nav>', navStart);
    assert.ok(navStart >= 0 && navEnd > navStart, 'Le guide des domaines doit être présent.');
    const navHtml = html.slice(navStart, navEnd);
    const groups = [...navHtml.matchAll(/class="pro-workspace-guide-group"/g)];
    assert.equal(groups.length, 6, 'Les six espaces professionnels doivent être visibles.');
    const links = [...navHtml.matchAll(/href="([^"]+)"/g)].map(match => match[1]);
    assert.equal(links.length, 6, 'Les six accès professionnels doivent être présents.');
    for (const destination of [
      'parametres.html?view=company','parametres.html?view=parameters',
      'professionnel.html?view=users','professionnel.html?view=roles',
      'internationalisation.html','professionnel.html?view=configurations'
    ]) {
      assert.ok(links.includes(destination), 'La destination ' + destination + ' doit être accessible.');
      assert.ok(fs.existsSync(path.join(PUBLIC_DIR, destination.split('?')[0])), 'La page ' + destination + ' doit exister.');
    }
  });

  test('la navigation des domaines professionnels est défilable au clavier sur mobile', () => {
    const html = readPage('professionnel.html');
    const grid = html.match(/<div class="pro-workspace-guide-grid(?: [^"]*)?"([^>]*)>/);
    assert.ok(grid, 'Le rail des domaines professionnels doit être présent.');
    assert.match(grid[1], /role="region"/);
    assert.match(grid[1], /tabindex="0"/);
    assert.match(grid[1], /aria-label=/);
    assert.match(html, /défilement horizontal sur mobile/);
    assert.ok(enterpriseStyles.includes('@media (max-width: 560px)'));
    assert.ok(enterpriseStyles.includes('grid-auto-flow: column'));
    assert.ok(enterpriseStyles.includes('grid-auto-columns: min(84vw, 300px)'));
    assert.ok(enterpriseStyles.includes('overflow-x: auto'));
    assert.ok(enterpriseStyles.includes('scroll-snap-type: x proximity'));
    assert.ok(enterpriseStyles.includes('.pro-workspace-guide-grid:focus-visible'));
  });

  test('le plan de comptes OHADA peut être consulté et complété depuis son écran', () => {
    const html = readPage('comptabilite.html');
    assert.match(html, /id="accounting-accounts"/);
    assert.match(html, /id="accounts-list"/);
    assert.match(html, /id="account-form"/);
    assert.match(html, /Api\.post\('\/pro\/accounting\/accounts'/);
    assert.match(html, /plan préchargé est un socle de démarrage simplifié/i);
  });

  test('Comptabilité OHADA expose huit vues accessibles par URL', () => {
    const html = readPage('comptabilite.html');
    const nav = html.match(/<nav class="workspace-module-nav"[^>]*>([\s\S]*?)<\/nav>/);
    assert.ok(nav, 'La navigation par pages OHADA doit être présente.');
    const links = [...nav[1].matchAll(/href="comptabilite\.html\?view=([^"]+)"/g)].map(match => match[1]);
    assert.deepEqual(links, ['overview','accounts','journals','entries','ledger','balance','statements','reports']);
    for (const view of links) {
      assert.ok(html.includes('data-accounting-panel="' + view + '"'),
        'La vue ' + view + ' doit disposer d’un panneau dédié.');
    }
  });
  test('l’espace professionnel relie les domaines aux modules OHADA et Achats existants', () => {
    const html = readPage('professionnel.html');
    const navStart = html.indexOf('<nav class="pro-workspace-guide"');
    const navEnd = html.indexOf('</nav>', navStart);
    assert.ok(navStart >= 0 && navEnd > navStart, 'Le guide des domaines doit être présent.');
    const navHtml = html.slice(navStart, navEnd);
    const groups = [...navHtml.matchAll(/class="pro-workspace-guide-group"/g)];
    assert.equal(groups.length, 6, 'Les six espaces professionnels doivent être visibles.');
    const links = [...navHtml.matchAll(/href="([^"]+)"/g)].map(match => match[1]);
    assert.equal(links.length, 6, 'Les six accès professionnels doivent être présents.');
    for (const destination of [
      'parametres.html?view=company','parametres.html?view=parameters',
      'professionnel.html?view=users','professionnel.html?view=roles',
      'internationalisation.html','professionnel.html?view=configurations'
    ]) {
      assert.ok(links.includes(destination), 'La destination ' + destination + ' doit être accessible.');
      assert.ok(fs.existsSync(path.join(PUBLIC_DIR, destination.split('?')[0])), 'La page ' + destination + ' doit exister.');
    }
  });
  test('tous les modules professionnels historiques restent accessibles depuis la vue d’ensemble', () => {
    const html = readPage('professionnel.html');
    const launcher = html.match(/<section class="pro-module-launcher"[^>]*>([\s\S]*?)<\/section>/);
    assert.ok(launcher, 'La vue d’ensemble doit proposer un accès aux modules opérationnels.');
    const links = [...launcher[1].matchAll(/href="professionnel\.html\?view=([^"]+)"/g)].map(match => match[1]);
    for (const id of [
      'pro-sales','pro-clients','pro-payments','pro-management','pro-documents',
      'pro-reports','pro-automation','pro-integrations','pro-audit'
    ]) {
      assert.ok(links.includes(id), 'Le module ' + id + ' doit rester accessible.');
      assert.ok(html.includes('data-professional-panel="' + id + '"'), 'Le panneau ' + id + ' doit être conservé.');
    }
  });


  test('Achats & stocks charge chaque domaine après résolution de ses permissions', () => {
    const html = readPage('achats.html');
    const start = html.indexOf('async function loadAll()');
    const end = html.indexOf("$('supplier-form').addEventListener", start);
    assert.ok(start >= 0 && end > start, 'Le chargement des achats doit être présent.');
    const loader = html.slice(start, end);
    const permissions = loader.indexOf("Api.get('/pro/team/companies')");
    const reads = loader.indexOf('const results=await Promise.all');
    assert.ok(permissions >= 0 && reads > permissions,
      'Les permissions du tenant doivent précéder les lectures d’achats et de stocks.');
    for (const permission of ['purchasing.read', 'products.read', 'inventory.read']) {
      assert.ok(loader.includes("getIfAllowed('" + permission + "'"),
        'Les lectures doivent être filtrées par ' + permission + '.');
    }
    assert.match(html, /setHidden\('supplier-form',!can\('purchasing\.write'\)\)/);
    assert.match(html, /setHidden\('adjustment-form',!can\('inventory\.write'\)\)/);
    assert.match(html, /setHidden\('buying-adjustments',!can\('inventory\.write'\)\|\|!can\('products\.read'\)\)/);
    assert.match(html, /can\('purchasing\.write'\)&&can\('products\.read'\)/);
    assert.match(html, /if\(!can\('purchasing\.write'\)\)return/);
    assert.match(html, /if\(!can\('inventory\.write'\)\)return/);
  });

  test('Automatisations distingue consultation et gestion des règles', () => {
    const html = readPage('automatisations.html');
    const start = html.indexOf('async function load()');
    const end = html.indexOf("$('automation-form').addEventListener", start);
    assert.ok(start >= 0 && end > start, 'Le chargement des automatisations doit être présent.');
    const loader = html.slice(start, end);
    const permissionLookup = loader.indexOf("Api.get('/pro/team/companies')");
    const automationRead = loader.indexOf("Api.get('/pro/automations')");
    assert.ok(permissionLookup >= 0 && automationRead > permissionLookup,
      'Les permissions doivent être récupérées avant le registre des automatisations.');
    assert.match(html, /\$\('automation-create-section'\)\.hidden=!canManage/);
    assert.match(html, /if\(!can\('automations\.manage'\)\)return/);
    assert.match(html, /can\('automations\.manage'\)\?/,
      'Les actions d’activation et de suppression doivent être réservées à la gestion.');
  });

  test('Paiements professionnels sépare les droits de configuration marchand et de checkout', () => {
    const html = readPage('paiements-professionnels.html');
    const start = html.indexOf('async function initializePaymentWorkspace()');
    const end = html.indexOf('initializePaymentWorkspace().catch', start);
    assert.ok(start >= 0 && end > start, 'L’initialisation des paiements doit être présente.');
    const init = html.slice(start, end);
    assert.ok(init.indexOf("Api.get('/pro/team/companies')") < init.indexOf('Promise.all'),
      'Les permissions doivent précéder le chargement des comptes marchands et des factures.');
    assert.match(html, /can\('integrations\.manage'\)/);
    assert.match(html, /canCheckout=can\('invoices\.read'\)&&can\('payments\.write'\)/);
    assert.match(html, /if\(!can\('integrations\.manage'\)\)return/);
    assert.match(html, /if\(!can\('payments\.write'\)\|\|!can\('invoices\.read'\)\)return/);
  });

  test('la synthèse OHADA affiche une évolution mensuelle issue des écritures réelles', () => {
    const html = readPage('comptabilite.html');
    assert.match(html, /id="accounting-evolution-chart"/);
    assert.match(html, /async function loadAccountingEvolution\(\)/);
    assert.match(html, /Api\.get\('\/pro\/accounting\/evolution\?from='/);
    assert.match(html, /renderEvolutionChart\(evolution\)/);
    assert.match(html, /data-icon="trending-up"/);
  });

  test('les neuf modules professionnels affichent une icône SVG cohérente', () => {
    const html = readPage('professionnel.html');
    const launcher = html.match(/<section class="pro-module-launcher"[^>]*>([\s\S]*?)<\/section>/);
    assert.ok(launcher);
    assert.equal([...launcher[1].matchAll(/class="ic pro-module-launcher-icon" data-icon=/g)].length, 9);
  });

  test('les cinq contrôles CI couvrent la branche OHADA et sa PR dépendante', () => {
    const workflowFiles = [
      '.github/workflows/audit-statique.yml',
      '.github/workflows/lint.yml',
      '.github/workflows/package-source-zip.yml',
      '.github/workflows/secret-scan.yml',
      '.github/workflows/test.yml'
    ];
    for (const workflow of workflowFiles) {
      const content = fs.readFileSync(path.resolve(__dirname, '../../', workflow), 'utf8');
      const pullRequestBranches = content.split(/\r?\n/)
        .find(line => /^\s*branches:/.test(line));
      assert.ok(pullRequestBranches, workflow + ' doit déclarer les branches pull_request.');
      assert.ok(pullRequestBranches.includes('ux/ohada-professional-pages-20261215'),
        workflow + ' doit accepter la branche cible OHADA.');
      assert.ok(pullRequestBranches.includes('fix/standalone-module-permission-guards-20261216'),
        workflow + ' doit accepter la branche cible de la PR checkout dépendante.');
    }
  });

});