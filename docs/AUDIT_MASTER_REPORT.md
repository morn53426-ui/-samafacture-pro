# Rapport maître d’audit technique — SamaFacture-Pro

- Date du contrôle : 11 décembre 2026, 07:17 UTC
- Dépôt : `morn53426-ui/-samafacture-pro`
- Branche principale observée : `main`
- HEAD observé de `main` : `59a4a383c2717dec488174dd0fb2f9bed2da8651`
- Branche documentaire : `docs/technical-audit-20261211`, créée depuis ce HEAD exact.
- Périmètre : PR #240, #243, #244, #301, #326 à #332, #314 et #337 ; comparaison Git des branches empilées ; états CI des HEAD exacts.

## Synthèse exécutive

1. La pile financière/audit actuelle est explicitement reliée par les bases des PR : #240 → #301 → #326 → #327 → #328 → #329 → #330 → #331 → #332.
2. #240 est ouverte, brouillon et non fusionnable. Sa branche contient 79 commits en avance et 13 commits en retard par rapport au HEAD actuel de `main`. Cette divergence est le blocage principal avant tout projet d’intégration.
3. #301 est ouverte et brouillon. Son HEAD est 185 commits en avance sur le HEAD actuel de #240, sans retard. #326 à #332 suivent leurs parents immédiats et sont chacune en avance, sans retard.
4. Les quatre workflows observés sur les HEAD exacts de #301 et de #326 à #332 sont terminés avec succès. Ces résultats CI ne valent ni revue humaine, ni autorisation de fusion, ni validation fonctionnelle exhaustive.
5. #244 et #243 sont encore basées sur l’ancien état de #240 (`c24e432...`). Le HEAD courant de la branche de #240 est `5bf202a...`, soit 138 commits après cet ancien point de référence. #244 est non fusionnable ; #243 est déclarée fusionnable, mais sa base est obsolète.
6. #314 est réellement fusionnée dans la branche de #240, avec le commit d’intégration `5bf202a141e088845b1737c7350b2c5b75bd7b10`. #337 est réellement fusionnée dans `main`, avec le commit `01d66ebcfff07cc370947d86cd87b9c4607010af`.
7. La branche `replay/audit-ledger-v26-main-20261211` existe, mais compare comme identique à `main` : 0 commit en avance, 0 en retard, aucun fichier modifié. Elle ne contient pas un rejeu distinct du registre d’audit.
8. Les scripts `audit-branches-non-destructif.sh` et `supprimer-branches-fusionnees.sh` ne sont pas présents à la racine de `main` : la lecture des chemins a retourné HTTP 404. Aucun script de suppression n’a été exécuté.

## État vérifié des branches et PR

| PR | HEAD exact | Base | Commits en avance / retard sur parent vérifié | Fichiers modifiés | État |
|---|---|---|---:|---:|---|
| #240 | `5bf202a141e088845b1737c7350b2c5b75bd7b10` | `main` | 79 / 13 | 33 | Ouverte, brouillon, non fusionnable |
| #301 | `0641b72a8699791857fedb6eab88d7fd486cf85c` | #240 | 185 / 0 | 53 | Ouverte, brouillon, fusionnable |
| #326 | `b2f69d8e141dc06439a410f10cbba37d84055cb5` | #301 | 4 / 0 | 8 | Ouverte, brouillon, fusionnable |
| #327 | `1e517f610d2b14cfcfecf07e09ba2ffa2cf767f2` | #326 | 3 / 0 | 5 | Ouverte, brouillon, fusionnable |
| #328 | `cf6fdb685c7ecef5a8ca8a232ec96711345bb079` | #327 | 9 / 0 | 4 | Ouverte, brouillon, fusionnable |
| #329 | `a8ec60c5abfebb543721b35b41d5017a5392b52e` | #328 | 4 / 0 | 3 | Ouverte, brouillon, fusionnable |
| #330 | `cceab113eaf7eead98afb537b2cbbd1ef9d9d2bf` | #329 | 3 / 0 | 3 | Ouverte, brouillon, fusionnable |
| #331 | `0d596765db5e2ea86b1b9b085d254fc27fb43589` | #330 | 3 / 0 | 5 | Ouverte, brouillon, fusionnable |
| #332 | `2d2008c1e997ddc7f54ffa3433d88d54b252d740` | #331 | 8 / 0 | 2 | Ouverte, brouillon, fusionnable |

Les mesures ci-dessus proviennent de comparaisons GitHub entre chaque branche et sa base déclarée ; pour #240, la comparaison est faite contre le HEAD actuel de `main`.

## Intégration déjà confirmée

- PR #314 : état `closed`, `merged=true`, fusionnée le 9 décembre 2026 à 21:16:35 UTC dans la branche de #240. Merge commit : `5bf202a141e088845b1737c7350b2c5b75bd7b10`.
- PR #337 : état `closed`, `merged=true`, fusionnée dans `main` le 10 décembre 2026 à 23:21:57 UTC. Merge commit : `01d66ebcfff07cc370947d86cd87b9c4607010af`.

## CI sur les HEAD exacts

- #240 — HEAD `5bf202a...` : détection de secrets, tests automatisés, ZIP source, ESLint et audit statique terminés avec conclusion `success`.
- #301 — HEAD `0641b72...` : tests automatisés, ZIP source, ESLint et audit statique terminés avec conclusion `success`.
- #326 — HEAD `b2f69d8...` : les quatre workflows ci-dessus sont `success`.
- #327 — HEAD `1e517f6...` : les quatre workflows ci-dessus sont `success`.
- #328 — HEAD `cf6fdb6...` : les quatre workflows ci-dessus sont `success`.
- #329 — HEAD `a8ec60c...` : les quatre workflows ci-dessus sont `success`.
- #330 — HEAD `cceab11...` : les quatre workflows ci-dessus sont `success`.
- #331 — HEAD `0d59676...` : les quatre workflows ci-dessus sont `success`.
- #332 — HEAD `2d2008c...` : les quatre workflows ci-dessus sont `success`.

