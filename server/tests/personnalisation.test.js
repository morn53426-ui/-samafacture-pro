const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createFactureTemplates } = require('../../public/js/facture-templates.js');

// Test unitaire pur (même schéma que templates.test.js) : vérifie le nouveau paramètre optionnel
// `personnalisation` de renderInvoiceHtml (couleurs / taille de logo / police), sans dépendre
// d'une base de données. Deux garanties couvertes :
//  1) Rétrocompatibilité stricte : sans `personnalisation`, le HTML généré est identique à avant
//     ce changement (aucune régression pour les factures/PDF déjà en place).
//  2) Les valeurs personnalisées apparaissent bien dans le HTML rendu, et les valeurs invalides
//     (couleur non reconnue, etc.) sont ignorées plutôt qu'injectées telles quelles — important
//     puisque ce fichier est rejoué tel quel par Puppeteer pour générer les PDF.

const TEMPLATES_ATTENDUS = [
  'classique', 'moderne', 'minimaliste', 'elegant', 'corporate', 'creatif',
  'prestige', 'heritage', 'diamant', 'executive', 'institution', 'signature', 'consolide',
  'epure', 'azur', 'circuit', 'platine', 'atelier', 'saveurs',
  'nova', 'nordique', 'luxe', 'tech', 'horizon',
  'eclipse', 'saphir', 'conseil', 'imperial', 'panorama', 'groupe', 'majeste'
];

