const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const request = require('supertest');
const puppeteer = require('puppeteer');
const jwt = require('jsonwebtoken');
const { getTokenVersion } = require('../utils/session');
const { app, pool, setupTestDatabase, emailDeTest, nettoyerUtilisateur, teardownTestEnvironment } = require('./setup');

// GET /api/factures/:id/pdf (génération via Puppeteer, utils/pdf.js) n'était pas testé.
// Nécessite un Chromium installé/téléchargeable (voir npm postinstall de puppeteer) — pas
// exécutable dans un environnement sans accès réseau, mais doit passer en CI/local normal.
const TOUS_LES_MODELES_FACTURE = [
  'classique', 'moderne', 'minimaliste', 'elegant', 'corporate', 'creatif',
  'prestige', 'heritage', 'diamant', 'executive', 'institution', 'signature', 'consolide',
  'epure', 'azur', 'circuit', 'platine', 'atelier', 'saveurs',
  'nova', 'nordique', 'luxe', 'tech', 'horizon',
  'eclipse', 'saphir', 'conseil', 'imperial', 'panorama', 'groupe', 'majeste'
];

let domBrowser = null;

/**
 * Ouvre la vraie page de document utilisée par utils/pdf.js et extrait son texte
 * rendu. Le PDF est généré depuis ce DOM ; vérifier ici les désignations longues,
 * le total et les mentions légales évite qu'une troncature passe inaperçue avec
 * de simples assertions sur la signature ou le MediaBox du fichier binaire.
 */
