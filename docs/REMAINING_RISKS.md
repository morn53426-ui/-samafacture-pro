# Risques résiduels — SamaFacture-Pro

Date : 11 décembre 2026  
HEAD vérifié de `main` : `59a4a383c2717dec488174dd0fb2f9bed2da8651`

## Blocages prioritaires

### R1 — Divergence de la branche racine du registre (#240)
- HEAD : `5bf202a141e088845b1737c7350b2c5b75bd7b10`.
- Comparaison Git avec `main` : 79 commits en avance, 13 en retard, état `diverged`.
- GitHub indique `mergeable=false`.
- Risque : omissions ou conflits sur les changements entrés dans `main` depuis la base de la pile.
- Mesure : examiner les 13 commits en retard et leurs fichiers touchés ; préparer une branche de réconciliation distincte ; revalider tous les lots enfants. Aucun rebase forcé ni mise à jour destructive.

### R2 — Bases obsolètes des PR #243 et #244
- Base historique déclarée : `c24e4328896f3147cb889fce9a2578ee6afc5391`.
- HEAD actuel de la branche #240 : `5bf202a141e088845b1737c7350b2c5b75bd7b10`, 138 commits après l’ancien point.
- #244 est non fusionnable ; #243 est marquée fusionnable mais n’est pas à jour avec la base de la pile.
- Risque : doublon ou perte d’un correctif SQL/alertes si les anciennes branches sont intégrées sans comparaison.
- Mesure : comparer les patches #243/#244 avec le contenu effectif de #301 et ses enfants ; établir une matrice des changements conservés avant toute décision.

### R3 — Absence du script d’inventaire non destructif demandé
- `audit-branches-non-destructif.sh` : HTTP 404 à la racine de `main`.
- `supprimer-branches-fusionnees.sh` : HTTP 404 à la racine de `main`.
- Risque : inventaire automatisé non reproductible ; impossible d’inspecter les protections du script destructif absent.
- Mesure : récupérer la version correcte depuis une source vérifiée ou créer un nouveau script d’inventaire en lecture seule sur branche dédiée, avec tests de syntaxe et dry-run. Ne jamais exécuter le script de suppression.

## Risques de sécurité

### R4 — Privilèges DBA et intégrité du registre
La HMAC et les triggers n’empêchent pas un administrateur disposant de privilèges DDL d’altérer les objets, de supprimer les triggers ou de tronquer les tables. Maintenir comptes runtime/migration/backup séparés, checkpoints externes et sauvegardes indépendantes.

### R5 — Secrets de chiffrement et récupération
La disponibilité des sauvegardes chiffrées dépend de la conservation des clés de chiffrement et des clés HMAC dans un coffre distinct. Valider la rotation, le stockage de clés historiques, la procédure de récupération et l’absence de secrets dans les logs/artefacts.

### R6 — Isolation multi-tenant
Les descriptions de PR indiquent des contrôles tenant-scoped, mais une revue exhaustive des routes et des exports n’a pas été effectuée dans ce contrôle. Les scénarios cross-tenant doivent être testés sur tous les endpoints et webhooks.

### R7 — Webhooks et concurrence des paiements
Les PR de la pile modifient webhooks, abonnements et opérations de paiement. Les workflows sont verts ; il faut encore examiner les tests détaillés de replay, timeout, événement ambigu, callbacks concurrents et transitions idempotentes sur le HEAD après synchronisation. Aucun paiement réel.

## Risques fonctionnels

### R8 — Comptabilité OHADA
Aucune certification de conformité OHADA n’est établie ici. Vérifier journaux, plan de comptes, TVA, numérotation, avoirs, acomptes, paiements partiels, arrondis, période et clôture, ainsi que les documents réglementaires applicables.

### R9 — PDF, impression A4 et Safari
Les documents de PR rapportent des recettes historiques, mais aucun test Safari actuel n’a été exécuté pendant cette session. Refaire la recette facture/devis, bannières pleine largeur, titre entier, répétition des en-têtes, pagination, marges, polices et export A4.

