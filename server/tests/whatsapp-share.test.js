const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const {
  normaliserTelephoneWhatsApp,
  construireLienWhatsApp
} = require('../../public/js/whatsapp-share.js');

const TOKEN = 'a'.repeat(64);

describe('Partage de factures et devis par WhatsApp', () => {
  test('normalise un numéro sénégalais local vers le format international', () => {
    assert.equal(normaliserTelephoneWhatsApp('77 123 45 67', 'SN'), '221771234567');
  });

  test('conserve un numéro international et retire le préfixe 00', () => {
    assert.equal(normaliserTelephoneWhatsApp('+33 6 12 34 56 78'), '33612345678');
    assert.equal(normaliserTelephoneWhatsApp('00 221 77 123 45 67'), '221771234567');
    assert.equal(normaliserTelephoneWhatsApp('77 123 45 67', 'GH'), '', 'un numéro local étranger ne doit pas être traité comme sénégalais');
  });

  test('ne devine pas le pays d’un numéro local lorsque le pays du client est inconnu', () => {
    assert.equal(normaliserTelephoneWhatsApp('77 123 45 67'), '');

    const share = construireLienWhatsApp({
      id: 43,
      consultation_url: 'https://samafacture.example/consulter.html?id=43&code=' + TOKEN,
      type: 'facture',
      numero: 'FAC-2026-0043',
      total: 10000,
      client_telephone: '77 123 45 67'
    }, { baseUrl: 'https://samafacture.example/factures.html' });

    assert.equal(share.telephone, '');
    assert.equal(new URL(share.whatsappUrl).pathname, '/');
  });

  test('prépare un message de facture avec un lien de consultation protégé', () => {
    const share = construireLienWhatsApp({
      id: 42,
      consultation_url: 'https://samafacture.example/consulter.html?id=42&code=' + TOKEN,
      type: 'facture',
      numero: 'FAC-2026-0042',
      total: 177000,
      devise: 'FCFA',
      client_nom: 'Client Démo',
      client_telephone: '78 123 45 67',
      client_whatsapp: '77 123 45 67',
      client_pays_code: 'SN'
    }, { baseUrl: 'https://samafacture.example/factures.html', entreprise: 'Entreprise Test' });

    assert.equal(share.telephone, '221771234567');
    assert.equal(new URL(share.whatsappUrl).hostname, 'wa.me');
    assert.equal(new URL(share.whatsappUrl).pathname, '/221771234567');
    assert.match(share.message, /votre facture FAC-2026-0042/);
    assert.match(share.message, /177[\u202f\u00a0 ]?000 FCFA/);
    assert.ok(share.message.includes('https://samafacture.example/consulter.html?id=42&code=' + TOKEN));
    assert.equal(new URL(share.whatsappUrl).searchParams.get('text'), share.message);
  });

  test('identifie un devis et permet de choisir un destinataire si le téléphone est absent', () => {
    const share = construireLienWhatsApp({
      id: 7,
      consultation_url: 'https://samafacture.example/consulter.html?id=7&code=' + TOKEN,
      type: 'devis',
      numero: 'DV-0007',
      total: 5000,
      devise: 'FCFA'
    }, { baseUrl: 'https://samafacture.example/devis.html' });

    assert.equal(share.telephone, '');
    assert.equal(new URL(share.whatsappUrl).pathname, '/');
    assert.match(share.message, /votre devis DV-0007/);
  });

  test('utilise le téléphone principal si le champ WhatsApp est invalide', () => {
    const share = construireLienWhatsApp({
      id: 44,
      consultation_url: 'https://samafacture.example/consulter.html?id=44&code=' + TOKEN,
      type: 'facture',
      client_whatsapp: 'numéro non exploitable',
      client_telephone: '77 123 45 67',
      client_pays_code: 'SN'
    }, { baseUrl: 'https://samafacture.example/factures.html' });

    assert.equal(share.telephone, '221771234567');
    assert.equal(new URL(share.whatsappUrl).pathname, '/221771234567');
  });

  test('refuse de créer un lien sans jeton de consultation dédié', () => {
    assert.throws(() => construireLienWhatsApp({
      id: 8,
      type: 'facture',
      verification_code: 'a1b2c3d4e5'
    }, { baseUrl: 'https://samafacture.example/factures.html' }), /Lien sécurisé indisponible/);
  });

  test('refuse un lien de consultation provenant d’un autre domaine', () => {
    assert.throws(() => construireLienWhatsApp({
      id: 9,
      type: 'facture',
      consultation_url: 'https://attaquant.example/consulter.html?id=9&code=' + TOKEN
    }, { baseUrl: 'https://samafacture.example/factures.html' }), /incohérent/);
  });
});
