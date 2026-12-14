# Plan priorisé des corrections — SamaFacture-Pro

**Référence :** audit du 14 décembre 2026, HEAD main `34a32a9f6e017aec116531166939d0d7d556a9e8`.

## Lot 0 — Fiabiliser la preuve CI PDF (P1)
**État :** correction ciblée poussée sur la branche de PR #385 ; CI en cours au dernier contrôle.

- Fichiers : `public/css/style.css`, `server/tests/local-date-format.test.js`.
- Défaut reproduit par CI : cellules du tableau à 8,5 pt ; assertion USD attend une sortie à une décimale.
- Correction : 9 pt dans l'en-tête et le corps du tableau ; assertion attend désormais deux décimales pour USD.
- Tests : workflow Tests automatisés, ESLint, audit statique, Gitleaks, ZIP, smoke Windows.
- Dépendance : attendre le résultat du HEAD exact `4c012d52f8bf91cc2765a6cb4db4a2c0bbfbab0b`.
- Risque : la branche est divergente de main (9 commits en avance, 3 en retard lors de la comparaison). Ne pas rebaser automatiquement ; examiner les trois commits manquants et le diff avant synchronisation.

## Lot 1 — Recette réelle impression A4 et Safari iOS (P1)
- Fichiers : `public/facture-detail.html`, `public/css/style.css`, `public/js/api.js`, `server/tests/facture-print-mobile.test.js`.
- Vérifier : largeur imprimable A4, bandeau pleine largeur, tableau, quantités, prix, devise insécable, NINEA/RCCM, pagination, pied légal, QR code et polices lisibles.
- Reproduire sur Safari iOS natif, Chrome Android, Chrome desktop et Firefox.
- Ne pas conclure à la validation Safari à partir du seul viewport Chromium.

## Lot 2 — Validation comptable OHADA (P1)
- Fichiers : `server/routes/professionnel/shared.js`, `server/routes/professionnel/accounting-crm.js`, migrations 003/004/011/012 et tests comptables.
- Faire valider le plan de comptes, journaux, TVA, lettrage, immobilisations/amortissements, stocks, clôture et états par un expert-comptable connaissant le référentiel applicable au Sénégal.
- Ajouter des tests d'équilibrage, d'imputation et de clôture pour chaque flux.
- Dépendance : référentiel comptable et règles fiscales confirmés par le responsable métier.
- Risque : ne pas modifier les écritures historiques ni générer des écritures correctives sans procédure comptable approuvée.

## Lot 3 — Contrôle Docker/MySQL/Redis/PDF worker (P2)
- Fichiers : `docker-compose.yml`, `docker-compose.production.yml`, `server/config/database-readiness.js`, `server/workers/pdf-worker.js`, `server/config/redis.js`.
- Séparer explicitement liveness MySQL et readiness applicative.
- Étudier une sonde de santé worker qui ne déclenche pas de génération PDF.
- Vérifier Redis Streams, reprise après crash, tâches pending, TTL et idempotence.
- Tester avec un projet Compose isolé et des volumes dédiés de test, jamais avec les volumes utilisateurs.
- Aucun `down -v`, prune, reset, suppression ou remplacement de volume.

## Lot 4 — Migrations et conservation historique (P2)
- Fichiers : `server/config/db.js`, `server/database/schema.sql`, `server/database/migrations/*`, tests `schema-v21-upgrade-compatibility`, `subscription-schema`, `paiements`.
- Tester les mises à niveau v21→v28 et v26→v28 sur des bases éphémères clonées.
- Vérifier idempotence, index, contraintes FK, colonnes nullable et conservation des anciennes dates d'essai/paiements.
- Ne jamais appliquer une migration sur le volume réel sans sauvegarde vérifiée, plan de restauration et autorisation explicite.

## Lot 5 — Sécurité sessions et téléchargements (P2)
- PR concernées : #377, #378, #379.
- Cartographier tous les clients web/mobile, les tokens Bearer actifs, le logout et la révocation.
- Ajouter tests de compatibilité, CSRF, cookies Secure/HttpOnly/SameSite, expiration et révocation.
- Ne pas fusionner les PR séparément sans valider leur ordre et leurs dépendances.

## Lot 6 — Réconciliation branches/PR (P2)
- Cartographier les branches de travail, bases des PR empilées, commits communs, PR remplacées et dépendances.
- Établir un tableau de disposition : conserver, remplacer, archiver ou proposer fermeture.
- Aucune suppression de branche et aucune fermeture de PR sans validation explicite de l'utilisateur.

