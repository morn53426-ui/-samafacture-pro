# Rapport maître — audit technique quotidien SamaFacture-Pro

> **Repère historique :** ce document conserve l’instantané du 11 décembre 2026 à 09:07 UTC, établi sur l’ancien HEAD `59a4a383c2717dec488174dd0fb2f9bed2da8651`. Pour l’état après les fusions et la validation de 12:14 UTC, consulter [l’addendum post-fusions](POST_MERGE_STATUS_20261211_1214.md).


**Date du relevé :** 11 décembre 2026, 09:07 UTC  
**Dépôt :** `morn53426-ui/-samafacture-pro`  
**Branche principale observée :** `main`  
**HEAD de référence :** `59a4a383c2717dec488174dd0fb2f9bed2da8651`  
**Branche de ce rapport :** `docs/audit-daily-20261211-0907-utc`

## 1. Synthèse exécutive

Le dépôt GitHub est accessible. Les métadonnées des PR, les comparaisons de commits, les diffs et les exécutions GitHub Actions ont été consultés pour plusieurs lots prioritaires.

Ce document est un **instantané partiel et non une certification complète** : l'inventaire de toutes les branches distantes, l'examen exhaustif des PR fermées et plusieurs recettes fonctionnelles restent à terminer.

Aucun changement n'a été effectué sur `main`. Aucun merge, fermeture de PR, suppression de branche, suppression de donnée, déploiement ou paiement réel n'a été effectué. Les tests de restauration cités ci-dessous ont été réalisés par GitHub Actions dans son runner isolé, pas sur une base utilisateur.

## 2. Éléments vérifiés

- `main` a été observée au SHA `59a4a383c2717dec488174dd0fb2f9bed2da8651` via la base de la PR #343 et celle de la PR documentaire #351.
- Les PR #343, #344, #348 et #349 ciblent ce même HEAD de base dans le relevé.
- Les PR #240, #244, #301 et #326 à #332 forment plusieurs niveaux de branches empilées.
- Les PR #253, #268, #269 et #270 ciblent `main`, mais leurs bases enregistrées sont plus anciennes que le HEAD observé.
- La PR #319 est fermée et fusionnée dans `integration/audit-ledger-hardening-20261209`, pas directement dans `main`.
- Le HEAD #301 descend du merge commit de #319 : la comparaison GitHub entre `cfdab9fd250b2c9ba00e7376bb87673dc96ae7a0` et `0641b72a8699791857fedb6eab88d7fd486cf85c` retourne `ahead`, 147 commits en avance et 0 en retard.
- La PR #337 est fermée et fusionnée dans `main` le 10 décembre 2026 à 23:21:57 UTC.
- La PR #336 contient le même patch fonctionnel d'éligibilité des avoirs et les mêmes ajouts de test que #337, mais sa base est une branche de refactor distincte.

## 3. Écarts mesurés par rapport à main

Comparaisons GitHub effectuées avec `main` résolue au HEAD de référence ci-dessus :

| PR | Commits présents sur la tête et absents de la base | Commits présents sur main et absents de la tête | Statut de comparaison |
|---|---:|---:|---|
| #240 | 79 | 13 | diverged |
| #253 | 9 | 128 | diverged |
| #268 | 2 | 57 | diverged |
| #269 | 14 | 57 | diverged |
| #270 | 7 | 54 | diverged |
| #343 | 5 | 0 | ahead |
| #344 | 6 | 0 | ahead |
| #348 | 25 | 0 | ahead |
| #349 | 31 | 0 | ahead |

Ces mesures sont celles de l'API compare GitHub au moment du relevé. Elles ne sont pas une mesure de complexité, de valeur fonctionnelle ou de sécurité.

## 4. Résultats prioritaires et recommandations

### Registre financier et audit — #240, #244, #301, #326 à #332

La PR #240 est ouverte en brouillon, avec 79 commits propres et 13 commits de retard/divergence vis-à-vis de main. La PR #244 est empilée sur la branche de #240. La PR #301 est basée sur la tête de #240. Les PR #326 à #332 forment une chaîne de dépendances successives.

Les exécutions Actions observées sur les HEAD #240, #301, #326, #331 et #332 sont positives pour les workflows retournés. Le workflow Tests automatisés de #301 a été inspecté jusque dans ses logs : job MySQL/Node réussi, 891/892 tests passés dans la suite générale (0 échec, 1 test ignoré), puis test de restauration chiffrée distinct réussi. Cela ne valide pas la combinaison de toute la pile ni sa réconciliation avec main.