Les identifiants des exécutions sont consignés dans `docs/PR_TRACKING.md`. Les anciens runs de #243 et #244 sont terminés avec succès sur leurs anciens HEAD, mais ne valident pas la pile actuelle.

## Limites et points non démontrés

- Le dépôt n’a pas été cloné dans un environnement local pendant ce contrôle. Aucun test local, build local, test Docker ou exécution de script n’est revendiqué.
- Les chemins demandés pour les deux scripts d’audit sont absents de `main`. Leur contenu n’a donc pas pu être audité ni exécuté.
- Les contrôles CI disponibles ne suffisent pas à démontrer la conformité comptable OHADA, la sécurité de toutes les routes multi-tenant, le fonctionnement réel de Safari/A4, ou la capacité de restauration sur une infrastructure de production.
- La liste exhaustive des branches distantes, des PR ouvertes et de tout l’historique des PR fermées n’a pas été recalculée dans ce lot. Ce rapport se limite aux PR explicitement vérifiées.
- Aucune revue humaine ni aucun thread de revue n’était enregistré pour #301 au moment du contrôle.

## Décisions recommandées

1. Ne pas fusionner #240 tant que ses 13 commits de retard sur `main` n’ont pas été analysés et que la mergeabilité GitHub n’est pas rétablie.
2. Ne pas fusionner #243 ou #244 sur leur ancienne base. Comparer leurs patches à #301 et aux commits effectivement présents dans la pile avant de conclure qu’ils sont redondants.
3. Conserver les dépendances #301 → #326 → #327 → #328 → #329 → #330 → #331 → #332 ; ne pas retargeter les PR enfants en bloc.
4. Maintenir #320 (si elle est toujours ouverte) comme branche de validation combinée seulement, pas comme lot indépendant à fusionner.
5. Exiger une revue humaine et une nouvelle CI sur chaque HEAD après toute actualisation de base.
6. Utiliser uniquement des branches dédiées pour toute correction documentaire ou technique. Aucun merge, fermeture, suppression ou déploiement n’est autorisé par ce rapport.

## Garde-fous observés

Pendant ce contrôle : aucune modification de `main`, aucune fusion ou fermeture de PR, aucune suppression de branche, de base, de volume Docker ou de sauvegarde, aucun paiement réel et aucun déploiement de production.


## Mise à jour complémentaire — réconciliation de l’essai gratuit (11 décembre 2026, 07:28 UTC)

La comparaison directe des fichiers de #332 et #341 confirme :
- `main` fixe `TRIAL_DAYS = 7`.
- #332 attend encore 15 jours dans `server/utils/free-trial.js`, les tests et les métadonnées d’audit.
- #339 modifie le service, les parcours email/Google, la documentation et les attentes à 7 jours.
- #341 ajoute les deux fichiers de tests Google/concurrence à la chaîne #339, et remplace leurs attentes de durée de 15 à 7 jours.
- Le HEAD exact de #339 (`4f02bf6653faf1f3b5545bba2527b1f63c535783`) dispose de quatre workflows terminés avec succès.
- Le HEAD exact de #341 (`c0a97b9108b4fba6e873108c8fbf3d0d1c0b49d4`) dispose de cinq workflows terminés avec succès, dont la détection de secrets.
- Le HEAD exact de #332 (`2d2008c1e997ddc7f54ffa3433d88d54b252d740`) a quatre workflows terminés avec succès, mais porte l’ancienne attente de 15 jours.

Ordre de travail recommandé : #330 → #331 → #339 → #341. Ne pas intégrer #332 indépendamment. Les quatre PR restent ouvertes et en brouillon. Aucune branche applicative n’a été modifiée dans cette étape.

La PR documentaire #347 intègre les mises à jour de la réconciliation. Son HEAD est à relire dans les métadonnées GitHub après chaque mise à jour documentaire. Les tests CI qui ne sont pas déclenchés ou terminés sur son SHA exact ne sont pas revendiqués.


## Suivi complémentaire des PR récentes — 11 décembre 2026

- #343 (restauration Windows mysqldump) : HEAD `5f9b091d1e9ed122ca41e0bfbe9e80bdfe94cfef`, 6 workflows réussis sur 6, 5 fichiers.
- #344 (verrouillage API publique/factures récurrentes) : HEAD `eea303e4694c2cbc254c9801fbfc7eb4e14347ed`, 5 workflows réussis sur 5, 6 fichiers.
- #345 (classification des réponses Wave/PayDunya) : HEAD `072d214edf06939b4b8cbe9f1eb56b77c2e2a073`, 4 workflows réussis sur 4, 1 fichier de tests.
- #346 (corps prestataires non JSON) : HEAD `b2403105160c85fc119c425a1e9c544485757134`, 5 workflows réussis sur 5, 2 fichiers.

#345 et #346 ciblent tous deux `main` au SHA `59a4a383...` et partagent `server/tests/payment-timeouts.test.js`. #346 contient les trois cas de tests nommés de #345, étend les réponses aux corps illisibles et modifie le code réel de lecture/classification dans `server/config/payments.js`. Recommandation : privilégier #346 pour la revue intégrée, garder #345 ouverte sans l’intégrer séparément tant que le recouvrement n’est pas arbitrée.

