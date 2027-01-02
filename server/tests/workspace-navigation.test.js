'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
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
const workspaceViewsScript = fs.readFileSync(path.join(PUBLIC_DIR, 'js', 'workspace-views.js'), 'utf8');
const sidebarStyles = fs.readFileSync(path.join(PUBLIC_DIR, 'css', 'style.css'), 'utf8');
const enterpriseStyles = fs.readFileSync(path.join(PUBLIC_DIR, 'css', 'enterprise-workspace.css'), 'utf8');
const iconCatalogue = fs.readFileSync(path.join(PUBLIC_DIR, 'js', 'icons.js'), 'utf8');
const visualRecipeSource = fs.readFileSync(path.join(__dirname, 'visual', 'recette-visuelle.js'), 'utf8');
const { readPageWithScripts } = require('./helpers/page-source');

function readPage(file) {
  return readPageWithScripts(file);
}

describe('Navigation et structure des pages métier', () => {
  test('la recette visuelle simule les permissions du propriétaire pour l’espace professionnel', () => {
    assert.ok(visualRecipeSource.includes("if (pathname === '/api/pro/team/companies')"),
      'La fixture doit simuler l’endpoint qui renvoie les permissions du tenant.');
    assert.ok(visualRecipeSource.includes("permissions: ['*']"),
      'La fixture propriétaire doit fournir tous les droits attendus par les vues professionnelles et OHADA.');
  });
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

  // Ces pages chargent style.css mais pas workspace-polish.css : même exigence
  // d'évitement du contenu (WCAG 2.4.1) et même repère focusable.
  for (const file of ['abonnement.html', 'facture-ia.html', 'nouvelle-facture.html']) {
    test(file + ' expose aussi le lien d’évitement et le repère principal', () => {
      const html = fs.readFileSync(path.join(PUBLIC_DIR, file), 'utf8');
      assert.match(html, /class="workspace-skip-link" href="#main-content"/);
      assert.match(html, /<main\b[^>]*id="main-content"[^>]*tabindex="-1"/);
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

  test('la navigation principale regroupe les destinations en sept domaines repliables et des liens directs', () => {
    const groups = [...sidebarScript.matchAll(/key: '([^']+)'[^\n]*group: '([^']+)'/g)];
    assert.equal(groups.length, 7, 'Sept domaines regroupent réellement plusieurs destinations.');
    const compactLabels = [...sidebarScript.matchAll(/short: '([^']+)'/g)].map(match => match[1]);
    assert.equal(new Set(compactLabels).size, compactLabels.length,
      'Chaque domaine doit avoir un repère unique dans le rail compact.');
    const groupIcons = [...sidebarScript.matchAll(/key: '[^']+', icon: '([^']+)'/g)].map(match => match[1]);
    assert.equal(groupIcons.length, 7, 'Chaque domaine doit avoir une icône dédiée.');

    // Un groupe repliable à une seule destination coûte un clic inutile : les domaines
    // à destination unique sont des liens directs.
    const navSource = sidebarScript.match(/const nav = (\[[\s\S]*?\n  \]);/);
    assert.ok(navSource, 'La liste des destinations doit être lisible.');
    const nav = vm.runInNewContext(navSource[1]);
    for (const section of nav.filter(section => section.group)) {
      assert.ok(section.items.length >= 2,
        'Le domaine ' + section.group + ' doit regrouper au moins deux destinations.');
    }
    const directIds = nav.filter(section => !section.group).flatMap(section => section.items.map(item => item.id));
    assert.ok(directIds.includes('comptabilite'),
      'Comptabilité OHADA reste accessible en lien direct');
    assert.match(sidebarScript, /nav\.splice\(accountIndex, 0, \{\s*group: null,/,
      'Groupe & sociétés est un lien direct conditionnel, pas un groupe à un seul élément');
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

  test('le centre de paramètres expose sept vues courtes accessibles et conserve le formulaire historique', () => {
    const html = readPage('parametres.html');
    const navStart = html.indexOf('<nav class="workspace-section-nav settings-section-nav"');
    const navEnd = html.indexOf('</nav>', navStart);
    assert.ok(navStart >= 0 && navEnd > navStart, 'La navigation locale des paramètres doit rester visible.');
    const navHtml = html.slice(navStart, navEnd);
    const links = [...navHtml.matchAll(/data-settings-view-link="([^"]+)"/g)].map(match => match[1]);
    assert.deepEqual(links, ['company', 'invoicing', 'documents', 'appearance', 'subscription', 'offline', 'reset']);

    for (const view of links) {
      assert.ok(html.includes('data-settings-panel="' + view + '"'),
        'La vue ' + view + ' doit disposer d’un panneau dédié.');
      assert.ok(workspaceViewsScript.includes(view + ':['),
        'Le moteur de vues doit connaître la destination ' + view + '.');
    }

    assert.ok(workspaceViewsScript.includes("parameters:'invoicing'"),
      'Les anciennes URL ?view=parameters doivent rester compatibles.');
    assert.ok(workspaceViewsScript.includes('if(nav)nav.hidden=false;'),
      'La navigation locale doit rester disponible dans chaque vue.');
    assert.ok(html.includes('id="entreprise-form"'),
      'Le formulaire d’enregistrement existant doit être conservé.');
    assert.ok(html.includes("Api.put('/auth/entreprise', payload)"),
      'La sauvegarde doit continuer à utiliser la même API.');
    for (const id of [
      'entreprise_nom', 'entreprise_ninea', 'entreprise_rccm', 'entreprise_banque',
      'entreprise_rib', 'entreprise_conditions_reglement', 'entreprise_mentions_legales',
      'devise', 'facture_template', 'perso_police'
    ]) {
      assert.ok(html.includes('id="' + id + '"'), 'Le champ ' + id + ' doit être préservé.');
    }
    assert.ok(html.includes('31 modèles'),
      'Le compteur de modèles doit refléter les 31 modèles réellement définis.');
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
    assert.equal(links.length, 16, 'Les 16 accès (6 domaines + 10 modules) doivent être présents.');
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
    assert.ok(html.includes("Api.get('/pro/team/companies')"),
      'La page doit récupérer les permissions du tenant avant de charger la comptabilité.');
    assert.match(html, /applyAccountingPermissions\(\);\s*async function initializeAccountingAccess\(\)/,
      'La page doit masquer les panneaux immédiatement avant la lecture asynchrone des permissions.');
    assert.ok(html.indexOf('applyAccountingPermissions();') < html.indexOf("Api.get('/pro/team/companies')"),
      'Aucune vue comptable ne doit rester affichée pendant la résolution des droits.');
    assert.ok(html.includes("document.querySelector('.accounting-access-denied')?.remove()"),
      'Le message d’accès restreint doit disparaître lorsque la lecture comptable est autorisée.');
    assert.ok(html.includes("const activeView=document.querySelector('.workspace-module-nav a[data-accounting-view-link][aria-current=\"page\"]')?.dataset.accountingViewLink||'overview'"),
      'La vue précédemment sélectionnée doit être restaurée après validation des droits.');
    assert.ok(html.includes("panel.hidden=panel.dataset.accountingPanel!==activeView"),
      'La restauration doit conserver une seule vue comptable visible.');
    assert.ok(html.includes('function applyAccountingPermissions()'),
      'La page doit masquer les vues comptables sans droit de consultation.');
    assert.ok(html.includes("canAccounting('accounting.write')"),
      'La page doit distinguer les droits de consultation et de modification.');
    assert.ok(html.includes("canWriteAccounting?Api.get('/pro/payments')"),
      'Les API annexes de paiement ne doivent être chargées que pour un rôle autorisé à modifier la comptabilité.');
    assert.ok(html.includes('id="accounting-period-panel"'), 'La vue d’ensemble doit afficher la période comptable.');
    assert.ok(html.includes("Api.get('/pro/accounting/period')"), 'La dernière date clôturée doit être chargée depuis l’API.');
    assert.ok(html.includes("Api.post('/pro/accounting/close-period'"), 'La clôture doit appeler l’API métier dédiée.');
    assert.match(html, /const canClose=canAccounting\('accounting\.close'\)/,
      'La clôture doit utiliser une permission distincte de accounting.write.');
    assert.match(html, /closeForm\.hidden=!canClose/,
      'Le formulaire de clôture doit rester masqué sans permission explicite.');
    assert.match(html, /if\(!canAccounting\('accounting\.close'\)\)/,
      'Le gestionnaire de formulaire doit refuser une action sans accounting.close.');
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
    assert.equal(links.length, 16, 'Les 16 accès (6 domaines + 10 modules) doivent être présents.');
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
      'pro-reports','pro-automation','pro-integrations','pro-audit','pro-security-center'
    ]) {
      assert.ok(links.includes(id), 'Le module ' + id + ' doit rester accessible.');
      assert.ok(html.includes('data-professional-panel="' + id + '"'), 'Le panneau ' + id + ' doit être conservé.');
    }
  });


  test('l’espace professionnel résout les permissions avant les lectures métier', () => {
    const html = readPage('professionnel.html');
    const start = html.indexOf('async function loadWorkspace()');
    const end = html.indexOf('async function copyPaymentLink()', start);
    assert.ok(start >= 0 && end > start, 'Le chargement de l’espace professionnel doit être présent.');
    const loader = html.slice(start, end);
    const failClosed = loader.indexOf('activePermissions = [];');
    const firstPermissionApply = loader.indexOf('applyModulePermissions();');
    const permissionLookup = loader.indexOf("Api.get('/pro/team/companies')");
    const businessRequests = loader.indexOf('const results = await Promise.all');
    assert.ok(failClosed >= 0 && firstPermissionApply > failClosed && firstPermissionApply < permissionLookup,
      'L’interface doit masquer les actions avant de récupérer les permissions.');
    assert.ok(permissionLookup >= 0 && permissionLookup < businessRequests,
      'Les permissions doivent être résolues avant les requêtes métier.');
    assert.match(loader, /activePermissions = Array\.isArray\(companies\.permissions\) \? companies\.permissions : \[\]/,
      'Une réponse sans permissions valides doit rester fermée par défaut.');
    for (const permission of [
      'sales.read', 'payments.read', 'team.read', 'cash.read', 'documents.read',
      'automations.read', 'integrations.read', 'clients.read', 'invoices.read'
    ]) {
      assert.ok(loader.includes("getIfAllowed('" + permission + "'"),
        'Les chargements doivent être conditionnés par ' + permission + '.');
    }
    const dynamicListsRendered = loader.indexOf("setList('webhooks-list'");
    const permissionsReapplied = loader.lastIndexOf('applyModulePermissions();');
    assert.ok(dynamicListsRendered >= 0 && permissionsReapplied > dynamicListsRendered,
      'Les permissions doivent être réappliquées après le rendu des listes d’actions dynamiques.');
  });

  test('les commutateurs d’automatisation sont réservés aux rôles avec automations.manage', () => {
    const html = readPage('professionnel.html');
    const start = html.indexOf('function applyModulePermissions()');
    const end = html.indexOf("el('audit-filters')", start);
    assert.ok(start >= 0 && end > start, 'Le contrôle des permissions des modules doit être présent.');
    const permissions = html.slice(start, end);
    assert.match(permissions, /if \(!can\('automations\.manage'\)\)/,
      'La liste des automatisations doit distinguer lecture et modification.');
    assert.match(permissions, /#automations-list \.pro-switch, #automations-list button/,
      'Les commutateurs et boutons générés doivent être masqués sans droit de gestion.');
    assert.match(permissions, /control\.disabled = true/,
      'Les contrôles dynamiques sans permission doivent également être désactivés.');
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

  test('les dix modules professionnels affichent une icône SVG cohérente', () => {
    const html = readPage('professionnel.html');
    const launcher = html.match(/<section class="pro-module-launcher"[^>]*>([\s\S]*?)<\/section>/);
    assert.ok(launcher);
    assert.equal([...launcher[1].matchAll(/class="ic pro-module-launcher-icon" data-icon=/g)].length, 10);
  });

});