async function extraireTexteDocumentRendu(factureId, userId) {
  const baseUrl = process.env.PDF_BASE_URL;
  assert.ok(baseUrl, 'Le serveur HTTP de test doit être démarré (setupTestDatabase).');
  const [rows] = await pool.query('SELECT id, email, role, nom FROM users WHERE id = ?', [userId]);
  const user = rows[0];
  assert.ok(user, 'Utilisateur de test introuvable.');
  const token = jwt.sign(
    { id: user.id, email: user.email, role: user.role, nom: user.nom, tv: (await getTokenVersion(user.id)) || 0 },
    process.env.JWT_SECRET,
    { expiresIn: '2m' }
  );

  if (!domBrowser) {
    domBrowser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
  }
  const browser = domBrowser;
  let page;
  try {
    page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    await page.evaluateOnNewDocument((t, apiUrl) => {
      localStorage.setItem('sf_token', t);
      window.SAMAFACTURE_API_URL = apiUrl;
    }, token, `${baseUrl}/api`);
    await page.goto(`${baseUrl}/facture-detail.html?id=${factureId}`, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForFunction(() => window.__docReady === true, { timeout: 15000 });
    await page.emulateMediaType('print');
    return await page.evaluate(() => {
      const doc = document.getElementById('doc');
      return {
        text: (doc && doc.innerText) || document.body.innerText || '',
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        rows: document.querySelectorAll('.sf-document-table tbody tr').length
      };
    });
  } finally {
    // Navigateur mutualisé entre les tests de lecture DOM, fermé dans after().
    if (page) await page.close().catch(() => {});
  }
}

describe('Génération PDF de facture', () => {
  let userIdA, tokenA, userIdB, tokenB, factureId, clientId;

  before(async () => {
    await setupTestDatabase();
    const a = await request(app)
      .post('/api/auth/register')
      .send({ nom: 'Testeur PDF A', email: emailDeTest('pdf-a'), password: 'motdepasse123' , acceptTerms: true});
    userIdA = a.body.user.id;
    tokenA = a.body.token;

    const b = await request(app)
      .post('/api/auth/register')
      .send({ nom: 'Testeur PDF B', email: emailDeTest('pdf-b'), password: 'motdepasse123' , acceptTerms: true});
    userIdB = b.body.user.id;
    tokenB = b.body.token;

    const client = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ nom: 'Client PDF' });
    clientId = client.body.client.id;

    const facture = await request(app)
      .post('/api/factures')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ client_id: clientId, type: 'facture', lignes: [{ designation: 'Service', quantite: 1, prix_unitaire: 10000, tva: 18 }] });
    factureId = facture.body.facture.id;
  });

  after(async () => {
    await nettoyerUtilisateur(userIdA);
    await nettoyerUtilisateur(userIdB);
    if (domBrowser) {
      await domBrowser.close().catch(() => {});
      domBrowser = null;
    }
    // Ferme aussi le navigateur partagé de utils/pdf.js et le serveur HTTP de test :
    // sans cela, Chromium reste ouvert et les exécutions suivantes échouent en 502.
    await teardownTestEnvironment();
  });

  test('télécharge un vrai PDF pour une facture existante', async () => {
    const res = await request(app)
      .get(`/api/factures/${factureId}/pdf`)
      .set('Authorization', `Bearer ${tokenA}`)
      .buffer(true)
      .parse((res, callback) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });

    assert.equal(res.status, 200);
    assert.ok(res.headers['content-type'] === 'application/pdf' || res.headers['content-type'].startsWith('application/pdf;'), 'le fichier doit être servi en application/pdf');
    assert.match(res.headers['content-disposition'], /^attachment; filename="facture-/);
    // Un fichier PDF valide commence toujours par la signature "%PDF-".
    assert.equal(res.body.slice(0, 5).toString('latin1'), '%PDF-');
  });

  test('une facture courte avec deux articles et les compléments tient sur une page A4', async () => {
    const [userRows] = await pool.query(
      'SELECT facture_template, entreprise_banque, entreprise_rib, entreprise_conditions_reglement, entreprise_mentions_legales FROM users WHERE id = ?',
      [userIdA]
    );
    const previousUser = userRows[0] || {};
    try {
      await pool.query(
        'UPDATE users SET facture_template = ?, entreprise_banque = ?, entreprise_rib = ?, entreprise_conditions_reglement = ?, entreprise_mentions_legales = ? WHERE id = ?',
        [
          'moderne',
          'Banque de démonstration',
          'SN12 1234 5678 9012 3456 7890',
          'Règlement sous 30 jours à réception de facture.',
          'Document commercial. NINEA : 123456789. RCCM : SN-DKR-2026-B-12345.',
          userIdA
        ]
      );

      const facture = await request(app)
        .post('/api/factures')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          client_id: clientId,
          type: 'facture',
          lignes: [
            { designation: 'Prestation de service', quantite: 1, prix_unitaire: 10000, tva: 12 },
            { designation: 'Frais de déplacement', quantite: 1, prix_unitaire: 5000, tva: 10 }
          ]
        });
      assert.equal(facture.status, 201, facture.text);

      const res = await request(app)
        .get(`/api/factures/${facture.body.facture.id}/pdf`)
        .set('Authorization', `Bearer ${tokenA}`)
        .buffer(true)
        .parse((response, callback) => {
          const chunks = [];
          response.on('data', chunk => chunks.push(chunk));
          response.on('end', () => callback(null, Buffer.concat(chunks)));
        });

      assert.equal(res.status, 200, res.text);
      assert.match(res.headers['content-type'] || '', /^application\/pdf(?:;|$)/);
      assert.equal(res.body.subarray(0, 5).toString('latin1'), '%PDF-');
      const pageCount = (res.body.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
      if (pageCount !== 1) {
        const diagnosticDir = path.resolve(__dirname, 'diagnostics');
        fs.mkdirSync(diagnosticDir, { recursive: true });
        fs.writeFileSync(path.join(diagnosticDir, 'facture-courte-deux-articles.pdf'), res.body);
        fs.writeFileSync(path.join(diagnosticDir, 'facture-courte-deux-articles.json'), JSON.stringify({
          pageCount,
          template: 'moderne',
          itemCount: 2,
          extras: ['banque', 'rib', 'conditions_reglement', 'mentions_legales']
        }, null, 2));
      }
      assert.equal(pageCount, 1,
        'Une facture courte à deux lignes avec banque, RIB, conditions et mentions légales doit rester sur une page A4 (pages=' + pageCount + ').');
    } finally {
      await pool.query(
        'UPDATE users SET facture_template = ?, entreprise_banque = ?, entreprise_rib = ?, entreprise_conditions_reglement = ?, entreprise_mentions_legales = ? WHERE id = ?',
        [
          previousUser.facture_template ?? null,
          previousUser.entreprise_banque ?? null,
          previousUser.entreprise_rib ?? null,
          previousUser.entreprise_conditions_reglement ?? null,
          previousUser.entreprise_mentions_legales ?? null,
          userIdA
        ]
      );
    }
  });

  test('une facture courte tient sur une seule page A4', async () => {
    await pool.query(
      'UPDATE users SET facture_template = ? WHERE id = ?',
      ['classique', userIdA]
    );

    const res = await request(app)
      .get(`/api/factures/${factureId}/pdf`)
      .set('Authorization', `Bearer ${tokenA}`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks = [];
        response.on('data', chunk => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });

    assert.equal(res.status, 200, res.text);
    assert.match(res.headers['content-type'] || '', /^application\/pdf(?:;|$)/);
    assert.equal(res.body.subarray(0, 5).toString('latin1'), '%PDF-');
    assert.ok(res.body.length > 1500,
      'La facture courte doit produire un PDF non vide et non tronqué (octets=' + res.body.length + ').');
    const pdfLatin1 = res.body.toString('latin1');
    const mediaBox = pdfLatin1.match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/);
    assert.ok(mediaBox, 'La facture courte doit déclarer une zone de page PDF.');
    assert.ok(Math.abs(Number(mediaBox[1]) - 595.28) < 1.5 &&
      Math.abs(Number(mediaBox[2]) - 841.89) < 1.5,
      'La facture courte doit être au format A4 portrait ; MediaBox=' + mediaBox.slice(1).join(' × '));

    const pageCount = (pdfLatin1.match(/\/Type\s*\/Page\b/g) || []).length;
    assert.equal(pageCount, 1,
      'Une facture courte avec une seule ligne doit tenir sur une seule page A4 (pages=' + pageCount + ').');
  });
  test('les trente et un modèles produisent un vrai PDF A4 avec Puppeteer', async () => {
    for (const modele of TOUS_LES_MODELES_FACTURE) {
      await pool.query(
        'UPDATE users SET facture_template = ? WHERE id = ?',
        [modele, userIdA]
      );

      const res = await request(app)
        .get(`/api/factures/${factureId}/pdf`)
        .set('Authorization', `Bearer ${tokenA}`)
        .buffer(true)
        .parse((response, callback) => {
          const chunks = [];
          response.on('data', chunk => chunks.push(chunk));
          response.on('end', () => callback(null, Buffer.concat(chunks)));
        });

      assert.equal(res.status, 200, modele + ' doit générer une réponse HTTP 200');
      assert.match(res.headers['content-type'] || '', /^application\/pdf(?:;|$)/,
        modele + ' doit renvoyer un fichier PDF');
      assert.equal(res.body.slice(0, 5).toString('latin1'), '%PDF-',
        modele + ' doit produire une signature PDF valide');
      assert.ok(res.body.length > 1500,
        modele + ' ne doit pas produire un PDF vide ou tronqué');
      const pdfLatin1 = res.body.toString('latin1');
      assert.match(pdfLatin1, /\/Type\s*\/Page\b/,
        modele + ' doit contenir au moins une page PDF');
      const mediaBox = pdfLatin1.match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/);
      assert.ok(mediaBox, modele + ' doit déclarer une zone de page PDF.');
      assert.ok(Math.abs(Number(mediaBox[1]) - 595.28) < 1.5 &&
        Math.abs(Number(mediaBox[2]) - 841.89) < 1.5,
        modele + ' doit être au vrai format A4 portrait ; MediaBox=' + mediaBox.slice(1).join(' × '));
      const pageCount = (pdfLatin1.match(/\/Type\s*\/Page\b/g) || []).length;
      assert.ok(pageCount >= 1 && pageCount <= 2,
        modele + ' ne doit pas créer une pagination excessive pour une facture simple (pages=' + pageCount + ')');
      const nomsPolicesPdf = Array.from(
        pdfLatin1.matchAll(/\/(?:BaseFont|FontName)\s*\/([^\s/]+)/g),
        match => match[1]
      );
      const sansIntegree = nomsPolicesPdf.some(name => /IBMPlexSans/i.test(name));
      if (!sansIntegree) {
        // Conserver le vrai PDF fautif dans l'artefact de diagnostic CI pour analyser
        // les ressources de police avec pdffonts/PDFium, sans affaiblir l'assertion.
        const diagnosticDir = path.resolve(__dirname, 'diagnostics');
        fs.mkdirSync(diagnosticDir, { recursive: true });
        fs.writeFileSync(path.join(diagnosticDir, 'police-manquante-' + modele + '.pdf'), res.body);
      }
      assert.ok(sansIntegree,
        modele + ' doit intégrer IBM Plex Sans dans le vrai PDF, polices trouvées : ' + nomsPolicesPdf.join(', '));
      assert.ok(nomsPolicesPdf.some(name => /IBMPlexMono/i.test(name)),
        modele + ' doit intégrer IBM Plex Mono dans le vrai PDF, polices trouvées : ' + nomsPolicesPdf.join(', '));
    }
  });

  test('les trente et un modèles produisent un vrai PDF A4 pour un devis', async () => {
    const devis = await request(app)
      .post('/api/factures')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        client_id: clientId,
        type: 'devis',
        date_validite: '2026-12-15',
        lignes: [{ designation: 'Prestation de conseil', quantite: 1, prix_unitaire: 10000, tva: 18 }]
      });
    assert.equal(devis.status, 201, devis.text);

    for (const modele of TOUS_LES_MODELES_FACTURE) {
      await pool.query(
        'UPDATE users SET facture_template = ? WHERE id = ?',
        [modele, userIdA]
      );

      const res = await request(app)
        .get(`/api/factures/${devis.body.facture.id}/pdf`)
        .set('Authorization', `Bearer ${tokenA}`)
        .buffer(true)
        .parse((response, callback) => {
          const chunks = [];
          response.on('data', chunk => chunks.push(chunk));
          response.on('end', () => callback(null, Buffer.concat(chunks)));
        });

      assert.equal(res.status, 200, modele + ' doit générer un PDF de devis en HTTP 200');
      assert.match(res.headers['content-type'] || '', /^application\/pdf(?:;|$)/,
        modele + ' doit renvoyer un fichier PDF de devis');
      assert.match(res.headers['content-disposition'] || '', /^attachment; filename="devis-/,
        modele + ' doit nommer le téléchargement comme un devis');
      assert.equal(res.body.slice(0, 5).toString('latin1'), '%PDF-',
        modele + ' doit produire une signature PDF valide');
      assert.ok(res.body.length > 1500,
        modele + ' ne doit pas produire un PDF de devis vide ou tronqué');

      const pdfLatin1 = res.body.toString('latin1');
      const mediaBox = pdfLatin1.match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/);
      assert.ok(mediaBox, modele + ' doit déclarer une zone de page PDF.');
      assert.ok(Math.abs(Number(mediaBox[1]) - 595.28) < 1.5 &&
        Math.abs(Number(mediaBox[2]) - 841.89) < 1.5,
        modele + ' doit être au vrai format A4 portrait ; MediaBox=' + mediaBox.slice(1).join(' × '));

      const pageCount = (pdfLatin1.match(/\/Type\s*\/Page\b/g) || []).length;
      assert.ok(pageCount >= 1 && pageCount <= 2,
        modele + ' ne doit pas créer une pagination excessive pour un devis simple (pages=' + pageCount + ')');

      const fontNames = Array.from(
        pdfLatin1.matchAll(/\/(?:BaseFont|FontName)\s*\/([^\s/]+)/g),
        match => match[1]
      );
      assert.ok(fontNames.some(name => /IBMPlexSans/i.test(name)),
        modele + ' doit intégrer IBM Plex Sans au PDF du devis, polices trouvées : ' + fontNames.join(', '));
      assert.ok(fontNames.some(name => /IBMPlexMono/i.test(name)),
        modele + ' doit intégrer IBM Plex Mono au PDF du devis, polices trouvées : ' + fontNames.join(', '));
    }
  });

  test("l'impression force le thème papier puis restaure le thème utilisateur", async () => {
    const baseUrl = process.env.PDF_BASE_URL;
    assert.ok(baseUrl, 'le serveur HTTP de test doit être démarré');

    // Le modèle moderne possède un bandeau -40px avec 40px de padding horizontal.
    // En impression, son fond doit atteindre exactement les bords utiles sans coller
    // le titre FACTURE/DEVIS au bord du papier.
    await pool.query(
      'UPDATE users SET facture_template = ? WHERE id = ?',
      ['moderne', userIdA]
    );

    const browser = await puppeteer.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });

    try {
      const page = await browser.newPage();
      // Simuler un iPhone : le média print doit neutraliser toutes les règles de cartes mobiles.
      await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 3 });
      const mediaSession = await page.createCDPSession();
      const appliquerMedia = (media) => mediaSession.send('Emulation.setEmulatedMedia', {
        media,
        features: [{ name: 'prefers-color-scheme', value: 'dark' }]
      });
      await appliquerMedia('screen');
      await page.evaluateOnNewDocument((token, apiBaseUrl) => {
        localStorage.setItem('sf_token', token);
        localStorage.setItem('sf_theme', 'auto');
        window.SAMAFACTURE_API_URL = apiBaseUrl;
      }, tokenA, `${baseUrl}/api`);

      // La page signale sa disponibilité via __docReady ; les appels asynchrones
      // de télémétrie ne doivent pas bloquer cette recette d'impression.
      await page.goto(`${baseUrl}/facture-detail.html?id=${factureId}`, {
        waitUntil: 'domcontentloaded',
        timeout: 20000
      });
      await page.waitForFunction(() => window.__docReady === true, { timeout: 15000 });
      await page.evaluate(() => document.fonts && document.fonts.ready);

      const typographie = await page.evaluate(() => {
        const documentNode = document.querySelector('.invoice-doc');
        const headingNode = document.querySelector('.invoice-doc h1, .invoice-doc h2, .invoice-doc h3') || documentNode;
        const tableNode = document.querySelector('.invoice-doc .sf-doc-description') ||
          document.querySelector('.invoice-doc .sf-document-table td') || documentNode;
        return {
          documentFont: getComputedStyle(documentNode).fontFamily,
          headingFont: getComputedStyle(headingNode).fontFamily,
          tableFont: getComputedStyle(tableNode).fontFamily,
          fontSize: getComputedStyle(documentNode).fontSize,
          loadedFontFaces: document.fonts
            ? Array.from(document.fonts)
              .filter(face => face.status === 'loaded')
              .map(face => face.family.replace(/^["']|["']$/g, ''))
            : []
        };
      });
      assert.match(typographie.documentFont, /IBM Plex Sans/);
      assert.match(typographie.headingFont, /IBM Plex Sans/);
      assert.match(typographie.tableFont, /IBM Plex Sans/);
      assert.ok(typographie.loadedFontFaces.includes('IBM Plex Sans'),
        'IBM Plex Sans doit réellement être chargé, pas seulement déclaré en CSS.');
      assert.ok(typographie.loadedFontFaces.includes('IBM Plex Mono'),
        'IBM Plex Mono doit réellement être chargé pour les montants et références.');

      const mobileScreenLayout = await page.evaluate(() => {
        const table = document.querySelector('.sf-document-table');
        const row = table.querySelector('tbody tr');
        const cell = table.querySelector('tbody td');
        return {
          table: getComputedStyle(table).display,
          body: getComputedStyle(table.querySelector('tbody')).display,
          row: getComputedStyle(row).display,
          cell: getComputedStyle(cell).display
        };
      });
      assert.equal(mobileScreenLayout.table, 'block',
        'Sur téléphone, le tableau doit rester présenté en cartes à l’écran.');
      assert.equal(mobileScreenLayout.body, 'grid');
      assert.equal(mobileScreenLayout.row, 'grid');
      assert.equal(mobileScreenLayout.cell, 'flex');

      const lireEtatTheme = () => page.evaluate(() => ({
        theme: document.documentElement.getAttribute('data-theme'),
        prefersDark: window.matchMedia('(prefers-color-scheme: dark)').matches,
        couleurFondApp: getComputedStyle(document.documentElement).getPropertyValue('--cream').trim(),
        toolbar: getComputedStyle(document.querySelector('.toolbar')).display,
        fondDocument: getComputedStyle(document.querySelector('.invoice-doc')).backgroundColor
      }));

      // En mode système sombre, la page suit la préférence du navigateur.
      let etat = await lireEtatTheme();
      assert.equal(etat.theme, null);
      assert.equal(etat.prefersDark, true);
      const couleurSystemeSombre = etat.couleurFondApp;

      // La palette claire de référence est lue depuis le vrai CSS, sans figer ses hexadécimaux.
      await page.evaluate(() => window.SamaTheme.definir('light'));
      const couleurPaletteClaire = (await lireEtatTheme()).couleurFondApp;
      assert.notEqual(couleurSystemeSombre, couleurPaletteClaire,
        'le navigateur doit réellement appliquer deux palettes distinctes');
      await page.evaluate(() => window.SamaTheme.definir('auto'));

      // L'aperçu imprimé doit reprendre exactement la palette claire de l'application.
      await appliquerMedia('print');
      await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
      etat = await lireEtatTheme();
      assert.equal(etat.theme, 'light');
      assert.equal(etat.couleurFondApp, couleurPaletteClaire);
      assert.equal(etat.toolbar, 'none');
      assert.equal(etat.fondDocument, 'rgb(255, 254, 252)', 'le fond papier doit rester blanc cassé en impression');
      const printMetrics = await page.evaluate(() => {
        const documentNode = document.querySelector('.invoice-doc');
        const bannerNode = document.querySelector('.invoice-doc [style*="margin:-40px -40px"]');
        const documentRect = documentNode.getBoundingClientRect();
        const bannerRect = bannerNode ? bannerNode.getBoundingClientRect() : null;
        const bannerTitle = bannerNode && bannerNode.querySelector('[style*="text-align:right"]');
        const bannerTitleRect = bannerTitle ? bannerTitle.getBoundingClientRect() : null;
        const bannerStyle = bannerNode ? getComputedStyle(bannerNode) : null;
        return {
          paddingLeft: getComputedStyle(documentNode).paddingLeft,
          paddingRight: getComputedStyle(documentNode).paddingRight,
          fontSize: getComputedStyle(documentNode).fontSize,
          tableFontSize: getComputedStyle(document.querySelector('.sf-document-table td')).fontSize,
          tableDisplay: getComputedStyle(document.querySelector('.sf-document-table')).display,
          tableHeadDisplay: getComputedStyle(document.querySelector('.sf-document-table thead')).display,
          tableHeadPosition: getComputedStyle(document.querySelector('.sf-document-table thead')).position,
          tableBodyDisplay: getComputedStyle(document.querySelector('.sf-document-table tbody')).display,
          tableRowDisplay: getComputedStyle(document.querySelector('.sf-document-table tbody tr')).display,
          tableCellDisplay: getComputedStyle(document.querySelector('.sf-document-table tbody td')).display,
          tableCellPaddingTop: getComputedStyle(document.querySelector('.sf-document-table tbody td')).paddingTop,
          tableCellFlexDirection: getComputedStyle(document.querySelector('.sf-document-table tbody td')).flexDirection,
          tableLabelContent: getComputedStyle(document.querySelector('.sf-document-table tbody td'), '::before').content,
          tableLabelDisplay: getComputedStyle(document.querySelector('.sf-document-table tbody td'), '::before').display,
          bannerExists: Boolean(bannerNode),
          bannerLeftOffset: bannerRect ? bannerRect.left - documentRect.left : null,
          bannerRightOffset: bannerRect ? documentRect.right - bannerRect.right : null,
          bannerPaddingLeft: bannerStyle ? bannerStyle.paddingLeft : null,
          bannerPaddingRight: bannerStyle ? bannerStyle.paddingRight : null,
          bannerTitleRightInset: bannerRect && bannerTitleRect ? bannerRect.right - bannerTitleRect.right : null
        };
      });
      assert.equal(printMetrics.paddingLeft, '0px',
        'Les marges A4 de @page ne doivent pas être doublées par un padding de 40 px.');
      assert.equal(printMetrics.paddingRight, '0px');
      assert.equal(printMetrics.tableDisplay, 'table',
        'En PDF mobile, le tableau HTML doit retrouver son affichage natif.');
      assert.equal(printMetrics.tableHeadDisplay, 'table-header-group',
        'Les en-têtes des colonnes doivent être visibles en impression.');
      assert.equal(printMetrics.tableHeadPosition, 'static');
      assert.equal(printMetrics.tableBodyDisplay, 'table-row-group');
      assert.equal(printMetrics.tableRowDisplay, 'table-row',
        'Une ligne de facture ne doit plus être un bloc CSS Grid pendant l’impression.');
      assert.equal(printMetrics.tableCellDisplay, 'table-cell');
      assert.equal(printMetrics.tableCellPaddingTop, '6px',
        'Le padding mobile nul ne doit pas écraser l’espacement du tableau imprimé.');
      assert.equal(printMetrics.tableCellFlexDirection, 'row',
        'Les cellules imprimées ne doivent plus conserver le flux flex des cartes mobiles.');
      assert.equal(printMetrics.tableLabelContent, 'none',
        'Les pseudo-libellés mobiles ne doivent pas apparaître dans le PDF.');
      assert.equal(printMetrics.tableLabelDisplay, 'none');
      assert.equal(printMetrics.bannerExists, true,
        'Le modèle moderne doit exposer son bandeau principal au rendu imprimé.');
      assert.ok(Math.abs(printMetrics.bannerLeftOffset) < 1.5,
        'Le bandeau doit commencer au bord gauche de la zone imprimable : ' + printMetrics.bannerLeftOffset + 'px.');
      assert.ok(Math.abs(printMetrics.bannerRightOffset) < 1.5,
        'Le bandeau doit finir au bord droit de la zone imprimable : ' + printMetrics.bannerRightOffset + 'px.');
      assert.equal(printMetrics.bannerPaddingLeft, '40px',
        'Le padding gauche du modèle doit être conservé pour protéger le texte.');
      assert.equal(printMetrics.bannerPaddingRight, '40px',
        'Le padding droit du modèle doit être conservé pour protéger le titre FACTURE/DEVIS.');
      assert.ok(printMetrics.bannerTitleRightInset >= 30,
        'Le titre FACTURE/DEVIS doit garder une marge intérieure visible : ' + printMetrics.bannerTitleRightInset + 'px.');
      assert.ok(Math.abs(parseFloat(printMetrics.fontSize) - 13.3333) < 0.2,
        'Le texte courant doit être imprimé à 10 pt minimum : ' + printMetrics.fontSize);
      assert.ok(Math.abs(parseFloat(printMetrics.tableFontSize) - 12) < 0.2,
        'Les lignes du tableau doivent être imprimées à 9 pt minimum : ' + printMetrics.tableFontSize);

      // À la fermeture de l'aperçu, le mode système sombre doit être rétabli.
      await appliquerMedia('screen');
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      etat = await lireEtatTheme();
      assert.equal(etat.theme, null);
      assert.equal(etat.prefersDark, true);
      assert.equal(etat.couleurFondApp, couleurSystemeSombre);

      // Le même cycle doit préserver un choix sombre explicite de l'utilisateur.
      await page.evaluate(() => window.SamaTheme.definir('dark'));
      const couleurThemeSombreManuel = (await lireEtatTheme()).couleurFondApp;
      assert.notEqual(couleurThemeSombreManuel, couleurPaletteClaire);
      await appliquerMedia('print');
      await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
      etat = await lireEtatTheme();
      assert.equal(etat.theme, 'light');
      assert.equal(etat.couleurFondApp, couleurPaletteClaire);
      await appliquerMedia('screen');
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      etat = await lireEtatTheme();
      assert.equal(etat.theme, 'dark');
      assert.equal(etat.prefersDark, true);
      assert.equal(etat.couleurFondApp, couleurThemeSombreManuel);
    } finally {
      await browser.close().catch(() => {});
    }
  });

  test("B ne peut pas télécharger le PDF d'une facture de A (404, pas de fuite de document)", async () => {
    const res = await request(app)
      .get(`/api/factures/${factureId}/pdf`)
      .set('Authorization', `Bearer ${tokenB}`);
    assert.equal(res.status, 404);
  });

  test('un devis volumineux ne repousse pas conditions et acceptation sur une page isolée', async () => {
    const client = await request(app)
      .post('/api/clients')
      .set('Authorization', 'Bearer ' + tokenA)
      .send({ nom: 'Client Devis Pagination' });
    const lignes = Array.from({ length: 28 }, (_, index) => ({
      designation: 'Lot de prestation et fournitures prévu au devis — ' +
        String(index + 1).padStart(2, '0') +
        ' — Départements et services régionaux de gestion commerciale',
      quantite: index % 5 === 0 ? 2 : 1,
      prix_unitaire: 10000 + index * 250,
      tva: index % 4 === 0 ? 0 : 18
    }));
    const devis = await request(app)
      .post('/api/factures')
      .set('Authorization', 'Bearer ' + tokenA)
      .send({
        client_id: client.body.client.id,
        type: 'devis',
        objet: 'Proposition commerciale détaillée et conditions de réalisation',
        date_validite: '2026-12-17',
        conditions_reglement: 'Offre valable 30 jours. Exécution après accord du client et validation du calendrier.',
        lignes
      });
    assert.equal(devis.status, 201, devis.text);

    const res = await request(app)
      .get('/api/factures/' + devis.body.facture.id + '/pdf')
      .set('Authorization', 'Bearer ' + tokenA)
      .buffer(true)
      .parse((response, callback) => {
        const chunks = [];
        response.on('data', chunk => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });

    assert.equal(res.status, 200);
    assert.equal(res.body.slice(0, 5).toString('latin1'), '%PDF-');
    const pageCount = (res.body.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
    assert.ok(pageCount > 0, 'le PDF doit contenir au moins une page');
    assert.ok(pageCount <= 3,
      'les conditions et l’acceptation doivent suivre les totaux sans créer une quatrième page isolée (pages=' + pageCount + ')');
  });

  test('un devis Executive de 28 lignes reste en trois pages A4 maximum', async () => {
    const [[templateBefore]] = await pool.query(
      'SELECT facture_template FROM users WHERE id = ?',
      [userIdA]
    );
    await pool.query(
      'UPDATE users SET facture_template = ? WHERE id = ?',
      ['executive', userIdA]
    );

    try {
      const client = await request(app)
        .post('/api/clients')
        .set('Authorization', 'Bearer ' + tokenA)
        .send({ nom: 'Client Devis Executive Pagination' });
      assert.equal(client.status, 201, client.text);

      const lignes = Array.from({ length: 28 }, (_, index) => ({
        designation: 'Lot de prestation et fournitures prévu au devis — ' +
          String(index + 1).padStart(2, '0') +
          ' — Départements et services régionaux de gestion commerciale',
        quantite: index % 5 === 0 ? 2 : 1,
        prix_unitaire: 10000 + index * 250,
        tva: index % 4 === 0 ? 0 : 18
      }));
      const devis = await request(app)
        .post('/api/factures')
        .set('Authorization', 'Bearer ' + tokenA)
        .send({
          client_id: client.body.client.id,
          type: 'devis',
          objet: 'Proposition commerciale détaillée et conditions de réalisation',
          date_validite: '2026-12-17',
          conditions_reglement: 'Offre valable 30 jours. Exécution après accord du client et validation du calendrier.',
          lignes
        });
      assert.equal(devis.status, 201, devis.text);

      const res = await request(app)
        .get('/api/factures/' + devis.body.facture.id + '/pdf')
        .set('Authorization', 'Bearer ' + tokenA)
        .buffer(true)
        .parse((response, callback) => {
          const chunks = [];
          response.on('data', chunk => chunks.push(chunk));
          response.on('end', () => callback(null, Buffer.concat(chunks)));
        });

      assert.equal(res.status, 200);
      assert.ok((res.headers['content-type'] || '').startsWith('application/pdf'));
      assert.equal(res.body.subarray(0, 5).toString('latin1'), '%PDF-');
      const pdfLatin1 = res.body.toString('latin1');
      const mediaBox = pdfLatin1.match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/);
      assert.ok(mediaBox, 'Le PDF Executive doit déclarer sa zone A4.');
      assert.ok(Math.abs(Number(mediaBox[1]) - 595.28) < 1.5 &&
        Math.abs(Number(mediaBox[2]) - 841.89) < 1.5,
        'Le devis Executive doit être en A4 portrait ; MediaBox=' + mediaBox.slice(1).join(' × '));
      const pageCount = (pdfLatin1.match(/\/Type\s*\/Page\b/g) || []).length;
      assert.ok(pageCount >= 2,
        'Les 28 lignes du devis Executive doivent produire plusieurs pages (pages=' + pageCount + ').');
      assert.ok(pageCount <= 3,
        'Le devis Executive de 28 lignes ne doit pas produire une quatrième page (pages=' + pageCount + ').');
    } finally {
      await pool.query(
        'UPDATE users SET facture_template = ? WHERE id = ?',
        [templateBefore?.facture_template || 'classique', userIdA]
      );
    }
  });

  test('une facture volumineuse conserve son suivi de règlement et ses totaux sans page isolée', async () => {
    await pool.query(
      'UPDATE users SET facture_template = ? WHERE id = ?',
      ['classique', userIdA]
    );

    const lignes = Array.from({ length: 28 }, (_, index) => ({
      designation: 'Lot de maintenance, installation et fournitures pour les services administratifs — ' +
        String(index + 1).padStart(2, '0') +
        ' — vérification, mise en service, coordination opérationnelle et contrôle qualité',
      quantite: index % 5 === 0 ? 2 : 1,
      prix_unitaire: 10000 + index * 250,
      tva: index % 4 === 0 ? 0 : 18
    }));
    const facture = await request(app)
      .post('/api/factures')
      .set('Authorization', 'Bearer ' + tokenA)
      .send({
        client_id: clientId,
        type: 'facture',
        objet: 'Facture détaillée de maintenance et fournitures',
        date_echeance: '2026-12-17',
        conditions_reglement: 'Règlement selon les conditions convenues. Le suivi du solde doit rester visible.',
        lignes
      });
    assert.equal(facture.status, 201, facture.text);

    const res = await request(app)
      .get('/api/factures/' + facture.body.facture.id + '/pdf')
      .set('Authorization', 'Bearer ' + tokenA)
      .buffer(true)
      .parse((response, callback) => {
        const chunks = [];
        response.on('data', chunk => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });

    assert.equal(res.status, 200);
    assert.ok((res.headers['content-type'] || '').startsWith('application/pdf'));
    assert.equal(res.body.subarray(0, 5).toString('latin1'), '%PDF-');
    const pageCount = (res.body.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
    assert.ok(pageCount >= 2,
      'Les 28 lignes longues doivent produire une facture réellement multi-pages (pages=' + pageCount + ')');
    assert.ok(pageCount <= 3,
      'Le suivi du règlement et les compléments ne doivent pas créer une quatrième page isolée (pages=' + pageCount + ')');
  });

  test('le rendu contient les désignations longues, le total TTC et les mentions légales', async () => {
    const [userRows] = await pool.query(
      'SELECT entreprise_mentions_legales FROM users WHERE id = ?',
      [userIdA]
    );
    const mentionsPrecedentes = userRows[0]?.entreprise_mentions_legales ?? null;
    const mentions = 'Document commercial. NINEA : 123456789. RCCM : SN-DKR-2026-B-12345. Mentions légales étendues pour contrôle de troncature.';
    try {
      await pool.query(
        'UPDATE users SET entreprise_mentions_legales = ? WHERE id = ?',
        [mentions, userIdA]
      );
      const designations = [
        'Mise en service et paramétrage complet des équipements informatiques et périphériques — lot 01',
        'Formation des utilisateurs et accompagnement opérationnel sur site — lot 02'
      ];
      const facture = await request(app)
        .post('/api/factures')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          client_id: clientId,
          type: 'facture',
          objet: 'Contrôle de troncature du texte',
          lignes: designations.map((designation, index) => ({
            designation, quantite: 1, prix_unitaire: 12345 + index, tva: 18
          }))
        });
      assert.equal(facture.status, 201, facture.text);

      const rendu = await extraireTexteDocumentRendu(facture.body.facture.id, userIdA);
      for (const designation of designations) {
        assert.ok(rendu.text.includes(designation), `désignation absente du rendu : ${designation}`);
      }
      assert.match(rendu.text, /TOTAL/i, 'le libellé du total doit être présent');
      const sansEspaces = rendu.text.replace(/\s/g, '');
      assert.ok(
        sansEspaces.includes(String(Math.round(Number(facture.body.facture.total)))),
        'le total TTC doit être présent dans le rendu'
      );
      assert.ok(rendu.text.includes('NINEA : 123456789'), 'les mentions légales doivent être présentes');
      assert.ok(
        rendu.scrollWidth <= rendu.innerWidth + 2,
        `aucun texte ne doit déborder horizontalement (${rendu.scrollWidth} > ${rendu.innerWidth})`
      );
    } finally {
      await pool.query(
        'UPDATE users SET entreprise_mentions_legales = ? WHERE id = ?',
        [mentionsPrecedentes, userIdA]
      );
    }
  });

  test('Nova : devis de 28 lignes longues garde le panneau d’acceptation sur 3 pages maximum', async () => {
    const [[templateBefore]] = await pool.query(
      'SELECT facture_template FROM users WHERE id = ?',
      [userIdA]
    );
    await pool.query('UPDATE users SET facture_template = ? WHERE id = ?', ['nova', userIdA]);
    try {
      const client = await request(app)
        .post('/api/clients')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ nom: 'Client Nova Pagination' });
      assert.equal(client.status, 201, client.text);
      const lignes = Array.from({ length: 28 }, (_, index) => ({
        designation: 'Lot de prestation et fournitures prévu au devis — ' +
          String(index + 1).padStart(2, '0') +
          ' — Départements et services régionaux de gestion commerciale',
        quantite: index % 5 === 0 ? 2 : 1,
        prix_unitaire: 10000 + index * 250,
        tva: index % 4 === 0 ? 0 : 18
      }));
      const devis = await request(app)
        .post('/api/factures')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          client_id: client.body.client.id,
          type: 'devis',
          objet: 'Proposition commerciale détaillée — modèle Nova',
          date_validite: '2026-12-17',
          conditions_reglement: 'Offre valable 30 jours après accord du client.',
          lignes
        });
      assert.equal(devis.status, 201, devis.text);

      const res = await request(app)
        .get(`/api/factures/${devis.body.facture.id}/pdf`)
        .set('Authorization', `Bearer ${tokenA}`)
        .buffer(true)
        .parse((response, callback) => {
          const chunks = [];
          response.on('data', chunk => chunks.push(chunk));
          response.on('end', () => callback(null, Buffer.concat(chunks)));
        });
      assert.equal(res.status, 200, res.text);
      assert.equal(res.body.subarray(0, 5).toString('latin1'), '%PDF-');
      const pdfLatin1 = res.body.toString('latin1');
      const mediaBox = pdfLatin1.match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/);
      assert.ok(mediaBox, 'Le PDF Nova doit déclarer sa zone A4.');
      const pageCount = (pdfLatin1.match(/\/Type\s*\/Page\b/g) || []).length;
      assert.ok(pageCount >= 2, '28 lignes longues doivent produire plusieurs pages.');
      assert.ok(pageCount <= 3, `Nova ne doit pas créer une quatrième page (pages=${pageCount}).`);

      const rendu = await extraireTexteDocumentRendu(devis.body.facture.id, userIdA);
      assert.equal(rendu.rows, 28, 'les 28 lignes doivent être présentes dans le rendu');
      assert.ok(rendu.text.includes(lignes[0].designation), 'la première désignation doit être lisible');
      assert.ok(rendu.text.includes(lignes[27].designation), 'la dernière désignation doit être lisible');
      assert.match(rendu.text, /Bon pour accord/i, 'le panneau d’acceptation doit rester présent');
    } finally {
      await pool.query(
        'UPDATE users SET facture_template = ? WHERE id = ?',
        [templateBefore?.facture_template || 'classique', userIdA]
      );
    }
  });

  test("un devis (pas une facture) télécharge un PDF nommé 'devis-...'", async () => {
    const client = await request(app)
      .post('/api/clients')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ nom: 'Client Devis PDF' });
    const devis = await request(app)
      .post('/api/factures')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ client_id: client.body.client.id, type: 'devis', lignes: [{ designation: 'Étude', quantite: 1, prix_unitaire: 5000, tva: 18 }] });

    const res = await request(app)
      .get(`/api/factures/${devis.body.facture.id}/pdf`)
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(res.status, 200);
    assert.match(res.headers['content-disposition'], /^attachment; filename="devis-/);
  });
});

// Fermeture des ressources après les hooks de nettoyage métier de ce fichier.
after(teardownTestEnvironment);
