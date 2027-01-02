const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(
  path.join(__dirname, '..', '..', 'public', 'parametres.html'),
  'utf8'
);
// Les styles propres à la page sont externalisés dans public/css/parametres.css (CSP).
const pageHtml = html + '\n' + fs.readFileSync(
  path.join(__dirname, '..', '..', 'public', 'css', 'parametres.css'),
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

test('les paramètres proposent sept vues sans casser le formulaire unique', () => {
  const nav = html.match(/<nav class="workspace-section-nav settings-section-nav"[^>]*>([\s\S]*?)<\/nav>/);
  assert.ok(nav, 'La navigation des paramètres doit être présente.');
  const links = [...nav[1].matchAll(/data-settings-view-link="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(links, [
    'company',
    'invoicing',
    'documents',
    'appearance',
    'subscription',
    'offline',
    'reset'
  ]);
  for (const view of links) assert.match(html, new RegExp('data-settings-panel="' + view + '"'));
  assert.equal((html.match(/<form\b/g) || []).length, 1,
    'Les réglages doivent rester dans le formulaire d’enregistrement existant.');
  assert.ok(html.includes('<form id="entreprise-form">'));
});

test('les coordonnées de l’entreprise sont groupées en grille responsive sans déplacer les champs légaux', () => {
  const start = html.indexOf('<div class="settings-company-fields-grid">');
  const end = html.indexOf('data-settings-panel="invoicing"', start);
  assert.ok(start >= 0 && end > start, 'La grille de coordonnées doit être présente et se trouver dans la vue Entreprise, avant la vue Facturation.');
  const fields = html.slice(start, end);
  for (const id of [
    'entreprise_nom', 'entreprise_adresse', 'entreprise_telephone',
    'entreprise_email', 'entreprise_ninea', 'entreprise_rccm',
    'entreprise_site_web'
  ]) {
    assert.ok(fields.includes('id="' + id + '"'), 'Le champ #' + id + ' doit rester dans la grille.');
  }
  // La banque et le RIB sont désormais dans la vue Facturation, avec les conditions de règlement.
  const invoicingStart = html.indexOf('data-settings-panel="invoicing"');
  const documentsStart = html.indexOf('data-settings-panel="documents"');
  const invoicing = html.slice(invoicingStart, documentsStart);
  for (const id of ['entreprise_banque', 'entreprise_rib', 'entreprise_conditions_reglement']) {
    assert.ok(invoicing.includes('id="' + id + '"'), 'Le champ #' + id + ' doit être dans la vue Facturation.');
  }
  assert.match(pageHtml, /\.settings-company-fields-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(pageHtml, /@media\s*\(max-width:\s*700px\)[\s\S]*?\.settings-company-fields-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(html, /id="entreprise_conditions_reglement"/);
  assert.match(html, /id="entreprise_mentions_legales"/);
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

test('les paramètres proposent une navigation par domaines sans casser le formulaire unique', () => {
  const navStart = html.indexOf('<nav class="workspace-section-nav settings-section-nav"');
  const navEnd = html.indexOf('</nav>', navStart);
  assert.ok(navStart >= 0 && navEnd > navStart, 'La navigation par domaines doit être présente.');
  const links = [...html.slice(navStart, navEnd).matchAll(/href="parametres\.html\?view=([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(links, [
    'company',
    'invoicing',
    'documents',
    'appearance',
    'subscription',
    'offline',
    'reset'
  ]);
  for (const view of links) assert.match(html, new RegExp('data-settings-panel="' + view + '"'));
  assert.equal((html.match(/<form\b/g) || []).length, 1,
    'Les contrôles restent dans le formulaire d’enregistrement existant.');
  assert.ok(html.includes('<form id="entreprise-form">'));
});
