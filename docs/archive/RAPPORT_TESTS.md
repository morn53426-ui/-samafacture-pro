# Rapport des tests — SamaFacture-Pro

**Date :** 14 décembre 2026  
**HEAD main :** `34a32a9f6e017aec116531166939d0d7d556a9e8`

## 1. Main — CI GitHub Actions
| Contrôle | Résultat | Preuve |
|---|---|---|
| Tests automatisés | Réussi | [Run 49178963918](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/49178963918) |
| Détection de secrets | Réussi | [Run 49178963805](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/49178963805) |
| Statut combiné GitHub | Aucun statut individuel | total_count=0 |

## 2. PR #385 — HEAD initial
- SHA : `091b0475bcdd5baee4522165cd043e6fbdbfcf40`.
- 85 suites ; 912 tests passés ; 2 échoués ; 2 ignorés.
- Échec 1 : `tests/facture-pdf.test.js:293`, tableau imprimé à 8,5 pt au lieu de 9 pt minimum.
- Échec 2 : `tests/local-date-format.test.js:69`, sortie `1,234.50 USD` contre attente `1,234.5 USD`.
- [Run Tests automatisés](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/49169594414).

## 3. PR #385 — HEAD corrigé
- SHA : `4c012d52f8bf91cc2765a6cb4db4a2c0bbfbab0b`.
- Gitleaks : succès.
- ESLint : succès.
- Audit statique : succès.
- Package ZIP : succès.
- Smoke Windows mysqldump : succès.
- Tests Node.js/MySQL : en cours au dernier contrôle.
- [Run Tests automatisés](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/49182824942).

**Statut du lot :** en attente du résultat final du workflow Tests automatisés sur le HEAD corrigé. Les résultats du HEAD initial ne valident pas le HEAD corrigé.

## 4. Tests abonnements observés dans le dépôt
- `TRIAL_DAYS = 7`.
- Les tests couvrent Standard, Pro et Entreprise.
- Les parcours email et Google attendent exactement 7 jours.
- Les tests couvrent le changement de formule sans remise à zéro.
- Les dates d'essai historiques de 15 jours sont simulées pour vérifier la compatibilité et ne sont pas recalculées.

## 5. Tests de base et paiements observés
- Version de schéma attendue : 28.
- Tests du lien nullable `saas_payment_attempt_id`, de sa clé étrangère et de son index unique.
- Tests de conservation des paiements historiques v26→v28.
- Les tests de paiement vérifient la quarantaine et l'absence d'activation du forfait legacy.

## 6. Tests OHADA/comptabilité observés
- Correspondances vente limitées à la classe 7 et dépenses à la classe 6.
- Tests de normalisation des catégories et de rejet d'une classe inadaptée.
- Test d'écriture équilibrée débit/crédit et de rejeu idempotent.
- Ces tests ne certifient pas l'exhaustivité du référentiel SYSCOHADA ni la conformité fiscale locale.

## 7. Tests non exécutés dans cet environnement
- `npm test` local.
- `npm run test:visual` local.
- Safari iOS natif et impression sur imprimante physique.
- Docker Compose sur l'environnement de l'utilisateur.
- Migrations sur base/volume réel.
- Restauration d'une sauvegarde utilisateur.
- Recette de clôture comptable OHADA avec données métier validées.

Ne jamais transformer un contrôle non exécuté en succès supposé.

## Mise à jour du 14 décembre 2026 — nouveau HEAD PDF

### HEAD 4c012d52
- 919 passés, 1 échoué, 2 ignorés, 85 suites.
- Échec unique : tests/facture-pdf.test.js:622, facture volumineuse multipage affichée en 4 pages au lieu de 3 maximum.
- L'échec précédent de police 8,5 pt n'apparaît plus dans cette suite, et le test USD à deux décimales ne figure plus parmi les échecs.
- Cause directe : hauteur du rendu long supérieure au seuil de pagination après l'exigence de 9 pt.

