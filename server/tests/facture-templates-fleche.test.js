'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createFactureTemplates } = require('../../public/js/facture-templates.js');

const moteur = createFactureTemplates({
  escapeHtml: (v) => String(v ?? ''),
  formatMontant: (v) => String(v),
  formatDate: (v) => String(v || '—'),
  statutBadge: () => ''
});

const NOTE = 'Livraison Dakar → Thiès';
const rendre = (template) => moteur.renderInvoiceHtml({
  user: { nom: 'Test' },
  facture: { numero: 'F-1', client_nom: 'Client', date_emission: '2026-12-01',
    date_echeance: '2026-12-31', commentaires: NOTE, total: 100 },
  lignes: [], isDevis: false, template
});

test('une flèche saisie dans les notes n’est jamais transformée en dates', () => {
  const templates = ['classique', 'moderne', 'minimaliste', 'elegant', 'corporate', 'creatif',
    'prestige', 'heritage', 'diamant', 'executive', 'institution', 'signature', 'consolide',
    'epure', 'azur', 'circuit', 'platine', 'atelier', 'saveurs', 'nova', 'nordique', 'luxe',
    'tech', 'horizon', 'eclipse', 'saphir', 'conseil', 'imperial', 'panorama', 'groupe', 'majeste'];
  for (const template of templates) {
    const html = rendre(template);
    assert.doesNotMatch(html, /Date d’émission :<\/span> Livraison/, template);
    if (html.includes('Livraison')) assert.ok(html.includes(NOTE), template);
  }
});

test('le modèle Créatif nomme toujours les deux dates', () => {
  const html = rendre('creatif');
  assert.match(html, /Date d’émission :<\/span> 2026-12-01<br\/><span>Échéance de paiement :<\/span> 2026-12-31/);
});