La PR documentaire #347 est ouverte en brouillon et GitHub la déclare mergeable. **État vérifié sur le HEAD exact `94047e48af5915ff355c80648db9dc958ac35102` (11 décembre 2026, 07:45 UTC)** :
- Tests Node.js/MySQL : run [48738884881](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48738884881), completed/success ; 875 tests, 873 réussis, 0 échec, 2 ignorés.
- Détection de secrets/Gitleaks : run [48738884697](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48738884697), completed/success.
- ZIP source : run [48738884846](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48738884846), completed/success.
- Recette responsive : 182 captures, 7 largeurs, dataset `worst`, réussite.
- Artefact `samafacture-recette-visuelle-2659`, ID `16498308107`, taille 103 278 361 octets, SHA-256 `2e6e617fb02664a823b2fab9b6f00d8beb96b09e280530d16c71862d71b11b3a`, rétention jusqu’au 25 décembre 2026 à 07:50:46 UTC.
Ces résultats sont associés exclusivement au HEAD indiqué. Toute nouvelle modification de la branche nécessite une nouvelle vérification CI sur son propre SHA.


## Contrôles ciblés supplémentaires — #343 et #344

- #343 : revue ciblée de la normalisation du chemin mysqldump Windows et du smoke test d’exécution d’un wrapper `.cmd` avec espaces sur runner Windows. Le HEAD exact #343 a une CI complète réussie, incluant restauration chiffrée. Le recours à `shell=true` est limité aux wrappers Windows et exige de garder les arguments strictement issus de la configuration opérateur.
- #344 : revue ciblée du helper de verrouillage produit et des routes API publique/générateur récurrent. Les verrous sont tenant-scoped et triés ; deux scénarios MySQL réels couvrent les courses création/suppression dans les deux sens. Les lignes historiques gardent désignation, quantité et prix si le produit est supprimé avant génération. CI complète réussie sur le HEAD exact #344.

Ces revues sont limitées au diff de ces PR et ne constituent pas une certification générale de toutes les routes de sauvegarde ou de stock.


## Réconciliation sécurité/sauvegardes — mise à jour du 11 décembre 2026

Le HEAD courant de la branche d’intégration #301 (`0641b72a8699791857fedb6eab88d7fd486cf85c`) contient les fusions #302, #311, #312, #313, #319, #323, #324 et #325. Les états GitHub sont tous `closed` + `merged=true`, et les merge commits ont été comparés à la branche #301 : chacun est un ancêtre de son HEAD actuel. #302 est précisément le merge commit égal au HEAD #301.

Les PR #303–#310 restent ouvertes en brouillon ; plusieurs bases sont divergentes de 128 à 167 commits. Leurs CI historiques sont vertes sur certains SHA exacts, mais les branches ne sont pas intégrables sans réconciliation. #321 et #322 restent ouvertes et non mergeables ; #323 a déjà porté le garde-fou restauration jusqu’au socle #301. #320 demeure une PR de validation combinée, pas une PR fonctionnelle à fusionner.

Les statuts et SHA sont consignés dans `docs/PR_TRACKING.md` et les métriques de divergence dans `docs/BRANCH_RECONCILIATION.md`.


## Mise à jour de suivi — 11 décembre 2026, 08:18 UTC

### HEAD et CI recontrôlés
- `main` : `59a4a383c2717dec488174dd0fb2f9bed2da8651`.
- #347, branche documentaire `docs/technical-audit-20261211` : HEAD audité `42192fa40bfb53fda37b2aa39c2f4dc93dbbdb99`, base `main`, 34 commits en avance et 0 en retard, 6 fichiers. La PR est ouverte en brouillon.
- #347 : tests automatisés run [48742195323](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48742195323), ZIP source run [48742195392](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48742195392), Gitleaks run [48742195407](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48742195407) : tous `completed/success` sur ce SHA exact.
- #348, HEAD `dac90a51cea0c89afa65dc2aacb997b81c31d29d`, base `main` au SHA `59a4a383...`, 12 commits en avance, 0 en retard et 11 fichiers modifiés. PR ouverte, brouillon, non fusionnée, mergeable selon GitHub.
- #348 : ZIP, Gitleaks, ESLint et Knip `completed/success`. Le workflow Tests Node.js/MySQL [48742045932](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48742045932) est encore `in_progress`. Job `Tests Node.js et MySQL` ID `149836389722`, étape « Exécuter les tests » en cours ; restauration chiffrée, smoke test cluster MySQL/Redis, diffusion Socket.IO et recette responsive encore en attente. Aucun résultat final n’est revendiqué.

### Divergence et incompatibilité de la pile du registre
- #240 : HEAD `5bf202a141e088845b1737c7350b2c5b75bd7b10`; comparaison avec le HEAD actuel de `main` : `diverged`, 79 commits en avance et 13 en retard. GitHub signale `mergeable=false`.
- #301 : HEAD `0641b72a8699791857fedb6eab88d7fd486cf85c`, 185 commits en avance et 0 en retard sur le HEAD exact de #240 ; sa base déclarée est ce HEAD #240.
- #326 → #327 → #328 → #329 → #330 → #331 → #332 conservent les bases empilées attendues ; chaque branche est en avance sur son parent direct et sans retard : respectivement 4, 3, 9, 4, 3, 3 et 8 commits.
- #240 et #348 ont neuf chemins modifiés en commun : `.env.example`, `docs/security/AUDIT_LEDGER_OPERATIONS.md`, `server/.env.example`, `server/app.js`, `server/config/db.js`, `server/database/migrations/015_audit_ledger.sql`, `server/middleware/tenant.js`, `server/routes/audit-events.js`, `server/utils/audit-ledger.js`. Les deux branches créent `pro_audit_events` et `pro_audit_chain_heads`, ainsi que les endpoints de consultation/export/intégrité. Ce sont deux lignées concurrentes du même registre.
- Les versions de schéma diffèrent : #240 porte `CURRENT_SCHEMA_VERSION = 26`, #348 porte également 26 depuis `main`, tandis que le HEAD #301 porte 28. La convergence doit choisir une migration linéaire unique et préserver les migrations v26+ du parent retenu.
- Le HEAD #301 de `server/config/db.js` ne reprend pas l’import `buildMysqlSecurityOptions` / `mysql-security-options` présent dans le fichier du HEAD actuel de `main`. Cet écart de protection de connexion MySQL doit être corrigé avant toute intégration.