### HEAD 406710ea6c60eda81a2ad27cc9fe8e0355ef2189
- Modification CSS uniquement, visant à réduire la hauteur des lignes longues tout en conservant 9 pt.
- Workflow Tests automatisés : déclenché et en cours à 05:48 UTC.
- Résultat final : non disponible ; lot non validé.
- Exécution CI : https://github.com/morn53426-ui/-samafacture-pro/actions/runs/49222145675.

### CI documentation PR #386
Sur HEAD c6913e21e3b8747098faaab80319653879caf47b :
- Tests Node.js/MySQL : succès.
- Détection de secrets : succès.
- Package source ZIP : succès.
- La PR documentaire demeure ouverte et en brouillon.
## Risque complémentaire — pagination après seuil 9 pt
- **ID : PDF-003** ; composant : public/css/style.css, test : server/tests/facture-pdf.test.js:622.
- **Description :** le corps du tableau à 9 pt supprime le défaut de lisibilité, mais le scénario facture 28 lignes produit une quatrième page.
- **Cause :** confirmée par le test CI sur 4c012d5 ; hauteur cumulée du tableau et retours à la ligne.
- **Priorité :** P1 ; impact : facture multipage avec page supplémentaire et risque de pied/compléments isolés.
- **Solution poussée :** commit 406710e ; équilibrage des colonnes, interligne 1,15, padding vertical 2 px tout en maintenant 9 pt.
- **Tests :** nouvelle CI déclenchée ; résultat Node/MySQL encore en cours à 05:49 UTC. Safari natif non testé.
- **Risque résiduel :** une largeur différente de colonne peut affecter les valeurs exceptionnellement longues ; contrôler les aperçus et le PDF réel.
- **Dépendances :** CI sur HEAD exact, captures, recette Safari iOS et revue du diff.

## Risque de synchronisation de la PR #385
- La branche corrective est divergente de main : 10 commits en avance, 3 en retard.
- Commits de main absents de la branche : eabd040 (essai 7 jours, clarification), 058a013 (documentation MySQL), 34a32a9 (paiements legacy/audit HMAC).
- Ne pas rebaser automatiquement. Examiner le diff cumulé, les dépendances d'audit et la compatibilité avec les modifications d'abonnement avant toute synchronisation.

## 8. Recontrôle PR #385 — pagination facture longue

Workflow du SHA `4c012d52f8bf91cc2765a6cb4db4a2c0bbfbab0b` :
- 85 suites ; 919 passés ; 1 échoué ; 2 ignorés.
- Seul échec : `tests/facture-pdf.test.js:665`, facture 28 lignes longues générée en 4 pages au lieu de 3 maximum.
- Les corrections précédentes du minimum 9 pt et du format USD sont passées dans cette exécution.
- Nouveau correctif CSS sur SHA `158685ea4b9fd0f232447a99ed4ed25f0c2c22d8` : 9 pt conservés, line-height et padding vertical réduits légèrement.
- CI sur ce nouveau SHA : en cours au dernier contrôle ; résultat non revendiqué.
- [Run tests 49222256488](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/49222256488).

Tests Safari iOS natifs et impression physique toujours non exécutés.


## Mise à jour du 14 décembre 2026 — contrôle d'espacement après pagination

### SHA 158685ea
- Workflow `49222256488` terminé en échec.
- Échec unique relevé dans `server/tests/facture-pdf.test.js:293` : le test d'impression avec viewport iPhone attend `6px` sur une cellule du tableau, mais le CSS global renvoie `1px`.
- Les scénarios de devis Executive 28 lignes (maximum 3 pages) et de facture 28 lignes avec suivi de règlement et totaux sans page isolée sont passés dans les journaux de cette même exécution.
- Conclusion : le compactage global a corrigé la hauteur des documents longs mais a également réduit l'espacement des factures courantes. La CI complète n'est pas verte.

### Correctif SHA 36924b019ec55321bf8e3d5d99097c8d5a0986b8
- `public/css/style.css` uniquement : padding vertical standard restauré à 6 px.
- Les cellules des factures avec au moins 20 lignes sont compactées verticalement à 1 px par un sélecteur `:has()` protégé par `@supports`.
- Corps du tableau conservé à 9 pt ; line-height 1.1 inchangé.
- Nouvelle exécution CI : tests `49228087736`, ESLint `49228087881`, audit statique `49228087727`, secrets `49228087778` ; tous en cours au dernier relevé.
- Validation finale en attente. Safari iOS natif, imprimante physique et environnement Docker de l'utilisateur non testés.


