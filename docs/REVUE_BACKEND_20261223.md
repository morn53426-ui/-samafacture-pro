# Revue backend Node — SUNUPILOT / SamaFacture Pro

**Date :** 23 décembre 2026
**Branche :** `audit-technique-20261221` (PR #478), revue statique sur la base `eac13c86`, complétée par rapport au commit `9d7f30db` pour le point B-01.
**Périmètre :** code backend Node/Express/MySQL de la branche (routes sécurité, dépenses, liens de paiement/acomptes, authentification, middlewares tenant/idempotence/audit).
**Méthode :** lecture statique et vérifications isolées de coercions Node (agent `node-backend-reviewer`) ; aucun fichier modifié par la revue, aucun test d'intégration DB exécuté pour cette revue. Les constats sont `reproduit` lorsque la logique Node a été vérifiée, `probable` lorsque l'effet dépend de MySQL/HTTP complet.

## Synthèse

| # | Sévérité | Emplacement | Statut | Constat |
|---|---|---|---|---|
| B-01 | Moyenne | `server/routes/depenses.js:17-34,126-133,240-252` | Reproduit (partiel dans `9d7f30db`) | Validation dépenses : tableaux/`0.001` encore acceptés, longueurs non bornées |
| B-02 | Moyenne | `server/routes/professionnel/sales-team.js:457,507,945-972,987` | Reproduit (logique) / probable (HTTP) | `facture_id` non validé, `expire_jours` invalide → lien sans expiration, date invalide → date du jour |
| B-03 | Moyenne | `server/routes/security.js:122-133,474-482,561-570,606-615` | Probable | `pro_audit_events.entity_id` enregistre l'ID de l'alerte au lieu de l'ID d'investigation |
| B-04 | Faible | `server/routes/security.js:571-584` | Probable | Activité `alert.resolved_by_investigation` écrite même si l'UPDATE de l'alerte n'a modifié aucune ligne |
| B-05 | Faible | `server/routes/auth.js:630-656`, `server/utils/security-alerts.js:188-199` | Probable | Les échecs `email_not_verified` comptent dans la détection de force brute |
| B-06 | Faible | `server/routes/professionnel/sales-team.js:1008-1013` | Probable | QR généré après `commit()` : échec QR → 500 avec lien déjà validé et jeton perdu |
| B-07 | Faible | `server/routes/security.js`, `server/swagger.js:180` | Reproduit (statique) | Aucun endpoint sécurité documenté dans l'OpenAPI généré |

## Détail

### B-01 — Validation des dépenses encore incomplète
- **Constat :** `expenseAmount()` rejette désormais `null`, `''`, les booléens, les non-numériques et `<= 0` (correctif `9d7f30db`), et `expenseDate()` rejette les dates impossibles. Restent acceptés : les tableaux (`Number([5]) === 5`), les montants sous le centime (`0.001` arrondi à `0.00` sans 400), et aucune borne de longueur sur `libelle`/`categorie`/`notes`.
- **Reproduction logique :** `expenseAmount([5]) === 5` ; `expenseAmount(0.001) === 0` ; `POST /api/depenses` avec `{ libelle: 'x', montant: [5] }` ou `montant: 0.001` passe la validation. `date_depense: '2026-02-30'` est déjà refusé en 400.
- **Impact :** dépenses enregistrées avec un montant nul ou coercé, 500 possibles sur longueur/type selon `sql_mode`.
- **Correctif minimal :** n'accepter que `typeof value === 'number' || (typeof value === 'string' && /^\d+(\.\d{1,2})?$/.test(value))`, refuser `> 0` converti en centimes, borner les longueurs (`libelle` ≤ 190, `categorie` ≤ 100, `notes` borné) en POST et PUT.
- **Test NR :** `montant: [5]`, `0.001`, `true`, libellé de 191 caractères → 400 sans écriture ; `10.5` → 201/200.

### B-02 — Liens de paiement et acomptes : paramètres non validés
- **Constat :** `Number(req.body.facture_id)` sans contrôle d'entier positif dans `POST /pro/payment-links` et `/pro/deposits` (`sales-team.js:457,945`) ; `expire_jours` passé à `Number()` puis borné silencieusement, donc `"abc"`/`{}` produisent `Invalid Date` → `NULL` (lien jamais expiré) ; `safeDateForUser()` remplace une date invalide par la date du jour (`sales-team.js:507`).
- **Impact :** expiration des liens de paiement contournable, 500 sur `facture_id` manquant/invalide, dates d'acompte faussées silencieusement.
- **Correctif minimal :** valider `facture_id` entier sûr positif (400 sinon), accepter `expire_jours` absent/null ou entier sûr 1–90 sans borne silencieuse, refuser 400 une `date_emission` fournie mais invalide.
- **Test NR :** sans `facture_id`, `facture_id: "abc"`, `expire_jours: "abc"`, `-1`, `1.5` → 400 sans ligne ; `expire_jours: 30` → 201 avec `expire_at` non nul ; date invalide → 400.

### B-03 — Audit des investigations : mauvais `entity_id`
- **Constat :** `recordActivity()` écrit `entityId: entry.alertId || entry.investigationId` (`security.js:130`). Pour une investigation liée à une alerte, `entityId` vaut l'ID de l'alerte alors que `entityType` vaut `security_investigation`.
- **Impact :** traçabilité HMAC durablement mal rattachée pour `security.investigation.created/updated/note_added`.
- **Correctif minimal :** choisir l'ID selon `entityType` (`security_investigation` → `investigationId`, sinon `alertId`).
- **Test NR :** vérifier `pro_audit_events.entity_id = String(investigationId)` pour une investigation liée à une alerte.

### B-04 — Activité de résolution d'alerte sans mise à jour réelle
- **Constat :** le `PATCH /security/investigations/:id` appelle `recordActivity({ activityType: 'alert.resolved_by_investigation' })` sans vérifier `affectedRows` de l'UPDATE de l'alerte conditionnée à `status = 'investigating'`.
- **Impact :** historique affirmant une résolution d'alerte qui n'a pas eu lieu.
- **Correctif minimal :** n'écrire l'activité et l'audit que si `affectedRows > 0`.
- **Test NR :** alerte déjà résolue puis clôture d'investigation → aucune activité `alert.resolved_by_investigation`.

### B-05 — Faux positifs de force brute avec `email_not_verified`
- **Constat :** `auth.js:650-656` journalise les connexions bloquées pour email non vérifié en `auth.login.failed` / `outcome = failure`, et `detectRepeatedLoginFailures()` (`security-alerts.js:188-199`) les compte sans filtrer le motif.
- **Impact :** alerte de force brute déclenchée par des connexions légitimes d'un compte non vérifié (4 requêtes correctes + 1 mauvaise).
- **Correctif minimal :** exclure le motif `email_not_verified` du comptage ou utiliser un `event_type` distinct.
- **Test NR :** 4 connexions correctes non vérifiées + 1 mauvais mot de passe → aucune alerte ; 5 mauvais mots de passe → alerte.

### B-06 — QR de lien de paiement généré après `commit`
- **Constat :** `sales-team.js:1008` valide la transaction puis `QRCode.toDataURL()` (`:1011`) peut échouer → 500 alors que le lien est déjà enregistré avec un jeton jamais renvoyé.
- **Impact :** liens orphelins et doublons actifs en cas de nouvelle tentative.
- **Correctif minimal :** générer URL + QR avant `commit`, rollback si échec.
- **Test NR :** mock de rejet `qrcode.toDataURL` → erreur et aucune ligne `pro_payment_links`.

### B-07 — Endpoints sécurité absents de l'OpenAPI
- **Constat :** `security.js` ne contient aucune annotation `@openapi`, alors que `swagger.js:180` documente `./routes/*.js`.
- **Impact :** contrat OpenAPI incomplet pour les 12 routes du module sécurité.
- **Correctif minimal :** ajouter les annotations `@openapi` (statuts réels et schémas).
- **Test NR :** `swaggerSpec.paths` contient les chemins `/security/alerts`, `/security/investigations`, `/security/assignees`.

## Points vérifiés sans anomalie

- `withTransaction` (`security.js`) et libérations de connexions corrects ; `idempotentCreate` des dépenses englobe reçu et écriture métier.
- Isolation tenant des requêtes sécurité (`tenant_scope_id`) et refus d'assignation hors entreprise ; permissions fail-closed (`security.assignees.read`).
- `POST /pro/deposits/:id/receive` : montants en centimes, `FOR UPDATE`, rejeu `encaisse`.
- `/api/public/paiement/:token` : hash, statut actif, facture non annulée, expiration, solde restant.

## Observation hors constat bloquant

Les nouveaux `POST /pro/security/*`, `/pro/deposits` et `/pro/payment-links` n'exploitent pas l'en-tête `Idempotency-Key` (aucun reçu/rejeu) ; à décider si ce contrat doit s'appliquer aux créations financières ou aux notes d'enquête.

## Suivi des correctifs — 23 décembre 2026

- **B-01 corrigé :** `expenseAmount()` n'accepte plus que les nombres finis et les chaînes décimales strictes, arrondit au centime en `BigInt` et rejette tout résultat nul ou hors `DECIMAL(14,2)` ; `expenseDate()` refuse les types non textuels ; `libelle` (190), `categorie` (100) et `notes` (2000) sont typés et bornés en POST et PUT (`server/routes/depenses.js`). Test NR : `server/tests/validation-update.test.js`.
- **B-02 corrigé :** `idOk()` n'accepte que les entiers sûrs positifs (`server/routes/professionnel/shared.js`) ; `facture_id` est validé avant toute transaction dans `/pro/deposits` et `/pro/payment-links`, `expire_jours` doit être absent, nul, vide ou un entier de 1 à 90 (plus de borne silencieuse), et une `date_emission` fournie mais invalide est refusée en 400 (`server/routes/professionnel/sales-team.js`). Test NR : `server/tests/professional-deposits-payment-links.test.js`.
- **Vérification locale :** `validation-update.test.js` + `professional-deposits-payment-links.test.js` — 15/15 réussis ; tests adjacents (phases pro, régressions, arrondis, audit, tenant) — 28/28 réussis ; ESLint ciblé — 0 erreur.
- **B-03 corrigé :** `recordActivity()` choisit désormais `entityId` selon `entityType` (`security_investigation` → `investigationId`, sinon `alertId`), ce qui rattache les événements `security.investigation.created/updated/note_added` à l'investigation et non plus à l'alerte liée (`server/routes/security.js`). Test NR : `server/tests/security-alerts.test.js` (contrôle des `entity_id` d'audit pour les investigations et les alertes liées).
- **B-04 corrigé :** la clôture d'une investigation ne journalise l'activité et l'audit `alert.resolved_by_investigation` que si l'UPDATE conditionnel de l'alerte a modifié au moins une ligne (`affectedRows > 0`). Test NR : `server/tests/security-alerts.test.js` (alerte résolue directement puis clôture d'investigation → aucune activité de résolution par investigation).
- **B-05 corrigé :** `detectRepeatedLoginFailures()` exclut du comptage les échecs dont la métadonnée `reason` vaut `email_not_verified` (`server/utils/security-alerts.js`), sans changer le contrat d'audit des connexions bloquées. Test NR : `server/tests/security-login-unverified-alert.test.js` (4 blocages email non vérifié + 1 mauvais mot de passe → aucune alerte ; 5 mauvais mots de passe → alerte).
- **B-06 corrigé :** l'URL et le QR code du lien de paiement sont générés avant le `commit` ; un échec de génération provoque le rollback et aucune ligne `pro_payment_links` n'est conservée (`server/routes/professionnel/sales-team.js`). Test NR : `server/tests/professional-deposits-payment-links.test.js` (rejet simulé de `QRCode.toDataURL` → 500 et 0 ligne, puis nouvelle tentative réussie).
- **B-07 corrigé :** les 13 opérations du module sécurité sont documentées par des annotations `@openapi` (chemins `/pro/security/*`, paramètres, corps de requête et statuts réels) dans `server/routes/security.js`, exposées dans le contrat généré par `server/swagger.js`. Test NR : `server/tests/security-openapi.test.js`.
- **Vérification locale B-03 à B-07 :** `security-alerts.test.js` + `security-login-unverified-alert.test.js` + `professional-deposits-payment-links.test.js` — 13/13 réussis ; `security-openapi.test.js` — 1/1 réussi ; tests adjacents `phases-2-4.test.js` + `email-verification.test.js` — 18/18 réussis ; ESLint ciblé — 0 erreur ; `git diff --check` — propre. La suite complète et la recette visuelle n'ont pas été relancées localement pour ce lot ; elles restent à confirmer par la CI.
- **Reste ouvert :** l'observation d'idempotence ci-dessus (`Idempotency-Key` non exploité par les nouveaux `POST /pro/security/*`, `/pro/deposits` et `/pro/payment-links`), à arbitrer avant mise en œuvre.