### Décision
Garder #240, #301–#332 et #348 ouvertes et intactes. Ne pas empiler #348 par-dessus #240 ni l’inverse sans branche dédiée de convergence du registre et du numéro de schéma. Examiner d’abord la divergence de #240 et la protection de connexion MySQL, puis relancer les suites sur les nouveaux HEAD exacts. Aucun test local, démarrage Docker local, restauration locale ou test Safari n’a été exécuté dans cette étape.


## Incident CI #348 et correctif observé — 11 décembre 2026, 08:26 UTC

### Échec initial exact
- HEAD #348 `dac90a51cea0c89afa65dc2aacb997b81c31d29d`, run Tests Node.js/MySQL [48742045932](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48742045932) : `completed/failure`.
- L'étape « Exécuter les tests » s'est terminée par `Process timed out after 12m`, code 124. Deux assertions du test `audit-ledger-professional-events.test.js` étaient en succès avant l'échec du fichier et le timeout du runner.
- Rapport Node [diagnostic artifact 16500172146](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48742045932/artifacts/16500172146) : thread JS inactif, un processus enfant actif PID 10346, pipes actifs FD 23/25 ; pas de stack JS exploitable.

### Cause probable étayée par les sources
Le test crée des avoirs et des acomptes liés à une facture. Les tables `pro_avoirs` et `pro_acomptes` référencent `factures.id` avec `ON DELETE RESTRICT` dans `server/database/migrations/003_professional_modules.sql`. Le helper partagé `nettoyerUtilisateur()` ne les supprimait pas explicitement avant le compte. Si la suppression du compte échouait, l'ancien hook `after` n'appelait pas le teardown. Le journal CI n'a pas capturé le message SQL initial : cette cause est donc qualifiée de probable, pas démontrée par reproduction.

### Correctif poussé sur #348
- Nouveau HEAD : `02b43e5b7cc02581028aaaaae9aa168206afd007`.
- Commit : [test(audit): nettoyer explicitement les avoirs avant les factures](https://github.com/morn53426-ui/-samafacture-pro/commit/02b43e5b7cc02581028aaaaae9aa168206afd007).
- Le hook `after` supprime explicitement `pro_avoirs` et `pro_acomptes` avant `nettoyerUtilisateur()`, et place `teardownTestEnvironment()` dans un `finally` afin de fermer le serveur/pool même si le nettoyage échoue.
- Sur ce nouveau SHA, ZIP #348 run 48744470055, ESLint 48744470082, Knip 48744470350 et Gitleaks 48744470149 sont `completed/success`. Tests Node/MySQL run [48744470126](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48744470126) : `in_progress` lors du dernier contrôle ; aucune réussite globale revendiquée.

### PR documentaire
La PR #347 reste ouverte en brouillon sur HEAD `a91a9281f5231b80b3c640c3cccce073fe82b3b2`. ZIP 48744181571 et Gitleaks 48744181310 : succès. Tests automatisés 48744181387 : encore en cours, au smoke test de démarrage cluster MySQL/Redis au dernier relevé. Ces résultats doivent être relus sur le dernier HEAD après la présente mise à jour.


## Mise à jour CI et revue fonctionnelle — 11 décembre 2026

### PR documentaire #347 : suite complète réussie
- HEAD : `798717edf22764a89c6847b4b2edd8f820691eee`, branche `docs/technical-audit-20261211`, base `main`, PR ouverte en brouillon.
- Tests automatisés : run [48744940316](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48744940316), `completed/success` ; 875 tests, 873 réussis, 0 échec, 2 ignorés dans la suite principale.
- Les étapes intégrées supplémentaires ont réussi : restauration réelle d'une sauvegarde chiffrée avec les clients MySQL, démarrage cluster MySQL/Redis, Socket.IO inter-serveurs et recette responsive.
- Recette responsive : 182 captures, 7 largeurs, dataset `worst`.
- Artefact captures : [16500084786](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48744940316/artifacts/16500084786), `samafacture-recette-visuelle-2678`, 103 212 927 octets, SHA-256 `4e496e993111bffaf74bf0886eef2945737c624729f77224ec224e5d26b909b6`, expiration le 25 décembre 2026 à 08:34:23 UTC.
- ZIP source run 48744940357 et détection de secrets run 48744940414 : `completed/success`.

### PR #348 : évolution jusqu'au HEAD 38fba
- HEAD actuel observé : `38fba311d7f6f499b8ba2c14097f18c657d4993b`, base `main` à `59a4a383c2717dec488174dd0fb2f9bed2da8651`, 22 commits en avance, 0 en retard, 18 fichiers touchés. PR ouverte en brouillon et mergeable selon GitHub.
- Les six fichiers de tests d'upgrade ont désormais des attentes cohérentes avec le schéma final v26 : catalogue, dashboard, groupes, quota v7, compatibilité v19/v20/v21 et abonnement. Les assertions de conservation des dates d'essai, dépenses bancaires et événements comptables ont été conservées.
- La CI précédente avait échoué avec des assertions `26 !== 25`. L'assertion `activeTrials = 0` qui échouait ensuite était un effet en cascade : le test v19 avait interrompu son exécution avant le nettoyage de son compte de test. La correction actualise les attentes finales, sans affaiblir la conservation des données.
- Revue du PDF : `audit-events.js` appelait `genererPdfDepuisHtml`, fonction absente des exports de `server/utils/pdf.js`. Le générateur HTML a été ajouté, en réutilisant le navigateur partagé, la file de concurrence et en bloquant les requêtes réseau externes. Un test appelle maintenant `/api/pro/audit-events/export.pdf` en mode binaire et contrôle la signature `%PDF-`.
- Le HEAD #348 courant possède les runs suivants : tests [48746495512](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48746495512), audit statique 48746495492, ESLint 48746495520, ZIP 48746495449, Gitleaks 48746495479. À la dernière vérification : ZIP et Gitleaks réussis ; tests, Knip et ESLint en cours. Les anciens runs sur HEADs précédents ne certifient pas `38fba311...`.

### PR #350 : branche enfant devenue redondante
La PR #350, créée sur une base antérieure `02b43e5b...`, a divergé après l'avancement de #348. Les six ajustements d'attentes v26 ont été repris dans la branche #348 elle-même. #350 reste ouverte en brouillon, `mergeable=false`, sans CI pertinente sur son HEAD ; ne pas l'intégrer séparément. Aucun merge ni fermeture n'a été effectué.

### Réconciliation sécurité et migration
- Le HEAD #348 courant conserve bien `buildMysqlSecurityOptions` et applique `mysqlSecurityOptions` au pool et à la connexion initiale, conformément au HEAD de `main`.
- La divergence de #240 reste inchangée : 79 commits en avance, 13 en retard sur `main`, `mergeable=false`.
- #240 et #348 restent deux implémentations concurrentes du registre sur neuf chemins ; #301 demeure à version de schéma 28. La convergence des branches du registre doit encore choisir une seule lignée et ordonner les migrations.
- Aucune modification directe de `main`, aucun merge, aucune fermeture de PR, suppression de branche, paiement réel ni déploiement n'a eu lieu.


## Mise à jour des preuves et de la couverture HMAC — 11 décembre 2026

### PR #347 — validation complète du HEAD 0a50138
- HEAD testé : `0a50138e246ae45272943104f88af6f37d32d5ca`, base `main), PR ouverte en brouillon.
- Run Tests [48746708053](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48746708053) : `completed/success`, 875 tests, 873 réussis, 0 échec, 2 ignorés.
- Restauration réelle d'une sauvegarde chiffrée, démarrage du cluster MySQL/Redis, diffusion Socket.IO inter-serveurs et recette responsive : réussis.
- Recette visuelle : 182 captures, 7 largeurs, dataset `worst`.
- ZIP source [48746708061](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48746708061) et détection de secrets [48746708050](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48746708050) : succès.
- Artefact responsive [16501813109](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48746708053/artifacts/16501813109), `samafacture-recette-visuelle-2687), 103 300 104 octets, SHA-256 `64ea0de73115e8f89707c79c5598342b05029089c967607113fdbb3bf90421a8`, expiration 25 décembre 2026 à 08:45:06 UTC.

