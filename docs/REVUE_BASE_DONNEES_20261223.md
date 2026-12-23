# Revue base de données — SUNUPILOT / SamaFacture Pro

**Date :** 23 décembre 2026
**Branche :** `audit-technique-20261221` (PR #478), base `eac13c86`
**Périmètre :** `server/database/schema.sql`, migrations `003` à `018`, `server/config/db.js` (`CURRENT_SCHEMA_VERSION = 35`), utilitaires et routes liés (`security.js`, `security-alerts.js`, `audit-ledger.js`, `public.js`, `clients.js`, `factures.js`, `auth.js`, `account-closure.js`, `shared.js`, `payment-webhooks.js`).
**Méthode :** lecture statique uniquement (agent `database-reviewer`), aucune migration exécutée, aucune connexion MySQL utilisée pour cette revue. Les constats sont donc `reproduit (lecture)` ou `probable` / `non vérifié`. Aucune correction n'est appliquée dans cette passe.

## Synthèse

| # | Sévérité | Sujet | Statut |
|---|---|---|---|
| DB-01 | Élevée | `FOREIGN_KEY_CHECKS = 0` non restauré si l'initialisation échoue | Probable |
| DB-02 | Élevée | `decimalNumbers: true` et cumuls en `Number` côté Node sur des montants `DECIMAL` | Probable |
| DB-03 | Moyenne | Deadlock possible `INSERT IGNORE` + `SELECT ... FOR UPDATE` (alertes) | Probable |
| DB-04 | Moyenne | Inversion d'ordre des verrous alerte ↔ investigation | Probable |
| DB-05 | Moyenne | Absence de FK et clés composites dans les tables `pro_security_*` | Reproduit (lecture) |
| DB-06 | Moyenne | Triggers `CREATE TRIGGER` non idempotents en SQL brut | Reproduit (lecture) |
| DB-07 | Moyenne | FK `RESTRICT` ↔ cascades `users` : suppression directe impossible | Reproduit (lecture) |
| DB-08 | Faible | `COLLATE` absent des tables/migrations vs base `utf8mb4_unicode_ci` | Non vérifié |
| DB-09 | Faible | Index redondants, inutilisés ou auto-créés par InnoDB | Reproduit (lecture) |
| DB-10 | Faible | Backfills non bornés dans `runMigrations` | Reproduit (lecture) |
| DB-11 | Faible | DDL non strictement additif dans `runMigrations` (`DROP FOREIGN KEY`, `MODIFY COLUMN`) | Reproduit (lecture) |
| DB-12 | Perf | `ORDER BY FIELD(...)` et filtres `pro_audit_events` non couverts par index | Reproduit (lecture) |

## Détail des constats

### DB-01 — `FOREIGN_KEY_CHECKS = 0` non restauré en cas d'échec d'initialisation
- **Emplacements :** `server/database/schema.sql:5,315` ; `server/config/db.js:104-161`.
- **Cause racine :** `schema.sql` désactive les contrôles FK puis les réactive à la fin. Si une instruction échoue entre les deux, `db.js` libère la connexion dans `finally` sans exécuter `SET FOREIGN_KEY_CHECKS = 1`.
- **Impact :** une connexion du pool peut réutiliser les contrôles FK désactivés, masquant des violations de FK jusqu'au recyclage de la connexion.
- **Correctif minimal :** restaurer `FOREIGN_KEY_CHECKS = 1` dans le `finally` (ou détruire la connexion en cas d'échec de restauration) ; à terme, exécuter `schema.sql` sur une connexion dédiée jetable.
- **Test NR :** forcer une erreur au milieu de l'initialisation, puis vérifier `@@FOREIGN_KEY_CHECKS = 1` sur les connexions du pool et le rejet d'une insertion orpheline.

### DB-02 — `decimalNumbers: true` convertit les `DECIMAL` en flottants JS
- **Emplacements :** `server/config/db.js:41` ; ex. `server/routes/professionnel/accounting-crm.js:483-485`, `server/routes/professionnel/sales-team.js:657-660`, `server/routes/depenses.js:17-21`.
- **Cause racine :** les colonnes `DECIMAL` reviennent en `Number` JS et certains cumuls/soldes sont calculés en flottant avant arrondi.
- **Impact :** écarts au centime sur soldes, balances et cumuls (exigence d'exactitude OHADA).
- **Correctif minimal :** passer `decimalNumbers: false` et convertir explicitement via `accountingAmountToCents`, ou agréger en SQL avec `ROUND(SUM(...), 2)`. Vérifier les appelants qui attendent un `Number`.
- **Test NR :** valeurs `0.1`, `0.2`, `1.005`, `99999999.99` et cumuls multi-lignes comparés à `ROUND(SUM(...))` sur `ledger` et `clients/:id/statement`.

### DB-03 — Deadlock possible sur la création/rafraîchissement d'alerte
- **Emplacements :** `server/utils/security-alerts.js:85-99`.
- **Cause racine :** dans la même transaction, `INSERT IGNORE` (verrou partagé sur la ligne en conflit) suivi de `SELECT ... FOR UPDATE` (montée S → X).
- **Impact :** deadlocks possibles sous rafale d'événements de même empreinte.
- **Correctif minimal :** `INSERT ... ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)` puis `SELECT ... FOR UPDATE`, ou `SELECT ... FOR UPDATE` initial, avec retry borné sur `ER_LOCK_DEADLOCK` (1213).
- **Test NR :** deux transactions concurrentes sur la même empreinte → `occurrences = 2`, aucune erreur.

### DB-04 — Inversion d'ordre des verrous alerte ↔ investigation
- **Emplacements :** `server/routes/security.js:65-71,439,466-472,533,572-575`.
- **Cause racine :** la création d'investigation verrouille l'alerte puis insère l'investigation ; le `PATCH` verrouille l'investigation puis met à jour l'alerte.
- **Impact :** cycle AB/BA → deadlock possible en production.
- **Correctif minimal :** ordre global strict (alerte → investigation → activité → `pro_audit_chain_heads`) et retry borné 1213.
- **Test NR :** concurrence `POST /security/investigations` + `PATCH /security/investigations/:id` sur la même alerte.

### DB-05 — Absence de FK et de clés composites dans `pro_security_*`
- **Emplacements :** `server/database/migrations/018_security_alerts_investigations.sql:39,53,60-61,68-69`.
- **Cause racine :** liens `alert_id` / `investigation_id` sans contrainte FK ni clé unique `(tenant_scope_id, id)`.
- **Impact :** orphelins possibles et rattachement inter-tenant non empêché au niveau SQL (l'isolation n'est assurée que par le code).
- **Correctif minimal :** migration additive v36 : clés uniques `(tenant_scope_id, id)` puis FK composites avec `ON DELETE SET NULL`/`RESTRICT` à décider selon la conservation des preuves ; contrôler l'absence d'orphelins avant.
- **Test NR :** insertion SQL d'une investigation avec `alert_id` d'un autre tenant rejetée ; tests `security-alerts.test.js` toujours verts.

### DB-06 — Triggers non idempotents en SQL brut
- **Emplacements :** `018_security_alerts_investigations.sql:74-80`, `015_audit_ledger.sql:41-47`, `016_compta_integrite.sql:42-56` ; garde applicatif `server/config/db.js:637-704`.
- **Cause racine :** `CREATE TRIGGER` échoue au second passage (`ER_TRG_ALREADY_EXISTS`) ; l'idempotence ne tient qu'au garde de `db.js`.
- **Impact :** exécution manuelle/CI d'un fichier `.sql` en échec à mi-parcours.
- **Correctif minimal :** centraliser l'exécution idempotente dans un helper unique testé ; ne pas supprimer de triggers existants sans autorisation.
- **Test NR :** rejouer deux fois l'initialisation complète sur la même base et vérifier l'absence d'erreur et la présence des triggers.

### DB-07 — FK `RESTRICT` ↔ cascades `users`
- **Emplacements :** `server/database/migrations/003_professional_modules.sql:23,59,89-91,293-295` vs `server/database/schema.sql:134,182-183` ; `server/services/account-closure.js:6-42`.
- **Cause racine :** les pièces comptables (avoirs, acomptes, remboursements) sont en `ON DELETE RESTRICT` tandis que d'autres tables cascadent depuis `users`.
- **Impact :** un `DELETE FROM users` échoue en 1451 ; la clôture de compte ne fait qu'un `UPDATE users SET closed_at`. Aucune procédure d'effacement RGPD n'est formalisée pour ces cas.
- **Correctif minimal :** conserver les `RESTRICT` (protection comptable) et formaliser une procédure d'anonymisation/archivage étapes par étapes.
- **Test NR :** vérifier que `DELETE FROM users` avec avoir/acompte échoue et que `DELETE /auth/donnees` renvoie 409.

### DB-08 à DB-12 — Points de vigilance
- **DB-08 (non vérifié)** : `COLLATE` implicite sur tables/migrations (`db.js:82` en `utf8mb4_unicode_ci`) ; vérifier `information_schema.TABLES.TABLE_COLLATION` en MySQL 8.4 et fixer `COLLATE=utf8mb4_unicode_ci` pour les futures tables.
- **DB-09 (lecture)** : index redondants (`schema.sql:72,199,126`) ou inutilisés par les requêtes actuelles (`018:30,32,54`), index implicites InnoDB. Ne supprimer aucun index en production sans `EXPLAIN` avant/après et autorisation.
- **DB-10 (lecture)** : backfills non bornés (`db.js:295-304`). Découper en lots sur les tables volumineuses.
- **DB-11 (lecture)** : `DROP FOREIGN KEY` / `MODIFY COLUMN` dans `runMigrations` (`db.js:276-282,306-314,349-354,454-461`) — sans perte de données mais non strictement additif ; à documenter ou sortir dans des migrations versionnées.
- **DB-12 (perf, lecture)** : `ORDER BY FIELD(...)` (`security.js:214,384`) force un `filesort` ; index `pro_audit_events` insuffisants pour les filtres `category`/`outcome` (`security-alerts.js:140-198`). À mesurer par `EXPLAIN` avant toute évolution.

## Conformité observée

- La migration `018` est additive (`CREATE TABLE IF NOT EXISTS` + triggers ; aucun `DROP`/`TRUNCATE`/`DELETE`/backfill).
- `security.js` scope ses requêtes par `tenant_scope_id` et vérifie l'appartenance du responsable (`security.js:83-96`).
- Montants en `DECIMAL` en base ; immutabilité comptable et audit portés par triggers (`015`, `016`).
- `GET_LOCK('samafacture_schema_init', 60)` sérialise l'initialisation (`db.js:109`) ; `withTransaction` libère les connexions.

## Limites

Lecture statique uniquement : aucun `EXPLAIN`, aucun test de concurrence, aucune vérification de collation ou d'index réel n'a été exécuté dans cette revue. Toute correction devra être précédée d'une reproduction sur base de test locale (branche dédiée + PR + test de non-régression).

## Suivi des correctifs ? 23 d?cembre 2026

- **DB-01 corrig? :** le bloc `finally` d'`initializeDatabaseOnce()` (`server/config/db.js`) ex?cute toujours `SET FOREIGN_KEY_CHECKS = 1` avant de rendre la connexion au pool ; si cette restauration ?choue, la connexion est d?truite (`destroy()`) et jamais lib?r?e. La fonction accepte d?sormais un pool et un chemin de sch?ma injectables pour les tests. Tests NR : `server/tests/db-foreign-key-guard.test.js` (3/3 r?ussis : ?chec en milieu de sch?ma ? restauration puis release ; ?chec de restauration ? destroy sans release ; connexion r?elle du pool avec `@@FOREIGN_KEY_CHECKS = 1` et rejet d'une insertion orpheline). Tests adjacents `db-concurrency.test.js` + `security-alerts.test.js` : 6/6 r?ussis ; ESLint cibl? 0 erreur ; `git diff --check` propre.
