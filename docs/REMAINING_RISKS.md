# Risques résiduels et blocages — 11 décembre 2026

> **Repère historique :** ce document conserve l’instantané du 11 décembre 2026 à 09:07 UTC, établi sur l’ancien HEAD `59a4a383c2717dec488174dd0fb2f9bed2da8651`. Pour l’état après les fusions et la validation de 12:14 UTC, consulter [l’addendum post-fusions](POST_MERGE_STATUS_20261211_1214.md).


## Critiques

| Risque | État vérifié | Action requise |
|---|---|---|
| Pile audit non réconciliée | #240 diverge de main ; #244/#301/#326–#332 empilées | Inventaire des bases et consolidation sans perte d'historique |
| Portages #348/#349 en double | Fichiers communs, migration SQL différente | Choisir un seul cœur, fusionner les couvertures fonctionnelles dans une branche dédiée |
| Sauvegarde #319 hors main | Fusionnée dans une branche d'intégration ; le HEAD #301 est descendant du merge commit #319, pas main | Vérifier la propagation sûre vers main et revalider restauration |
| Permissions SQL | Les triggers de ligne ne suffisent pas à prouver l'immutabilité administrative | Vérifier comptes, privilèges DML/DDL, séparation migration/runtime |
| Paiements obsolètes | #253, #268, #269, #270 ont 54 à 128 commits de retard | Rebaser ou reconstruire, puis rejouer concurrence et idempotence |

## Élevés

- #303 et #310 sont signalées `mergeable=false` par GitHub.
- #321 et #322 sont également signalées `mergeable=false`.
- #336 reprend le patch d'avoirs déjà fusionné par #337 ; son refactor de routes doit être évalué séparément.
- Les protections de branche, approbations requises et règles de statut ne sont pas vérifiées.
- Les scripts de maintenance attendus renvoient 404 à la racine de main.
- La revue de redaction du registre ne garantit pas l'absence de données personnelles dans les champs texte libres.
- La migration SQL du registre varie entre #348 et #349 ; la version #349 inspectée ajoute des triggers UPDATE/DELETE absents de #348.

## Sauvegardes — risque de capacité

Le patch #319 retire le paramètre `BACKUP_RETENTION_DAYS`, la fonction de purge et son appel après sauvegarde. Le test ajouté vérifie qu'une archive de plus d'un an reste présente après la création d'un nouveau dump.

Ce changement respecte l'objectif de ne supprimer aucune archive automatiquement. Il entraîne toutefois une croissance non bornée du volume local si aucun archivage hors site ni contrôle de capacité n'est en place. Aucun mécanisme de quota, alerte de capacité ou politique d'archivage n'a été vérifié dans ce patch ciblé.

Avant d'intégrer la conservation sans purge :
- mesurer l'espace consommé par les sauvegardes en pratique ;
- prévoir une destination hors site chiffrée et supervisée ;
- alerter avant saturation du volume ;
- vérifier le chiffrement, la rotation et la disponibilité de la clé de restauration ;
- tester une restauration dans une base isolée.

## Fonctionnel non certifié

Aucune preuve actuelle n'a été produite dans ce relevé pour :
- La conformité comptable OHADA de bout en bout.
- Le rendu PDF A4/Safari et les marges d'impression sur les navigateurs cibles.
- La mise en page responsive et l'accessibilité clavier/lecteur d'écran.
- Le cycle réel des abonnements Standard, Pro et Entreprise.
- L'essai gratuit de 15 jours, l'expiration, le renouvellement et les scénarios d'horloge.
- L'isolation multi-tenant des exports, webhooks et événements d'audit.
- La restauration complète d'une sauvegarde chiffrée.
- Le comportement opérationnel de MySQL, Redis, Nginx et PDF Worker dans le Compose courant.

## Blocages d'environnement

L'accès GitHub permet les consultations de refs, PR, diffs et exécutions Actions. Il ne constitue pas un terminal de développement relié au conteneur de l'application. Aucun environnement de test dédié, aucune base de données isolée et aucun volume de sauvegarde de test n'ont été fournis pour cette étape.

Aucune restauration réelle, migration de base existante, suppression de données, modification de volume Docker, activation de paiement ou mise en production n'a été effectuée.

## Scripts introuvables

Les fichiers `audit-branches-non-destructif.sh` et `supprimer-branches-fusionnees.sh` n'ont pas été trouvés à la racine de main (404). Ne pas exécuter de script de suppression tant que son contenu exact, ses exclusions de branches PR et son mode simulation ne sont pas validés.

## Priorité suivante

1. Terminer le listing exhaustif des branches et des PR.
2. Contrôler le HEAD courant et les bases de toutes les branches empilées.
3. Revoir les diffs de #244, #303–#325 et les protections de sauvegarde.
4. Consolider le registre d'audit sans fusionner les PR en double.
5. Rebaser les PR de paiements sur main et refaire les tests de concurrence.
6. Mettre en place un environnement isolé pour restauration chiffrée, Docker, PDF et OHADA.

**Règle de sortie :** aucune mention « prêt pour production » ou « fusionnable » sans preuve spécifique au HEAD exact, vérification des règles de merge et validation humaine des risques résiduels.


## Addendum de vérification — ruleset, CI et couverture (11 décembre 2026)

### Protection GitHub de main

La protection est vérifiée via le ruleset GitHub `protect main`, ID `27410527`, actif sur `refs/heads/main`. Il interdit la suppression et les force-push, impose une PR, la résolution des fils de revue, et des status checks stricts (`Tests Node.js et MySQL` et `Build complete source archive`). Aucun bypass actor n'est configuré et l'accès de bypass de l'intégration est `never`.