**Recommandation :** conserver l'ordre des dépendances, mesurer chaque delta par rapport à sa base réelle, puis établir une seule branche d'intégration testable avant de proposer une PR finale.

### Sécurité et sauvegardes — #303, #310, #319 à #325

Les PR #303 et #310 sont ouvertes en brouillon et leur métadonnée GitHub indique `mergeable=false`. La PR #319 est fusionnée dans une branche d'intégration, pas dans main. Son HEAD a des exécutions tests, lint, audit statique et ZIP positives.

La comparaison du HEAD #319 à main montre une branche très divergente (116 commits propres côté tête, 13 côté main). Le HEAD #301 descendant du merge #319 prouve que la conservation des sauvegardes est présente dans cette pile d'intégration ; elle n'est pas démontrée comme livrée sur main.

Le patch #319 retire la purge automatique des archives. Cela protège de la suppression automatique, mais implique une croissance non bornée du stockage local si aucun archivage externe et contrôle de capacité ne sont prévus.

**Recommandation :** conserver la protection sans purge, mais ajouter une surveillance de capacité, un archivage hors site chiffré et une procédure de restauration testée. Ne pas exécuter de restauration contre une base ou un volume existant.

### Paiements et concurrence — #253, #269, #270

Les trois PR ont des tests automatisés et workflows lint/Knip/ZIP réussis sur leurs HEAD examinés. Elles restent très en retard sur main : respectivement 128, 57 et 54 commits derrière selon les comparaisons.

**Recommandation :** ne pas se fier aux résultats historiques comme validation de la branche courante. Rebaser ou reconstruire sur main dans une branche dédiée, puis rejouer tests de concurrence, paiements manuels et idempotence. Aucun paiement réel ne doit être activé.

### Facturation et avoirs — #336, #337

La PR #337 est fusionnée dans main. Le patch de #336 reproduit les contrôles d'éligibilité et les tests associés de #337. #336 inclut également une base de refactor des routes professionnelles et ne doit pas être considérée comme une simple PR de correction d'avoir.

**Recommandation :** préserver #336 sans la fermer ; comparer séparément le refactor des routes avant toute nouvelle intégration.

### Sauvegardes Windows et verrouillage produit — #343, #344

Ces PR sont ouvertes en brouillon, ont main comme base et sont à jour sur le HEAD observé. Leurs workflows retournés sont réussis. #343 comprend un smoke test Windows mysqldump réussi. #344 comprend les tests de verrouillage produit.

**Recommandation :** elles sont prêtes pour une revue humaine approfondie, mais ne sont pas fusionnées et restent en brouillon.

### Portages du registre — #348 et #349

Les deux PR ciblent le même HEAD de main et ont des workflows positifs. Elles modifient plusieurs mêmes fichiers. Le blob de `server/utils/audit-ledger.js` est identique, mais la migration SQL diffère : la version #349 ajoute des triggers bloquant UPDATE et DELETE sur les événements, absents de la migration #348.

**Recommandation :** ne pas intégrer séparément les deux portages. Garder une source unique pour le cœur du registre et réconcilier les événements métiers propres à chaque branche.

## 5. Preuves d'intégration CI — PR #301

Workflow : [Tests automatisés — run 48643532105](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48643532105), HEAD `0641b72a8699791857fedb6eab88d7fd486cf85c`. Job `Tests Node.js et MySQL`, ID `149499291880`, terminé en succès.

Les logs confirment :
- MySQL et Redis healthy au démarrage du job.
- Configuration Docker Compose vérifiée, attente de santé de l'application par le PDF Worker et test `nginx -t` réussis.
- Comptes SQL séparés : runtime DML, migration DDL et sauvegarde ; contrôle de lecture des triggers et export mysqldump réussis.
- `npm audit` retourne 0 vulnérabilité pour le snapshot de dépendances testé ; des avertissements subsistent sur les scripts d'installation de `@scarf/scarf` et `puppeteer` non encore couverts par `allowScripts`.
- 892 tests, 891 réussis, 0 échec et 1 ignoré dans la suite Node générale.
- Un test de round-trip distinct crée une sauvegarde chiffrée AES-256-GCM et la restaure dans une base cible éphémère : 1 test réussi, 0 échec.
- Smoke test du cluster : deux workers, MySQL prêt, Redis opérationnel, endpoints readiness/config renvoyant 200.
- Recette responsive Chromium : 182 captures sur 7 largeurs avec dataset extrême `worst`. [Artefact visuel](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48643532105/artifacts/16456106624).

Ces preuves concernent ce HEAD #301 dans l'environnement éphémère GitHub Actions. Elles ne certifient ni le déploiement de production, ni Safari, ni l'impression PDF A4 physique.

