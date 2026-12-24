'use strict';

// Organisation du menu latéral : état par défaut identique sur toutes les pages et
// comportement du rail compact. Les assertions de comportement exécutent la fonction
// réellement extraite de public/js/sidebar.js ; le reste garde le contrat visuel.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const sidebar = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'js', 'sidebar.js'), 'utf8');
const styles = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'css', 'style.css'), 'utf8');

function loadSidebarStateDecision() {
  const start = sidebar.indexOf('function sidebarCollapsedFor');
  assert.notEqual(start, -1, 'La décision d’état du menu doit exister.');
  const end = sidebar.indexOf('\n}\n', start);
  assert.ok(end > start, 'La décision d’état du menu doit être fermée.');
  const context = {};
  vm.runInNewContext(
    sidebar.slice(start, end + 2) + '\n;this.sidebarCollapsedFor = sidebarCollapsedFor;',
    context
  );
  return context.sidebarCollapsedFor;
}

describe('Menu latéral — organisation et cohérence', () => {
  test('le même état par défaut s’applique sur toutes les pages', () => {
    const decide = loadSidebarStateDecision();
    assert.equal(decide({ isDesktop: true, isEnterpriseConsole: false, preference: null }), false,
      'sans préférence, le menu complet est affiché par défaut (aucune exception par page)');
    assert.doesNotMatch(sidebar, /activePage !== 'dashboard'/,
      'le repli par défaut ne doit plus dépendre de la page courante');
  });

  test('la préférence enregistrée reste prioritaire', () => {
    const decide = loadSidebarStateDecision();
    assert.equal(decide({ isDesktop: true, isEnterpriseConsole: false, preference: 'true' }), true);
    assert.equal(decide({ isDesktop: true, isEnterpriseConsole: false, preference: 'false' }), false);
  });

  test('le mobile et le centre Groupe gardent leurs règles', () => {
    const decide = loadSidebarStateDecision();
    assert.equal(decide({ isDesktop: false, isEnterpriseConsole: false, preference: 'true' }), false,
      'sur mobile le menu est un tiroir, jamais un rail replié');
    assert.equal(decide({ isDesktop: true, isEnterpriseConsole: true, preference: 'false' }), true,
      'le centre Groupe démarre en rail compact');
  });

  test('le rail compact ne déploie pas les liens et un clic ouvre le menu complet', () => {
    const start = sidebar.indexOf("document.querySelectorAll('.nav-group-toggle')");
    const end = sidebar.indexOf('ensureWorkspaceTopbar();', start);
    assert.ok(start >= 0 && end > start, 'Le gestionnaire des groupes doit exister.');
    const handler = sidebar.slice(start, end);
    assert.match(handler, /const railDesktop = document\.body\.classList\.contains\('sidebar-collapsed'\)/);
    const expand = handler.indexOf('toggleDesktopSidebar();');
    const openGroup = handler.indexOf("button.setAttribute('aria-expanded', 'true')");
    assert.ok(expand >= 0 && openGroup > expand,
      'le rail doit d’abord déployer le menu, puis ouvrir le groupe');

    assert.match(styles, /\.sidebar\.is-collapsed \.nav-group-items\s*\{\s*display: none !important/,
      'un groupe ouvert ne doit jamais déverser ses liens dans le rail');
    assert.match(styles,
      /\.sidebar\.is-collapsed \.nav-group\.is-open \.nav-group-short\s*\{[^}]*background: var\(--emerald\)/,
      'le groupe actif doit rester identifiable dans le rail');
    assert.match(styles,
      /:root body:not\(\.enterprise-console-shell\) #app-sidebar\.sidebar\.is-collapsed\s*\{[^}]*background: var\(--structural-dark-1\) !important/,
      'le rail replié doit reprendre la surface du menu déployé, pas un thème clair séparé (hors console Entreprise)');
  });
});
