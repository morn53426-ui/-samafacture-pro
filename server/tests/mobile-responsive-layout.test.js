'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC_DIR = path.resolve(__dirname, '../../public');
const { readPageWithScripts } = require('./helpers/page-source');
const clientsHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'clients.html'), 'utf8');
const recurringHtml = readPageWithScripts('factures-recurrentes.html');
const workspaceStyles = fs.readFileSync(path.join(PUBLIC_DIR, 'css', 'workspace-polish.css'), 'utf8');
const mainStyles = fs.readFileSync(path.join(PUBLIC_DIR, 'css', 'style.css'), 'utf8');

test('la recherche Clients conserve une hauteur naturelle sur mobile', () => {
  assert.match(clientsHtml, /class="card workspace-filter-card"/);
  assert.match(clientsHtml, /class="workspace-search-control"/);
  assert.match(
    workspaceStyles,
    /@media\s*\(max-width:\s*640px\)[\s\S]*?\.page-clients \.workspace-filter-card \.workspace-search-control\s*\{[\s\S]*?flex:\s*0 0 auto;[\s\S]*?min-height:\s*48px;/
  );
});

test('le répertoire clients garde les noms lisibles sans masquer les actions', () => {
  assert.match(clientsHtml, /class="table-stack clients-table"/);
  assert.match(mainStyles, /\.clients-table \.client-name \{[^}]*overflow-wrap:\s*break-word;/,
    'Le nom ne doit pas autoriser un calcul de largeur minimale à une lettre.');
  assert.ok(mainStyles.includes('@media (max-width: 1180px)'),
    'Les lignes clients doivent passer en cartes avant de comprimer les colonnes.');
  assert.ok(mainStyles.includes('.page-clients .workspace-data-card > table.clients-table { min-width: 0; }'),
    'La carte clients ne doit pas imposer un tableau plus large que son conteneur en mode cartes.');
  assert.ok(mainStyles.includes('.clients-table td:last-child .btn { width: 100%; }'),
    'Les actions clients doivent rester visibles dans chaque carte.');
  assert.match(mainStyles,
    /@media \(min-width: 1181px\) \{\s*\.page-clients \.workspace-data-card > table \{ min-width: 820px; \}\s*\.clients-table th:first-child,\s*\.clients-table td:first-child \{ min-width: 220px; \}/,
    'En mode tableau, la colonne des noms conserve une largeur minimale lisible.');
});

test('les lignes de factures récurrentes utilisent un tableau identifié pour le responsive', () => {
  assert.match(recurringHtml, /<div id="modal" class="recurrent-invoice-modal[^"]*"/);
  assert.match(workspaceStyles, /body > \.recurrent-invoice-modal\s*\{[\s\S]*?z-index:\s*1300\s*!important/);
  assert.match(recurringHtml, /<table class="recurrent-lines-table">/);
  assert.match(recurringHtml, /class="recurrent-line-article"/);
  assert.match(recurringHtml, /class="ligne-produit"/);
  assert.match(recurringHtml, /class="ligne-designation"/);
});

test('les valeurs financières des lignes ont des libellés mobiles explicites', () => {
  for (const label of ['Quantité', 'Prix unitaire', 'TVA (%)', 'Actions']) {
    assert.ok(
      recurringHtml.includes('data-label="' + label + '"'),
      'Le champ mobile doit afficher le libellé : ' + label
    );
  }
  assert.match(
    workspaceStyles,
    /\.recurrent-lines-table tbody tr\s*\{[\s\S]*?display:\s*grid;[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/
  );
  assert.match(
    workspaceStyles,
    /\.recurrent-lines-table \.recurrent-line-field :is\(input, select\)\s*\{[\s\S]*?display:\s*block;[\s\S]*?width:\s*100%/
  );
});