## 6. Scripts de maintenance

Les chemins suivants à la racine de main ont renvoyé HTTP 404 :

- `audit-branches-non-destructif.sh`
- `supprimer-branches-fusionnees.sh`

Aucun des deux scripts n'a été exécuté. Leur emplacement réel reste à déterminer. Le script de suppression doit rester interdit tant que son code, ses exclusions et ses conditions ne sont pas audités et qu'une autorisation explicite n'est pas donnée.

## 7. Limites et preuves manquantes

- L'inventaire exhaustif des branches distantes et des PR ouvertes/fermées n'est pas achevé.
- Les statuts de fusion et les SHA de toutes les PR fermées ne sont pas encore réconciliés.
- Aucun clone local ou environnement d'exécution de l'auditeur n'a été utilisé.
- Les tests Node/SQL, la restauration chiffrée, la recette Docker/Redis/Nginx et la recette responsive cités sont des preuves CI sur #301, pas des exécutions locales ni des validations de main.
- Aucun volume Docker utilisateur n'a été démarré ou modifié ; aucune sauvegarde utilisateur n'a été restaurée.
- La recette Safari, l'impression PDF A4 physique, OHADA et les essais Standard/Pro/Entreprise restent à valider.
- Les règles de protection de branches et les paramètres de sécurité du dépôt restent à vérifier.
- La politique de croissance du stockage en l'absence de purge doit être compensée par capacité/archivage supervisés.

## 8. Prochaine séquence recommandée

1. Terminer l'inventaire exhaustif et figer les HEAD de toutes les branches concernées.
2. Auditer le delta restant de #240/#244/#301 et les permissions SQL complètes.
3. Réconcilier #348/#349 en une seule proposition de portage.
4. Compléter la politique de capacité/archivage des sauvegardes sans purge destructive.
5. Rebaser les lots paiements sur main et rejouer leurs tests exacts.
6. Exécuter la matrice PDF A4/Safari, OHADA et abonnements dans un environnement isolé.

**État final de ce relevé :** lecture GitHub, revue de code ciblée, inspection détaillée des logs CI #301 et documentation partielle réalisées ; aucune intégration de code applicatif effectuée.


## 9. Addendum — inventaire exhaustif et protections (11 décembre 2026, actualisation)

### Inventaire GitHub paginé

L'inventaire a ensuite été terminé par pagination de toutes les pages GitHub :

- **186 branches distantes** ;
- **348 Pull Requests** : 73 ouvertes et 275 fermées ;
- parmi les PR fermées : **175 fusionnées** et **100 fermées sans fusion**.

Classification exclusive des branches selon la relation PR directe observée :
- 73 têtes de PR ouverte ;
- 71 têtes de PR fusionnée, sans PR ouverte sur le même nom ;
- 23 têtes de PR fermée sans fusion, sans PR ouverte/fusionnée sur le même nom ;
- 1 branche utilisée seulement comme base : `main` ;
- 18 branches sans association directe en tête ou base de PR.

L'inventaire détaillé avec les noms, SHA complets, classes et numéros de PR est dans [docs/BRANCH_INVENTORY_20261211.md](BRANCH_INVENTORY_20261211.md). Ce classement ne constitue jamais une autorisation de suppression : scripts, workflows, descendants et références externes restent à contrôler.

### Ruleset actif sur main

Le ruleset GitHub `protect main` (ID `27410527`) est actif et cible exactement `refs/heads/main`. Il impose :
- interdiction de suppression de la branche ;
- interdiction de force-push/non-fast-forward ;
- passage par Pull Request ;
- résolution des fils de revue et contrôle supplémentaire des modifications non attribuées ;
- contrôles de statut stricts : `Tests Node.js et MySQL` et `Build complete source archive` ;
- aucun acteur de bypass et `current_user_can_bypass=never`.

**Réserve importante :** le nombre d'approbations obligatoires est configuré à **0** et aucun reviewer obligatoire n'est défini. Le ruleset impose donc une PR, mais ne garantit pas à lui seul une approbation humaine positive. L'endpoint classique `branches/main/protection` renvoie 403 à l'intégration ; le ruleset, qui est l'élément de protection effectivement consulté, est bien lisible.

### Actualisation des HEAD de PR ayant bougé

Les têtes suivantes ont changé après le premier relevé et remplacent les SHA historiques donnés plus haut pour toute décision actuelle :

