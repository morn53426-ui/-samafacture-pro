# Audit sécurité — relevé partiel du registre signé

> **Repère historique :** ce document conserve l’instantané du 11 décembre 2026 à 09:07 UTC, établi sur l’ancien HEAD `59a4a383c2717dec488174dd0fb2f9bed2da8651`. Pour l’état après les fusions et la validation de 12:14 UTC, consulter [l’addendum post-fusions](POST_MERGE_STATUS_20261211_1214.md).


**Branche de code inspectée :** PR #349, HEAD `db9bbcdb5bd8d5c6c317f99446ecc4ce8ac13bab`.  
Les fichiers communs contrôlés avec #348 ont des blobs identiques pour `server/utils/audit-ledger.js` et `server/routes/audit-events.js`.

## 1. Contrôles observés dans le code

### Intégrité cryptographique

Dans `server/utils/audit-ledger.js` :

- HMAC-SHA-256 sur une représentation JSON stable des champs de l'événement.
- Dérivation HKDF avec séparation de domaine et version de clé.
- Support d'un keyring versionné via `AUDIT_LOG_HMAC_KEYRING`.
- En production, une clé HMAC dédiée ou `DATA_ENCRYPTION_KEY` est requise ; le repli sur `JWT_SECRET` est limité au non-production.
- Comparaison des empreintes avec `crypto.timingSafeEqual`.
- Vérification séquentielle par lots de 500 lignes.
- Snapshot de lecture cohérent sous isolation REPEATABLE READ pour éviter les faux positifs pendant une écriture concurrente.

### Sérialisation des écritures

- La tête de chaîne est créée ou retrouvée par `tenant_scope_id`.
- La ligne de tête est verrouillée avec `SELECT ... FOR UPDATE`.
- L'ajout d'un événement, l'insertion dans la table et la mise à jour de la tête sont réalisés dans la transaction détenue par le helper, ou via la connexion fournie par l'appelant.
- La clé unique `(tenant_scope_id, chain_sequence)` complète le verrouillage.

### Isolation et autorisations

Dans `server/routes/audit-events.js` :

- Les routes inspectées appliquent `requireAuth`, `resolveTenant` et `requirePermission`.
- Les lectures et exports filtrent par `tenant_scope_id`.
- Les réponses définissent des directives `no-store`.
- L'export CSV neutralise les cellules commençant par des caractères de formule après espaces/caractères de contrôle.
- Les sorties HTML du rapport PDF échappent les valeurs affichées.

Dans `server/middleware/tenant.js` :

- Les permissions `audit.read` et `audit.export` sont distinguées.
- Les rôles manager/comptable inspectés disposent de `audit.read`, mais pas de `audit.export`.
- Les exports nécessitent la permission explicite ou un rôle administrateur/propriétaire.

### Protection SQL

Dans la migration #349 `015_audit_ledger.sql` :

- Tables InnoDB séparées pour les événements et les têtes de chaîne.
- Index et contrainte unique par tenant/séquence.
- Triggers `BEFORE UPDATE` et `BEFORE DELETE` sur la table des événements.

La migration équivalente de #348 ne contenait pas ces deux triggers dans le fichier inspecté. Cette différence doit être réconciliée avant portage.

## 2. Preuves CI supplémentaires — HEAD #301

Le workflow [Tests automatisés, run 48643532105](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48643532105) est terminé en succès sur `0641b72a8699791857fedb6eab88d7fd486cf85c`. Les logs du job `Tests Node.js et MySQL` (ID `149499291880`) ont été examinés.

Résultats observés dans le runner CI éphémère :

- Provisionnement d'une base isolée et de comptes runtime, migration et sauvegarde distincts.
- Vérification de la conformité des triggers par le compte de sauvegarde.
- Vérification que le runtime peut effectuer du DML prévu, mais ne peut pas créer une table permanente et ne voit pas les définitions des triggers.
- Vérification que le compte sauvegarde peut exporter les triggers avec mysqldump.
- Tests d'audit signés : redaction, concurrence/intégrité de chaîne, immuabilité SQL, isolation stricte des tenants, pagination/filtres et atomicité de certains événements métier.
- La CI fait état de 891 tests réussis, 0 échec et 1 test ignoré dans la suite générale ; le test de round-trip est lancé à part.
- Le test distinct de sauvegarde/restauration chiffrée AES-256-GCM réussit sur des bases source/cible éphémères.
- Le contrôle npm audit de ce HEAD renvoie 0 vulnérabilité dans le journal de ce job.

Ces résultats sont des preuves CI du HEAD #301 et non un audit ou un test exécuté sur une installation de production.

## 3. Risques et preuves encore manquantes