## Mise à jour — correction du ciblage de compaction (14 décembre 2026)

### SHA 36924b019ec55321bf8e3d5d99097c8d5a0986b8
- Tests Node.js/MySQL et les tests de restauration/diffusion inter-instance ont réussi.
- La recette visuelle a échoué à `server/tests/visual/recette-visuelle.js:5185` : padding mesuré 1 px, attendu 6 px.
- Cause identifiée : les fixtures du test PDF API et de la recette visuelle avaient toutes deux 28 lignes ; elles différaient toutefois par la longueur des désignations (166 contre 148 caractères). Le sélecteur CSS basé uniquement sur 20 lignes compactait donc trop de documents.

### HEAD 269f1e250c8887471ea2f271dac1108fcac5ced8
- Détection côté `facture-detail.html` : modèle Classique uniquement, au moins 20 lignes et au moins 75 % des désignations à 160 caractères ou plus.
- CSS standard restauré : police 9 pt, line-height 1.35, padding 6 px. Mode dense ciblé : police 9 pt, line-height 1.1, padding vertical 1 px.
- Nouvelle CI déclenchée : tests `49231695842`, ESLint `49231695846`, audit statique `49231696093`, secrets `49231695830`, ZIP `49231695821`. Résultats non disponibles au dernier relevé.
- Le scénario API de 28 lignes et la recette visuelle de 28 lignes doivent tous deux être contrôlés sur ce HEAD. Safari natif / imprimante physique non testés.


### Incident infrastructure CI — tentative 1 du SHA 269f1e2
- Le job principal a échoué avant l'installation des dépendances et avant l'exécution des tests : Docker Hub n'a pas délivré le jeton pour télécharger `nginx:1.27-alpine` (`connection reset by peer`, code 125).
- La commande `docker compose ... config` et le contrôle de dépendance `pdf-worker → app healthy` ont réussi avant cette erreur.
- Le smoke test Windows `mysqldump` a réussi.
- Le job échoué a été relancé individuellement ; tentative 2 du workflow `49231695842` en attente. Ne pas interpréter la tentative 1 comme un échec des tests du correctif PDF.


## Mise à jour pagination visuelle — SHA 269f1e2 / correction de largeur A4

- Workflow `49231695842`, tentative 2 : tests Node.js/MySQL réussis ; recette visuelle échouée car la facture de démonstration 28 lignes atteint 4 pages au lieu de 3 maximum (`recette-visuelle.js:5209`).
- Le contrôle d'espacement standard de 6 px a passé cette fois ; le défaut restant est la pagination.
- Archive de captures inspectée : les désignations sont longues et se répartissent en plusieurs lignes. L'archive ne contient pas le PDF imprimé ; la pagination du PDF est connue par l'assertion CI, pas par une revue visuelle page par page.
- Correctif CSS SHA `297bbaa564bcd13de60ed8e665d93fd425d9901a` : largeurs des colonnes restaurées à 48/9/15/8/20 %. Aucun test n'a été assoupli.
- Nouvelle CI déclenchée sur ce SHA : tests `49246754390`, secrets `49246754438`, audit statique `49246754425`, package ZIP `49246754391`, ESLint `49246754520`. Tous en cours au dernier relevé.
- 9 pt et padding standard 6 px conservés ; mode dense ciblé continue à utiliser le padding réduit uniquement pour les factures Classique vraiment denses.

## Mise à jour des preuves CI — 14 décembre 2026, 13:05 UTC

### Main
- HEAD : `34a32a9f6e017aec116531166939d0d7d556a9e8`.
- Workflow Tests automatisés : réussi (run `49178963918`).
- Workflow Détection de secrets : réussi (run `49178963805`).
- Le statut combiné GitHub retourne `total_count=0`; les deux workflows Actions sont les preuves CI disponibles.

