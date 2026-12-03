const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const sidebar = fs.readFileSync(path.join(root, 'public', 'js', 'sidebar.js'), 'utf8');
const theme = fs.readFileSync(path.join(root, 'public', 'js', 'theme.js'), 'utf8');
const styles = fs.readFileSync(path.join(root, 'public', 'css', 'style.css'), 'utf8');

test('la barre Sunupilot conserve les contrôles et leurs comportements existants', () => {
  const start = sidebar.indexOf('function renderTopbar(');
  const end = sidebar.indexOf('\nlet workspaceNotifications', start);
  assert.ok(start >= 0 && end > start, 'renderTopbar doit rester présent.');
  const template = sidebar.slice(start, end);

  for (const contract of [
    'class="app-topbar-search"',
    'id="workspace-search"',
    'onsubmit="return submitWorkspaceSearch(event)"',
    'id="workspace-notification-toggle"',
    'onclick="toggleWorkspaceNotifications(event)"',
    'id="workspace-notification-panel"',
    'SamaTheme.boutonHtml(\'-topbar\')',
    'href="internationalisation.html"',
    'class="app-topbar-logout"',
    'Api.clearSession(); location.href=\'login.html\';'
  ]) {
    assert.ok(template.includes(contract), 'Contrat barre d’outils manquant : ' + contract);
  }

  assert.match(template, /aria-expanded="false"/);
  assert.match(template, /aria-label="Pays, langue et devise"/);
  assert.match(theme, /function boutonHtml\(idSuffixe\)/);
  assert.match(theme, /localStorage\.setItem\(STORAGE_KEY, theme\)/);
});

test('la finition CSS préserve le clavier, le tactile, le thème sombre et les animations réduites sans toucher au centre Entreprise', () => {
  assert.match(styles, /SUNUPILOT — finition de la barre d’outils/);
  const polishLayer = styles.slice(styles.indexOf('SUNUPILOT — finition de la barre d’outils'));
  assert.ok(
    polishLayer.includes('body:not(.enterprise-console-shell) .app-topbar-account > div:nth-child(2) > strong'),
    'Seul le nom du compte doit recevoir le traitement de troncature.'
  );
  assert.ok(
    polishLayer.includes('body:not(.enterprise-console-shell) .app-topbar-account > div:nth-child(2) > small'),
    'Seul le rôle du compte doit recevoir la hauteur de ligne personnalisée.'
  );
  assert.ok(
    !polishLayer.includes('body:not(.enterprise-console-shell) .app-topbar-account small'),
    'Le résumé du panneau de notifications ne doit pas hériter du style du rôle.'
  );
  assert.ok(
    !polishLayer.includes('body:not(.enterprise-console-shell) .app-topbar-account strong'),
    'Le panneau de notifications ne doit pas hériter du nowrap du nom de compte.'
  );
  for (const selector of [
    'body:not(.enterprise-console-shell) .app-topbar-search:focus-within',
    'body:not(.enterprise-console-shell) .app-notification-toggle:focus-visible',
    'body:not(.enterprise-console-shell) .app-topbar-quick-actions .theme-toggle-btn:focus-visible',
    'body:not(.enterprise-console-shell) .app-topbar-localization:focus-visible',
    'body:not(.enterprise-console-shell) .app-topbar-logout:focus-visible',
    ':root[data-theme="dark"] body:not(.enterprise-console-shell) .app-topbar',
    '@media (hover: hover) and (pointer: fine)',
    '@media (pointer: coarse)',
    '@media (prefers-reduced-motion: reduce)'
  ]) {
    assert.ok(styles.includes(selector), 'Règle de finition manquante : ' + selector);
  }

  assert.match(
    styles,
    /body:not\(\.enterprise-console-shell\) \.app-topbar-search input\s*\{\s*font-size:\s*16px;/
  );
  assert.match(
    styles,
    /body:not\(\.enterprise-console-shell\) \.app-topbar \{/,
    'La modernisation doit être limitée à la barre standard.'
  );
});