### R10 — Abonnements et essai gratuit
La pile #331/#332 concerne le cycle de vie et la concurrence des essais. Confirmer sur HEAD intégré les plans Standard, Pro et Entreprise, la durée effective de 7 jours, les dates de début/fin, les transitions à expiration et l’absence de double événement.

### R11 — Docker et sauvegardes
Les workflows CI ne remplacent pas l’inspection d’un déploiement isolé. Vérifier MySQL, Redis, Nginx, l’application, PDF worker, backup worker, comptes SQL, volumes montés en lecture seule et restauration complète sans cible de production.

### R12 — Revue humaine
La liste des reviews et threads GitHub de #301 était vide lors du contrôle. Les validations automatisées ne remplacent pas l’approbation de code, notamment pour migrations, permissions SQL, webhooks, verrouillage transactionnel et données financières.

## Limites d’exécution de ce suivi

- Aucun clone local n’était disponible dans cet environnement.
- Aucun test local Node, npm, Docker, MySQL, Redis, Safari ou PDF n’a été exécuté.
- Seuls les états GitHub et les exécutions Actions des SHA explicitement listés ont été vérifiés.
- Les résultats des anciens HEAD de #243 et #244 ne certifient pas la compatibilité de leurs bases actuelles.
- Les PR et branches non listées dans les rapports spécifiques n’ont pas été totalement réauditées lors de ce lot.

## Priorités proposées

1. Résoudre l’analyse de divergence de #240 sans écrasement de commits.
2. Vérifier la couverture réelle des correctifs #244/#243 dans #301.
3. Auditer les chevauchements de fichiers partagés entre #301 et #326–#332.
4. Rejouer la CI complète sur chaque HEAD après réconciliation.
5. Effectuer revue humaine sécurité et recette isolée SQL/sauvegardes.
6. Effectuer les recettes OHADA, PDF/Safari, responsive et abonnements avant de présenter une intégration comme complète.

## Opérations interdites maintenues

Aucune suppression de branche, PR, base, volume ou sauvegarde ; aucune fermeture ou fusion de PR ; aucune modification directe de `main` ; aucun paiement réel et aucun déploiement production.


## Mise à jour — essai gratuit 7 jours et pile Google (11 décembre 2026)

Le code courant de `main` a `TRIAL_DAYS = 7`. #332 conserve encore 15 jours dans son code et ses attentes de test. Sa CI est verte sur ce comportement, mais ne valide donc pas l’alignement avec la politique actuelle.

Le correctif déjà disponible est la chaîne #331 → #339 → #341 :
- #339 porte le changement à 7 jours dans `server/utils/free-trial.js`, `server/routes/auth.js`, les tests et la documentation.
- #341 conserve les deux tests Google/concurrence en remplaçant les attentes 15 jours par 7 jours.
- Les CI des HEAD exacts #339 (4/4) et #341 (5/5) sont toutes terminées avec succès.

Risque restant : la chaîne #341 doit encore être évaluée avec la pile de registre mise à jour et ses bases exactes. Il ne faut ni intégrer #332 séparément, ni considérer les validations de #339/#341 comme preuve d’une intégration déjà faite. Garder les essais historiques inchangés et confirmer l’absence de réinitialisation des dates lors de la synchronisation.


## Mise à jour — consolidation #345/#346

Le risque de double intégration a été clarifié par comparaison Git : #346 est un descendant direct du HEAD #345, avec 3 commits supplémentaires. Elle contient les tests de classification de #345 et les étend aux corps non JSON, ainsi qu’un changement applicatif dans `server/config/payments.js`. Le bon chemin de revue est donc #345 → #346. Garder #345 ouverte comme référence et ne pas l’intégrer séparément en parallèle de #346.


## Mise à jour — sécurité/sauvegardes #302 à #325

Le socle de durcissement actuel #301 contient déjà les intégrations suivantes, toutes confirmées par `merged=true` et par l’ascendance des merge commits dans son HEAD `0641b72a...` : #302, #311, #312, #313, #319, #323, #324 et #325. Ces lots couvrent le cycle d’alertes, la dérive des protections append-only, l’ordre des verrous stock, la conservation des sauvegardes, le refus de restauration non vide en production, les wrappers Windows mysqldump et les verrous des routes API/récurrentes.