| PR | HEAD actualisé | Écart à main (59a4a383...) | État CI observé |
|---|---|---|---|
| #343 | `c2f7b2f9560c85eaa44378a1763b5340a8ed6677` | 9 en avance, 0 en retard | tests, ESLint, Gitleaks, audit statique et ZIP réussis |
| #349 | `d1a090b4b51292bc288f512787332d8bb4641e8d` | 33 en avance, 0 en retard | tests, ESLint, Gitleaks, audit statique et ZIP réussis |
| #351 | `781b38e5cfd38209504e9a3add56be915dd79d3c` | 12 en avance, 0 en retard | tests en cours ; Gitleaks et ZIP réussis |

#344 reste à `eea303e4694c2cbc254c9801fbfc7eb4e14347ed` et #348 à `17d4c920e842779025ee60ea4067a89b8b652977`, tous contrôles Actions retournés réussis sur ces SHA. Les anciens succès #343 (`5f9b...`) et #349 (`db9bbc...`) ne remplacent pas la validation encore en cours de leurs nouveaux HEAD.

La PR #351 reste ouverte, en brouillon, non fusionnée et cible `main`. Elle contient sept fichiers de documentation uniquement, dont l'inventaire exhaustif. Aucun code applicatif n'y est modifié.

### Actualisation des limites

L'inventaire branches/PR est terminé au snapshot ci-dessus. Le workflow #301 a aussi démontré, dans un runner CI éphémère, une restauration chiffrée AES-256-GCM, un smoke cluster MySQL/Redis, un test Nginx et une recette Chromium responsive. Ces résultats ne constituent pas une validation locale, Safari, impression A4 physique ou production.


### Dernière relecture CI — 11 décembre 2026, 09:20 UTC

- #343 HEAD `c2f7b2f9560c85eaa44378a1763b5340a8ed6677` : workflow tests `48752011577` terminé avec succès ; ZIP, ESLint, Gitleaks et audit statique réussis.
- #349 HEAD `d1a090b4b51292bc288f512787332d8bb4641e8d` : workflow tests `48751823643` terminé avec succès ; ZIP, ESLint, Gitleaks et audit statique réussis.
- #351 HEAD `781b38e5cfd38209504e9a3add56be915dd79d3c` : PR documentaire ouverte, draft, non fusionnée, 18 commits, 7 fichiers ; tests `48753281236` encore en cours, Gitleaks et ZIP réussis.


## 10. Candidat de consolidation découvert — audit du registre v2

Une branche distante sans PR associée a été examinée : `feat/audit-ledger-consolidated-main-20261211-v2`, HEAD `8ed12e482e0b16e3a0d62479e69d01a6b02c91d2`.

Comparaison GitHub :
- avec `main` : 39 commits en avance, 0 en retard ;
- avec le HEAD #349 `d1a090b4b51292bc288f512787332d8bb4641e8d` : 6 commits en avance, 0 en retard ;
- la variante v1 `99e8694b841229df6f03349c9e01ace6e6d794ad` diverge de v2 (8 commits de chaque côté). La v2 est donc la candidate la plus linéaire par rapport à #349.

La v2 conserve le cœur et la migration de #349, et ajoute la documentation d'exploitation, les événements professionnels et tests de ces événements, ainsi que des changements tenant/auth et de compatibilité de schéma. Elle constitue une piste pour éviter d'intégrer séparément #348 et #349, mais n'est pas encore une PR et n'est pas déclarée prête à fusion.

### CI du candidat v2

Workflow Tests automatisés : run `48752640780`, HEAD `8ed12e482e0b16e3a0d62479e69d01a6b02c91d2`. Au dernier relevé des jobs :
- setup, build Docker, installation dépendances et smoke Redis Streams : réussis ;
- vérification de dépendances/vulnérabilités : étape terminée avec succès ;
- step d'exécution des tests : terminé avec succès ;
- test de restauration chiffrée via les vrais clients MySQL : terminé avec succès ;
- smoke test du cluster MySQL/Redis, diffusion Socket.IO entre deux instances : terminés avec succès ;
- recette responsive visuelle : encore en cours ;
- publication des captures : en attente.

Les jobs Gitleaks, ESLint, audit statique et ZIP retournés sur ce HEAD sont réussis. Les logs de sortie complets du job n'ont pas été récupérés lors de cette consultation (endpoint du blob de logs renvoyant 404) ; aucun nombre de tests n'est donc avancé ici. [Run CI du candidat v2](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48752640780).

### Portée et limite découverte dans les routes professionnelles

La revue de `server/routes/professionnel/sales-team.js` montre que les événements signés de certaines opérations (avoirs, acomptes, remboursements, liens de paiement, caisses et mouvements) sont insérés via `appendAuditEvent(..., conn)` dans la transaction SQL correspondante.

