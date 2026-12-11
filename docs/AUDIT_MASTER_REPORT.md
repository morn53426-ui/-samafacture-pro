# Rapport maître — audit technique quotidien SamaFacture-Pro

**Date du relevé :** 11 décembre 2026, 09:07 UTC  
**Dépôt :** `morn53426-ui/-samafacture-pro`  
**Branche principale observée :** `main`  
**HEAD de référence :** `59a4a383c2717dec488174dd0fb2f9bed2da8651`  
**Branche de ce rapport :** `docs/audit-daily-20261211-0907-utc`

## 1. Synthèse exécutive

Le dépôt GitHub est accessible. Les métadonnées des PR, les comparaisons de commits et les exécutions GitHub Actions ont été consultées pour plusieurs lots prioritaires.

Ce document est un **instantané partiel et non une certification complète** : l'inventaire de toutes les branches distantes, l'examen exhaustif des PR fermées, les tests locaux, la restauration de sauvegardes et la recette fonctionnelle ne sont pas terminés.

Aucun changement n'a été effectué sur `main`. Aucun merge, fermeture de PR, suppression de branche, suppression de donnée, déploiement ou paiement réel n'a été effectué.

## 2. Éléments vérifiés

- `main` a été observée au SHA `59a4a383c2717dec488174dd0fb2f9bed2da8651` via la base de la PR #343.
- Les PR #343, #344, #348 et #349 ciblent ce même HEAD de base dans le relevé.
- Les PR #240, #244, #301 et #326 à #332 forment plusieurs niveaux de branches empilées.
- Les PR #253, #268, #269 et #270 ciblent `main`, mais leurs bases enregistrées sont plus anciennes que le HEAD observé.
- La PR #319 est fermée et fusionnée dans `integration/audit-ledger-hardening-20261209`, pas dans `main`.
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

Les exécutions Actions observées sur les HEAD #240, #301, #326, #331 et #332 sont positives pour les workflows retournés. Cela ne valide pas la combinaison de toute la pile ni sa réconciliation avec main.

**Recommandation :** conserver l'ordre des dépendances, mesurer chaque delta par rapport à sa base réelle, puis établir une seule branche d'intégration testable avant de proposer une PR finale.

### Sécurité et sauvegardes — #303, #310, #319 à #325

Les PR #303 et #310 sont ouvertes en brouillon et leur métadonnée GitHub indique `mergeable=false`. La PR #319 est fusionnée dans une branche d'intégration, pas dans main. Son HEAD a des exécutions tests, lint, audit statique et ZIP positives.

La comparaison du HEAD #319 à main montre une branche très divergente (116 commits propres côté tête, 13 côté main). Son code de sauvegarde n'est donc pas considéré comme livré sur main.

**Recommandation :** auditer les garde-fous de restauration et l'identité SQL sur cette pile, puis porter uniquement les changements nécessaires vers une branche basée sur un HEAD courant de main. Ne pas exécuter de restauration contre une base ou un volume existant.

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

## 5. Scripts de maintenance

Les chemins suivants à la racine de main ont renvoyé HTTP 404 :

- `audit-branches-non-destructif.sh`
- `supprimer-branches-fusionnees.sh`

Aucun des deux scripts n'a été exécuté. Leur emplacement réel reste à déterminer. Le script de suppression doit rester interdit tant que son code, ses exclusions et ses conditions ne sont pas audités et qu'une autorisation explicite n'est pas donnée.

## 6. Limites et preuves manquantes

- L'inventaire exhaustif des branches distantes et des PR ouvertes/fermées n'est pas achevé.
- Les statuts de fusion et les SHA de toutes les PR fermées ne sont pas encore réconciliés.
- Aucun clone local ou environnement d'exécution du projet n'a été utilisé dans cette étape.
- Aucun test Node local, npm audit, Gitleaks local, Knip local, lint local ou smoke test Docker n'a été exécuté par l'auditeur.
- Aucun service MySQL/Redis/Nginx/PDF Worker n'a été démarré ou modifié.
- Aucune sauvegarde n'a été restaurée et aucun volume Docker n'a été touché.
- La recette PDF A4/Safari, OHADA, responsive et les essais Standard/Pro/Entreprise restent à exécuter.
- Les règles de protection de branches et les paramètres de sécurité du dépôt restent à vérifier.

## 7. Prochaine séquence recommandée

1. Terminer l'inventaire exhaustif et figer les HEAD de toutes les branches concernées.
2. Auditer le code de la pile #240/#244/#301 et les permissions SQL du registre.
3. Réconcilier #348/#349 en une seule proposition de portage.
4. Vérifier la pile restauration/sauvegarde sans toucher aux données réelles.
5. Rebaser les lots paiements sur main et rejouer leurs tests exacts.
6. Exécuter la matrice PDF, responsive, OHADA et abonnements dans un environnement isolé.

**État final de ce relevé :** lecture GitHub et documentation partielle réalisées ; aucune intégration de code effectuée.
