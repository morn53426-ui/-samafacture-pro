const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const {
  buildDocumentSnapshot,
  parseDocumentSnapshot,
  applyDocumentSnapshot
} = require('../services/invoice-document-snapshot');

describe('Instantané historique des documents', () => {
  const source = {
    invoice: {
      numero: 'FAC-2026-0099', type: 'facture', date_emission: '2026-12-23',
      date_echeance: '2027-01-22', devise: 'XOF', statut: 'en_attente',
      remise: '0.00', frais_livraison: '0.00', sous_total: '100.00',
      total_tva: '18.00', total: '118.00', montant_paye: '0.00'
    },
    issuer: {
      nom: 'Comptabilité Test', entreprise_nom: 'SUNUPILOT TEST',
      entreprise_logo: 'data:image/png;base64,AAAA', entreprise_adresse: 'Dakar',
      entreprise_telephone: '+221770000000', entreprise_email: 'billing@example.test',
      entreprise_ninea: 'TEST-NINEA', entreprise_rccm: 'TEST-RCCM',
      facture_template: 'classique', facture_personnalisation: '{"couleur_principale":"#123456"}',
      password_hash: 'NE_DOIT_PAS_ETRE_COPIE'
    },
    client: { nom: 'Client historique', email: 'client@example.test', telephone: '+221780000000', adresse: 'Saint-Louis' },
    lines: [{ designation: 'Prestation', quantite: '1.00', prix_unitaire: '100.00', tva: '18.00', total_ligne: '118.00', internal_note: 'NE_DOIT_PAS_ETRE_COPIE' }]
  };

  test('seuls les champs documentaires autorisés sont figés', () => {
    const snapshot = buildDocumentSnapshot({ ...source, capturedAt: '2026-12-23T12:00:00.000Z' });
    assert.equal(snapshot.issuer.password_hash, undefined);
    assert.equal(snapshot.lines[0].internal_note, undefined);
    assert.equal(snapshot.issuer.facture_personnalisation.couleur_principale, '#123456');
    assert.equal(snapshot.document.total, '118.00');
    assert.equal(snapshot.document.afficher_tampon_statut, undefined,
      'la préférence de visibilité reste modifiable après émission et ne doit pas être figée dans l’instantané');
  });

  test('un instantané valide peut être relu depuis un objet ou du JSON', () => {
    const snapshot = buildDocumentSnapshot(source);
    assert.deepEqual(parseDocumentSnapshot(snapshot), snapshot);
    assert.deepEqual(parseDocumentSnapshot(JSON.stringify(snapshot)), snapshot);
    assert.equal(parseDocumentSnapshot('{"version":99}'), null);
  });

  test('les valeurs émises restent figées, mais les paiements et statuts restent vivants', () => {
    const snapshot = buildDocumentSnapshot(source);
    const liveInvoice = {
      id: 9, numero: 'FAC-CHANGED', statut: 'payee', montant_paye: '118.00',
      afficher_tampon_statut: 0,
      client_nom: 'Nom actuel', entreprise_nom: 'Entreprise actuelle'
    };
    const applied = applyDocumentSnapshot(liveInvoice, snapshot);
    assert.equal(applied.facture.numero, 'FAC-2026-0099');
    assert.equal(applied.facture.client_nom, 'Client historique');
    assert.equal(applied.facture.entreprise_nom, 'SUNUPILOT TEST');
    assert.equal(applied.facture.statut, 'payee');
    assert.equal(applied.facture.montant_paye, '118.00');
    assert.equal(applied.facture.afficher_tampon_statut, 0,
      'la préférence de visibilité active en base doit survivre à la réapplication de l’instantané');
    assert.equal(applied.lignes[0].designation, 'Prestation');
  });
});

test('le partage utilise le contact actuel du client, le document garde le contact émis', () => {
  const snapshot = buildDocumentSnapshot({
    invoice: {}, issuer: {}, lines: [],
    client: { telephone: '+221770000001', whatsapp: '+221770000001' }
  });
  const { facture } = applyDocumentSnapshot(
    { client_telephone: '+221780000099', client_whatsapp: null }, snapshot);
  assert.equal(facture.client_telephone, '+221770000001');
  assert.equal(facture.client_whatsapp, null);
  assert.equal(facture.contact_telephone, '+221780000099');

  const { construireLienWhatsApp } = require('../../public/js/whatsapp-share.js');
  const share = construireLienWhatsApp({
    ...facture, id: 1,
    consultation_url: 'https://samafacture.example/consulter.html?id=1&code=' + 'a'.repeat(64)
  }, { baseUrl: 'https://samafacture.example/' });
  assert.equal(share.telephone, '221780000099');
});