Les PR #303–#310 demeurent ouvertes et en brouillon comme variantes historiques. Leurs bases sont fortement divergentes : les branches sources #303/#306/#308/#310 sont 128 commits en retard sur leurs bases, #305 en a 167, #304 est divergente 13/8. #307 et #309 ne sont pas en retard sur leurs parents directs, mais héritent des parents eux-mêmes obsolètes. Les anciennes CI réussies ne sont pas une preuve d’intégrabilité actuelle.

Les PR #321 et #322 restent ouvertes et non mergeables ; #321 n’a aucun run retourné pour son HEAD, et #322 possède des runs historiques réussis mais la correction de garde production #323 est déjà fusionnée dans le socle #301. Garder les PR ouvertes mais ne pas les intégrer sans comparaison patch par patch. #320 reste une PR de validation combinée, non un lot fonctionnel à fusionner.

Aucun de ces statuts n’autorise à fermer ou supprimer les PR/branches historiques. La prochaine action de code doit partir d’un HEAD courant dédié et préserver les commits déjà agrégés dans #301.


## Mise à jour — lignée concurrente du registre et schéma, 11 décembre 2026, 08:18 UTC

### R13 — Deux implémentations concurrentes du même registre
#240 et #348 ont neuf chemins communs et créent les mêmes tables, le même moteur HMAC et les mêmes endpoints. #240 est divergée de `main` (79 ahead / 13 behind, `mergeable=false`) ; #348 part du HEAD actuel de `main` (12 ahead / 0 behind). Risque : conflit de contenu, double migration, triggers concurrents et divergence de comportement. Mesure : convergence dédiée, une seule lignée canonique, PR historiques maintenues ouvertes.

### R14 — Version de schéma et pool MySQL
#240 et #348 portent chacune un incrément v26 ; #301 porte v28. Une intégration dans le mauvais ordre peut diminuer la version déclarée ou court-circuiter des migrations. Le HEAD #301 ne reprend pas l’import `mysql-security-options` visible sur `main`. Mesure : ordonner les migrations depuis le parent réellement retenu et préserver TLS vérifié / épinglage RSA ; comparer tout changement de `server/config/db.js`.

### R15 — CI partielle du portage #348
Au dernier contrôle, quatre workflows #348 étaient réussis mais le workflow Tests Node.js/MySQL restait en cours. La restauration chiffrée, le démarrage cluster, Socket.IO et la recette responsive étaient en attente. Mesure : attendre le statut final du SHA exact `dac90a51...` et lire les logs/artifacts des étapes de sauvegarde et de recette visuelle.

### R16 — Recette locale non exécutée
Aucun clone local ni environnement Docker de test n’a été utilisé dans ce lot. Les tests Node locaux, npm audit local, restauration isolée locale, Safari/A4 et validation OHADA restent non démontrés. Les résultats GitHub Actions listés ne remplacent pas ces recettes ciblées.


## Mise à jour — risque CI du hook de nettoyage #348, 11 décembre 2026, 08:26 UTC

### R17 — Nettoyage incomplet des fixtures d'audit, correction en cours de validation
Le run #348 sur `dac90a51cea0c89afa65dc2aacb997b81c31d29d` a échoué après 12 minutes avec code 124. Diagnostic Node : processus enfant PID 10346 et pipes actifs FD 23/25, sans stack JS. La nouvelle suite crée des avoirs et acomptes liés à une facture ; les deux tables ont `ON DELETE RESTRICT` vers les factures. L'ancien hook appelait le teardown après le nettoyage, sans `finally`, donc une erreur FK pouvait empêcher la fermeture des ressources et laisser le runner bloqué. Aucune erreur SQL n'étant présente dans le journal, la cause est probable mais pas formellement reproduite.

