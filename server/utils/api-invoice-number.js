const crypto = require('crypto');

// Numéro de facture créée par l'API publique : « API-AAAA-XXXXXXXXXX » (10 caractères hexadécimaux).
// Quand les 10 caractères sont tous des chiffres (~1 fois sur 100), « AAAA-chiffres » ressemble à un
// numéro de carte et le registre d'audit masque le numéro (utils/audit-ledger.js). La règle de masquage
// reste volontairement stricte ; on garantit donc que le numéro contient toujours une lettre.
function genererNumeroFactureApi(annee, octets = crypto.randomBytes(5)) {
  let suffixe = Buffer.from(octets).toString('hex').toUpperCase();
  if (/^\d+$/.test(suffixe)) {
    suffixe = 'ABCDEF'[octets[0] % 6] + suffixe.slice(1);
  }
  return 'API-' + String(annee).slice(0, 4) + '-' + suffixe;
}

module.exports = { genererNumeroFactureApi };