### PR #348 — HEAD courant 17d4c92
- HEAD : `17d4c920e842779025ee60ea4067a89b8b652977), base `main` à `59a4a383c2717dec488174dd0fb2f9bed2da8651`, 25 commits en avance, 0 en retard, 18 fichiers modifiés. PR ouverte en brouillon et mergeable selon GitHub.
- ZIP [48747856726](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48747856726), Gitleaks [48747856819](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48747856819), audit statique [48747856725](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48747856725) et ESLint [48747856940](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48747856940) : `completed/success`.
- Tests Node/MySQL [48747856850](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48747856850) : `in_progress` au dernier relevé, encore en construction Docker. Les assertions d'acomptes, remboursements, export PDF et upgrade v20 n'ont donc pas encore de résultat CI final sur ce HEAD.
- En complément des événements avoir/lien/caisse, #348 journalise maintenant dans la chaîne HMAC les événements `deposit.created`, `deposit.received`, `refund.requested` et `refund.status_changed`, en passant la même connexion transactionnelle au moteur HMAC avant `COMMIT`.
- Les tests d'intégration couvrent 11 événements ordonnés, leurs résultats, la redaction des motifs privés et la signature binaire PDF. Aucun endpoint de prestataire de paiement n'est appelé ; aucun remboursement réel n'est exécuté.
- Le scénario d'upgrade v20 conserve aussi la vérification qu'aucune date d'essai active n'est réinitialisée ; cette assertion a été reprise depuis la variante #350.

### PR #350 — code repris, branche historique conservée
Les six fichiers de tests portés par #350 sont maintenant équivalents à ceux de #348 ; pour `schema-v21-upgrade-compatibility.test.js`, la dernière assertion de conservation des périodes d'essai a aussi été reprise dans #348. La seule différence restante est un commentaire et des espacements. La PR #350 reste ouverte en brouillon sur son ancienne base `02b43e5...`, head `492b856...`, sans modification unique à reprendre. Ne pas l'intégrer séparément ; aucune fermeture n'a été effectuée.

### Réconciliation qui reste bloquante
- #240 demeure divergée de `main` : 79 commits en avance, 13 en retard, `mergeable=false`.
- #240 et #348 partagent neuf chemins et restent deux lignées d'implémentation du registre.
- #301 annonce une version de schéma v28 alors que la lignée #348 est v26. Choisir une seule migration canonique et préserver les protections MySQL avant toute intégration.


## Clôture des validations CI — 11 décembre 2026, 08:56 UTC

### PR #348 — validation finale complète
- HEAD exact : `17d4c920e842779025ee60ea4067a89b8b652977`, branche `fix/audit-ledger-module-port-20261211`, base `main`, PR ouverte en brouillon et mergeable.
- Tests Node/MySQL [48747856850](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48747856850) : `completed/success), 877 tests, 875 réussis, 0 échec, 2 ignorés, 83 suites.
- Restauration réelle d'une sauvegarde chiffrée, smoke test du cluster MySQL/Redis, Socket.IO entre deux serveurs, recette responsive et publication des captures : toutes les étapes sont `completed/success`.
- ESLint [48747856940](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48747856940), audit statique/Knip [48747856725](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48747856725), Gitleaks [48747856819](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48747856819) et ZIP [48747856726](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48747856726) : tous `completed/success`.
- Recette responsive : 182 captures, 7 largeurs, dataset `worst`.
- Artefact [16502222770](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48747856850/artifacts/16502222770), `samafacture-recette-visuelle-2690`, 103 239 081 octets, SHA-256 `18c6e8442ca48b37de195f11438b615d72599e8e1e516602879343ed082b1720), expiration 25 décembre 2026 à 08:53:47 UTC.

### PR #347 — validation finale documentaire
- HEAD exact avant la présente mise à jour : `bbaecd6be05410c38c6ccbc0b89e6fd08c388f0f`, base `main), PR ouverte en brouillon et mergeable.
- Tests [48748232087](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48748232087) : `completed/success), 875 tests, 873 réussis, 0 échec, 2 ignorés, 83 suites.
- Restauration chiffrée réelle, cluster MySQL/Redis, Socket.IO, recette responsive et captures : succès.
- ZIP [48748232032](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48748232032) et Gitleaks [48748232018](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48748232018) : succès.
- Recette responsive : 182 captures, 7 largeurs, dataset `worst`.
- Artefact [16502905991](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48748232087/artifacts/16502905991), `samafacture-recette-visuelle-2693`, 103 193 382 octets, SHA-256 `686b67ff8e7196d4d3f51de3fbed7b673634c33fa3b73063ced92cec5d19cf5e), expiration 25 décembre 2026 à 08:55:23 UTC.

