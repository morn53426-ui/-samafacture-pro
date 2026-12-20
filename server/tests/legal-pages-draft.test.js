'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

const conditions = read('public/conditions.html');
const privacy = read('public/confidentialite.html');
const authRoutes = read('server/routes/auth.js');

describe('Pages légales — brouillon avec champs à fournir', () => {
  test('les deux pages restent marquées comme brouillon à valider', () => {
    for (const page of [conditions, privacy]) {
      assert.match(page, /Modèle à valider avant publication/);
      assert.match(page, /\[À FOURNIR — M-06 date de publication\]/);
      assert.match(page, /\[À FOURNIR\]/);
    }
  });

  test('les CGU contiennent les champs éditeur, commercial et juridique', () => {
    assert.match(conditions, /1\. Mentions légales et éditeur du service/);
    assert.match(conditions, /\[À FOURNIR — L-01 dénomination sociale\]/);
    assert.match(conditions, /\[À FOURNIR — L-04 adresse du siège\]/);
    assert.match(conditions, /\[À FOURNIR — L-05 immatriculation\]/);
    assert.match(conditions, /\[À FOURNIR — L-06 contact\]/);
    assert.match(conditions, /\[À FOURNIR — D-04 âge minimal\]/);
    assert.match(conditions, /\[À FOURNIR — M-01\]/);
    assert.match(conditions, /\[À FOURNIR — M-02\]/);
    assert.match(conditions, /\[À FOURNIR — M-03\]/);
    assert.match(conditions, /\[À FOURNIR — M-04\]/);
    assert.match(conditions, /\[À FOURNIR — M-05\]/);
    assert.match(conditions, /\[À FOURNIR — D-01 droit\s+applicable\]/);
    assert.match(conditions, /\[À FOURNIR — D-01 juridiction compétente\]/);
  });

  test('les CGU ne promettent plus une suppression ou un export immédiats non disponibles', () => {
    assert.doesNotMatch(conditions, /exporter ou les supprimer\s+à tout moment/);
    assert.match(conditions, /Cette réinitialisation ne supprime ni votre compte\s+ni vos identifiants/);
    assert.match(conditions, /elle est refusée lorsque des factures émises, paiements, écritures comptables/);
    assert.match(conditions, /\[À FOURNIR — D-03 procédure export\/clôture/);
  });

  test('la politique de confidentialité contient les champs responsable, hébergement, durées et droits', () => {
    assert.match(privacy, /1\. Responsable du traitement/);
    assert.match(privacy, /\[À FOURNIR — L-01 dénomination sociale\]/);
    assert.match(privacy, /\[À FOURNIR — L-06 contact confidentialité\]/);
    assert.match(privacy, /\[À FOURNIR — H-01 hébergeur et pays/);
    assert.match(privacy, /\[À FOURNIR — H-02 sous-traitants/);
    assert.match(privacy, /\[À FOURNIR — H-03 transferts/);
    assert.match(privacy, /\[À FOURNIR — C-01 durée légale/);
    assert.match(privacy, /\[À FOURNIR — C-04 durée et lieu/);
    assert.match(privacy, /\[À FOURNIR — C-06 durées/);
    assert.match(privacy, /\[À FOURNIR — C-08 durée retenue/);
    assert.match(privacy, /\[À FOURNIR — D-02 délai/);
    assert.match(privacy, /\[À FOURNIR — D-03 procédure/);
    assert.match(privacy, /\[À FOURNIR — bases légales par traitement/);
    assert.match(privacy, /\[À FOURNIR — inventaire des traceurs\]/);
    assert.match(privacy, /9\. Sécurité/);
  });

  test('les versions des documents ne sont pas incrémentées avant validation', () => {
    assert.match(authRoutes, /const TERMS_VERSION = '2026-11-13';/);
    assert.match(authRoutes, /const PRIVACY_VERSION = '2026-11-13';/);
  });
});
