# Audit général — SamaFacture-Pro

**Date :** 14 décembre 2026 (UTC)  
**Dépôt :** https://github.com/morn53426-ui/-samafacture-pro  
**Branche de référence :** `main`  
**HEAD contrôlé :** `34a32a9f6e017aec116531166939d0d7d556a9e8`  
**Méthode :** inventaire GitHub en lecture seule, lecture des fichiers, diffs, PR et exécutions Actions. Les modifications de correction PDF ont ensuite été limitées à une branche dédiée existante.

## 1. État du dépôt

- Dépôt public, accès GitHub en lecture/écriture disponible.
- Branche par défaut : `main`.
- Dernier commit au début de l'audit : `34a32a9` — mise en quarantaine des confirmations legacy et restauration des garde-fous d'audit.
- 217 branches accessibles lors de l'inventaire paginé.
- 381 PR inventoriées : 82 ouvertes, 299 fermées, dont 195 fusionnées et 104 fermées sans fusion.
- Les branches et PR sont conservées. Aucun nettoyage destructif n'a été entrepris.

## 2. CI de main

Sur le HEAD exact `34a32a9f6e017aec116531166939d0d7d556a9e8` :
- Tests automatisés : succès.
- Détection de secrets : succès.
- Le statut combiné GitHub ne retourne aucun statut individuel (0 statut). Les deux workflows Actions sont les preuves utilisées ici.
- Aucun test n'a été exécuté manuellement dans un environnement local.

## 3. État fonctionnel contrôlé

### Abonnements
- `server/utils/free-trial.js` fixe `TRIAL_DAYS = 7`.
- `server/routes/auth.js` attribue 7 jours aux nouvelles inscriptions email et Google.
- Les tests couvrent Standard (normalisé en `starter`), Pro et Entreprise.
- Le changement de formule pendant l'essai ne doit pas réinitialiser le délai.
- Le commentaire de migration v21 indique explicitement que les dates historiques, y compris les essais de 15 jours, sont conservées sans recalcul.
- Conclusion : la politique actuelle de 7 jours est confirmée dans les fichiers consultés. Ne pas modifier les abonnements historiques.

### Paiements
- `POST /api/abonnement/payer` retourne HTTP 503 et les moyens de paiement sont masqués.
- La confirmation legacy valide passe à `a_rapprocher`, vérifie montant/devise/fournisseur, écrit un événement d'audit et ne modifie pas `users.plan`.
- La migration v27 ajoute un lien nullable vers les tentatives SaaS ; les enregistrements historiques restent sans lien.
- Aucun paiement réel ou checkout marchand n'a été activé.

### Factures, PDF et impression
- La génération PDF utilise Puppeteer et le rendu HTML/CSS partagé.
- La PR #385 vise Safari iOS/A4, les colonnes numériques, le pied légal et les montants FCFA/XOF.
- Sur son HEAD initial `091b0475`, la CI a rapporté 912 tests réussis, 2 échoués, 2 ignorés.
- Les échecs ont été reproduits par les logs CI : corps du tableau à 8,5 pt au lieu du minimum 9 pt ; assertion USD obsolète attendant une seule décimale.
- Trois commits ciblés ont été ajoutés à la branche PR #385 : `7e26bff`, `1075da3`, `4c012d5`. La CI sur `4c012d5` était encore en cours lors de la rédaction.

### Comptabilité / OHADA
- Le code initialise un plan de comptes de démarrage nommé SYSCOHADA, avec classes 1 à 7 représentées.
- Les ventes sont affectées à des comptes de classe 7 et les dépenses à des comptes de classe 6.
- Les tests de correspondances vérifient notamment l'équilibrage débit/crédit et l'absence de réécriture d'une écriture déjà validée.
- Le backend qualifie explicitement le plan comme « plan de démarrage à valider avec un expert-comptable local ».
- Conclusion : présence d'une base de travail compatible avec une structuration OHADA, mais aucune certification de conformité complète n'est établie par cet audit.

### Base de données
- Version de schéma déclarée : 28.
- Les migrations de base SaaS sont additives ; le test de schéma couvre le lien nullable vers les tentatives SaaS.
- Les tests de migration v21 conservent les anciennes dates d'essai.
- Les tests de migration v26→v28 couvrent la conservation des paiements legacy.
- Aucun test n'a été lancé sur la base ou le volume MySQL local de l'utilisateur.

### Docker / Redis / PDF worker
- Compose définit MySQL 8, Redis 7, app, pdf-worker et Nginx ; le fichier production ajoute Caddy.
- Le volume `mysql_data` est persistant.
- Le worker attend MySQL puis Redis Streams avant de traiter les tâches PDF.
- Le healthcheck du worker est désactivé dans Compose ; sa supervision opérationnelle indépendante reste à préciser.
- Le healthcheck MySQL `mysqladmin ping` vérifie la disponibilité du serveur, pas à lui seul l'authentification du compte applicatif. La readiness applicative doit être contrôlée séparément.
- PR #384 a été fusionnée pour documenter le diagnostic MySQL sans supprimer les volumes.