Les deux succès sont associés uniquement aux HEAD exacts ci-dessus. La présente mise à jour documentaire changera le HEAD de #347 et déclenchera une nouvelle validation documentaire.


## Matrice de réconciliation — 13 commits de main absents de #240 (11 décembre 2026)

Compare exact : #240 HEAD 5bf202a141e088845b1737c7350b2c5b75bd7b10 → main HEAD 59a4a383c2717dec488174dd0fb2f9bed2da8651. Résultat : diverged, main a 13 commits absents, #240 en a 79 absents de main. Comparaison similaire : #301 a 13 commits de retard et 264 commits propres à sa branche ; #326 a 13 commits de retard et 268 commits propres à sa branche.

| SHA main absent de #240 | Sujet | À conserver au portage |
|---|---|---|
| 1a1652bf80cc0d5ef511ff544e479c9f791940a6 | WhatsApp | Fallback téléphone si le champ dédié est invalide ; code pays entreprise fourni au rendu facture. |
| 23659af25088d35485e94276e091b946cff16a69 | Dépendance unzipper | Override vers unzipper 0.12.5 et lockfile corrigé. |
| b991a9bd5b24dc762682ba345a9861bd162ae373 | bcryptjs | Upgrade à 3.0.3. |
| f5d286dba51e3ca3d527b21e750b43888e34cbbb | nodemailer | Upgrade à 10.6.4. |
| 0544e4f7d6b6ac60760b7ad454894da5e55941a9 | dotenv | Upgrade à 18.0.10. |
| d7ca1f50b758b3eb2911c0aae738ab556bde0778 | Gitleaks | Action de détection de secrets v3. |
| 32cc8a0e789f6802b8092c61dc3dcdeed9db4bc9 | Redis | Upgrade à 6.4.0. |
| 898fb8ab08f53c09b51a171d840be27d687e0bf0 | mysql2 | Upgrade à 3.26.0 et changement des exigences d'authentification RSA. |
| 5027a3dd3832089d8cb3d081bdf3098a4de195d3 | Fixtures MySQL | Générer des clés RSA éphémères dans les tests, sans PEM privé statique. |
| 80c34bac1204902682bcfa90afda810a2e43fa49 | Routeur professionnel | Découpage en accounting-crm, company-group, operations, sales-team et shared. |
| 01d66ebcfff07cc370947d86cd87b9c4607010af | Avoirs | Refuser devis/factures annulées, revalider les brouillons et sérialiser les créations concurrentes. |
| 14e5afbb486e3b3b552c935e99288629dbe4e96c | Sécurité/staging | Cookies de session, rate-limit partagé, environnement staging séparé, runbooks release/incidents. |
| 59a4a383c2717dec488174dd0fb2f9bed2da8651 | Essai gratuit | Durée de 7 jours pour les nouveaux comptes, email/Google ; préserver les dates historiques. |

Constats code :
- main/server/config/db.js importe et applique buildMysqlSecurityOptions ; #240 n'a pas cet import ni le module de sécurité sur sa branche.
- main/server/routes/professionnel.js n'est plus le routeur métier monolithique ; #240 et #301 gardent l'ancien fichier d'environ 4 430 lignes et n'ont pas le module server/routes/professionnel/sales-team.js.
- #301 garde TRIAL_DAYS = 15, contre 7 sur le main actuel.
- #301 conserve mysql2 ^3.11.0, bcryptjs ^2.4.3, nodemailer ^10.5.0 et redis ^4.7.0 au HEAD vérifié.
- #348 reprend le pool MySQL protégé et l'architecture professionnelle refactorisée de main. Sa CI complète est verte, mais cette validation n'inclut pas automatiquement les 264 commits propres à #301.

Décision : pas de rebase global ni de merge de #240/#301/#326. Créer une branche de convergence basée sur le HEAD actuel de main ; porter par domaine les changements métier encore utiles, préserver les commits listés, choisir une migration d'audit unique et monotone (main v25, #348 v26, #301 v28), puis relancer toute la CI et faire une revue humaine. Aucun rebase, retarget, merge ou fermeture n'a été exécuté.


## Addendum — suivi des piles sécurité, sauvegarde et migrations, 11 décembre 2026

