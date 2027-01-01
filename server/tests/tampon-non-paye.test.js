const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const request = require('supertest');
const puppeteer = require('puppeteer');
const { createFactureTemplates } = require('../../public/js/facture-templates.js');
const { app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment } = require('./setup');

const TOUS_LES_MODELES_FACTURE = [
  'classique', 'moderne', 'minimaliste', 'elegant', 'corporate', 'creatif',
  'prestige', 'heritage', 'diamant', 'executive', 'institution', 'signature', 'consolide',
  'epure', 'azur', 'circuit', 'platine', 'atelier', 'saveurs',
  'nova', 'nordique', 'luxe', 'tech', 'horizon',
  'eclipse', 'saphir', 'conseil', 'imperial', 'panorama', 'groupe', 'majeste'
];

const TAMPONS_IMPAYES = ['Non payée', 'Paiement partiel', 'En retard'];

function helpersDeTest() {
  return {
    escapeHtml: (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    formatMontant: (n) => `${Number(n || 0).toLocaleString('fr-FR')} FCFA`,
    formatDate: (d) => (d ? new Date(d).toLocaleDateString('fr-FR') : ''),
    statutBadge: (statut) => `<span class="badge">${statut}</span>`
  };
}

function userDeTest() {
  return {
    nom: 'Commerçant Test', entreprise_nom: 'Boutique Test',
    entreprise_adresse: 'Dakar, Sénégal', entreprise_telephone: '+221 77 000 00 00'
  };
}

function factureDeTest(overrides = {}) {
  return {
    numero: 'FA-2026-0042', client_nom: 'Client Test', client_adresse: 'Dakar, Sénégal',
    date_emission: '2026-08-01', date_echeance: '2026-08-31', statut: 'en_attente',
    sous_total: 100000, total_tva: 18000, total: 118000, montant_paye: 0,
    ...overrides
  };
}

const lignesDeTest = [
  { designation: 'Prestation de conseil', quantite: 1, prix_unitaire: 100000, tva: 18, total_ligne: 118000 }
];

function rendre(templates, facture, isDevis = false, template = 'classique') {
  return templates.renderInvoiceHtml({
    user: userDeTest(), facture, lignes: lignesDeTest,
    isDevis, qrCode: null, template
  });
}

function labelsTampon(html) {
  return [...html.matchAll(/<div class="stamp[^"]*"[^>]*>\s*([^<]+?)\s*<\/div>/g)]
    .map(match => match[1].trim());
}

describe('Tampon « NON PAYÉE » facultatif — moteur de rendu partagé', () => {
  const templates = createFactureTemplates(helpersDeTest());

  // Certains modèles historiques (ex. minimaliste) n'ont pas de tampon circulaire :
  // leur statut figure inline dans la date, nous ne devons ni en créer ni en supprimer.
  const MODELES_AVEC_TAMPON = TOUS_LES_MODELES_FACTURE.filter(template =>
    labelsTampon(rendre(templates, factureDeTest(), false, template)).length > 0);

  test('activé ou absent, le tampon impayé apparaît comme avant sur tous les modèles qui en portent un', () => {
    assert.ok(MODELES_AVEC_TAMPON.length >= 25, 'la majorité des modèles portent le tampon circulaire');
    for (const template of TOUS_LES_MODELES_FACTURE) {
      for (const afficher of [undefined, null, 1, true]) {
        const html = rendre(templates, factureDeTest({ afficher_tampon_non_paye: afficher }), false, template);
        const attendu = MODELES_AVEC_TAMPON.includes(template) ? ['Non payée'] : [];
        assert.deepEqual(labelsTampon(html), attendu,
          `${template} : rendu inchangé avec la valeur ${String(afficher)}`);
      }
    }
  });

  test('désactivé, le tampon impayé disparaît complètement sur tous les modèles', () => {
    for (const template of TOUS_LES_MODELES_FACTURE) {
      for (const afficher of [0, false, '0']) {
        const html = rendre(templates, factureDeTest({ afficher_tampon_non_paye: afficher }), false, template);
        assert.deepEqual(labelsTampon(html), [],
          `${template} : aucun tampon ne doit subsister avec la valeur ${String(afficher)}`);
        for (const label of TAMPONS_IMPAYES) {
          assert.doesNotMatch(html, new RegExp('<div class="stamp[^"]*"[^>]*>\\s*' + label),
            `${template} : le tampon ${label} doit être masqué`);
        }
        // Le statut comptable reste lisible dans le récapitulatif et le solde dû.
        assert.match(html, /Reste à payer/, `${template} : le solde dû doit rester présent`);
        assert.match(html, /118/, `${template} : le total doit rester présent`);
      }
    }
  });

  test('une facture payée garde son tampon « Payée » et n’affiche jamais « Non payée »', () => {
    for (const afficher of [undefined, 1, 0, false]) {
      const html = rendre(templates, factureDeTest({
        statut: 'payee', montant_paye: 118000, afficher_tampon_non_paye: afficher
      }));
      assert.deepEqual(labelsTampon(html), ['Payée'],
        `le tampon « Payée » doit rester affiché avec ${String(afficher)}`);
      assert.doesNotMatch(html, /Non payée/);
    }
  });

  test('un règlement partiel ou un retard masque uniquement le tampon, sans altérer le statut', () => {
    const partielle = factureDeTest({ montant_paye: 30000, afficher_tampon_non_paye: 0 });
    const htmlPartielle = rendre(templates, partielle);
    assert.deepEqual(labelsTampon(htmlPartielle), []);
    assert.match(htmlPartielle, /Paiement partiel/, 'le statut partiel reste affiché dans le badge');
    assert.match(htmlPartielle, /Déjà réglé/);
    assert.match(htmlPartielle, /Reste à payer/);

    const enRetard = factureDeTest({ statut: 'en_retard', afficher_tampon_non_paye: 0 });
    const htmlRetard = rendre(templates, enRetard);
    assert.deepEqual(labelsTampon(htmlRetard), []);
    assert.match(htmlRetard, /badge/, 'le statut en retard reste porté par le badge');
  });

  test('les devis et les factures soldées par avoir conservent leur tampon', () => {
    const devis = rendre(templates, factureDeTest({ afficher_tampon_non_paye: 0 }), true);
    assert.deepEqual(labelsTampon(devis), ['Devis']);
    const soldee = rendre(templates, factureDeTest({
      statut: 'payee', montant_paye: 118000, afficher_tampon_non_paye: 0
    }));
    assert.deepEqual(labelsTampon(soldee), ['Payée']);
  });

  test('le choix d’une facture ne s’applique pas aux autres factures', () => {
    const masquee = rendre(templates, factureDeTest({ afficher_tampon_non_paye: 0 }));
    const affichee = rendre(templates, factureDeTest({ numero: 'FA-2026-0043' }));
    assert.deepEqual(labelsTampon(masquee), []);
    assert.deepEqual(labelsTampon(affichee), ['Non payée']);
  });
});

describe('Tampon « NON PAYÉE » facultatif — interface', () => {
  const publicPath = (...parts) => fs.readFileSync(path.join(__dirname, '..', '..', 'public', ...parts), 'utf8');

  test('le formulaire de création propose l’option cochée par défaut et l’envoie avec la facture', () => {
    const html = publicPath('nouvelle-facture.html');
    assert.match(html, /<input type="checkbox" id="afficher_tampon_non_paye" checked\s*\/>/);
    assert.match(html, /Afficher le tampon NON PAYÉE sur la facture/);
    const js = publicPath('js', 'pages', 'nouvelle-facture.js');
    assert.match(js, /afficher_tampon_non_paye:\s*docType === 'facture'/);
  });

  test('la page de détail permet de modifier l’option et met à jour l’aperçu', () => {
    const html = publicPath('facture-detail.html');
    assert.match(html, /<input type="checkbox" id="afficher-tampon-non-paye" checked\s*\/>/);
    assert.match(html, /Afficher le tampon NON PAYÉE sur la facture/);
    const js = publicPath('js', 'pages', 'facture-detail.js');
    assert.match(js, /\/affichage-tampon/);
    assert.match(js, /renderDocument\(\)/);
  });
});

describe('Tampon « NON PAYÉE » facultatif — API, persistance, partage et PDF', () => {
  let userId, token, clientId, factureA, factureB;

  before(async () => {
    await setupTestDatabase();
    const inscription = await request(app)
      .post('/api/auth/register')
      .send({ nom: 'Testeur Tampon', email: emailDeTest('tampon'), password: 'motdepasse123', acceptTerms: true });
    userId = inscription.body.user.id;
    token = inscription.body.token;
    await pool.query('UPDATE users SET email_verified_at = UTC_TIMESTAMP() WHERE id = ?', [userId]);
    const client = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${token}`)
      .send({ nom: 'Client Tampon' });
    clientId = client.body.client.id;
  });

  after(async () => {
    await nettoyerUtilisateur(userId);
    await teardownTestEnvironment();
  });

  test('création avec le tampon désactivé : enregistré par facture, sans modifier le statut comptable', async () => {
    const res = await request(app)
      .post('/api/factures')
      .set('Authorization', `Bearer ${token}`)
      .send({
        client_id: clientId, type: 'facture', afficher_tampon_non_paye: false,
        lignes: [{ designation: 'Prestation A', quantite: 1, prix_unitaire: 10000, tva: 18 }]
      });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(Number(res.body.facture.afficher_tampon_non_paye), 0);
    assert.equal(res.body.facture.statut, 'en_attente');
    assert.equal(Number(res.body.facture.total), 11800);
    factureA = res.body.facture.id;

    const detail = await request(app)
      .get(`/api/factures/${factureA}`)
      .set('Authorization', `Bearer ${token}`);
    assert.equal(detail.status, 200);
    assert.equal(Number(detail.body.facture.afficher_tampon_non_paye), 0);

    const liste = await request(app)
      .get('/api/factures')
      .set('Authorization', `Bearer ${token}`);
    const ligne = liste.body.factures.find(f => Number(f.id) === Number(factureA));
    assert.equal(Number(ligne.afficher_tampon_non_paye), 0);
  });

  test('création sans option : le comportement par défaut reste inchangé et isolé', async () => {
    const res = await request(app)
      .post('/api/factures')
      .set('Authorization', `Bearer ${token}`)
      .send({
        client_id: clientId, type: 'facture',
        lignes: [{ designation: 'Prestation B', quantite: 1, prix_unitaire: 5000, tva: 0 }]
      });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(Number(res.body.facture.afficher_tampon_non_paye), 1);
    factureB = res.body.facture.id;

    const detailA = await request(app).get(`/api/factures/${factureA}`).set('Authorization', `Bearer ${token}`);
    assert.equal(Number(detailA.body.facture.afficher_tampon_non_paye), 0,
      'une autre facture ne doit pas être modifiée');
  });

  test('modification du choix sur une facture existante : conservée, isolée, sans effet comptable', async () => {
    const avant = await request(app).get(`/api/factures/${factureA}`).set('Authorization', `Bearer ${token}`);
    const patch = await request(app)
      .patch(`/api/factures/${factureA}/affichage-tampon`)
      .set('Authorization', `Bearer ${token}`)
      .send({ afficher_tampon_non_paye: true });
    assert.equal(patch.status, 200, JSON.stringify(patch.body));
    assert.equal(Number(patch.body.facture.afficher_tampon_non_paye), 1);
    assert.equal(patch.body.facture.statut, avant.body.facture.statut);
    assert.equal(Number(patch.body.facture.montant_paye), Number(avant.body.facture.montant_paye));
    assert.equal(Number(patch.body.facture.total), Number(avant.body.facture.total));

    const apres = await request(app).get(`/api/factures/${factureA}`).set('Authorization', `Bearer ${token}`);
    assert.equal(Number(apres.body.facture.afficher_tampon_non_paye), 1);

    // On remet la facture A à false pour la suite des vérifications (PDF, partage).
    const repatch = await request(app)
      .patch(`/api/factures/${factureA}/affichage-tampon`)
      .set('Authorization', `Bearer ${token}`)
      .send({ afficher_tampon_non_paye: false });
    assert.equal(repatch.status, 200);
    assert.equal(Number(repatch.body.facture.afficher_tampon_non_paye), 0);

    const detailB = await request(app).get(`/api/factures/${factureB}`).set('Authorization', `Bearer ${token}`);
    assert.equal(Number(detailB.body.facture.afficher_tampon_non_paye), 1,
      'le choix d’une facture ne doit pas modifier celui d’une autre');
  });

  test('partage public : la consultation reflète le choix enregistré', async () => {
    const lien = await request(app)
      .post(`/api/factures/${factureA}/lien-consultation`)
      .set('Authorization', `Bearer ${token}`);
    assert.equal(lien.status, 201);
    const code = new URL(lien.body.consultation_url).searchParams.get('code');
    const publicA = await request(app).get(`/api/public/consulter/${factureA}/${code}`);
    assert.equal(publicA.status, 200);
    assert.equal(Number(publicA.body.facture.afficher_tampon_non_paye), 0);
    assert.equal(publicA.body.facture.statut, 'en_attente', 'le statut comptable reste impayé');

    const lienB = await request(app)
      .post(`/api/factures/${factureB}/lien-consultation`)
      .set('Authorization', `Bearer ${token}`);
    const codeB = new URL(lienB.body.consultation_url).searchParams.get('code');
    const publicB = await request(app).get(`/api/public/consulter/${factureB}/${codeB}`);
    assert.equal(publicB.status, 200);
    assert.equal(Number(publicB.body.facture.afficher_tampon_non_paye), 1);
  });

  test('aperçu, impression et PDF utilisent le même rendu : le tampon masqué n’apparaît pas', async () => {
    const pdf = await request(app)
      .get(`/api/factures/${factureA}/pdf`)
      .set('Authorization', `Bearer ${token}`)
      .buffer(true)
      .parse((res, callback) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    assert.equal(pdf.status, 200, 'le PDF doit être généré malgré le tampon masqué');
    assert.equal(pdf.body.slice(0, 5).toString('latin1'), '%PDF-');

    // La génération PDF charge facture-detail.html : on contrôle le DOM de cette
    // même page en média écran puis impression pour les deux factures.
    const baseUrl = (process.env.PDF_BASE_URL || '').replace(/\/$/, '');
    assert.ok(baseUrl, 'le serveur HTTP de test doit être disponible');
    const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
    try {
      const page = await browser.newPage();
      await page.evaluateOnNewDocument((t, apiUrl) => {
        localStorage.setItem('sf_token', t);
        window.SAMAFACTURE_INTERNAL_RENDER = true;
        window.SAMAFACTURE_API_URL = apiUrl;
      }, token, `${baseUrl}/api`);

      for (const [factureId, attendu] of [[factureA, 0], [factureB, 1]]) {
        await page.goto(`${baseUrl}/facture-detail.html?id=${factureId}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForFunction(() => window.__docReady === true, { timeout: 15000 });
        for (const media of ['screen', 'print']) {
          await page.emulateMediaType(media);
          const stamps = await page.$$eval('.stamp', (nodes) =>
            nodes.map(node => ({ text: node.textContent.trim(), visible: getComputedStyle(node).display !== 'none' })));
          if (attendu === 0) {
            assert.deepEqual(stamps, [], `facture sans tampon (${media}) : aucun élément .stamp`);
          } else {
            assert.deepEqual(stamps, [{ text: 'Non payée', visible: true }],
              `facture avec tampon (${media}) : « Non payée » visible`);
          }
        }
      }
    } finally {
      await browser.close();
    }
  });

  test('duplication : la copie reprend le choix de la facture source', async () => {
    const copie = await request(app)
      .post(`/api/factures/${factureA}/dupliquer`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    assert.equal(copie.status, 201, JSON.stringify(copie.body));
    assert.equal(Number(copie.body.facture.afficher_tampon_non_paye), 0);
  });

  test('une valeur invalide est refusée sans créer ni modifier de facture', async () => {
    const creation = await request(app)
      .post('/api/factures')
      .set('Authorization', `Bearer ${token}`)
      .send({
        client_id: clientId, type: 'facture', afficher_tampon_non_paye: 'peut-etre',
        lignes: [{ designation: 'Prestation C', quantite: 1, prix_unitaire: 1000, tva: 0 }]
      });
    assert.equal(creation.status, 400);

    const patch = await request(app)
      .patch(`/api/factures/${factureA}/affichage-tampon`)
      .set('Authorization', `Bearer ${token}`)
      .send({ afficher_tampon_non_paye: 'faux' });
    assert.equal(patch.status, 400);
    const detail = await request(app).get(`/api/factures/${factureA}`).set('Authorization', `Bearer ${token}`);
    assert.equal(Number(detail.body.facture.afficher_tampon_non_paye), 0);
  });
});
