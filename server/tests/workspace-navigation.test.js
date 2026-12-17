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

  test('la navigation principale regroupe les destinations en neuf domaines repliables sans doublons OHADA', () => {
    const groups = [...sidebarScript.matchAll(/key: '([^']+)'[^\n]*group: '([^']+)'/g)];
    assert.equal(groups.length, 9, 'Neuf domaines principaux doivent être disponibles.');
    const compactLabels = [...sidebarScript.matchAll(/short: '([^']+)'/g)].map(match => match[1]);
    assert.equal(new Set(compactLabels).size, compactLabels.length,
      'Chaque domaine doit avoir un repère unique dans le rail compact.');
    const groupIcons = [...sidebarScript.matchAll(/key: '[^']+', icon: '([^']+)'/g)].map(match => match[1]);
    assert.equal(groupIcons.length, 9, 'Chaque domaine doit avoir une icône dédiée.');
    const iconDefinitions = new Set(
      [...iconCatalogue.matchAll(/^\s*(?:['"]([^'"]+)['"]|([A-Za-z][\w-]*))\s*:/gm)]
        .map(match => match[1] || match[2])
    );
    for (const icon of groupIcons) {
      assert.ok(iconDefinitions.has(icon), 'Icône de domaine manquante dans icons.js : ' + icon);
    }
    const ids = [...sidebarScript.matchAll(/\{ id: '([^']+)'/g)].map(match => match[1]);
    assert.equal(new Set(ids).size, ids.length, 'Chaque destination possède un identifiant unique.');
    assert.match(sidebarScript, /nav-group-toggle/);
    assert.match(sidebarScript, /nav-group-icon/);
    assert.match(sidebarScript, /nav-group-short[^<]*\$\{Icon/);
    assert.match(sidebarScript, /const sidebarNav = document\.getElementById\('app-navigation'\);\s*if \(sidebarNav\) sidebarNav\.scrollTop = 0/,
      'Le menu doit revenir en haut après son rendu pour ne pas couper le premier domaine.');
    assert.match(sidebarStyles, /text-overflow: ellipsis/);
    assert.match(sidebarStyles, /white-space: nowrap/);
    assert.match(sidebarScript, /aria-controls/);
    assert.match(sidebarScript, /button\.addEventListener\('click'/);
    assert.match(sidebarScript, /comptabilite\.html\?view=overview/);
    assert.match(sidebarScript, /targetFile === 'comptabilite\\.html' \\|\\|/,
      'Le lien OHADA doit rester actif pour toutes les sous-vues du module.');
    for (const view of ['accounts','journals','entries','ledger','balance','statements','reports']) {
      assert.ok(!sidebarScript.includes('comptabilite.html?view=' + view),
        'La vue OHADA ' + view + ' doit rester dans la navigation interne du module.');
    }
    assert.match(sidebarStyles, /\.nav-group-toggle/);
    assert.match(sidebarStyles, /\.sidebar\.is-collapsed \.nav-group-short/);
    assert.match(sidebarStyles, /\.nav-group-items\[hidden\]/);
  });

  test('les groupes de navigation respectent le tactile : survol conditionné, retour d’appui, cible de 44 px', () => {
    // Aucune règle :hover nue sur le bouton de groupe, sinon l'état reste collé après un appui tactile.
    const bareHover = sidebarStyles.split('\n').filter(line =>
      /^\.nav-group-toggle:hover/.test(line));
    assert.deepEqual(bareHover, [], 'Le survol des groupes doit être dans (hover: hover) and (pointer: fine).');
    assert.match(sidebarStyles,
      /@media \(hover: hover\) and \(pointer: fine\)\s*\{\s*\.nav-group-toggle:hover/);
    assert.match(sidebarStyles, /\.nav-group-toggle:active/);
    assert.match(sidebarStyles, /\.nav-group-toggle\s*\{[^}]*-webkit-tap-highlight-color: transparent/);
    assert.match(sidebarStyles,
      /@media \(max-width: 900px\)\s*\{\s*\.nav-group-toggle\s*\{\s*min-height: 44px/);
    assert.match(sidebarStyles, /\.nav-group-toggle:focus-visible/);
    assert.match(sidebarStyles,
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.nav-group-chevron\s*\{\s*transition: none/);
  });

  test('Paramètres reste actif sur son URL historique sans paramètre de vue', () => {
    assert.ok(sidebarScript.includes("targetFile === 'parametres.html' && item.id === 'pro-settings'"),
      'Le lien Paramètres généraux doit être la cible de compatibilité.');
    assert.ok(sidebarScript.includes("activePage === 'parametres'"),
      'La page historique Paramètres doit rendre cette cible active.');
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

});