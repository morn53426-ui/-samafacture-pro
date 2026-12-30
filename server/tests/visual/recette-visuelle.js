'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const puppeteer = require('puppeteer');

const PUBLIC_DIR = path.resolve(__dirname, '../../../public');
const OUTPUT_DIR = path.resolve(process.env.VISUAL_ARTIFACTS_DIR || path.join(__dirname, 'artifacts'));
const DATASET = process.env.VISUAL_DATASET || 'worst';

const DOCUMENT_IMAGE_FIXTURES = Object.freeze({
  logo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAL4AAAA2CAYAAAB5lyMoAAAGs0lEQVR42u2db2wURRTAfye2soi1Sj+wFWOJ4CpEo7EajCj/TAyJRIOVbM1qKoYESRSiJARWYklcJAYVNUYk+EE8zapoUFQ+QaARNUoCgQgchoCKHBAMhSCL/Gn9sFM63d5dr727ctd7v2TT2enszuzum7fvzc6bi7W3tyMI5cYVcguEcuTKbAqZllM0r4VkIh6TxybkSiyTqVNMAi8dQCi44BezwEsHEApi45eS0JdiewVxbgWhOAS/VLWnaH1BNL4g9EbwS11ritYXROMLggi+IIjgCwKQ5ZSFVCQT8f6w2+UJCcUl+CXsBI8EXgamALXAOeAEcBDYBSxJJuJHUxy3FFioZX2ZTMQbUpSbB7ylZe1OJuJjI2UqVH21WnZjMhH3+1qvIKZOJqG/GdgGzARuAiqAq4ERwHjgOcBMcdwg4OlI9jTTcmqyqHaMaTlTInkNEaFP195c6hUKrfHzaZIU2ISaD1yv0iuAZcBJoA64F2gC2lIc9zBwg0q3AtVAJeCo8/TE88BGbf+FLNuba72CmDoA3Kal12gmzV61rUlz3Ewt/Qzwhbp3M3sQwCPAcKWlRyYT8QOm5dQD4yL/J8/1CmLqdOGwlv7MtJwFpuU8aFrO0Axvs2HANLW7J5mIrwO+Vfu3K0FOx3fAIXWf56i8uervLmBrgeoVRPC7sBLo+MI7Wpk6W4BW03J+Mi3nyRTHPKXMC4API3+jWjnKBeB9lX5WOdYz1P67PbQ1l3oFEfwu/kML8JBycHUGKfPjEzUqQ8TEADgPfKzSG7S3R6NpOYMzVLsKOAtcpzR2JeEoUk/OTK71Cv1l4+fimPbXmH0yEd8E3GNazghgAnC/0sLDNMdzhWpTPXCHyq8AjqZoZzUwHfg0TX3HTcvxleM8RmWvTibiQbprzke9gmj8dB3gUDIR/ySZiM8hHNPvoLYP5kRP5d7R0heB93I8n5g7xaTxi/1Lq2k5K5UG/RrYoxzPIcDjWrG9quxgoFHltQLDkol4W+R8vwL1wGTTcuqSifjBNJ1su2k5PxB+K/gmmYj/kaGNeatX6CfBLwFqlJCn05RtQLNKT1fmBMDmqPApNioBjClTpjnDG+aBLNuY13oFMXUAXgeWAi3An8AZ5TweBr4CJqlhQ925BNiU5nz6R6km03LycT8vV71lxaVVFnobyKE7soX6ctvb88qKC4JofEHoLxu/FIYzBUE0viAaPx+I1hZE4wuCCL4giOALwsCy8VsbLmRdtnpt/380Nlx7Hl3jYVNxV+D5O7RjusW8Bp7fkKGOamAW4Vz6MUAV8A9hjO33hFOLd9I5Ka4nlgSe3xxp+5bA8ydG6j1NGEYJMCnw/M0ZrrkdOAXsJpwl+kHg+RdzuU9lLfgDDcO1U8a8Gq5dE3j+8RTlxwOf0z1ud7jaxgHJIri0GHAtcJ/aLDoDZETjD3C6ac0UZB3zarj2aMKIqyqVtQlwge2Ec/FvIQwyPxN4fk3k2G3A3Wp3VuD5qwt5zYZrVwGLCWOQAWYbrr0o8Px/+3ifylvwL4f5UmB6E/P6qib0+4CpgeefU/tH1NZSDBcVeP4pw7WXaYJfSTgd+3dxbsXM6RLzGnj+OrSYV8O167WyFcAj2uHLNaEvVmIRm/+YmDrlwQTDtaMT8/YHnj9KpdPFvD6mvQ22aTb8EO08vxV5p64CFmhZ6wPPP9nH+1S+gt8fywleBjLFvNYCjYZrvxh4/tkS7uxtyhmfXW5aT5zb1BqxW8yr4drdXBo6Y16PEM7t79D6Y4Ef89xe3XS6KtLemPZ2AvivF+bO0DwMAoiNPwCd2h7LBZ5/XrP/AeYbrl2Z5zb9raXrDNfWn92NqoN2cCidEKtnfqsy02LKN/lINH6WDNQJaYZrd4t5DTy/LVLmUsyr4dp1gecfJBwenApcQzh0ucFw7UXADsLRntGEqzn8Enh+X1ZG2AKcVhp6OLDYcO23AQNYrpXbGXj+X+lOEnh+O5AwXHsG4QeswcCjhmtPCzx/vYzqlC9dYl6jQq/YqJkKTUqg9int2bEs4WTgZ8I1dY4Rrpo2N+IEZ03g+a3AS3QuiNVMuD7PYeCJjmJ0rtjW0/kOAG9oWW+meUtNMFy7PcXWJII/MJ1ayDLmtcPsCDy/hXCawkIl6CcIV1M7qjrBK4TTFuij8K8CJgJrlelzXtnz+4HVwJ2B52/txSlfo3OBqlGU0dfbLr9sXso/oCbxtoJofEHojeCXqtYUbS+IxheEvgh+qWlP0fZCzs5tlGJ2dkXghYIJfjF2ABF4od8EXxAGGv8Dr/1V9FoRchkAAAAASUVORK5CYII=',
  signature: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAJYAAAAsCAYAAACHUEHxAAACGUlEQVR42u2c223DMAxFayFLZIIu1fG6VCfoGM6Xi8CVbIkvS/K5QP4SxZQuD0kh7bKu6wdC1kpsAcJYCGMhjIUQxkIYC2EshGz16PXBnp9ffxdsvz/fC0cFsUxNhTCWuTZSYTSMZUYryh/GgloNCXMX+qYeN382Wu1NdQdzDXHdMDK1Zp9uS2eStItuL2jVZqoZqHVE4GTtVKh1bKoZEmcPk1xMqYcDn41WteVvhtJeii9pF4da7aYaNYFa+sVksbjmwK+mleWkJmnUR6BWTelTGauHCceSWl7XADV78/6ekQhce+7JauMkB34lrUpJIj1kSSw9l0QJpUTG6imrtKX33QT7cp7b1Ii9sVrDo6RLEmCp+fOvFufWZq6WVpLPS6a12jiiY2k1paTn0xD1ISFFL9TaMrTmuVo2bFt7+1zp/dY9Z20src+QI9nZha02nlNiSSedGiJoH76VjpaE8zBVy3oaIxwRzgoeh8bSHshZplseSG4tyzKVo5k1xb0TxZqW6ub9is274k6pFHtpavSKoUQU7aQW2eYkjykl8oY8910em79fx8NULQNF77f3KQq1UbTyJEruasI7Dk9Keepfj2UZxN5Insaa6XdPOdKPFlOKqrmYqp/+J9xY1j1RVK8VWaIijTRCL9VUCj36qllpgipLoVfDi25urIhGFM2vhf9BioYkFsJYCGEshLEQxkIIYyGMhe6mF0uAKKO/+etDAAAAAElFTkSuQmCC',
  qrCode: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIQAAACEAQMAAABrihHkAAAABlBMVEX///8YJlt4kCruAAAA90lEQVR42s2VsXElMQxDnzw/x3bw+y/rOnisAA527MQX3C0TM9JwJAwIEhT8tmgrNfY+fvy48W+ZOYdMeA9zDg9xXtABDnlLh8d8AOaC8X9f/S2TcK4FzgsO9sjFcHiq86EwX6Rgrqd8DkBP4M95XheY2ASSbHCaoq1gHusDEata0y741JhIExc4qm0MN9zjuiiEJmWns00ilOd+h0ZMU5JkwyeVmAQWOGnvHWa6mR+rMWh00S8SNIl2g2PVIrb6XJ97Fhtvgyx8UWMt6qJfgm2isvGpVWqldbnnJROvSXc47wOTuRhX/wUZMnIyq375Lfdufn5PfAJb98CAw+cV0AAAAABJRU5ErkJggg=='
});
const VIEWPORTS = [
  { name: 'mobile-320', width: 320, height: 812 },
  { name: 'mobile-360', width: 360, height: 800 },
  { name: 'mobile-390', width: 390, height: 844 },
  { name: 'tablet-768', width: 768, height: 1024 },
  { name: 'laptop-1024', width: 1024, height: 900 },
  { name: 'desktop-1440', width: 1440, height: 1000 },
  { name: 'wide-1920', width: 1920, height: 1080 }
];
const PAGES = [
  { name: 'dashboard', file: 'dashboard.html', ready: '#dernieres-factures-body tr:not(.row-skeleton)', charts: ['chart-evolution', 'chart-repartition'] },
  { name: 'clients', file: 'clients.html', ready: '#clients-body tr:not(.row-skeleton)' },
  { name: 'produits', file: 'produits.html', ready: '#produits-body tr:not(.row-skeleton)' },
  { name: 'factures', file: 'factures.html', ready: '#factures-body tr:not(.row-skeleton)' },
  { name: 'facture-detail', file: 'facture-detail.html?id=987', ready: '.invoice-doc .sf-document-table tbody tr', standaloneDocument: true },
  { name: 'devis-detail', file: 'facture-detail.html?id=988', ready: '.invoice-doc .sf-document-table tbody tr', standaloneDocument: true },
  { name: 'factures-recurrentes', file: 'factures-recurrentes.html', ready: '#recurrentes-body tr' },
  { name: 'devis', file: 'devis.html', ready: '#devis-body tr', responsiveTable: '#devis-body' },
  { name: 'depenses', file: 'depenses.html', ready: '#depenses-body tr', responsiveTable: '#depenses-body' },
  { name: 'rapports', file: 'rapports.html', ready: '#table-body tr', charts: ['chart-ventes'], responsiveTable: '#table-body' },
  { name: 'comptabilite', file: 'comptabilite.html', ready: '#accounting-evolution-chart' },
  { name: 'finances', file: 'finances.html', ready: '#stat-prevision', charts: ['chart-finances'] },
  { name: 'parametres', file: 'parametres.html?view=documents', ready: '[data-template-card="classique"]' },
  { name: 'professionnel', file: 'professionnel.html', ready: '#pro-sales' },
  { name: 'confidentialite-info', file: 'confidentialite.html?from=workspace', ready: '.lp-back-link', public: true, infoPage: true },
  { name: 'support-info', file: 'support.html?from=workspace', ready: '.lp-back-link', public: true, infoPage: true },
  { name: 'conditions-info', file: 'conditions.html?from=workspace', ready: '.lp-back-link', public: true, infoPage: true },
  { name: 'aide-info', file: 'aide.html?from=workspace', ready: '.lp-back-link', public: true, infoPage: true },
  { name: 'nouvelle-facture', file: 'nouvelle-facture.html', ready: '#l1' },
  { name: 'crm', file: 'crm.html', ready: '#activity-form' },
  { name: 'internationalisation', file: 'internationalisation.html', ready: '#save-localization' },
  { name: 'automatisations', file: 'automatisations.html', ready: '#automation-form' },
  { name: 'abonnement', file: 'abonnement.html', ready: '#plan-cards .subscription-plan-card' },
  { name: 'groupe-entreprise', file: 'groupe-entreprise.html', ready: '#invite-company-form', plan: 'entreprise' },
  { name: 'invitation', file: 'invitation.html?type=company-group&token=' + 'a'.repeat(64), ready: '#accept-invite', public: true },
  { name: 'portail-client', file: 'portail-client.html#token=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef', ready: '.portal-hero', public: true },
  { name: 'admin', file: 'admin.html', ready: '#admin-dashboard:not([hidden])', noWorkspaceShell: true }
];

const DOCUMENT_TEMPLATES = [
  'classique', 'moderne', 'minimaliste', 'elegant', 'corporate', 'creatif',
  'prestige', 'heritage', 'diamant', 'executive', 'institution', 'signature', 'consolide',
  'epure', 'azur', 'circuit', 'platine', 'atelier', 'saveurs', 'nova', 'nordique',
  'luxe', 'tech', 'horizon', 'eclipse', 'saphir', 'conseil', 'imperial',
  'panorama', 'groupe', 'majeste'
];

function makeLong(prefix, length) {
  const filler = ' — Départements et services régionaux de gestion commerciale';
  let value = prefix;
  while (value.length < length) value += filler;
  const sample = value.slice(0, length);
  // Garder des chaînes longues sans couper un mot au milieu : les fixtures doivent
  // éprouver les retours à la ligne, pas donner l'impression que le PDF tronque le texte.
  if (value.length > length && /[\p{L}\p{M}]$/u.test(sample) &&
      /[\p{L}\p{M}]/u.test(value[length])) {
    return sample
      .replace(/[\p{L}\p{M}'’\-]+$/u, '')
      .replace(/\s+[—–-]$/u, '')
      .trimEnd();
  }
  return sample;
}

function makeFixtures() {
  if (DATASET === 'empty') {
    return {
      dashboard: {
        chiffre_affaires: 0,
        factures_emises: 0,
        nouveaux_clients: 0,
        valeur_stock: 0,
        tresorerie: 0,
        factures_payees: { n: 0, total: 0 },
        factures_en_attente: { n: 0, total: 0 },
        factures_en_retard: { n: 0, total: 0 },
        repartition_ventes: [],
        derniers_clients: [],
        derniers_paiements: [],
        dernieres_factures: []
      },
      ventes: [],
      clients: [],
      produits: [],
      factures: [],
      depenses: []
    };
  }

  const normal = DATASET === 'normal';
  const clientNom = normal
    ? 'Entreprise de démonstration'
    : makeLong('Société panafricaine de conseil, de logistique et de distribution ', 188);
  const email = normal
    ? 'comptabilite@exemple.sn'
    : 'direction.facturation.internationale.senegal+documents.longue-reference@entreprise-groupe-regional.example.com';
  const clients = [
    { id: 1, nom: clientNom, email, telephone: '+221 77 123 45 67', whatsapp: '+221 77 123 45 67', adresse: makeLong('Zone industrielle, route de Rufisque, bâtiment administratif ', 250), notes: makeLong('Notes de suivi client ', 800), total_du: 999999999999.99, total_facture: 999999999999.99 },
    { id: 2, nom: 'A', email: null, telephone: null, whatsapp: null, adresse: null, notes: null, total_du: 0, total_facture: 0 },
    { id: 3, nom: 'Coopérative des artisans et commerçants de la région de Thiès', email: 'contact@cooperative-thies.example', telephone: '+221 33 000 00 00', adresse: 'Thiès, Sénégal', total_du: 1200000, total_facture: 9800000 },
    { id: 4, nom: 'Cabinet Ndao & Associés — Expertise comptable', email: 'cabinet.ndao@example.sn', telephone: '+221 76 000 00 00', adresse: 'Dakar, Sénégal', total_du: 350000, total_facture: 1250000 },
    { id: 5, nom: 'Client sans téléphone ni adresse', email: 'client@example.sn', telephone: null, adresse: null, total_du: 0, total_facture: 25000 }
  ];

  const produits = [
    { id: 1, type_catalogue: 'produit', nom: makeLong('Matériel informatique professionnel — lot complet avec installation et maintenance ', 188), reference: 'REF-2026-ULTRA-LONGUE-REFERENCE-001', prix_ht: 999999999999.99, prix_achat: 600000000000, tva: 18, stock: 999999999 },
    { id: 2, type_catalogue: 'service', nom: 'Prestation de démonstration', reference: 'PRESTA-TEST-002', prix_ht: 8500, prix_achat: 4200, tva: 18, stock: 0 },
    { id: 3, type_catalogue: 'non_classe', nom: 'Bougie parfumée ambre et bois de santal', reference: 'BOUGIE-AMB-001', prix_ht: 8500, prix_achat: 4200, tva: 18, stock: 54 },
    { id: 4, type_catalogue: 'service', nom: 'Service de maintenance annuelle', reference: 'SERV-MAINT-2026', prix_ht: 1250000, prix_achat: 300000, tva: 18, stock: 0 },
    { id: 5, type_catalogue: 'produit', nom: 'Produit avec stock faible', reference: 'STOCK-LOW-1', prix_ht: 1000, prix_achat: 500, tva: 0, stock: 1 }
  ];

  const factures = [
    { id: 1, numero: 'FAC-' + 'X'.repeat(46), client_nom: clientNom, client_email: email, date_emission: '2026-11-10', date_echeance: '2026-11-20', total: 999999999999.99, montant_paye: 0, statut: 'en_retard' },
    { id: 2, numero: 'FAC-2026-0002', client_nom: 'A', client_email: '', date_emission: '2026-11-11', date_echeance: null, total: 0, montant_paye: 0, statut: 'payee' },
    { id: 3, numero: 'FAC-2026-0003', client_nom: 'Coopérative de Thiès', client_email: 'contact@cooperative-thies.example', date_emission: '2026-11-09', date_echeance: '2026-11-30', total: 1250000, montant_paye: 500000, statut: 'en_attente' },
    { id: 4, numero: 'FAC-2026-0004', client_nom: 'Cabinet Ndao & Associés', client_email: 'cabinet.ndao@example.sn', date_emission: '2026-11-08', date_echeance: '2026-11-18', total: 750000, montant_paye: 750000, statut: 'payee' },
    { id: 5, numero: 'FAC-2026-0005', client_nom: 'Client sans données facultatives', client_email: null, date_emission: '2026-11-07', date_echeance: null, total: 45000, montant_paye: 10000, statut: 'en_attente' }
  ];

  return {
    dashboard: {
      chiffre_affaires: normal ? 1250000 : 999999999999.99,
      factures_emises: normal ? 42 : 999999,
      nouveaux_clients: normal ? 3 : 999999,
      valeur_stock: normal ? 1875000 : 999999999999.99,
      tresorerie: normal ? 475000 : 999999999999.99,
      factures_payees: { n: normal ? 12 : 999999, total: normal ? 850000 : 999999999999.99 },
      factures_en_attente: { n: normal ? 4 : 999999, total: normal ? 350000 : 888888888888.88 },
      factures_en_retard: { n: normal ? 1 : 999999, total: normal ? 50000 : 777777777777.77 },
      repartition_ventes: normal ? [
        { type_catalogue: 'produit', total_ttc: 850000, nombre_lignes: 9 },
        { type_catalogue: 'service', total_ttc: 350000, nombre_lignes: 4 },
        { type_catalogue: 'non_classe', total_ttc: 50000, nombre_lignes: 2 }
      ] : [
        { type_catalogue: 'produit', total_ttc: 999999999999.99, nombre_lignes: 999999 },
        { type_catalogue: 'service', total_ttc: 888888888888.88, nombre_lignes: 999999 },
        { type_catalogue: 'non_classe', total_ttc: 777777777777.77, nombre_lignes: 999999 }
      ],
      derniers_clients: clients.slice(0, 5).map((c) => ({ id: c.id, nom: c.nom, email: c.email, telephone: c.telephone })),
      derniers_paiements: factures.slice(0, 5).map((f, index) => ({
        numero: f.numero,
        client_nom: f.client_nom,
        methode: index % 2 ? 'Virement bancaire' : 'Wave',
        date_paiement: '2026-11-12 10:15:00',
        montant: f.total
      })),
      dernieres_factures: factures.slice(0, 5).map(f => ({
        numero: f.numero,
        client_nom: f.client_nom,
        date_emission: f.date_emission,
        statut: f.statut,
        total: f.total
      }))
    },
    ventes: Array.from({ length: 14 }, (_, index) => ({
      label: '2026-' + String(index + 1).padStart(2, '0'),
      nb_factures: normal ? index + 2 : 999999 + index,
      quantite: normal ? (index + 1) * 3 : 999999999 + index,
      total: normal ? (index + 1) * 85000 : (index + 1) * 71234567890.12
    })),
    clients,
    produits,
    factures,
    depenses: [
      {
        id: 1,
        libelle: normal ? 'Achat de fournitures de bureau' : makeLong('Renouvellement du parc informatique, équipements réseau et maintenance du site principal ', 188),
        categorie: 'Équipement',
        montant: normal ? 185000 : 999999999999.99,
        date_depense: '2026-11-11',
        notes: makeLong('Dépense de contrôle visuel ', 260)
      },
      {
        id: 2,
        libelle: 'Transport et livraison',
        categorie: 'Logistique',
        montant: normal ? 45000 : 888888888888.88,
        date_depense: '2026-11-10',
        notes: ''
      }
    ]
  };
}

function contentType(file) {
  const ext = path.extname(file).toLowerCase();
  return ({
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp'
  })[ext] || 'application/octet-stream';
}

function createStaticServer() {
  return http.createServer((req, res) => {
    const requestUrl = new URL(req.url, 'http://127.0.0.1');
    let pathname = decodeURIComponent(requestUrl.pathname);
    if (pathname === '/__visual_bootstrap.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body></body></html>');
      return;
    }
    if (pathname === '/') pathname = '/index.html';
    const file = path.resolve(PUBLIC_DIR, '.' + pathname);
    if (!file.startsWith(PUBLIC_DIR + path.sep) && file !== PUBLIC_DIR) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    fs.readFile(file, (error, body) => {
      if (error) {
        res.writeHead(error.code === 'ENOENT' ? 404 : 500).end('Not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': contentType(file),
        'Cache-Control': 'no-store'
      });
      res.end(body);
    });
  });
}

const CHART_STUB = [
  '(function () {',
  '  class VisualChartStub {',
  '    constructor(canvas, config) {',
  '      canvas.dataset.sfChartAnimation = config.options && config.options.animation === false ? "disabled" : "enabled";',
  '      canvas.dataset.sfChartResponsive = String(config.options && config.options.responsive === true);',
  '      canvas.dataset.sfChartType = config.type || "unknown";',
  '      canvas.dataset.sfChartTickColor = config.options && config.options.scales && config.options.scales.y && config.options.scales.y.ticks ? String(config.options.scales.y.ticks.color || "") : "";',
  '      canvas.dataset.sfChartGridColor = config.options && config.options.scales && config.options.scales.y && config.options.scales.y.grid ? String(config.options.scales.y.grid.color || "") : "";',
  '      const context = canvas.getContext("2d");',
  '      const rect = canvas.getBoundingClientRect();',
  '      const width = Math.max(1, Math.floor(rect.width));',
  '      const height = Math.max(1, Math.floor(rect.height || 180));',
  '      const ratio = window.devicePixelRatio || 1;',
  '      canvas.width = width * ratio;',
  '      canvas.height = height * ratio;',
  '      context.scale(ratio, ratio);',
  '      context.clearRect(0, 0, width, height);',
  '      if (config.type === "doughnut") {',
  '        const dataset = config.data.datasets[0] || {};',
  '        const values = (dataset.data || []).map(value => Math.max(0, Number(value) || 0));',
  '        const colors = Array.isArray(dataset.backgroundColor) ? dataset.backgroundColor : [dataset.backgroundColor || "#1769F5"];',
  '        const total = values.reduce((sum, value) => sum + value, 0);',
  '        const radius = Math.max(12, Math.min(width, height) * 0.32);',
  '        const lineWidth = Math.max(16, Math.min(width, height) * 0.16);',
  '        let angle = -Math.PI / 2;',
  '        values.forEach((value, index) => {',
  '          if (!value || !total) return;',
  '          const nextAngle = angle + value / total * Math.PI * 2;',
  '          context.beginPath();',
  '          context.arc(width / 2, height / 2, radius, angle, nextAngle);',
  '          context.strokeStyle = colors[index % colors.length];',
  '          context.lineWidth = lineWidth;',
  '          context.lineCap = "butt";',
  '          context.stroke();',
  '          angle = nextAngle;',
  '        });',
  '      } else {',
  '        context.strokeStyle = "rgba(105,125,160,.16)"; context.lineWidth = 1;',
  '        for (let row = 1; row < 5; row++) { context.beginPath(); context.moveTo(0, row * height / 5); context.lineTo(width, row * height / 5); context.stroke(); }',
  '        context.strokeStyle = "#087A57"; context.lineWidth = 3; context.beginPath();',
  '        const points = [0.85, 0.72, 0.77, 0.55, 0.62, 0.39, 0.48, 0.28, 0.34, 0.12];',
  '        points.forEach((point, index) => { const x = 10 + index * (width - 20) / (points.length - 1); const y = point * (height - 18) + 9; if (index === 0) context.moveTo(x, y); else context.lineTo(x, y); });',
  '        context.stroke();',
  '      }',
  '      this.destroy = function () {};',
  '    }',
  '  }',
  '  window.Chart = VisualChartStub;',
  '})();'
].join('\n');

function fixtureFor(pathname, fixtures, requestUrl) {
  // L'utilisateur de la recette visuelle est le propriétaire de l'entreprise :
  // simuler explicitement ses permissions évite de confondre un endpoint non mocké
  // avec un utilisateur réellement privé de droits.
  if (pathname === '/api/pro/team/companies') {
    return { entreprises: [], entreprise_active: 1, permissions: ['*'] };
  }
  if (pathname === '/api/public/verifier/987/0123456789') return {
    type: 'facture',
    numero: 'FAC-VISUAL-0987',
    date_emission: '2026-11-15',
    total: 11800,
    devise: 'EUR',
    statut: 'en_attente',
    montant_paye: 3500,
    solde_restant: 8300,
    verifie_le: '2026-12-15T17:55:00.000Z',
    entreprise: 'SamaFacture — Société de test'
  };
  if (pathname === '/api/public/verifier/988/0123456789') return {
    type: 'devis',
    numero: 'DV-VISUAL-0988',
    date_emission: '2026-11-15',
    total: 25000,
    devise: 'FCFA',
    statut: 'en_attente',
    montant_paye: 0,
    solde_restant: null,
    verifie_le: '2026-12-15T17:56:00.000Z',
    entreprise: 'SamaFacture — Société de test'
  };
  if (pathname === '/api/pro/warehouses') return { entrepots: [
    { id: 1, code: 'PRINCIPAL', nom: 'Magasin principal', actif: 1, par_defaut: 1 },
    { id: 2, code: 'SECONDAIRE', nom: 'Dépôt secondaire', actif: 1, par_defaut: 0 }
  ] };
  if (pathname === '/api/factures-recurrentes') return { recurrentes: [] };
  if (pathname === '/api/dashboard') return fixtures.dashboard;
  if (pathname === '/api/pro/inventory/valuation') {
    return { valeur_totale: fixtures.dashboard.valeur_stock ?? 0, devise: 'FCFA' };
  }
  if (pathname === '/api/rapports/ventes') return { rows: fixtures.ventes };
  if (pathname === '/api/clients') return {
    clients: fixtures.clients,
    pagination: { page: 1, limite: 20, total: fixtures.clients.length, total_pages: fixtures.clients.length ? 1 : 0 }
  };
  if (pathname === '/api/produits') return {
    produits: fixtures.produits,
    pagination: { page: 1, limite: 20, total: fixtures.produits.length, total_pages: fixtures.produits.length ? 1 : 0 }
  };
  if (pathname === '/api/factures') return {
    factures: fixtures.factures,
    pagination: { page: 1, limite: 20, total: fixtures.factures.length, total_pages: fixtures.factures.length ? 1 : 0 }
  };
  if (/^\/api\/factures\/(987|988)$/.test(pathname)) {
    const isQuote = pathname.endsWith('/988');
    const lineCount = isQuote || DATASET === 'worst' ? 28 : 8;
    const lignes = Array.from({ length: lineCount }, (_, index) => ({
      designation: makeLong(
        (isQuote ? 'Lot de prestation et fournitures prévu au devis — ' : 'Prestation facturée — ') +
        String(index + 1).padStart(2, '0') + ' · ',
        DATASET === 'normal' ? 70 : 148
      ),
      quantite: index % 4 === 0 ? 2 : 1,
      prix_unitaire: 10000 + index * 250,
      tva: index % 5 === 0 ? 0 : 18,
      total_ligne: (index % 4 === 0 ? 2 : 1) * (10000 + index * 250) * (index % 5 === 0 ? 1 : 1.18)
    }));
    const sousTotal = lignes.reduce((sum, ligne) => sum + ligne.quantite * ligne.prix_unitaire, 0);
    const remise = 5000;
    const fraisLivraison = 2500;
    // Garder le jeu de données comptablement cohérent : la TVA est calculée sur la base
    // nette après remise, comme dans server/routes/factures.js.
    const totalTva = Number(lignes.reduce((sum, ligne) => {
      const base = ligne.quantite * ligne.prix_unitaire;
      const baseNette = sousTotal > 0 ? base - remise * (base / sousTotal) : base;
      return sum + baseNette * (Number(ligne.tva) || 0) / 100;
    }, 0).toFixed(2));
    const total = Number((sousTotal - remise + fraisLivraison + totalTva).toFixed(2));
    return {
      facture: {
        id: isQuote ? 988 : 987,
        numero: isQuote ? 'DV-2026-0988' : 'FAC-2026-0987',
        type: isQuote ? 'devis' : 'facture',
        statut: 'en_attente',
        client_nom: fixtures.clients[0]?.nom || 'Client de recette',
        client_adresse: fixtures.clients[0]?.adresse || 'Dakar, Sénégal',
        client_telephone: fixtures.clients[0]?.telephone || '+221 77 123 45 67',
        client_email: fixtures.clients[0]?.email || 'client@example.sn',
        date_emission: '2026-11-15',
        date_echeance: isQuote ? null : '2026-12-15',
        date_validite: isQuote ? '2026-12-15' : null,
        objet: isQuote ? 'Proposition commerciale détaillée et conditions de réalisation' : 'Prestation de services',
        reference_externe: isQuote ? 'BC-CLIENT-2026-0988' : 'BC-CLIENT-2026-0987',
        sous_total: sousTotal,
        total_tva: totalTva,
        remise,
        frais_livraison: fraisLivraison,
        total,
        montant_paye: isQuote ? 0 : 40000,
        commentaires: 'Document de démonstration généré uniquement pour la recette visuelle.',
        mode_paiement: isQuote ? null : 'Virement bancaire',
        conditions_reglement: isQuote ? 'Offre valable 30 jours. Acompte de 40 % après validation.' : 'Règlement sous 15 jours.'
      },
      lignes,
      qr_code: DOCUMENT_IMAGE_FIXTURES.qrCode
    };
  }
  if (pathname === '/api/depenses') return { depenses: fixtures.depenses || [] };
  if (pathname === '/api/rapports/comptabilite') {
    return {
      recettes: fixtures.dashboard.chiffre_affaires || 0,
      depenses: DATASET === 'empty' ? 0 : (DATASET === 'normal' ? 230000 : 999999999999.99),
      benefice: DATASET === 'empty' ? 0 : (DATASET === 'normal' ? 1020000 : 888888888888.88),
      tva_collectee: DATASET === 'empty' ? 0 : (DATASET === 'normal' ? 36000 : 777777777777.77)
    };
  }
  if (pathname === '/api/pro/accounting/config') return {
    comptes: [
      { id: 1, code: '411', libelle: 'Clients', classe: 4, nature: 'debit', lettrable: true, actif: 1 },
      { id: 2, code: '701', libelle: 'Ventes de marchandises', classe: 7, nature: 'credit', lettrable: false, actif: 1 },
      { id: 3, code: '521', libelle: 'Banques locales', classe: 5, nature: 'debit', lettrable: true, actif: 1 }
    ],
    journaux: [
      { id: 1, code: 'VE', libelle: 'Journal des ventes', actif: 1 },
      { id: 2, code: 'BQ', libelle: 'Journal de banque', actif: 1 }
    ]
  };
  if (pathname === '/api/pro/accounting/evolution') {
    const from = requestUrl?.searchParams.get('from') || null;
    const to = requestUrl?.searchParams.get('to') || null;
    if (!from || !to || DATASET === 'empty') return { evolution: [] };
    const first = new Date(from.slice(0, 7) + '-01T00:00:00');
    const last = new Date(to.slice(0, 7) + '-01T00:00:00');
    const evolution = [];
    for (const month = new Date(first); month <= last; month.setMonth(month.getMonth() + 1)) {
      const monthNumber = month.getMonth() + 1;
      const scale = 1 + (monthNumber % 6) / 10;
      const base = DATASET === 'normal' ? 250000 : 99999999999;
      const total = Number((base * scale).toFixed(2));
      evolution.push({
        periode: month.getFullYear() + '-' + String(monthNumber).padStart(2, '0'),
        total_debit: total,
        total_credit: total,
        nombre_ecritures: 1
      });
    }
    return { evolution, periode: { from, to } };
  }
  if (pathname === '/api/pro/accounting/trial-balance') {
    const from = requestUrl?.searchParams.get('from') || null;
    const to = requestUrl?.searchParams.get('to') || null;
    const month = from ? Number(from.slice(5, 7)) || 1 : 1;
    const scale = 1 + (month % 6) / 10;
    const base = DATASET === 'empty' ? 0 : (DATASET === 'normal' ? 250000 : 99999999999);
    const total = Number((base * scale).toFixed(2));
    return {
      balance: [],
      total_debit: total,
      total_credit: total,
      equilibree: true,
      periode: { from, to }
    };
  }
  if (pathname === '/api/pro/accounting/entries') return { ecritures: [] };
  if (pathname === '/api/pro/accounting/mappings') return { correspondances: [], categories_depenses: [] };
  if (pathname === '/api/pro/payments') return { paiements: [] };
  if (pathname === '/api/pro/company-group') return {
    groupe: { id: 1, nom: 'Groupe de démonstration', actif: true },
    societes: [
      { id: 1, entreprise_nom: 'SamaFacture Société principale', contact_nom: 'Compte principal', is_primary: true, pays_code: 'SN', devise: 'FCFA', email: 'direction@principal.example', entreprise_ninea: 'SN-DKR-2026-A001' },
      { id: 2, entreprise_nom: 'Filiale de démonstration', contact_nom: 'Compte filiale', is_primary: false, pays_code: 'SN', devise: 'FCFA', email: 'contact@filiale.example', entreprise_ninea: 'SN-DKR-2026-B002' }
    ],
    invitations: [
      { id: 11, invited_email: 'direction@future-filiale.example', expire_at: '2026-11-24 12:00:00', email_statut: 'queued', tentatives_email: 0 }
    ]
  };
  if (pathname === '/api/pro/company-group/dashboard') return {
    factures_par_devise: [{ devise: 'FCFA', nombre_factures: 15, total_facture: 12500000, total_encaisse: 8300000 }],
    depenses_par_devise: [{ devise: 'FCFA', nombre_depenses: 8, total_depenses: 2450000 }]
  };
  if (pathname === '/api/pro/company-group/membership') return { membre: false };
  if (pathname === '/api/pro/company-group/invitations/accept') return {
    verification_required: true,
    message: 'Un lien de confirmation a été envoyé à l’adresse email du propriétaire. Il expire après 20 minutes.'
  };
  if (pathname === '/api/abonnement/moyens-disponibles') return {
    wave: true,
    paydunya: true,
    tarifs: { starter: 5000, pro: 15000, entreprise: 35000 },
    facturation: {
      mode: 'paiement_unique',
      renouvellement_automatique: false,
      expiration_automatique: false,
      acces_jusqua_changement_manuel: true,
      activation: 'apres_confirmation'
    }
  };
  if (pathname === '/api/auth/me') return {
    user: {
      id: 1, nom: 'Compte de recette SamaFacture', entreprise_nom: 'SamaFacture — Société de test',
      entreprise_logo: DOCUMENT_IMAGE_FIXTURES.logo,
      signature_default: DOCUMENT_IMAGE_FIXTURES.signature,
      entreprise_conditions_reglement: 'Paiement sous 30 jours', devise: 'FCFA', plan: 'pro',
      locale: 'fr-FR', format_date: 'yyyy-MM-dd', fuseau_horaire: 'Africa/Dakar'
    }
  };
  if (pathname === '/api/pro/crm/overview') return {
    statistiques: { total_activites: DATASET === 'empty' ? 0 : 18, taches_ouvertes: DATASET === 'empty' ? 0 : 4, taches_en_retard: DATASET === 'empty' ? 0 : 1 },
    prochaines_taches: DATASET === 'empty' ? [] : [
      { id: 1, client_id: 1, client_nom: fixtures.clients[0]?.nom || 'Client recette', type: 'appel', titre: 'Rappeler le client après le devis', due_at: '2026-11-20 10:00:00', statut: 'a_faire' }
    ]
  };
  if (pathname === '/api/pro/crm/activities') return {
    activites: DATASET === 'empty' ? [] : [
      { id: 1, client_id: 1, client_nom: fixtures.clients[0]?.nom || 'Client recette', type: 'tache', titre: makeLong('Préparer le suivi commercial du grand compte ', 185), description: 'Compte rendu de recette visuelle.', statut: 'a_faire', due_at: '2026-11-20 10:00:00', created_at: '2026-11-12 09:00:00' },
      { id: 2, client_id: 2, client_nom: 'Client secondaire', type: 'appel', titre: 'Confirmer la réception du document', description: 'Note courte.', statut: 'terminee', due_at: null, created_at: '2026-11-11 16:00:00' }
    ]
  };
  if (pathname.startsWith('/api/pro/clients/') && pathname.endsWith('/portal')) return {
    client: fixtures.clients[0] || { id: 1, nom: 'Client recette', email: 'client@example.test' },
    portail_actif: false,
    acces: null
  };
  if (pathname === '/api/pro/localization') return {
    parametres: {
      pays_code: 'SN', langue: 'fr', locale: 'fr-SN', devise: 'FCFA',
      fuseau_horaire: 'Africa/Dakar', format_date: 'dd/MM/yyyy', regime_fiscal: 'standard'
    },
    options: {
      pays: ['SN','CI','ML','BF','FR','US'],
      devises: ['FCFA','XOF','XAF','EUR','USD'],
      fuseaux: ['Africa/Dakar','Africa/Abidjan','Europe/Paris','America/New_York','UTC'],
      formats_date: ['dd/MM/yyyy','yyyy-MM-dd','MM/dd/yyyy'],
      regimes_fiscaux: ['standard','simplifie','franchise','autre']
    }
  };
  if (pathname === '/api/pro/automations') return {
    automatisations: DATASET === 'empty' ? [] : [
      { id: 1, nom: 'Relance impayés chaque semaine', type: 'relance_impayes_email', actif: true, configuration: { jours_retard: 7, frequence_jours: 7 }, derniere_execution: null, prochaine_execution: '2026-11-13 08:00:00', dernier_resultat: null },
      { id: 2, nom: 'Alertes de stock faible', type: 'alerte_stock_email', actif: false, configuration: { frequence_jours: 1 }, derniere_execution: '2026-11-11 08:00:00', prochaine_execution: null, dernier_resultat: 'smtp_non_configure' }
    ]
  };
  if (pathname === '/api/admin/overview') {
    const empty = DATASET === 'empty';
    const large = DATASET === 'worst';
    const value = empty ? 0 : (large ? 999999999999.99 : 1250000);
    const count = empty ? 0 : (large ? 999999999 : 42);
    return {
      period: { from: '2026-10-28', to: '2026-11-26', days: 30, bucket: '%Y-%m-%d' },
      summary: {
        page_views: count,
        estimated_sessions: empty ? 0 : (large ? 888888888 : 31),
        registered_accounts: empty ? 0 : (large ? 999999999 : 248),
        new_accounts: empty ? 0 : (large ? 999999 : 18),
        active_trials: empty ? 0 : (large ? 999999 : 12),
        accounts_with_paid_plan: empty ? 0 : (large ? 999999 : 73),
        active_saas_subscriptions: empty ? 0 : (large ? 999999 : 39),
        accounts_with_confirmed_subscription_payment: empty ? 0 : (large ? 999999 : 28)
      },
      plans: {
        accounts_by_plan: empty ? [] : [
          { plan: 'gratuit', accounts: large ? 999999999 : 175 },
          { plan: 'starter', accounts: large ? 888888888 : 32 },
          { plan: 'pro', accounts: large ? 777777777 : 27 },
          { plan: 'entreprise', accounts: large ? 666666666 : 14 }
        ],
        active_saas_subscriptions_by_plan: empty ? [] : [
          { plan: 'pro', subscriptions: large ? 99999999 : 22 },
          { plan: 'entreprise', subscriptions: large ? 88888888 : 17 }
        ]
      },
      revenue: {
        period_by_currency: empty ? [] : [
          { currency: 'XOF', confirmed_payments: large ? 999999 : 17, amount: value },
          { currency: 'EUR', confirmed_payments: large ? 888888 : 3, amount: large ? 888888888888.88 : 950 }
        ],
        all_time_by_currency: empty ? [] : [
          { currency: 'XOF', confirmed_payments: large ? 9999999 : 83, amount: large ? 999999999999.99 : 12850000 },
          { currency: 'EUR', confirmed_payments: large ? 8888888 : 9, amount: large ? 888888888888.88 : 4200 }
        ],
        trend: empty ? [] : [
          { bucket: '2026-11-01', currency: 'XOF', confirmed_payments: large ? 999999 : 5, amount: large ? 999999999999.99 : 450000 },
          { bucket: '2026-11-12', currency: 'XOF', confirmed_payments: large ? 888888 : 7, amount: large ? 888888888888.88 : 620000 },
          { bucket: '2026-11-20', currency: 'EUR', confirmed_payments: large ? 777777 : 2, amount: large ? 777777777777.77 : 950 }
        ],
        by_plan_by_currency: empty ? [] : [
          { plan: 'pro', currency: 'XOF', confirmed_payments: large ? 999999 : 11, amount: large ? 999999999999.99 : 890000 },
          { plan: 'entreprise', currency: 'EUR', confirmed_payments: large ? 888888 : 3, amount: large ? 888888888888.88 : 950 }
        ],
        recurring_metrics_available: false,
        recurring_metrics_note: 'MRR et ARR non calculés : aucun cycle SaaS approuvé.'
      },
      traffic: {
        trend: empty ? [] : [
          { bucket: '2026-11-01', page_views: large ? 999999999 : 120, estimated_sessions: large ? 888888888 : 80 },
          { bucket: '2026-11-15', page_views: large ? 777777777 : 245, estimated_sessions: large ? 666666666 : 162 }
        ],
        top_pages: empty ? [] : [
          { page_path: '/dashboard.html', page_views: large ? 999999999 : 185, estimated_sessions: large ? 888888888 : 112 },
          { page_path: '/facture-detail.html', page_views: large ? 888888888 : 94, estimated_sessions: large ? 777777777 : 61 },
          { page_path: '/abonnement.html', page_views: large ? 777777777 : 36, estimated_sessions: large ? 666666666 : 24 }
        ]
      },
      signups: {
        trend: empty ? [] : [
          { bucket: '2026-11-01', new_accounts: large ? 999999999 : 8 },
          { bucket: '2026-11-15', new_accounts: large ? 888888888 : 13 }
        ]
      },
      definitions: {
        estimated_sessions: 'Sessions estimées par onglet.',
        accounts_with_paid_plan: 'Formule sélectionnée, ne prouvant pas un paiement.',
        subscription_revenue: 'Paiements d’abonnement confirmés uniquement.'
      }
    };
  }
  if (pathname === '/api/portal/') return {
    client: { nom: fixtures.clients[0]?.nom || 'Client de recette', email: fixtures.clients[0]?.email || 'client@example.test' },
    entreprise: { nom: 'SamaFacture — Société de test', logo: null, email: 'support@example.test', telephone: '+221 77 000 00 00', site_web: 'https://example.test', devise: 'FCFA', langue: 'fr', locale: 'fr-SN' },
    resume: { nb_factures: DATASET === 'empty' ? 0 : 3, nb_devis: DATASET === 'empty' ? 0 : 2, solde_du: DATASET === 'empty' ? 0 : 250000 },
    documents: DATASET === 'empty' ? [] : [
      { id: 1, numero: 'FAC-2026-0001', type: 'facture', date_emission: '2026-11-10', date_echeance: '2026-11-20', statut: 'en_attente', total: 250000, montant_paye: 50000, solde: 200000, devise: 'FCFA', lignes: [{ designation: 'Prestation de conseil', quantite: 2, prix_unitaire: 125000, tva: 18, total_ligne: 250000 }] },
      { id: 2, numero: 'DEV-2026-0002', type: 'devis', date_emission: '2026-11-11', date_validite: '2026-12-15', statut: 'en_attente', total: 180000, montant_paye: 0, solde: 180000, devise: 'FCFA', portail_decision: null, lignes: [{ designation: 'Maintenance annuelle', quantite: 1, prix_unitaire: 180000, tva: 18, total_ligne: 180000 }] }
    ]
  };
  return {};
}

async function preparePage(browser, baseUrl, fixtures, reduceMotion, apiFailures = {}) {
  const page = await browser.newPage();
  page.__visualApiRequests = [];
  page.on('requestfailed', request => {
    if (request.url().includes('/api/')) page.__visualApiRequests.push({
      method: request.method(), url: request.url(), failed: request.failure()?.errorText || 'request failed'
    });
  });
  await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
  await page.emulateMediaFeatures([
    { name: 'prefers-reduced-motion', value: reduceMotion ? 'reduce' : 'no-preference' }
  ]);
  // Le service worker servirait les bibliothèques locales en contournant l’interception.
  await page.setBypassServiceWorker(true);
  await page.setRequestInterception(true);
  page.on('request', (request) => {
    const url = request.url();
    if (url.includes('/api/')) {
      page.__visualApiRequests.push({ method: request.method(), url });
      let response = {};
      try {
        const requestUrl = new URL(url);
        const apiFailure = apiFailures[requestUrl.pathname];
        if (apiFailure) {
          request.respond({
            status: apiFailure.status || 503,
            contentType: 'application/json',
            body: JSON.stringify(apiFailure.body || { error: 'Service temporairement indisponible' })
          }).catch(() => {});
          return;
        }
        const refererPath = (() => {
          try { return new URL(request.headers().referer || '').pathname; }
          catch (_) { return ''; }
        })();
        const fromQrVerificationPage = refererPath === '/verifier.html';
        const hasVisualAuthorization = request.headers().authorization === 'Bearer visual-recette-token';
        if (fromQrVerificationPage &&
            /^\/api\/factures\/(?:987|988)(?:\/pdf)?$/.test(requestUrl.pathname) &&
            !hasVisualAuthorization) {
          request.respond({
            status: 401,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'Non autorisé' })
          }).catch(() => {});
          return;
        }
        if (fromQrVerificationPage && requestUrl.pathname === '/api/factures/987/pdf') {
          request.respond({
            status: 200,
            contentType: 'application/pdf',
            headers: { 'Content-Disposition': 'attachment; filename="facture-987.pdf"' },
            body: Buffer.from('%PDF-1.4\\n% fixture de recette visuelle\\n%%EOF')
          }).catch(() => {});
          return;
        }
        if (request.method() === 'POST' && requestUrl.pathname === '/api/factures') {
          response = { facture: { id: 987, numero: 'FAC-VISUAL-0987' } };
        } else {
          response = fixtureFor(requestUrl.pathname, fixtures, requestUrl);
        }
        if (requestUrl.pathname === '/api/auth/me' && response.user) {
          // Permet à la recette d'exercer explicitement chaque modèle sans modifier
          // les données de production ni ajouter de paramètre à l'API métier.
          const referer = request.headers().referer || '';
          try {
            const refererUrl = new URL(referer);
            const visualTemplate = refererUrl.pathname.endsWith('/facture-detail.html')
              ? refererUrl.searchParams.get('visualTemplate')
              : null;
            if (DOCUMENT_TEMPLATES.includes(visualTemplate)) {
              response.user.facture_template = visualTemplate;
            }
          } catch (error) {
            // Un Referer absent ou invalide conserve le modèle de recette par défaut.
          }
        }
      } catch (error) {
        response = {};
      }
      request.respond({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(response)
      }).catch(() => {});
      return;
    }
    if (url.includes('chart.umd.min.js')) {
      request.respond({ status: 200, contentType: 'text/javascript', body: CHART_STUB }).catch(() => {});
      return;
    }
    if (url.includes('socket.io.min.js') ||
        url.includes('fonts.googleapis.com') ||
        url.includes('fonts.gstatic.com')) {
      request.abort('blockedbyclient').catch(() => {});
      return;
    }
    request.continue().catch(() => {});
  });
  // Poser les valeurs de session depuis une origine déjà chargée est plus fiable que
  // les init scripts sur certains builds de Chromium ; l'application métier n'est chargée
  // qu'après la création de cette session fictive.
  await page.goto(baseUrl + '/__visual_bootstrap.html', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => {
    localStorage.setItem('sf_token', 'visual-recette-token');
    localStorage.setItem('sf_user', JSON.stringify({
      id: 1,
      nom: 'SamaFacture — Compte de recette',
      entreprise_nom: 'SamaFacture — Société de test',
      devise: 'FCFA',
      plan: 'pro'
    }));
    localStorage.setItem('sf_theme', 'light');
  });
  // Le global est réinitialisé lorsque Puppeteer navigue vers chaque page métier.
  // Le réinjecter sur chaque nouveau document évite une API cross-origin et son préflight CORS.
  await page.evaluateOnNewDocument(() => {
    window.SAMAFACTURE_API_URL = location.origin + '/api';
    // La recette visuelle simule un client à jeton local (interception des requêtes avec un
    // jeton fictif) ; le navigateur web réel, lui, utilise le cookie HttpOnly sans jeton lisible.
    window.SAMAFACTURE_INTERNAL_RENDER = true;
  });
  return page;
}

async function verifyPage(page, baseUrl, pageDefinition, viewport, screenshots) {
  const pageErrors = [];
  const onPageError = (error) => pageErrors.push(error.message);
  page.on('pageerror', onPageError);
  const workspacePage = !pageDefinition.public && !pageDefinition.standaloneDocument && !pageDefinition.noWorkspaceShell;

  await page.setViewport({ width: viewport.width, height: viewport.height, deviceScaleFactor: 1 });
  if (pageDefinition.plan) {
    await page.evaluate((plan) => {
      const user = JSON.parse(localStorage.getItem('sf_user') || '{}');
      user.plan = plan;
      localStorage.setItem('sf_user', JSON.stringify(user));
    }, pageDefinition.plan);
  }
  await page.goto(baseUrl + '/' + pageDefinition.file, { waitUntil: 'domcontentloaded' });
  try {
    await page.waitForSelector(pageDefinition.ready, { timeout: 15000 });
  } catch (error) {
    const diagnostic = await page.evaluate(() => ({
      title: document.title,
      url: location.href,
      apiBase: window.SAMAFACTURE_API_URL || null,
      hasToken: Boolean(localStorage.getItem('sf_token')),
      bodyText: (document.body?.innerText || '').slice(0, 900),
      bodyTextTail: (document.body?.innerText || '').slice(-900),
      loadingRows: document.querySelectorAll('.row-skeleton').length,
      invoicesBody: document.getElementById('dernieres-factures-body')?.innerHTML.slice(0, 400) || null
    })).catch(e => ({ evaluateError: e.message }));
    throw new Error(pageDefinition.name + ' indisponible; diagnostic=' +
      JSON.stringify({ ...diagnostic, apiRequests: page.__visualApiRequests, pageErrors }) +
      '; cause=' + error.message);
  }

  if (pageDefinition.name === 'factures-recurrentes' && viewport.width <= 640) {
    await page.click('.page-header > .btn-primary');
    await page.waitForFunction(() => {
      const dialog = document.getElementById('modal');
      return dialog && getComputedStyle(dialog).display !== 'none';
    }, { timeout: 5000 });

    const initialRow = await page.evaluate(() => {
      const table = document.querySelector('#lignes-body');
      const row = table?.querySelector('tr');
      const article = row?.querySelector('.recurrent-line-article');
      const product = row?.querySelector('.ligne-produit');
      const designation = row?.querySelector('.ligne-designation');
      const quantity = row?.querySelector('.ligne-qte');
      const price = row?.querySelector('.ligne-pu');
      const vat = row?.querySelector('.ligne-tva');
      const rect = element => {
        const value = element?.getBoundingClientRect();
        return value ? { left: value.left, right: value.right, top: value.top, bottom: value.bottom, width: value.width, height: value.height } : null;
      };
      return {
        modalTitle: document.getElementById('modal-title')?.textContent.trim(),
        overlayZ: Number.parseInt(getComputedStyle(document.getElementById('modal')).zIndex, 10) || 0,
        topbarZ: Number.parseInt(getComputedStyle(document.querySelector('.app-topbar')).zIndex, 10) || 0,
        panel: rect(document.querySelector('#modal > .card')),
        article: rect(article),
        product: rect(product),
        designation: rect(designation),
        quantity: rect(quantity),
        price: rect(price),
        vat: rect(vat),
        rowDisplay: row ? getComputedStyle(row).display : '',
        tableWidth: document.querySelector('.recurrent-lines-table')?.getBoundingClientRect().width || 0,
        viewport: window.innerWidth,
        documentWidth: document.documentElement.scrollWidth,
        productOptions: product?.options.length || 0,
        titleVisible: (() => {
          const title = document.getElementById('modal-title');
          const r = title?.getBoundingClientRect();
          return Boolean(r && r.width > 0 && r.height > 0 && r.top >= -1 && r.bottom <= window.innerHeight + 1);
        })()
      };
    });

    assert.equal(initialRow.modalTitle, 'Nouvelle facture récurrente',
      'La fenêtre de création récurrente doit être réellement ouverte.');
    assert.ok(initialRow.overlayZ > initialRow.topbarZ,
      'La fenêtre de création doit recouvrir le bandeau mobile : ' + JSON.stringify(initialRow));
    assert.ok(initialRow.panel && initialRow.panel.width <= viewport.width + 1,
      'Le panneau du formulaire doit tenir dans la largeur du téléphone : ' + JSON.stringify(initialRow));
    assert.equal(initialRow.titleVisible, true,
      'Le titre de la fenêtre doit rester visible à l’ouverture : ' + JSON.stringify(initialRow));
    assert.equal(initialRow.rowDisplay, 'grid',
      'La ligne d’article doit se transformer en carte sur téléphone : ' + JSON.stringify(initialRow));
    if (DATASET !== 'empty') {
      assert.ok(initialRow.productOptions >= 2,
        'Le catalogue de produits de test doit être chargé avant la sélection.');
    }
    assert.ok(initialRow.article && initialRow.product && initialRow.designation &&
      initialRow.quantity && initialRow.price && initialRow.vat,
      'Les cinq champs de la ligne doivent être présents.');
    assert.ok(initialRow.product.bottom <= initialRow.designation.top + 1,
      'Produit et Désignation doivent être empilés sans chevauchement : ' + JSON.stringify(initialRow));
    assert.ok(initialRow.product.width <= initialRow.article.width + 1 &&
      initialRow.designation.width <= initialRow.article.width + 1,
      'Produit et Désignation doivent rester dans la largeur de leur carte.');
    assert.ok(initialRow.tableWidth <= viewport.width + 1 &&
      initialRow.documentWidth <= viewport.width + 1,
      'Le formulaire ne doit pas créer de débordement horizontal : ' + JSON.stringify(initialRow));

    if (DATASET !== 'empty') {
      await page.select('#l1-produit', '2');
      const selectedProduct = await page.evaluate(() => ({
        designation: document.querySelector('#l1-designation')?.value,
        price: document.querySelector('#l1 .ligne-pu')?.value,
        vat: document.querySelector('#l1 .ligne-tva')?.value
      }));
      assert.deepEqual(selectedProduct, {
        designation: 'Prestation de démonstration',
        price: '8500',
        vat: '18'
      }, 'La sélection du catalogue doit continuer à remplir la désignation, le prix et la TVA.');

      // Capturer aussi le cas extrême d’une désignation issue d’un produit très long.
      await page.select('#l1-produit', '1');
      const longProduct = await page.$eval('#l1-designation', element => ({
        length: element.value.length,
        value: element.value
      }));
      assert.ok(longProduct.length >= 100,
        'La fixture doit exercer une désignation longue et réaliste.');
    }

    // Vérifier que le panneau interne défile réellement jusqu'aux actions de formulaire.
    // Une capture prise uniquement en haut peut masquer un bouton Enregistrer inaccessible.
    await page.$eval('#modal > .card', panel => {
      panel.scrollTop = panel.scrollHeight;
    });
    const bottomControls = await page.evaluate(() => {
      const panel = document.querySelector('#modal > .card');
      const submit = document.querySelector('#recurrente-form button[type="submit"]');
      const cancel = document.querySelector('#recurrente-form button[data-sf-click="closeModal"]');
      if (!panel || !submit || !cancel) return { found: false };
      const panelRect = panel.getBoundingClientRect();
      const submitRect = submit.getBoundingClientRect();
      const cancelRect = cancel.getBoundingClientRect();
      const inside = rect => rect.top >= panelRect.top - 1 &&
        rect.bottom <= panelRect.bottom + 1 &&
        rect.top >= -1 && rect.bottom <= window.innerHeight + 1;
      return {
        found: true,
        scrollHeight: panel.scrollHeight,
        clientHeight: panel.clientHeight,
        scrollTop: panel.scrollTop,
        maxScrollTop: Math.max(0, panel.scrollHeight - panel.clientHeight),
        submitText: submit.textContent.trim(),
        submitVisible: inside(submitRect),
        cancelVisible: inside(cancelRect),
        panelBottom: panelRect.bottom,
        viewportHeight: window.innerHeight
      };
    });

    assert.equal(bottomControls.found, true,
      'Les actions du formulaire doivent être présentes dans le panneau.');
    assert.ok(bottomControls.scrollHeight > bottomControls.clientHeight,
      'Le formulaire long doit rendre le panneau réellement défilable : ' + JSON.stringify(bottomControls));
    assert.ok(bottomControls.scrollTop >= bottomControls.maxScrollTop - 1,
      'Le panneau doit atteindre sa position basse : ' + JSON.stringify(bottomControls));
    assert.equal(bottomControls.submitText, 'Enregistrer');
    assert.equal(bottomControls.submitVisible, true,
      'Le bouton Enregistrer doit être entièrement visible après défilement : ' + JSON.stringify(bottomControls));
    assert.equal(bottomControls.cancelVisible, true,
      'Le bouton Annuler doit être entièrement visible après défilement : ' + JSON.stringify(bottomControls));

    await page.screenshot({
      path: path.join(screenshots, 'factures-recurrentes-create-modal-bottom-' + viewport.name + '-' + DATASET + '.png'),
      fullPage: false
    });
    await page.screenshot({
      path: path.join(screenshots, 'factures-recurrentes-create-modal-' + viewport.name + '-' + DATASET + '.png'),
      fullPage: false
    });
    await page.click('#modal button[data-sf-click="closeModal"]');
    await page.waitForFunction(() => getComputedStyle(document.getElementById('modal')).display === 'none');
  }

  if (pageDefinition.standaloneDocument && viewport.width <= 640) {
    await page.waitForFunction(() => {
      const qr = document.querySelector('.invoice-doc .sf-doc-footer img[alt="QR code de vérification"]');
      return qr && qr.complete && qr.naturalWidth > 0;
    }, { timeout: 10000 });

    const footerGeometry = await page.evaluate(() => {
      const documentNode = document.querySelector('.invoice-doc');
      const footer = documentNode?.querySelector('.sf-doc-footer');
      const stamp = footer?.querySelector('.stamp');
      const qr = footer?.querySelector('img[alt="QR code de vérification"]');
      if (!documentNode || !footer || !stamp || !qr) return { found: false };
      const documentRect = documentNode.getBoundingClientRect();
      const documentStyle = getComputedStyle(documentNode);
      const stampRect = stamp.getBoundingClientRect();
      const qrRect = qr.getBoundingClientRect();
      const contentLeft = documentRect.left +
        (parseFloat(documentStyle.borderLeftWidth) || 0) +
        (parseFloat(documentStyle.paddingLeft) || 0);
      const contentRight = documentRect.right -
        (parseFloat(documentStyle.borderRightWidth) || 0) -
        (parseFloat(documentStyle.paddingRight) || 0);
      return {
        found: true,
        flexWrap: getComputedStyle(footer).flexWrap,
        contentLeft,
        contentRight,
        stampLeft: stampRect.left,
        stampRight: stampRect.right,
        stampWidth: stampRect.width,
        stampHeight: stampRect.height,
        qrLeft: qrRect.left,
        qrRight: qrRect.right,
        qrWidth: qrRect.width,
        qrHeight: qrRect.height
      };
    });
    assert.equal(footerGeometry.found, true,
      pageDefinition.name + ' : le QR code et le cachet du pied de page doivent être présents.');
    assert.equal(footerGeometry.flexWrap, 'wrap',
      pageDefinition.name + ' : le pied de page doit pouvoir passer sur deux lignes sur mobile.');
    assert.ok(footerGeometry.stampWidth > 0 && footerGeometry.stampHeight > 0,
      pageDefinition.name + ' : le cachet de paiement doit rester visible.');
    assert.ok(footerGeometry.stampLeft >= footerGeometry.contentLeft - 1 &&
      footerGeometry.stampRight <= footerGeometry.contentRight + 1,
      pageDefinition.name + ' : le cachet circulaire ne doit pas être rogné par les marges du document à ' +
      viewport.width + 'px : ' + JSON.stringify(footerGeometry));
    assert.ok(footerGeometry.qrWidth > 0 && footerGeometry.qrHeight > 0 &&
      footerGeometry.qrLeft >= footerGeometry.contentLeft - 1 &&
      footerGeometry.qrRight <= footerGeometry.contentRight + 1,
      pageDefinition.name + ' : le QR code doit rester visible dans le pied de page à ' +
      viewport.width + 'px : ' + JSON.stringify(footerGeometry));

    const mobileTableMetrics = await page.evaluate(() => {
      const documentNode = document.querySelector('.invoice-doc');
      const table = documentNode?.querySelector('.sf-document-table');
      const tbody = table?.querySelector('tbody');
      const rows = tbody ? Array.from(tbody.querySelectorAll(':scope > tr')) : [];
      if (!documentNode || !table || !tbody || !rows.length) return { found: false };
      const documentRect = documentNode.getBoundingClientRect();
      const documentStyle = getComputedStyle(documentNode);
      const contentLeft = documentRect.left +
        (parseFloat(documentStyle.borderLeftWidth) || 0) +
        (parseFloat(documentStyle.paddingLeft) || 0);
      const contentRight = documentRect.right -
        (parseFloat(documentStyle.borderRightWidth) || 0) -
        (parseFloat(documentStyle.paddingRight) || 0);
      const tableRect = table.getBoundingClientRect();
      const cells = rows.flatMap(row =>
        Array.from(row.querySelectorAll(':scope > td')).map(cell => {
          const rect = cell.getBoundingClientRect();
          return {
            label: cell.getAttribute('data-label') || '',
            pseudoLabel: getComputedStyle(cell, '::before').content,
            width: rect.width,
            height: rect.height,
            left: rect.left,
            right: rect.right,
            text: (cell.textContent || '').trim()
          };
        })
      );
      return {
        found: true,
        tableLeft: tableRect.left,
        tableRight: tableRect.right,
        tableWidth: tableRect.width,
        tableClientWidth: table.clientWidth,
        tableScrollWidth: table.scrollWidth,
        contentLeft,
        contentRight,
        rowDisplay: getComputedStyle(rows[0]).display,
        theadPosition: getComputedStyle(table.querySelector('thead')).position,
        rowCount: rows.length,
        cellsPerRow: rows.map(row => row.querySelectorAll(':scope > td').length),
        cells
      };
    });
    assert.equal(mobileTableMetrics.found, true,
      pageDefinition.name + ' : le tableau des lignes doit être présent sur mobile.');
    assert.ok(mobileTableMetrics.tableWidth <= mobileTableMetrics.contentRight - mobileTableMetrics.contentLeft + 1,
      pageDefinition.name + ' : le tableau doit tenir dans la largeur intérieure du document : ' +
      JSON.stringify(mobileTableMetrics));
    assert.ok(mobileTableMetrics.tableScrollWidth <= mobileTableMetrics.tableClientWidth + 1,
      pageDefinition.name + ' : les colonnes ne doivent plus nécessiter de défilement horizontal : ' +
      JSON.stringify(mobileTableMetrics));
    assert.equal(mobileTableMetrics.rowDisplay, 'grid',
      pageDefinition.name + ' : chaque ligne doit être présentée sous forme de carte à deux colonnes.');
    assert.equal(mobileTableMetrics.theadPosition, 'absolute',
      pageDefinition.name + ' : les en-têtes de tableau doivent rester accessibles sans prendre de place visuelle.');
    assert.ok(mobileTableMetrics.cellsPerRow.every(count => count === 5),
      pageDefinition.name + ' : les cinq cellules financières doivent être conservées pour chaque ligne.');
    const expectedLabels = ['Désignation', 'Quantité', 'Prix unitaire HT', 'TVA', 'Montant TTC'];
    assert.ok(mobileTableMetrics.cells.every((cell, index) =>
      cell.label === expectedLabels[index % 5] &&
      cell.pseudoLabel !== 'none' &&
      cell.pseudoLabel !== 'normal' &&
      cell.width > 0 &&
      cell.height > 0 &&
      cell.left >= mobileTableMetrics.tableLeft - 1 &&
      cell.right <= mobileTableMetrics.tableRight + 1
    ), pageDefinition.name + ' : désignation, quantité, prix, TVA et montant TTC doivent tous être visibles et étiquetés : ' +
      JSON.stringify(mobileTableMetrics.cells));
  }

  if (pageDefinition.name === 'admin') {
    await page.waitForFunction(() => {
      const traffic = document.getElementById('traffic-chart');
      const signups = document.getElementById('signup-chart');
      return traffic?.dataset.sfChartType && signups?.dataset.sfChartType;
    }, { timeout: 15000 });
    const adminUi = await page.evaluate(() => ({
      dashboardVisible: document.getElementById('admin-dashboard')?.hidden === false,
      loadingStateHidden: (() => {
        const loading = document.getElementById('admin-state');
        return Boolean(loading && loading.hidden &&
          getComputedStyle(loading).display === 'none' &&
          loading.getClientRects().length === 0);
      })(),
      kpiCount: document.querySelectorAll('.admin-kpi').length,
      trafficChart: Boolean(document.getElementById('traffic-chart')?.dataset.sfChartType),
      signupChart: Boolean(document.getElementById('signup-chart')?.dataset.sfChartType),
      revenueChartCount: document.querySelectorAll('#revenue-charts canvas').length,
      revenueCards: document.querySelectorAll('#revenue-cards .admin-revenue-card').length,
      revenueRows: document.querySelectorAll('#revenue-table tr').length,
      planRows: document.querySelectorAll('#plans-table tr').length,
      pageRows: document.querySelectorAll('#pages-table tr').length,
      fromDate: document.getElementById('period-from')?.value || '',
      toDate: document.getElementById('period-to')?.value || '',
      horizontalOverflow: document.documentElement.scrollWidth - window.innerWidth
    }));
    assert.equal(adminUi.dashboardVisible, true,
      'Le centre administrateur doit terminer son chargement avec des données de démonstration.');
    assert.equal(adminUi.loadingStateHidden, true,
      'Le panneau de chargement doit être masqué et ne plus occuper d’espace après le rendu.');
    assert.equal(adminUi.kpiCount, 6, 'Les six indicateurs de pilotage doivent être affichés.');
    assert.equal(adminUi.trafficChart, true, 'Le graphique de fréquentation doit être construit.');
    assert.equal(adminUi.signupChart, true, 'Le graphique des inscriptions doit être construit.');
    assert.ok(adminUi.revenueChartCount >= (DATASET === 'empty' ? 0 : 2),
      'Les graphiques de revenus doivent être séparés par devise : ' + JSON.stringify(adminUi));
    assert.ok(adminUi.revenueCards >= 1, 'La synthèse de revenus doit afficher ses cartes.');
    assert.ok(adminUi.revenueRows >= 1 && adminUi.planRows >= 1 && adminUi.pageRows >= 1,
      'Les tableaux des revenus, formules et pages doivent être présents.');
    assert.ok(adminUi.fromDate && adminUi.toDate, 'Les deux filtres de période doivent être initialisés.');
    assert.ok(adminUi.horizontalOverflow <= 1,
      'Le centre administrateur ne doit pas déborder horizontalement à ' + viewport.width + 'px : ' + JSON.stringify(adminUi));
  }

  if (pageDefinition.name === 'admin') {
    const skipLink = await page.evaluate(() => {
      const link = document.querySelector('.admin-skip-link');
      const main = document.getElementById('main-content');
      return {
        exists: Boolean(link),
        targetExists: Boolean(link && main && link.getAttribute('href') === '#main-content'),
        targetIsMain: Boolean(main && main.tagName === 'MAIN'),
        firstTabStop: Boolean(link && link.tabIndex === 0 &&
          document.querySelector('body')?.firstElementChild === link)
      };
    });
    assert.equal(skipLink.exists, true, 'Le centre admin doit proposer un lien d’évitement clavier.');
    assert.equal(skipLink.targetExists, true, 'Le lien d’évitement doit cibler le contenu principal.');
    assert.equal(skipLink.targetIsMain, true, 'La cible du lien d’évitement doit être le repère principal.');
    assert.equal(skipLink.firstTabStop, true, 'Le lien d’évitement doit être le premier arrêt clavier.');
  }

  if (pageDefinition.infoPage) {
    const returnNavigation = await page.evaluate(() => {
      const link = document.querySelector('.lp-back-link[data-smart-back]');
      const header = document.querySelector('body.info-page .lp-header');
      if (!link || !header) return { found: false };
      const rect = link.getBoundingClientRect();
      const linkStyle = getComputedStyle(link);
      const headerStyle = getComputedStyle(header);
      return {
        found: true,
        visible: linkStyle.display !== 'none' && linkStyle.visibility !== 'hidden' &&
          rect.width > 0 && rect.height >= 40 && rect.left >= -1 && rect.right <= window.innerWidth + 1,
        stickyHeader: headerStyle.position === 'sticky',
        fallback: link.getAttribute('href'),
        hasWorkspaceContext: new URLSearchParams(location.search).get('from') === 'workspace'
      };
    });
    assert.equal(returnNavigation.found, true,
      pageDefinition.name + ' doit afficher le bouton Retour.');
    assert.equal(returnNavigation.visible, true,
      pageDefinition.name + ' : le bouton Retour doit rester visible dans la largeur de l’écran : ' + JSON.stringify(returnNavigation));
    assert.equal(returnNavigation.stickyHeader, true,
      pageDefinition.name + ' : la barre de navigation doit rester accessible pendant le défilement.');
    assert.equal(returnNavigation.fallback, 'dashboard.html',
      pageDefinition.name + ' : une arrivée directe depuis l’espace doit revenir au tableau de bord.');
    assert.equal(returnNavigation.hasWorkspaceContext, true,
      pageDefinition.name + ' doit conserver le contexte de l’espace de travail.');
  }

  if (pageDefinition.name === 'produits' && DATASET !== 'empty') {
    const catalogue = await page.evaluate(() => [...document.querySelectorAll('#produits-body tr')].map(row => ({
      type: row.querySelector('[data-label="Type"]')?.textContent.trim() || '',
      stock: row.querySelector('[data-label="Stock"]')?.textContent.trim() || ''
    })));
    assert.deepEqual(catalogue.map(row => row.type).sort(), ['Non classé', 'Produit', 'Produit', 'Service', 'Service'].sort(),
      'La recette du catalogue doit couvrir les trois types de fiche.');
    assert.ok(catalogue.filter(row => row.type === 'Service').every(row => row.stock === '—'),
      'Un service ne doit jamais afficher de quantité de stock physique.');
  }

  if (['clients', 'produits'].includes(pageDefinition.name) && viewport.width <= 640) {
    const createAction = await page.evaluate(() => {
      const action = document.querySelector('.workspace-mobile-create-actions > button');
      if (!action) return { found: false };
      const rect = action.getBoundingClientRect();
      const style = getComputedStyle(action);
      return {
        found: true,
        visible: style.display !== 'none' && style.visibility !== 'hidden' &&
          rect.width > 0 && rect.height >= 44 && rect.top >= -1 && rect.bottom <= window.innerHeight + 1,
        text: action.textContent.trim(),
        target: action.getAttribute('aria-controls'),
        horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1
      };
    });
    assert.equal(createAction.found, true,
      pageDefinition.name + ' doit proposer une action de création mobile.');
    assert.equal(createAction.visible, true,
      pageDefinition.name + ' : le bouton de création doit être visible sans défilement horizontal : ' + JSON.stringify(createAction));
    assert.equal(createAction.target, 'modal',
      pageDefinition.name + ' : le bouton doit ouvrir la fenêtre de création existante.');
    assert.equal(createAction.horizontalOverflow, false,
      pageDefinition.name + ' ne doit pas déborder horizontalement à ' + viewport.width + 'px.');

    await page.click('.workspace-mobile-create-actions > button');
    await page.waitForFunction(() => {
      const dialog = document.getElementById('modal');
      return dialog && getComputedStyle(dialog).display !== 'none' &&
        dialog.getAttribute('aria-hidden') === 'false';
    }, { timeout: 5000 });
    const dialogMetrics = await page.evaluate(() => {
      const dialog = document.getElementById('modal');
      const panel = dialog?.querySelector('.workspace-modal-panel');
      const actions = dialog?.querySelector('.workspace-modal-actions');
      const save = actions?.querySelector('button[type="submit"]');
      const panelRect = panel?.getBoundingClientRect();
      const actionsRect = actions?.getBoundingClientRect();
      const title = panel?.querySelector('#modal-title');
      const titleRect = title?.getBoundingClientRect();
      const sidebar = document.querySelector('#app-sidebar, .sidebar');
      const modalZ = Number.parseInt(getComputedStyle(dialog).zIndex, 10) || 0;
      const sidebarZ = sidebar ? Number.parseInt(getComputedStyle(sidebar).zIndex, 10) || 0 : 0;
      const titleHit = titleRect && document.elementFromPoint(
        Math.min(window.innerWidth - 1, Math.max(0, titleRect.left + Math.min(12, titleRect.width / 2))),
        Math.min(window.innerHeight - 1, Math.max(0, titleRect.top + Math.min(12, titleRect.height / 2)))
      );
      return {
        visible: Boolean(dialog && getComputedStyle(dialog).display !== 'none'),
        focusManaged: Boolean(dialog?.contains(document.activeElement)),
        panelFound: Boolean(panel && panelRect),
        panelWithinViewport: Boolean(panelRect && panelRect.top >= -1 &&
          panelRect.bottom <= window.innerHeight + 1 && panelRect.width <= window.innerWidth + 1),
        panelScrolls: Boolean(panel && ['auto', 'scroll'].includes(getComputedStyle(panel).overflowY)),
        titleFound: Boolean(title && titleRect),
        titleVisible: Boolean(titleRect && titleRect.width > 0 && titleRect.height > 0 &&
          titleRect.top >= -1 && titleRect.bottom <= window.innerHeight + 1 &&
          getComputedStyle(title).visibility !== 'hidden' && getComputedStyle(title).display !== 'none'),
        titleUnobscured: Boolean(titleHit && panel?.contains(titleHit)),
        modalZ,
        sidebarZ,
        modalAboveSidebar: modalZ > sidebarZ,
        actionsFound: Boolean(actions && save),
        actionsVisible: Boolean(actionsRect && actionsRect.height >= 40 &&
          actionsRect.top >= panelRect.top - 1 && actionsRect.bottom <= panelRect.bottom + 1),
        actionsPosition: actions ? getComputedStyle(actions).position : '',
        requiredName: Boolean(document.querySelector('#nom[required]'))
      };
    });
    assert.equal(dialogMetrics.visible, true, pageDefinition.name + ' : la fenêtre doit s’ouvrir.');
    assert.equal(dialogMetrics.focusManaged, true, pageDefinition.name + ' : le focus doit rester dans la fenêtre.');
    assert.equal(dialogMetrics.panelFound, true, pageDefinition.name + ' : le panneau du formulaire doit exister.');
    assert.equal(dialogMetrics.panelWithinViewport, true,
      pageDefinition.name + ' : le panneau doit rester dans le viewport : ' + JSON.stringify(dialogMetrics));
    assert.equal(dialogMetrics.panelScrolls, true, pageDefinition.name + ' : le formulaire doit pouvoir défiler.');
    assert.equal(dialogMetrics.titleFound, true, pageDefinition.name + ' : le titre de la fenêtre doit exister.');
    assert.equal(dialogMetrics.titleVisible, true,
      pageDefinition.name + ' : le titre de la modale doit rester visible dans le viewport : ' + JSON.stringify(dialogMetrics));
    assert.equal(dialogMetrics.titleUnobscured, true,
      pageDefinition.name + ' : le bandeau mobile ne doit pas recouvrir le titre de la modale : ' + JSON.stringify(dialogMetrics));
    assert.equal(dialogMetrics.modalAboveSidebar, true,
      pageDefinition.name + ' : la modale doit être empilée au-dessus du menu mobile : ' + JSON.stringify(dialogMetrics));
    assert.equal(dialogMetrics.actionsFound, true, pageDefinition.name + ' : les actions du formulaire doivent exister.');
    assert.equal(dialogMetrics.actionsVisible, true,
      pageDefinition.name + ' : les actions doivent rester accessibles dans le panneau : ' + JSON.stringify(dialogMetrics));
    assert.equal(dialogMetrics.requiredName, true, pageDefinition.name + ' : le champ principal doit rester accessible.');
    if (viewport.width <= 560) {
      assert.equal(dialogMetrics.actionsPosition, 'sticky',
        pageDefinition.name + ' : les boutons doivent rester ancrés au bas du formulaire sur téléphone.');
    }
    // Conserver une preuve visuelle de l'état de création, pas seulement de la page
    // de liste. Une capture par largeur mobile documente le formulaire réellement ouvert.
    await page.screenshot({
      path: path.join(screenshots, pageDefinition.name + '-create-modal-' + viewport.name + '-' + DATASET + '.png'),
      fullPage: false
    });
    await page.click('#modal [data-modal-close]');
    await page.waitForFunction(() => getComputedStyle(document.getElementById('modal')).display === 'none');
  }
  if (pageDefinition.name === 'groupe-entreprise') {
    const groupUi = await page.evaluate(() => {
      const links = [...document.querySelectorAll('#group-section-nav a[href^="#"]')];
      return {
        liveRegion: document.getElementById('group-status')?.getAttribute('aria-live') || null,
        companyCount: document.querySelectorAll('.group-company').length,
        invitationCount: document.querySelectorAll('.group-invite').length,
        inviteForm: Boolean(document.querySelector('#invite-company-form')),
        navigationVisible: document.getElementById('group-section-nav')?.hidden === false,
        navigationTargets: links.map(link => Boolean(document.querySelector(link.getAttribute('href')))),
        overviewKpis: document.querySelectorAll('.group-overview-kpi').length,
        primaryCurrencyCards: document.querySelectorAll('.group-metric-grid-primary').length,
        secondaryMetricDisclosure: document.querySelectorAll('.group-secondary-details').length,
        skipLink: Boolean(document.querySelector('.workspace-skip-link[href="#main-content"]')),
        mainLandmark: Boolean(document.querySelector('main#main-content'))
      };
    });
    assert.equal(groupUi.liveRegion, 'polite', 'La page Groupe doit annoncer les changements de statut aux lecteurs d’écran.');
    assert.equal(groupUi.companyCount, 2, 'La recette doit afficher la société principale et une filiale.');
    assert.equal(groupUi.invitationCount, 1, 'La recette doit afficher une invitation en attente.');
    assert.equal(groupUi.inviteForm, true, 'Le formulaire d’invitation doit être visible.');
    assert.equal(groupUi.navigationVisible, true, 'La navigation du centre de pilotage doit être visible.');
    assert.equal(groupUi.navigationTargets.length, 5, 'Les cinq sections du centre de pilotage doivent être accessibles.');
    assert.ok(groupUi.navigationTargets.every(Boolean), 'Chaque entrée de navigation doit pointer vers une section existante.');
    assert.equal(groupUi.overviewKpis, 4, 'La synthèse du groupe doit afficher quatre indicateurs de premier niveau.');
    assert.ok(groupUi.primaryCurrencyCards > 0, 'Les indicateurs principaux par devise doivent être visibles.');
    assert.equal(groupUi.secondaryMetricDisclosure, groupUi.primaryCurrencyCards, 'Les indicateurs secondaires doivent être regroupés dans des sections dépliables.');
    assert.equal(groupUi.skipLink, true, 'Un lien de saut vers le contenu principal doit être disponible.');
    assert.equal(groupUi.mainLandmark, true, 'La page doit exposer un repère de contenu principal.');
  }
  if (pageDefinition.name === 'professionnel') {
    const workspaceUi = await page.evaluate(() => {
      const links = [...document.querySelectorAll('.pro-module-launcher-grid a[data-professional-view-link^="pro-"]')];
      return {
        linkCount: links.length,
        targets: links.map(link => Boolean(document.getElementById(link.dataset.professionalViewLink))),
        mainLandmark: Boolean(document.querySelector('main#main-content')),
        skipLink: Boolean(document.querySelector('.workspace-skip-link[href="#main-content"]')),
        moduleRegion: Boolean(document.querySelector('#pro-modules[role="region"][aria-label]'))
      };
    });
    assert.equal(workspaceUi.linkCount, 10, 'Les dix outils professionnels doivent être accessibles depuis la navigation rapide.');
    assert.ok(workspaceUi.targets.every(Boolean), 'Chaque accès rapide doit pointer vers un module existant.');
    assert.equal(workspaceUi.mainLandmark, true, 'L’espace professionnel doit exposer un repère de contenu principal.');
    assert.equal(workspaceUi.skipLink, true, 'L’espace professionnel doit proposer un lien de saut au contenu.');
    assert.equal(workspaceUi.moduleRegion, true, 'Les modules doivent être regroupés dans une région nommée.');
  }
  if (pageDefinition.name === 'invitation') {
    const invitationUi = await page.evaluate(() => ({
      title: document.querySelector('#invite-content h1')?.textContent.trim() || '',
      liveRegion: document.getElementById('invite-content')?.getAttribute('aria-live') || null,
      atomic: document.getElementById('invite-content')?.getAttribute('aria-atomic') || null,
      acceptButton: Boolean(document.getElementById('accept-invite')),
      tokenStored: Boolean(sessionStorage.getItem('sf_company_group_invitation_token')),
      queryCleaned: !location.search.includes('token=')
    }));
    assert.equal(invitationUi.title, 'Rejoindre un groupe de sociétés', 'La page doit montrer le parcours de confirmation d’invitation.');
    assert.equal(invitationUi.liveRegion, 'polite', 'Le contenu dynamique de l’invitation doit être annoncé.');
    assert.equal(invitationUi.atomic, 'true', 'Le lecteur d’écran doit annoncer le message complet.');
    assert.equal(invitationUi.acceptButton, true, 'Le destinataire doit pouvoir lancer la confirmation.');
    assert.equal(invitationUi.tokenStored, true, 'Le jeton doit rester dans sessionStorage pendant le parcours.');
    assert.equal(invitationUi.queryCleaned, true, 'Le jeton ne doit pas rester dans la barre d’adresse.');
  }
  if (pageDefinition.charts?.length) {
    await page.waitForFunction((chartIds) => chartIds.every((id) => {
      const canvas = document.getElementById(id);
      return canvas?.dataset.sfChartType && canvas.dataset.sfChartAnimation === 'disabled';
    }), { timeout: 15000 }, pageDefinition.charts);
  }

  if (!pageDefinition.public) {
    const accessibilityBaseline = await page.evaluate(() => {
      const visible = element => {
        const style = getComputedStyle(element);
        return style.display !== 'none' && style.visibility !== 'hidden' &&
          style.opacity !== '0' && element.getClientRects().length > 0 &&
          !element.closest('[aria-hidden="true"]');
      };
      const hasText = value => typeof value === 'string' && value.trim().length > 0;
      const hasName = element => {
        if (hasText(element.getAttribute('aria-label'))) return true;
        const labelledBy = (element.getAttribute('aria-labelledby') || '')
          .split(/\\s+/).filter(Boolean);
        if (labelledBy.some(id => hasText(document.getElementById(id)?.textContent))) return true;
        if (hasText(element.getAttribute('title'))) return true;
        if (element.matches('input, select, textarea')) {
          const id = element.id;
          const associated = id && document.querySelector('label[for="' + CSS.escape(id) + '"]');
          if (hasText(associated?.textContent) || hasText(element.closest('label')?.textContent)) return true;
          if (/^(button|submit|reset)$/i.test(element.type || '') && hasText(element.value)) return true;
          return false;
        }
        if (hasText(element.textContent)) return true;
        return Array.from(element.querySelectorAll('img[alt], svg[aria-label], svg title'))
          .some(child => hasText(child.getAttribute('alt')) ||
            hasText(child.getAttribute('aria-label')) || hasText(child.textContent));
      };
      const interactive = Array.from(document.querySelectorAll(
        'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [role="link"]'
      )).filter(visible);
      const imagesMissingAlt = Array.from(document.images)
        .filter(image => visible(image) && !image.hasAttribute('alt'))
        .map(image => image.currentSrc || image.src || 'image sans source')
        .slice(0, 20);
      const positiveTabIndex = Array.from(document.querySelectorAll('[tabindex]'))
        .filter(element => visible(element) && Number(element.getAttribute('tabindex')) > 0)
        .map(element => element.tagName.toLowerCase() + (element.id ? '#' + element.id : ''))
        .slice(0, 20);
      return {
        language: Boolean(document.documentElement.lang.trim()),
        visibleH1: Array.from(document.querySelectorAll('h1')).filter(visible).length,
        unlabeledControls: interactive.filter(element => !hasName(element))
          .map(element => element.tagName.toLowerCase() + (element.id ? '#' + element.id : '') +
            (element.className && typeof element.className === 'string' ? '.' + element.className.trim().split(/\\s+/).slice(0, 2).join('.') : ''))
          .slice(0, 30),
        imagesMissingAlt,
        positiveTabIndex
      };
    });
    assert.equal(accessibilityBaseline.language, true,
      pageDefinition.name + ' doit déclarer la langue du document.');
    assert.ok(accessibilityBaseline.visibleH1 >= 1,
      pageDefinition.name + ' doit fournir un titre principal visible.');
    assert.deepEqual(accessibilityBaseline.unlabeledControls, [],
      pageDefinition.name + ' contient des contrôles interactifs sans nom accessible : ' +
      JSON.stringify(accessibilityBaseline.unlabeledControls));
    assert.deepEqual(accessibilityBaseline.imagesMissingAlt, [],
      pageDefinition.name + ' contient des images visibles sans attribut alt : ' +
      JSON.stringify(accessibilityBaseline.imagesMissingAlt));
    assert.deepEqual(accessibilityBaseline.positiveTabIndex, [],
      pageDefinition.name + ' contient des tabindex positifs qui perturbent l’ordre de tabulation : ' +
      JSON.stringify(accessibilityBaseline.positiveTabIndex));
  }
  if (pageDefinition.standaloneDocument) {
    const documentUi = await page.evaluate(() => {
      const documentNode = document.querySelector('.invoice-doc');
      const toolbar = document.querySelector('.toolbar');
      const buttons = toolbar ? Array.from(toolbar.querySelectorAll('button')) : [];
      return {
        documentVisible: Boolean(documentNode && documentNode.getClientRects().length),
        title: document.title,
        tableRows: document.querySelectorAll('.invoice-doc .sf-document-table tbody tr').length,
        toolbarVisible: Boolean(toolbar && getComputedStyle(toolbar).display !== 'none'),
        visibleActions: buttons.filter(button => button.getClientRects().length && getComputedStyle(button).visibility !== 'hidden').length,
        documentWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
        toolbarWidth: toolbar?.scrollWidth || 0,
        toolbarClientWidth: toolbar?.clientWidth || 0
      };
    });
    assert.equal(documentUi.documentVisible, true,
      pageDefinition.name + ' doit afficher le document commercial.');
    assert.ok(documentUi.title.startsWith(pageDefinition.name === 'devis-detail' ? 'Devis' : 'Facture'),
      pageDefinition.name + ' doit identifier le type du document : ' + JSON.stringify(documentUi));
    assert.ok(documentUi.tableRows >= (pageDefinition.name === 'devis-detail' ? 28 : 8),
      pageDefinition.name + ' doit afficher toutes les lignes de la recette : ' + JSON.stringify(documentUi));
    assert.equal(documentUi.toolbarVisible, true,
      pageDefinition.name + ' doit conserver sa barre d’actions dédiée.');
    assert.equal(documentUi.visibleActions, 4,
      pageDefinition.name + ' doit afficher les quatre actions du document : ' + JSON.stringify(documentUi));
    assert.ok(documentUi.documentWidth <= documentUi.viewportWidth + 1,
      pageDefinition.name + ' ne doit pas élargir la page sur petit écran : ' + JSON.stringify(documentUi));
    assert.ok(documentUi.toolbarWidth <= documentUi.toolbarClientWidth + 1,
      pageDefinition.name + ' : les actions doivent rester dans la barre dédiée : ' + JSON.stringify(documentUi));
  }

  await page.evaluate(() => document.fonts && document.fonts.ready);
  await new Promise((resolve) => setTimeout(resolve, 120));

  if (pageDefinition.name === 'abonnement') {
    const subscriptionUi = await page.evaluate(() => ({
      planCards: document.querySelectorAll('#plan-cards .subscription-plan-card').length,
      planIcons: document.querySelectorAll('#plan-cards .plan-icon svg.icon').length,
      headerIcon: Boolean(document.querySelector('.subscription-eyebrow .ic > svg.icon')),
      currentPlanIcon: Boolean(document.querySelector('.subscription-current-icon .ic > svg.icon')),
      billingIcon: Boolean(document.querySelector('.subscription-billing-note .ic > svg.icon')),
      trustIcons: document.querySelectorAll('.subscription-trust > div > .ic > svg.icon').length,
      checkoutCloseIcon: Boolean(document.querySelector('.subscription-checkout-close .ic > svg.icon')),
      fallbackInfoIcon: Boolean(document.querySelector('.subscription-test-heading .ic > svg.icon')),
      activeMenuIcon: Boolean(document.querySelector('#app-navigation .nav-item.active[href="abonnement.html"] .ic svg.icon')),
      unhydratedIcons: document.querySelectorAll('.page-abonnement i[data-icon]').length,
      rawPlaceholders: (document.querySelector('.page-abonnement')?.innerText || '').includes('${Icon(')
    }));
    assert.equal(subscriptionUi.planCards, 4,
      'La page Abonnement doit afficher les quatre formules : ' + JSON.stringify(subscriptionUi));
    assert.equal(subscriptionUi.planIcons, 4,
      'Chaque formule doit afficher son icône SVG.');
    assert.equal(subscriptionUi.headerIcon, true,
      'Le titre Abonnement doit afficher une icône SVG.');
    assert.equal(subscriptionUi.currentPlanIcon, true,
      'La formule active doit afficher une icône SVG valide.');
    assert.equal(subscriptionUi.billingIcon, true,
      'Le mode de paiement doit afficher son icône SVG.');
    assert.equal(subscriptionUi.trustIcons, 3,
      'Les trois garanties doivent afficher leurs icônes SVG.');
    assert.equal(subscriptionUi.checkoutCloseIcon, true,
      'La fenêtre de paiement doit afficher une icône de fermeture.');
    assert.equal(subscriptionUi.fallbackInfoIcon, true,
      'Le mode sans paiement doit afficher son icône d’information.');
    assert.equal(subscriptionUi.activeMenuIcon, true,
      'L’entrée Abonnement du menu doit afficher son icône portefeuille.');
    assert.equal(subscriptionUi.unhydratedIcons, 0,
      'Toutes les icônes statiques doivent être hydratées en SVG.');
    assert.equal(subscriptionUi.rawPlaceholders, false,
      'Aucun placeholder JavaScript brut ne doit apparaître dans la page.');
  }

  if (workspacePage && viewport.width >= 901) {
    const geometry = await page.evaluate(() => ({
      sidebarRight: Math.round(document.getElementById('app-sidebar')?.getBoundingClientRect().right || 0),
      headingLeft: Math.round(document.querySelector('main.workspace-page h1')?.getBoundingClientRect().left || 0)
    }));
    assert.ok(geometry.headingLeft >= geometry.sidebarRight + 24,
      pageDefinition.name + ' : le titre ne doit pas passer sous le rail latéral. ' + JSON.stringify(geometry));
  }

  if (workspacePage) {
    const shell = await page.evaluate(() => ({
      toolbar: Boolean(document.querySelector('.app-topbar')),
      search: Boolean(document.querySelector('.app-topbar-search input#workspace-search')),
      notificationBell: Boolean(document.querySelector('#workspace-notification-toggle .ic svg')),
      notificationPanel: Boolean(document.querySelector('#workspace-notification-panel[hidden]')),
      sidebar: Boolean(document.querySelector('#app-sidebar')),
      activeNavigation: Boolean(document.querySelector('#app-navigation .nav-item.active') || document.querySelector('.app-topbar-localization[aria-current="page"]')),
      activeNavigationCurrent: !document.querySelector('#app-navigation .nav-item.active') ||
        document.querySelector('#app-navigation .nav-item.active')?.getAttribute('aria-current') === 'page',
      desktopToggleControls: Boolean(document.querySelector('#sidebar-collapse-toggle[aria-controls="app-navigation"]'))
    }));
    assert.equal(shell.toolbar, true, pageDefinition.name + ' doit afficher la barre supérieure commune.');
    assert.equal(shell.search, true, pageDefinition.name + ' doit afficher la recherche globale.');
    assert.equal(shell.notificationBell, true, pageDefinition.name + ' doit afficher la cloche de notifications.');
    assert.equal(shell.notificationPanel, true, pageDefinition.name + ' doit garder le panneau fermé au chargement.');
    assert.equal(shell.sidebar, true, pageDefinition.name + ' doit afficher la navigation latérale.');
    assert.equal(shell.activeNavigation, true, pageDefinition.name + ' doit signaler la page active.');
    assert.equal(shell.activeNavigationCurrent, true,
      pageDefinition.name + ' doit exposer aria-current="page" sur le lien actif.');
    assert.equal(shell.desktopToggleControls, true,
      pageDefinition.name + ' doit associer le bouton de menu à la navigation contrôlée.');
  }

  const layoutAudit = await page.evaluate(() => {
    const main = document.querySelector('main.workspace-page');
    const hasHeader = Boolean(main?.querySelector(':scope > .page-header, :scope > .workspace-page-header, :scope > .dashboard-welcome'));
    const hasKicker = Boolean(main?.querySelector('.workspace-page-kicker, .pro-eyebrow, .billing-eyebrow, .subscription-eyebrow'));
    const unhydratedIcons = Array.from(document.querySelectorAll('i[data-icon]'))
      .map(element => element.getAttribute('data-icon'));
    const navigationItems = Array.from(document.querySelectorAll('#app-navigation .nav-item'));
    const navigationIcons = Array.from(document.querySelectorAll('#app-navigation .nav-item > .ic > svg.icon'));
    const navigationIconsLegible = navigationIcons.length > 0 && navigationIcons.every(icon => {
      const style = getComputedStyle(icon);
      return Number.parseFloat(style.width) >= 23 &&
        Number.parseFloat(style.height) >= 23 &&
        Number.parseFloat(style.strokeWidth) >= 1.8;
    });
    const navigationLogo = document.querySelector('#app-sidebar .sidebar-brand .mark');
    const navigationLogoSize = navigationLogo
      ? Math.min(navigationLogo.getBoundingClientRect().width, navigationLogo.getBoundingClientRect().height)
      : 0;
    return {
      workspacePage: Boolean(main),
      hasHeader,
      hasKicker,
      dataHeading: Boolean(main?.querySelector('.workspace-data-heading')),
      filterPanel: Boolean(main?.querySelector('.workspace-filter-card')),
      unhydratedIcons,
      navigationItemCount: navigationItems.length,
      navigationIconCount: navigationIcons.length,
      navigationItemsWithoutIcon: navigationItems
        .filter(item => !item.querySelector(':scope > .ic > svg.icon'))
        .map(item => item.textContent.trim()),
      navigationIconsLegible,
      navigationLogoSize,
      headingFont: getComputedStyle(document.querySelector('h1')).fontFamily,
      bodyFont: getComputedStyle(document.body).fontFamily
    };
  });
  const structuredPages = ['dashboard', 'clients', 'produits', 'factures', 'factures-recurrentes', 'devis', 'depenses', 'rapports', 'finances', 'crm', 'internationalisation', 'automatisations', 'nouvelle-facture', 'abonnement'];
  if (structuredPages.includes(pageDefinition.name)) {
    assert.equal(layoutAudit.workspacePage, true, pageDefinition.name + ' doit utiliser le cadre de page commun.');
    assert.equal(layoutAudit.hasHeader, true, pageDefinition.name + ' doit présenter un en-tête de page clair.');
    assert.equal(layoutAudit.hasKicker, true, pageDefinition.name + ' doit identifier clairement la section métier.');
  }
  const tableHeadingPages = ['clients', 'produits', 'factures-recurrentes', 'devis', 'depenses', 'rapports'];
  if (tableHeadingPages.includes(pageDefinition.name)) {
    assert.equal(layoutAudit.dataHeading, true, pageDefinition.name + ' doit titrer sa zone de données.');
  }
  assert.ok(layoutAudit.headingFont.toLowerCase().includes('geist'),
    pageDefinition.name + ' doit utiliser Geist pour les titres.');
  assert.ok(layoutAudit.bodyFont.toLowerCase().includes('geist'),
    pageDefinition.name + ' doit utiliser Geist pour les textes.');
  if (['clients', 'rapports'].includes(pageDefinition.name)) {
    assert.equal(layoutAudit.filterPanel, true, pageDefinition.name + ' doit séparer les filtres du contenu métier.');
  }
  assert.deepEqual(layoutAudit.unhydratedIcons, [],
    pageDefinition.name + ' contient des icônes statiques non reconnues : ' + JSON.stringify(layoutAudit.unhydratedIcons));
  if (workspacePage) {
    assert.ok(layoutAudit.navigationItemCount > 0,
      pageDefinition.name + ' doit présenter des entrées de navigation.');
    assert.equal(layoutAudit.navigationIconCount, layoutAudit.navigationItemCount,
      pageDefinition.name + ' : chaque entrée du menu doit avoir une icône SVG valide. ' +
      JSON.stringify(layoutAudit.navigationItemsWithoutIcon));
    assert.deepEqual(layoutAudit.navigationItemsWithoutIcon, [],
      pageDefinition.name + ' contient des entrées sans icône : ' +
      JSON.stringify(layoutAudit.navigationItemsWithoutIcon));
    assert.equal(layoutAudit.navigationIconsLegible, true,
      pageDefinition.name + ' : les icônes de navigation doivent mesurer au moins 23 px avec un trait de 1,8.');
    assert.ok(layoutAudit.navigationLogoSize >= 50,
      pageDefinition.name + ' : le logo de navigation doit mesurer au moins 50 px. Taille mesurée : ' +
      layoutAudit.navigationLogoSize); 
  }

  const navigationGeometry = await page.evaluate(() => {
    const sidebar = document.getElementById('app-sidebar');
    const main = document.querySelector('.main-content');
    return {
      viewport: window.innerWidth,
      sidebarWidth: sidebar ? Math.round(sidebar.getBoundingClientRect().width) : null,
      sidebarCollapsed: Boolean(sidebar?.classList.contains('is-collapsed')),
      sidebarOpen: Boolean(sidebar?.classList.contains('open')),
      overlayVisible: document.getElementById('sidebar-overlay')?.classList.contains('show') || false,
      mainLeft: main ? Math.round(main.getBoundingClientRect().left) : null,
      mainMargin: main ? Math.round(parseFloat(getComputedStyle(main).marginLeft) || 0) : null,
      firstContentLeft: main?.querySelector('.dashboard-welcome, .page-header, .workspace-page-header')
        ? Math.round(main.querySelector('.dashboard-welcome, .page-header, .workspace-page-header').getBoundingClientRect().left)
        : null,
      firstContentWidth: main?.querySelector('.dashboard-welcome, .page-header, .workspace-page-header')
        ? Math.round(main.querySelector('.dashboard-welcome, .page-header, .workspace-page-header').getBoundingClientRect().width)
        : null,
      contentPaddingLeft: main ? Math.round(parseFloat(getComputedStyle(main).paddingLeft) || 0) : null,
      expectedCompactWidth: getComputedStyle(document.documentElement).getPropertyValue('--sidebar-collapsed-w').trim(),
      expectedExpandedWidth: getComputedStyle(document.documentElement).getPropertyValue('--sidebar-w').trim(),
      enterpriseToolbar: (() => {
        const toolbar = document.querySelector('.enterprise-console-topbar');
        const heading = document.querySelector('.enterprise-dashboard-heading');
        if (!toolbar || !heading) return null;
        const toolbarRect = toolbar.getBoundingClientRect();
        const headingRect = heading.getBoundingClientRect();
        const directChildren = Array.from(toolbar.children).map(element => {
          const rect = element.getBoundingClientRect();
          return {
            left: Math.round(rect.left),
            right: Math.round(rect.right),
            top: Math.round(rect.top),
            bottom: Math.round(rect.bottom)
          };
        });
        return {
          height: Math.round(toolbarRect.height),
          bottom: Math.round(toolbarRect.bottom),
          headingTop: Math.round(headingRect.top),
          flexWrap: getComputedStyle(toolbar).flexWrap,
          directChildren
        };
      })()
    };
  });
  if (workspacePage && viewport.width >= 901) {
    // Le menu complet est le défaut sur toutes les pages ; seul le centre Groupe
    // (console entreprise) démarre volontairement en rail compact.
    const expectedCollapsed = pageDefinition.name === 'groupe-entreprise';
    assert.equal(navigationGeometry.sidebarCollapsed, expectedCollapsed,
      pageDefinition.name + ' : l’état initial du menu desktop doit respecter la page de référence.');
    const expectedWidth = Number.parseFloat(expectedCollapsed
      ? navigationGeometry.expectedCompactWidth
      : navigationGeometry.expectedExpandedWidth);
    assert.equal(navigationGeometry.sidebarWidth, expectedWidth,
      pageDefinition.name + ' : la largeur initiale du menu desktop doit être cohérente : ' + JSON.stringify(navigationGeometry));
    assert.equal(navigationGeometry.mainMargin, expectedWidth,
      pageDefinition.name + ' : la marge du contenu doit suivre exactement la largeur du menu : ' + JSON.stringify(navigationGeometry));
    assert.ok(navigationGeometry.mainLeft >= navigationGeometry.sidebarWidth &&
      navigationGeometry.mainLeft <= navigationGeometry.sidebarWidth + 16,
      pageDefinition.name + ' : le conteneur principal ne doit pas chevaucher le rail : ' + JSON.stringify(navigationGeometry));
    assert.ok(navigationGeometry.contentPaddingLeft >= 24,
      pageDefinition.name + ' : la zone de travail doit conserver au moins 24 px de marge intérieure après la navigation : ' + JSON.stringify(navigationGeometry));
    assert.ok(navigationGeometry.firstContentLeft >= navigationGeometry.sidebarWidth + 24,
      pageDefinition.name + ' : le premier contenu doit être visuellement séparé du rail : ' + JSON.stringify(navigationGeometry));
    assert.equal(navigationGeometry.sidebarOpen, false,
      pageDefinition.name + ' : le tiroir mobile ne doit pas s’ouvrir sur ordinateur.');
    assert.equal(navigationGeometry.overlayVisible, false,
      pageDefinition.name + ' : aucun voile de navigation ne doit masquer le contenu desktop.');
  }


  if (pageDefinition.name === 'comptabilite') {
    const chartSelector = DATASET === 'empty'
      ? '#accounting-evolution-chart .accounting-chart-empty'
      : '#accounting-evolution-chart svg.accounting-evolution-svg';
    await page.waitForSelector(chartSelector, { timeout: 15000 });
    const chart = await page.evaluate(() => {
      const card = document.querySelector('.accounting-evolution-card');
      const svg = card?.querySelector('svg.accounting-evolution-svg');
      const rect = svg?.getBoundingClientRect();
      return {
        visible: Boolean(card && rect && rect.width > 0 && rect.height > 0),
        bars: svg ? svg.querySelectorAll('rect.accounting-chart-bar').length : 0,
        legendItems: card?.querySelectorAll('.accounting-chart-legend > span').length || 0,
        cardWidth: card?.getBoundingClientRect().width || 0,
        chartWidth: rect?.width || 0,
        viewportWidth: window.innerWidth,
        bodyWidth: document.documentElement.scrollWidth
      };
    });
    if (DATASET === 'empty') {
      assert.ok(await page.$('#accounting-evolution-chart .accounting-chart-empty'),
        'Un jeu de données vide ne doit pas fabriquer de graphique.');
    } else {
      assert.equal(chart.visible, true, 'Le graphique comptable doit être rendu et visible.');
      assert.equal(chart.bars, 12, 'Le graphique doit afficher deux séries pour chacun des six mois.');
      assert.equal(chart.legendItems, 2, 'La légende doit distinguer les débits et les crédits.');
      assert.ok(chart.chartWidth <= chart.cardWidth + 1,
        'Le graphique doit rester dans sa carte sur chaque largeur : ' + JSON.stringify(chart));
      assert.ok(chart.bodyWidth <= chart.viewportWidth + 1,
        'Le graphique ne doit pas créer de débordement horizontal : ' + JSON.stringify(chart));
    }
  }

  if (pageDefinition.name === 'groupe-entreprise' && viewport.width >= 901 && viewport.width <= 1100) {
    const toolbar = navigationGeometry.enterpriseToolbar;
    assert.ok(toolbar, 'Le centre Entreprise doit exposer son bandeau supérieur.');
    assert.equal(toolbar.flexWrap, 'nowrap',
      'Le bandeau du centre Entreprise doit rester sur une seule rangée à ' + viewport.width + 'px : ' + JSON.stringify(toolbar));
    assert.ok(toolbar.height <= 56,
      'Le bandeau du centre Entreprise ne doit pas grandir sur deux rangées : ' + JSON.stringify(toolbar));
    assert.ok(toolbar.headingTop >= toolbar.bottom + 12,
      'Le titre Entreprise doit conserver un espace sous le bandeau : ' + JSON.stringify(toolbar));
    assert.ok(toolbar.directChildren.every(child =>
      child.top >= 0 && child.bottom <= toolbar.height + 1 &&
      child.left >= 0 && child.right <= viewport.width + 1
    ), 'Les commandes du bandeau doivent rester dans sa rangée visible : ' + JSON.stringify(toolbar));
  }

  if (workspacePage && viewport.width >= 1900) {
    assert.ok(navigationGeometry.firstContentWidth <= 1721,
      pageDefinition.name + ' : le contenu métier doit être borné à 1 720 px sur écran ultra-large : ' +
      JSON.stringify(navigationGeometry));
    // Avec le menu complet, la zone utile (1920 − 248 − marges) est plus étroite que
    // le plafond de 1 720 px : il n'y a alors rien à centrer. Le contrôle de centrage
    // ne s'applique que lorsque le plafond est réellement atteint.
    const availableContentWidth = viewport.width - navigationGeometry.sidebarWidth - 64;
    if (availableContentWidth > 1721) {
      assert.ok(navigationGeometry.firstContentLeft > navigationGeometry.mainLeft + 40,
        pageDefinition.name + ' : les blocs doivent être centrés dans la zone de travail ultra-large : ' +
        JSON.stringify(navigationGeometry));
    }
  }

  const metrics = await page.evaluate(() => {
    const uncontainedTables = Array.from(document.querySelectorAll('table')).filter((table) => {
      if (table.getBoundingClientRect().width <= (table.parentElement?.getBoundingClientRect().width || 0) + 1) return false;
      let ancestor = table.parentElement;
      while (ancestor && ancestor !== document.body) {
        const style = getComputedStyle(ancestor);
        if (ancestor.scrollWidth > ancestor.clientWidth + 1 &&
            /^(auto|scroll|overlay)$/.test(style.overflowX)) return false;
        ancestor = ancestor.parentElement;
      }
      return true;
    }).map((table) => table.getAttribute('aria-label') || table.id || table.className || 'table')
      .slice(0, 12);
    const horizontalScrollContainers = Array.from(document.body.querySelectorAll('*')).filter((element) => {
      const style = getComputedStyle(element);
      return element.scrollWidth > element.clientWidth + 1 && /^(auto|scroll|overlay)$/.test(style.overflowX);
    });
    const overflowElements = Array.from(document.body.querySelectorAll('*')).map((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const selector = element.tagName.toLowerCase() +
        (element.id ? '#' + element.id : '') +
        (typeof element.className === 'string' && element.className.trim()
          ? '.' + element.className.trim().split(/\s+/).slice(0, 3).join('.')
          : '');
      return {
        element,
        selector,
        left: Math.round(rect.left * 10) / 10,
        right: Math.round(rect.right * 10) / 10,
        width: Math.round(rect.width * 10) / 10,
        position: style.position,
        overflowX: style.overflowX
      };
    }).filter((item) => item.width > 0 &&
      (item.right > window.innerWidth + 1 || item.left < -1) &&
      item.position !== 'fixed' && item.position !== 'sticky' &&
      !horizontalScrollContainers.some((container) => container.contains(item.element)))
      .sort((a, b) => b.right - a.right)
      .slice(0, 16)
      .map(({ element, ...diagnostic }) => diagnostic);
    const fixedOverflowElements = Array.from(document.body.querySelectorAll('*')).map((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        selector: element.tagName.toLowerCase() +
          (element.id ? '#' + element.id : '') +
          (typeof element.className === 'string' && element.className.trim()
            ? '.' + element.className.trim().split(/\s+/).slice(0, 3).join('.')
            : ''),
        left: Math.round(rect.left * 10) / 10,
        right: Math.round(rect.right * 10) / 10,
        width: Math.round(rect.width * 10) / 10,
        position: style.position,
        transform: style.transform,
        overflowX: style.overflowX
      };
    }).filter((item) => item.width > 0 &&
      (item.right > window.innerWidth + 1 || item.left < -1) &&
      (item.position === 'fixed' || item.position === 'sticky'))
      .sort((a, b) => b.right - a.right)
      .slice(0, 20);
    const selectorFor = (element) => element.tagName.toLowerCase() +
      (element.id ? '#' + element.id : '') +
      (typeof element.className === 'string' && element.className.trim()
        ? '.' + element.className.trim().split(/\\s+/).slice(0, 3).join('.')
        : '');
    const pseudoGeometry = (element, pseudo) => {
      const style = getComputedStyle(element, pseudo);
      if (style.display === 'none' || style.content === 'none' || style.content === 'normal') return null;
      return {
        pseudo,
        content: style.content,
        display: style.display,
        position: style.position,
        left: style.left,
        right: style.right,
        width: style.width,
        minWidth: style.minWidth,
        maxWidth: style.maxWidth,
        transform: style.transform,
        overflowX: style.overflowX
      };
    };
    const rootGeometry = {
      htmlRect: (() => {
        const rect = document.documentElement.getBoundingClientRect();
        return { left: rect.left, right: rect.right, width: rect.width, clientWidth: document.documentElement.clientWidth, scrollWidth: document.documentElement.scrollWidth };
      })(),
      bodyRect: (() => {
        const rect = document.body.getBoundingClientRect();
        return { left: rect.left, right: rect.right, width: rect.width, clientWidth: document.body.clientWidth, scrollWidth: document.body.scrollWidth };
      })(),
      documentClient: document.documentElement.clientWidth,
      documentScroll: document.documentElement.scrollWidth,
      bodyClient: document.body.clientWidth,
      bodyScroll: document.body.scrollWidth,
      bodyOverflowX: getComputedStyle(document.body).overflowX,
      htmlOverflowX: getComputedStyle(document.documentElement).overflowX,
      keyElements: ['.app-shell', '.main-content', '.invoice-lines-container', '.invoice-lines-table', '#app-sidebar', '.sidebar']
        .map((selector) => {
          const element = document.querySelector(selector);
          if (!element) return { selector, found: false };
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return {
            selector,
            found: true,
            left: Math.round(rect.left * 10) / 10,
            right: Math.round(rect.right * 10) / 10,
            width: Math.round(rect.width * 10) / 10,
            scrollWidth: element.scrollWidth,
            clientWidth: element.clientWidth,
            position: style.position,
            overflowX: style.overflowX,
            transform: style.transform,
            before: pseudoGeometry(element, '::before'),
            after: pseudoGeometry(element, '::after')
          };
        }),
      rootPseudos: [
        { selector: 'html', element: document.documentElement },
        { selector: 'body', element: document.body }
      ].flatMap(({ selector, element }) => ['::before', '::after'].map((pseudo) => ({
        selector,
        ...pseudoGeometry(element, pseudo)
      })).filter(item => item.content)),
      directChildren: Array.from(document.body.children).map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          selector: selectorFor(element),
          left: Math.round(rect.left * 10) / 10,
          right: Math.round(rect.right * 10) / 10,
          width: Math.round(rect.width * 10) / 10,
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
          position: getComputedStyle(element).position
        };
      })
    };
    const overflowCandidates = Array.from(document.querySelectorAll('html, body, body *')).map((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const scrollExcess = element.scrollWidth - element.clientWidth;
      const leftExcess = Math.max(0, -rect.left);
      const rightExcess = Math.max(0, rect.right - window.innerWidth);
      return {
        selector: selectorFor(element),
        left: Math.round(rect.left * 10) / 10,
        right: Math.round(rect.right * 10) / 10,
        width: Math.round(rect.width * 10) / 10,
        position: style.position,
        overflowX: style.overflowX,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        scrollExcess,
        leftExcess: Math.round(leftExcess * 10) / 10,
        rightExcess: Math.round(rightExcess * 10) / 10,
        transform: style.transform,
        parent: element.parentElement ? selectorFor(element.parentElement) : ''
      };
    }).filter(item => item.width > 0 &&
      (item.leftExcess > 1 || item.rightExcess > 1 || item.scrollExcess > 24))
      .sort((a, b) => Math.max(b.rightExcess, b.leftExcess, b.scrollExcess) -
        Math.max(a.rightExcess, a.leftExcess, a.scrollExcess))
      .slice(0, 30);
    return {
      viewport: window.innerWidth,
      // Les éléments réellement hors écran restent listés pour le diagnostic ; les
      // assertions ci-dessous conservent la mesure stricte du document et du body.
      document: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
      rootGeometry,
      overflowCandidates,
      fixedOverflowElements,
      page: location.pathname,
      xssMarker: window.__visualXss || false,
      invoiceLabels: location.pathname.includes('dashboard') && window.innerWidth <= 640
        ? Array.from(document.querySelectorAll('#dernieres-factures-body tr:not(.row-skeleton):first-child td')).map(cell => cell.dataset.label || '')
        : null,
      proWorkspaceNavigation: location.pathname.includes('professionnel')
        ? (() => {
            const guide = document.querySelector('.pro-workspace-guide');
            const rect = guide?.getBoundingClientRect();
            const links = Array.from(document.querySelectorAll('.pro-module-launcher-grid a[data-professional-view-link^="pro-"]'));
            const domainLinks = Array.from(document.querySelectorAll('.pro-workspace-guide-links a[href]'));
            return {
              found: Boolean(guide),
              left: rect ? rect.left : -1,
              right: rect ? rect.right : window.innerWidth + 1,
              width: rect ? rect.width : 0,
              linkCount: links.length,
              totalLinkCount: links.length + domainLinks.length,
              directPageLinkCount: domainLinks.length,
              missingTargets: links.filter(link => !document.getElementById(link.dataset.professionalViewLink))
                .map(link => link.dataset.professionalViewLink),
              groupCount: document.querySelectorAll('.pro-workspace-guide-group').length
            };
          })()
        : null,
      invoiceTemplateGallery: location.pathname.includes('parametres')
        ? (() => {
            const gallery = document.getElementById('invoice-template-gallery');
            const rect = gallery?.getBoundingClientRect();
            const cards = Array.from(document.querySelectorAll('[data-template-card]'));
            const triggers = Array.from(document.querySelectorAll('[data-open-template-preview]'));
            return {
              found: Boolean(gallery),
              count: cards.length,
              triggers: triggers.length,
              width: rect ? rect.width : 0,
              left: rect ? rect.left : -1,
              right: rect ? rect.right : window.innerWidth + 1,
              cardWidths: cards.slice(0, 3).map(card => Math.round(card.getBoundingClientRect().width))
            };
          })()
        : null,
      invoiceLineLayout: location.pathname.includes('nouvelle-facture') && window.innerWidth <= 900
        ? (() => {
            const table = document.querySelector('.invoice-lines-table');
            const wrapper = table?.closest('.invoice-lines-container');
            const row = table?.querySelector('tbody tr');
            const designation = row?.querySelector('.ligne-designation');
            const quantity = row?.querySelector('.ligne-qte');
            if (!table || !wrapper || !row || !designation || !quantity) return { found: false };
            const designationRect = designation.getBoundingClientRect();
            const quantityRect = quantity.getBoundingClientRect();
            const overlaps = !(designationRect.right <= quantityRect.left ||
              designationRect.left >= quantityRect.right ||
              designationRect.bottom <= quantityRect.top ||
              designationRect.top >= quantityRect.bottom);
            return {
              found: true,
              tableWidth: table.getBoundingClientRect().width,
              wrapperWidth: wrapper.getBoundingClientRect().width,
              scrollWidth: wrapper.scrollWidth,
              clientWidth: wrapper.clientWidth,
              tableScrollWidth: table.scrollWidth,
              tableClientWidth: table.clientWidth,
              rowDisplay: getComputedStyle(row).display,
              overlaps,
              sameCell: designation.closest('td') === quantity.closest('td'),
              designationColumnWidth: designation.closest('td').getBoundingClientRect().width,
              quantityColumnWidth: quantity.closest('td').getBoundingClientRect().width,
              quantityLabel: quantity.closest('td').dataset.label || ''
            };
          })()
        : null,
      uncontainedTables,
      missingNavigationIcons: Array.from(document.querySelectorAll('.sidebar .nav-item')).filter((item) => {
        const svg = item.querySelector('.ic svg');
        return !svg || svg.getAttribute('viewBox') !== '0 0 24 24';
      }).map((item) => item.getAttribute('aria-label') || item.textContent.trim()).slice(0, 20),
      overflowElements
    };
  });
  if (metrics.document > metrics.viewport + 1 || metrics.body > metrics.viewport + 1) {
    await page.screenshot({
      path: path.join(screenshots, 'overflow-' + pageDefinition.name + '-' + viewport.name + '.png'),
      fullPage: true,
      captureBeyondViewport: true
    });
  }
  assert.ok(metrics.document <= metrics.viewport + 1,
    pageDefinition.name + ' déborde horizontalement à ' + viewport.width + 'px: ' + JSON.stringify(metrics));
  assert.ok(metrics.body <= metrics.viewport + 1,
    pageDefinition.name + ' élargit le body à ' + viewport.width + 'px: ' + JSON.stringify(metrics));
  assert.deepEqual(metrics.uncontainedTables, [],
    pageDefinition.name + ' : un tableau trop large doit défiler dans sa carte, sans élargir la page : ' +
    JSON.stringify(metrics.uncontainedTables));
  assert.deepEqual(metrics.missingNavigationIcons, [],
    pageDefinition.name + ' : toutes les entrées du menu doivent afficher une icône SVG reconnue : ' +
    JSON.stringify(metrics.missingNavigationIcons));
  if (pageDefinition.name === 'professionnel') {
    const nav = metrics.proWorkspaceNavigation;
    assert.equal(nav?.found, true, 'L’espace professionnel doit présenter une navigation par activité.');
    assert.equal(nav.groupCount, 6, 'Les outils professionnels doivent être rangés en six domaines.');
    assert.equal(nav.linkCount, 10, 'Les dix raccourcis internes doivent rester accessibles depuis la navigation.');
    assert.equal(nav.totalLinkCount, 16, 'Les seize accès directs des six domaines et des dix modules doivent être présents.');
    assert.equal(nav.directPageLinkCount, 6, 'Les six domaines professionnels doivent conserver leurs destinations dédiées.');
    assert.deepEqual(nav.missingTargets, [], 'Chaque accès rapide doit pointer vers un module existant.');
    assert.ok(nav.left >= -1 && nav.right <= metrics.viewport + 1,
      'La navigation professionnelle ne doit pas sortir de l’écran : ' + JSON.stringify(nav));
    if (viewport.width <= 560) {
      const mobileRail = await page.$eval('.pro-workspace-guide-grid', element => {
        const style = getComputedStyle(element);
        return {
          gridAutoFlow: style.gridAutoFlow,
          overflowX: style.overflowX,
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
          role: element.getAttribute('role'),
          tabIndex: element.tabIndex,
          label: element.getAttribute('aria-label')
        };
      });
      assert.equal(mobileRail.gridAutoFlow, 'column',
        'Les domaines professionnels doivent former un rail horizontal sur téléphone : ' + JSON.stringify(mobileRail));
      assert.equal(mobileRail.overflowX, 'auto',
        'Le rail mobile doit pouvoir défiler horizontalement : ' + JSON.stringify(mobileRail));
      assert.ok(mobileRail.scrollWidth > mobileRail.clientWidth,
        'Le rail mobile doit contenir plusieurs domaines au-delà de la largeur visible : ' + JSON.stringify(mobileRail));
      assert.equal(mobileRail.role, 'region',
        'Le rail mobile doit être identifié comme une région accessible.');
      assert.equal(mobileRail.tabIndex, 0,
        'Le rail mobile doit être accessible au clavier.');
      assert.ok(mobileRail.label,
        'Le rail mobile doit avoir un libellé pour les technologies d’assistance.');
    }
    if (viewport.width > 1100) {
      const gridColumns = await page.$eval('.pro-workspace-guide-grid', element => getComputedStyle(element).gridTemplateColumns);
      assert.equal(gridColumns.split(' ').length, 3,
        'Les six domaines doivent rester organisés en trois colonnes sur grand écran : ' + gridColumns);
    }
    if (viewport.width > 560 && viewport.width <= 1100) {
      const gridColumns = await page.$eval('.pro-workspace-guide-grid', element => getComputedStyle(element).gridTemplateColumns);
      assert.equal(gridColumns.split(' ').length, 2,
        'Les domaines doivent passer sur deux colonnes sur tablette : ' + gridColumns);
    }
    if (viewport.width > 1100) {
      const gridColumns = await page.$eval('.pro-workspace-guide-grid', element => getComputedStyle(element).gridTemplateColumns);
      assert.equal(gridColumns.split(' ').length, 3,
        'Les six domaines doivent rester organisés en trois colonnes sur grand écran : ' + gridColumns);
    }
    if (viewport.width > 560 && viewport.width <= 1100) {
      const gridColumns = await page.$eval('.pro-workspace-guide-grid', element => getComputedStyle(element).gridTemplateColumns);
      assert.equal(gridColumns.split(' ').length, 2,
        'Les domaines doivent passer sur deux colonnes sur tablette : ' + gridColumns);
    }
    if (viewport.width === 1440) {
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
        page.click('.pro-module-launcher-grid a[data-professional-view-link="pro-integrations"]')
      ]);
      // Le workspace masque volontairement les modules pendant la résolution des
      // permissions. Attendre la fin de ce chargement avant d'évaluer leur visibilité.
      await page.waitForFunction(
        () => document.getElementById('pro-integrations')?.hidden === false,
        { timeout: 10000 }
      );
      const integrationView = await page.evaluate(() => ({
        view: new URLSearchParams(location.search).get('view'),
        visible: document.getElementById('pro-integrations')?.hidden === false
      }));
      assert.equal(integrationView.view, 'pro-integrations',
        'Le raccourci API et intégrations doit ouvrir sa vue dédiée.');
      assert.equal(integrationView.visible, true,
        'La vue API et intégrations doit être visible après navigation.');
    }
  }
  if (pageDefinition.name === 'parametres') {
    const gallery = metrics.invoiceTemplateGallery;
    assert.equal(gallery?.found, true, 'La galerie de modèles doit être présente dans les paramètres.');
    assert.equal(gallery.count, 31, 'Les 31 modèles de facture doivent être visibles.');
    assert.equal(gallery.triggers, 31, 'Chaque modèle doit proposer un aperçu A4 cliquable.');
    assert.ok(gallery.left >= -1 && gallery.right <= metrics.viewport + 1,
      'La galerie des modèles ne doit pas déborder de l’écran : ' + JSON.stringify(gallery));
    if (viewport.width <= 640) {
      assert.ok(gallery.cardWidths.every(width => width >= Math.min(260, metrics.viewport - 36)),
        'Les aperçus de modèles doivent rester assez larges sur mobile : ' + JSON.stringify(gallery));
    }
  }
  if (pageDefinition.name === 'nouvelle-facture' && viewport.width <= 900) {
    const layout = metrics.invoiceLineLayout;
    assert.equal(layout?.found, true,
      'La ligne d’article doit afficher ses champs à ' + viewport.width + 'px.');
    assert.equal(layout.sameCell, false,
      'La désignation et la quantité doivent rester dans deux cellules distinctes : ' + JSON.stringify(layout));
    assert.equal(layout.overlaps, false,
      'Les champs désignation et quantité ne doivent jamais se chevaucher : ' + JSON.stringify(layout));
    assert.ok(layout.designationColumnWidth >= 180 && layout.quantityColumnWidth >= 75,
      'Les champs doivent conserver une largeur utilisable dans la fiche mobile : ' + JSON.stringify(layout));
    assert.equal(layout.quantityLabel, 'Quantité',
      'Le champ quantité doit garder son libellé sur tablette et mobile : ' + JSON.stringify(layout));
    assert.equal(layout.rowDisplay, 'grid',
      'Chaque ligne doit être présentée en fiche sur tablette et mobile : ' + JSON.stringify(layout));
    const accessibleLineFields = await page.$eval('.invoice-lines-table tbody tr', row => {
      const fields = [
        ['.ligne-designation', 'Désignation'],
        ['.ligne-qte', 'Quantité'],
        ['.ligne-pu', 'Prix unitaire en FCFA'],
        ['.ligne-tva', 'TVA en pourcentage']
      ];
      return fields.map(([selector, expected]) => {
        const input = row.querySelector(selector);
        return {
          id: input?.id || '',
          label: input?.labels ? Array.from(input.labels).map(label => label.textContent.trim()).join(' ') : '',
          expected
        };
      });
    });
    assert.ok(accessibleLineFields.every(field => field.id && field.label === field.expected),
      'Chaque champ d’article doit posséder un label HTML associé : ' + JSON.stringify(accessibleLineFields));
    assert.ok(layout.tableWidth <= layout.wrapperWidth + 1 &&
      layout.scrollWidth <= layout.clientWidth + 1,
      'La fiche article doit tenir sur la largeur du téléphone, sans défilement latéral : ' +
      JSON.stringify(layout));
  }

  if (pageDefinition.name === 'nouvelle-facture') {
    await page.waitForSelector('#l1 .ligne-qte', { timeout: 5000 });
    const numericCases = [
      { selector: '#l1 .ligne-qte', label: 'Quantité', values: ['123', '1234', '12345', '1234567'] },
      { selector: '#l1 .ligne-pu', label: 'Prix unitaire', values: ['123', '1234', '12345', '7654321'] },
      { selector: '#l1 .ligne-tva', label: 'TVA', values: ['18', '100'] }
    ];
    for (const field of numericCases) {
      for (const value of field.values) {
        await page.focus(field.selector);
        await page.keyboard.down('Control');
        await page.keyboard.press('A');
        await page.keyboard.up('Control');
        await page.keyboard.type(value);
        const rendered = await page.$eval(field.selector, element => {
          const style = getComputedStyle(element);
          const canvas = document.createElement('canvas');
          const context = canvas.getContext('2d');
          context.font = style.font;
          const textWidth = context.measureText(element.value).width;
          const horizontalPadding =
            (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
          const letterSpacing = parseFloat(style.letterSpacing) || 0;
          const letterSpacingWidth = Math.max(0, element.value.length - 1) * letterSpacing;
          // Réserver l'espace des commandes natives d'un input number (flèches haut/bas).
          const nativeControlSpace = element.type === 'number' ? 18 : 0;
          return {
            value: element.value,
            width: element.getBoundingClientRect().width,
            height: element.getBoundingClientRect().height,
            availableTextWidth: element.clientWidth - horizontalPadding - nativeControlSpace,
            requiredTextWidth: textWidth + letterSpacingWidth,
            minWidth: style.minWidth,
            fontSize: style.fontSize
          };
        });
        assert.equal(rendered.value, value,
          field.label + ' doit conserver exactement la valeur saisie à ' + viewport.width + 'px : ' +
          JSON.stringify(rendered));
        assert.ok(rendered.width >= 70 && rendered.height >= 32,
          field.label + ' doit rester un champ visible et utilisable à ' + viewport.width + 'px : ' +
          JSON.stringify(rendered));
        assert.ok(rendered.availableTextWidth >= rendered.requiredTextWidth + 2,
          field.label + ' ne doit pas couper les ' + value.length + ' chiffres saisis à ' +
          viewport.width + 'px : ' + JSON.stringify(rendered));
      }
    }
    await page.$eval('.invoice-lines-container', element => { element.scrollLeft = 0; });
    await page.$eval('#l1', element => element.scrollIntoView({ block: 'center' }));
    await page.screenshot({
      path: path.join(screenshots,
        'nouvelle-facture-numeric-values-' + viewport.name + '-' + DATASET + '.png'),
      fullPage: true,
      captureBeyondViewport: true
    });

    // Compléter les simples tailles CSS par une véritable émulation tactile mobile Chromium.
    // Cela exerce le viewport mobile, le DPR élevé et les événements de toucher, sans prétendre
    // remplacer une validation Safari/iOS sur matériel physique.
    if (viewport.width === 390) {
      await page.setViewport({
        width: 390,
        height: 844,
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true
      });
      await page.goto(baseUrl + '/' + pageDefinition.file, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#l1 .ligne-qte', { timeout: 10000 });

      const mobileTouchCases = [
        { selector: '#l1 .ligne-qte', label: 'Quantité', value: '1234567' },
        { selector: '#l1 .ligne-pu', label: 'Prix unitaire', value: '7654321' },
        { selector: '#l1 .ligne-tva', label: 'TVA', value: '100' }
      ];
      for (const field of mobileTouchCases) {
        await page.tap(field.selector);
        await page.keyboard.down('Control');
        await page.keyboard.press('A');
        await page.keyboard.up('Control');
        await page.keyboard.type(field.value);
        const rendered = await page.$eval(field.selector, element => {
          const style = getComputedStyle(element);
          const canvas = document.createElement('canvas');
          const context = canvas.getContext('2d');
          context.font = style.font;
          const padding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
          const nativeControls = element.type === 'number' ? 18 : 0;
          return {
            value: element.value,
            width: element.getBoundingClientRect().width,
            height: element.getBoundingClientRect().height,
            availableTextWidth: element.clientWidth - padding - nativeControls,
            requiredTextWidth: context.measureText(element.value).width
          };
        });
        assert.equal(rendered.value, field.value,
          'Émulation tactile : ' + field.label + ' doit conserver la valeur : ' + JSON.stringify(rendered));
        assert.ok(rendered.width >= 70 && rendered.height >= 32,
          'Émulation tactile : ' + field.label + ' doit rester utilisable : ' + JSON.stringify(rendered));
        assert.ok(rendered.availableTextWidth >= rendered.requiredTextWidth + 2,
          'Émulation tactile : ' + field.label + ' ne doit pas couper les chiffres : ' + JSON.stringify(rendered));
      }
      const mobileMeta = await page.evaluate(() => ({
        viewport: window.innerWidth,
        dpr: window.devicePixelRatio,
        touch: navigator.maxTouchPoints > 0,
        isMobile: matchMedia('(pointer: coarse)').matches
      }));
      assert.deepEqual(mobileMeta, { viewport: 390, dpr: 3, touch: true, isMobile: true },
        'Le test doit bien fonctionner sous émulation mobile tactile haute densité : ' + JSON.stringify(mobileMeta));

      await page.$eval('#l1', element => element.scrollIntoView({ block: 'center' }));
      await page.screenshot({
        path: path.join(screenshots, 'nouvelle-facture-numeric-values-mobile-touch-dpr3-' + DATASET + '.png'),
        fullPage: true,
        captureBeyondViewport: true
      });
    }
  }
  assert.equal(metrics.xssMarker, false, 'Une donnée de test ne doit pas exécuter de script.');
  if (pageDefinition.name === 'finances') {
    const financeLabels = await page.$$eval('#stats-grid .stat-label', elements =>
      elements.map(element => element.textContent.trim())
    );
    assert.deepEqual(financeLabels, [
      'Écart cumulé paiements - dépenses',
      'Écart du mois paiements - dépenses',
      'Estimation des ventes mois prochain',
      "Objectif d'encaissements"
    ], 'Les indicateurs financiers doivent refléter les sommes réellement calculées.');
    const financeNote = await page.$eval('.finance-accounting-note', element => element.textContent.trim());
    assert.match(financeNote, /ni un solde bancaire ni un bénéfice comptable/);
    assert.match(financeNote, /date d’émission des factures/);
    assert.match(financeNote, /remboursements ne sont pas déduits automatiquement/);
  }
  if (pageDefinition.name === 'rapports') {
    const accountingLabels = await page.$$eval('.reports-kpi-grid .stat-label', elements =>
      elements.map(element => element.textContent.trim())
    );
    assert.deepEqual(accountingLabels, [
      'Paiements enregistrés', 'Dépenses', 'Écart paiements - dépenses', 'TVA inscrite sur factures'
    ], 'Le rapport doit distinguer les paiements, les dépenses, leur écart et la TVA inscrite sur facture.');
    const accountingNote = await page.$eval('.reports-accounting-note', element => element.textContent.trim());
    assert.match(accountingNote, /date d’émission des factures/);
    assert.match(accountingNote, /encaissements nets enregistrés/);
    assert.match(accountingNote, /y compris celles annulées/);
    assert.match(accountingNote, /leur effet fiscal n’est pas déduit/);
  }
  if (pageDefinition.name === 'dashboard') {
    await page.waitForFunction(() => {
      const logo = document.querySelector('#app-sidebar .sidebar-brand .mark img');
      return Boolean(logo && logo.complete);
    }, { timeout: 5000 });
    const brandLogo = await page.$eval('#app-sidebar .sidebar-brand .mark img', image => ({
      src: image.getAttribute('src'),
      naturalWidth: image.naturalWidth
    }));
    assert.ok(brandLogo.naturalWidth > 0,
      'Le logo Sunupilot de la navigation doit charger une image valide : ' + JSON.stringify(brandLogo));
    const kpiLabels = await page.$$eval('#stats-grid .dashboard-kpi-label', elements =>
      elements.map(element => element.textContent.trim())
    );
    assert.deepEqual(kpiLabels, ['Encaissements cumulés', 'Factures émises', 'Nouveaux clients', 'Valeur du stock'],
      'Le dashboard doit afficher les quatre KPI métier attendus.');
    const kpiValuesFit = await page.$$eval('#stats-grid .dashboard-kpi-value', elements =>
      elements.every(element => {
        const card = element.closest('.dashboard-kpi');
        return card &&
          element.clientWidth > 0 &&
          element.scrollWidth <= element.clientWidth + 1 &&
          element.getBoundingClientRect().right <= card.getBoundingClientRect().right + 1;
      })
    );
    assert.equal(kpiValuesFit, true,
      'Les valeurs des KPI doivent rester entièrement lisibles, même avec les données extrêmes.');
    await page.waitForFunction(() => {
      const canvas = document.getElementById('chart-evolution');
      const select = document.getElementById('dashboard-period-select');
      return Boolean(canvas?.dataset.dashboardPeriod === '6m' &&
        canvas.dataset.dashboardMonthCount === '6' && select?.value === '6m');
    }, { timeout: 15000 });
  }
  if (pageDefinition.name === 'dashboard' && viewport.width <= 640 && DATASET !== 'empty') {
    assert.deepEqual(metrics.invoiceLabels, ['N° facture', 'Client', 'Émission', 'Statut', 'Total TTC'],
      'Chaque information d’une facture doit rester nommée et visible sur mobile.');
  }
  if (pageDefinition.name === 'dashboard' && viewport.width <= 560) {
    const modulesRail = await page.$eval('.dashboard-modules', element => {
      const style = getComputedStyle(element);
      return {
        columns: style.gridTemplateColumns,
        flow: style.gridAutoFlow,
        overflowX: style.overflowX,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        tabIndex: element.tabIndex,
        cardCount: element.querySelectorAll('.dashboard-module-card').length,
        inViewport: (() => {
          const rect = element.getBoundingClientRect();
          return rect.left >= -1 && rect.right <= window.innerWidth + 1;
        })()
      };
    });
    assert.equal(modulesRail.flow, 'column',
      'Les modules du dashboard doivent former un rail horizontal sur mobile : ' + JSON.stringify(modulesRail));
    assert.equal(modulesRail.overflowX, 'auto',
      'Le rail des modules doit défiler horizontalement : ' + JSON.stringify(modulesRail));
    assert.ok(modulesRail.scrollWidth > modulesRail.clientWidth,
      'Les cartes suivantes doivent être accessibles par défilement horizontal : ' + JSON.stringify(modulesRail));
    assert.equal(modulesRail.tabIndex, 0,
      'Le rail des modules doit être focusable au clavier.');
    assert.equal(modulesRail.cardCount, 5,
      'Les cinq modules professionnels doivent rester accessibles.');
    assert.equal(modulesRail.inViewport, true,
      'Le rail doit rester dans la largeur du viewport sans élargir la page.');
  }
  assert.deepEqual(pageErrors, [],
    pageDefinition.name + ' a généré des erreurs JavaScript: ' + pageErrors.join(' | '));

  let responsiveContent = null;
  if (viewport.width <= 640 && DATASET !== 'empty' &&
      (pageDefinition.name === 'clients' || pageDefinition.name === 'produits')) {
    responsiveContent = await page.evaluate((pageName) => {
      const isClients = pageName === 'clients';
      const row = document.querySelector(isClients
        ? '#clients-body tr:not(.row-skeleton)'
        : '#produits-body tr:not(.row-skeleton)');
      if (!row) return { found: false };
      const name = row.querySelector(isClients ? '.client-name' : '.product-name');
      const style = name ? getComputedStyle(name) : null;
      return {
        found: Boolean(name),
        clientWidth: name ? name.clientWidth : 0,
        scrollWidth: name ? name.scrollWidth : 0,
        height: name ? name.getBoundingClientRect().height : 0,
        lineHeight: style ? parseFloat(style.lineHeight) : 0,
        labels: Array.from(row.querySelectorAll(':scope > td')).map((cell) => cell.dataset.label || '')
      };
    }, pageDefinition.name);
    assert.equal(responsiveContent.found, true,
      pageDefinition.name + ' doit exposer le libellé principal dans la vue mobile.');
    assert.ok(responsiveContent.clientWidth > 0 &&
      responsiveContent.scrollWidth <= responsiveContent.clientWidth + 1,
      pageDefinition.name + ' : le libellé long est coupé à ' + viewport.width + 'px : ' +
      JSON.stringify(responsiveContent));
    assert.ok(responsiveContent.labels.every(Boolean),
      pageDefinition.name + ' : chaque cellule de la carte mobile doit avoir son libellé : ' +
      JSON.stringify(responsiveContent.labels));
    if (DATASET === 'worst') {
      assert.ok(responsiveContent.height > responsiveContent.lineHeight * 1.4,
        pageDefinition.name + ' : le texte extrême doit passer sur plusieurs lignes : ' +
        JSON.stringify(responsiveContent));
    }
  }

  if (pageDefinition.name === 'clients' && DATASET !== 'empty') {
    const clientLayout = await page.evaluate(() => {
      const card = document.querySelector('.workspace-data-card');
      const cardRect = card.getBoundingClientRect();
      return {
        cardScrolls: card.scrollWidth > card.clientWidth + 1,
        rows: Array.from(document.querySelectorAll('#clients-body tr:not(.row-skeleton)')).map(row => {
          const name = row.querySelector('.client-name');
          const actions = row.querySelector('td:last-child');
          const nameRect = name?.getBoundingClientRect();
          const actionsRect = actions?.getBoundingClientRect();
          return {
            nameWidth: nameRect ? Math.round(nameRect.width) : 0,
            nameOverflows: Boolean(name && name.scrollWidth > name.clientWidth + 1),
            actionsVisible: Boolean(actionsRect &&
              actionsRect.left >= cardRect.left - 1 && actionsRect.right <= cardRect.right + 1)
          };
        })
      };
    });
    assert.ok(clientLayout.rows.length > 0, 'clients doit afficher des lignes de clients.');
    assert.equal(clientLayout.cardScrolls, false,
      'clients : la carte ne doit pas masquer une colonne derrière un défilement horizontal à ' +
      viewport.width + 'px : ' + JSON.stringify(clientLayout));
    for (const row of clientLayout.rows) {
      assert.ok(row.nameWidth >= 150,
        'clients : le nom du client ne doit pas être compressé à ' + viewport.width + 'px : ' +
        JSON.stringify(clientLayout));
      assert.equal(row.nameOverflows, false,
        'clients : le nom du client ne doit pas déborder de sa colonne à ' + viewport.width + 'px : ' +
        JSON.stringify(clientLayout));
      assert.equal(row.actionsVisible, true,
        'clients : les actions client doivent rester visibles dans la carte à ' + viewport.width +
        'px : ' + JSON.stringify(clientLayout));
    }
  }

  if (viewport.width <= 640 && pageDefinition.responsiveTable && DATASET !== 'empty') {
    const labels = await page.evaluate((selector) => Array.from(
      document.querySelectorAll(selector + ' tr:not(.row-skeleton) td:not([colspan])')
    ).map(cell => cell.dataset.label || ''), pageDefinition.responsiveTable);
    assert.ok(labels.length > 0 && labels.every(Boolean),
      pageDefinition.name + ' : toutes les cellules du tableau mobile doivent avoir un libellé. Labels : ' +
      JSON.stringify(labels));
  }

  if (pageDefinition.name === 'parametres' && [320, 1440].includes(viewport.width)) {
    await page.waitForSelector('[data-open-template-preview="nova"]', { timeout: 15000 });
    const dialogSemantics = await page.$eval('#invoice-template-preview-modal', modal => ({
      role: modal.getAttribute('role'),
      modal: modal.getAttribute('aria-modal'),
      labelledBy: modal.getAttribute('aria-labelledby'),
      describedBy: modal.getAttribute('aria-describedby'),
      heading: document.getElementById(modal.getAttribute('aria-labelledby'))?.textContent.trim(),
      description: document.getElementById(modal.getAttribute('aria-describedby'))?.textContent.trim()
    }));
    assert.deepEqual(dialogSemantics, {
      role: 'dialog',
      modal: 'true',
      labelledBy: 'invoice-template-preview-name',
      describedBy: 'invoice-template-preview-description',
      heading: 'Modèle de facture',
      description: 'Exemple avec les informations de votre entreprise.'
    }, 'La fenêtre d’aperçu doit exposer un nom et une description aux technologies d’assistance.');

    await page.click('[data-open-template-preview="nova"]');
    await page.waitForFunction(() => {
      const modal = document.getElementById('invoice-template-preview-modal');
      return modal && getComputedStyle(modal).display !== 'none';
    }, { timeout: 5000 });
    await page.waitForFunction(() =>
      document.activeElement?.id === 'invoice-template-preview-close'
    );
    const initialDialogFocus = await page.evaluate(() => document.activeElement?.id || '');
    assert.equal(initialDialogFocus, 'invoice-template-preview-close',
      'À l’ouverture, le focus clavier doit entrer dans la fenêtre d’aperçu.');

    const fittedPreview = await page.evaluate(() => {
      const modal = document.getElementById('invoice-template-preview-modal');
      const stage = document.getElementById('invoice-template-preview-stage');
      const wrapper = document.getElementById('invoice-template-preview-scaled');
      const page = document.getElementById('invoice-template-preview-document');
      const modalRect = modal.getBoundingClientRect();
      return {
        modalLeft: modalRect.left,
        modalRight: modalRect.right,
        modalTop: modalRect.top,
        modalBottom: modalRect.bottom,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        stageWidth: stage.clientWidth,
        wrapperWidth: wrapper.getBoundingClientRect().width,
        wrapperHeight: wrapper.getBoundingClientRect().height,
        pageWidth: page.offsetWidth,
        pageHeight: page.offsetHeight,
        zoom: document.getElementById('invoice-template-preview-zoom-level').textContent
      };
    });
    assert.ok(fittedPreview.modalLeft >= -1 && fittedPreview.modalRight <= fittedPreview.viewportWidth + 1 &&
      fittedPreview.modalTop >= -1 && fittedPreview.modalBottom <= fittedPreview.viewportHeight + 1,
      'La fenêtre d’aperçu A4 doit rester dans l’écran : ' + JSON.stringify(fittedPreview));
    assert.ok(fittedPreview.wrapperWidth <= fittedPreview.stageWidth + 1 &&
      fittedPreview.pageWidth === 794 && fittedPreview.pageHeight >= 1123,
      'L’aperçu doit afficher la vraie feuille A4 à une échelle adaptée : ' + JSON.stringify(fittedPreview));

    await page.click('#invoice-template-preview-quote');
    const quotePreview = await page.evaluate(() => ({
      heading: document.getElementById('invoice-template-preview-name').textContent,
      numberVisible: document.getElementById('invoice-template-preview-document').textContent.includes('DEV-APERÇU-001'),
      quoteSelected: document.getElementById('invoice-template-preview-quote').getAttribute('aria-pressed')
    }));
    assert.ok(quotePreview.heading.includes('Devis') && quotePreview.numberVisible &&
      quotePreview.quoteSelected === 'true',
      'Le bouton Devis doit afficher un vrai aperçu de devis : ' + JSON.stringify(quotePreview));

    const zoomBefore = await page.$eval('#invoice-template-preview-scaled', element => element.getBoundingClientRect().width);
    await page.click('#invoice-template-preview-zoom-in');
    const zoomAfter = await page.$eval('#invoice-template-preview-scaled', element => element.getBoundingClientRect().width);
    assert.ok(zoomAfter > zoomBefore + 20,
      'Le contrôle + doit agrandir la feuille A4 : ' + JSON.stringify({ zoomBefore, zoomAfter }));
    await page.click('#invoice-template-preview-zoom-fit');
    await page.click('#invoice-template-preview-use');
    await page.waitForFunction(() =>
      getComputedStyle(document.getElementById('invoice-template-preview-modal')).display === 'none'
    );
    const selection = await page.evaluate(() => ({
      value: document.getElementById('facture_template').value,
      selected: document.querySelector('[data-template-card="nova"]')?.classList.contains('is-selected')
    }));
    assert.deepEqual(selection, { value: 'nova', selected: true },
      'Le bouton Utiliser ce modèle doit actualiser la sélection enregistrable.');

    await page.waitForFunction(() =>
      document.activeElement?.getAttribute('data-open-template-preview') === 'nova'
    );
    const focusAfterSelection = await page.evaluate(() =>
      document.activeElement?.getAttribute('data-open-template-preview') || ''
    );
    assert.equal(focusAfterSelection, 'nova',
      'La fermeture de l’aperçu doit rendre le focus au modèle qui l’a ouvert.');

    await page.click('[data-open-template-preview="nova"]');
    await page.waitForFunction(() =>
      getComputedStyle(document.getElementById('invoice-template-preview-modal')).display !== 'none'
    );
    await page.waitForFunction(() =>
      document.activeElement?.id === 'invoice-template-preview-close'
    );
    await page.keyboard.down('Shift');
    await page.keyboard.press('Tab');
    await page.keyboard.up('Shift');
    assert.equal(await page.evaluate(() => document.activeElement?.id || ''),
      'invoice-template-preview-use',
      'Maj+Tab depuis le premier contrôle doit rester dans la fenêtre et aller au dernier contrôle.');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.id || ''),
      'invoice-template-preview-close',
      'Tab depuis le dernier contrôle doit revenir au premier contrôle.');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() =>
      getComputedStyle(document.getElementById('invoice-template-preview-modal')).display === 'none'
    );
    await page.waitForFunction(() =>
      document.activeElement?.getAttribute('data-open-template-preview') === 'nova'
    );
    const focusAfterEscape = await page.evaluate(() =>
      document.activeElement?.getAttribute('data-open-template-preview') || ''
    );
    assert.equal(focusAfterEscape, 'nova',
      'La touche Échap doit fermer l’aperçu et rendre le focus à son déclencheur.');
  }

  if (pageDefinition.name === 'dashboard' && viewport.name === 'mobile-320') {
    const legendMetrics = await page.evaluate(() => {
      const legend = document.querySelector('.dashboard-legend');
      const items = Array.from(legend?.querySelectorAll('.dashboard-legend-item') || []);
      return {
        columns: legend
          ? getComputedStyle(legend).gridTemplateColumns.trim().split(/\\s+/).length
          : 0,
        itemCount: items.length,
        valuesFit: items.every(item => {
          const content = item.querySelector(':scope > div');
          const amount = content?.querySelector('strong');
          return Boolean(content && amount &&
            content.scrollWidth <= content.clientWidth + 1 &&
            getComputedStyle(amount).whiteSpace === 'nowrap');
        })
      };
    });
    assert.equal(legendMetrics.columns, 1,
      'La légende du donut doit passer sur une seule colonne à 320 px : ' + JSON.stringify(legendMetrics));
    assert.equal(legendMetrics.itemCount, 3,
      'Les trois catégories de ventes doivent rester visibles sur mobile.');
    assert.equal(legendMetrics.valuesFit, true,
      'Les montants TTC doivent tenir sur leur ligne en vue mobile : ' + JSON.stringify(legendMetrics));
  }

  const filename = pageDefinition.name + '-' + viewport.name + '-' + DATASET + '.png';
  await page.screenshot({
    path: path.join(screenshots, filename),
    fullPage: true,
    captureBeyondViewport: true
  });
  if (pageDefinition.name === 'invitation' && viewport.name === 'mobile-320') {
    await page.focus('#accept-invite');
    assert.equal(await page.evaluate(() => document.activeElement?.id || ''), 'accept-invite',
      'Le bouton de confirmation doit être accessible au clavier.');
    await page.click('#accept-invite');
    await page.waitForFunction(() =>
      document.getElementById('invite-content')?.textContent.includes('Vérifiez votre boîte email'),
    { timeout: 15000 });
    const confirmationState = await page.evaluate(() => ({
      heading: document.querySelector('#invite-content h1')?.textContent.trim() || '',
      liveRegion: document.getElementById('invite-content')?.getAttribute('aria-live') || null,
      message: document.getElementById('invite-content')?.innerText || '',
      invitationTokenCleared: !sessionStorage.getItem('sf_company_group_invitation_token')
    }));
    assert.equal(confirmationState.heading, 'Vérifiez votre boîte email',
      'Après acceptation, la page doit annoncer l’étape de confirmation email.');
    assert.equal(confirmationState.liveRegion, 'polite', 'Le changement d’étape doit être annoncé.');
    assert.match(confirmationState.message, /expire après 20 minutes/i,
      'Le destinataire doit être informé de la durée de validité du lien.');
    assert.equal(confirmationState.invitationTokenCleared, true,
      'Le jeton initial doit être supprimé après la demande de preuve email.');
    await page.screenshot({
      path: path.join(screenshots, 'invitation-confirmation-email-mobile-320-' + DATASET + '.png'),
      fullPage: true,
      captureBeyondViewport: true
    });
  }
  page.off('pageerror', onPageError);
  return { page: pageDefinition.name, viewport: viewport.name, width: viewport.width, horizontalOverflow: false };
}

async function verifyMotion(browser, baseUrl, fixtures) {
  const normalPage = await preparePage(browser, baseUrl, fixtures, false);
  await normalPage.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await normalPage.goto(baseUrl + '/dashboard.html', { waitUntil: 'domcontentloaded' });
  await normalPage.waitForSelector('#dernieres-factures-body tr:not(.row-skeleton)', { timeout: 15000 });
  await normalPage.waitForFunction(() => document.getElementById('chart-evolution')?.dataset.sfChartAnimation);
  const chartAnimation = await normalPage.$eval('#chart-evolution', (canvas) => canvas.dataset.sfChartAnimation);
  assert.equal(chartAnimation, 'disabled', 'Le graphique fonctionnel doit rester sans animation.');

  const periodSelect = await normalPage.$('#dashboard-period-select');
  assert.ok(periodSelect, 'Le sélecteur de période doit être présent.');
  await periodSelect.select('12m');
  await normalPage.waitForFunction(() =>
    document.getElementById('chart-evolution')?.dataset.dashboardPeriod === '12m'
  );
  await periodSelect.select('6m');
  await normalPage.waitForFunction(() =>
    document.getElementById('chart-evolution')?.dataset.dashboardPeriod === '6m'
  );
  assert.equal(
    await periodSelect.evaluate((element) => element.disabled),
    false,
    'Le sélecteur de période doit rester disponible après le changement de vue.'
  );

  // :active est ici vérifié sur un vrai bouton HTML. Un <select> ouvre un menu natif
  // et ne conserve pas forcément cet état pendant une mesure Puppeteer prolongée.
  const pressButton = await normalPage.evaluateHandle(() => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-primary';
    button.textContent = 'Contrôle du retour tactile';
    Object.assign(button.style, {
      position: 'fixed',
      right: '16px',
      bottom: '16px',
      zIndex: '99999'
    });
    document.body.appendChild(button);
    return button;
  });
  const bounds = await pressButton.boundingBox();
  assert.ok(bounds, 'Le bouton de contrôle doit être visible pour la mesure.');
  await normalPage.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await normalPage.mouse.down();
  const buttonState = await pressButton.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      active: element.matches(':active'),
      transform: style.transform,
      transitionDuration: style.transitionDuration,
      animationName: style.animationName
    };
  });
  await normalPage.mouse.up();
  await pressButton.dispose();
  assert.equal(buttonState.active, true, 'Le bouton doit rester actif pendant la mesure.');
  assert.equal(buttonState.transform, 'none',
    'Le bouton ne doit plus être mis à l’échelle à l’appui. Valeur observée : ' + buttonState.transform);
  assert.ok(buttonState.transitionDuration.split(',').every((value) => parseFloat(value) <= 0.001),
    'Le bouton ne doit plus animer son appui. Durée observée : ' + buttonState.transitionDuration);
  assert.equal(buttonState.animationName, 'none',
    'Le bouton ne doit pas dépendre d’une animation CSS. Valeur observée : ' + buttonState.animationName);
  await normalPage.close();

  const reducedPage = await preparePage(browser, baseUrl, fixtures, true);
  await reducedPage.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await reducedPage.goto(baseUrl + '/dashboard.html', { waitUntil: 'domcontentloaded' });
  await reducedPage.waitForSelector('#dernieres-factures-body tr:not(.row-skeleton)', { timeout: 15000 });
  await reducedPage.evaluate(() => showToast('Notification de vérification', 'info'));
  await reducedPage.waitForSelector('.toast');
  const reduced = await reducedPage.$eval('.toast', (element) => {
    const style = getComputedStyle(element);
    return {
      transform: style.transform,
      transitionDuration: style.transitionDuration,
      mediaMatches: matchMedia('(prefers-reduced-motion: reduce)').matches
    };
  });
  assert.equal(reduced.mediaMatches, true, 'Le navigateur doit bien simuler prefers-reduced-motion.');
  assert.equal(reduced.transform, 'none', 'Le toast ne doit pas se déplacer en mode mouvement réduit.');
  assert.ok(parseFloat(reduced.transitionDuration) <= 0.001,
    'La transition du toast doit être quasiment instantanée en mouvement réduit.');

  await reducedPage.setViewport({ width: 320, height: 812, deviceScaleFactor: 1 });
  const longToastMessage = 'Notification importante : une opération nécessite votre attention. ' +
    'Consultez les détails avant de poursuivre. '.repeat(14) +
    'REFERENCE-' + 'X'.repeat(180);
  await reducedPage.evaluate(message => showToast(message, 'info'), longToastMessage);
  await reducedPage.waitForFunction(() => document.querySelectorAll('.toast').length >= 2);
  const longToastLayout = await reducedPage.evaluate(() => {
    const container = document.querySelector('.toast-container');
    const toast = container?.lastElementChild;
    const containerRect = container?.getBoundingClientRect();
    const toastRect = toast?.getBoundingClientRect();
    return {
      viewport: window.innerWidth,
      left: containerRect?.left ?? -1,
      right: containerRect?.right ?? window.innerWidth + 1,
      toastWidth: toast?.clientWidth || 0,
      toastScrollWidth: toast?.scrollWidth || 0,
      toastHeight: toast?.getBoundingClientRect().height || 0,
      toastScrollHeight: toast?.scrollHeight || 0,
      boxRight: toastRect?.right ?? window.innerWidth + 1
    };
  });
  assert.ok(longToastLayout.left >= 0 && longToastLayout.right <= longToastLayout.viewport + 1 &&
    longToastLayout.boxRight <= longToastLayout.viewport + 1,
    'Une notification longue doit rester entièrement dans l’écran à 320 px : ' + JSON.stringify(longToastLayout));
  assert.ok(longToastLayout.toastWidth > 0 &&
    longToastLayout.toastScrollWidth <= longToastLayout.toastWidth + 1,
    'Le texte d’une notification longue doit revenir à la ligne sans être coupé : ' + JSON.stringify(longToastLayout));

  const tooltipMetrics = await reducedPage.evaluate(() => {
    const element = document.createElement('button');
    element.setAttribute('data-tooltip', 'Aide');
    document.body.appendChild(element);
    const style = getComputedStyle(element, '::after');
    return { duration: style.transitionDuration, origin: style.transformOrigin };
  });
  assert.ok(tooltipMetrics.duration !== '', 'La feuille de style des info-bulles doit être chargée.');
  await reducedPage.close();

  return { chartAnimation, buttonTransform: buttonState.transform, reducedMotionToast: reduced, reducedMotionTooltip: tooltipMetrics };
}

async function verifyWorkspaceShell(browser, baseUrl, fixtures) {
  const page = await preparePage(browser, baseUrl, fixtures, false);
  // Simule Safari iOS : le clavier réduit le viewport visuel sans réduire
  // window.innerHeight. Le faux VisualViewport reste un EventTarget afin de
  // vérifier aussi le repositionnement déclenché par son événement resize.
  await page.evaluateOnNewDocument(() => {
    const visualViewport = new EventTarget();
    Object.defineProperties(visualViewport, {
      width: { get: () => window.innerWidth },
      height: { get: () => Number.isFinite(window.__sfTestVisualViewportHeight)
        ? window.__sfTestVisualViewportHeight
        : window.innerHeight },
      offsetLeft: { get: () => Number(window.__sfTestVisualViewportOffsetLeft) || 0 },
      offsetTop: { get: () => Number(window.__sfTestVisualViewportOffsetTop) || 0 },
      scale: { get: () => 1 },
      pageLeft: { get: () => window.scrollX },
      pageTop: { get: () => window.scrollY }
    });
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: visualViewport
    });
  });
  const clientRequests = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/clients')) clientRequests.push(request.url());
  });
  await page.setViewport({ width: 320, height: 844, deviceScaleFactor: 1 });
  await page.goto(baseUrl + '/dashboard.html', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#dernieres-factures-body tr:not(.row-skeleton)', { timeout: 15000 });
  const initialNotifications = await page.evaluate(() => ({
    badgeHidden: document.getElementById('workspace-notification-badge')?.hidden,
    expanded: document.getElementById('workspace-notification-toggle')?.getAttribute('aria-expanded'),
    emptyMessage: document.getElementById('workspace-notification-list')?.textContent.trim()
  }));
  assert.deepEqual(initialNotifications, {
    badgeHidden: true,
    expanded: 'false',
    emptyMessage: 'Aucune notification reçue pendant cette session.'
  }, 'Aucun compteur fictif ne doit apparaître sans événement reçu.');
  const topbarControls = await page.evaluate(() => {
    const account = document.querySelector('.app-topbar-account');
    const order = Array.from(account?.children || []).map(element => {
      if (element.matches('.app-topbar-avatar')) return 'avatar';
      if (element.matches('.app-notification')) return 'notifications';
      if (element.matches('.app-topbar-quick-actions')) return 'system-and-localization';
      if (element.matches('.app-topbar-logout')) return 'logout';
      return 'identity';
    });
    return {
      order,
      themeButtonCount: document.querySelectorAll('.theme-toggle-btn').length,
      themeButtonInTopbar: Boolean(document.querySelector('.app-topbar-quick-actions .theme-toggle-btn')),
      localizationHref: document.querySelector('.app-topbar-localization')?.getAttribute('href'),
      localizationLabel: document.querySelector('.app-topbar-localization')?.getAttribute('aria-label'),
      localizationTooltip: document.querySelector('.app-topbar-localization')?.getAttribute('data-tooltip'),
      localizationTextVisuallyHidden: (() => {
        const label = document.querySelector('.app-topbar-localization-label');
        const style = label ? getComputedStyle(label) : null;
        return Boolean(style && style.position === 'absolute' && style.width === '1px' && style.height === '1px');
      })(),
      themeInSidebar: Boolean(document.querySelector('.sidebar-theme-control .theme-toggle-btn')),
      // L’espace professionnel expose volontairement cette page via l’entrée
      // « Préférences » de la barre latérale. Le raccourci « Pays, langue et
      // devise » reste, lui, réservé à la barre supérieure : aucun doublon.
      localizationSidebarLabels: Array.from(document.querySelectorAll('#app-navigation a[href="internationalisation.html"]'))
        .map(link => link.getAttribute('aria-label'))
    };
  });
  assert.deepEqual(topbarControls, {
    order: ['avatar', 'identity', 'notifications', 'system-and-localization', 'logout'],
    themeButtonCount: 1,
    themeButtonInTopbar: true,
    localizationHref: 'internationalisation.html',
    localizationLabel: 'Pays, langue et devise',
    localizationTooltip: 'Pays, langue et devise',
    localizationTextVisuallyHidden: true,
    themeInSidebar: false,
    localizationSidebarLabels: ['Préférences']
  }, 'Le bouton Système et l’accès Pays, langue & devise doivent être placés entre Notifications et Déconnexion dans la barre supérieure, sans doublon dans la barre latérale hors de l’entrée « Préférences ».');
  await page.click('#workspace-notification-toggle');
  assert.equal(await page.$eval('#workspace-notification-panel', element => !element.hidden), true,
    'La cloche doit ouvrir le panneau de notifications.');
  await page.evaluate(() => pushWorkspaceNotification('Test de notification', 'Un nouvel événement a été reçu.', 'info'));
  const unread = await page.evaluate(() => ({
    badgeHidden: document.getElementById('workspace-notification-badge').hidden,
    badge: document.getElementById('workspace-notification-badge').textContent,
    message: document.getElementById('workspace-notification-list').textContent.includes('Un nouvel événement a été reçu.')
  }));
  assert.deepEqual(unread, { badgeHidden: false, badge: '1', message: true },
    'Un événement reçu doit alimenter la liste et le compteur non lu.');
  await page.click('#workspace-notification-toggle'); // fermer le panneau après réception
  await page.click('#workspace-notification-toggle'); // le rouvrir pour consulter l’événement
  assert.equal(await page.$eval('#workspace-notification-badge', element => element.hidden), true,
    'La réouverture du panneau doit marquer les notifications consultées comme lues.');
  await page.click('.app-notification-clear');
  assert.equal(await page.$eval('#workspace-notification-list', element => element.textContent.trim()),
    'Aucune notification reçue pendant cette session.', 'Le bouton Effacer doit vider la liste.');

  // Simule un clavier virtuel qui réduit le viewport visuel à 180 px alors
  // que le viewport de mise en page reste à 844 px (cas rencontré sur iOS Safari).
  await page.evaluate(() => closeWorkspaceNotifications());
  await page.setViewport({ width: 320, height: 844, deviceScaleFactor: 1 });
  await page.evaluate(() => {
    const toggle = document.getElementById('workspace-notification-toggle');
    toggle.style.position = 'fixed';
    toggle.style.top = '0px';
    toggle.style.right = '12px';
    for (let i = 0; i < 20; i++) {
      pushWorkspaceNotification('Notification de test ' + i,
        'Message long pour remplir la liste et vérifier le défilement dans un écran mobile de faible hauteur.',
        'info');
    }
  });
  await page.evaluate(() => {
    closeWorkspaceNotifications();
    toggleWorkspaceNotifications();
    window.__sfTestVisualViewportHeight = 180;
    window.visualViewport.dispatchEvent(new Event('resize'));
  });
  assert.equal(await page.$eval('#workspace-notification-panel', element => !element.hidden), true,
    'Le panneau doit être ouvert avant de vérifier ses limites.');
  const shortViewportPanel = await page.$eval('#workspace-notification-panel', element => {
    const rect = element.getBoundingClientRect();
    return {
      top: rect.top, bottom: rect.bottom,
      left: rect.left, right: rect.right,
      visualViewportHeight: window.visualViewport.height,
      visualViewportWidth: window.visualViewport.width,
      layoutViewportHeight: window.innerHeight,
      height: rect.height
    };
  });
  assert.ok(shortViewportPanel.layoutViewportHeight > shortViewportPanel.visualViewportHeight,
    'Le test doit distinguer le viewport visuel du viewport de mise en page.');
  assert.ok(
    shortViewportPanel.top >= 0 &&
    shortViewportPanel.bottom <= shortViewportPanel.visualViewportHeight + 1 &&
    shortViewportPanel.left >= 0 &&
    shortViewportPanel.right <= shortViewportPanel.visualViewportWidth + 1,
    'Le panneau de notifications doit rester entièrement dans le viewport visuel réduit : ' + JSON.stringify(shortViewportPanel)
  );
  assert.ok(shortViewportPanel.height > 0,
    'Le panneau ne doit pas devenir invisible dans un viewport visuel réduit.');
  const shortViewportScroll = await page.$eval('#workspace-notification-panel', element => {
    const list = element.querySelector('.app-notification-list');
    return { clientHeight: list.clientHeight, scrollHeight: list.scrollHeight };
  });
  assert.ok(shortViewportScroll.clientHeight > 0 && shortViewportScroll.scrollHeight > shortViewportScroll.clientHeight,
    'La liste doit conserver un défilement interne lorsque le panneau est réduit : ' + JSON.stringify(shortViewportScroll));

  // Vérifie aussi les coordonnées non nulles du viewport visuel, par exemple
  // après un défilement ou un zoom pendant que le clavier reste ouvert.
  await page.evaluate(() => {
    window.__sfTestVisualViewportOffsetTop = 96;
    window.__sfTestVisualViewportOffsetLeft = 24;
    const toggle = document.getElementById('workspace-notification-toggle');
    toggle.style.top = '120px';
    window.visualViewport.dispatchEvent(new Event('scroll'));
  });
  const offsetViewportPanel = await page.$eval('#workspace-notification-panel', element => {
    const rect = element.getBoundingClientRect();
    return {
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
      right: rect.right,
      viewportTop: window.visualViewport.offsetTop,
      viewportLeft: window.visualViewport.offsetLeft,
      viewportBottom: window.visualViewport.offsetTop + window.visualViewport.height,
      viewportRight: window.visualViewport.offsetLeft + window.visualViewport.width
    };
  });
  assert.ok(offsetViewportPanel.top >= offsetViewportPanel.viewportTop,
    'Le panneau doit respecter le décalage vertical du viewport visuel : ' + JSON.stringify(offsetViewportPanel));
  assert.ok(offsetViewportPanel.bottom <= offsetViewportPanel.viewportBottom + 1,
    'Le panneau doit rester sous la limite basse du viewport visuel décalé : ' + JSON.stringify(offsetViewportPanel));
  assert.ok(offsetViewportPanel.left >= offsetViewportPanel.viewportLeft,
    'Le panneau doit respecter le décalage horizontal du viewport visuel : ' + JSON.stringify(offsetViewportPanel));
  assert.ok(offsetViewportPanel.right <= offsetViewportPanel.viewportRight + 1,
    'Le panneau doit rester dans la limite droite du viewport visuel décalé : ' + JSON.stringify(offsetViewportPanel));

  await page.evaluate(() => {
    window.__sfTestVisualViewportHeight = null;
    window.__sfTestVisualViewportOffsetTop = 0;
    window.__sfTestVisualViewportOffsetLeft = 0;
    window.visualViewport.dispatchEvent(new Event('resize'));
    const toggle = document.getElementById('workspace-notification-toggle');
    toggle.style.removeProperty('position');
    toggle.style.removeProperty('top');
    toggle.style.removeProperty('right');
    closeWorkspaceNotifications();
    clearWorkspaceNotifications();
  });
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });

  await page.type('#workspace-search', 'Coopérative Thiès');
  await page.click('.app-topbar-search button');
  await page.waitForFunction(() => location.pathname.endsWith('/clients.html'), { timeout: 15000 });
  await page.waitForSelector('#clients-body tr:not(.row-skeleton)', { timeout: 15000 });
  const query = await page.$eval('#search', element => element.value);
  assert.equal(query, 'Coopérative Thiès', 'La recherche globale doit transmettre le texte à la page Clients.');
  assert.ok(clientRequests.some(url => new URL(url).searchParams.get('q') === 'Coopérative Thiès'),
    'La page Clients doit lancer la requête API avec le terme reçu depuis la barre supérieure.');
  await page.close();

  const mobile = await preparePage(browser, baseUrl, fixtures, false);
  await mobile.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await mobile.goto(baseUrl + '/dashboard.html', { waitUntil: 'domcontentloaded' });
  await mobile.waitForSelector('#dernieres-factures-body tr:not(.row-skeleton)', { timeout: 15000 });
  await mobile.setViewport({ width: 320, height: 812, deviceScaleFactor: 1 });
  const narrowToolbar = await mobile.evaluate(() => {
    const selectors = [
      '#workspace-notification-toggle',
      '.app-topbar-quick-actions .theme-toggle-btn',
      '.app-topbar-localization',
      '.app-topbar-logout'
    ];
    const controls = selectors.map((selector) => {
      const element = document.querySelector(selector);
      const rect = element?.getBoundingClientRect();
      return {
        selector,
        width: rect ? Math.round(rect.width) : 0,
        height: rect ? Math.round(rect.height) : 0,
        left: rect ? Math.round(rect.left) : -1,
        right: rect ? Math.round(rect.right) : window.innerWidth + 1
      };
    });
    const logout = document.querySelector('.app-topbar-logout');
    return {
      controls,
      logoutFontSize: logout ? getComputedStyle(logout).fontSize : null,
      viewport: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth
    };
  });
  assert.equal(narrowToolbar.logoutFontSize, '0px',
    'Le libellé Déconnexion doit rester masqué sur mobile, sans réduire la cible tactile.');
  assert.ok(narrowToolbar.controls.every((control) =>
    control.width >= 42 && control.height >= 42 &&
    control.left >= 0 && control.right <= narrowToolbar.viewport + 1),
    'Les quatre commandes de la barre supérieure doivent rester visibles et tactiles à 320 px : ' +
      JSON.stringify(narrowToolbar));
  assert.ok(narrowToolbar.documentWidth <= narrowToolbar.viewport + 1,
    'La barre supérieure ne doit pas élargir le document à 320 px : ' + JSON.stringify(narrowToolbar));

  await mobile.click('#workspace-notification-toggle');
  const longNotificationTitle = 'Alerte de règlement et de validation du document pour le compte principal — '.repeat(4);
  const longNotificationBody = ('Une opération demande votre attention : vérifiez la référence, le montant, la date ' +
    'et le statut avant de confirmer cette action dans votre espace de travail. ').repeat(8);
  await mobile.evaluate(({ title, body }) => pushWorkspaceNotification(title, body, 'info'), {
    title: longNotificationTitle,
    body: longNotificationBody
  });
  const longNotificationLayout = await mobile.evaluate(() => {
    const panel = document.getElementById('workspace-notification-panel');
    const list = document.getElementById('workspace-notification-list');
    const toggle = document.getElementById('workspace-notification-toggle');
    const item = list?.querySelector('.app-notification-item');
    const title = item?.querySelector('strong');
    const message = item?.querySelector('p');
    const rect = panel?.getBoundingClientRect();
    const toggleRect = toggle?.getBoundingClientRect();
    return {
      viewport: window.innerWidth,
      left: rect?.left ?? -1,
      right: rect?.right ?? window.innerWidth + 1,
      top: rect?.top ?? -1,
      toggleBottom: toggleRect?.bottom ?? 0,
      panelWidth: panel?.clientWidth || 0,
      panelScrollWidth: panel?.scrollWidth || 0,
      listWidth: list?.clientWidth || 0,
      listScrollWidth: list?.scrollWidth || 0,
      listOverflowY: list ? getComputedStyle(list).overflowY : '',
      titleWidth: title?.clientWidth || 0,
      titleScrollWidth: title?.scrollWidth || 0,
      messageWidth: message?.clientWidth || 0,
      messageScrollWidth: message?.scrollWidth || 0,
      messageHeight: message?.getBoundingClientRect().height || 0
    };
  });
  assert.ok(longNotificationLayout.left >= 0 &&
    longNotificationLayout.right <= longNotificationLayout.viewport + 1,
    'Le panneau de notifications doit rester dans les limites de l’écran : ' + JSON.stringify(longNotificationLayout));
  assert.ok(longNotificationLayout.top >= longNotificationLayout.toggleBottom + 4,
    'Le panneau ne doit pas recouvrir la cloche qui sert à le fermer : ' + JSON.stringify(longNotificationLayout));
  assert.ok(longNotificationLayout.panelWidth > 0 &&
    longNotificationLayout.panelScrollWidth <= longNotificationLayout.panelWidth + 1 &&
    longNotificationLayout.listScrollWidth <= longNotificationLayout.listWidth + 1,
    'Les notifications longues ne doivent pas élargir le panneau : ' + JSON.stringify(longNotificationLayout));
  assert.ok(longNotificationLayout.titleWidth > 0 &&
    longNotificationLayout.titleScrollWidth <= longNotificationLayout.titleWidth + 1 &&
    longNotificationLayout.messageWidth > 0 &&
    longNotificationLayout.messageScrollWidth <= longNotificationLayout.messageWidth + 1,
    'Le titre et le message doivent se replier sans être coupés : ' + JSON.stringify(longNotificationLayout));

  await mobile.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await mobile.click('#mobile-toggle-btn');
  const opened = await mobile.evaluate(() => ({
    expanded: document.getElementById('mobile-toggle-btn')?.getAttribute('aria-expanded'),
    sidebarOpen: document.getElementById('app-sidebar')?.classList.contains('open'),
    overlayVisible: document.getElementById('sidebar-overlay')?.classList.contains('show')
  }));
  assert.deepEqual(opened, { expanded: 'true', sidebarOpen: true, overlayVisible: true },
    'Le menu mobile doit s’ouvrir, afficher son voile et mettre à jour ARIA.');
  await mobile.click('#mobile-toggle-btn');
  const closed = await mobile.evaluate(() => ({
    expanded: document.getElementById('mobile-toggle-btn')?.getAttribute('aria-expanded'),
    sidebarOpen: document.getElementById('app-sidebar')?.classList.contains('open'),
    overlayVisible: document.getElementById('sidebar-overlay')?.classList.contains('show')
  }));
  assert.deepEqual(closed, { expanded: 'false', sidebarOpen: false, overlayVisible: false },
    'Le bouton du menu doit refermer le panneau mobile et son voile.');
  await mobile.close();

  return { globalSearch: 'ok', mobileNavigation: 'ok', notifications: 'ok' };
}

async function verifyDashboardInvoiceOverflow(browser, baseUrl, fixtures) {
  const invoices = fixtures.dashboard?.dernieres_factures || [];
  if (!invoices.length) {
    return { skipped: true, reason: 'Aucune facture dans le jeu de données.', screenshots: 0 };
  }

  const page = await preparePage(browser, baseUrl, fixtures, false);
  const viewportWidths = [1024, 1440];
  const results = [];

  try {
    for (const width of viewportWidths) {
      await page.setViewport({ width, height: 1000, deviceScaleFactor: 1 });
      await page.goto(baseUrl + '/dashboard.html', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#dernieres-factures-body tr:not(.row-skeleton)', { timeout: 15000 });

      const metrics = await page.evaluate(() => {
        const row = document.querySelector('#dernieres-factures-body tr:not(.row-skeleton)');
        const cells = Array.from(row?.querySelectorAll('td') || []);
        const invoiceCell = cells[0];
        const clientCell = cells[1];

        const measureText = (element) => {
          if (!element) return [];
          const range = document.createRange();
          range.selectNodeContents(element);
          return Array.from(range.getClientRects()).map(rect => ({
            left: rect.left,
            right: rect.right,
            top: rect.top,
            bottom: rect.bottom
          })).filter(rect => rect.right > rect.left && rect.bottom > rect.top);
        };
        const containedInCell = (rects, cell) => {
          if (!cell || !rects.length) return false;
          const bounds = cell.getBoundingClientRect();
          return rects.every(rect =>
            rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1
          );
        };
        const invoiceRects = measureText(invoiceCell);
        const clientRects = measureText(clientCell);
        const textOverlaps = invoiceRects.some(invoiceRect =>
          clientRects.some(clientRect =>
            Math.min(invoiceRect.right, clientRect.right) -
              Math.max(invoiceRect.left, clientRect.left) > 1 &&
            Math.min(invoiceRect.bottom, clientRect.bottom) -
              Math.max(invoiceRect.top, clientRect.top) > 1
          )
        );

        return {
          viewportWidth: window.innerWidth,
          invoiceLength: invoiceCell?.textContent.trim().length || 0,
          invoiceWhiteSpace: invoiceCell ? getComputedStyle(invoiceCell).whiteSpace : '',
          invoiceOverflowWrap: invoiceCell ? getComputedStyle(invoiceCell).overflowWrap : '',
          invoiceTextContained: containedInCell(invoiceRects, invoiceCell),
          clientTextContained: containedInCell(clientRects, clientCell),
          invoiceClientTextOverlaps: textOverlaps,
          invoiceFragments: invoiceRects.length
        };
      });

      assert.ok(metrics.invoiceLength > 0,
        'La première ligne doit contenir un numéro de facture : ' + JSON.stringify(metrics));
      assert.equal(metrics.invoiceWhiteSpace, 'normal',
        'Le numéro de facture doit pouvoir revenir à la ligne à ' + width + ' px : ' + JSON.stringify(metrics));
      assert.equal(metrics.invoiceOverflowWrap, 'anywhere',
        'Une référence sans séparateur doit pouvoir se couper si nécessaire : ' + JSON.stringify(metrics));
      assert.equal(metrics.invoiceTextContained, true,
        'Le numéro de facture doit rester dans sa propre cellule : ' + JSON.stringify(metrics));
      assert.equal(metrics.clientTextContained, true,
        'Le nom du client doit rester dans sa propre cellule : ' + JSON.stringify(metrics));
      assert.equal(metrics.invoiceClientTextOverlaps, false,
        'Le numéro de facture ne doit jamais chevaucher le nom du client : ' + JSON.stringify(metrics));

      if (DATASET === 'worst') {
        assert.ok(metrics.invoiceLength >= 40,
          'Le test doit bien utiliser la référence longue du jeu de données extrêmes.');
        assert.ok(metrics.invoiceFragments > 1,
          'La référence longue doit effectivement revenir sur plusieurs lignes : ' + JSON.stringify(metrics));
      }

      const table = await page.$('.dashboard-table-wrap');
      if (table) {
        await table.screenshot({
          path: path.join(OUTPUT_DIR, 'dashboard-invoice-table-' + width + '-' + DATASET + '.png')
        });
      }
      results.push(metrics);
    }

    return { viewports: results, screenshots: results.length };
  } finally {
    await page.close();
  }
}

async function verifyCompactSidebar(browser, baseUrl, fixtures) {
  const page = await preparePage(browser, baseUrl, fixtures, false);
  await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
  await page.goto(baseUrl + '/dashboard.html', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#dernieres-factures-body tr:not(.row-skeleton)', { timeout: 15000 });

  const expanded = await page.evaluate(() => ({
    collapsed: document.getElementById('app-sidebar')?.classList.contains('is-collapsed'),
    sidebarWidth: Math.round(document.getElementById('app-sidebar')?.getBoundingClientRect().width || 0),
    mainMargin: Math.round(parseFloat(getComputedStyle(document.querySelector('.main-content')).marginLeft) || 0),
    bodyState: document.body.classList.contains('sidebar-collapsed'),
    labelsVisible: [...document.querySelectorAll('.nav-label')].length > 0 &&
      [...document.querySelectorAll('.nav-label')].every(element => getComputedStyle(element).display !== 'none'),
    promoRemoved: !document.querySelector('.sidebar-promo'),
    toggleExpanded: document.getElementById('sidebar-collapse-toggle')?.getAttribute('aria-expanded'),
    headingFont: getComputedStyle(document.querySelector('.page-header h1') || document.querySelector('h1')).fontFamily.replace(/"/g, ''),
    bodyFont: getComputedStyle(document.body).fontFamily.replace(/"/g, ''),
    iconsConsistent: [...document.querySelectorAll('.nav-item svg.icon')].length > 0 &&
      [...document.querySelectorAll('.nav-item svg.icon')].every(icon =>
        icon.getAttribute('viewBox') === '0 0 24 24' &&
        icon.getAttribute('stroke-linecap') === 'round' &&
        icon.getAttribute('stroke-linejoin') === 'round'),
    iconsLegible: [...document.querySelectorAll('.nav-item svg.icon')].every(icon => {
      const style = getComputedStyle(icon);
      return Number.parseFloat(style.width) >= 20 &&
        Number.parseFloat(style.height) >= 20 &&
        Number.parseFloat(style.strokeWidth) >= 1.8;
    }),
    topbarQuickActionsDoNotOverlap: (() => {
      const quick = document.querySelector('.app-topbar-quick-actions')?.getBoundingClientRect();
      const logout = document.querySelector('.app-topbar-logout')?.getBoundingClientRect();
      return Boolean(quick && logout && quick.right <= logout.left + 1);
    })()
  }));
  assert.deepEqual(expanded, {
    collapsed: false,
    sidebarWidth: 248,
    mainMargin: 248,
    bodyState: false,
    labelsVisible: true,
    promoRemoved: true,
    toggleExpanded: 'true',
    headingFont: 'Geist, sans-serif',
    bodyFont: 'Geist, sans-serif',
    iconsConsistent: true,
    iconsLegible: true,
    topbarQuickActionsDoNotOverlap: true
  }, 'Le tableau de bord doit démarrer avec la navigation complète, la typographie et les icônes cohérentes.');

  await page.click('#sidebar-collapse-toggle');
  await new Promise(resolve => setTimeout(resolve, 240));
  const compact = await page.evaluate(() => ({
    collapsed: document.getElementById('app-sidebar')?.classList.contains('is-collapsed'),
    sidebarWidth: Math.round(document.getElementById('app-sidebar')?.getBoundingClientRect().width || 0),
    mainMargin: Math.round(parseFloat(getComputedStyle(document.querySelector('.main-content')).marginLeft) || 0),
    toggleExpanded: document.getElementById('sidebar-collapse-toggle')?.getAttribute('aria-expanded')
  }));
  assert.deepEqual(compact, {
    collapsed: true,
    sidebarWidth: 96,
    mainMargin: 96,
    toggleExpanded: 'false'
  }, 'Le bouton doit réduire la navigation et réaligner la zone de travail.');

  await page.click('#sidebar-collapse-toggle');
  await new Promise(resolve => setTimeout(resolve, 240));
  const expandedAgain = await page.evaluate(() => ({
    collapsed: document.getElementById('app-sidebar')?.classList.contains('is-collapsed'),
    sidebarWidth: Math.round(document.getElementById('app-sidebar')?.getBoundingClientRect().width || 0),
    mainMargin: Math.round(parseFloat(getComputedStyle(document.querySelector('.main-content')).marginLeft) || 0),
    toggleExpanded: document.getElementById('sidebar-collapse-toggle')?.getAttribute('aria-expanded')
  }));
  assert.deepEqual(expandedAgain, {
    collapsed: false,
    sidebarWidth: 248,
    mainMargin: 248,
    toggleExpanded: 'true'
  }, 'Le bouton doit pouvoir restaurer le menu complet et réaligner la zone de travail.');

  await page.click('#sidebar-collapse-toggle');
  await new Promise(resolve => setTimeout(resolve, 240));
  assert.equal(await page.evaluate(() => localStorage.getItem('sf-sidebar-collapsed')), 'true',
    'La préférence compacte doit être mémorisée.');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#dernieres-factures-body tr:not(.row-skeleton)', { timeout: 15000 });
  assert.equal(await page.$eval('#app-sidebar', element => element.classList.contains('is-collapsed')), true,
    'La navigation doit conserver le mode compact après un changement de page.');

  await page.setViewport({ width: 768, height: 1024, deviceScaleFactor: 1 });
  const tablet = await page.evaluate(() => ({
    mobileToggleVisible: getComputedStyle(document.getElementById('mobile-toggle-btn')).display !== 'none',
    desktopToggleHidden: getComputedStyle(document.getElementById('sidebar-collapse-toggle')).display === 'none',
    mainMargin: Math.round(parseFloat(getComputedStyle(document.querySelector('.main-content')).marginLeft) || 0)
  }));
  assert.deepEqual(tablet, {
    mobileToggleVisible: true,
    desktopToggleHidden: true,
    mainMargin: 0
  }, 'Sur tablette, le tiroir mobile prend le relais sans marge desktop.');
  await page.close();
}

function contrastRatio(foreground, background) {
  function luminance(color) {
    let channels;
    const rgb = color.match(/[\d.]+/g);
    if (rgb && rgb.length >= 3) {
      channels = rgb.slice(0, 3).map(Number);
    } else {
      const hex = color.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
      if (!hex) throw new Error('Format de couleur non pris en charge pour le contraste : ' + color);
      const value = hex[1].length === 3
        ? hex[1].split('').map(character => parseInt(character + character, 16))
        : hex[1].match(/.{2}/g).map(channel => parseInt(channel, 16));
      channels = value;
    }
    const linear = channels.map(value => {
      const normalized = value / 255;
      return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  }
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

async function verifyThemeConsistency(browser, baseUrl, fixtures) {
  const groupPage = await preparePage(browser, baseUrl, fixtures, false);
  await groupPage.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
  await groupPage.evaluate(() => {
    const user = JSON.parse(localStorage.getItem('sf_user') || '{}');
    user.plan = 'entreprise';
    localStorage.setItem('sf_user', JSON.stringify(user));
    localStorage.setItem('sf_theme', 'light');
  });
  await groupPage.goto(baseUrl + '/groupe-entreprise.html', { waitUntil: 'domcontentloaded' });
  await groupPage.waitForSelector('#invite-company-form', { timeout: 15000 });
  await groupPage.waitForSelector('body.enterprise-console-shell .enterprise-console-topbar', { timeout: 10000 });

  const readGroupTheme = () => groupPage.evaluate(() => {
    const color = (selector, property) => {
      const element = document.querySelector(selector);
      return element ? getComputedStyle(element).getPropertyValue(property || 'background-color').trim() : null;
    };
    const defaultNav = document.querySelector('#app-sidebar .nav-item:not(.active)');
    const activeNav = document.querySelector('#app-sidebar .nav-item.active');
    return {
      theme: document.documentElement.getAttribute('data-theme'),
      bodyClass: document.body.className,
      sidebarClass: document.getElementById('app-sidebar')?.className || '',
      defaultNavClass: defaultNav?.className || '',
      defaultNavMatches: Boolean(defaultNav?.matches('body.enterprise-console-shell aside#app-sidebar.sidebar nav#app-navigation a.nav-item:not(.active)')),
      enterpriseSidebarTextToken: getComputedStyle(document.body).getPropertyValue('--enterprise-sidebar-text').trim(),
      inkSoftToken: getComputedStyle(document.documentElement).getPropertyValue('--ink-soft').trim(),
      page: color('.main-content.enterprise-console-main'),
      panel: color('.group-panel'),
      dashboardCard: color('.enterprise-dashboard-card'),
      sidebar: color('#app-sidebar.sidebar'),
      sidebarText: activeNav ? getComputedStyle(activeNav).color : null,
      sidebarActiveBackground: activeNav ? getComputedStyle(activeNav).backgroundColor : null,
      sidebarDefaultText: defaultNav ? getComputedStyle(defaultNav).color : null,
      sidebarDefaultLabelText: defaultNav?.querySelector('.nav-label') ? getComputedStyle(defaultNav.querySelector('.nav-label')).color : null,
      heading: color('.enterprise-dashboard-heading h1', 'color'),
      horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth
    };
  });

  await groupPage.evaluate(() => window.SamaTheme.definir('light'));
  const light = await readGroupTheme();
  assert.equal(light.theme, 'light', 'Le centre Entreprise doit respecter le thème clair explicite.');
  assert.equal(light.page, 'rgb(245, 247, 250)', 'Le fond clair Entreprise doit rester gris très léger.');
  assert.equal(light.panel, 'rgb(255, 255, 255)', 'Les panneaux Entreprise doivent rester blancs en thème clair.');
  assert.equal(light.sidebar, 'rgb(255, 255, 255)', 'Le rail Entreprise doit rester blanc en thème clair.');

  await groupPage.screenshot({
    path: path.join(OUTPUT_DIR, 'groupe-entreprise-theme-clair-1440.png'),
    fullPage: true
  });

  await groupPage.evaluate(() => window.SamaTheme.definir('dark'));
  await groupPage.waitForFunction(() =>
    getComputedStyle(document.querySelector('.group-panel')).backgroundColor === 'rgb(26, 27, 46)'
  );
  // Les liens du rail ont une transition de couleur de 160 ms : sans cette attente,
  // le contraste était parfois mesuré sur un état intermédiaire (2,52:1 observé) alors
  // que l'état final est correct. Le seuil exigé reste inchangé.
  await new Promise(resolve => setTimeout(resolve, 400));
  const dark = await readGroupTheme();
  assert.equal(dark.theme, 'dark', 'Le centre Entreprise doit appliquer le thème sombre sans rechargement.');
  assert.equal(dark.page, 'rgb(17, 18, 34)', 'Le fond du centre Entreprise doit suivre l’indigo profond du thème sombre SUNUPILOT.');
  assert.equal(dark.panel, 'rgb(26, 27, 46)', 'Les panneaux ne doivent plus rester blancs en thème sombre.');
  assert.equal(dark.dashboardCard, 'rgb(26, 27, 46)', 'Les cartes de pilotage doivent utiliser la surface sombre.');
  assert.equal(dark.sidebar, 'rgb(22, 22, 56)', 'Le rail latéral doit devenir sombre avec le reste de l’application.');
  assert.equal(dark.horizontalOverflow, false, 'Le thème sombre ne doit pas provoquer de débordement.');
  const headingContrast = contrastRatio(dark.heading, dark.page);
  const sidebarActiveContrast = contrastRatio(dark.sidebarText, dark.sidebarActiveBackground);
  const sidebarDefaultContrast = contrastRatio(dark.sidebarDefaultLabelText, dark.sidebar);
  assert.ok(headingContrast >= 4.5,
    'Le titre Entreprise doit garder un contraste de 4,5:1 en thème sombre. Valeur : ' + headingContrast.toFixed(2));
  assert.ok(sidebarActiveContrast >= 4.5,
    'Le lien actif du menu doit contraster avec son propre fond. Valeur : ' +
    sidebarActiveContrast.toFixed(2) + ' (' + dark.sidebarText + ' sur ' + dark.sidebarActiveBackground + ')');
  assert.ok(sidebarDefaultContrast >= 4.5,
    'Les libellés visibles des liens non actifs doivent contraster avec le rail sombre. Valeur : ' +
    sidebarDefaultContrast.toFixed(2) + ' (' + dark.sidebarDefaultLabelText + ' sur ' + dark.sidebar + '). Diagnostic : ' +
    JSON.stringify({
      bodyClass: dark.bodyClass,
      sidebarClass: dark.sidebarClass,
      defaultNavClass: dark.defaultNavClass,
      defaultNavMatches: dark.defaultNavMatches,
      enterpriseSidebarTextToken: dark.enterpriseSidebarTextToken,
      inkSoftToken: dark.inkSoftToken,
      defaultNavLabel: dark.sidebarDefaultLabelText
    }));
  await groupPage.screenshot({
    path: path.join(OUTPUT_DIR, 'groupe-entreprise-theme-sombre-1440.png'),
    fullPage: true
  });
  await groupPage.close();

  async function verifyChartPage(name, file, canvasSelector) {
    const page = await preparePage(browser, baseUrl, fixtures, false);
    await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
    await page.evaluate(() => localStorage.setItem('sf_theme', 'light'));
    await page.goto(baseUrl + '/' + file, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction((selector) => {
      const canvas = document.querySelector(selector);
      return canvas && canvas.dataset.sfChartType === 'bar' && canvas.dataset.sfChartGridColor;
    }, { timeout: 15000 }, canvasSelector);
    const readColors = () => page.$eval(canvasSelector, canvas => ({
      tick: canvas.dataset.sfChartTickColor,
      grid: canvas.dataset.sfChartGridColor
    }));
    const lightColors = await readColors();
    await page.evaluate(() => window.SamaTheme.definir('dark'));
    await page.waitForFunction((selector, previous) => {
      const canvas = document.querySelector(selector);
      return canvas && canvas.dataset.sfChartGridColor &&
        canvas.dataset.sfChartGridColor !== previous.grid &&
        canvas.dataset.sfChartTickColor !== previous.tick;
    }, { timeout: 10000 }, canvasSelector, lightColors);
    const darkColors = await readColors();
    assert.notEqual(darkColors.grid, lightColors.grid,
      name + ' doit assombrir les lignes de grille avec le thème sombre.');
    assert.notEqual(darkColors.tick, lightColors.tick,
      name + ' doit adapter les libellés du graphique avec le thème sombre.');
    const contrast = contrastRatio(darkColors.tick, 'rgb(26, 27, 46)');
    assert.ok(contrast >= 4.5,
      name + ' : les libellés du graphique doivent rester lisibles en thème sombre. Contraste : ' + contrast.toFixed(2));
    await page.screenshot({
      path: path.join(OUTPUT_DIR, name + '-theme-sombre-1440.png'),
      fullPage: true
    });
    await page.close();
    return { light: lightColors, dark: darkColors, contrastRatio: Number(contrast.toFixed(2)) };
  }

  const finances = await verifyChartPage('finances', 'finances.html', '#chart-finances');
  const reports = await verifyChartPage('rapports', 'rapports.html', '#chart-ventes');

  const assistantPage = await preparePage(browser, baseUrl, fixtures, false);
  await assistantPage.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
  await assistantPage.evaluate(() => localStorage.setItem('sf_theme', 'light'));
  await assistantPage.goto(baseUrl + '/assistant-ia.html', { waitUntil: 'domcontentloaded' });
  await assistantPage.waitForSelector('.ia-shell', { timeout: 15000 });
  await assistantPage.evaluate(() => {
    const host = document.querySelector('.page-assistant-ia');
    const user = document.createElement('div');
    user.className = 'ia-msg user';
    user.innerHTML = '<div class="ia-bubble">Message de test</div>';
    host.appendChild(user);
    const assistant = document.createElement('div');
    assistant.className = 'ia-msg assistant';
    assistant.innerHTML = '<div class="ia-avatar-sm">A</div>';
    host.appendChild(assistant);
  });
  const readAssistantTheme = () => assistantPage.evaluate(() => {
    const userBubble = document.querySelector('.page-assistant-ia .ia-msg.user .ia-bubble');
    const assistantAvatar = document.querySelector('.page-assistant-ia .ia-msg.assistant .ia-avatar-sm');
    const headerAvatar = document.querySelector('.page-assistant-ia .ia-avatar-bot');
    return {
      theme: document.documentElement.getAttribute('data-theme'),
      userText: getComputedStyle(userBubble).color,
      userBackground: getComputedStyle(userBubble).backgroundColor,
      assistantAvatarText: getComputedStyle(assistantAvatar).color,
      assistantAvatarBackground: getComputedStyle(assistantAvatar).backgroundColor,
      headerAvatarText: getComputedStyle(headerAvatar).color,
      headerAvatarBackground: getComputedStyle(headerAvatar).backgroundColor,
      historyBackground: getComputedStyle(document.querySelector('.ia-history')).backgroundColor,
      chatBackground: getComputedStyle(document.querySelector('.ia-chat')).backgroundColor,
      historyHeading: getComputedStyle(document.querySelector('.ia-history-head h3')).color,
      chatHeading: getComputedStyle(document.querySelector('.ia-chat-head .name')).color,
      newButtonText: getComputedStyle(document.querySelector('.ia-new-btn')).color,
      newButtonBackground: getComputedStyle(document.querySelector('.ia-new-btn')).backgroundColor
    };
  });
  const assistantLight = await readAssistantTheme();
  await assistantPage.evaluate(() => window.SamaTheme.definir('dark'));
  const assistantDark = await readAssistantTheme();
  for (const [label, metrics] of [['clair', assistantLight], ['sombre', assistantDark]]) {
    const userContrast = contrastRatio(metrics.userText, metrics.userBackground);
    const avatarContrast = contrastRatio(metrics.assistantAvatarText, metrics.assistantAvatarBackground);
    const headerContrast = contrastRatio(metrics.headerAvatarText, metrics.headerAvatarBackground);
    const historyContrast = contrastRatio(metrics.historyHeading, metrics.historyBackground);
    const chatContrast = contrastRatio(metrics.chatHeading, metrics.chatBackground);
    const newButtonContrast = contrastRatio(metrics.newButtonText, metrics.newButtonBackground);
    assert.ok(historyContrast >= 4.5,
      'Le titre de l’historique doit rester lisible en thème ' + label + '. Contraste : ' + historyContrast.toFixed(2));
    assert.ok(chatContrast >= 4.5,
      'Le titre du chat doit rester lisible en thème ' + label + '. Contraste : ' + chatContrast.toFixed(2));
    assert.ok(newButtonContrast >= 4.5,
      'Le bouton de nouvelle conversation doit rester lisible en thème ' + label + '. Contraste : ' + newButtonContrast.toFixed(2));
    if (label === 'sombre') {
      assert.notEqual(metrics.historyBackground, 'rgb(255, 255, 255)',
        'Le panneau Historique ne doit pas rester blanc en thème sombre.');
      assert.notEqual(metrics.chatBackground, 'rgb(255, 255, 255)',
        'Le panneau de conversation ne doit pas rester blanc en thème sombre.');
    }
    assert.ok(userContrast >= 4.5,
      'La bulle utilisateur de l’Assistant doit rester lisible en thème ' + label + '. Contraste : ' + userContrast.toFixed(2));
    assert.ok(avatarContrast >= 4.5,
      'L’avatar de réponse doit rester lisible en thème ' + label + '. Contraste : ' + avatarContrast.toFixed(2));
    assert.ok(headerContrast >= 4.5,
      'L’avatar d’en-tête doit rester lisible en thème ' + label + '. Contraste : ' + headerContrast.toFixed(2));
  }
  await assistantPage.screenshot({
    path: path.join(OUTPUT_DIR, 'assistant-ia-theme-sombre-1440.png'),
    fullPage: true
  });
  await assistantPage.close();

  const settingsPage = await preparePage(browser, baseUrl, fixtures, false);
  await settingsPage.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
  await settingsPage.evaluate(() => localStorage.setItem('sf_theme', 'light'));
  await settingsPage.goto(baseUrl + '/parametres.html?view=documents', { waitUntil: 'domcontentloaded' });
  await settingsPage.waitForSelector('[data-open-template-preview="nova"]', { timeout: 15000 });
  await settingsPage.click('[data-open-template-preview="nova"]');
  await settingsPage.waitForFunction(() =>
    getComputedStyle(document.getElementById('invoice-template-preview-modal')).display !== 'none'
  );
  const readPreviewTheme = () => settingsPage.evaluate(() => ({
    stage: getComputedStyle(document.getElementById('invoice-template-preview-stage')).backgroundColor,
    dialog: getComputedStyle(document.querySelector('.invoice-template-preview-dialog')).backgroundColor,
    paper: getComputedStyle(document.querySelector('.invoice-template-preview-full-page')).backgroundColor
  }));
  const readGoldBadgeColors = () => settingsPage.evaluate(() => {
    const probe = document.createElement('span');
    probe.className = 'plan-soon-badge';
    probe.textContent = 'Bientôt';
    document.body.appendChild(probe);
    const soon = getComputedStyle(probe);
    const proBadge = document.querySelector('.invoice-template-tier.tier-pro');
    const pro = proBadge ? getComputedStyle(proBadge) : null;
    const enterpriseBadge = document.querySelector('.invoice-template-tier.tier-enterprise');
    const enterprise = enterpriseBadge ? getComputedStyle(enterpriseBadge) : null;
    if (!enterprise) throw new Error('Le badge Entreprise doit être présent dans la galerie des modèles.');
    const result = {
      soonText: soon.color,
      soonBackground: soon.backgroundColor,
      proText: pro ? pro.color : null,
      proBackground: pro ? pro.backgroundColor : null,
      enterpriseText: enterprise.color,
      enterpriseBackground: enterprise.backgroundColor
    };
    probe.remove();
    return result;
  });
  const previewLight = await readPreviewTheme();
  const goldBadgeColorsLight = await readGoldBadgeColors();
  await settingsPage.evaluate(() => window.SamaTheme.definir('dark'));
  const previewDark = await readPreviewTheme();
  const goldBadgeColorsDark = await readGoldBadgeColors();
  const soonBadgeLightContrast = contrastRatio(goldBadgeColorsLight.soonText, goldBadgeColorsLight.soonBackground);
  const proBadgeLightContrast = contrastRatio(goldBadgeColorsLight.proText, goldBadgeColorsLight.proBackground);
  const enterpriseBadgeLightContrast = contrastRatio(goldBadgeColorsLight.enterpriseText, goldBadgeColorsLight.enterpriseBackground);
  const soonBadgeDarkContrast = contrastRatio(goldBadgeColorsDark.soonText, goldBadgeColorsDark.soonBackground);
  const proBadgeDarkContrast = contrastRatio(goldBadgeColorsDark.proText, goldBadgeColorsDark.proBackground);
  const enterpriseBadgeDarkContrast = contrastRatio(goldBadgeColorsDark.enterpriseText, goldBadgeColorsDark.enterpriseBackground);
  await settingsPage.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  await settingsPage.evaluate(() => window.SamaTheme.definir('auto'));
  const goldBadgeColorsSystemDark = await readGoldBadgeColors();
  const enterpriseBadgeSystemDarkContrast = contrastRatio(
    goldBadgeColorsSystemDark.enterpriseText,
    goldBadgeColorsSystemDark.enterpriseBackground
  );
  for (const [label, contrast] of [
    ['Disponibilité clair', soonBadgeLightContrast],
    ['Modèle Pro clair', proBadgeLightContrast],
    ['Modèle Entreprise clair', enterpriseBadgeLightContrast],
    ['Disponibilité sombre', soonBadgeDarkContrast],
    ['Modèle Pro sombre', proBadgeDarkContrast],
    ['Modèle Entreprise sombre', enterpriseBadgeDarkContrast],
    ['Modèle Entreprise système sombre', enterpriseBadgeSystemDarkContrast]
  ]) {
    assert.ok(contrast >= 4.5,
      label + ' doit conserver un contraste de 4,5:1. Valeur : ' + contrast.toFixed(2));
  }
  assert.notEqual(previewDark.stage, previewLight.stage,
    'La scène de prévisualisation doit suivre le thème sombre.');
  assert.notEqual(previewDark.stage, 'rgb(233, 237, 242)',
    'La scène de prévisualisation ne doit pas conserver son ancien fond gris clair en thème sombre.');
  assert.equal(previewDark.dialog, 'rgb(26, 27, 46)',
    'La fenêtre d’aperçu doit suivre le thème sombre.');
  assert.equal(previewDark.paper, 'rgb(255, 255, 255)',
    'La feuille A4 doit rester blanche pour refléter le rendu imprimé.');
  await settingsPage.screenshot({
    path: path.join(OUTPUT_DIR, 'parametres-apercu-mode-sombre-1440.png'),
    fullPage: true
  });
  await settingsPage.close();

  return {
    enterprise: {
      light, dark, headingContrast: Number(headingContrast.toFixed(2)),
      sidebarActiveContrast: Number(sidebarActiveContrast.toFixed(2)),
      sidebarDefaultContrast: Number(sidebarDefaultContrast.toFixed(2))
    },
    charts: { finances, reports },
    settingsPreview: { light: previewLight, dark: previewDark },
    goldBadges: {
      light: {
        colors: goldBadgeColorsLight,
        soonContrast: Number(soonBadgeLightContrast.toFixed(2)),
        proContrast: Number(proBadgeLightContrast.toFixed(2)),
        enterpriseContrast: Number(enterpriseBadgeLightContrast.toFixed(2))
      },
      dark: {
        colors: goldBadgeColorsDark,
        soonContrast: Number(soonBadgeDarkContrast.toFixed(2)),
        proContrast: Number(proBadgeDarkContrast.toFixed(2)),
        enterpriseContrast: Number(enterpriseBadgeDarkContrast.toFixed(2))
      },
      systemDark: {
        colors: goldBadgeColorsSystemDark,
        enterpriseContrast: Number(enterpriseBadgeSystemDarkContrast.toFixed(2))
      }
    },
    screenshots: 6
  };
}

async function verifyThemeAndZoom(browser, baseUrl, fixtures) {
  const darkPage = await preparePage(browser, baseUrl, fixtures, false);
  await darkPage.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
  await darkPage.evaluate(() => localStorage.setItem('sf_theme', 'dark'));
  await darkPage.goto(baseUrl + '/dashboard.html', { waitUntil: 'domcontentloaded' });
  await darkPage.waitForSelector('#dernieres-factures-body tr:not(.row-skeleton)', { timeout: 15000 });
  await darkPage.waitForFunction(() =>
    document.getElementById('chart-repartition')?.dataset.sfChartType === 'doughnut'
  );
  const expectedSalesTotal = (fixtures.dashboard.repartition_ventes || [])
    .reduce((sum, row) => sum + Number(row.total_ttc || 0), 0);
  const salesMetrics = await darkPage.evaluate(() => {
    const value = document.getElementById('sales-total');
    const canvas = document.getElementById('chart-repartition');
    const valueRect = value?.getBoundingClientRect();
    const canvasRect = canvas?.getBoundingClientRect();
    return {
      display: value?.textContent?.trim() || '',
      valueWidth: valueRect ? valueRect.width : 0,
      canvasWidth: canvasRect ? canvasRect.width : 0,
      accessibleLabel: canvas?.getAttribute('aria-label') || '',
      sampleFormats: [0, 42, 9999, 10000, 2999997].map(window.formatDashboardCount)
    };
  });
  const expectedCompactTotal = new Intl.NumberFormat('fr-FR', {
    notation: 'compact',
    maximumFractionDigits: 1
  }).format(expectedSalesTotal);
  assert.equal(salesMetrics.display, expectedCompactTotal,
    'Le montant TTC central doit rester compact, même pour des volumes élevés.');
  assert.ok(salesMetrics.valueWidth > 0 &&
    salesMetrics.valueWidth <= salesMetrics.canvasWidth * 0.69,
  'Le montant compact doit tenir dans l’ouverture du graphique : ' + JSON.stringify(salesMetrics));
  assert.ok(salesMetrics.accessibleLabel.includes('Répartition des ventes') &&
    salesMetrics.accessibleLabel.includes('Produits') &&
    salesMetrics.accessibleLabel.includes('Services') &&
    salesMetrics.accessibleLabel.includes('Non classés') &&
    salesMetrics.accessibleLabel.includes('Montant total TTC'),
  'Le libellé accessible doit décrire la répartition des trois types de catalogue.');
  assert.deepEqual(salesMetrics.sampleFormats, [
    '0', '42', '9 999', '10 k', '3 M'
  ], 'Le formateur de volumes doit préserver les petits nombres et compacter les grands volumes en français.');
  await darkPage.screenshot({
    path: path.join(OUTPUT_DIR, 'dashboard-repartition-ventes-1440.png'),
    fullPage: true
  });
  const darkMetrics = await darkPage.evaluate(() => ({
    theme: document.documentElement.getAttribute('data-theme'),
    background: getComputedStyle(document.querySelector('.main-content')).backgroundColor,
    card: getComputedStyle(document.querySelector('.dashboard-panel')).backgroundColor,
    text: getComputedStyle(document.querySelector('.dashboard-welcome h1')).color,
    sidebar: getComputedStyle(document.getElementById('app-sidebar')).backgroundColor,
    sidebarNav: getComputedStyle(document.querySelector('#app-sidebar .sidebar-nav')).backgroundColor,
    sidebarLabel: getComputedStyle(document.querySelector('#app-sidebar .nav-item:not(.active) .nav-label')).color,
    horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth
  }));
  const readDashboardChartColors = () => darkPage.$eval('#chart-evolution', canvas => ({
    tick: canvas.dataset.sfChartTickColor,
    grid: canvas.dataset.sfChartGridColor
  }));
  const darkChartColors = await readDashboardChartColors();
  await darkPage.evaluate(() => window.SamaTheme.definir('light'));
  await darkPage.waitForFunction(previous => {
    const canvas = document.getElementById('chart-evolution');
    return canvas && canvas.dataset.sfChartTickColor !== previous.tick &&
      canvas.dataset.sfChartGridColor !== previous.grid;
  }, { timeout: 10000 }, darkChartColors);
  const lightChartColors = await readDashboardChartColors();
  await darkPage.evaluate(() => window.SamaTheme.definir('dark'));
  await darkPage.waitForFunction(previous => {
    const canvas = document.getElementById('chart-evolution');
    return canvas && canvas.dataset.sfChartTickColor !== previous.tick &&
      canvas.dataset.sfChartGridColor !== previous.grid;
  }, { timeout: 10000 }, lightChartColors);
  const refreshedDarkChartColors = await readDashboardChartColors();
  assert.notEqual(lightChartColors.tick, darkChartColors.tick,
    'Les axes du tableau de bord doivent suivre le thème clair.');
  assert.notEqual(refreshedDarkChartColors.tick, lightChartColors.tick,
    'Les axes du tableau de bord doivent revenir au thème sombre sans rechargement.');

  assert.equal(darkMetrics.theme, 'dark', 'Le thème sombre doit être appliqué avant le rendu du tableau de bord.');
  assert.notEqual(darkMetrics.card, 'rgb(255, 255, 255)', 'Les cartes ne doivent pas rester blanches en thème sombre.');
  assert.equal(darkMetrics.background, 'rgb(17, 18, 34)', 'Le thème sombre doit reprendre le fond indigo profond de l’identité SUNUPILOT.');
  assert.equal(darkMetrics.card, 'rgb(26, 27, 46)', 'Les cartes sombres doivent utiliser la teinte papier profonde.');
  assert.equal(darkMetrics.sidebar, 'rgb(22, 22, 56)', 'Le rail compact ne doit pas rester blanc en thème sombre.');
  assert.equal(darkMetrics.sidebarNav, 'rgb(22, 22, 56)', 'La navigation compacte doit adopter le fond du rail sombre.');
  const sidebarContrast = contrastRatio(darkMetrics.sidebarLabel, darkMetrics.sidebar);
  assert.ok(sidebarContrast >= 4.5,
    'Les libellés du rail compact doivent garder un contraste de 4,5:1. Valeur : ' + sidebarContrast.toFixed(2));
  assert.equal(darkMetrics.horizontalOverflow, false, 'Le thème sombre ne doit pas créer de débordement.');
  const darkContrast = contrastRatio(darkMetrics.text, darkMetrics.background);
  assert.ok(darkContrast >= 4.5, 'Le contraste du titre doit atteindre 4,5:1 en thème sombre. Valeur : ' + darkContrast.toFixed(2));
  await darkPage.screenshot({ path: path.join(OUTPUT_DIR, 'dashboard-theme-sombre-1440.png'), fullPage: true });
  await darkPage.close();

  // 200 % est simulé par la largeur CSS effective d'un écran 1440 px avec un zoom navigateur
  // à 200 % : la page ne dispose alors que d'environ 720 pixels CSS.
  const zoomPage = await preparePage(browser, baseUrl, fixtures, false);
  await zoomPage.setViewport({ width: 720, height: 900, deviceScaleFactor: 1 });
  await zoomPage.goto(baseUrl + '/dashboard.html', { waitUntil: 'domcontentloaded' });
  await zoomPage.waitForSelector('#dernieres-factures-body tr:not(.row-skeleton)', { timeout: 15000 });
  const zoomMetrics = await zoomPage.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
    kpis: document.querySelectorAll('.dashboard-kpi').length,
    menuToggleVisible: getComputedStyle(document.getElementById('mobile-toggle-btn')).display !== 'none'
  }));
  assert.equal(zoomMetrics.viewport, 720, 'La largeur CSS simulée pour le zoom 200 % doit être de 720 px.');
  assert.ok(zoomMetrics.document <= zoomMetrics.viewport + 1 && zoomMetrics.body <= zoomMetrics.viewport + 1,
    'Le tableau de bord doit rester dans la largeur utile au zoom 200 % : ' + JSON.stringify(zoomMetrics));
  assert.equal(zoomMetrics.kpis, 4, 'Les quatre indicateurs doivent rester présents au zoom 200 %.');
  assert.equal(zoomMetrics.menuToggleVisible, true, 'La navigation mobile doit rester accessible au zoom 200 %.');
  await zoomPage.screenshot({ path: path.join(OUTPUT_DIR, 'dashboard-zoom-200-effectif-720.png'), fullPage: true });
  await zoomPage.close();

  return {
    darkTheme: {
      ...darkMetrics,
      contrastRatio: Number(darkContrast.toFixed(2)),
      sidebarContrast: Number(sidebarContrast.toFixed(2))
    },
    dashboardChartThemes: { dark: darkChartColors, light: lightChartColors, refreshedDark: refreshedDarkChartColors },
    zoom200EffectiveViewport: zoomMetrics
  };
}


async function verifyBusinessPagesDarkTheme(browser, baseUrl, fixtures) {
  const results = [];
  const pages = PAGES.filter(pageDefinition => !pageDefinition.public && !pageDefinition.standaloneDocument);

  for (const pageDefinition of pages) {
    const page = await preparePage(browser, baseUrl, fixtures, false);
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));

    try {
      await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
      if (pageDefinition.plan) {
        await page.evaluate(plan => {
          const user = JSON.parse(localStorage.getItem('sf_user') || '{}');
          user.plan = plan;
          localStorage.setItem('sf_user', JSON.stringify(user));
        }, pageDefinition.plan);
      }
      await page.evaluate(() => localStorage.setItem('sf_theme', 'dark'));
      await page.goto(baseUrl + '/' + pageDefinition.file, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector(pageDefinition.ready, { timeout: 15000 });
      if (pageDefinition.charts?.length) {
        await page.waitForFunction(chartIds => chartIds.every(id => {
          const canvas = document.getElementById(id);
          return canvas?.dataset.sfChartType && canvas.dataset.sfChartAnimation === 'disabled';
        }), { timeout: 15000 }, pageDefinition.charts);
      }
      await page.waitForFunction(() =>
        document.documentElement.getAttribute('data-theme') === 'dark'
      , { timeout: 10000 });
      await page.evaluate(() => document.fonts && document.fonts.ready);
      await new Promise(resolve => setTimeout(resolve, 100));

      const metrics = await page.evaluate(() => {
        const root = document.documentElement;
        const body = document.body;
        const rootStyle = getComputedStyle(root);
        const bodyStyle = getComputedStyle(body);
        const main = document.querySelector('main.workspace-page, main#main-content, main') || body;
        const bodyBackground = bodyStyle.backgroundColor;
        const rootBackground = rootStyle.backgroundColor;
        const parseColor = value => {
          const match = String(value || '').match(/rgba?\(([^)]+)\)/i);
          if (!match) return null;
          const channels = match[1].split(',').map(part => Number.parseFloat(part.trim()));
          if (channels.length < 3 || channels.some(channel => !Number.isFinite(channel))) return null;
          return {
            r: channels[0] / 255,
            g: channels[1] / 255,
            b: channels[2] / 255,
            a: channels.length > 3 ? channels[3] : 1
          };
        };
        const luminance = color => {
          if (!color || color.a < 0.95) return null;
          const linear = value => value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
          return 0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b);
        };
        const bodyLuminance = luminance(parseColor(bodyBackground));
        const surfaceRoot = main;
        const allElements = Array.from(surfaceRoot.querySelectorAll('*'));
        const lightCandidates = allElements.filter(element => {
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          if (style.display === 'none' || style.visibility === 'hidden' ||
              Number.parseFloat(style.opacity) === 0 || rect.width * rect.height < 12000) return false;
          if (style.backgroundImage && style.backgroundImage !== 'none') return false;
          if (element.closest('.invoice-doc, .logo-live-preview .lp-mock')) return false;
          const selector = element.tagName.toLowerCase() +
            (element.id ? '#' + element.id : '') +
            (typeof element.className === 'string' && element.className.trim()
              ? '.' + element.className.trim().split(/\s+/).slice(0, 3).join('.')
              : '');
          if (/(invoice-doc|invoice-template-preview|logo|brand|avatar|icon|sidebar|app-topbar|badge|pill|btn|button|input|select|textarea|img|svg|canvas|modal|dialog|tooltip|toast|notification|skeleton)/i.test(selector)) return false;
          const color = parseColor(style.backgroundColor);
          const lightness = luminance(color);
          return lightness !== null && lightness >= 0.88;
        });
        const candidateSet = new Set(lightCandidates);
        const largeLightSurfaces = lightCandidates.filter(element => {
          let parent = element.parentElement;
          while (parent && parent !== surfaceRoot) {
            if (candidateSet.has(parent)) return false;
            parent = parent.parentElement;
          }
          return true;
        }).slice(0, 20).map(element => {
          const rect = element.getBoundingClientRect();
          return {
            selector: element.tagName.toLowerCase() +
              (element.id ? '#' + element.id : '') +
              (typeof element.className === 'string' && element.className.trim()
                ? '.' + element.className.trim().split(/\s+/).slice(0, 3).join('.')
                : ''),
            background: getComputedStyle(element).backgroundColor,
            width: Math.round(rect.width),
            height: Math.round(rect.height)
          };
        });

        const logoMock = document.querySelector('.logo-live-preview .lp-mock');
        const readLogoPreviewColor = selector => {
          const element = logoMock?.querySelector(selector);
          return element ? getComputedStyle(element).color : null;
        };
        const logoPreview = logoMock ? {
          background: getComputedStyle(logoMock).backgroundColor,
          companyNameColor: readLogoPreviewColor('.lp-company-name'),
          companySubColor: readLogoPreviewColor('.lp-company-sub'),
          totalColor: readLogoPreviewColor('.lp-mock-total')
        } : null;
        return {
          theme: root.getAttribute('data-theme'),
          colorScheme: rootStyle.colorScheme,
          creamToken: rootStyle.getPropertyValue('--cream').trim(),
          bodyBackground,
          rootBackground,
          bodyLuminance: bodyLuminance === null ? null : Number(bodyLuminance.toFixed(3)),
          mainBackground: getComputedStyle(main).backgroundColor,
          horizontalOverflow: root.scrollWidth > window.innerWidth,
          logoPreview,
          largeLightSurfaces
        };
      });

      const screenshot = 'theme-sombre-' + pageDefinition.name + '-1440.png';
      await page.screenshot({
        path: path.join(OUTPUT_DIR, screenshot),
        fullPage: true
      });

      assert.equal(metrics.theme, 'dark',
        pageDefinition.name + ' doit appliquer le thème sombre sur toute la page.');
      assert.equal(metrics.colorScheme, 'dark',
        pageDefinition.name + ' doit déclarer color-scheme: light.');
      assert.ok(metrics.bodyLuminance !== null && metrics.bodyLuminance < 0.55,
        pageDefinition.name + ' conserve un fond de page trop clair en thème sombre : ' +
        JSON.stringify({ bodyBackground: metrics.bodyBackground, creamToken: metrics.creamToken }));
      assert.equal(metrics.horizontalOverflow, false,
        pageDefinition.name + ' ne doit pas déborder horizontalement en thème sombre.');
      let logoPreviewContrasts = null;
      if (metrics.logoPreview) {
        assert.equal(metrics.logoPreview.background, 'rgb(255, 255, 255)',
          'Le mini-aperçu de facture doit conserver son papier blanc.');
        logoPreviewContrasts = {
          companyName: contrastRatio(metrics.logoPreview.companyNameColor, metrics.logoPreview.background),
          companySub: contrastRatio(metrics.logoPreview.companySubColor, metrics.logoPreview.background),
          total: contrastRatio(metrics.logoPreview.totalColor, metrics.logoPreview.background)
        };
        for (const [label, contrast] of Object.entries(logoPreviewContrasts)) {
          assert.ok(contrast >= 4.5,
            'Le texte ' + label + ' du mini-aperçu facture doit garder un contraste de 4,5:1 en thème sombre. Valeur : ' + contrast.toFixed(2));
        }
      }
      assert.deepEqual(pageErrors, [],
        pageDefinition.name + ' a généré des erreurs JavaScript en thème sombre : ' + pageErrors.join(' | '));

      results.push({ page: pageDefinition.name, screenshot, ...metrics, logoPreviewContrasts });
    } finally {
      await page.close();
    }
  }

  return {
    pageCount: results.length,
    screenshots: results.length,
    pages: results
  };
}


async function verifyBusinessPagesLightThemeDesktop(browser, baseUrl, fixtures) {
  const results = [];
  const pages = PAGES.filter(pageDefinition => !pageDefinition.public && !pageDefinition.standaloneDocument);

  for (const pageDefinition of pages) {
    const page = await preparePage(browser, baseUrl, fixtures, false);
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));

    try {
      await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
      if (pageDefinition.plan) {
        await page.evaluate(plan => {
          const user = JSON.parse(localStorage.getItem('sf_user') || '{}');
          user.plan = plan;
          localStorage.setItem('sf_user', JSON.stringify(user));
        }, pageDefinition.plan);
      }
      await page.evaluate(() => localStorage.setItem('sf_theme', 'light'));
      await page.goto(baseUrl + '/' + pageDefinition.file, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector(pageDefinition.ready, { timeout: 15000 });
      if (pageDefinition.charts?.length) {
        await page.waitForFunction(chartIds => chartIds.every(id => {
          const canvas = document.getElementById(id);
          return canvas?.dataset.sfChartType && canvas.dataset.sfChartAnimation === 'disabled';
        }), { timeout: 15000 }, pageDefinition.charts);
      }
      await page.waitForFunction(() =>
        document.documentElement.getAttribute('data-theme') === 'light'
      , { timeout: 10000 });
      await page.evaluate(() => document.fonts && document.fonts.ready);
      await new Promise(resolve => setTimeout(resolve, 100));

      const metrics = await page.evaluate(() => {
        const root = document.documentElement;
        const body = document.body;
        const rootStyle = getComputedStyle(root);
        const bodyStyle = getComputedStyle(body);
        const main = document.querySelector('main.workspace-page, main#main-content, main') || body;
        const bodyBackground = bodyStyle.backgroundColor;
        const rootBackground = rootStyle.backgroundColor;
        const parseColor = value => {
          const match = String(value || '').match(/rgba?\(([^)]+)\)/i);
          if (!match) return null;
          const channels = match[1].split(',').map(part => Number.parseFloat(part.trim()));
          if (channels.length < 3 || channels.some(channel => !Number.isFinite(channel))) return null;
          return {
            r: channels[0] / 255,
            g: channels[1] / 255,
            b: channels[2] / 255,
            a: channels.length > 3 ? channels[3] : 1
          };
        };
        const luminance = color => {
          if (!color || color.a < 0.95) return null;
          const linear = value => value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
          return 0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b);
        };
        const bodyLuminance = luminance(parseColor(bodyBackground));
        const logoMock = document.querySelector('.logo-live-preview .lp-mock');
        const readLogoPreviewColor = selector => {
          const element = logoMock?.querySelector(selector);
          return element ? getComputedStyle(element).color : null;
        };
        const logoPreview = logoMock ? {
          background: getComputedStyle(logoMock).backgroundColor,
          companyNameColor: readLogoPreviewColor('.lp-company-name'),
          companySubColor: readLogoPreviewColor('.lp-company-sub'),
          totalColor: readLogoPreviewColor('.lp-mock-total')
        } : null;
        return {
          theme: root.getAttribute('data-theme'),
          colorScheme: rootStyle.colorScheme,
          creamToken: rootStyle.getPropertyValue('--cream').trim(),
          bodyBackground,
          rootBackground,
          bodyLuminance: bodyLuminance === null ? null : Number(bodyLuminance.toFixed(3)),
          mainBackground: getComputedStyle(main).backgroundColor,
          horizontalOverflow: root.scrollWidth > window.innerWidth,
          logoPreview,
        };
      });

      const screenshot = 'theme-clair-' + pageDefinition.name + '-1440.png';
      await page.screenshot({
        path: path.join(OUTPUT_DIR, screenshot),
        fullPage: true
      });

      assert.equal(metrics.theme, 'light',
        pageDefinition.name + ' doit appliquer le thème clair sur toute la page.');
      assert.equal(metrics.colorScheme, 'light',
        pageDefinition.name + ' doit déclarer color-scheme: dark.');
      assert.ok(metrics.bodyLuminance !== null && metrics.bodyLuminance > 0.55,
        pageDefinition.name + ' conserve un fond de page trop clair en thème clair : ' +
        JSON.stringify({ bodyBackground: metrics.bodyBackground, creamToken: metrics.creamToken }));
      assert.equal(metrics.horizontalOverflow, false,
        pageDefinition.name + ' ne doit pas déborder horizontalement en thème clair.');
      let logoPreviewContrasts = null;
      if (metrics.logoPreview) {
        assert.equal(metrics.logoPreview.background, 'rgb(255, 255, 255)',
          'Le mini-aperçu de facture doit conserver son papier blanc.');
        logoPreviewContrasts = {
          companyName: contrastRatio(metrics.logoPreview.companyNameColor, metrics.logoPreview.background),
          companySub: contrastRatio(metrics.logoPreview.companySubColor, metrics.logoPreview.background),
          total: contrastRatio(metrics.logoPreview.totalColor, metrics.logoPreview.background)
        };
        for (const [label, contrast] of Object.entries(logoPreviewContrasts)) {
          assert.ok(contrast >= 4.5,
            'Le texte ' + label + ' du mini-aperçu facture doit garder un contraste de 4,5:1 en thème clair. Valeur : ' + contrast.toFixed(2));
        }
      }
      assert.deepEqual(pageErrors, [],
        pageDefinition.name + ' a généré des erreurs JavaScript en thème clair : ' + pageErrors.join(' | '));

      results.push({ page: pageDefinition.name, screenshot, ...metrics, logoPreviewContrasts });
    } finally {
      await page.close();
    }
  }

  return {
    pageCount: results.length,
    screenshots: results.length,
    pages: results
  };
}



async function verifyBusinessPagesDarkThemeMobile(browser, baseUrl, fixtures) {
  const results = [];
  const pages = PAGES.filter(pageDefinition => !pageDefinition.public && !pageDefinition.standaloneDocument);
  const viewports = [
    { name: 'mobile-320', width: 320, height: 812 },
    { name: 'mobile-390', width: 390, height: 844 }
  ];

  for (const pageDefinition of pages) {
    const page = await preparePage(browser, baseUrl, fixtures, false);
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));

    try {
      await page.setViewport({ width: viewports[0].width, height: viewports[0].height, deviceScaleFactor: 1 });
      if (pageDefinition.plan) {
        await page.evaluate(plan => {
          const user = JSON.parse(localStorage.getItem('sf_user') || '{}');
          user.plan = plan;
          localStorage.setItem('sf_user', JSON.stringify(user));
        }, pageDefinition.plan);
      }
      await page.evaluate(() => localStorage.setItem('sf_theme', 'dark'));
      await page.goto(baseUrl + '/' + pageDefinition.file, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector(pageDefinition.ready, { timeout: 15000 });
      if (pageDefinition.charts?.length) {
        await page.waitForFunction(chartIds => chartIds.every(id => {
          const canvas = document.getElementById(id);
          return canvas?.dataset.sfChartType && canvas.dataset.sfChartAnimation === 'disabled';
        }), { timeout: 15000 }, pageDefinition.charts);
      }
      await page.waitForFunction(() =>
        document.documentElement.getAttribute('data-theme') === 'dark'
      , { timeout: 10000 });
      await page.evaluate(() => document.fonts && document.fonts.ready);

      for (const viewport of viewports) {
        await page.setViewport({ width: viewport.width, height: viewport.height, deviceScaleFactor: 1 });
        await new Promise(resolve => setTimeout(resolve, 80));
        const metrics = await page.evaluate(() => {
          const root = document.documentElement;
          const body = document.body;
          const rootStyle = getComputedStyle(root);
          const bodyStyle = getComputedStyle(body);
          const main = document.querySelector('main.workspace-page, main#main-content, main') || body;
          const parseColor = value => {
            const match = String(value || '').match(/rgba?\(([^)]+)\)/i);
            if (!match) return null;
            const channels = match[1].split(',').map(part => Number.parseFloat(part.trim()));
            if (channels.length < 3 || channels.some(channel => !Number.isFinite(channel))) return null;
            return { r: channels[0] / 255, g: channels[1] / 255, b: channels[2] / 255 };
          };
          const luminance = color => {
            if (!color) return null;
            const linear = value => value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
            return 0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b);
          };
          const bodyBackground = bodyStyle.backgroundColor;
          const bodyLuminance = luminance(parseColor(bodyBackground));
          const mainRect = main.getBoundingClientRect();
          // Les pages du centre entreprise utilisent le bouton du topbar dédié,
          // tandis que les autres pages utilisent celui intégré à la sidebar.
          const navToggle = document.querySelector('.enterprise-console-menu-toggle') ||
            document.getElementById('mobile-toggle-btn');
          const navToggleStyle = navToggle ? getComputedStyle(navToggle) : null;
          const navToggleRect = navToggle ? navToggle.getBoundingClientRect() : null;
          const navToggleLabel = navToggle?.getAttribute('aria-label')?.trim() || '';
          const navToggleControls = navToggle?.getAttribute('aria-controls') || '';
          return {
            viewport: window.innerWidth,
            documentWidth: root.scrollWidth,
            bodyWidth: body.scrollWidth,
            theme: root.getAttribute('data-theme'),
            colorScheme: rootStyle.colorScheme,
            bodyBackground,
            bodyLuminance: bodyLuminance === null ? null : Number(bodyLuminance.toFixed(3)),
            mainBackground: getComputedStyle(main).backgroundColor,
            mainLeft: Math.round(mainRect.left),
            mainRight: Math.round(mainRect.right),
            mobileToggleExists: Boolean(navToggle),
            mobileToggleVisible: Boolean(navToggle && navToggleStyle && navToggleRect &&
              navToggleStyle.display !== 'none' && navToggleStyle.visibility !== 'hidden' &&
              Number(navToggleStyle.opacity) > 0 && navToggleRect.width >= 32 && navToggleRect.height >= 32),
            mobileToggleAccessible: Boolean(navToggle && navToggle.tagName === 'BUTTON' &&
              navToggleLabel && navToggleControls === 'app-navigation' &&
              document.getElementById(navToggleControls)),
            adminReturnLinkVisible: (() => {
              const link = document.querySelector('.admin-exit-link');
              if (!link) return false;
              const style = getComputedStyle(link);
              const rect = link.getBoundingClientRect();
              return style.display !== 'none' && style.visibility !== 'hidden' &&
                Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0 &&
                rect.right > 0 && rect.left < window.innerWidth &&
                rect.bottom > 0 && rect.top < window.innerHeight &&
                link.getAttribute('href') === 'dashboard.html' &&
                (link.textContent || '').trim().length > 0;
            })()
};
        });

        assert.equal(metrics.viewport, viewport.width,
          pageDefinition.name + ' : le viewport mobile doit être appliqué.');
        assert.equal(metrics.theme, 'dark',
          pageDefinition.name + ' doit conserver le thème sombre à ' + viewport.width + 'px.');
        assert.equal(metrics.colorScheme, 'dark',
          pageDefinition.name + ' doit conserver color-scheme: dark à ' + viewport.width + 'px.');
        assert.ok(metrics.bodyLuminance !== null && metrics.bodyLuminance < 0.55,
          pageDefinition.name + ' conserve un fond trop clair à ' + viewport.width + 'px : ' +
          JSON.stringify(metrics));
        assert.ok(metrics.documentWidth <= viewport.width + 1 && metrics.bodyWidth <= viewport.width + 1,
          pageDefinition.name + ' déborde horizontalement en thème sombre à ' + viewport.width + 'px : ' +
          JSON.stringify(metrics));
        assert.ok(metrics.mainLeft >= -1 && metrics.mainRight <= viewport.width + 1,
          pageDefinition.name + ' : la zone métier doit rester dans le viewport à ' + viewport.width + 'px : ' +
          JSON.stringify(metrics));
        if (pageDefinition.noWorkspaceShell) {
          assert.equal(metrics.adminReturnLinkVisible, true,
            pageDefinition.name + ' doit conserver un lien de retour accessible vers l’application sur mobile.');
        } else {
          assert.equal(metrics.mobileToggleExists, true,
            pageDefinition.name + ' doit exposer une commande de navigation mobile.');
          assert.equal(metrics.mobileToggleVisible, true,
            pageDefinition.name + ' doit garder la commande de navigation mobile visible et utilisable.');
          assert.equal(metrics.mobileToggleAccessible, true,
            pageDefinition.name + ' doit fournir un bouton de navigation mobile accessible.');
        }

        const screenshot = 'theme-sombre-' + pageDefinition.name + '-' + viewport.name + '.png';
        await page.screenshot({
          path: path.join(OUTPUT_DIR, screenshot),
          fullPage: true
        });
        results.push({ page: pageDefinition.name, screenshot, ...metrics });
      }

      assert.deepEqual(pageErrors, [],
        pageDefinition.name + ' a généré des erreurs JavaScript en thème sombre mobile : ' + pageErrors.join(' | '));
    } finally {
      await page.close();
    }
  }

  return {
    pageCount: pages.length,
    viewportCount: viewports.length,
    screenshots: results.length,
    pages: results
  };
}

async function verifyBusinessPagesLightThemeMobile(browser, baseUrl, fixtures) {
  const results = [];
  const pages = PAGES.filter(pageDefinition => !pageDefinition.public && !pageDefinition.standaloneDocument);
  const viewports = [
    { name: 'mobile-320', width: 320, height: 812 },
    { name: 'mobile-390', width: 390, height: 844 }
  ];

  for (const pageDefinition of pages) {
    const page = await preparePage(browser, baseUrl, fixtures, false);
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));

    try {
      await page.setViewport({ width: viewports[0].width, height: viewports[0].height, deviceScaleFactor: 1 });
      if (pageDefinition.plan) {
        await page.evaluate(plan => {
          const user = JSON.parse(localStorage.getItem('sf_user') || '{}');
          user.plan = plan;
          localStorage.setItem('sf_user', JSON.stringify(user));
        }, pageDefinition.plan);
      }
      await page.evaluate(() => localStorage.setItem('sf_theme', 'light'));
      await page.goto(baseUrl + '/' + pageDefinition.file, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector(pageDefinition.ready, { timeout: 15000 });
      if (pageDefinition.charts?.length) {
        await page.waitForFunction(chartIds => chartIds.every(id => {
          const canvas = document.getElementById(id);
          return canvas?.dataset.sfChartType && canvas.dataset.sfChartAnimation === 'disabled';
        }), { timeout: 15000 }, pageDefinition.charts);
      }
      await page.waitForFunction(() =>
        document.documentElement.getAttribute('data-theme') === 'light'
      , { timeout: 10000 });
      await page.evaluate(() => document.fonts && document.fonts.ready);

      for (const viewport of viewports) {
        await page.setViewport({ width: viewport.width, height: viewport.height, deviceScaleFactor: 1 });
        await new Promise(resolve => setTimeout(resolve, 80));
        const metrics = await page.evaluate(() => {
          const root = document.documentElement;
          const body = document.body;
          const rootStyle = getComputedStyle(root);
          const bodyStyle = getComputedStyle(body);
          const main = document.querySelector('main.workspace-page, main#main-content, main') || body;
          const parseColor = value => {
            const match = String(value || '').match(/rgba?\(([^)]+)\)/i);
            if (!match) return null;
            const channels = match[1].split(',').map(part => Number.parseFloat(part.trim()));
            if (channels.length < 3 || channels.some(channel => !Number.isFinite(channel))) return null;
            return { r: channels[0] / 255, g: channels[1] / 255, b: channels[2] / 255 };
          };
          const luminance = color => {
            if (!color) return null;
            const linear = value => value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
            return 0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b);
          };
          const bodyBackground = bodyStyle.backgroundColor;
          const bodyLuminance = luminance(parseColor(bodyBackground));
          const mainRect = main.getBoundingClientRect();
          // Les pages du centre entreprise utilisent le bouton du topbar dédié,
          // tandis que les autres pages utilisent celui intégré à la sidebar.
          const navToggle = document.querySelector('.enterprise-console-menu-toggle') ||
            document.getElementById('mobile-toggle-btn');
          const navToggleStyle = navToggle ? getComputedStyle(navToggle) : null;
          const navToggleRect = navToggle ? navToggle.getBoundingClientRect() : null;
          const navToggleLabel = navToggle?.getAttribute('aria-label')?.trim() || '';
          const navToggleControls = navToggle?.getAttribute('aria-controls') || '';
          return {
            viewport: window.innerWidth,
            documentWidth: root.scrollWidth,
            bodyWidth: body.scrollWidth,
            theme: root.getAttribute('data-theme'),
            colorScheme: rootStyle.colorScheme,
            bodyBackground,
            bodyLuminance: bodyLuminance === null ? null : Number(bodyLuminance.toFixed(3)),
            mainBackground: getComputedStyle(main).backgroundColor,
            mainLeft: Math.round(mainRect.left),
            mainRight: Math.round(mainRect.right),
            mobileToggleExists: Boolean(navToggle),
            mobileToggleVisible: Boolean(navToggle && navToggleStyle && navToggleRect &&
              navToggleStyle.display !== 'none' && navToggleStyle.visibility !== 'hidden' &&
              Number(navToggleStyle.opacity) > 0 && navToggleRect.width >= 32 && navToggleRect.height >= 32),
            mobileToggleAccessible: Boolean(navToggle && navToggle.tagName === 'BUTTON' &&
              navToggleLabel && navToggleControls === 'app-navigation' &&
              document.getElementById(navToggleControls)),
            adminReturnLinkVisible: (() => {
              const link = document.querySelector('.admin-exit-link');
              if (!link) return false;
              const style = getComputedStyle(link);
              const rect = link.getBoundingClientRect();
              return style.display !== 'none' && style.visibility !== 'hidden' &&
                Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0 &&
                rect.right > 0 && rect.left < window.innerWidth &&
                rect.bottom > 0 && rect.top < window.innerHeight &&
                link.getAttribute('href') === 'dashboard.html' &&
                (link.textContent || '').trim().length > 0;
            })()
};
        });

        assert.equal(metrics.viewport, viewport.width,
          pageDefinition.name + ' : le viewport mobile doit être appliqué.');
        assert.equal(metrics.theme, 'light',
          pageDefinition.name + ' doit conserver le thème clair à ' + viewport.width + 'px.');
        assert.equal(metrics.colorScheme, 'light',
          pageDefinition.name + ' doit conserver color-scheme: light à ' + viewport.width + 'px.');
        assert.ok(metrics.bodyLuminance !== null && metrics.bodyLuminance > 0.55,
          pageDefinition.name + ' conserve un fond trop clair à ' + viewport.width + 'px : ' +
          JSON.stringify(metrics));
        assert.ok(metrics.documentWidth <= viewport.width + 1 && metrics.bodyWidth <= viewport.width + 1,
          pageDefinition.name + ' déborde horizontalement en thème clair à ' + viewport.width + 'px : ' +
          JSON.stringify(metrics));
        assert.ok(metrics.mainLeft >= -1 && metrics.mainRight <= viewport.width + 1,
          pageDefinition.name + ' : la zone métier doit rester dans le viewport à ' + viewport.width + 'px : ' +
          JSON.stringify(metrics));
        if (pageDefinition.noWorkspaceShell) {
          assert.equal(metrics.adminReturnLinkVisible, true,
            pageDefinition.name + ' doit conserver un lien de retour accessible vers l’application sur mobile.');
        } else {
          assert.equal(metrics.mobileToggleExists, true,
            pageDefinition.name + ' doit exposer une commande de navigation mobile.');
          assert.equal(metrics.mobileToggleVisible, true,
            pageDefinition.name + ' doit garder la commande de navigation mobile visible et utilisable.');
          assert.equal(metrics.mobileToggleAccessible, true,
            pageDefinition.name + ' doit fournir un bouton de navigation mobile accessible.');
        }

        const screenshot = 'theme-clair-' + pageDefinition.name + '-' + viewport.name + '.png';
        await page.screenshot({
          path: path.join(OUTPUT_DIR, screenshot),
          fullPage: true
        });
        results.push({ page: pageDefinition.name, screenshot, ...metrics });
      }

      assert.deepEqual(pageErrors, [],
        pageDefinition.name + ' a généré des erreurs JavaScript en thème clair mobile : ' + pageErrors.join(' | '));
    } finally {
      await page.close();
    }
  }

  return {
    pageCount: pages.length,
    viewportCount: viewports.length,
    screenshots: results.length,
    pages: results
  };
}


async function verifyBusinessPagesZoom200(browser, baseUrl, fixtures) {
  const results = [];
  const pages = PAGES.filter(pageDefinition => !pageDefinition.public && !pageDefinition.standaloneDocument);
  const viewport = { width: 720, height: 900 };

  for (const pageDefinition of pages) {
    const page = await preparePage(browser, baseUrl, fixtures, false);
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));

    try {
      await page.setViewport({ ...viewport, deviceScaleFactor: 1 });
      if (pageDefinition.plan) {
        await page.evaluate(plan => {
          const user = JSON.parse(localStorage.getItem('sf_user') || '{}');
          user.plan = plan;
          localStorage.setItem('sf_user', JSON.stringify(user));
        }, pageDefinition.plan);
      }
      await page.evaluate(() => localStorage.setItem('sf_theme', 'light'));
      await page.goto(baseUrl + '/' + pageDefinition.file, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector(pageDefinition.ready, { timeout: 15000 });
      if (pageDefinition.charts?.length) {
        await page.waitForFunction(chartIds => chartIds.every(id => {
          const canvas = document.getElementById(id);
          return canvas?.dataset.sfChartType && canvas.dataset.sfChartAnimation === 'disabled';
        }), { timeout: 15000 }, pageDefinition.charts);
      }
      await page.waitForFunction(() =>
        document.documentElement.getAttribute('data-theme') === 'light'
      , { timeout: 10000 });
      await page.evaluate(() => document.fonts && document.fonts.ready);

      const metrics = await page.evaluate(() => {
        const root = document.documentElement;
        const body = document.body;
        const main = document.querySelector('main.workspace-page, main#main-content, main') || body;
        const mainRect = main.getBoundingClientRect();
        const navToggle = document.querySelector('.enterprise-console-menu-toggle') ||
          document.getElementById('mobile-toggle-btn');
        const navStyle = navToggle ? getComputedStyle(navToggle) : null;
        const navRect = navToggle ? navToggle.getBoundingClientRect() : null;
        const navLabel = navToggle?.getAttribute('aria-label')?.trim() || '';
        const controls = navToggle?.getAttribute('aria-controls') || '';
        const responsiveTables = Array.from(document.querySelectorAll('table.table-stack')).map(table => {
          const tableRect = table.getBoundingClientRect();
          const row = table.querySelector('tbody tr:not(.row-skeleton)') || table.querySelector('tbody tr');
          const labeledCells = Array.from(table.querySelectorAll('tbody td[data-label]'));
          // Les cellules d'actions peuvent volontairement rester en flex ; mesurer une cellule de contenu.
          const cell = labeledCells.find(candidate =>
            candidate.parentElement?.lastElementChild !== candidate
          ) || labeledCells[0] || null;
          const cellRect = cell?.getBoundingClientRect();
          return {
            tableDisplay: getComputedStyle(table).display,
            rowDisplay: row ? getComputedStyle(row).display : null,
            cellDisplay: cell ? getComputedStyle(cell).display : null,
            tableWidth: Math.round(tableRect.width),
            cellWidth: cellRect ? Math.round(cellRect.width) : 0,
            hasRows: Boolean(row),
            hasLabeledCells: labeledCells.length > 0
          };
        });
        return {
          viewport: window.innerWidth,
          documentWidth: root.scrollWidth,
          bodyWidth: body.scrollWidth,
          theme: root.getAttribute('data-theme'),
          colorScheme: getComputedStyle(root).colorScheme,
          mainLeft: Math.round(mainRect.left),
          mainRight: Math.round(mainRect.right),
          navigationVisible: Boolean(navToggle && navStyle && navRect &&
            navStyle.display !== 'none' && navStyle.visibility !== 'hidden' &&
            Number(navStyle.opacity) > 0 && navRect.width >= 32 && navRect.height >= 32),
          navigationAccessible: Boolean(navToggle && navToggle.tagName === 'BUTTON' &&
            navLabel && controls === 'app-navigation' && document.getElementById(controls)),
          adminReturnLinkVisible: (() => {
            const link = document.querySelector('.admin-exit-link');
            if (!link) return false;
            const style = getComputedStyle(link);
            const rect = link.getBoundingClientRect();
            return style.display !== 'none' && style.visibility !== 'hidden' &&
              Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0 &&
                rect.right > 0 && rect.left < window.innerWidth &&
                rect.bottom > 0 && rect.top < window.innerHeight &&
                link.getAttribute('href') === 'dashboard.html' &&
                (link.textContent || '').trim().length > 0;
          })(),
          responsiveTables
        };
      });

      assert.equal(metrics.viewport, viewport.width,
        pageDefinition.name + ' : la largeur CSS simulant le zoom 200 % doit être de 720 px.');
      assert.equal(metrics.theme, 'light',
        pageDefinition.name + ' doit conserver le thème clair au zoom 200 %.');
      assert.equal(metrics.colorScheme, 'light',
        pageDefinition.name + ' doit conserver color-scheme: light au zoom 200 %.');
      assert.ok(metrics.documentWidth <= viewport.width + 1 && metrics.bodyWidth <= viewport.width + 1,
        pageDefinition.name + ' déborde horizontalement au zoom 200 % : ' + JSON.stringify(metrics));
      assert.ok(metrics.mainLeft >= -1 && metrics.mainRight <= viewport.width + 1,
        pageDefinition.name + ' sort du viewport utile au zoom 200 % : ' + JSON.stringify(metrics));
      if (pageDefinition.noWorkspaceShell) {
        assert.equal(metrics.adminReturnLinkVisible, true,
          pageDefinition.name + ' doit conserver son lien de retour accessible au zoom 200 %.');
      } else {
        assert.equal(metrics.navigationVisible, true,
          pageDefinition.name + ' doit garder la navigation visible au zoom 200 %.');
        assert.equal(metrics.navigationAccessible, true,
          pageDefinition.name + ' doit garder un bouton de navigation accessible au zoom 200 %.');
      }
      for (const table of metrics.responsiveTables) {
        assert.equal(table.tableDisplay, 'block',
          pageDefinition.name + ' : le tableau empilé doit passer en cartes à 720 px.');
        assert.equal(table.rowDisplay, 'block',
          pageDefinition.name + ' : chaque ligne de tableau doit occuper sa propre carte à 720 px.');
        assert.equal(table.hasRows, true,
          pageDefinition.name + ' : le tableau doit afficher ses données ou son état vide à 720 px.');
        if (table.hasLabeledCells) {
          assert.equal(table.cellDisplay, 'block',
            pageDefinition.name + ' : les cellules de contenu doivent être affichées verticalement à 720 px.');
          assert.ok(table.cellWidth >= table.tableWidth * 0.9,
            pageDefinition.name + ' : les cellules ne doivent pas se compresser à une lettre par ligne : ' +
            JSON.stringify(table));
        }
      }

      const screenshot = 'zoom-200-' + pageDefinition.name + '-720.png';
      await page.screenshot({
        path: path.join(OUTPUT_DIR, screenshot),
        fullPage: true
      });
      results.push({ page: pageDefinition.name, screenshot, ...metrics });
      assert.deepEqual(pageErrors, [],
        pageDefinition.name + ' a généré des erreurs JavaScript au zoom 200 % : ' + pageErrors.join(' | '));
    } finally {
      await page.close();
    }
  }

  return {
    pageCount: pages.length,
    viewportWidth: viewport.width,
    screenshots: results.length,
    pages: results
  };
}

async function verifyBusinessPagesDarkThemeZoom200(browser, baseUrl, fixtures) {
  const results = [];
  const pages = PAGES.filter(pageDefinition => !pageDefinition.public && !pageDefinition.standaloneDocument);
  const viewport = { width: 720, height: 900 };

  for (const pageDefinition of pages) {
    const page = await preparePage(browser, baseUrl, fixtures, false);
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));

    try {
      await page.setViewport({ ...viewport, deviceScaleFactor: 1 });
      if (pageDefinition.plan) {
        await page.evaluate(plan => {
          const user = JSON.parse(localStorage.getItem('sf_user') || '{}');
          user.plan = plan;
          localStorage.setItem('sf_user', JSON.stringify(user));
        }, pageDefinition.plan);
      }
      await page.evaluate(() => localStorage.setItem('sf_theme', 'dark'));
      await page.goto(baseUrl + '/' + pageDefinition.file, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector(pageDefinition.ready, { timeout: 15000 });
      if (pageDefinition.charts?.length) {
        await page.waitForFunction(chartIds => chartIds.every(id => {
          const canvas = document.getElementById(id);
          return canvas?.dataset.sfChartType && canvas.dataset.sfChartAnimation === 'disabled';
        }), { timeout: 15000 }, pageDefinition.charts);
      }
      await page.waitForFunction(() =>
        document.documentElement.getAttribute('data-theme') === 'dark'
      , { timeout: 10000 });
      await page.evaluate(() => document.fonts && document.fonts.ready);

      const metrics = await page.evaluate(() => {
        const root = document.documentElement;
        const body = document.body;
        const main = document.querySelector('main.workspace-page, main#main-content, main') || body;
        const mainRect = main.getBoundingClientRect();
        const navToggle = document.querySelector('.enterprise-console-menu-toggle') ||
          document.getElementById('mobile-toggle-btn');
        const navStyle = navToggle ? getComputedStyle(navToggle) : null;
        const navRect = navToggle ? navToggle.getBoundingClientRect() : null;
        const navLabel = navToggle?.getAttribute('aria-label')?.trim() || '';
        const controls = navToggle?.getAttribute('aria-controls') || '';
        const responsiveTables = Array.from(document.querySelectorAll('table.table-stack')).map(table => {
          const tableRect = table.getBoundingClientRect();
          const row = table.querySelector('tbody tr:not(.row-skeleton)') || table.querySelector('tbody tr');
          const labeledCells = Array.from(table.querySelectorAll('tbody td[data-label]'));
          // Les cellules d'actions peuvent volontairement rester en flex ; mesurer une cellule de contenu.
          const cell = labeledCells.find(candidate =>
            candidate.parentElement?.lastElementChild !== candidate
          ) || labeledCells[0] || null;
          const cellRect = cell?.getBoundingClientRect();
          return {
            tableDisplay: getComputedStyle(table).display,
            rowDisplay: row ? getComputedStyle(row).display : null,
            cellDisplay: cell ? getComputedStyle(cell).display : null,
            tableWidth: Math.round(tableRect.width),
            cellWidth: cellRect ? Math.round(cellRect.width) : 0,
            hasRows: Boolean(row),
            hasLabeledCells: labeledCells.length > 0
          };
        });
        return {
          viewport: window.innerWidth,
          documentWidth: root.scrollWidth,
          bodyWidth: body.scrollWidth,
          theme: root.getAttribute('data-theme'),
          colorScheme: getComputedStyle(root).colorScheme,
          bodyBackground: getComputedStyle(body).backgroundColor,
          bodyLuminance: (() => {
            const match = getComputedStyle(body).backgroundColor.match(/rgba?\(([^)]+)\)/i);
            if (!match) return null;
            const channels = match[1].split(',').slice(0, 3)
              .map(channel => Number.parseFloat(channel.trim()) / 255);
            const linear = value => value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
            return Number((0.2126 * linear(channels[0]) +
              0.7152 * linear(channels[1]) + 0.0722 * linear(channels[2])).toFixed(3));
          })(),
          mainLeft: Math.round(mainRect.left),
          mainRight: Math.round(mainRect.right),
          navigationVisible: Boolean(navToggle && navStyle && navRect &&
            navStyle.display !== 'none' && navStyle.visibility !== 'hidden' &&
            Number(navStyle.opacity) > 0 && navRect.width >= 32 && navRect.height >= 32),
          navigationAccessible: Boolean(navToggle && navToggle.tagName === 'BUTTON' &&
            navLabel && controls === 'app-navigation' && document.getElementById(controls)),
          adminReturnLinkVisible: (() => {
            const link = document.querySelector('.admin-exit-link');
            if (!link) return false;
            const style = getComputedStyle(link);
            const rect = link.getBoundingClientRect();
            return style.display !== 'none' && style.visibility !== 'hidden' &&
              Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0 &&
                rect.right > 0 && rect.left < window.innerWidth &&
                rect.bottom > 0 && rect.top < window.innerHeight &&
                link.getAttribute('href') === 'dashboard.html' &&
                (link.textContent || '').trim().length > 0;
          })(),
          responsiveTables
        };
      });

      assert.equal(metrics.viewport, viewport.width,
        pageDefinition.name + ' : la largeur CSS simulant le zoom 200 % doit être de 720 px.');
      assert.equal(metrics.theme, 'dark',
        pageDefinition.name + ' doit conserver le thème sombre au zoom 200 %.');
      assert.equal(metrics.colorScheme, 'dark',
        pageDefinition.name + ' doit conserver color-scheme: dark au zoom 200 %.');
      assert.ok(metrics.bodyLuminance !== null && metrics.bodyLuminance < 0.55,
        pageDefinition.name + ' conserve un fond trop clair en thème sombre au zoom 200 % : ' +
        JSON.stringify(metrics));
      assert.ok(metrics.documentWidth <= viewport.width + 1 && metrics.bodyWidth <= viewport.width + 1,
        pageDefinition.name + ' déborde horizontalement en thème sombre au zoom 200 % : ' + JSON.stringify(metrics));
      assert.ok(metrics.mainLeft >= -1 && metrics.mainRight <= viewport.width + 1,
        pageDefinition.name + ' sort du viewport utile en thème sombre au zoom 200 % : ' + JSON.stringify(metrics));
      if (pageDefinition.noWorkspaceShell) {
        assert.equal(metrics.adminReturnLinkVisible, true,
          pageDefinition.name + ' doit conserver son lien de retour accessible au zoom 200 %.');
      } else {
        assert.equal(metrics.navigationVisible, true,
          pageDefinition.name + ' doit garder la navigation visible au zoom 200 %.');
        assert.equal(metrics.navigationAccessible, true,
          pageDefinition.name + ' doit garder un bouton de navigation accessible au zoom 200 %.');
      }
      for (const table of metrics.responsiveTables) {
        assert.equal(table.tableDisplay, 'block',
          pageDefinition.name + ' : le tableau empilé doit passer en cartes à 720 px.');
        assert.equal(table.rowDisplay, 'block',
          pageDefinition.name + ' : chaque ligne de tableau doit occuper sa propre carte à 720 px.');
        assert.equal(table.hasRows, true,
          pageDefinition.name + ' : le tableau doit afficher ses données ou son état vide à 720 px.');
        if (table.hasLabeledCells) {
          assert.equal(table.cellDisplay, 'block',
            pageDefinition.name + ' : les cellules de contenu doivent être affichées verticalement à 720 px.');
          assert.ok(table.cellWidth >= table.tableWidth * 0.9,
            pageDefinition.name + ' : les cellules ne doivent pas se compresser à une lettre par ligne : ' +
            JSON.stringify(table));
        }
      }

      const screenshot = 'zoom-200-dark-' + pageDefinition.name + '-720.png';
      await page.screenshot({
        path: path.join(OUTPUT_DIR, screenshot),
        fullPage: true
      });
      results.push({ page: pageDefinition.name, screenshot, ...metrics });
      assert.deepEqual(pageErrors, [],
        pageDefinition.name + ' a généré des erreurs JavaScript en thème sombre au zoom 200 % : ' + pageErrors.join(' | '));
    } finally {
      await page.close();
    }
  }

  return {
    pageCount: pages.length,
    viewportWidth: viewport.width,
    screenshots: results.length,
    pages: results
  };
}

async function verifyBusinessPagesAccessibility(browser, baseUrl, fixtures) {
  const results = [];
  const pages = PAGES.filter(pageDefinition => !pageDefinition.public && !pageDefinition.standaloneDocument);
  const themes = ['light', 'dark'];

  for (const theme of themes) {
    for (const pageDefinition of pages) {
    const page = await preparePage(browser, baseUrl, fixtures, false);
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));

    try {
      await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
      if (pageDefinition.plan) {
        await page.evaluate(plan => {
          const user = JSON.parse(localStorage.getItem('sf_user') || '{}');
          user.plan = plan;
          localStorage.setItem('sf_user', JSON.stringify(user));
        }, pageDefinition.plan);
      }
      await page.evaluate(themeValue => localStorage.setItem('sf_theme', themeValue), theme);
      await page.goto(baseUrl + '/' + pageDefinition.file, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector(pageDefinition.ready, { timeout: 15000 });
      await page.evaluate(() => document.fonts && document.fonts.ready);
      await new Promise(resolve => setTimeout(resolve, 80));

      // Une rubrique de navigation repliable doit rester pilotable au clavier :
      // le bouton reçoit le focus, Entrée ouvre ou ferme le panneau, et la
      // seconde activation rétablit l'état initial.
      if (pageDefinition.name === 'dashboard') {
        const toggleSelector = '#app-navigation .nav-group-toggle';
        const disclosure = await page.$(toggleSelector);
        assert.ok(disclosure, 'La navigation doit exposer des rubriques repliables.');
        const readExpanded = () => page.$eval(toggleSelector, button => button.getAttribute('aria-expanded'));
        const initialExpanded = await readExpanded();
        await disclosure.focus();
        const toggleFocused = await page.evaluate(selector => {
          const button = document.querySelector(selector);
          return Boolean(button && document.activeElement === button);
        }, toggleSelector);
        assert.ok(toggleFocused, 'Une rubrique de navigation doit recevoir le focus clavier.');
        await page.keyboard.press('Enter');
        const afterFirst = await readExpanded();
        assert.equal(afterFirst, initialExpanded === 'true' ? 'false' : 'true',
          'Entrée doit ouvrir ou fermer la rubrique de navigation ciblée.');
        await page.keyboard.press('Enter');
        assert.equal(await readExpanded(), initialExpanded,
          'La seconde activation clavier doit rétablir l’état initial de la rubrique.');
        await disclosure.dispose();
      }

      // Recenser les éléments réellement visibles et tabulables, puis parcourir
      // l'ordre clavier dans les deux sens. Une page entière ne doit pas enfermer
      // le focus : le navigateur peut sortir du document après le dernier arrêt.
      const { focusableKeys, nativeDateControls } = await page.evaluate(() => {
        const isVisible = element => {
          if (!element.getClientRects().length) return false;
          let current = element;
          while (current && current !== document.documentElement) {
            const style = getComputedStyle(current);
            const rect = current.getBoundingClientRect();
            if (style.display === 'none' || style.visibility === 'hidden' ||
                style.visibility === 'collapse' || Number(style.opacity) === 0 ||
                rect.width <= 0 || rect.height <= 0) return false;
            current = current.parentElement;
          }
          return true;
        };
        const keyFor = element => {
          const parts = [];
          let current = element;
          while (current && current.parentElement) {
            const index = Array.prototype.indexOf.call(current.parentElement.children, current) + 1;
            parts.unshift(current.tagName.toLowerCase() + ':nth-child(' + index + ')');
            current = current.parentElement;
          }
          return parts.join('>');
        };
        // Chromium délègue certaines sous-parties d'un input[type=date] à son
        // sélecteur natif hors du DOM. On contrôle séparément son focusabilité et
        // son indicateur, sans confondre ces sous-parties système avec des arrêts DOM.
        const nativeDateControls = Array.from(document.querySelectorAll('input[type="date"]'))
          .filter(isVisible)
          .map(element => {
            element.focus({ preventScroll: true });
            const style = getComputedStyle(element);
            const outline = style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0;
            const shadow = Boolean(style.boxShadow && style.boxShadow !== 'none' &&
              !style.boxShadow.includes('inset'));
            return {
              id: element.id || '',
              tabIndex: element.tabIndex,
              focused: document.activeElement === element,
              hasIndicator: Boolean(outline || shadow)
            };
          });
        const allRadios = Array.from(document.querySelectorAll('input[type="radio"]'));
        const focusableKeys = Array.from(document.body.querySelectorAll('*'))
          .filter(element => {
            if (element.matches('input[type="date"]') ||
                element.tabIndex < 0 || element.matches(':disabled') ||
                element.closest('[inert]') || !isVisible(element)) return false;

            // HTML place une seule radio d'un même groupe dans l'ordre Tab :
            // la radio cochée, ou la première activée si aucune n'est cochée.
            // Les autres choix se parcourent avec les flèches, pas avec Tab.
            if (element.matches('input[type="radio"]') && element.name) {
              const group = allRadios.filter(candidate =>
                candidate.name === element.name &&
                candidate.form === element.form &&
                !candidate.matches(':disabled') &&
                !candidate.closest('[inert]') &&
                isVisible(candidate)
              );
              const tabStop = group.find(candidate => candidate.checked) || group[0];
              return element === tabStop;
            }
            return true;
          })
          .map(keyFor);
        return { focusableKeys, nativeDateControls };
      });
      const invalidNativeDateControls = nativeDateControls.filter(control =>
        control.tabIndex < 0 || !control.focused || !control.hasIndicator
      );
      assert.deepEqual(invalidNativeDateControls, [],
        pageDefinition.name + ' : les champs date natifs doivent rester focusables et afficher un indicateur : ' +
        JSON.stringify(invalidNativeDateControls));
      const focusableCount = focusableKeys.length;
      // Les champs natifs (notamment input[type=date]) peuvent garder le même
      // activeElement pendant qu'une touche Tab traverse leurs sous-segments.
      // Prévoir une marge de répétitions, sans permettre une boucle infinie.
      const maxTabSteps = Math.min(Math.max(focusableCount * 2 + 4, 4), 240);

      const readFocusStop = () => page.evaluate(() => {
        const element = document.activeElement;
        if (!element || element === document.body || element === document.documentElement) return null;
        const parts = [];
        let current = element;
        while (current && current.parentElement) {
          const index = Array.prototype.indexOf.call(current.parentElement.children, current) + 1;
          parts.unshift(current.tagName.toLowerCase() + ':nth-child(' + index + ')');
          current = current.parentElement;
        }
        const indicatorFor = candidate => {
          const style = getComputedStyle(candidate);
          const outline = style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0;
          const shadow = Boolean(style.boxShadow && style.boxShadow !== 'none' &&
            !style.boxShadow.includes('inset'));
          return { visible: Boolean(outline || shadow), outline: style.outline, boxShadow: style.boxShadow };
        };
        // Certains composants placent l'indicateur sur leur enveloppe : le focus
        // réel reste sur le champ, tandis que le contour est rendu par :focus-within.
        let indicatorOwner = null;
        let ancestor = element;
        while (ancestor && ancestor !== document.body) {
          if (ancestor === element || ancestor.matches(':focus-within')) {
            const indicator = indicatorFor(ancestor);
            if (indicator.visible) {
              indicatorOwner = {
                selector: ancestor.tagName.toLowerCase() +
                  (ancestor.id ? '#' + ancestor.id : '') +
                  (typeof ancestor.className === 'string' && ancestor.className.trim()
                    ? '.' + ancestor.className.trim().split(/\s+/).slice(0, 2).join('.')
                    : ''),
                ...indicator
              };
              break;
            }
          }
          ancestor = ancestor.parentElement;
        }
        const style = getComputedStyle(element);
        return {
          key: parts.join('>'),
          selector: element.tagName.toLowerCase() +
            (element.id ? '#' + element.id : '') +
            (typeof element.className === 'string' && element.className.trim()
              ? '.' + element.className.trim().split(/\s+/).slice(0, 2).join('.')
              : ''),
          text: String(element.innerText || element.textContent || element.getAttribute('aria-label') || '')
            .replace(/\s+/g, ' ').trim().slice(0, 80),
          focusVisible: element.matches(':focus-visible'),
          focused: element.matches(':focus'),
          nativeDateControl: element.matches('input[type="date"]'),
          hasIndicator: Boolean(indicatorOwner),
          indicatorOwner,
          outline: style.outline,
          boxShadow: style.boxShadow
        };
      });

      const collectKeyboardTraversal = async reverse => {
        const stops = [];
        const seen = new Set();
        const expected = new Set(focusableKeys);
        const visitedExpected = new Set();
        let consecutiveUntrackedSteps = 0;
        for (let step = 0; step < maxTabSteps; step++) {
          if (reverse) {
            await page.keyboard.down('Shift');
            try {
              await page.keyboard.press('Tab');
            } finally {
              await page.keyboard.up('Shift');
            }
          } else {
            await page.keyboard.press('Tab');
          }
          const stop = await readFocusStop();
          if (!stop || !stop.focused) {
            // Chromium peut exposer brièvement le focus d'un contrôle natif (notamment
            // les sous-parties d'un input[type=date]) hors de l'arbre DOM. Ne pas
            // interrompre le parcours au premier état non observable ; borner toutefois
            // ces transitions pour ne pas masquer une sortie réelle de la page.
            consecutiveUntrackedSteps += 1;
            if (visitedExpected.size >= expected.size || consecutiveUntrackedSteps > 4) break;
            continue;
          }
          consecutiveUntrackedSteps = 0;
          if (!seen.has(stop.key)) {
            seen.add(stop.key);
            stops.push(stop);
            if (expected.has(stop.key)) visitedExpected.add(stop.key);
          } else if (visitedExpected.size >= expected.size) {
            // Retour au premier élément après avoir visité tous les arrêts DOM attendus.
            break;
          }
          if (visitedExpected.size >= expected.size) break;
        }
        return stops;
      };

      const keyboardOriginReady = await page.evaluate(() => {
        const active = document.activeElement;
        if (active instanceof HTMLElement && active !== document.body) active.blur();
        // Démarrer depuis body évite que le focus natif résiduel d'un input[type=date]
        // soit repris comme premier arrêt et que Chromium quitte ensuite la page.
        document.body.setAttribute('tabindex', '-1');
        document.body.focus({ preventScroll: true });
        return document.activeElement === document.body;
      });
      assert.ok(keyboardOriginReady,
        pageDefinition.name + ' : impossible de réinitialiser le focus avant le parcours Tab.');
      const keyboardTraversal = await collectKeyboardTraversal(false);
      await page.evaluate(() => document.body.removeAttribute('tabindex'));
      const forwardVisited = new Set(keyboardTraversal.map(stop => stop.key));
      const missingForwardKeys = focusableKeys.filter(key => !forwardVisited.has(key));

      const reverseAnchorKey = focusableKeys[focusableKeys.length - 1] || null;
      const reverseAnchorFocused = await page.evaluate(() => {
        const isVisible = element => {
          if (!element.getClientRects().length) return false;
          let current = element;
          while (current && current !== document.documentElement) {
            const style = getComputedStyle(current);
            const rect = current.getBoundingClientRect();
            if (style.display === 'none' || style.visibility === 'hidden' ||
                style.visibility === 'collapse' || Number(style.opacity) === 0 ||
                rect.width <= 0 || rect.height <= 0) return false;
            current = current.parentElement;
          }
          return true;
        };
        const focusables = Array.from(document.body.querySelectorAll('*'))
          .filter(element => !element.matches('input[type="date"]') &&
            element.tabIndex >= 0 && !element.matches(':disabled') &&
            !element.closest('[inert]') && isVisible(element));
        const target = focusables[focusables.length - 1];
        if (target instanceof HTMLElement) target.focus({ preventScroll: true });
        return Boolean(target && document.activeElement === target);
      });
      assert.ok(reverseAnchorFocused,
        pageDefinition.name + ' : impossible de positionner le point de départ du parcours Maj+Tab.');

      const reverseTraversal = await collectKeyboardTraversal(true);
      const reverseVisited = new Set(reverseTraversal.map(stop => stop.key));
      if (reverseAnchorKey) reverseVisited.add(reverseAnchorKey);
      const missingReverseKeys = focusableKeys.filter(key => !reverseVisited.has(key));
      const reverseFocus = reverseTraversal[0] || null;

      const metrics = await page.evaluate(() => {
        const isVisible = element => {
          if (!element || !element.getClientRects().length) return false;
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return style.display !== 'none' && style.visibility !== 'hidden' &&
            Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
        };
        const textOf = element => String(element?.innerText || element?.textContent || '')
          .replace(/\s+/g, ' ').trim();
        const accessibleName = element => {
          const ariaLabel = element.getAttribute('aria-label')?.trim();
          if (ariaLabel) return ariaLabel;
          const labelledBy = element.getAttribute('aria-labelledby');
          if (labelledBy) {
            const value = labelledBy.split(/\s+/)
              .map(id => document.getElementById(id))
              .filter(Boolean)
              .map(textOf)
              .filter(Boolean)
              .join(' ');
            if (value) return value;
          }
          if ('labels' in element && element.labels?.length) {
            const value = Array.from(element.labels).map(textOf).filter(Boolean).join(' ');
            if (value) return value;
          }
          if (element.tagName === 'IMG') return element.getAttribute('alt')?.trim() || '';
          const imageAlt = Array.from(element.querySelectorAll('img[alt]'))
            .map(image => image.getAttribute('alt')?.trim() || '').filter(Boolean).join(' ');
          const text = textOf(element);
          if (text) return text;
          if (imageAlt) return imageAlt;
          const title = element.getAttribute('title')?.trim();
          if (title) return title;
          if (/^(INPUT)$/.test(element.tagName) && /^(button|submit|reset|image)$/i.test(element.type)) {
            return element.value?.trim() || '';
          }
          return '';
        };
        const selectorFor = element => {
          const parts = [element.tagName.toLowerCase()];
          if (element.id) parts.push('#' + element.id);
          if (typeof element.className === 'string' && element.className.trim()) {
            parts.push('.' + element.className.trim().split(/\s+/).slice(0, 2).join('.'));
          }
          return parts.join('');
        };
        const controls = Array.from(document.querySelectorAll(
          'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [tabindex]:not([tabindex="-1"])'
        )).filter(isVisible);
        const unnamedControls = controls.filter(element => !accessibleName(element))
          .slice(0, 50)
          .map(element => ({ selector: selectorFor(element), type: element.type || element.getAttribute('role') || '',
            placeholder: element.getAttribute('placeholder') || '' }));
        const unnamedImages = Array.from(document.querySelectorAll('img:not([alt])'))
          .filter(isVisible)
          .slice(0, 30)
          .map(selectorFor);
        const unnamedFrames = Array.from(document.querySelectorAll('iframe:not([title])'))
          .filter(isVisible)
          .slice(0, 20)
          .map(selectorFor);
        const mainLandmarks = document.querySelectorAll('main, [role="main"]').length;
        const navigationLandmarks = Array.from(document.querySelectorAll('nav, [role="navigation"]'))
          .filter(isVisible)
          .map(element => ({ label: element.getAttribute('aria-label') || '',
            labelledBy: element.getAttribute('aria-labelledby') || '', text: textOf(element).slice(0, 100) }));
        const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4,h5,h6'))
          .filter(element => isVisible(element) && !element.closest('[aria-hidden="true"]'))
          .map(element => ({ level: Number(element.tagName.slice(1)), text: textOf(element).slice(0, 100) }));
        const visibleH1 = headings.filter(heading => heading.level === 1).length;
        const focus = document.activeElement;
        const focusedElement = focus && focus !== document.body ? focus : null;
        const focusStyle = focusedElement ? getComputedStyle(focusedElement) : null;
        const focusVisible = Boolean(focusedElement && focusedElement.matches(':focus-visible'));
        // Même règle que la traversée clavier : l'indicateur peut être porté par une
        // enveloppe :focus-within (ex. champ de recherche) et pas seulement par le champ.
        const focusHasIndicator = Boolean(focusedElement && (() => {
          for (let candidate = focusedElement; candidate && candidate !== document.body; candidate = candidate.parentElement) {
            if (candidate !== focusedElement && !candidate.matches(':focus-within')) continue;
            const style = candidate === focusedElement ? focusStyle : getComputedStyle(candidate);
            const outline = style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0;
            const shadow = Boolean(style.boxShadow && style.boxShadow !== 'none' && !style.boxShadow.includes('inset'));
            if (outline || shadow) return true;
          }
          return false;
        })());

        const parseColor = value => {
          const match = String(value || '').match(/rgba?\(([^)]+)\)/i);
          if (!match) return null;
          const channels = match[1].split(',').map(part => Number.parseFloat(part.trim()));
          if (channels.length < 3 || channels.some(channel => !Number.isFinite(channel))) return null;
          return { r: channels[0] / 255, g: channels[1] / 255, b: channels[2] / 255,
            a: channels.length > 3 ? channels[3] : 1 };
        };
        const luminance = color => {
          const linear = value => value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
          return 0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b);
        };
        const composite = (foreground, background) => {
          const alpha = foreground.a ?? 1;
          return {
            r: foreground.r * alpha + background.r * (1 - alpha),
            g: foreground.g * alpha + background.g * (1 - alpha),
            b: foreground.b * alpha + background.b * (1 - alpha),
            a: 1
          };
        };
        const contrastRatio = (first, second) => {
          const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
          return (values[0] + 0.05) / (values[1] + 0.05);
        };
        const textCandidateSelector =
          'h1,h2,h3,h4,h5,h6,p,label,a,button,td,th,caption,legend,span,strong,em,b,i,.stat-value,.nav-item,.field-label';
        const textCandidates = Array.from(document.querySelectorAll(textCandidateSelector))
          .filter(element => isVisible(element) && textOf(element) &&
            !element.closest('svg,[aria-hidden="true"],.ic,.icon'))
          // Contrôler le nœud qui porte réellement le texte visible. Un bouton parent
          // peut avoir un dégradé transparent et une couleur héritée, tandis que son
          // libellé enfant possède son propre fond opaque et sa propre couleur.
          // Mesurer les deux transforme à tort le fond transparent du parent en noir.
          .filter(element => !Array.from(element.querySelectorAll(textCandidateSelector))
            .some(child => isVisible(child) && textOf(child) &&
              !child.closest('svg,[aria-hidden="true"],.ic,.icon')));
        const contrastIssues = [];
        const unmeasurableContrast = [];
        for (const element of textCandidates) {
          const ownStyle = getComputedStyle(element);
          const foreground = parseColor(ownStyle.color);
          if (!foreground || foreground.a <= 0) continue;
          const fontSize = Number.parseFloat(ownStyle.fontSize) || 15;
          const fontWeight = Number.parseInt(ownStyle.fontWeight, 10) || 400;
          const largeText = fontSize >= 24 || (fontSize >= 18.67 && fontWeight >= 700);
          const required = largeText ? 3 : 4.5;
          let ancestor = element;
          let background = null;
          let gradientImage = null;
          while (ancestor) {
            const style = getComputedStyle(ancestor);
            if (style.backgroundImage && style.backgroundImage !== 'none') {
              gradientImage = style.backgroundImage;
              break;
            }
            const color = parseColor(style.backgroundColor);
            if (color && color.a >= 0.95) {
              background = color;
              break;
            }
            ancestor = ancestor.parentElement;
          }
          if (gradientImage) {
            const gradientStops = Array.from(gradientImage.matchAll(/rgba?\(([^)]+)\)/g))
              .map(match => parseColor('rgb(' + match[1] + ')'))
              .filter(Boolean);
            if (!gradientStops.length) {
              unmeasurableContrast.push(selectorFor(element));
              continue;
            }
            const ratios = gradientStops.map(stop => {
              const renderedForeground = foreground.a < 1 ? composite(foreground, stop) : foreground;
              return contrastRatio(renderedForeground, stop);
            });
            const ratio = Math.min(...ratios);
            if (ratio + 0.01 < required) {
              contrastIssues.push({
                selector: selectorFor(element),
                text: textOf(element).slice(0, 80),
                foreground: ownStyle.color,
                background: gradientImage,
                ratio: Number(ratio.toFixed(2)),
                required
              });
            }
            continue;
          }
          if (!background) background = parseColor(getComputedStyle(document.body).backgroundColor);
          if (!background) {
            unmeasurableContrast.push(selectorFor(element));
            continue;
          }
          const renderedForeground = foreground.a < 1 ? composite(foreground, background) : foreground;
          const ratio = contrastRatio(renderedForeground, background);
          if (ratio + 0.01 < required) {
            contrastIssues.push({
              selector: selectorFor(element),
              text: textOf(element).slice(0, 80),
              foreground: ownStyle.color,
              background: ownStyle.backgroundColor,
              ratio: Number(ratio.toFixed(2)),
              required
            });
          }
        }

        const nonSemanticActions = Array.from(document.querySelectorAll('[onclick]'))
          .filter(isVisible)
          .filter(element => {
            const handler = (element.getAttribute('onclick') || '').trim();
            // Un onclick qui ne fait qu'arrêter la propagation d'un clic n'est
            // pas une action interactive (ex. cellule Actions dans une ligne cliquable).
            if (/^event\.stopPropagation\(\);?$/.test(handler)) return false;
            return !/^(A|BUTTON|INPUT|SELECT|TEXTAREA)$/.test(element.tagName) &&
              !element.hasAttribute('role') && !element.hasAttribute('tabindex');
          })
          .slice(0, 30)
          .map(selectorFor);

        const kpiSurfaces = Array.from(document.querySelectorAll(
          '.reports-kpi-blue,.reports-kpi-green,.reports-kpi-purple,.reports-kpi-amber'
        )).map(element => {
          const style = getComputedStyle(element);
          const backgroundImage = style.backgroundImage;
          const backgroundColor = style.backgroundColor;
          const stops = Array.from(backgroundColor.matchAll(/rgba?\(([^)]+)\)/g))
            .map(match => parseColor('rgb(' + match[1] + ')'))
            .filter(Boolean);
          const white = { r: 1, g: 1, b: 1, a: 1 };
          return {
            className: element.className,
            backgroundImage,
            backgroundColor,
            labelColor: getComputedStyle(element.querySelector('.stat-label')).color,
            valueColor: getComputedStyle(element.querySelector('.stat-value')).color,
            minimumWhiteContrast: stops.length
              ? Number(Math.min(...stops.map(stop => contrastRatio(white, stop))).toFixed(2))
              : null
          };
        });

        return {
          viewport: window.innerWidth,
          theme: document.documentElement.getAttribute('data-theme'),
          colorScheme: getComputedStyle(document.documentElement).colorScheme,
          kpiSurfaces,
          visibleControlCount: controls.length,
          unnamedControls,
          unnamedImages,
          unnamedFrames,
          mainLandmarks,
          navigationLandmarks,
          headings,
          visibleH1,
          focus: focus && focus !== document.body ? {
            selector: selectorFor(focus),
            focusVisible,
            hasIndicator: focusHasIndicator,
            outline: focusStyle?.outline || '',
            boxShadow: focusStyle?.boxShadow || ''
          } : null,
          contrastIssues: contrastIssues.slice(0, 50),
          contrastIssueCount: contrastIssues.length,
          unmeasurableContrastCount: unmeasurableContrast.length,
          nonSemanticActions
        };
      });

      assert.equal(metrics.theme, theme,
        pageDefinition.name + ' ne conserve pas le thème ' + theme + ' dans l’audit clavier.');
      assert.equal(metrics.colorScheme, theme,
        pageDefinition.name + ' ne conserve pas color-scheme: ' + theme + ' dans l’audit clavier.');
      assert.deepEqual(missingForwardKeys, [],
        pageDefinition.name + ' : certains éléments tabulables ne sont pas atteignables avec Tab : ' +
        JSON.stringify({
          missing: missingForwardKeys,
          visited: keyboardTraversal.map(stop => ({ selector: stop.selector, text: stop.text }))
        }));
      assert.deepEqual(missingReverseKeys, [],
        pageDefinition.name + ' : certains éléments tabulables ne sont pas atteignables avec Maj+Tab : ' +
        JSON.stringify({
          missing: missingReverseKeys,
          visited: reverseTraversal.map(stop => ({ selector: stop.selector, text: stop.text }))
        }));
      const hasKeyboardFocusIndicator = stop => stop.hasIndicator &&
        (stop.focusVisible || (stop.nativeDateControl && stop.focused));
      assert.ok(keyboardTraversal.every(hasKeyboardFocusIndicator),
        pageDefinition.name + ' : certains arrêts Tab n’ont pas de focus visible : ' +
        JSON.stringify(keyboardTraversal.filter(stop => !hasKeyboardFocusIndicator(stop))));
      assert.ok(reverseTraversal.every(hasKeyboardFocusIndicator),
        pageDefinition.name + ' : certains arrêts Maj+Tab n’ont pas de focus visible : ' +
        JSON.stringify(reverseTraversal.filter(stop => !hasKeyboardFocusIndicator(stop))));
      assert.ok(reverseFocus && hasKeyboardFocusIndicator(reverseFocus),
        pageDefinition.name + ' : Maj+Tab ne produit pas un premier focus visible : ' +
        JSON.stringify(reverseFocus));
      assert.deepEqual(pageErrors, [],
        pageDefinition.name + ' a généré des erreurs JavaScript pendant l’audit ' + theme + ' : ' +
        pageErrors.join(' | '));
      assert.equal(metrics.unnamedControls.length, 0,
        pageDefinition.name + ' contient des commandes sans nom accessible : ' + JSON.stringify(metrics.unnamedControls));
      assert.equal(metrics.unnamedImages.length, 0,
        pageDefinition.name + ' contient des images sans alternative textuelle : ' + JSON.stringify(metrics.unnamedImages));
      assert.equal(metrics.unnamedFrames.length, 0,
        pageDefinition.name + ' contient des cadres sans titre : ' + JSON.stringify(metrics.unnamedFrames));
      assert.equal(metrics.mainLandmarks, 1,
        pageDefinition.name + ' doit contenir exactement un repère principal.');
      assert.ok(metrics.navigationLandmarks.every(nav => nav.label || nav.labelledBy),
        pageDefinition.name + ' contient une navigation sans nom accessible.');
      assert.equal(metrics.visibleH1, 1,
        pageDefinition.name + ' doit exposer un seul titre principal, hors aperçus décoratifs.');
      assert.ok(metrics.focus?.focusVisible && metrics.focus?.hasIndicator,
        pageDefinition.name + ' doit afficher un indicateur au premier focus clavier : ' + JSON.stringify(metrics.focus));
      assert.equal(metrics.contrastIssueCount, 0,
        pageDefinition.name + ' contient des textes sous le contraste requis : ' + JSON.stringify(metrics.contrastIssues));
      assert.equal(metrics.nonSemanticActions.length, 0,
        pageDefinition.name + ' contient des actions non sémantiques : ' + JSON.stringify(metrics.nonSemanticActions));
      if (pageDefinition.name === 'rapports') {
        assert.equal(metrics.kpiSurfaces.length, 4,
          'Les quatre cartes KPI doivent être présentes sur la page Rapports.');
        for (const surface of metrics.kpiSurfaces) {
          assert.equal(surface.backgroundImage, 'none',
            'Le fond de ' + surface.className + ' doit être uni, sans dégradé.');
          assert.equal(surface.labelColor, 'rgb(255, 255, 255)',
            'Les libellés des cartes KPI doivent être blancs à pleine opacité.');
          assert.equal(surface.valueColor, 'rgb(255, 255, 255)',
            'Les valeurs des cartes KPI doivent être blanches.');
          assert.ok(surface.minimumWhiteContrast !== null && surface.minimumWhiteContrast >= 4.5,
            'Le texte blanc du fond ' + surface.className +
            ' doit respecter 4,5:1 : ' + surface.minimumWhiteContrast);
        }
      }

      metrics.focus = keyboardTraversal[0] || null;
      metrics.keyboard = {
        focusableCount,
        forwardVisitedStops: keyboardTraversal.length,
        reverseVisitedStops: reverseVisited.size,
        forwardCoverageComplete: missingForwardKeys.length === 0,
        reverseCoverageComplete: missingReverseKeys.length === 0,
        reverseFocus
      };
      const screenshot = 'accessibilite-' + theme + '-' + pageDefinition.name + '-1280.png';
      await page.screenshot({ path: path.join(OUTPUT_DIR, screenshot), fullPage: true });
      results.push({
        page: pageDefinition.name,
        theme,
        screenshot,
        ...metrics,
        javascriptErrors: pageErrors
      });
    } finally {
      await page.close();
    }
    }
  }

  return {
    pageCount: pages.length,
    themeCount: themes.length,
    runCount: results.length,
    viewportWidth: 1280,
    pages: results,
    totals: {
      unnamedControls: results.reduce((sum, page) => sum + page.unnamedControls.length, 0),
      unnamedImages: results.reduce((sum, page) => sum + page.unnamedImages.length, 0),
      unnamedFrames: results.reduce((sum, page) => sum + page.unnamedFrames.length, 0),
      invalidMainLandmarks: results.filter(page => page.mainLandmarks !== 1).length,
      missingNavigationLabels: results.filter(page => page.navigationLandmarks.some(nav => !nav.label && !nav.labelledBy)).length,
      pagesWithoutH1: results.filter(page => page.visibleH1 < 1).length,
      pagesWithMultipleH1: results.filter(page => page.visibleH1 > 1).length,
      missingKeyboardFocus: results.filter(page => !page.focus?.focusVisible || !page.focus?.hasIndicator).length,
      incompleteKeyboardTraversal: results.filter(page =>
        !page.keyboard?.forwardCoverageComplete ||
        !page.keyboard?.reverseCoverageComplete ||
        page.keyboard.reverseVisitedStops < page.keyboard.focusableCount ||
        !page.keyboard.reverseFocus?.focusVisible || !page.keyboard.reverseFocus?.hasIndicator).length,
      contrastIssues: results.reduce((sum, page) => sum + page.contrastIssueCount, 0),
      nonSemanticActions: results.reduce((sum, page) => sum + page.nonSemanticActions.length, 0),
      javascriptErrors: results.reduce((sum, page) => sum + page.javascriptErrors.length, 0)
    }
  };
}

async function verifyInvoiceAndQuoteFlows(browser, baseUrl, fixtures) {
  if (DATASET === 'empty') return { skipped: 'jeu de données vide' };
  const page = await preparePage(browser, baseUrl, fixtures, false);
  await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
  const submitted = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/factures') && request.method() === 'POST') {
      try { submitted.push(JSON.parse(request.postData() || '{}')); } catch (error) { submitted.push(null); }
    }
  });

  async function prepareDocument(type) {
    await page.goto(baseUrl + '/nouvelle-facture.html', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#l1 .ligne-produit', { timeout: 15000 });
    await page.select('#client_id', '1');
    if (type === 'devis') {
      await page.$eval('input[name="doc_type"][value="devis"]', element => {
        element.checked = true;
        element.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }
    await page.select('#l1 .ligne-produit', '2');
    await page.$eval('#l1 .ligne-qte', element => {
      element.value = '2';
      element.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.$eval('#remise', element => {
      element.value = '1000';
      element.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.$eval('#frais_livraison', element => {
      element.value = '1500';
      element.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const total = await page.$eval('#rec-total', element => element.textContent.replace(/\s+/g, ' ').trim());
    assert.equal(total, '20 380 FCFA', 'Le total doit inclure la remise, la TVA sur le net et les frais de livraison.');
    const warehouseField = await page.evaluate(() => ({
      hidden: document.getElementById('invoice-warehouse-field').hidden,
      value: document.getElementById('entrepot_id').value,
      options: document.getElementById('entrepot_id').options.length
    }));
    if (type === 'facture') {
      assert.deepEqual(warehouseField, { hidden: false, value: '1', options: 3 },
        'Une facture doit proposer les entrepôts actifs et présélectionner PRINCIPAL.');
    }
    if (type === 'devis') {
      assert.equal(warehouseField.hidden, true, 'Un devis ne doit pas afficher de dépôt de sortie.');
      const fields = await page.evaluate(() => ({
        dueHidden: document.getElementById('invoice-due-field').hidden,
        validityHidden: document.getElementById('quote-validity-field').hidden,
        title: document.getElementById('page-title').textContent
      }));
      assert.deepEqual(fields, { dueHidden: true, validityHidden: false, title: 'Nouveau devis' },
        'Le mode devis doit masquer l’échéance et afficher la validité.');
      await page.$eval('#date_validite', element => { element.value = '2026-12-15'; });
    }
    await page.click('#submit-facture-btn');
    await page.waitForFunction(() =>
      location.pathname.endsWith('/factures.html') && location.search.includes('highlight=987'),
      { timeout: 15000 }
    );
    const payload = submitted[submitted.length - 1];
    assert.ok(payload, 'La création doit envoyer un payload JSON au serveur.');
    assert.equal(payload.type, type, 'Le type de document envoyé au serveur doit correspondre au formulaire.');
    assert.equal(String(payload.client_id), '1', 'Le client sélectionné doit figurer dans le payload.');
    assert.equal(payload.lignes.length, 1, 'Une ligne produit doit figurer dans le document.');
    assert.equal(payload.lignes[0].designation, 'Prestation de démonstration');
    assert.equal(payload.lignes[0].produit_id, 2, 'Le service choisi dans le catalogue doit conserver son identifiant sur la ligne de facture.');
    assert.equal(payload.lignes[0].quantite, 2);
    assert.equal(payload.remise, 1000);
    assert.equal(payload.frais_livraison, 1500);
    assert.equal(payload.entrepot_id, type === 'facture' ? 1 : null,
      'Seule une facture doit transmettre le dépôt sélectionné.');
    if (type === 'devis') {
      assert.equal(payload.date_validite, '2026-12-15');
      assert.equal(payload.date_echeance, null);
    } else {
      assert.equal(payload.date_validite, null);
    }
  }

  await prepareDocument('facture');
  await prepareDocument('devis');

  // Une panne de l'API entrepôts doit bloquer les factures sans empêcher les devis.
  const warehouseOutagePage = await preparePage(browser, baseUrl, fixtures, false, {
    '/api/pro/warehouses': { status: 503, body: { error: 'Service entrepôts indisponible' } }
  });
  await warehouseOutagePage.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
  const outageSubmissions = [];
  warehouseOutagePage.on('request', request => {
    if (request.url().includes('/api/factures') && request.method() === 'POST') {
      try { outageSubmissions.push(JSON.parse(request.postData() || '{}')); } catch (error) { outageSubmissions.push(null); }
    }
  });
  await warehouseOutagePage.goto(baseUrl + '/nouvelle-facture.html', { waitUntil: 'domcontentloaded' });
  await warehouseOutagePage.waitForSelector('#l1 .ligne-produit', { timeout: 15000 });
  const warehouseOutageState = await warehouseOutagePage.evaluate(() => ({
    disabled: document.getElementById('entrepot_id').disabled,
    option: document.getElementById('entrepot_id').selectedOptions[0]?.textContent,
    help: document.getElementById('invoice-warehouse-help').textContent
  }));
  assert.deepEqual(warehouseOutageState, {
    disabled: true,
    option: 'Entrepôts indisponibles',
    help: 'Le service des entrepôts est momentanément indisponible. Vous pouvez toujours créer un devis ; une facture nécessite un entrepôt actif.'
  }, 'Une panne des entrepôts doit afficher un état récupérable sans fataliser le formulaire.');
  await warehouseOutagePage.select('#client_id', '1');
  await warehouseOutagePage.select('#l1 .ligne-produit', '2');
  await warehouseOutagePage.$eval('#l1 .ligne-qte', element => {
    element.value = '2';
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await warehouseOutagePage.click('#submit-facture-btn');
  await warehouseOutagePage.waitForFunction(() =>
    document.getElementById('error-box')?.textContent.includes('Veuillez sélectionner un entrepôt de sortie du stock.')
  );
  assert.equal(outageSubmissions.length, 0, 'Une facture ne doit pas être envoyée sans entrepôt valide.');
  await warehouseOutagePage.$eval('input[name="doc_type"][value="devis"]', element => {
    element.checked = true;
    element.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await warehouseOutagePage.click('#submit-facture-btn');
  await warehouseOutagePage.waitForFunction(() =>
    location.pathname.endsWith('/factures.html') && location.search.includes('highlight=987'),
    { timeout: 15000 }
  );
  assert.equal(outageSubmissions.length, 1, 'Le devis doit rester enregistrable lorsque l’API entrepôts échoue.');
  assert.equal(outageSubmissions[0].type, 'devis');
  assert.equal(outageSubmissions[0].entrepot_id, null);
  await warehouseOutagePage.close();

  // Vérifier le choix d'entrepôt pendant la conversion, le focus clavier et Échap.
  await page.goto(baseUrl + '/devis.html', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#devis-body button.btn-primary', { timeout: 15000 });
  await page.$eval('#devis-body button.btn-primary', button => button.click());
  await page.waitForFunction(() => {
    const modal = document.getElementById('quote-warehouse-modal');
    return modal && getComputedStyle(modal).display !== 'none' &&
      document.activeElement?.id === 'quote-warehouse-select';
  }, { timeout: 10000 });
  const quoteWarehouseDialog = await page.evaluate(() => ({
    role: document.getElementById('quote-warehouse-modal').getAttribute('role'),
    modal: document.getElementById('quote-warehouse-modal').getAttribute('aria-modal'),
    hidden: document.getElementById('quote-warehouse-modal').getAttribute('aria-hidden'),
    value: document.getElementById('quote-warehouse-select').value,
    options: document.getElementById('quote-warehouse-select').options.length
  }));
  assert.deepEqual(quoteWarehouseDialog, {
    role: 'dialog', modal: 'true', hidden: 'false', value: '1', options: 3
  }, 'La conversion doit proposer un dialogue accessible avec PRINCIPAL présélectionné.');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('quote-warehouse-modal')).display === 'none');
  assert.equal(await page.evaluate(() => document.body.classList.contains('workspace-modal-open')), false,
    'Échap doit fermer le dialogue et libérer le verrou de focus.');

  async function verifyDocumentPdf(documentId, type) {
    // Reproduire le contexte du worker PDF : sf_token est présent, mais pas sf_user.
    // Le profil et ses préférences doivent venir de GET /auth/me.
    await page.evaluate(() => localStorage.removeItem('sf_user'));
    // Revenir au média écran avant de capturer l’aperçu de chaque document.
    await page.emulateMediaType(null);
    await page.goto(baseUrl + '/facture-detail.html?id=' + documentId, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__docReady === true, { timeout: 15000 });
    await page.waitForSelector('.invoice-doc .sf-document-table tbody tr');
    await page.evaluate(async () => {
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      await Promise.all(Array.from(document.querySelectorAll('#doc img')).map(image =>
        typeof image.decode === 'function' ? image.decode().catch(() => {}) : Promise.resolve()
      ));
    });
    const screenMetrics = await page.evaluate(() => ({
      title: document.title,
      lineCount: document.querySelectorAll('.invoice-doc .sf-document-table tbody tr').length,
      tableWidth: Math.round(document.querySelector('.invoice-doc .sf-document-table').getBoundingClientRect().width),
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
      hasMeta: Boolean(document.querySelector('.invoice-doc .sf-doc-meta')),
      hasTaxDetail: Boolean(document.querySelector('.invoice-doc .sf-doc-tax')),
      hasPaymentBalance: Boolean(document.querySelector('.invoice-doc .sf-payment-balance')),
      hasQuoteAcceptance: Boolean(document.querySelector('.invoice-doc .sf-acceptance-panel')),
      taxRowAmounts: Array.from(document.querySelectorAll('.invoice-doc .sf-doc-tax-row strong')).map(element => element.textContent),
      taxTotalAmount: document.querySelector('.invoice-doc .sf-doc-tax-total strong')?.textContent || '',
      validityLabel: (document.querySelector('.invoice-doc')?.innerText || '').includes('Validité du devis'),
      dueLabel: (document.querySelector('.invoice-doc')?.innerText || '').includes('Échéance'),
      renderedDocumentText: document.querySelector('.invoice-doc')?.innerText || '',
      pageIdentityRulePresent: Boolean(document.getElementById('sf-print-page-identity')?.sheet)
    }));
    assert.equal(screenMetrics.pageIdentityRulePresent, true,
      type + ' : les règles d’identification des marges A4 doivent être préparées.');
    assert.ok(screenMetrics.renderedDocumentText.includes('2026-11-15'),
      type + ' : la date d’émission doit utiliser le format du profil récupéré par /auth/me.');
    assert.ok(screenMetrics.renderedDocumentText.includes('2026-12-15'),
      type + ' : la date d’échéance/validité doit utiliser le format du profil récupéré par /auth/me.');
    assert.equal(screenMetrics.title, type === 'devis' ? 'Devis — Sunupilot' : 'Facture — Sunupilot',
      type + ' : le titre du document et les métadonnées PDF doivent identifier le bon type.');
    assert.ok(screenMetrics.lineCount >= (DATASET === 'worst' || type === 'devis' ? 28 : 8),
      type + ' : toutes les lignes doivent être rendues avant l’impression : ' + JSON.stringify(screenMetrics));
    assert.ok(screenMetrics.documentWidth <= screenMetrics.viewportWidth + 1,
      type + ' : l’aperçu écran ne doit pas élargir la page : ' + JSON.stringify(screenMetrics));
    assert.equal(screenMetrics.hasMeta, true, type + ' : les références du document doivent être visibles.');
    assert.equal(screenMetrics.hasTaxDetail, true, type + ' : le détail TVA multi-taux doit être présent.');
    const parseAmount = (value) => Number(String(value || '')
      .replace(/[\s\u00a0\u202f]/g, '')
      .replace(/[^\d,.-]/g, '')
      .replace(/\./g, '')
      .replace(',', '.'));
    const taxRowsTotal = screenMetrics.taxRowAmounts.reduce((sum, value) => sum + parseAmount(value), 0);
    assert.ok(Math.abs(taxRowsTotal - parseAmount(screenMetrics.taxTotalAmount)) <= 0.011,
      type + ' : le détail TVA par taux doit correspondre au total de TVA : ' + JSON.stringify({
        rows: screenMetrics.taxRowAmounts, total: screenMetrics.taxTotalAmount
      }));
    if (type === 'facture') {
      assert.equal(screenMetrics.hasPaymentBalance, true, 'La facture doit indiquer le solde restant dû.');
      assert.equal(screenMetrics.hasQuoteAcceptance, false, 'Une facture ne doit pas afficher le bon pour accord du devis.');
    } else {
      assert.equal(screenMetrics.validityLabel, true, 'Le devis doit afficher sa date de validité.');
      assert.equal(screenMetrics.dueLabel, false, 'Le devis ne doit pas afficher une échéance de paiement.');
      assert.equal(screenMetrics.hasQuoteAcceptance, true, 'Le devis doit prévoir une zone d’acceptation.');
      assert.equal(screenMetrics.hasPaymentBalance, false, 'Le devis ne doit pas afficher un solde de paiement.');
    }

    await page.screenshot({
      path: path.join(OUTPUT_DIR, 'document-' + type + '-apercu-' + DATASET + '.png'),
      fullPage: true
    });
    await page.emulateMediaType('print');
    // La recette simule volontairement un navigateur hors réseau : les requêtes
    // Google Fonts sont bloquées dans preparePage(). On vérifie donc la pile CSS
    // demandée sans exiger que le fichier distant soit téléchargeable ici.
    const printMetrics = await page.evaluate(() => ({
      toolbarDisplay: getComputedStyle(document.querySelector('.toolbar')).display,
      themeToggleDisplay: document.querySelector('.theme-toggle-flottant')
        ? getComputedStyle(document.querySelector('.theme-toggle-flottant')).display
        : 'none',
      tableHeaderDisplay: getComputedStyle(document.querySelector('.sf-document-table thead')).display,
      pageRule: getComputedStyle(document.querySelector('.invoice-doc')).breakInside,
      overflowX: getComputedStyle(document.querySelector('.invoice-doc')).overflowX,
      tableCellPaddingTop: getComputedStyle(document.querySelector('.sf-document-table tbody td')).paddingTop,
      tableCellLineHeight: getComputedStyle(document.querySelector('.sf-document-table tbody td')).lineHeight,
      documentFontFamily: getComputedStyle(document.querySelector('.invoice-doc')).fontFamily,
      pageIdentityRuleText: Array.from(
        document.getElementById('sf-print-page-identity')?.sheet?.cssRules || []
      ).map(rule => rule.cssText).join('\n')
    }));
    assert.match(printMetrics.pageIdentityRuleText, /@top-left/,
      type + ' : Chromium doit accepter la zone de marge supérieure gauche.');
    assert.match(printMetrics.pageIdentityRuleText, /@top-right/,
      type + ' : Chromium doit accepter la zone de marge supérieure droite.');
    assert.match(printMetrics.pageIdentityRuleText, /@page\s*:first/,
      type + ' : la première page doit conserver uniquement le grand bandeau du modèle.');
    assert.match(printMetrics.pageIdentityRuleText, /content:\s*none/,
      type + ' : le rappel compact doit être masqué sur la première page.');
    assert.ok(printMetrics.pageIdentityRuleText.includes('"SamaFacture — Société de test"'),
      type + ' : le nom de l’entreprise doit être présent dans la marge répétée.');
    assert.ok(printMetrics.pageIdentityRuleText.includes(
      type === 'devis' ? '"DEVIS · DV-2026-0988"' : '"FACTURE · FAC-2026-0987"'
    ), type + ' : le type et le numéro doivent être présents dans la marge répétée.');
    assert.equal(printMetrics.toolbarDisplay, 'none', type + ' : la barre d’outils ne doit jamais être imprimée.');
    assert.equal(printMetrics.themeToggleDisplay, 'none', type + ' : le sélecteur de thème ne doit jamais recouvrir le document imprimé.');
    assert.equal(printMetrics.tableHeaderDisplay, 'table-header-group',
      type + ' : l’en-tête du tableau doit être répété lorsque le document passe sur une nouvelle page.');
    assert.equal(printMetrics.overflowX, 'visible', type + ' : le document ne doit pas être coupé horizontalement à l’impression.');
    assert.equal(printMetrics.tableCellPaddingTop, '6px',
      type + ' : les lignes doivent garder un espacement vertical régulier à l’impression.');
    assert.ok(Math.abs(parseFloat(printMetrics.tableCellLineHeight) - 16.2) < 0.2,
      type + ' : la hauteur de ligne imprimée doit rester confortable sans réduire la police.');
    assert.match(printMetrics.documentFontFamily, /Geist/i,
      type + ' : la pile typographique Geist doit rester prioritaire pour le document imprimé.');

    const pdf = await page.pdf({
      format: 'A4',
      preferCSSPageSize: true,
      printBackground: true,
      scale: 1
    });
    // Puppeteer 25 peut renvoyer un Uint8Array plutôt qu'un Buffer : normaliser
    // avant les conversions texte, sans dépendre de Uint8Array.toString(encoding).
    const pdfBuffer = Buffer.from(pdf);
    assert.equal(pdfBuffer.subarray(0, 5).toString('latin1'), '%PDF-', type + ' : la sortie doit être un vrai fichier PDF.');
    assert.ok(pdfBuffer.length > 5000, type + ' : le PDF doit contenir le document complet.');
    const pdfSource = pdfBuffer.toString('latin1');
    const pages = (pdfSource.match(/\/Type\s*\/Page\b/g) || []).length;
    assert.ok(pages >= 1, type + ' : le PDF doit contenir au moins une page.');
    const documentDoitEtreMultiPage = type === 'devis' || (type === 'facture' && DATASET === 'worst');
    if (documentDoitEtreMultiPage) {
      assert.ok(pages >= 2, type + ' long doit continuer proprement sur plusieurs pages A4. Pages détectées : ' + pages);
      assert.ok(pages <= 3, type + ' long ne doit pas créer une quatrième page quasi vide. Pages détectées : ' + pages);
    }
    fs.writeFileSync(path.join(OUTPUT_DIR, 'document-' + type + '-' + DATASET + '.pdf'), pdfBuffer);
    return { ...screenMetrics, printMetrics, pdfBytes: pdf.length, pdfPages: pages };
  }

  async function verifyAllTemplateBannerGeometry(documentId, type) {
    const titleLabels = type === 'devis' ? ['DEVIS', 'PROPOSITION'] : ['FACTURE'];
    const bannerSelector = '[style*="margin:-40px -40px"], [style*="margin:-8px -8px"]';
    let bannersChecked = 0;
    let logosChecked = 0;
    let qrCodesChecked = 0;
    let signaturesChecked = 0;
    let imagesChecked = 0;
    const templatesChecked = [];

    for (const template of DOCUMENT_TEMPLATES) {
      await page.emulateMediaType(null);
      await page.goto(baseUrl + '/facture-detail.html?id=' + documentId + '&visualTemplate=' + encodeURIComponent(template), {
        waitUntil: 'domcontentloaded'
      });
      await page.waitForFunction((expectedTemplate) =>
        window.__docReady === true && document.getElementById('doc')?.classList.contains('tpl-' + expectedTemplate),
      { timeout: 15000 }, template);
      await page.emulateMediaType('print');

      const geometry = await page.evaluate(({ selector, expectedTitles }) => {
        const documentNode = document.querySelector('.invoice-doc');
        if (!documentNode) return { documentFound: false, banners: [], titlePresent: false, titleBounds: null };
        const bounds = documentNode.getBoundingClientRect();
        const banners = Array.from(documentNode.querySelectorAll(selector)).map(element => {
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return {
            marginTop: Number.parseFloat(style.marginTop) || 0,
            marginLeft: Number.parseFloat(style.marginLeft) || 0,
            marginRight: Number.parseFloat(style.marginRight) || 0,
            leftOverflow: Number((bounds.left - rect.left).toFixed(2)),
            rightOverflow: Number((rect.right - bounds.right).toFixed(2)),
            topOverflow: Number((bounds.top - rect.top).toFixed(2)),
            width: Number(rect.width.toFixed(2))
          };
        });
        // Le titre principal doit être mesuré dans le premier bandeau, pas dans
        // un texte identique des mentions/pieds de page. Deux modèles devis
        // utilisent intentionnellement « PROPOSITION » au lieu de « DEVIS ».
        const headerNode = documentNode.firstElementChild || documentNode;
        const titleCandidates = Array.from(headerNode.querySelectorAll('*')).filter(element => {
          if (element.children.length !== 0) return false;
          const text = (element.textContent || '').trim().normalize('NFKD')
            .replace(/^[^A-Za-zÀ-ÖØ-öø-ÿ0-9]+/, '').trim().toUpperCase();
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return expectedTitles.some(label => text.startsWith(label)) &&
            style.display !== 'none' && style.visibility !== 'hidden' &&
            Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0 &&
            element.getClientRects().length > 0;
        });
        titleCandidates.sort((a, b) =>
          Number.parseFloat(getComputedStyle(b).fontSize) - Number.parseFloat(getComputedStyle(a).fontSize)
        );
        const titleElement = titleCandidates[0] || null;
        const titleRect = titleElement?.getBoundingClientRect();
        // Contrôler le texte via ses véritables ancêtres qui coupent le contenu.
        // Range.getClientRects() renvoie ici des fragments incohérents sur certains
        // moteurs/templates (notamment Épuré), alors que la boîte CSS et le rendu
        // restent dans la page. scrollWidth/scrollHeight ne déclenchent l'alerte que
        // lorsqu'un ancêtre applique réellement un overflow qui peut masquer le texte.
        const clippingOverflow = [];
        let ancestor = titleElement;
        while (ancestor && titleRect) {
          const style = getComputedStyle(ancestor);
          const clipsX = ['hidden', 'clip', 'auto', 'scroll'].includes(style.overflowX);
          const clipsY = ['hidden', 'clip', 'auto', 'scroll'].includes(style.overflowY);
          const ancestorRect = ancestor.getBoundingClientRect();
          // clientLeft/clientTop et clientWidth/clientHeight expriment la boîte
          // réellement visible (hors bordures et barres de défilement). Recaler
          // ces mesures sur getBoundingClientRect pour tenir compte des transforms.
          const scaleX = ancestor.offsetWidth > 0 ? ancestorRect.width / ancestor.offsetWidth : 1;
          const scaleY = ancestor.offsetHeight > 0 ? ancestorRect.height / ancestor.offsetHeight : 1;
          const clipLeft = ancestorRect.left + ancestor.clientLeft * scaleX;
          const clipRight = clipLeft + ancestor.clientWidth * scaleX;
          const clipTop = ancestorRect.top + ancestor.clientTop * scaleY;
          const clipBottom = clipTop + ancestor.clientHeight * scaleY;
          const titleOutsideX = titleRect.left < clipLeft - 0.5 || titleRect.right > clipRight + 0.5;
          const titleOutsideY = titleRect.top < clipTop - 0.5 || titleRect.bottom > clipBottom + 0.5;
          // Pour le titre lui-même, scrollWidth/Height détecte un texte coupé
          // à l'intérieur de sa propre boîte. Pour les parents, on ne signale un
          // overflow que si la boîte du titre franchit vraiment leur zone visible.
          const ownTextOverflowX = ancestor === titleElement &&
            ancestor.scrollWidth > ancestor.clientWidth + 1;
          const ownTextOverflowY = ancestor === titleElement &&
            ancestor.scrollHeight > ancestor.clientHeight + 1;
          if (clipsX && (titleOutsideX || ownTextOverflowX)) {
            clippingOverflow.push({
              axis: 'x',
              element: ancestor.tagName.toLowerCase(),
              className: String(ancestor.className || '').slice(0, 100),
              overflow: style.overflowX,
              scrollSize: ancestor.scrollWidth,
              clientSize: ancestor.clientWidth,
              titleOutsideClip: titleOutsideX
            });
          }
          if (clipsY && (titleOutsideY || ownTextOverflowY)) {
            clippingOverflow.push({
              axis: 'y',
              element: ancestor.tagName.toLowerCase(),
              className: String(ancestor.className || '').slice(0, 100),
              overflow: style.overflowY,
              scrollSize: ancestor.scrollHeight,
              clientSize: ancestor.clientHeight,
              titleOutsideClip: titleOutsideY
            });
          }
          if (ancestor === documentNode) break;
          ancestor = ancestor.parentElement;
        }
        const firstBannerRect = banners.length
          ? documentNode.querySelector(selector)?.getBoundingClientRect()
          : null;
        const titleElementOutsideBanner = Boolean(firstBannerRect && titleRect && (
          titleRect.left < firstBannerRect.left - 0.5 ||
          titleRect.right > firstBannerRect.right + 0.5 ||
          titleRect.top < firstBannerRect.top - 0.5 ||
          titleRect.bottom > firstBannerRect.bottom + 0.5
        ));
        return {
          documentFound: true,
          documentWidth: Number(bounds.width.toFixed(2)),
          lineCount: documentNode.querySelectorAll('.sf-document-table tbody tr').length,
          titlePresent: titleCandidates.length > 0,
          titleCandidates: titleCandidates.slice(0, 5).map(element => {
            const rect = element.getBoundingClientRect();
            return {
              text: (element.textContent || '').trim().slice(0, 80),
              fontSize: getComputedStyle(element).fontSize,
              left: Number(rect.left.toFixed(2)),
              right: Number(rect.right.toFixed(2)),
              top: Number(rect.top.toFixed(2))
            };
          }),
          titleBounds: titleRect ? {
            leftOverflow: Number((bounds.left - titleRect.left).toFixed(2)),
            rightOverflow: Number((titleRect.right - bounds.right).toFixed(2)),
            topOverflow: Number((bounds.top - titleRect.top).toFixed(2)),
            clippingOverflow,
            titleElementOutsideBanner
          } : null,
          consolidePrintMetrics: (() => {
            const header = documentNode.querySelector('.sf-consolide-header');
            if (!header) return null;
            const style = selector => {
              const node = documentNode.querySelector(selector);
              return node ? getComputedStyle(node) : null;
            };
            const headerStyle = getComputedStyle(header);
            const metaStyle = style('.sf-consolide-meta');
            const clientStyle = style('.sf-consolide-client');
            const docMetaStyle = style('.sf-doc-meta-consolide');
            const totalsStyle = style('.sf-consolide-totals');
            const footerStyle = style('.sf-consolide-footer');
            const extrasStyle = style('.sf-doc-extras-consolide');
            return {
              headerPaddingTop: headerStyle.paddingTop,
              headerMarginBottom: headerStyle.marginBottom,
              metaMarginBottom: metaStyle?.marginBottom || null,
              clientMarginBottom: clientStyle?.marginBottom || null,
              docMetaPaddingTop: docMetaStyle?.paddingTop || null,
              totalsMarginTop: totalsStyle?.marginTop || null,
              footerMarginTop: footerStyle?.marginTop || null,
              extrasMarginTop: extrasStyle?.marginTop || null,
              extrasGap: extrasStyle?.rowGap || extrasStyle?.gap || null
            };
          })(),
          signaturePrintMetrics: (() => {
            const style = selector => {
              const node = documentNode.querySelector(selector);
              return node ? getComputedStyle(node) : null;
            };
            const header = style('.sf-signature-header');
            const meta = style('.sf-signature-meta');
            const references = style('.sf-signature-references');
            const totals = style('.sf-signature-totals');
            const footer = style('.sf-signature-footer');
            const docMeta = style('.sf-doc-meta-signature');
            const extras = style('.sf-doc-extras-signature');
            const panel = style('.sf-doc-extras-signature .sf-extra-panel');
            return {
              headerPaddingTop: header?.paddingTop || null,
              headerMarginBottom: header?.marginBottom || null,
              metaGap: meta?.columnGap || meta?.gap || null,
              metaMarginBottom: meta?.marginBottom || null,
              referencePaddingTop: references?.paddingTop || null,
              totalsMarginTop: totals?.marginTop || null,
              footerMarginTop: footer?.marginTop || null,
              docMetaPaddingTop: docMeta?.paddingTop || null,
              extrasMarginTop: extras?.marginTop || null,
              panelPaddingTop: panel?.paddingTop || null
            };
          })(),
          platinePrintMetrics: (() => {
            const style = selector => {
              const node = documentNode.querySelector(selector);
              return node ? getComputedStyle(node) : null;
            };
            const header = style('.sf-platine-header');
            const meta = style('.sf-platine-meta');
            const docMeta = style('.sf-doc-meta-platine');
            const tableCell = style('.sf-platine-table tbody td');
            const totals = style('.sf-platine-totals');
            const footer = style('.sf-platine-footer');
            const extras = style('.sf-doc-extras-platine');
            const acceptance = style('.sf-doc-extras-platine .sf-acceptance-panel');
            const acceptanceCopy = style('.sf-doc-extras-platine .sf-acceptance-copy');
            const acceptanceGrid = style('.sf-doc-extras-platine .sf-acceptance-grid');
            const signField = style('.sf-doc-extras-platine .sf-sign-field');
            const signLine = style('.sf-doc-extras-platine .sf-sign-line');
            const tax = style('.sf-doc-tax-platine');
            const taxRow = style('.sf-doc-tax-row');
            const taxTotal = style('.sf-doc-tax-total');
            const totalRow = style('.sf-platine-totals .sf-total-row');
            const grandTotal = style('.sf-platine-totals .sf-total-row.sf-total-grand');
            const qr = style('.sf-platine-verification img[alt="QR code de vérification"]');
            const stamp = style('.sf-platine-verification .stamp');
            const extraPanel = style('.sf-doc-extras-platine .sf-extra-panel:not(.sf-acceptance-panel)');
            return {
              headerPaddingBottom: header?.paddingBottom || null,
              headerMarginBottom: header?.marginBottom || null,
              metaMarginBottom: meta?.marginBottom || null,
              docMetaPaddingTop: docMeta?.paddingTop || null,
              tableFontSize: tableCell?.fontSize || null,
              tableLineHeight: tableCell?.lineHeight || null,
              tablePaddingTop: tableCell?.paddingTop || null,
              tablePaddingBottom: tableCell?.paddingBottom || null,
              totalsMarginTop: totals?.marginTop || null,
              footerMarginTop: footer?.marginTop || null,
              qrWidth: qr?.width || null,
              stampWidth: stamp?.width || null,
              taxMarginTop: tax?.marginTop || null,
              taxPaddingTop: tax?.paddingTop || null,
              taxRowPaddingTop: taxRow?.paddingTop || null,
              taxTotalPaddingTop: taxTotal?.paddingTop || null,
              totalRowPaddingTop: totalRow?.paddingTop || null,
              grandTotalPaddingTop: grandTotal?.paddingTop || null,
              extrasMarginTop: extras?.marginTop || null,
              extraPanelPaddingTop: extraPanel?.paddingTop || null,
              acceptancePaddingTop: acceptance?.paddingTop || null,
              acceptanceCopyMarginBottom: acceptanceCopy?.marginBottom || null,
              acceptanceGridGap: acceptanceGrid?.rowGap || acceptanceGrid?.gap || null,
              signFieldGap: signField?.rowGap || signField?.gap || null,
              signLineHeight: signLine?.height || null
            };
          })(),
          techPrintMetrics: (() => {
            const style = selector => {
              const node = documentNode.querySelector(selector);
              return node ? getComputedStyle(node) : null;
            };
            const header = style('.sf-tech-header');
            const meta = style('.sf-tech-meta');
            const client = style('.sf-tech-client');
            const tableCell = style('.sf-tech-table tbody td');
            const totals = style('.sf-tech-totals');
            return {
              headerPaddingTop: header?.paddingTop || null,
              headerPaddingBottom: header?.paddingBottom || null,
              headerMarginBottom: header?.marginBottom || null,
              metaMarginBottom: meta?.marginBottom || null,
              clientPaddingTop: client?.paddingTop || null,
              clientMarginBottom: client?.marginBottom || null,
              tableFontSize: tableCell?.fontSize || null,
              tableLineHeight: tableCell?.lineHeight || null,
              tablePaddingTop: tableCell?.paddingTop || null,
              tablePaddingBottom: tableCell?.paddingBottom || null,
              totalsMarginTop: totals?.marginTop || null
            };
          })(),
          luxePrintMetrics: (() => {
            const style = selector => {
              const node = documentNode.querySelector(selector);
              return node ? getComputedStyle(node) : null;
            };
            const header = style('.sf-luxe-header');
            const client = style('.sf-luxe-client-grid');
            const clientPanel = style('.sf-luxe-client-grid > div:first-child');
            const tableCell = style('.sf-luxe-table tbody td');
            const totals = style('.sf-luxe-totals');
            return {
              headerPaddingTop: header?.paddingTop || null,
              headerPaddingBottom: header?.paddingBottom || null,
              headerMarginBottom: header?.marginBottom || null,
              clientGap: client?.columnGap || client?.gap || null,
              clientMarginBottom: client?.marginBottom || null,
              clientPanelPaddingTop: clientPanel?.paddingTop || null,
              tableFontSize: tableCell?.fontSize || null,
              tableLineHeight: tableCell?.lineHeight || null,
              tablePaddingTop: tableCell?.paddingTop || null,
              tablePaddingBottom: tableCell?.paddingBottom || null,
              totalsMarginTop: totals?.marginTop || null
            };
          })(),
          majestePrintMetrics: (() => {
            const style = selector => {
              const node = documentNode.querySelector(selector);
              return node ? getComputedStyle(node) : null;
            };
            const tableCell = style('.sf-document-table tbody td');
            const footer = style('.sf-doc-footer');
            const qr = style('.sf-doc-footer img[alt="QR code de vérification"]');
            const stamp = style('.sf-doc-footer .stamp');
            const extras = style('.sf-doc-extras-majeste');
            return {
              tableFontSize: tableCell?.fontSize || null,
              tableLineHeight: tableCell?.lineHeight || null,
              tablePaddingTop: tableCell?.paddingTop || null,
              tablePaddingBottom: tableCell?.paddingBottom || null,
              footerMarginTop: footer?.marginTop || null,
              qrWidth: qr?.width || null,
              stampWidth: stamp?.width || null,
              extrasMarginTop: extras?.marginTop || null
            };
          })(),
          platineTaxModifierPresent: Boolean(documentNode.querySelector('.sf-doc-tax-platine')),
          banners
        };
      }, { selector: bannerSelector, expectedTitles: titleLabels });

      assert.equal(geometry.documentFound, true, type + '/' + template + ' : document introuvable.');
      assert.ok(geometry.documentWidth > 0, type + '/' + template + ' : largeur imprimée nulle.');
      assert.ok(geometry.lineCount >= 28,
        type + '/' + template + ' : les 28 lignes longues doivent être rendues avant impression (lignes=' + geometry.lineCount + ').');
      assert.equal(geometry.titlePresent, true, type + '/' + template + ' : titre principal (' + titleLabels.join(' / ') + ') absent du bandeau.');
      assert.equal(geometry.platineTaxModifierPresent, template === 'platine',
        type + '/' + template + ' : le compactage TVA doit être réservé au seul modèle Platine.');
      if (template === 'consolide') {
        const metrics = geometry.consolidePrintMetrics;
        assert.ok(metrics, type + '/consolide : les règles d’impression compactes doivent être actives.');
        assert.equal(metrics.headerPaddingTop, '17px', type + '/consolide : padding du bandeau imprimé.');
        assert.equal(metrics.headerMarginBottom, '15px', type + '/consolide : marge après le bandeau imprimé.');
        assert.equal(metrics.metaMarginBottom, '12px', type + '/consolide : marge des cartes de métadonnées.');
        assert.equal(metrics.clientMarginBottom, '12px', type + '/consolide : marge du bloc client.');
        assert.equal(metrics.docMetaPaddingTop, '8px', type + '/consolide : padding des références du document.');
        assert.equal(metrics.totalsMarginTop, '12px', type + '/consolide : marge du bloc des totaux.');
        assert.equal(metrics.footerMarginTop, '20px', type + '/consolide : marge du pied de page.');
        assert.equal(metrics.extrasMarginTop, '10px', type + '/consolide : marge des compléments.');
        assert.equal(metrics.extrasGap, '6px', type + '/consolide : espacement des compléments.');
      }
      if (template === 'signature') {
        const metrics = geometry.signaturePrintMetrics;
        assert.ok(metrics, type + '/signature : les règles A4 ciblées doivent être actives.');
        assert.equal(metrics.headerPaddingTop, '16px', type + '/signature : padding du bandeau imprimé.');
        assert.equal(metrics.headerMarginBottom, '14px', type + '/signature : marge après le bandeau.');
        assert.equal(metrics.metaGap, '12px', type + '/signature : espacement du bloc destinataire/références.');
        assert.equal(metrics.metaMarginBottom, '12px', type + '/signature : marge du bloc de références.');
        assert.equal(metrics.referencePaddingTop, '8px', type + '/signature : padding des références.');
        assert.equal(metrics.totalsMarginTop, '12px', type + '/signature : marge des totaux.');
        assert.equal(metrics.footerMarginTop, '16px', type + '/signature : marge du pied de document.');
        assert.equal(metrics.docMetaPaddingTop, '8px', type + '/signature : padding des références communes.');
        assert.equal(metrics.extrasMarginTop, '10px', type + '/signature : marge des compléments.');
        assert.equal(metrics.panelPaddingTop, '8px', type + '/signature : padding des panneaux complémentaires.');
      }
      if (template === 'platine') {
        const metrics = geometry.platinePrintMetrics;
        assert.ok(metrics, type + '/platine : les règles A4 ciblées doivent être actives.');
        assert.equal(metrics.headerPaddingBottom, '12px', type + '/platine : padding inférieur du bandeau.');
        assert.equal(metrics.headerMarginBottom, '14px', type + '/platine : marge après le bandeau.');
        assert.equal(metrics.metaMarginBottom, '12px', type + '/platine : marge des références client.');
        assert.equal(metrics.docMetaPaddingTop, '7px', type + '/platine : padding des références documentaires.');
        assert.equal(metrics.tableFontSize, '12px', type + '/platine : conserver une typographie de tableau à 9 pt.');
        assert.equal(metrics.tableLineHeight, '13.8px', type + '/platine : interligne A4 compact mais lisible.');
        assert.equal(metrics.tablePaddingTop, '1px', type + '/platine : padding supérieur compact des lignes.');
        assert.equal(metrics.tablePaddingBottom, '1px', type + '/platine : padding inférieur compact des lignes.');
        assert.equal(metrics.totalsMarginTop, '8px', type + '/platine : marge du bloc des totaux.');
        assert.equal(metrics.footerMarginTop, '8px', type + '/platine : marge du bloc QR et signature.');
        assert.equal(metrics.extrasMarginTop, '6px', type + '/platine : marge des compléments.');
        assert.equal(metrics.qrWidth, '52px', type + '/platine : QR réduit sans retirer le code.');
        assert.equal(metrics.stampWidth, '56px', type + '/platine : cachet conservé et compact.');
        assert.equal(metrics.taxMarginTop, '8px', type + '/platine : marge du bloc TVA.');
        assert.equal(metrics.taxPaddingTop, '8px', type + '/platine : padding du bloc TVA.');
        assert.equal(metrics.taxRowPaddingTop, '2px', type + '/platine : espacement des lignes de TVA.');
        assert.equal(metrics.taxTotalPaddingTop, '5px', type + '/platine : séparation du total TVA.');
        assert.equal(metrics.totalRowPaddingTop, '4px', type + '/platine : espacement des lignes de totaux.');
        assert.equal(metrics.grandTotalPaddingTop, '7px', type + '/platine : hiérarchie du total TTC conservée.');
        assert.equal(metrics.extraPanelPaddingTop, '8px', type + '/platine : panneau de conditions compact.');
        if (type === 'devis') {
          assert.equal(metrics.acceptanceCopyMarginBottom, '6px', type + '/platine : respiration du texte d’acceptation.');
          assert.equal(metrics.acceptanceGridGap, '10px', type + '/platine : champs d’acceptation alignés.');
          assert.equal(metrics.signFieldGap, '10px', type + '/platine : espace des libellés de signature.');
          assert.equal(metrics.signLineHeight, '18px', type + '/platine : lignes de signature conservées.');
        }
        if (type !== 'devis') {
          assert.equal(metrics.acceptancePaddingTop, null, 'facture/platine : aucun panneau d’acceptation de devis ne doit être rendu.');
        }
      }
      if (template === 'tech') {
        const metrics = geometry.techPrintMetrics;
        assert.ok(metrics, type + '/tech : règles de compactage A4 ciblées présentes.');
        assert.equal(metrics.headerPaddingTop, '17px', type + '/tech : padding haut du bandeau.');
        assert.equal(metrics.headerPaddingBottom, '16px', type + '/tech : padding bas du bandeau.');
        assert.equal(metrics.headerMarginBottom, '14px', type + '/tech : marge après bandeau.');
        assert.equal(metrics.metaMarginBottom, '12px', type + '/tech : marge des métadonnées.');
        assert.equal(metrics.clientPaddingTop, '9px', type + '/tech : padding client.');
        assert.equal(metrics.clientMarginBottom, '12px', type + '/tech : marge après client.');
        assert.equal(metrics.tableFontSize, '12.6667px', type + '/tech : taille lisible de tableau 9.5 pt.');
        assert.equal(metrics.tableLineHeight, '15px', type + '/tech : interligne compact.');
        assert.equal(metrics.tablePaddingTop, '2px', type + '/tech : padding vertical haut.');
        assert.equal(metrics.tablePaddingBottom, '2px', type + '/tech : padding vertical bas.');
        assert.equal(metrics.totalsMarginTop, '12px', type + '/tech : marge des totaux.');
      }
      if (template === 'majeste') {
        const metrics = geometry.majestePrintMetrics;
        assert.ok(metrics, type + '/majeste : règles A4 compactes ciblées actives.');
        assert.equal(metrics.tableFontSize, '12px', type + '/majeste : la police du tableau reste à 9 pt.');
        assert.equal(metrics.tableLineHeight, '13.8px', type + '/majeste : interligne A4 resserré, police de 9 pt conservée.');
        assert.equal(metrics.tablePaddingTop, '1px', type + '/majeste : padding supérieur compact des lignes.');
        assert.equal(metrics.tablePaddingBottom, '1px', type + '/majeste : padding inférieur compact des lignes.');
        assert.equal(metrics.footerMarginTop, '12px', type + '/majeste : marge compacte du pied de page.');
        assert.equal(metrics.qrWidth, '52px', type + '/majeste : QR code compact sans perte de lisibilité.');
        assert.equal(metrics.stampWidth, '64px', type + '/majeste : cachet compact.');
        assert.equal(metrics.extrasMarginTop, '6px', type + '/majeste : marge des compléments.');
      }
      if (template === 'luxe') {
        const metrics = geometry.luxePrintMetrics;
        assert.ok(metrics, type + '/luxe : les règles A4 ciblées doivent être actives.');
        assert.equal(metrics.headerPaddingTop, '20px', type + '/luxe : padding supérieur du bandeau.');
        assert.equal(metrics.headerPaddingBottom, '18px', type + '/luxe : padding inférieur du bandeau.');
        assert.equal(metrics.headerMarginBottom, '16px', type + '/luxe : marge après le bandeau.');
        assert.equal(metrics.clientGap, '14px', type + '/luxe : espacement du bloc client.');
        assert.equal(metrics.clientMarginBottom, '14px', type + '/luxe : marge après le bloc client.');
        assert.equal(metrics.clientPanelPaddingTop, '10px', type + '/luxe : padding de la carte client.');
        assert.equal(metrics.tableFontSize, '12px', type + '/luxe : conserver une typographie à 9 pt.');
        assert.equal(metrics.tableLineHeight, '15px', type + '/luxe : interligne A4 compact et lisible.');
        assert.equal(metrics.tablePaddingTop, '3px', type + '/luxe : padding supérieur compact des lignes.');
        assert.equal(metrics.tablePaddingBottom, '3px', type + '/luxe : padding inférieur compact des lignes.');
        assert.equal(metrics.totalsMarginTop, '14px', type + '/luxe : marge du bloc des totaux.');
      }
      if (geometry.titleBounds) {
        assert.ok(geometry.titleBounds.leftOverflow <= 0.5 && geometry.titleBounds.rightOverflow <= 0.5 && geometry.titleBounds.topOverflow <= 0.5,
          type + '/' + template + ' : titre principal hors de la zone du document : ' + JSON.stringify({ bounds: geometry.titleBounds, candidates: geometry.titleCandidates }));
        assert.deepEqual(geometry.titleBounds.clippingOverflow, [],
          type + '/' + template + ' : aucun ancêtre du titre ne doit couper son texte par overflow : ' + JSON.stringify(geometry.titleBounds));
        if (geometry.banners.length) {
          assert.equal(geometry.titleBounds.titleElementOutsideBanner, false,
            type + '/' + template + ' : la boîte du titre doit rester dans le bandeau : ' + JSON.stringify(geometry.titleBounds));
        }
      }
      for (const banner of geometry.banners) {
        assert.ok(Math.abs(banner.marginTop) <= 0.5 && Math.abs(banner.marginLeft) <= 0.5 && Math.abs(banner.marginRight) <= 0.5,
          type + '/' + template + ' : les marges négatives du bandeau doivent être neutralisées en print : ' + JSON.stringify(banner));
        assert.ok(banner.leftOverflow <= 0.5 && banner.rightOverflow <= 0.5 && banner.topOverflow <= 0.5,
          type + '/' + template + ' : bandeau hors de la zone imprimable : ' + JSON.stringify(banner));
      }
      // Charger et mesurer les images embarquées (logo, QR code, signature).
      // Les sources sont des PNG data: locaux : aucune dépendance réseau.
      const imageMetrics = await page.evaluate(async () => {
        const nodes = Array.from(document.querySelectorAll('.invoice-doc img'));
        const images = await Promise.all(nodes.map(async image => {
          if (typeof image.decode === 'function') {
            try { await image.decode(); } catch (_) { /* l'assertion signale l'image invalide */ }
          }
          const rect = image.getBoundingClientRect();
          return {
            alt: image.alt || '',
            complete: image.complete,
            naturalWidth: image.naturalWidth,
            naturalHeight: image.naturalHeight,
            width: Number(rect.width.toFixed(2)),
            height: Number(rect.height.toFixed(2))
          };
        }));
        return {
          images,
          logos: images.filter(image => image.alt === 'Logo').length,
          qrCodes: images.filter(image => image.alt === 'QR code de vérification').length,
          signatures: images.filter(image => image.alt === 'Signature').length
        };
      });
      assert.ok(imageMetrics.logos > 0,
        type + '/' + template + ' : le logo réel de test doit être rendu.');
      assert.ok(imageMetrics.images.every(image => image.complete && image.naturalWidth > 0 && image.naturalHeight > 0 && image.width > 0 && image.height > 0),
        type + '/' + template + ' : chaque logo, QR code ou signature présent doit être chargé et visible : ' + JSON.stringify(imageMetrics.images));
      logosChecked += imageMetrics.logos;
      qrCodesChecked += imageMetrics.qrCodes;
      signaturesChecked += imageMetrics.signatures;
      imagesChecked += imageMetrics.images.length;

      // Générer le PDF réel de chaque modèle (pas seulement mesurer le DOM écran).
      // La fixture worst contient 28 lignes longues pour les factures et les devis.
      const pdf = Buffer.from(await page.pdf({
        format: 'A4',
        preferCSSPageSize: true,
        printBackground: true,
        scale: 1
      }));
      assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-',
        type + '/' + template + ' : la génération PDF doit produire un vrai fichier.');
      assert.ok(pdf.length > 5000,
        type + '/' + template + ' : le PDF doit contenir le document complet.');
      const pdfPages = (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
      if (pdfPages > 3) {
        const diagnosticName = 'diagnostic-template-' + type + '-' + template + '-pages-' + pdfPages + '.pdf';
        fs.writeFileSync(path.join(OUTPUT_DIR, diagnosticName), pdf);
        console.error('PDF de diagnostic enregistré : ' + diagnosticName);
      }
      assert.ok(pdfPages >= 2,
        type + '/' + template + ' : 28 lignes doivent occuper plusieurs pages A4 (pages=' + pdfPages + ').');
      assert.ok(pdfPages <= 3,
        type + '/' + template + ' : la pagination longue ne doit pas créer plus de trois pages (pages=' + pdfPages + ').');

      bannersChecked += geometry.banners.length;
      templatesChecked.push({
        template,
        banners: geometry.banners.length,
        lineCount: geometry.lineCount,
        logoImages: imageMetrics.logos,
        qrCodes: imageMetrics.qrCodes,
        signatureImages: imageMetrics.signatures,
        imagesLoaded: imageMetrics.images.length,
        pdfBytes: pdf.length,
        pdfPages
      });
    }
    assert.ok(bannersChecked > 0, type + ' : la recette doit avoir rencontré et mesuré les bandeaux historiques à marges négatives.');
    assert.ok(logosChecked >= DOCUMENT_TEMPLATES.length,
      type + ' : le logo doit être chargé sur chacun des modèles.');
    assert.ok(qrCodesChecked > 0, type + ' : au moins un modèle doit charger et afficher le QR code.');
    assert.ok(signaturesChecked > 0, type + ' : au moins un modèle doit charger et afficher la signature.');
    return {
      templateCount: templatesChecked.length,
      bannersChecked,
      images: { logosChecked, qrCodesChecked, signaturesChecked, imagesChecked },
      templates: templatesChecked
    };
  }

  const invoicePdf = await verifyDocumentPdf(987, 'facture');
  const quotePdf = await verifyDocumentPdf(988, 'devis');
  const templateBannerGeometry = DATASET === 'worst' ? {
    facture: await verifyAllTemplateBannerGeometry(987, 'facture'),
    devis: await verifyAllTemplateBannerGeometry(988, 'devis')
  } : { skipped: 'Mesure exhaustive réservée au dataset worst.' };
  await page.close();
  return {
    invoiceCreation: 'ok',
    quoteCreation: 'ok',
    totalWithDiscountVatAndDelivery: 20380,
    invoicePrint: invoicePdf,
    quotePrint: quotePdf,
    templateBannerGeometry,
    screenshots: 2,
    pdfFiles: 2
  };
}

async function capturePublicPages(browser, baseUrl, fixtures, screenshotsDir) {
  const captures = [];
  const viewports = VIEWPORTS;
  for (const file of ['index.html', 'login.html']) {
    const name = file === 'index.html' ? 'accueil' : 'connexion';
    for (const viewport of viewports) {
      const page = await preparePage(browser, baseUrl, fixtures, true);
      const pageErrors = [];
      page.on('pageerror', error => pageErrors.push(error.message));
      try {
        await page.evaluate(() => {
          localStorage.removeItem('sf_token');
          localStorage.removeItem('sf_user');
        });
        await page.setViewport({ width: viewport.width, height: viewport.height, deviceScaleFactor: 1 });
        await page.goto(baseUrl + '/' + file, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector(file === 'index.html' ? '.lp-hero' : '#login-form', { timeout: 15000 });
        await page.evaluate(() => document.fonts && document.fonts.ready);
        await new Promise(resolve => setTimeout(resolve, 120));
        const metrics = await page.evaluate(() => ({
          viewport: window.innerWidth,
          document: document.documentElement.scrollWidth,
          body: document.body.scrollWidth,
          title: document.title
        }));
        assert.ok(metrics.document <= metrics.viewport + 1,
          name + ' déborde horizontalement à ' + viewport.width + 'px : ' + JSON.stringify(metrics));
        assert.ok(metrics.body <= metrics.viewport + 1,
          name + ' élargit le body à ' + viewport.width + 'px : ' + JSON.stringify(metrics));
        assert.deepEqual(pageErrors, [], name + ' a généré des erreurs JavaScript : ' + pageErrors.join(' | '));
        const filename = name + '-' + viewport.name + '-' + DATASET + '.png';
        await page.screenshot({ path: path.join(screenshotsDir, filename), fullPage: true, captureBeyondViewport: true });
        captures.push({ page: name, viewport: viewport.name, width: viewport.width, horizontalOverflow: false });
      } finally {
        await page.close();
      }
    }
  }
  return captures;
}


async function verifyTopbarMobileTouch(browser, baseUrl, fixtures) {
  const page = await preparePage(browser, baseUrl, fixtures, false);
  const viewport = { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
  const screenshot = 'sunupilot-topbar-mobile-touch-390-dpr3.png';

  try {
    await page.setViewport(viewport);
    await page.goto(baseUrl + '/dashboard.html', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#workspace-notification-toggle', { timeout: 10000 });
    await page.waitForSelector('#dernieres-factures-body tr:not(.row-skeleton)', { timeout: 15000 });

    const initial = await page.evaluate(() => {
      const definitions = [
        { name: 'notifications', selector: '#workspace-notification-toggle' },
        { name: 'theme', selector: '.app-topbar-quick-actions .theme-toggle-btn' },
        { name: 'localization', selector: '.app-topbar-localization' },
        { name: 'logout', selector: '.app-topbar-logout' }
      ];
      const search = document.querySelector('.app-topbar-search input');
      return {
        viewport: window.innerWidth,
        height: window.innerHeight,
        dpr: window.devicePixelRatio,
        touch: navigator.maxTouchPoints > 0,
        coarsePointer: window.matchMedia('(pointer: coarse)').matches,
        documentWidth: document.documentElement.scrollWidth,
        searchFontSize: search ? Number.parseFloat(getComputedStyle(search).fontSize) : 0,
        controls: definitions.map(definition => {
          const element = document.querySelector(definition.selector);
          const rect = element?.getBoundingClientRect();
          return {
            name: definition.name,
            found: Boolean(element),
            label: element?.getAttribute('aria-label') || '',
            width: rect ? Math.round(rect.width * 10) / 10 : 0,
            height: rect ? Math.round(rect.height * 10) / 10 : 0,
            left: rect ? Math.round(rect.left * 10) / 10 : -1,
            right: rect ? Math.round(rect.right * 10) / 10 : -1,
            top: rect ? Math.round(rect.top * 10) / 10 : -1,
            bottom: rect ? Math.round(rect.bottom * 10) / 10 : -1
          };
        })
      };
    });

    assert.equal(initial.viewport, viewport.width, 'La barre doit être testée sur 390 px CSS.');
    assert.equal(initial.height, viewport.height, 'La hauteur mobile doit être de 844 px.');
    assert.equal(initial.dpr, 3, 'La recette doit simuler un écran mobile haute densité.');
    assert.equal(initial.touch, true, 'Chromium doit exposer les événements tactiles.');
    assert.equal(initial.coarsePointer, true, 'La recette doit utiliser un pointeur tactile.');
    assert.ok(initial.documentWidth <= initial.viewport + 1,
      'La barre ne doit pas élargir la page sur mobile : ' + JSON.stringify(initial));
    assert.equal(initial.searchFontSize, 16,
      'Le champ de recherche doit conserver 16 px pour éviter le zoom automatique des navigateurs mobiles.');

    for (const control of initial.controls) {
      assert.equal(control.found, true, 'Commande supérieure absente : ' + control.name);
      assert.ok(control.label.length > 0, 'Commande supérieure sans nom accessible : ' + control.name);
      assert.ok(control.width >= 44 && control.height >= 44,
        'La cible tactile doit mesurer au moins 44 × 44 px : ' + JSON.stringify(control));
      assert.ok(control.left >= -1 && control.right <= initial.viewport + 1 &&
        control.top >= -1 && control.bottom <= initial.height + 1,
        'La commande tactile doit rester entièrement visible : ' + JSON.stringify(control));
    }

    const initialTheme = await page.evaluate(() =>
      document.documentElement.getAttribute('data-theme')
    );
    await page.tap('.app-topbar-quick-actions .theme-toggle-btn');
    await page.waitForFunction(previousTheme =>
      document.documentElement.getAttribute('data-theme') !== previousTheme
    , { timeout: 5000 }, initialTheme);
    const changedTheme = await page.evaluate(() =>
      document.documentElement.getAttribute('data-theme')
    );
    assert.notEqual(changedTheme, initialTheme,
      'Le bouton de thème doit réagir à un appui tactile.');

    await page.tap('#workspace-notification-toggle');
    await page.waitForFunction(() => {
      const panel = document.getElementById('workspace-notification-panel');
      return panel && !panel.hidden;
    }, { timeout: 5000 });
    const notificationPanel = await page.$eval('#workspace-notification-panel', element => {
      const rect = element.getBoundingClientRect();
      const visual = window.visualViewport;
      const left = visual ? visual.offsetLeft : 0;
      const top = visual ? visual.offsetTop : 0;
      const right = left + (visual ? visual.width : window.innerWidth);
      const bottom = top + (visual ? visual.height : window.innerHeight);
      return {
        visible: !element.hidden,
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
        viewportLeft: left,
        viewportRight: right,
        viewportTop: top,
        viewportBottom: bottom,
        height: rect.height
      };
    });
    assert.equal(notificationPanel.visible, true,
      'Un appui tactile doit ouvrir le centre de notifications.');
    assert.ok(notificationPanel.height > 0 &&
      notificationPanel.left >= notificationPanel.viewportLeft - 1 &&
      notificationPanel.right <= notificationPanel.viewportRight + 1 &&
      notificationPanel.top >= notificationPanel.viewportTop - 1 &&
      notificationPanel.bottom <= notificationPanel.viewportBottom + 1,
      'Le panneau de notifications doit rester dans le viewport mobile : ' +
      JSON.stringify(notificationPanel));

    await page.screenshot({
      path: path.join(OUTPUT_DIR, screenshot),
      fullPage: false
    });

    await page.tap('#workspace-notification-toggle');
    await page.waitForFunction(() => {
      const panel = document.getElementById('workspace-notification-panel');
      return panel && panel.hidden;
    }, { timeout: 5000 });

    const localizationHref = await page.$eval('.app-topbar-localization', element =>
      element.getAttribute('href')
    );
    assert.equal(localizationHref, 'internationalisation.html',
      'Le raccourci tactile Pays, langue et devise doit conserver sa destination.');
    await page.tap('.app-topbar-localization');
    await page.waitForFunction(() =>
      location.pathname.endsWith('/internationalisation.html')
    , { timeout: 10000 });
    await page.waitForSelector('#save-localization', { timeout: 10000 });

    return {
      viewport: initial.viewport,
      height: initial.height,
      deviceScaleFactor: initial.dpr,
      touch: initial.touch,
      searchFontSize: initial.searchFontSize,
      targetMinimum: '44x44',
      controls: initial.controls,
      themeChanged: changedTheme,
      notificationPanel,
      screenshot
    };
  } finally {
    await page.close();
  }
}

async function verifyQrVerificationPage(browser, baseUrl, fixtures, screenshots) {
  const page = await preparePage(browser, baseUrl, fixtures, false);
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));

  try {
    await page.setViewport({ width: 320, height: 812, deviceScaleFactor: 1 });
    await page.evaluate(() => localStorage.removeItem('sf_token'));
    await page.goto(baseUrl + '/verifier.html?id=987&code=0123456789', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => {
      const text = document.getElementById('result-card')?.innerText || '';
      return text.includes('FACTURE AUTHENTIQUE') &&
        text.includes('réservé à une session autorisée');
    }, { timeout: 15000 });

    const publicInvoice = await page.evaluate(() => {
      const card = document.getElementById('result-card');
      const lineValue = label => {
        const row = Array.from(card.querySelectorAll('div')).find(element =>
          element.children.length === 2 &&
          element.children[0].tagName === 'SPAN' &&
          element.children[0].textContent.trim() === label
        );
        return row?.children[1]?.textContent.trim() || '';
      };
      const rect = card.getBoundingClientRect();
      return {
        stamp: card.querySelector('[role="status"] strong')?.textContent.trim() || '',
        heading: card.querySelector('h1')?.textContent.trim() || '',
        total: lineValue('TTC initial'),
        paid: lineValue('Montant encaissé net'),
        balance: lineValue('Solde dû'),
        partialPayment: card.innerText.includes('Paiement partiel'),
        verificationTimestamp: card.querySelector('time[datetime]')?.getAttribute('datetime') || '',
        downloadButtonVisible: Boolean(card.querySelector('button')),
        restrictedMessage: card.innerText.includes('réservé à une session autorisée'),
        cardWithinViewport: rect.left >= -1 && rect.right <= window.innerWidth + 1,
        themeToggleOutsideCard: (() => {
          const toggle = document.querySelector('.theme-toggle-flottant');
          if (!toggle) return false;
          const toggleRect = toggle.getBoundingClientRect();
          return toggleRect.right <= rect.left || toggleRect.left >= rect.right ||
            toggleRect.bottom <= rect.top || toggleRect.top >= rect.bottom;
        })(),
        documentScrollWidth: document.documentElement.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
        bodyOverflowX: getComputedStyle(document.body).overflowX,
        // Le décor radial de verifier.html dépasse volontairement du viewport mais
        // est masqué par overflow-x:hidden sur body. Seule la largeur défilable du
        // document racine représente un débordement horizontal réellement accessible.
        horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1
      };
    });
    assert.equal(publicInvoice.stamp, 'FACTURE AUTHENTIQUE');
    assert.equal(publicInvoice.heading, 'Document authentique');
    const parseDisplayedAmount = value => Number(
      String(value).replace(/[^\d,.-]/g, '').replace(/\s/g, '').replace(',', '.')
    );
    assert.equal(parseDisplayedAmount(publicInvoice.total), 11800);
    assert.equal(parseDisplayedAmount(publicInvoice.paid), 3500);
    assert.equal(parseDisplayedAmount(publicInvoice.balance), 8300);
    assert.equal(publicInvoice.partialPayment, true);
    assert.ok(Number.isFinite(Date.parse(publicInvoice.verificationTimestamp)),
      'La page QR doit afficher un horodatage de vérification valide.');
    assert.equal(publicInvoice.downloadButtonVisible, false,
      'Le code QR seul ne doit pas afficher le téléchargement du PDF original.');
    assert.equal(publicInvoice.restrictedMessage, true);
    assert.equal(publicInvoice.themeToggleOutsideCard, true,
      'Le sélecteur de thème ne doit pas recouvrir la carte QR : ' + JSON.stringify(publicInvoice));
    assert.equal(publicInvoice.cardWithinViewport, true,
      'La carte de vérification doit tenir sur un écran de 320 px : ' + JSON.stringify(publicInvoice));
    assert.equal(publicInvoice.bodyOverflowX, 'hidden',
      'Le décor hors écran de la page QR doit rester masqué horizontalement.');
    assert.equal(publicInvoice.horizontalOverflow, false,
      'La page publique de vérification QR ne doit pas créer de défilement horizontal sur mobile : ' +
      JSON.stringify(publicInvoice));

    const pdfWithoutSessionStatus = await page.evaluate(async () => {
      const response = await fetch('/api/factures/987/pdf', {
        method: 'GET',
        headers: { Accept: 'application/pdf' },
        credentials: 'same-origin'
      });
      return response.status;
    });
    assert.equal(pdfWithoutSessionStatus, 401,
      'Le téléchargement du PDF doit rester refusé sans session autorisée.');
    await page.screenshot({
      path: path.join(screenshots, 'verifier-qr-facture-sans-session-mobile-320.png'),
      fullPage: true
    });

    await page.evaluate(() => localStorage.setItem('sf_token', 'visual-recette-token'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#result-card button.btn-outline', { timeout: 15000 });
    const authorizedButton = await page.$eval('#result-card button.btn-outline', button => button.textContent.trim());
    assert.equal(authorizedButton, 'Télécharger la facture originale');
    await page.click('#result-card button.btn-outline');
    await page.waitForFunction(() =>
      document.querySelector('#result-card button.btn-outline')?.textContent.trim() === 'Téléchargement lancé',
    { timeout: 10000 });
    await page.screenshot({
      path: path.join(screenshots, 'verifier-qr-facture-session-autorisee-mobile-320.png'),
      fullPage: true
    });

    await page.evaluate(() => localStorage.removeItem('sf_token'));
    await page.goto(baseUrl + '/verifier.html?id=987&code=badcode', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#result-card h1', { timeout: 10000 });
    const invalidQrHeading = await page.$eval('#result-card h1', heading => heading.textContent.trim());
    assert.equal(invalidQrHeading, 'Lien invalide',
      'Un QR mal formé doit recevoir un état d’erreur clairement identifié.');

    await page.goto(baseUrl + '/verifier.html?id=988&code=0123456789', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => {
      const text = document.getElementById('result-card')?.innerText || '';
      return text.includes('DEVIS AUTHENTIQUE') &&
        text.includes('Montant proposé') &&
        text.includes('réservé à une session autorisée');
    }, { timeout: 15000 });
    const publicQuote = await page.evaluate(() => {
      const card = document.getElementById('result-card');
      return {
        stamp: card.querySelector('[role="status"] strong')?.textContent.trim() || '',
        proposedAmountVisible: card.innerText.includes('Montant proposé'),
        paidAmountVisible: card.innerText.includes('Montant encaissé net'),
        balanceVisible: card.innerText.includes('Solde dû')
      };
    });
    assert.equal(publicQuote.stamp, 'DEVIS AUTHENTIQUE');
    assert.equal(publicQuote.proposedAmountVisible, true);
    assert.equal(publicQuote.paidAmountVisible, false,
      'Un devis ne doit pas afficher un montant payé.');
    assert.equal(publicQuote.balanceVisible, false,
      'Un devis ne doit pas afficher un solde restant fictif.');
    await page.screenshot({
      path: path.join(screenshots, 'verifier-qr-devis-sans-session-mobile-320.png'),
      fullPage: true
    });

    await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
    await page.goto(baseUrl + '/verifier.html?id=987&code=0123456789', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() =>
      (document.getElementById('result-card')?.innerText || '').includes('réservé à une session autorisée'),
    { timeout: 15000 });
    const desktopLayout = await page.evaluate(() => {
      const card = document.getElementById('result-card').parentElement;
      const rect = card.getBoundingClientRect();
      return {
        cardWithinViewport: rect.left >= -1 && rect.right <= window.innerWidth + 1,
        documentWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth
      };
    });
    assert.equal(desktopLayout.cardWithinViewport, true);
    assert.ok(desktopLayout.documentWidth <= desktopLayout.viewportWidth + 1,
      'La page QR ne doit pas déborder horizontalement sur ordinateur.');
    await page.screenshot({
      path: path.join(screenshots, 'verifier-qr-facture-sans-session-desktop-1440.png'),
      fullPage: true
    });

    assert.deepEqual(pageErrors, [],
      'La page de vérification QR ne doit produire aucune erreur JavaScript.');
    return {
      invoice: publicInvoice,
      pdfWithoutSessionStatus,
      authorizedPdfDownload: 'ok',
      invalidQrHeading,
      quote: publicQuote,
      desktopLayout,
      screenshots: 4
    };
  } finally {
    await page.close();
  }
}

async function main() {
  if (!['worst', 'normal', 'empty'].includes(DATASET)) {
    throw new Error('VISUAL_DATASET doit valoir worst, normal ou empty.');
  }
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const fixtures = makeFixtures();
  const server = createStaticServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const baseUrl = 'http://127.0.0.1:' + address.port;
  let browser;

  try {
    browser = await puppeteer.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });
    const results = [];
    // Réutiliser un onglet métier pour tous les écrans d'une même largeur réduit
    // fortement le nombre de sessions CDP créées pendant la recette, tout en rechargeant
    // chaque vrai document HTML avec ses propres scripts et son état initial.
    for (const viewport of VIEWPORTS) {
      const page = await preparePage(browser, baseUrl, fixtures, false);
      try {
        for (const pageDefinition of PAGES) {
          results.push(await verifyPage(page, baseUrl, pageDefinition, viewport, OUTPUT_DIR));
        }
      } finally {
        await page.close();
      }
    }
    const publicPages = await capturePublicPages(browser, baseUrl, fixtures, OUTPUT_DIR);
    const dashboardInvoiceOverflow = await verifyDashboardInvoiceOverflow(browser, baseUrl, fixtures);
    const compactSidebar = await verifyCompactSidebar(browser, baseUrl, fixtures);
    const shell = await verifyWorkspaceShell(browser, baseUrl, fixtures);
    const motion = await verifyMotion(browser, baseUrl, fixtures);
    const themeConsistency = await verifyThemeConsistency(browser, baseUrl, fixtures);
    const themeAndZoom = await verifyThemeAndZoom(browser, baseUrl, fixtures);
    const businessDarkTheme = await verifyBusinessPagesDarkTheme(browser, baseUrl, fixtures);
    const businessLightThemeDesktop = await verifyBusinessPagesLightThemeDesktop(browser, baseUrl, fixtures);
    const businessDarkThemeMobile = await verifyBusinessPagesDarkThemeMobile(browser, baseUrl, fixtures);
    const businessLightThemeMobile = await verifyBusinessPagesLightThemeMobile(browser, baseUrl, fixtures);
    const topbarMobileTouch = await verifyTopbarMobileTouch(browser, baseUrl, fixtures);
    const businessPagesZoom200 = await verifyBusinessPagesZoom200(browser, baseUrl, fixtures);
    const businessPagesDarkThemeZoom200 = await verifyBusinessPagesDarkThemeZoom200(browser, baseUrl, fixtures);
    const accessibility = await verifyBusinessPagesAccessibility(browser, baseUrl, fixtures);
    const documentFlows = await verifyInvoiceAndQuoteFlows(browser, baseUrl, fixtures);
    const qrVerification = await verifyQrVerificationPage(browser, baseUrl, fixtures, OUTPUT_DIR);
    const report = {
      dataset: DATASET,
      generatedAt: new Date().toISOString(),
      pages: results,
      publicPages,
      motion,
      compactSidebar,
      dashboardInvoiceOverflow,
      workspaceShell: shell,
      themeConsistency,
      themeAndZoom,
      businessDarkTheme,
      businessLightThemeDesktop,
      businessDarkThemeMobile,
      businessLightThemeMobile,
      topbarMobileTouch,
      businessPagesZoom200,
      businessPagesDarkThemeZoom200,
      accessibility,
      documentFlows,
      qrVerification,
      recurringInvoiceModalScreenshots: VIEWPORTS.filter(viewport => viewport.width <= 640).map(viewport => 'factures-recurrentes-create-modal-' + viewport.name + '-' + DATASET + '.png'),
      recurringInvoiceModalBottomScreenshots: VIEWPORTS.filter(viewport => viewport.width <= 640).map(viewport => 'factures-recurrentes-create-modal-bottom-' + viewport.name + '-' + DATASET + '.png'),
      invoiceNumericInputScreenshots: VIEWPORTS.map(viewport => 'nouvelle-facture-numeric-values-' + viewport.name + '-' + DATASET + '.png'),
      invoiceNumericTouchScreenshot: 'nouvelle-facture-numeric-values-mobile-touch-dpr3-' + DATASET + '.png',
      screenshots: results.length + 2 + dashboardInvoiceOverflow.screenshots + publicPages.length + themeConsistency.screenshots + businessDarkTheme.screenshots + businessLightThemeDesktop.screenshots + businessDarkThemeMobile.screenshots + businessLightThemeMobile.screenshots + businessPagesZoom200.screenshots + businessPagesDarkThemeZoom200.screenshots + accessibility.pageCount + (documentFlows.screenshots || 0) + (qrVerification.screenshots || 0) + VIEWPORTS.length + 1 + (2 * VIEWPORTS.filter(viewport => viewport.width <= 640).length),
      note: 'Captures du navigateur avec réponses API fictives injectées ; aucune donnée réelle n’est utilisée.'
    };
    fs.writeFileSync(path.join(OUTPUT_DIR, 'rapport-recette-visuelle.json'), JSON.stringify(report, null, 2));
    process.stdout.write('Recette visuelle réussie : ' + results.length +
      ' captures, ' + VIEWPORTS.length + ' largeurs, dataset=' + DATASET + '.\n');
    process.stdout.write('Rapport : ' + path.join(OUTPUT_DIR, 'rapport-recette-visuelle.json') + '\n');
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((error) => {
  process.stderr.write((error && error.stack) || String(error));
  process.exitCode = 1;
});