### Réussites CI confirmées sur les HEAD exacts
- PR #348, HEAD `17d4c920e842779025ee60ea4067a89b8b652977`, base `main`, 25 commits, 18 fichiers, ouverte en brouillon. ZIP, ESLint, Knip, Gitleaks et workflow Tests Node.js/MySQL sont tous `completed/success`. Le run [48747856850](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48747856850) a aussi terminé avec succès la restauration réelle d'une sauvegarde chiffrée, le smoke test du cluster MySQL/Redis, la diffusion Socket.IO entre deux instances et la recette visuelle responsive avec données extrêmes.
- PR #347, HEAD `24f23f648d3899c326e78205f2b90721509c7b1f`, 6 fichiers documentaires, ouverte en brouillon. ZIP [48750498029](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48750498029), Gitleaks [48750497981](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48750497981) et tests automatisés [48750497896](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48750497896) : tous `completed/success` sur ce SHA. Le job Node/MySQL, restauration, cluster, Socket.IO et recette responsive sont tous terminés en succès.
- #243 : les quatre workflows Tests, ZIP, ESLint et Knip sont réussis sur `410fb8dec9a6cf1899ef41a3ca39fcfaeb736782`, mais la branche a divergé du parent vivant.
- #244 : les quatre workflows Tests, ZIP, ESLint et Knip sont réussis sur `0bde422247572da0776ad3da90f5f6a85c9333cb`, mais la PR reste non fusionnable selon GitHub et sa base a fortement divergé.
- #304, #305, #306, #307, #308, #309, #310, #320 et #322 : tests automatisés, ZIP, ESLint et Knip réussis sur chacun de leurs HEAD relevés. Ces succès individuels ne prouvent pas que les piles combinées sont compatibles.
- Aucun run associé au HEAD actuel n'a été retourné pour #303 ni #321.

### Divergence des branches sécurité contre leurs références de base vivantes
| PR | HEAD | Avance / retard sur la branche de base vivante | CI HEAD |
|---|---|---:|---|
| #243 | `410fb8de` | 50 / 138 | 4 contrôles réussis |
| #244 | `0bde4222` | 72 / 138 | 4 contrôles réussis |
| #303 | `0e706097` | 22 / 128 | aucun run trouvé |
| #304 | `a5403b9b` | 13 / 8 | 4 contrôles réussis |
| #305 | `3c3bc3f2` | 14 / 167 | 4 contrôles réussis |
| #306 | `ea81628d` | 9 / 128 | 4 contrôles réussis |
| #307 | `2990a792` | 11 / 0 | 4 contrôles réussis |
| #308 | `4f5bee91` | 17 / 128 | 4 contrôles réussis |
| #309 | `fdd54381` | 9 / 0 | 4 contrôles réussis |
| #310 | `fd06842e` | 5 / 128 | 4 contrôles réussis |
| #320 | `da22dd33` | 30 / 0 | 4 contrôles réussis |
| #321 | `0c3e3555` | 2 / 68 | aucun run trouvé |
| #322 | `6188e480` | 12 / 152 | 4 contrôles réussis |

### Collision migration #243 / #240 / #348
La branche cible vivante `feat/compliance-audit-ledger-lot1-20261126` contient déjà `CURRENT_SCHEMA_VERSION = 26` et applique `015_audit_ledger.sql`. La branche #243 est 138 commits en retard sur cette cible ; son `server/config/db.js` porte aussi `CURRENT_SCHEMA_VERSION = 26`, mais ajoute `015_security_alerts_cases.sql` et ne reprend pas le runner `015_audit_ledger.sql` du parent vivant. Le runner n'exécute les migrations que si `meta.version < CURRENT_SCHEMA_VERSION` : un tenant déjà en v26 risque donc de ne jamais créer les tables d'alertes après un portage naïf. Les deux migrations utilisent en outre le préfixe 015 et le même palier v26. Décision : convergence requise ; garder le registre v26, porter les alertes en v27 / migration 016, rebaser #243 sur le parent vivant, puis revalider les upgrades v25→v27 et v26→v27.
  
### Piles parallèles et doublons
- #243 et #244 partagent la même base de branche ; elles modifient toutes deux `server/app.js` et `server/config/db.js`.
- #303/#304 se recouvrent sur le routeur et les tests d'alertes ; #304 diverge aussi de sa base vivante.
- #305/#306/#308 portent des variantes superposées de `audit-ledger-schema.js`, `backup.js`, `backup-worker.js` et des tests de restauration.
- #304/#307/#309/#310 se recouvrent sur les routes d'achats/stock et les tests de verrouillage ; garder un seul ordre de verrouillage canonique.
- #321 reproduit exactement les changements de garde de restauration présents dans #323, déjà fusionnée dans la branche d'intégration audit-ledger-hardening. #321 n'a pas de CI HEAD et doit être considérée comme doublon à réconcilier, sans la fermer automatiquement.

### PR #350 — correctif de tests v26 devenu redondant
#350 reste ouverte en brouillon sur HEAD `492b856785bd5c4de1e5a7d136d9bcb5105b5d05`, base initiale `02b43e5b7cc02581028aaaaae9aa168206afd007`. La branche parente #348 a depuis avancé à `17d4c920e842779025ee60ea4067a89b8b652977` ; comparaison au parent vivant : #350 est 6 commits en avance et 12 en retard. Ses six modifications de tests v26 sont maintenant déjà présentes dans le diff de #348. Aucun run CI n'a été retourné pour le HEAD #350. Garder la PR ouverte mais ne pas intégrer sa copie séparément.

Les résultats de recette CI ci-dessus ne constituent pas une validation Safari réelle ni un déploiement de production. Aucune PR n'a été fermée ou fusionnée pendant cet audit.


## Addendum — paiements, avoirs et essai de convergence, 11 décembre 2026

### Checkout et concurrence des paiements
| PR | HEAD | Avance / retard sur `main` vivant | Mergeable | CI sur HEAD |
|---|---|---:|---|---|
| #253 | `5a6763fc2a34100a2c37bc61c8626a6f66a644b3` | 9 / 128 | non | Tests, ZIP, ESLint, Knip réussis |
| #269 | `0643d2aaeca545310212fdb67436904d54203f0c` | 14 / 57 | non | Tests, ZIP, ESLint, Knip réussis |
| #270 | `2efd4b02a2e059b624806c2dad8c2eff2416f2ff` | 7 / 54 | non | Tests, ZIP, ESLint, Knip réussis |

