const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');
const request = require('supertest');
const { app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment } = require('./setup');

// Non-régression de la pagination A4 du pied de page des factures :
// les coordonnées, informations bancaires et mentions légales ne doivent jamais
// être séparées ni rejetées seules sur une deuxième feuille presque vide.
describe('Pagination A4 du pied de page des factures', () => {
  let userId, token, clientId, ids;

  before(async () => {
    await setupTestDatabase();
    const inscription = await request(app)
      .post('/api/auth/register')
      .send({ nom: 'Test Pagination', email: emailDeTest('pagination'), password: 'motdepasse123', acceptTerms: true });
    userId = inscription.body.user.id;
    token = inscription.body.token;
    await pool.query(
      "UPDATE users SET email_verified_at = UTC_TIMESTAMP(), entreprise_nom = 'Entreprise Pagination SARL', " +
      "entreprise_adresse = 'Zone industrielle, route de Rufisque, bâtiment B, Dakar, Sénégal', " +
      "entreprise_telephone = '+221 77 123 45 67', entreprise_email = 'direction@pagination.sn', " +
      "entreprise_banque = 'Banque de démonstration', entreprise_rib = 'SN12 1234 5678 9012 3456 7890', " +
      "entreprise_site_web = 'https://entreprise-pagination.sn', entreprise_ninea = '123456789', " +
      "entreprise_rccm = 'SN-DKR-2026-B-12345', " +
      "entreprise_mentions_legales = 'Société anonyme au capital de 1 000 000 FCFA.' WHERE id = ?",
      [userId]
    );
    const client = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${token}`)
      .send({ nom: 'Client Pagination' });
    clientId = client.body.client.id;

    const creer = async (count, longues = false) => {
      const lignes = Array.from({ length: count }, (_, i) => ({
        designation: longues
          ? `Prestation détaillée numéro ${i + 1} — fourniture, installation et maintenance avec description longue pour vérifier la pagination A4`
          : `Prestation ${i + 1}`,
        quantite: 1,
        prix_unitaire: 25000,
        tva: 18
      }));
      const res = await request(app)
        .post('/api/factures')
        .set('Authorization', `Bearer ${token}`)
        .send({
          client_id: clientId, type: 'facture', lignes,
          commentaires: 'Merci pour votre confiance.', mode_paiement: 'Virement bancaire'
        });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body.facture;
    };
    const courte = await creer(1);
    const moyenne = await creer(18);
    const longue = await creer(28, true);
    const payee = await creer(2);
    await request(app)
      .post(`/api/factures/${payee.id}/paiements`)
      .set('Authorization', `Bearer ${token}`)
      .send({ montant: payee.total, methode: 'Virement bancaire' });
    ids = { courte, moyenne, longue, payee };
  });

  after(async () => {
    await nettoyerUtilisateur(userId);
    await teardownTestEnvironment();
  });

  function nombreDePages(pdf) {
    const texte = Buffer.from(pdf).toString('latin1');
    const match = texte.match(/\/Type\s*\/Pages[\s\S]{0,40}\/Count\s+(\d+)/);
    return match ? Number(match[1]) : null;
  }

  test('factures courte, moyenne et payée : une seule page A4 avec pied complet', async () => {
    const baseUrl = (process.env.PDF_BASE_URL || '').replace(/\/$/, '');
    assert.ok(baseUrl, 'serveur HTTP de test requis');
    const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
    try {
      for (const cas of ['courte', 'moyenne', 'payee']) {
        const facture = ids[cas];
        const page = await browser.newPage();
        await page.setViewport({ width: 703, height: 1024 });
        await page.evaluateOnNewDocument((t, apiUrl) => {
          localStorage.setItem('sf_token', t);
          window.SAMAFACTURE_INTERNAL_RENDER = true;
          window.SAMAFACTURE_API_URL = apiUrl;
        }, token, `${baseUrl}/api`);
        await page.goto(`${baseUrl}/facture-detail.html?id=${facture.id}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForFunction(() => window.__docReady === true, { timeout: 20000 });
        await page.emulateMediaType('print');

        const layout = await page.evaluate(() => {
          const doc = document.getElementById('doc');
          // L'adaptation doit être idempotente : deux appels consécutifs donnent le même résultat.
          window.__sfAdapterImpression();
          const premier = { height: Math.round(doc.getBoundingClientRect().height), dense: doc.classList.contains('invoice-doc--dense-print') };
          window.__sfAdapterImpression();
          const second = { height: Math.round(doc.getBoundingClientRect().height), dense: doc.classList.contains('invoice-doc--dense-print') };
          const style = (sel) => {
            const el = document.querySelector(sel);
            return el ? { breakInside: getComputedStyle(el).breakInside, display: getComputedStyle(el).display } : null;
          };
          return {
            premier, second,
            extras: style('.sf-doc-extras'),
            legal: style('.sf-doc-legal'),
            legalIcon: style('.sf-doc-legal-icon'),
            payment: style('.sf-payment-summary'),
            mentions: document.querySelector('.sf-doc-legal')?.textContent || ''
          };
        });
        assert.deepEqual(layout.second, layout.premier, `${cas} : adaptation idempotente`);
        assert.ok(layout.premier.height <= 1024, `${cas} : hauteur ${layout.premier.height}px doit tenir sur une page A4 (1024px utiles)`);
        for (const bloc of ['extras', 'legal', 'payment']) {
          assert.equal(layout[bloc].breakInside, 'avoid', `${cas} : ${bloc} indivisible à l'impression`);
        }
        assert.notEqual(layout.legalIcon.display, 'none', `${cas} : les pictogrammes restent visibles en impression`);
        assert.match(layout.mentions, /NINEA/, `${cas} : mentions légales conservées`);
        assert.match(layout.mentions, /RCCM/, `${cas} : RCCM conservé`);

        const pdf = await page.pdf({ format: 'A4', preferCSSPageSize: true, printBackground: true });
        assert.equal(nombreDePages(pdf), 1, `${cas} : le PDF doit tenir sur une seule page A4`);
        await page.close();
      }
    } finally {
      await browser.close();
    }
  });

  test('facture longue : pagination propre, blocs du pied indivisibles, aucune perte', async () => {
    const res = await request(app)
      .get(`/api/factures/${ids.longue.id}/pdf`)
      .set('Authorization', `Bearer ${token}`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks = [];
        response.on('data', chunk => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    assert.equal(res.status, 200);
    assert.equal(Buffer.from(res.body).slice(0, 5).toString('latin1'), '%PDF-');
    assert.ok(nombreDePages(res.body) >= 2, 'une facture de 28 lignes longues peut occuper plusieurs pages');

    const baseUrl = (process.env.PDF_BASE_URL || '').replace(/\/$/, '');
    const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
    try {
      const page = await browser.newPage();
      await page.evaluateOnNewDocument((t, apiUrl) => {
        localStorage.setItem('sf_token', t);
        window.SAMAFACTURE_INTERNAL_RENDER = true;
        window.SAMAFACTURE_API_URL = apiUrl;
      }, token, `${baseUrl}/api`);
      await page.goto(`${baseUrl}/facture-detail.html?id=${ids.longue.id}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForFunction(() => window.__docReady === true, { timeout: 20000 });
      await page.emulateMediaType('print');
      const layout = await page.evaluate(() => {
        window.__sfAdapterImpression();
        const style = sel => getComputedStyle(document.querySelector(sel)).breakInside;
        return {
          extras: style('.sf-doc-extras'),
          legal: style('.sf-doc-legal'),
          legalIcon: getComputedStyle(document.querySelector('.sf-doc-legal-icon')).display,
          mentions: document.querySelector('.sf-doc-legal').textContent,
          total: document.querySelector('.sf-total-grand')?.textContent || ''
        };
      });
      assert.equal(layout.extras, 'avoid');
      assert.equal(layout.legal, 'avoid');
      assert.notEqual(layout.legalIcon, 'none');
      assert.match(layout.mentions, /NINEA/);
      assert.match(layout.mentions, /RCCM/);
      assert.match(layout.total, /826/);
    } finally {
      await browser.close();
    }
  });
});