## Lot 7 — Documentation et exploitation (P3)
- Actualiser runbooks, registre de risques, procédures de restauration et matrice de tests.
- Documenter les prérequis de recette et les contrôles post-déploiement.
- Garder des résultats horodatés avec SHA exact et liens Actions.

## Ajustement du lot PDF — 14 décembre 2026
- Le premier correctif à 9 pt a révélé une pagination en 4 pages pour une facture de 28 lignes. Cause directe : hauteur cumulée du tableau et retours à la ligne dans la colonne désignation.
- Un correctif CSS minimal est poussé sur la branche PR #385 au commit 406710e : désignation 42 %, quantité 8 %, prix unitaire 18 %, TVA 8 %, total 24 %, corps 9 pt, interligne 1,15 et padding vertical 2 px.
- Garder le seuil 9 pt ; ne pas baisser le seuil du test ni supprimer le suivi de règlement, le pied légal ou les totaux.
- Attendre CI sur le SHA exact, puis contrôler les captures A4 et faire une recette Safari iOS native.
- La branche #385 est en retard de trois commits sur main ; examiner les commits manquants avant toute synchronisation.
## Suite des lots — 14 décembre 2026

### Lot PDF-A4 (P1) — validation du correctif Tech
- Régression reproduite sur `c74a4bd`: modèle Tech, line-height `17.1px` au lieu de `15px`.
- Correctif ciblé poussé sur la branche existante #385 au SHA `f453611d40ff342f5d3dc869450adadecd79672d`, une seule déclaration CSS ajoutée.
- Sortie attendue : CI complète verte sur le SHA exact, inspection des captures et contrôle du nombre de pages. Ne pas synchroniser la branche tant que les trois commits manquants de `main` n'ont pas été relus.

### Lot OHADA-AVOIRS (P1) — bloqué par la spécification métier
- Point de départ : avoirs stockés par montant global, sans ventilation HT/TVA/TTC ni lignes figées ; la validation ne poste pas au grand livre.
- Prérequis obligatoire : validation écrite par expert-comptable local des règles d'allocation, des taux/arrondis, remises, frais et comptes/journaux.
- Après validation seulement : migration additive, lignes d'avoir avec snapshots, posting équilibré/idempotent transactionnel et réconciliation rapports/avoirs/remboursements.
- Ne pas créer de migration ni recalculer les avoirs historiques sans procédure de reprise approuvée.

### Lot OPS-PDF-WORKER (P2) — supervision
- Le healthcheck Compose est volontairement désactivé car le worker n'expose pas de serveur HTTP local.
- Concevoir un heartbeat Redis et une mesure de progression/lag ; tester worker bloqué, arrêt, perte Redis, reprise et workers concurrents avant de toucher au Compose.

### Lot DB-MYSQL (P2) — migrations et restauration
- Le schéma courant est v28. Les migrations v21→v27 protègent notamment les dates d'essai, événements de facture, correspondances tenant-aware, audit HMAC et lien nullable des paiements legacy.
- Utiliser uniquement la base de test isolée et les scénarios de migration déjà contrôlés (`DB_NAME` de test). Ne pas lancer les scénarios qui font `DROP TABLE`/`ALTER TABLE DROP COLUMN` sur une base utilisateur.
- Étendre/relancer les upgrades historiques v8, v19, v20, v21 et v26 avec snapshots/restore isolés ; consigner les SHA exacts.


## État actualisé du lot impression A4 — 14 décembre 2026

- **Correction de code et CI : terminées dans `main`**, commit `4808a5df444524750d23e612eed58810c87f9a29`, PR #387 fusionnée.
- **Preuves CI :** cinq workflows réussis sur le HEAD de #387 ; jobs Node.js/MySQL et smoke test Windows réussis. Deux contrôles push de `main` observés ensuite (tests et secrets) sont réussis.
- **Ancienne PR #385 :** toujours ouverte en brouillon, remplacée par #387 ; ne pas la fermer sans autorisation explicite.
- **Acceptation terrain : non terminée.** Il reste à imprimer depuis Safari iOS sur un iPhone réel et depuis une imprimante physique. Vérifier modèle Tech, Luxe, Signature, Platine et Classique, factures denses, montants XOF/FCFA et pied légal.
- Ne pas déclarer la compatibilité iOS certifiée avant cette recette réelle.