Le nouveau HEAD #348 `02b43e5b7cc02581028aaaaae9aa168206afd007` supprime explicitement les avoirs et acomptes puis garantit le teardown dans `finally`. CI de validation [48744470126](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48744470126) encore en cours au dernier contrôle. Ne pas déclarer R17 résolu avant le succès de la suite et la réalisation des étapes restauration/cluster/Socket.IO/responsive.

### R18 — CI documentaire relancée après mise à jour des rapports
PR #347, ancien HEAD `a91a9281f5231b80b3c640c3cccce073fe82b3b2` : ZIP et Gitleaks réussis ; suite tests encore en cours au smoke cluster. Le présent addendum changera le HEAD et déclenchera une nouvelle validation. Aucun résultat de cette nouvelle CI n'est présumé.


## Mise à jour — risques fonctionnels du portage #348, 11 décembre 2026

### R17 — Nettoyage des fixtures de test
Le timeout initial #348 (`dac90a51...`) est suivi d'un correctif de nettoyage : les avoirs et acomptes sont supprimés avant le compte, et le teardown est garanti par `finally`. Cette version a ensuite permis d'atteindre les assertions de migrations. Cause probable de l'ancien timeout : erreur FK pendant le nettoyage empêchant le teardown ; le log initial ne contenait pas le message SQL, donc la cause exacte n'a pas été reproduite.

### R18 — Assertions de migration obsolètes v25
Le runner porte désormais `CURRENT_SCHEMA_VERSION = 26) à cause de la migration du registre. Plusieurs tests attendaient encore 25. Six fichiers de tests ont été alignés sur 26 sans supprimer les assertions de conservation des dates d'essai, dépenses et événements comptables. Le test v20 avait vu un essai actif résiduel uniquement parce que le scénario v19 avait échoué avant son nettoyage. La suite du HEAD courant doit encore confirmer que toute la chaîne passe.

### R19 — Générateur PDF absent
L'export `/api/pro/audit-events/export.pdf` appelait une fonction absente. Le renderer `genererPdfDepuisHtml` est maintenant implémenté, avec blocage des requêtes réseau et file de concurrence partagée, et un test d'intégration vérifie la réponse binaire. Risque non résolu avant le succès de la CI complète sur HEAD #348 `38fba311...`.

### R20 — PR enfant #350 devenue redondante
La PR #350 conserve un HEAD basé sur l'ancien #348. Les corrections de ses six fichiers ont été intégrées directement dans la branche #348. GitHub signale la PR enfant non mergeable/divergente. Ne pas l'intégrer séparément ; elle reste ouverte, faute d'autorisation de fermeture.
  
### R21 — Convergence du registre
#240 et #348 partagent neuf chemins et deux implantations concurrentes du registre. #240 est divergée de `main` (79 ahead/13 behind). #301 a une version de schéma v28 tandis que la branche #348 est v26. Une seule ligne de migrations et une seule implémentation canonique doivent être retenues avant toute intégration.
  
### R22 — Validation CI du HEAD #348 courant
Sur `38fba311...), ZIP et Gitleaks sont réussis ; tests Node/MySQL, ESLint et Knip étaient encore en cours au dernier relevé. Aucune conclusion de réussite globale, recette locale, recette OHADA ou validation Safari n'est revendiquée.


## Mise à jour — couverture HMAC et état des CI, 11 décembre 2026

### R23 — Couverture des événements financiers HMAC sur #348
Les parcours d'acomptes et de remboursements utilisaient encore uniquement `pro_audit_logs`. Ils ajoutent désormais `deposit.created`, `deposit.received`, `refund.requested` et `refund.status_changed) dans la transaction métier. Les tests contrôlent les métadonnées redacted et les statuts. Risque restant : la CI du HEAD #348 `17d4c920...` est encore en cours ; les nouveaux événements ne sont pas encore certifiés par un run vert.

### R24 — Export PDF du registre
Le renderer HTML est ajouté et le test utilise le parsing binaire Supertest. Risque restant : attendre le résultat CI du nouveau HEAD afin de valider Chromium et la signature PDF en environnement runner.

