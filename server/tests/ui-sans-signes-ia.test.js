'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.join(__dirname, '..', '..');
const FILES = [
  'public/js/pages/dashboard.js',
  'public/js/pages/abonnement.js',
  'public/js/pages/assistant-ia.js',
  'public/js/pages/facture-ia.js',
  'public/js/facture-templates.js',
  'public/js/sidebar.js',
  'public/js/icons.js',
  'public/assistant-ia.html',
  'public/facture-ia.html',
  'public/finances.html',
  'public/css/assistant-ia.css',
  'public/css/facture-ia.css',
  'public/llms.txt'
];

const SIGNES_PRODUIT_IA = [
  /👋/u,
  /📅/u,
  /\bsparkles\b/,
  /\bwand\b/,
  /Assistant IA/,
  /Facture par IA/,
  /Génération par IA/,
  /Suggéré par l['’]IA/,
  /Réponses générées par IA/,
  /backend IA/,
  /L['’]IA\b/,
  /proposés par l['’]IA/,
  /\bbadge-ia\b/,
  /\bfia-ai-tag\b/,
  /\bfia-field-ai\b/,
  /\bia-avatar-gradient\b/
];

test('l’interface ne présente plus de signes visuels de produit d’IA', () => {
  for (const relative of FILES) {
    const source = fs.readFileSync(path.join(ROOT, relative), 'utf8');
    for (const motif of SIGNES_PRODUIT_IA) {
      assert.doesNotMatch(source, motif,
        relative + ' ne doit plus contenir le marqueur « ' + motif.source + ' »');
    }
  }
});

test('le message d’accueil et les erreurs de l’assistant n’utilisent plus d’emoji décoratif', () => {
  const dashboard = fs.readFileSync(path.join(ROOT, 'public/js/pages/dashboard.js'), 'utf8');
  const assistant = fs.readFileSync(path.join(ROOT, 'public/js/pages/assistant-ia.js'), 'utf8');
  assert.doesNotMatch(dashboard, /Bonjour[^\n]*👋/u);
  assert.doesNotMatch(assistant, /⚠️/u);
});

test('la navigation des outils renvoie vers les pages existantes avec des libellés neutres', () => {
  const sidebar = fs.readFileSync(path.join(ROOT, 'public/js/sidebar.js'), 'utf8');
  assert.match(sidebar, /id: 'assistant-ia', icon: 'message-circle', label: 'Assistant', href: 'assistant-ia\.html'/);
  assert.match(sidebar, /id: 'facture-ia', icon: 'file-plus', label: 'Brouillon de facture', href: 'facture-ia\.html'/);
});

test('l’assistant informe toujours qu’un service d’IA tiers est utilisé', () => {
  const page = fs.readFileSync(path.join(ROOT, 'public/assistant-ia.html'), 'utf8');
  assert.match(page, /class="ia-disclaimer">[^<]*service d’IA tiers \(Anthropic\)/);
});