### PR #385 — régressions visuelles successives
- HEAD `5ce7b1b881e36aa8f9bb048bb33756064986bfda`, run `49272625450` : job principal en échec sur `facture/signature`, padding des panneaux complémentaires `6px` au lieu de `8px`. Le smoke test Windows a réussi.
- HEAD `174e1dbe74e6f96402a876525bf5af1f389b4767`, run `49282757789` : recette visuelle en échec sur `facture/luxe`, line-height mesuré `16.2px` au lieu de `15px`, assertion `server/tests/visual/recette-visuelle.js:5641`. Les tests Node/MySQL avant la recette, la sauvegarde chiffrée, le cluster MySQL/Redis et Socket.IO avaient réussi ; le smoke test Windows a réussi.
- HEAD `2abe9b0b749b7a287c3238bf931a39c5a11f69f3` : exception CSS spécifique Luxe ajoutée dans `public/css/style.css` pour restaurer `line-height: 1.25` (15 px à 9 pt).
- CI déclenchée sur `2abe9b0b` : audit statique (`49292767652`), package ZIP (`49292767898`), ESLint (`49292767681`) et Gitleaks (`49292767668`) réussis ; smoke test Windows réussi dans le job `151664212366`.
- Tests Node.js/MySQL (`49292767684`, job `151664212964`) : encore en cours dans l'étape de construction de l'image Docker au dernier relevé. Les dépendances, tests Node/MySQL et recette visuelle de ce HEAD n'étaient donc pas encore exécutés à ce point.
- Conclusion au dernier relevé : aucune réussite globale de #385 revendiquée. Safari iOS natif, impression sur imprimante physique et tests sur l'environnement Docker de l'utilisateur non exécutés.

### Essai gratuit
- Recherche de code sur le HEAD `main` : `TRIAL_DAYS = 7`; tests email et Google vérifient une échéance à `INTERVAL 7 DAY` et l'absence de `INTERVAL 15 DAY` dans les deux parcours.
- L'unique occurrence `INTERVAL 15 DAY` identifiée dans les scénarios métier est une fixture de `server/tests/schema-v21-upgrade-compatibility.test.js` destinée à préserver un essai historique ; elle ne doit pas être supprimée.
- PR #128 (essai 15 jours) est fermée sans fusion ; aucune action n'a été réalisée sur cette PR.

### Autres PR et documentation
- PR #386 sur son HEAD avant cette mise à jour : Tests automatisés, Gitleaks et package source ZIP réussis.
- PR #382 : 5 contrôles CI réussis sur son HEAD `57ee378b024ab0c761aa4c9d6e5a8c0b21f195ef`; ne pas fusionner isolément car elle dépend de la restauration d'audit #383 déjà intégrée à main.
- PR #380 : 5 contrôles CI réussis sur son HEAD `8fb8e6f951ac7fe3bcd33523967b2066b211f005`; tests locaux non exécutés dans cette session.

### Règles de preuve
- Un workflow en cours ne vaut pas succès ; un résultat d'un ancien SHA ne valide pas le nouveau HEAD.
- Aucun test local n'a été lancé dans l'environnement de l'utilisateur.
- Aucune migration sur base réelle, restauration de sauvegarde utilisateur, modification de volume Docker, paiement réel ou déploiement n'a été réalisé.

## Mise à jour de validation — 14 décembre 2026

### PR #385 — SHA `c74a4bd4af02ab470e0a2b8405256546c999901c`
- Run Tests automatisés `49297082221` : échec de l'étape 18, recette visuelle responsive.
- Assertion : `facture/tech : interligne compact`, mesuré `17.1px`, attendu `15px`, `server/tests/visual/recette-visuelle.js:5614`.
- Cause : le sélecteur générique du média print fixait `line-height:1.35 !important`, en conflit avec le contrat Tech de 15 px.
- Job Windows mysqldump : réussi. ESLint, audit statique, Gitleaks et ZIP : réussis sur ce même SHA.