1. **Frontière de privilèges SQL à compléter.** La CI vérifie notamment l'échec d'un `CREATE TABLE` avec le runtime, mais n'établit pas dans les logs inspectés le refus explicite de chaque opération `TRUNCATE`, `DROP`, `ALTER` et de la gestion des triggers. Vérifier tous les privilèges effectifs.
2. **Atomicité des appels métier à compléter.** La CI montre des cas client/facture/encaissement atomiques, mais il faut inventorier tous les événements financiers/sécurité critiques et leur comportement en cas d'échec d'audit.
3. **Redaction non exhaustive.** Le code masque certaines clés sensibles, les valeurs Bearer et les numéros de carte détectés. Une donnée personnelle insérée dans un champ libre non reconnu peut encore être conservée.
4. **Isolation tenant à prolonger.** La CI couvre l'isolation stricte de certaines routes d'audit, mais les scénarios adversariaux exhaustifs couvrant tous les exports, webhooks et intégrations restent à tester.
5. **Rotation des clés à tester.** Vérifier la vérification d'historiques signés par anciennes versions et le comportement quand une clé d'historique manque.
6. **Persistance append-only.** Les triggers empêchent UPDATE/DELETE par ligne, mais ne constituent pas une protection contre toutes les opérations DDL ou une restauration administrative de la base.
7. **Permissions de migration.** La création des triggers dans le cycle de migration doit être compatible avec le compte de migration réellement utilisé et ne doit pas exiger des privilèges permanents excessifs pour le compte runtime.
8. **Chaîne d'approvisionnement Node.** Le journal CI signale que les scripts d'installation de `@scarf/scarf` et `puppeteer` ne sont pas encore couverts par `allowScripts`. Décider explicitement de leur approbation ou de leur désactivation selon la politique du projet.

## 4. Tests complémentaires exigés

- Deux écritures simultanées sur un même tenant : séquences contiguës, absence de double tête.
- Écritures simultanées sur deux tenants distincts : absence de blocage transversal injustifié.
- Échec d'insertion après verrouillage : rollback complet, aucune tête avancée.
- Altération de payload, hash, séquence ou clé : vérification invalide.
- Rotation de clé avec keyring historique : historique ancien toujours vérifiable.
- UPDATE/DELETE via rôle runtime : refus SQL.
- Tentatives contrôlées de TRUNCATE/DROP/ALTER/CREATE TRIGGER via rôle runtime : refus par les privilèges.
- Export inter-tenant et rôle sans `audit.export` : refus et absence de fuite.
- Métadonnées avec secrets dans champs structurés et libres : politique de redaction testée.
- Export CSV ouvert dans Excel/LibreOffice : aucune formule injectable.

## 5. Statut

La revue statique est ciblée sur la proposition #349 et les fichiers communs à #348 ; les preuves d'intégration CI détaillées concernent le HEAD #301. Aucun test d'intrusion ni contrôle de privilèges sur une base de production n'a été effectué. Aucun niveau de conformité ou de sécurité production n'est attribué.


## 6. Protection de branche GitHub

Le ruleset `protect main`, ID `27410527`, est actif et cible exactement `refs/heads/main`. Son contenu consulté impose une PR, interdit la suppression et le non-fast-forward, exige la résolution des conversations et des status checks stricts `Tests Node.js et MySQL` et `Build complete source archive`.

Aucun bypass actor n'est configuré et `current_user_can_bypass=never`. **Cependant, required_approving_review_count=0 et required_reviewers=[]** : une approbation d'un reviewer n'est pas obligatoire par ce ruleset. Il faut traiter cela comme un risque de gouvernance à revoir avec l'administrateur du dépôt.

L'endpoint classique de protection de branche a renvoyé 403 à l'intégration ; le ruleset actif a été lu directement et fournit la preuve actuelle de cette protection.


## 7. Couverture professionnelle — candidat v2

Dans `feat/audit-ledger-consolidated-main-20261211-v2`, plusieurs handlers passent `conn` à `appendAuditEvent`, ce qui place l'enregistrement signé dans la transaction de l'opération pour les scénarios couverts par les tests (avoirs, acomptes, remboursements, liens de paiement, caisses).

La revue a aussi identifié trois flux professionnels encore journalisés uniquement via le helper legacy `audit()` de `server/routes/professionnel/shared.js` :
- création de commande ;
- changement de statut de commande ;
- création de bon de livraison.

Le helper legacy insère dans `pro_audit_logs` hors de la transaction métier et intercepte l'erreur d'écriture. Ces trois flux ne sont pas couverts par la chaîne HMAC ni par une garantie atomique d'audit. Ne pas annoncer une couverture HMAC exhaustive du domaine professionnel tant que ces flux ne sont pas intégrés/testés ou exclus explicitement du périmètre.


## 8. Résultats finaux du candidat consolidé v2

Le run CI `48752640780` sur `8ed12e482e0b16e3a0d62479e69d01a6b02c91d2` est terminé avec succès :
- Node/MySQL : 892 tests, 83 suites, 890 passés, 0 échec, 2 ignorés ;
- npm audit : aucune vulnérabilité détectée dans le snapshot ;
- restoration AES-256-GCM via clients MySQL réels : 1/1 réussi dans le runner éphémère ;
- smoke cluster MySQL/Redis, diffusion Socket.IO multi-instance et recette Chromium responsive 182 captures / 7 largeurs : réussis ;
- Gitleaks, ESLint, Knip et ZIP : réussis.

Les scripts d'installation de `@scarf/scarf@1.4.0` et `puppeteer@25.17.0` sont signalés comme non encore couverts par `allowScripts`. Ce n'est pas une vulnérabilité npm rapportée par l'audit, mais un point de politique de chaîne d'approvisionnement à approuver explicitement.