### R25 — PR #350 sans changement unique
Les six fichiers de tests de la branche #350 ont été comparés à ceux de #348. Le dernier écart de contenu utile (assertion activeTrials dans l'upgrade v20) a été repris dans #348 ; les différences restantes dans ce fichier sont seulement un commentaire et des blancs. La PR #350 reste ouverte et brouillon, mais n'a plus de correctif unique à intégrer. Ne pas fusionner en parallèle ni fermer sans autorisation.

### Preuves récentes
PR #347 HEAD `0a50138e...` : Tests/ZIP/Gitleaks réussis ; 875 tests, 873 pass, 0 fail, 2 skipped ; restauration chiffrée, cluster, Socket.IO et responsive réussis (182 captures / 7 largeurs).
PR #348 HEAD `17d4c920...` : ZIP/Gitleaks/ESLint/Knip réussis ; tests Node/MySQL run 48747856850 encore en cours au dernier relevé.


## Mise à jour — preuves CI finales #347/#348, 11 décembre 2026

### Résultats obtenus
- #348 HEAD `17d4c920...` : 877 tests, 875 réussis, 0 échec, 2 ignorés ; restauration chiffrée, cluster MySQL/Redis, Socket.IO et responsive réussis ; 182 captures / 7 largeurs ; ESLint, Knip, Gitleaks et ZIP réussis.
- #347 HEAD `bbaecd6...` : 875 tests, 873 réussis, 0 échec, 2 ignorés ; restauration chiffrée, cluster, Socket.IO et responsive réussis ; 182 captures / 7 largeurs ; ZIP/Gitleaks réussis.

### R26 — Revue humaine et convergence du registre toujours requises
Les CI vertes ne résolvent pas la concurrence entre les implémentations #240 et #348, ni le décalage de schéma #301 v28 / #348 v26. Il faut encore choisir une migration canonique, attribuer une séquence monotone et revalider le durcissement MySQL/TLS sur la branche de convergence. Une revue humaine des permissions, des déclencheurs, de la rotation HMAC et des rôles DBA reste nécessaire.

### R27 — Conformité métier et exploitation
Les tests CI ne certifient pas la conformité OHADA, la validité de tous les traitements TVA/avoirs/acompte, la politique des dates d'essai en production ni l'impression Safari/A4 réelle sur tous les documents. Ces recettes spécialisées doivent rester explicitement distinctes des succès CI.


## Mise à jour — divergence legacy : 13 commits manquants, 11 décembre 2026

### R28 — Correctifs main absents de la pile #240/#301/#326
La comparaison montre 13 commits main non intégrés à la racine #240. Parmi eux : correction unzipper 0.12.5, mysql2 3.26.0 + TLS/RSA épinglée, Redis 6.4.0, upgrades bcryptjs/nodemailer/dotenv, routeur professionnel découpé, garde-fous d'avoir, staging/runbooks sécurisés et essai à 7 jours. Risque : régression de sécurité, incompatibilité API et comportement produit divergent si l'ancienne pile est intégrée sans portage.

### R29 — Ancien socle #301
Le HEAD #301 observé conserve mysql2 ^3.11.0, bcryptjs ^2.4.3, nodemailer ^10.5.0, redis ^4.7.0, un routeur professionnel monolithique et TRIAL_DAYS=15. Ces éléments divergent du main actuel. #301 est 264 commits en avance sur main et 13 en retard ; #326 est 268 en avance et 13 en retard. Les branches sont des piles historiques, pas des PR directement intégrables dans main.

Mesure : construire une convergence basée sur main, porter chaque lot utile domaine par domaine, conserver TLS/RSA, Gitleaks, staging et essais 7 jours, migration d'audit unique, puis CI complète et revue humaine. Ne pas effectuer de rebase forcé ou de merge en bloc.


## Nouveaux risques de convergence — 11 décembre 2026

### R19 — Version v26 partagée entre registre et alertes de sécurité
Le parent vivant audit-ledger lot1 est déjà à v26 et exécute `015_audit_ledger.sql`. #243, 138 commits en retard sur ce parent, déclare aussi v26 pour `015_security_alerts_cases.sql`. Les bases déjà marquées v26 ne rejouent plus le runner (`meta.version < CURRENT_SCHEMA_VERSION`) : les tables d'alertes peuvent donc manquer après portage. Résolution obligatoire : migration v27/016, runner monotone et tests d'upgrade v25/v26.