En revanche, les routes `POST /orders`, `PUT /orders/:id/status` et `POST /orders/:id/delivery-note` continuent d'appeler `audit()` du module `server/routes/professionnel/shared.js`, qui écrit seulement dans l'ancien `pro_audit_logs` après l'opération et intercepte les erreurs d'écriture. Ces actions ne sont donc pas couvertes par la chaîne HMAC signée et ne disposent pas de la même garantie atomique. Il s'agit d'une limite de périmètre à résoudre si la cible est une couverture complète des opérations professionnelles.

**Décision du relevé :** conserver la v2 comme meilleure base candidate à examiner ; ne pas créer une quatrième proposition de portage, ne pas fusionner #348/#349, et ne pas déclarer la v2 prête tant que la recette visuelle n'est pas terminée et que la portée des événements professionnels n'est pas validée.


### Résultat final CI — consolidation v2

La relecture ultérieure du run `48752640780` a confirmé que tous ses jobs sont maintenant terminés avec succès sur le HEAD `8ed12e482e0b16e3a0d62479e69d01a6b02c91d2` :

- suite Node/MySQL : 892 tests, 83 suites, 890 réussis, 0 échec, 2 ignorés ;
- `npm audit` : 0 vulnérabilité détectée dans le snapshot CI ;
- scripts d'installation non encore autorisés par `allowScripts` : `@scarf/scarf@1.4.0` et `puppeteer@25.17.0`, à examiner ;
- restauration chiffrée AES-256-GCM avec vrais clients MySQL : 1 test réussi ;
- smoke de démarrage du cluster MySQL/Redis : réussi ;
- diffusion Redis/Socket.IO entre deux serveurs : 1 test réussi ;
- recette Chromium worst-case : 182 captures sur 7 largeurs, réussie ;
- Gitleaks, ESLint, audit statique/Knip et ZIP : succès.

Ce run complet fait de la v2 une candidate techniquement mieux validée que les portages indépendants #348/#349. La lacune de couverture signée des commandes et bons de livraison reste à résoudre ou à exclure formellement avant PR.


## 11. Correction proposée — PR #353 (non validée)

Une branche dédiée `fix/audit-ledger-sales-orders-delivery-atomic-20261211` a été créée depuis la candidate v2. La PR brouillon [#353](https://github.com/morn53426-ui/-samafacture-pro/pull/353) cible uniquement `feat/audit-ledger-consolidated-main-20261211-v2`, pas main.

- HEAD : `e54abe9476f05ea255d5166d38a8ce3774dd6bac`.
- Trois commits au-dessus de v2, aucun retard.
- Deux fichiers modifiés : `server/routes/professionnel/sales-team.js` et `server/tests/audit-ledger-professional-events.test.js`.
- Les trois opérations commande, changement de statut et bon de livraison écrivent désormais l'événement signé avant le commit et gardent l'ancien journal pour compatibilité.
- Deux tests sont ajoutés : chemin de succès et rollback en cas de configuration HMAC invalide.

À la dernière consultation, le HEAD était propre/mergeable selon GitHub, mais aucun check-run n'était encore retourné. Aucun test local n'a été exécuté. **Cette PR reste en attente de CI et de revue ; ne pas fusionner.**


## 12. Addendum de mise à jour — couverture commandes/livraisons sur main (12 décembre 2026)

Les sections précédentes conservent des constats historiques faits sur l'ancienne candidate v2 et les PR #352/#353. Ils ne décrivent plus le main courant.

Vérification au SHA `0fb59c7b625e7705c0fcd19783e6071f1336f321` :
- `server/routes/professionnel/sales-team.js` contient `appendAuditEvent(..., conn)` pour `order.created`, `order.status_changed` et `delivery_note.created`.
- La création d'un bon de livraison journalise également la transition de la commande vers `preparee` dans la même transaction.
- `server/tests/audit-ledger-professional-events.test.js` couvre le chemin de succès, les métadonnées sans notes privées, l'intégrité HMAC et le rollback de la création de commande, du changement de statut et du bon si la configuration HMAC est invalide.
- La couverture commande/livraison n'est donc plus un blocage ouvert sur le main à cette date. Les anciens journaux `pro_audit_logs` sont conservés.

La durée d'essai actuellement présente sur ce SHA de main reste de 7 jours. Les propositions de rétablissement à 15 jours (#369 et #373) sont des PR distinctes encore ouvertes ; elles ne doivent pas être décrites comme déjà livrées sur main. Ne pas fusionner ces propositions en double.

Cet addendum corrige le statut courant sans modifier ni effacer les instantanés historiques du rapport.