### Sécurité
- Les paiements restent désactivés.
- Le registre d'audit HMAC couvre désormais les événements de factures, portail et API publique restaurés.
- Les PR #377, #378 et #379 relatives à la migration de session et au transport des téléchargements restent ouvertes.
- Ne pas effectuer de migration d'authentification ou de rotation de clés sans plan de compatibilité, tests de sessions actives et procédure de retour arrière.

## 4. Problèmes et priorités

| ID | Composant | Constat | Cause | Priorité | Impact |
|---|---|---|---|---|---|
| PDF-001 | `public/css/style.css`, tests PDF | CI initiale #385 en échec | Règle print à 8,5 pt et assertion USD ancienne | P1 | Lisibilité et blocage CI |
| PDF-002 | Safari iOS / PDF | Recette Safari natif non exécutée | CI Chromium mobile, pas Safari iOS natif | P1 | Rendu mobile réel non certifié |
| OHADA-001 | `server/routes/professionnel/shared.js` | Plan de comptes de démarrage seulement | Périmètre volontairement partiel, validation locale requise | P1 | Risque de mauvaise imputation/compliance |
| OPS-001 | `docker-compose.yml` | Ping MySQL ne valide pas le compte applicatif | Liveness et readiness sont deux contrôles distincts | P2 | Faux positif de disponibilité |
| OPS-002 | PDF worker | Healthcheck Compose désactivé | Pas de sonde indépendante du processus worker | P2 | Détection tardive d'un worker bloqué |
| DB-001 | Migrations MySQL | Environnement local non vérifié | Aucun accès à la base/volume local | P2 | Risque de dérive de schéma non mesuré |
| SEC-001 | Abonnements | PR #382 reste ouverte alors que le code de quarantaine est visible sur main | Historique PR/branche à réconcilier | P2 | Confusion de statut, risque de doublon |
| PR-001 | Branches / PR | 217 branches et 381 PR | Accumulation de travaux empilés et branches historiques | P2 | Revue, CI et dépendances plus complexes |
| DOC-001 | Documentation d'audit | Documents existants datés du 11 décembre | Pas d'instantané unique après les derniers commits | P3 | Suivi opérationnel dispersé |

## 5. Garde-fous respectés

- Aucun commit sur `main` par cette exécution.
- Aucune branche ou PR supprimée, fermée ou fusionnée.
- Aucun volume, donnée ou backup Docker supprimé ou modifié.
- Aucun paiement réel activé.
- Les corrections PDF ont été apportées uniquement sur la branche dédiée de la PR #385.
- Les résultats CI sont distingués des tests locaux non exécutés.

## Addendum de suivi — 14 décembre 2026, 05:49 UTC

Sur la PR #385, le HEAD 4c012d5 a supprimé les deux échecs précédents (seuil typographique et assertion USD) mais a révélé une régression de pagination : une facture longue de 28 lignes est passée à 4 pages. Le correctif CSS ciblé est enregistré au commit 406710ea6c60eda81a2ad27cc9fe8e0355ef2189 : largeur de désignation augmentée, colonnes numériques conservées sans coupure, corps à 9 pt et espacement vertical réduit.

Le HEAD 406710e a déclenché une nouvelle CI. À 05:49 UTC : ESLint, Gitleaks, audit statique et ZIP réussis ; tests Node.js/MySQL et smoke test Windows encore en cours. Pas de résultat final déclaré.

La branche de PR #385 a 10 commits en avance et 3 en retard sur main. Les trois commits manquants sont eabd040 (politique documentaire 7 jours), 058a013 (documentation identifiants MySQL/volume persistant) et 34a32a9 (quarantaine des paiements legacy et restauration des protections d'audit). Aucune synchronisation automatique n'a été faite.

## Addendum sécurité — dépendance PR #382/#383 vérifiée le 14 décembre 2026
La comparaison des blobs Git confirme que les trois routes métier de factures, portail et API publique sur `main` sont identiques à celles de la branche #383 de restauration d'audit, et différentes de la branche #382 de quarantaine seule. Le commit `34a32a9` est le commit de fusion associé à #383. #382 demeure ouverte et son ancienne branche supprime les événements d'audit restaurés. Ne jamais fusionner #382 séparément ; son état doit être traité comme un PR cumulatif remplacé par l'intégration #383/34a32a9, après revue du graphe complet.


## Addendum — état du dépôt après fusion du correctif A4

**Instantané vérifié le 14 décembre 2026 après 19:51 UTC.**

- `main` : `4808a5df444524750d23e612eed58810c87f9a29`, message de fusion de PR #387.
- PR #387 : fusionnée à 19:51:34 UTC ; correction A4 iPhone et formatage monétaire, avec suppression des règles print génériques qui affectaient les autres modèles.
- CI du HEAD fusionné : cinq workflows réussis (tests Node.js/MySQL et smoke test Windows inclus).
- PR #385 : toujours ouverte en brouillon, remplacée par #387. Aucun changement d'état ni suppression de branche réalisé sur #385.
- PR #386 : ouverte en brouillon ; branche documentaire encore fondée sur l'ancien `main` `34a32a9`, désormais en retard d'un commit. Elle reste une proposition documentaire non fusionnée.
- Limite de validation : Safari iOS natif et impression sur imprimante physique non exécutés. La validation Chromium mobile ne certifie pas ces environnements.