Les trois PR modifient les mêmes quatre chemins : `server/routes/factures.js`, `server/routes/professionnel.js`, `server/services/invoice-checkout-lifecycle.js`, `server/tests/invoice-checkout-concurrency.test.js`, plus le workflow lint. Elles représentent des variantes du même verrou de réservation facture/checkout. #269 ajoute notamment une validation explicite du fournisseur et une marge de 5 minutes sur l'expiration de réservation, mais reste 57 commits derrière `main`. Les CI vertes sont isolées à leurs HEAD anciens et ne valident pas leur portage sur le code actuel. Recommander une seule implémentation canonique après rebase/portage, avec recette checkout concurrent, paiement manuel concurrent, annulation et expiration Wave/PayDunya. Aucun paiement réel n'a été activé ni exécuté.

### Facturation / avoirs
- #337 : fermée et réellement fusionnée dans `main` le 10 décembre 2026 à 23:21:57 UTC ; HEAD de la PR `f25f25f55a01789c588a7bb7293e615c9dbf45fa`.
- #336 : toujours ouverte, non brouillon, base `refactor/professional-routes-clean-pr-20261210`, HEAD `93f93653895996859fd0462dbd87c74e0f73a48f`. Sa branche parente elle-même diverge de `main` (2 ahead / 4 behind). Les patches des deux fichiers modifiés (`server/routes/professionnel/sales-team.js` et `server/tests/professional-tenant.test.js`) sont identiques aux patches de #337 déjà fusionnée. #336 est donc redondante sur son contenu actuel ; la conserver ouverte selon la règle de conservation, ne pas réintégrer en double.
  
### Pile financière #240 / #301 / #326–#332 rafraîchie
- #240 : `5bf202a141e088845b1737c7350b2c5b75bd7b10`, 79 commits en avance / 13 en retard sur `main`, `mergeable=false`.
- #301 : `0641b72a8699791857fedb6eab88d7fd486cf85c`, base #240, 185 / 0.
- #326 → #327 → #328 → #329 → #330 → #331 → #332 : chaque maillon reste empilé et en avance / retard sur son parent direct de 4/0, 3/0, 9/0, 4/0, 3/0, 3/0, 8/0 respectivement. Toutes restent ouvertes en brouillon. Cette cohérence parentale n'annule pas la divergence initiale de #240 avec `main`.

### CI documentaire au moment de cet addendum
Avant ce nouvel addendum, PR #347 était sur HEAD `f7c94b6722fb7ae05ebc028860599cd4a382cd0b` : ZIP [48752259847](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48752259847) et Gitleaks [48752259833](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48752259833) réussis ; Tests automatisés [48752259922](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48752259922) en cours à l'initialisation des conteneurs. Le présent ajout changera encore le HEAD ; les nouveaux contrôles doivent être relus sur le SHA final après ces écritures.


### Rectification après inspection directe du code actuel de main — checkout (11 décembre 2026)

L'évaluation précédente des PR #253/#269/#270 ne tenait pas compte de l'implémentation plus récente déjà présente dans `main` au HEAD `59a4a383c2717dec488174dd0fb2f9bed2da8651). Inspection directe :
- `server/services/invoice-checkout-lifecycle.js`, blob `cc4e49c086fffe4202f052dc858631332da2bdd8` : `findActiveInvoiceCheckout()` ne traite pas `expire_at` comme une libération automatique. Le commentaire impose une confirmation du prestataire ; l'expiration locale déclenche une réconciliation uniquement.
- La même implémentation fournit `confirmedTerminalCheckoutStatus()` : Wave n'est terminal que lorsque `checkout_status === 'expired'`; PayDunya seulement pour `cancelled`, `canceled` ou `failed`. Les états incomplets/pending ne libèrent pas.
- `reserveInvoiceCheckout()` verrouille la facture avec `FOR UPDATE`, vérifie le statut de la facture, les checkouts existants, les avoirs `brouillon` et les acomptes `a_encaisser`, puis contrôle le montant/devise avant insertion.
- `server/routes/factures.js`, blob `d75a2c9c512fdb11dcb25e480185f333b4e386cb`, importe aussi les helpers d'avoir/checkout ; `server/routes/professionnel/sales-team.js`, blob `c49379ce9282170e7524b48fe1711fcf08361beb`, appelle les helpers et la réconciliation des checkouts. `server/routes/payment-webhooks.js`, blob `e140f606973e26ea32efbfcffdef64cd00361899`, utilise `confirmedTerminalCheckoutStatus` et conserve la réservation en cas d'erreur réseau/provider.
- `server/tests/invoice-checkout-concurrency.test.js`, blob `0fd28c23b10819c546a54e40e241c9359b7c9941`, teste le verrou de concurrence, les durées Wave/PayDunya, le blocage par avoir en brouillon/acompte en attente, la réconciliation/provider polling, l'isolation tenant et les statuts terminaux confirmés.

**Décision corrigée :** #253/#269/#270 sont des variantes plus anciennes/supersédées de logique déjà intégrée dans `main`, pas des candidats à porter/rebaser. Leurs helpers libèrent sur base de l'expiration locale seule, contrairement au code actuel qui exige un statut terminal du prestataire. Ne pas recopier leurs fichiers ni leur service sur `main`. Conserver leurs PR ouvertes conformément à la règle, mais ne pas les intégrer comme correctifs autonomes. Si un écart fonctionnel est identifié, créer d'abord un test de non-régression contre le comportement actuel, puis une PR ciblée sur le delta manquant seulement.

Les CI de #253/#269/#270 restent des preuves historiques sur leurs SHA respectifs, et ne doivent pas être présentées comme la validation du checkout actuel. Le statut intégré courant est celui du code et des tests du HEAD `main`; aucune recette locale supplémentaire n'a été lancée dans ce suivi.
