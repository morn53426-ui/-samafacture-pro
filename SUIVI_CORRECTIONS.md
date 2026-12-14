# Suivi des corrections — 14 décembre 2026

## Référence initiale
- Dépôt : `morn53426-ui/-samafacture-pro`
- HEAD main : `34a32a9f6e017aec116531166939d0d7d556a9e8`
- Branche principale non modifiée par cette exécution.

## Corrections de l'impression PDF — PR #385

**Branche :** `fix/invoice-ios-safari-print-layout-20261213`  
**PR :** https://github.com/morn53426-ui/-samafacture-pro/pull/385  
**État PR :** ouverte, brouillon.  
**Comparaison main...branche après correction :** 9 commits en avance, 3 en retard ; diff de 5 fichiers.

### Reproduction et cause
CI initiale sur `091b0475bcdd5baee4522165cd043e6fbdbfcf40` :
- 912 tests passés, 2 échoués, 2 ignorés, 85 suites.
- `server/tests/facture-pdf.test.js` : taille du texte de tableau 11,3333 px, équivalente à 8,5 pt, inférieure au seuil 9 pt.
- `server/tests/local-date-format.test.js` : sortie réelle `1,234.50 USD`, attente obsolète `1,234.5 USD`.

### Modifications
1. Commit `7e26bffac9075569a522253e651bf6c27be61013` : règle print de l'en-tête portée à 9 pt.
2. Commit `1075da31ddc10049944c57c6051b92f988ee22f9` : assertion USD alignée sur deux décimales.
3. Commit `4c012d52f8bf91cc2765a6cb4db4a2c0bbfbab0b` : règle print du corps du tableau portée à 9 pt.

### CI du dernier HEAD
Au dernier contrôle :
- Gitleaks : succès.
- ESLint : succès.
- Audit statique : succès.
- Package source ZIP : succès.
- Smoke test Windows mysqldump : succès.
- Tests Node.js/MySQL : en cours.
- Résultat final : non disponible au moment de la rédaction ; ne pas annoncer le lot comme validé.

### Limites
- Pas d'exécution locale de `npm test`.
- Safari iOS natif non disponible.
- PR conservée ouverte en brouillon ; aucune fusion ni fermeture effectuée.

## Éléments intégrés dans main observés
- PR #376 : clarification documentaire de la politique 7 jours et conservation des dates historiques, fusionnée.
- PR #383 : restauration des protections d'audit factures/portail/API publique, fusionnée.
- PR #384 : documentation du diagnostic MySQL avec volumes persistants, fusionnée.
- Le code main consulté contient le passage des paiements legacy confirmés à `a_rapprocher`, sans mise à jour de `users.plan`.
- PR #382 reste ouverte ; vérifier la redondance et les commits communs avant toute action.

## Non exécuté
- Aucune migration sur base réelle.
- Aucun accès aux conteneurs ou volumes Docker de l'utilisateur.
- Aucune restauration de sauvegarde utilisateur.
- Aucun paiement marchand ou débit réel.
- Aucune suppression/fermeture/fusion de branche ou PR.
