// Impression depuis un téléphone : la facture doit garder la mise en page d'une feuille A4.
// Régression observée sur iPhone (Safari) : la mise en page suivait la largeur de l'écran
// (≈ 390 px), la colonne « Qté » coupait « 8761 » en « 87 / 61 », les montants passaient sur
// deux lignes et le document, plus haut, rejetait QR code et règlement sur une 2ᵉ page.
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const puppeteer = require('puppeteer');
const {
  app,
  pool,
  setupTestDatabase,
  emailDeTest,
  nettoyerUtilisateur,
  teardownTestEnvironment
} = require('./setup');

describe('Impression de facture depuis un écran étroit', () => {
  let userId, token, factureId, server, baseUrl;

  before(async () => {
    await setupTestDatabase();
    const reg = await request(app)
      .post('/api/auth/register')
      .send({ nom: 'Testeur impression mobile', email: emailDeTest('print-mobile'), password: 'motdepasse123', acceptTerms: true });
    userId = reg.body.user.id;
    token = reg.body.token;
    // Des coordonnées réelles activent le bloc légal qui était auparavant rejeté
    // seul sur une seconde page par certains moteurs d'impression mobiles.
    await pool.query(
      "UPDATE users SET facture_template = 'institution', entreprise_ninea = ?, entreprise_rccm = ?, entreprise_telephone = ?, entreprise_email = ?, locale = 'en-US', langue = 'en' WHERE id = ?",
      ['123456789', 'SN-DKR-2026-B-00001', '+221 77 000 00 00', 'facturation@example.test', userId]
    );

    const client = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${token}`)
      .send({ nom: 'Client impression', adresse: 'Golf Nord', telephone: '+221708665547', email: 'client@example.com' });
    const facture = await request(app)
      .post('/api/factures')
      .set('Authorization', `Bearer ${token}`)
      .send({
        client_id: client.body.client.id,
        type: 'facture',
        date_emission: '2026-11-29',
        date_echeance: '2026-12-13',
        mode_paiement: 'PayDunya',
        remise: 382,
        frais_livraison: 4000,
        lignes: [
          { designation: 'Article', quantite: 8761, prix_unitaire: 80, tva: 0 },
          { designation: 'Prestation de conseil', quantite: 1, prix_unitaire: 123456, tva: 18 }
        ]
      });
    assert.equal(facture.status, 201, facture.text);
    factureId = facture.body.facture.id;

    await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    await nettoyerUtilisateur(userId);
    await teardownTestEnvironment();
  });

  async function mesurer(browser, largeurEcran) {
    const page = await browser.newPage();
    try {
      await page.setViewport({ width: largeurEcran, height: 900 });
      // Ressources externes (polices) bloquées : la mesure ne doit dépendre que du CSS local.
      await page.setRequestInterception(true);
      page.on('request', requete => {
        if (requete.url().startsWith(baseUrl)) requete.continue();
        else requete.abort('blockedbyclient');
      });
      await page.evaluateOnNewDocument((t, apiUrl) => {
        localStorage.setItem('sf_token', t);
        window.SAMAFACTURE_INTERNAL_RENDER = true;
        window.SAMAFACTURE_API_URL = apiUrl;
      }, token, `${baseUrl}/api`);
      await page.goto(`${baseUrl}/facture-detail.html?id=${factureId}`, { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForFunction(() => window.__docReady === true, { timeout: 15000 });
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
      await page.emulateMediaType('print');
      const pdf = await page.pdf({ format: 'A4', preferCSSPageSize: true, printBackground: true });
      const pageCount = (Buffer.from(pdf).toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
      return await page.evaluate((pages) => {
        const doc = document.querySelector('.invoice-doc');
        const qte = document.querySelector('.sf-document-table .sf-doc-qty');
        const entete = document.querySelector('.sf-document-table thead th:nth-child(2)');
        const montant = document.querySelector('.sf-document-table .sf-doc-line-total');
        const numericCells = Array.from(document.querySelectorAll(
          '.sf-document-table .sf-doc-unit-price, .sf-document-table .sf-doc-line-total'
        ));
        const formatterFcfa = window.formatMontant(291356.16, 'FCFA', { locale: 'en-US', langue: 'en' });
        const formatterEur = window.formatMontant(1234.5, 'EUR', { locale: 'en-US', langue: 'en' });
        const hauteurLigne = (noeud) => {
          const style = getComputedStyle(noeud);
          return parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.4;
        };
        const lignes = (noeud) => {
          const style = getComputedStyle(noeud);
          const interieur = noeud.getBoundingClientRect().height -
            parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
          return Math.round(interieur / hauteurLigne(noeud));
        };
        return {
          largeurDocument: Math.round(doc.getBoundingClientRect().width),
          hauteurDocument: Math.round(doc.getBoundingClientRect().height),
          pages,
          lignesQuantite: lignes(qte),
          lignesEnteteQte: lignes(entete),
          lignesMontant: lignes(montant),
          lignesCellulesNumeriques: numericCells.map(lignes),
          formatterFcfa: formatterFcfa.replace(/\s/g, ' '),
          formatterEur
        };
      }, pageCount);
    } finally {
      await page.close();
    }
  }

  test('sur un écran de 390 px, l’impression garde la mise en page A4 (quantité, montants, hauteur)', async () => {
    const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
    try {
      const telephone = await mesurer(browser, 390);
      const a4 = await mesurer(browser, 794);

      assert.ok(telephone.largeurDocument >= 680,
        `La largeur de mise en page à l’impression doit être celle d’une feuille A4, pas celle de l’écran (largeur=${telephone.largeurDocument}).`);
      assert.equal(telephone.lignesQuantite, 1,
        'La quantité 8761 ne doit jamais être coupée sur plusieurs lignes (« 87 / 61 »).');
      assert.equal(telephone.lignesEnteteQte, 1, 'L’en-tête « Qté » ne doit pas être coupé (« Qt / é »).');
      assert.equal(telephone.lignesMontant, 1, 'Un montant de ligne ne doit pas passer sur deux lignes.');
      assert.ok(telephone.lignesCellulesNumeriques.every(count => count === 1),
        'Les prix unitaires et totaux avec montants élevés et FCFA doivent rester chacun sur une ligne.');
      assert.equal(telephone.formatterFcfa, '291 356 FCFA',
        'Le XOF/FCFA doit être arrondi à l’unité même si la langue du compte est anglaise.');
      assert.equal(telephone.formatterEur, '1,234.50 EUR',
        'Les devises avec centimes doivent conserver deux décimales et la locale du compte.');
      assert.equal(telephone.pages, 1,
        'Une facture courte avec NINEA, téléphone et e-mail ne doit pas créer une deuxième page presque vide.');
      assert.equal(a4.pages, 1,
        'Le même document imprimé sur une largeur A4 doit tenir sur une seule page.');
      assert.ok(Math.abs(telephone.hauteurDocument - a4.hauteurDocument) <= 3,
        `Le document imprimé depuis un téléphone doit avoir la même hauteur qu’en A4 (téléphone=${telephone.hauteurDocument}, A4=${a4.hauteurDocument}).`);
    } finally {
      await browser.close();
    }
  });
});