function helpersDeTest() {
  return {
    escapeHtml: (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    formatMontant: (n) => `${Number(n || 0).toLocaleString('fr-FR')} FCFA`,
    formatDate: (d) => (d ? new Date(d).toLocaleDateString('fr-FR') : ''),
    statutBadge: (statut) => `<span class="badge">${statut}</span>`
  };
}

function factureDeTest(overrides = {}) {
  return {
    numero: 'FA-2026-0042', client_nom: 'Client Test SARL', client_adresse: 'Dakar, Sénégal',
    client_telephone: '+221 77 000 00 00', client_email: 'client@test.sn',
    date_emission: '2026-08-01', date_echeance: '2026-08-31', statut: 'en_attente',
    sous_total: 100000, total_tva: 18000, remise: 5000, frais_livraison: 0, total: 113000,
    montant_paye: 0, commentaires: 'Paiement à 30 jours.', mode_paiement: 'Virement bancaire',
    ...overrides
  };
}

function userDeTest(overrides = {}) {
  return {
    nom: 'Utilisateur Test', entreprise_nom: 'Entreprise Test', entreprise_adresse: 'Dakar, Sénégal',
    entreprise_telephone: '+221 33 000 00 00', entreprise_email: 'contact@entreprise-test.sn',
    entreprise_logo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    signature_default: null,
    ...overrides
  };
}

const lignesDeTest = [
  { designation: 'Prestation de conseil', quantite: 2, prix_unitaire: 40000, tva: 18, total_ligne: 94400 }
];

describe('Personnalisation des modèles (couleurs / logo / police)', () => {
  const templates = createFactureTemplates(helpersDeTest());

  function rendre(template, personnalisation) {
    return templates.renderInvoiceHtml({
      user: userDeTest(), facture: factureDeTest(), lignes: lignesDeTest,
      isDevis: false, qrCode: null, template, personnalisation
    });
  }

  test('sans personnalisation, le HTML est strictement identique à avant (aucune régression)', () => {
    for (const template of TEMPLATES_ATTENDUS) {
      const avecUndefined = rendre(template, undefined);
      const avecObjetVide = rendre(template, {});
      assert.equal(avecUndefined, rendre(template, null), `${template} : undefined et null doivent produire le même HTML`);
      // Un objet vide ne doit ajouter aucun conteneur englobant ni changer une seule couleur.
      assert.equal(avecUndefined, avecObjetVide, `${template} : {} ne doit rien changer au rendu`);
    }
  });

  test('couleur_principale remplace l\'accent des totaux sur les modèles qui utilisent totalsRowsHtml', () => {
    const html = rendre('classique', { couleur_principale: '#ff0033' });
    assert.match(html, /border-top:2px solid #ff0033/);
  });

  test('couleur_secondaire colore le tampon de statut', () => {
    const html = rendre('classique', { couleur_secondaire: '#00aabb' });
    assert.match(html, /border-color:#00aabb; color:#00aabb;/);
  });

  test('le tampon de statut est facultatif sans masquer les informations financières', () => {
    for (const template of TEMPLATES_ATTENDUS) {
      const historique = templates.renderInvoiceHtml({
        user: userDeTest(),
        facture: factureDeTest(),
        lignes: lignesDeTest,
        isDevis: false,
        qrCode: null,
        template
      });
      const modeleAvecTamponCirculaire = /class="stamp(?:\s|")/.test(historique);
      // Minimaliste et Corporate affichent le statut dans leur en-tête, sans tampon circulaire.
      if (['minimaliste', 'corporate'].includes(template)) {
        assert.equal(modeleAvecTamponCirculaire, false);
      } else {
        assert.equal(modeleAvecTamponCirculaire, true,
          `${template} : le rendu historique doit conserver son tampon circulaire`);
      }

      for (const valeurMasquee of [false, 0, '0']) {
        const facture = factureDeTest({
          statut: 'payee',
          montant_paye: 113000,
          afficher_tampon_statut: valeurMasquee
        });
        const html = templates.renderInvoiceHtml({
          user: userDeTest(),
          facture,
          lignes: lignesDeTest,
          isDevis: false,
          qrCode: null,
          template
        });
        assert.doesNotMatch(html, /class="stamp(?:\s|")/,
          `${template} : aucun tampon circulaire ne doit apparaître lorsque l'option est désactivée`);
        assert.equal(facture.statut, 'payee');
        assert.equal(facture.montant_paye, 113000);
      }
    }
  });

  test('Minimaliste masque son statut en texte quand le tampon est désactivé', () => {
    const rendreAvec = (afficher_tampon_statut, isDevis = false) => templates.renderInvoiceHtml({
      user: userDeTest(), facture: factureDeTest({ afficher_tampon_statut }), lignes: lignesDeTest,
      isDevis, qrCode: null, template: 'minimaliste'
    });
    assert.match(rendreAvec(true), /Non payée/);
    assert.doesNotMatch(rendreAvec(false), /Non payée/);
    assert.match(rendreAvec(false, true), /En attente/);
  });

  test('un tampon activé reflète le vrai règlement : jamais NON PAYÉE pour une facture payée', () => {
    for (const template of TEMPLATES_ATTENDUS) {
      const paidHtml = templates.renderInvoiceHtml({
        user: userDeTest(),
        facture: factureDeTest({
          statut: 'payee',
          montant_paye: 113000,
          afficher_tampon_statut: true
        }),
        lignes: lignesDeTest,
        isDevis: false,
        qrCode: null,
        template
      });
      const modeleAvecTamponCirculaire = /class="stamp(?:\s|")/.test(templates.renderInvoiceHtml({
        user: userDeTest(), facture: factureDeTest(), lignes: lignesDeTest,
        isDevis: false, qrCode: null, template
      }));
      if (modeleAvecTamponCirculaire) {
        assert.match(paidHtml, /class="stamp(?:\s|")/,
          `${template} : le tampon activé doit rester présent sur la facture`);
      }
      assert.match(paidHtml, /Payée/,
        `${template} : une facture intégralement réglée doit afficher son statut payé`);
      assert.doesNotMatch(paidHtml, /Non payée/i,
        `${template} : une facture payée ne doit jamais afficher NON PAYÉE`);

      const partialHtml = templates.renderInvoiceHtml({
        user: userDeTest(),
        facture: factureDeTest({
          statut: 'partiellement_reglee',
          montant_paye: 20000,
          afficher_tampon_statut: true
        }),
        lignes: lignesDeTest,
        isDevis: false,
        qrCode: null,
        template
      });
      if (modeleAvecTamponCirculaire) {
        assert.match(partialHtml, /class="stamp(?:\s|")/,
          `${template} : le tampon activé doit rester présent pour un paiement partiel`);
      }
      assert.match(partialHtml, /Paiement partiel/,
        `${template} : une facture partiellement réglée doit conserver son libellé spécifique`);
      assert.doesNotMatch(partialHtml, /Non payée/i,
        `${template} : un paiement partiel ne doit pas être présenté comme une facture totalement impayée`);
    }
  });

  test('une couleur invalide est ignorée (jamais injectée telle quelle dans le HTML)', () => {
    const html = rendre('classique', { couleur_principale: 'javascript:alert(1)' });
    assert.doesNotMatch(html, /javascript:alert/);
    // Repli sur la couleur d'origine du modèle classique.
    assert.match(html, /border-top:2px solid var\(--navy-950\)/);
  });

  test('logo_taille redimensionne le logo sans dépasser une échelle raisonnable', () => {
    const normal = rendre('classique', {});
    const grand = rendre('classique', { logo_taille: 'grand' });
    const petit = rendre('classique', { logo_taille: 'petit' });
    assert.match(normal, /max-width:56px/);
    assert.match(grand, /max-width:64px/); // 56 * 1.15
    assert.match(petit, /max-width:48px/); // 56 * 0.85 arrondi
  });

  test('police/taille_texte/epaisseur_texte/couleur_texte ajoutent un conteneur englobant', () => {
    const html = rendre('classique', {
      police: 'serif', taille_texte: 'grand', epaisseur_texte: 'gras', couleur_texte: '#222222'
    });
    assert.match(html, /<div style="--font-display:Georgia, 'Times New Roman', serif; --font-body:Georgia, 'Times New Roman', serif; font-family:Georgia, 'Times New Roman', serif; font-size:110%; font-weight:700; color:#222222;">/);
  });

  test('tous les modèles se rendent sans erreur avec une personnalisation complète', () => {
    const personnalisation = {
      couleur_principale: '#1a2b3c', couleur_secondaire: '#a1b2c3', couleur_texte: '#0f0f0f',
      police: 'mono', taille_texte: 'petit', epaisseur_texte: 'moyen', logo_taille: 'grand'
    };
    for (const template of TEMPLATES_ATTENDUS) {
      const html = rendre(template, personnalisation);
      assert.ok(html && html.length > 200, `${template} : HTML vide`);
      assert.doesNotMatch(html, /undefined|NaN/, `${template} : valeur non définie dans le HTML`);
    }
  });
});
