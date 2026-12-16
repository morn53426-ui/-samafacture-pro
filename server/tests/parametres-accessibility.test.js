const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(
  path.join(__dirname, '..', '..', 'public', 'parametres.html'),
  'utf8'
);

const labelledControlIds = [
  'entreprise_nom',
  'entreprise_adresse',
  'entreprise_telephone',
  'entreprise_email',
  'entreprise_ninea',
  'entreprise_rccm',
  'entreprise_site_web',
  'entreprise_banque',
  'entreprise_rib',
  'entreprise_conditions_reglement',
  'entreprise_mentions_legales',
  'devise',
  'perso_logo_taille',
  'perso_police',
  'perso_taille_texte',
  'perso_epaisseur_texte'
];

const ariaLabelledControlIds = [
  'perso_couleur_principale',
  'perso_couleur_secondaire',
  'perso_couleur_texte'
];

test('les paramètres exposent six vues URL-backed sans multiplier les formulaires', () => {
  const nav = html.match(/<nav class="workspace-section-nav settings-section-nav"[^>]*>([\s\S]*?)<\/nav>/);
  assert.ok(nav, 'La navigation du centre de paramètres doit être présente.');
  const links = [...nav[1].matchAll(/href="parametres\.html\?view=([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(links, ['company', 'billing', 'documents', 'appearance', 'preferences', 'account']);
  for (const view of links) {
    assert.ok(nav[1].includes('data-settings-view-link="' + view + '"'),
      'La vue ' + view + ' doit avoir un état actif adressable.');
  }
  assert.equal((html.match(/<form\b/g) || []).length, 1,
    'Les réglages opérationnels doivent rester dans le formulaire d’enregistrement existant.');
  assert.ok(html.includes('<form id="entreprise-form">'));
});

test('les coordonnées légales restent groupées et les champs de facturation/documents sont séparés', () => {
  const start = html.indexOf('<div class="settings-company-fields-grid">');
  const end = html.indexOf('</div>\n        </section>', start);
  assert.ok(start >= 0 && end > start, 'La grille de coordonnées doit être présente dans la vue Entreprise.');
  const fields = html.slice(start, end);
  for (const id of [
    'entreprise_nom', 'entreprise_adresse', 'entreprise_telephone',
    'entreprise_email', 'entreprise_ninea', 'entreprise_rccm',
    'entreprise_site_web', 'entreprise_banque', 'entreprise_rib'
  ]) {
    assert.ok(fields.includes('id="' + id + '"'), 'Le champ #' + id + ' doit rester dans la grille.');
  }
  assert.match(fields, /class="field settings-field-wide"><label for="entreprise_rib"/);
  assert.match(html, /\.settings-company-fields-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(html, /@media\s*\(max-width:\s*700px\)[\s\S]*?\.settings-company-fields-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  const billingStart = html.indexOf('data-settings-panel="billing"');
  const documentsStart = html.indexOf('data-settings-panel="documents"');
  const appearanceStart = html.indexOf('data-settings-panel="appearance"');
  assert.ok(billingStart >= 0 && documentsStart > billingStart && appearanceStart > documentsStart);
  const billingPanel = html.slice(billingStart, documentsStart);
  const documentsPanel = html.slice(documentsStart, appearanceStart);
  assert.ok(billingPanel.includes('id="devise"'));
  assert.ok(billingPanel.includes('id="entreprise_conditions_reglement"'));
  assert.ok(documentsPanel.includes('id="facture_template"'));
  assert.ok(documentsPanel.includes('id="entreprise_mentions_legales"'));
});


test('les champs de paramètres ont un label HTML explicitement associé', () => {
  for (const id of labelledControlIds) {
    const labelStart = html.indexOf('<label for="' + id + '">');
    assert.notEqual(labelStart, -1, 'Le champ #' + id + ' doit avoir un label associé.');
    const labelEnd = html.indexOf('</label>', labelStart);
    assert.ok(labelEnd > labelStart, 'Le label du champ #' + id + ' doit être fermé.');
    assert.ok(html.slice(labelStart, labelEnd).replace(/<[^>]*>/g, '').trim(),
      'Le label du champ #' + id + ' doit contenir un nom non vide.');
    assert.ok(html.includes('id="' + id + '"'), 'Le contrôle #' + id + ' doit exister.');
  }
});

test('les sélecteurs de couleur ont chacun un nom accessible', () => {
  for (const id of ariaLabelledControlIds) {
    const inputStart = html.indexOf('<input type="color" id="' + id + '"');
    assert.notEqual(inputStart, -1, 'Le sélecteur de couleur #' + id + ' doit exister.');
    const inputEnd = html.indexOf('>', inputStart);
    const inputTag = html.slice(inputStart, inputEnd + 1);
    assert.match(inputTag, /aria-label="[^"]+"/,
      'Le sélecteur de couleur #' + id + ' doit avoir un aria-label non vide.');
  }
});

test('les six rubriques disposent chacune d’un panneau et les anciennes URL restent compatibles', () => {
  const views = fs.readFileSync(
    path.join(__dirname, '..', '..', 'public', 'js', 'workspace-views.js'),
    'utf8'
  );
  const expected = ['company', 'billing', 'documents', 'appearance', 'preferences', 'account'];
  const present = [...new Set([...html.matchAll(/data-settings-panel="([^"]+)"/g)].map(match => match[1]))];
  assert.deepEqual(present, expected);
  for (const key of expected) {
    assert.ok(html.includes('data-settings-view-link="' + key + '"'));
    assert.ok(views.includes(key + ':['), 'Le contrôleur doit définir la vue ' + key + '.');
  }
  assert.match(views, /params\.get\('view'\)\|\|'company'/,
    'Sans query string, l’ouverture doit afficher la rubrique Entreprise.');
  assert.match(views, /subscription:'account',reset:'account',parameters:'billing'/,
    'Les anciennes URL abonnement, reset et paramètres doivent rester reconnues.');
  assert.match(views, /el\.hidden=el\.dataset\.settingsPanel!==view/,
    'Une seule rubrique doit être visible à la fois pour éviter une page longue.');
  assert.doesNotMatch(views, /legacyAllSettings/,
    'L’ancien paramètre ne doit pas réafficher plusieurs rubriques ensemble.');
  assert.ok(html.includes('href="internationalisation.html"'),
    'Les réglages régionaux doivent renvoyer vers l’écran existant.');
  assert.ok(html.includes('id="settings-reset" data-settings-panel="account"'),
    'La réinitialisation reste dans la rubrique Compte et reste identifiée.');
});