### R20 — Connexion MySQL de migration sans options héritées
#244 crée un pool de migration et une connexion initiale sans propager les options `mysql-security-options` de `main`. Risque de régression TLS/RSA lors de la convergence. Mesure : appliquer le même builder de sécurité à pool runtime, pool migratoire et connexion initiale ; vérifier que le compte runtime n'a pas de privilèges DDL.

### R21 — Branches de sécurité empilées fortement en retard
Les PR #243/#244 sont à 138 commits de retard sur leur base vivante ; #303/#306/#308/#310 à 128 commits ; #305 à 167 ; #322 à 152 ; #321 à 68. Même avec une CI verte sur leur propre HEAD, elles ne sont pas intégrables telles quelles. Mesure : choisir un parent canonique, rebaser ou porter par petits lots réversibles, puis relancer CI sur les nouveaux SHA.

### R22 — Variantes concurrentes sur alertes, sauvegardes et stock
#303/#304 se recouvrent sur route et tests alertes ; #305/#306/#308 répètent les mêmes fichiers du schéma d'audit et du worker de sauvegarde ; #304/#307/#309/#310 reprennent les mêmes routes stock/achats et tests. Mesure : une implémentation canonique par domaine, conserver les protections tenant et tester la pile assemblée.

### R23 — Correctif de garde restauration dupliqué
Le patch de #321 est identique au patch de #323 déjà fusionné dans la branche d'intégration audit-ledger-hardening ; #321 n'a pas de CI HEAD. Risque de doublon et de divergence de base. Mesure : ne pas réintégrer séparément ; conserver PR ouverte en attendant une réconciliation explicite.

### R24 — PR #350 obsolète après avancée de #348
#350 est 6 commits en avance et 12 en retard sur la branche #348 vivante. Les six changements de tests v26 sont déjà présents dans #348, validée en CI sur `17d4c920...`. #350 n'a pas de CI retrouvée sur son HEAD. Mesure : garder ouverte selon la règle de conservation des PR, ne pas fusionner sa copie ; demander une décision avant toute fermeture ou retarget.


## Nouveaux risques checkout / facturation — 11 décembre 2026

### R25 — Trois variantes concurrentes de réservation checkout
#253, #269 et #270 modifient les mêmes quatre fichiers cœur et sont respectivement à 128, 57 et 54 commits de retard sur `main`; toutes sont `mergeable=false`. Leurs CI vertes ne correspondent qu'à leurs HEAD anciens. Risque : reprendre une variante sur une route/service déjà refactorisé ou perdre une protection d'expiration. Mesure : choisir un parent unique, porter une implémentation canonique, préserver verrou facture, whitelisting provider et fenêtre de paiement réellement valide, puis relancer les tests de concurrence.

### R26 — PR #336 redondante avec #337
Le diff exact de #336 sur les deux fichiers est identique à celui de #337 déjà fusionnée dans `main`. Sa branche parent refactor est 2 ahead / 4 behind de main. Risque : double application du même patch ou divergence. Mesure : conserver #336 ouverte conformément à la règle, mais ne pas réintégrer son contenu sans changement net nouveau.


### R25 — Requalification des anciennes PR checkout (résolu comme doublon fonctionnel, suivi historique conservé)
La logique de réservation plus robuste est déjà présente dans `main` : verrou facture, réconciliation provider, absence de libération par seule expiration locale, vérification terminale explicite Wave/PayDunya, blocage sur avoir brouillon et acompte en attente. #253/#269/#270 portent des variantes plus anciennes et sont supersédées pour ces mêmes fonctionnalités. Risque résiduel : ne pas considérer leurs CI historiques comme validation du comportement actuel et ne pas recopier leur code plus faible par-dessus main. Mesure : garder les PR historiques intactes ; toute évolution future doit être motivée par un écart démontré via un nouveau test.
