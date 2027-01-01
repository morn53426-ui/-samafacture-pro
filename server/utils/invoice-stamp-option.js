// Préférence d'affichage du tampon « NON PAYÉE », propre à chaque facture.
// Elle ne modifie jamais le statut comptable ni les montants : uniquement le rendu graphique.
// Par défaut (champ absent), le comportement historique est conservé : tampon affiché.
function parseAfficherTamponNonPaye(valeur, defaut = 1) {
  if (valeur === undefined || valeur === null) return { ok: true, value: defaut ? 1 : 0 };
  if (valeur === true || valeur === 1 || valeur === '1') return { ok: true, value: 1 };
  if (valeur === false || valeur === 0 || valeur === '0') return { ok: true, value: 0 };
  return { ok: false, error: 'afficher_tampon_non_paye doit être un booléen.' };
}

module.exports = { parseAfficherTamponNonPaye };