**Risque résiduel :** le nombre d'approbations obligatoires est zéro et aucun reviewer obligatoire n'est défini. La politique n'impose donc pas une approbation humaine positive avant merge. L'endpoint classique protection a retourné 403, mais le ruleset actif est bien accessible.

### Preuves de tests CI qui lèvent certains blocages

Le workflow #301 sur le HEAD `0641b72a8699791857fedb6eab88d7fd486cf85c` a été inspecté dans ses logs :
- 891/892 tests Node réussis, 0 échec, 1 ignoré ;
- npm audit : 0 vulnérabilité pour les dépendances vérifiées ;
- restauration complète d'une sauvegarde AES-256-GCM via vrais clients MySQL dans une base cible éphémère ;
- comptes SQL backup/runtime avec droits différenciés et export de triggers par mysqldump ;
- cluster deux workers avec MySQL et Redis prêts, endpoints readiness/config 200 ;
- `nginx -t` réussi ;
- recette Chromium : 182 captures sur 7 largeurs, dataset worst.

Ces preuves sont propres à la CI du HEAD #301. Elles ne certifient pas main, le déploiement de l'utilisateur, Safari ou l'impression A4 physique. Le test de restauration a utilisé une base éphémère créée et nettoyée dans le runner ; aucune donnée utilisateur n'a été touchée.

### HEADs de PR ayant évolué

- #343 : HEAD `c2f7b2f9560c85eaa44378a1763b5340a8ed6677`, tous les checks retournés réussis.
- #349 : HEAD `d1a090b4b51292bc288f512787332d8bb4641e8d`, tous les checks retournés réussis.
- #351 : HEAD `781b38e5cfd38209504e9a3add56be915dd79d3c`, tests encore en cours.

Les anciennes CI vertes de #343/#349 appartiennent à leurs SHA antérieurs et ne doivent pas être recyclées comme preuve sur leurs têtes actuelles.

### État des piles fermées dans leurs branches de base

Les PR #311, #312, #313, #319, #323, #324 et #325 sont fusionnées, mais dans des branches d'intégration/sécurité empilées et non directement dans main. Ne pas les marquer « livrées sur main ».

### Inventaire

L'API paginée a recensé 186 branches et 348 PR. Le fichier exhaustif `docs/BRANCH_INVENTORY_20261211.md` conserve les 186 noms et SHA complets. La classe « aucune association directe à une PR » ne prouve pas qu'une branche est inutilisée ; aucune suppression n'est recommandée.


## Risque supplémentaire — couverture incomplète du journal signé professionnel

La revue du candidat `feat/audit-ledger-consolidated-main-20261211-v2` révèle que certaines opérations professionnelles utilisent toujours le journal historique :
- création de commande : `POST /orders` ;
- changement de statut de commande : `PUT /orders/:id/status` ;
- création de bon de livraison : `POST /orders/:id/delivery-note`.

Dans `server/routes/professionnel/shared.js`, le helper `audit()` écrit dans `pro_audit_logs`, séparément de la transaction métier, et intercepte les erreurs d'écriture. Ces événements ne sont donc pas garantis dans le registre HMAC et leur journalisation n'est pas atomique. Le candidat v2 couvre dans sa suite de tests des avoirs, acomptes, remboursements, liens de paiement et caisses, pas l'ensemble des commandes et livraisons.

Avant de prétendre à une couverture professionnelle exhaustive :
- instrumenter les trois opérations avec `appendAuditEvent` dans la connexion transactionnelle ;
- ajouter des tests de succès, de rollback et de panne d'audit ;
- vérifier l'absence de fuite inter-tenant ;
- vérifier que les journaux legacy sont conservés sans double compte ni perte historique.

## Candidat v2 : validations incomplètes

La branche `feat/audit-ledger-consolidated-main-20261211-v2` est 6 commits devant #349, sans retard, et 39 commits devant main. La CI a terminé avec succès le test Node, la restauration chiffrée, le smoke cluster et la diffusion Socket.IO ; la recette visuelle restait en cours. Les logs détaillés n'ont pas pu être lus (404 sur l'artefact de logs) et le décompte exact des tests n'est donc pas confirmé.

La branche n'a pas de PR. Ne pas créer une nouvelle proposition de fusion tant que la recette visuelle est achevée et que les lacunes de couverture signée ont été traitées ou explicitement exclues.


### Résultat vérifié après fin de la CI v2

Le workflow #48752640780 est maintenant complètement vert sur le candidat v2 : 890/892 tests Node/MySQL réussis (0 échec, 2 ignorés), npm audit sans vulnérabilité détectée, restauration AES-256-GCM 1/1 réussie, smoke MySQL/Redis, Socket.IO multi-instance et recette Chromium de 182 captures sur 7 largeurs réussis. Gitleaks, ESLint, Knip et ZIP sont également verts.

Les avertissements npm sur les scripts d'installation de @scarf/scarf et puppeteer demeurent. La couverture HMAC des commandes et bons de livraison n'est pas acquise. Safari et l'impression A4 réelle ne sont toujours pas validés.


## PR #353 — validation non terminée

Le correctif ciblé est ouvert en brouillon sur la branche enfant de la v2. Le diff est limité à deux fichiers et GitHub le signale mergeable/clean, mais aucun check-run n'était disponible au snapshot. Tant que les tests et checks requis n'ont pas terminé sur le HEAD exact `e54abe9476f05ea255d5166d38a8ce3774dd6bac`, la correction reste non validée.
