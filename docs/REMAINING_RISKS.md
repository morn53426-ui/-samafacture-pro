# Risques résiduels et blocages — 11 décembre 2026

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
- L'essai gratuit de 7 jours, l'expiration, le renouvellement et les scénarios d'horloge.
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
