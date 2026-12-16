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
const workspaceViewsScript = fs.readFileSync(path.join(PUBLIC_DIR, 'js', 'workspace-views.js'), 'utf8');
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

  test('le centre de paramètres expose six vues courtes accessibles et conserve le formulaire historique', () => {
    const html = readPage('parametres.html');
    const navStart = html.indexOf('<nav class="workspace-section-nav settings-section-nav"');
    const navEnd = html.indexOf('</nav>', navStart);
    assert.ok(navStart >= 0 && navEnd > navStart, 'La navigation locale des paramètres doit rester visible.');
    const navHtml = html.slice(navStart, navEnd);
    const links = [...navHtml.matchAll(/data-settings-view-link="([^"]+)"/g)].map(match => match[1]);
    assert.deepEqual(links, ['company', 'invoicing', 'documents', 'appearance', 'subscription', 'reset']);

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

  test('la galerie des modèles prend en charge la recherche et les filtres sans contourner les formules', () => {
    const html = readPage('parametres.html');
    assert.ok(html.includes('id="invoice-template-search"'),
      'Un champ de recherche dédié doit être disponible.');
    assert.ok(html.includes('id="invoice-template-filter-status"'),
      'Le nombre de résultats doit être annoncé aux technologies d’assistance.');
    assert.ok(html.includes('id="invoice-template-empty"'),
      'Un état vide doit être affiché quand aucun modèle ne correspond.');

    const filters = [...html.matchAll(/data-template-filter="([^"]+)"/g)].map(match => match[1]);
    assert.deepEqual(filters, ['all', 'all-plans', 'pro', 'enterprise']);
    for (const filter of filters) {
      assert.ok(html.includes('data-template-filter-count="' + filter + '"'),
        'Le compteur du filtre ' + filter + ' doit être présent.');
    }

    const metaStart = html.indexOf('const INVOICE_TEMPLATE_META = [');
    const metaEnd = html.indexOf('\\n  ];', metaStart);
    assert.ok(metaStart >= 0 && metaEnd > metaStart, 'Le catalogue des modèles doit être lisible.');
    const metadata = html.slice(metaStart, metaEnd);
    const entries = [...metadata.matchAll(/\\{ id: '([^']+)', name: '([^']+)', description: '([^']+)', tier: '([^']+)' \\}/g)];
    assert.equal(entries.length, 31, 'Le catalogue doit contenir 31 modèles.');
    assert.equal(entries.filter(entry => entry[4] === 'all').length, 13, 'Treize modèles sont inclus dans tous les plans.');
    assert.equal(entries.filter(entry => entry[4] === 'pro').length, 6, 'Six modèles sont réservés au plan Pro.');
    assert.equal(entries.filter(entry => entry[4] === 'enterprise').length, 12, 'Douze modèles sont réservés au plan Entreprise.');

    assert.ok(html.includes('function normalizeInvoiceTemplateSearch(value)'),
      'La recherche doit normaliser les accents et la casse.');
    assert.ok(html.includes('function matchesInvoiceTemplateFilter(meta, filter)'),
      'Le filtrage doit distinguer les modèles inclus, Pro et Entreprise.');
    assert.ok(html.includes('card.hidden = !matches;'),
      'Le filtre doit masquer uniquement les cartes qui ne correspondent pas.');
    assert.ok(html.includes('const allowed = canUseInvoiceTemplate(plan, meta.id)'),
      'La recherche ne doit pas remplacer le contrôle d’accès par formule.');
    assert.ok(html.includes('openInvoiceTemplatePreview(button.dataset.openTemplatePreview, button)'),
      'L’aperçu A4 doit rester accessible après filtrage.');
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