### PR #385 — SHA correctif `f453611d40ff342f5d3dc869450adadecd79672d`
- Diff du commit exact : `public/css/style.css`, une ligne ajoutée (`line-height: 15px !important`) dans le sélecteur de cellules Tech ; aucune suppression.
- Contrôles terminés réussis : package ZIP (`49302181832`), Gitleaks (`49302181852`), ESLint (`49302181841`), audit statique (`49302181866`), smoke test Windows (`151697095576`).
- Tests automatisés (`49302181833`) : encore en cours au dernier relevé ; le job Node.js/MySQL était à l'étape d'installation des dépendances. Les tests Node, restauration chiffrée, smoke cluster, Socket.IO et recette visuelle n'avaient pas encore commencé dans ce relevé.
- Résultat global : en attente. Ne pas transformer le succès des contrôles statiques en réussite des tests complets.
- Comparaison `main` → branche : 22 commits en avance, 3 en retard ; cinq fichiers changés dans la PR. Pas de rebase automatique.

### PR #380 — sécurité des changements d'abonnement
- Les cinq workflows sur son HEAD `8fb8e6f951ac7fe3bcd33523967b2066b211f005` sont réussis : Tests automatisés, détection secrets, ZIP, ESLint et audit statique.
- Comparaison des commits : branche divergente, 2 commits en avance et 9 en retard par rapport au `main` consulté. Ces succès ne remplacent pas une relecture/re-synchronisation contrôlée avant intégration.
- Les tests de la branche vérifient conservation des dates d'essai, événement HMAC, répétition idempotente et expiration concurrente.

### Comptabilité OHADA — état des tests existants
- `server/tests/phases-2-4.test.js` vérifie l'équilibre débit/crédit, les correspondances manquantes, l'idempotence des écritures et les contre-écritures de remboursement (521/571 ↔ 411).
- `server/tests/audit-ledger-professional-events.test.js` couvre l'audit des événements d'avoir créé/rejeté/validé, mais les éléments examinés ne montrent pas de posting automatique de l'avoir dans le grand livre.
- La validation comptable d'un avoir multi-lignes/multi-taux reste non spécifiée ; aucun test correspondant n'est revendiqué.

### Migrations MySQL
- Version de schéma déclarée : 28 (`server/config/db.js`). Les tests de compatibilité v21 vérifient les dates d'essai historiques après montée vers v28, en base explicitement nommée test.
- Le chemin v20→v28 comporte des scénarios de répétition (idempotence) et vérifie le maintien du mode de règlement bancaire. Le scénario modifie volontairement le schéma de sa base test avec `DROP`/`ALTER`; ne jamais l'exécuter hors environnement isolé.
- Aucun DDL n'a été exécuté sur une base utilisateur ou production dans cette session.

### Non exécutés
- Safari iOS natif et imprimante physique.
- Docker Compose sur l'environnement de l'utilisateur.
- Migration ou restauration du volume MySQL local.
- Recette comptable locale par expert-comptable.
- Déploiement et paiements réels.


## Preuves CI après fusion du correctif A4 — PR #387

Référence du code fusionné : branche `fix/print-scope-385`, HEAD `886a2a9a967c9c0cdba5aff1e37ec948b9ad0335`, commit de fusion `4808a5df444524750d23e612eed58810c87f9a29`.

| Contrôle | Run GitHub Actions | Résultat |
|---|---:|---|
| Tests automatisés | `49376049419` | Réussi |
| Détection de secrets | `49376049420` | Réussi |
| Package complet ZIP | `49376049669` | Réussi |
| ESLint JavaScript modifié | `49376049399` | Réussi |
| Audit statique | `49376049478` | Réussi |

Détail du run Tests automatisés : job `Tests Node.js et MySQL` (`151961573409`) réussi ; job `Windows mysqldump wrapper smoke test` (`151961572855`) réussi.

Après fusion, contrôles push `main` observés : tests (`49377668992`) et secrets (`49377668969`) réussis.

La CI verte confirme le SHA fusionné, pas une recette Safari réelle. Restent non exécutés : Safari iOS natif et impression physique. Aucun test sur l'appareil ou l'imprimante de l'utilisateur n'est revendiqué.
