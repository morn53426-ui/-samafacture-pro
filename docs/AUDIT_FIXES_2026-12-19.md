# Correctifs de l’audit approfondi — 19 décembre 2026

**Branche :** `fix/audit-approfondi-security-reliability`
**Base :** `origin/main` @ `13782b340b87a8420ed84f4507f7bd0256a01c23`
**HEAD documenté :** `49da3262` (13 commits)
**Périmètre :** corrections de code, migration additive, tests de non-régression et documentation. Aucun push, aucune PR, aucune fusion, aucun déploiement, aucun paiement réel, aucun accès S3 réel, aucune donnée de production touchée.

> Ce document retrace les preuves obtenues localement sur la base de test isolée `samafacture_test` (schéma v33). Il ne certifie ni la production, ni Safari, ni l’impression A4 physique, ni une restauration réelle, ni un essai sur téléphone.

## 1. Synthèse

| # | Commit | Classement | Problème initial | Correctif | Test / résultat | Limites |
|---|---|---|---|---|---|---|
| 1 | `043c0c2f` | **P0** | Le code QR imprimé servait aussi de lien de consultation complète : il exposait les données client et les coordonnées bancaires. | Deux jetons distincts : QR 64 hex pour `/verifier` (données minimales), jetons de consultation 64 hex stockés hachés (SHA-256), TTL 90 j configurable, révocation. compatibilité transitoire des anciens codes 10 hex uniquement. `Cache-Control: no-store`, rate limit `public-document`, retrait de `entreprise_banque`/`entreprise_rib` des réponses publiques. | `public-document-tokens.test.js` (5) + `phase4-api-publiques.test.js` (7) : **12 réussis** sur le HEAD final. | Aucun ancien lien n’a été invalidé brutalement ; la fenêtre de compatibilité doit être fermée après migration des liens. Aucun PDF imprimé n’a été rescanné physiquement. |
| 2 | `8048e04a` | **P0** | Une facture entièrement soldée repassait `en_attente`/`en_retard` après réactivation ou demande manuelle, alors que `montant_paye >= total`. | Le statut `payee` est préservé tant que le solde est nul ; l’annulation reste possible sans effacer les encaissements. | `phases-2-4.test.js` : **16 réussis** sur le HEAD final. | Le comportement d’annulation avec historique comptable reste régi par les protections existantes. |
| 3 | `aa46945f` | **P0** | Les sauvegardes chiffrées restaient uniquement sur le VPS : perte totale en cas de destruction du serveur. | Module S3 SigV4 natif (`node:crypto`/`http(s)`, sans dépendance) : upload après publication atomique, relecture et vérification SHA-256, refus HTTP en production et des archives non chiffrées, conservation de l’archive locale et journée non marquée sauvegardée si S3 échoue. CLI `backup:offsite:*`, runbook dédié. | `backup-offsite.test.js` (5) + `backup.test.js` (6, 1 ignoré) : **11 réussis** sur le HEAD final. | Aucun bucket réel contacté ; clés et bucket à fournir par l’exploitant. La restauration réelle n’a pas été exécutée. |
| 4 | `3ae56541` | **P0** | `RESTORE_ALLOW_NON_EMPTY=true` pouvait écraser une base en service, y compris en production. | La dérogation est refusée dès que `NODE_ENV=production`, avant tout import. | `restore-backup-safety.test.js` : **2 réussis, 3 ignorés** sous Windows (faux binaire `mysql` `/bin/sh`, couvert par la CI Linux). | La bascule de production reste une opération manuelle à valider par l’exploitant. |
| 5 | `d9fefd9c` | **P0** | Les calculs d’acompte/remboursement utilisaient des flottants avec tolérance : `0,10 + 0,70` sur un total `0,80` donnait un solde résiduel et un statut incorrect ; les webhooks et soldes publics pouvaient dériver d’un centime. | Passage aux centimes entiers via `accountingAmountToCents` et `BigInt` dans `sales-team.js`, `shared.js`, `payment-webhooks.js`, `public.js`. L’écriture d’origine d’un remboursement doit correspondre exactement au paiement (écart d’un centime → `ECRITURE_PAIEMENT_NON_REVERSIBLE`). | `professional-payment-rounding.test.js` (3) + `refund-*` (5) + `invoice-checkout-concurrency.test.js` (14) : **22 réussis** sur le HEAD final. | Les agrégats d’affichage (relevé/relance) ont été vérifiés par les tests existants ; aucun contrôle de bout en bout sur de vraies données comptables OHADA n’a été fait. |
| 6 | `e8551f4f`, `34b9757e` | **P1** | Les emails de factures récurrentes étaient générés et envoyés dans la requête : perte en cas de redémarrage, PDF non actualisé, liens basés sur le code QR, envoi malgré annulation ou changement d’adresse client. | Mise en outbox durable dans la même transaction que la facture, PDF reconstruit à l’envoi, jeton de consultation dédié, annulation avant livraison si facture annulée ou adresse modifiée. Planificateur configurable. | `factures-recurrentes-email.test.js` : **6 réussis** sur le HEAD final ; `envoyer-facture.test.js` (6) et `templates.test.js` (75) également réussis. | SMTP non configuré dans l’environnement de test : les messages restent en file (`smtp_temporarily_unavailable`), aucun email réel n’a été envoyé. |
| 7 | `ce19dbeb` | **P1** | Cinq requêtes de mise à jour/relecture ne filtraient pas sur `user_id` ; les listes de permissions non textuelles ou inconnues pouvaient être interprétées comme des droits. | Ajout systématique de `user_id` aux prédicats (assistant, factures, récurrentes, checkouts, portail). Liste blanche `ALLOWED_PERMISSIONS`, `parsePermissions` fail-closed (rôle inconnu → aucun droit, joker refusé dans une liste explicite), `requirePermission` refuse les valeurs non textuelles. `accounting.close` reste réservé aux rôles à joker. | `tenant-permissions-fail-closed.test.js` (10), `permissions-fail-closed.test.js` (12), `audit-ledger-permissions.test.js` (2), `professional-tenant.test.js` (4) : **28 réussis** sur le HEAD final. | La liste blanche doit être revue à chaque ajout de permission ; un oubli refusera la nouvelle permission (fail-closed assumé). |
| 8 | `87727551` | **P1** | Les pages web fabriquaient elles-mêmes `Authorization: Bearer` et lisaient `sf_token` directement, rendant une future migration cookie easy à oublier. | Phase A du plan de migration : `Api.authHeaders()` devient le point unique de construction des en-têtes ; toutes les pages (y compris `parametres.html` et `verifier.html` ajoutées depuis la rédaction du plan) l’utilisent. Test de non-régression interdisant les constructions directes. | `frontend-auth-centralisation.test.js` (3) + `audit-ledger-ui.test.js` (2) + `offline-mode.test.js` (32) : **37 réussis** sur le HEAD final. | **Aucun changement de comportement** : le web utilise toujours le Bearer en localStorage. La bascule cookie-only (phases B–D) n’est pas faite. |
| 9 | `d45a98f0` | **P1** | Le limiteur général de l’API comptait uniquement le Bearer vérifié et retombait sur l’IP pour les sessions cookie : plusieurs utilisateurs derrière un NAT partageaient un quota. | Helper synchrone partagé `sessionUserId()` : Bearer prioritaire, sinon cookie `__Host-sf_token` (production) ou `sf_token` (repli), avec `jwt.verify` et identifiant numérique strict. | `rate-limit-par-utilisateur.test.js` : **8 réussis** sur le HEAD final ; `csrf-cookie-auth.test.js` (8) et `session-cookie.test.js` (8) inchangés et réussis. | Le cookie n’est pas encore la voie web principale ; ce correctif prépare la phase B sans la déclencher. |
| 10 | `3ba309c9` | **P1** | Les en-têtes de sécurité étaient définis en ligne dans `app.js` (non testables) et `Cache-Control: no-store` ne couvrait que `/api/auth/*`, laissant des données métier/PDF/consultation cacheables par un proxy. | Extraction dans `middleware/security-headers.js` ; `no-store` appliqué à **toutes** les réponses `/api` ; CSP, HSTS, referrer et autres en-têtes inchangés. | `security-headers.test.js` : **4 réussis** sur le HEAD final. | `'unsafe-inline'` reste nécessaire dans la CSP (scripts inline de l’application) : le risque XSS n’est pas traité ici. Aucun navigateur réel n’a vérifié les en-têtes. |
| 11 | `cd3405f1` | **P2** | Le healthcheck du worker PDF était désactivé : un worker bloqué restait « healthy » et les jobs PDF restaient en attente sans alerte. | Battement de cœur fichier écrit avant/après chaque job et au démarrage, sonde CLI `pdf-worker-health.js` (âge max 180 s), healthcheck Compose réactivé. Variables configurables documentées. | `pdf-worker-health.test.js` : **5 réussis** sur le HEAD final. | Aucun conteneur Docker réel démarré : le comportement Compose reste à vérifier en staging. |
| 12 | `49da3262` | **P1** | Les pages légales étaient des modèles incomplets et promettaient à tort un export/suppression immédiats. | Ajout honnête des sections éditeur, âge minimal, droit applicable, responsable de traitement, durées de conservation, bases légales et sécurité, toutes avec des marqueurs `[À FOURNIR]`. Bandeau « Modèle à valider » conservé, versions non incrémentées. | `legal-pages-draft.test.js` : **5 réussis** sur le HEAD final. | **Aucune validation juridique** : les marqueurs doivent être remplis par un professionnel du droit avant publication. |

## 2. Preuves d’exécution (HEAD `49da3262`)

Toutes les commandes ont été lancées depuis `server/`, avec `--test-concurrency=1` et la base isolée `samafacture_test` :

| Commande | Résultat observé |
|---|---|
| `node --test --test-concurrency=1 tests/security-headers.test.js tests/session-cookie.test.js tests/csrf-cookie-auth.test.js tests/rate-limit-par-utilisateur.test.js tests/tenant-permissions-fail-closed.test.js tests/permissions-fail-closed.test.js tests/audit-ledger-permissions.test.js tests/frontend-auth-centralisation.test.js tests/audit-ledger-ui.test.js tests/legal-pages-draft.test.js tests/pdf-worker-health.test.js` | **63 réussis, 0 échec** |
| `node --test --test-concurrency=1 tests/public-document-tokens.test.js tests/phases-2-4.test.js tests/professional-payment-rounding.test.js tests/factures-recurrentes-email.test.js tests/backup-offsite.test.js` | **30 réussis, 0 échec** |
| `node --test --test-concurrency=1 tests/factures.test.js tests/envoyer-facture.test.js tests/templates.test.js tests/professional-tenant.test.js tests/client-history-protection.test.js tests/phase4-api-publiques.test.js tests/whatsapp-share.test.js` | **150 réussis, 0 échec** |
| `node --test --test-concurrency=1 tests/refund-accounting-integrity.test.js tests/refund-request-concurrency.test.js tests/refund-tenant-isolation.test.js tests/invoice-checkout-concurrency.test.js tests/audit-ledger.test.js tests/backup.test.js` | **32 réussis, 1 ignoré** (bits POSIX sous Windows), **0 échec** |
| `node --test --test-concurrency=1 tests/restore-backup-safety.test.js` | **2 réussis, 3 ignorés** (faux binaire `/bin/sh` sous Windows), **0 échec** |
| `node --check` sur tous les fichiers JS modifiés ; `git diff --check` | **OK** |

**Total sur le HEAD final : 277 tests réussis, 4 ignorés, 0 échec.** Les tests ignorés dépendent de comportements POSIX non exécutables sous Windows et sont couverts par la CI Linux ; ils ne sont pas comptés comme réussis.

**Non exécuté / bloqué :**
- ESLint (non installé dans le worktree, `npx` non utilisé) ; workflows GitHub non lancés.
- `gh` CLI absent : aucune PR existante n’a pu être vérifiée via l’API GitHub, seulement via les refs git.
- Recette matérielle iOS/Android, rendu A4/Safari, restauration réelle, conteneurs Docker, bucket S3 réel, paiement réel : non effectués.

## 3. Variables d’environnement ajoutées ou documentées

Toutes sont optionnelles et désactivées par défaut ; aucune valeur réelle ni secret n’a été écrit dans le dépôt.

| Variable | Défaut | Rôle |
|---|---|---|
| `PUBLIC_CONSULT_TOKEN_TTL_DAYS` | `90` (borné 1–365) | Durée de vie des jetons de consultation privés. |
| `BACKUP_OFFSITE_ENABLED` | `false` | Active la réplication S3 après la sauvegarde locale. |
| `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION`, `BACKUP_S3_BUCKET`, `BACKUP_S3_PREFIX` | vides / `us-east-1` / `samafacture/backups` | Destination distante. HTTPS obligatoire en production. |
| `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` | vides | Identifiants du bucket — à fournir hors dépôt. |
| `BACKUP_S3_FORCE_PATH_STYLE` | `true` | Compatibilité MinIO/S3 personnalisé. |
| `BACKUP_S3_SERVER_SIDE_ENCRYPTION`, `BACKUP_S3_KMS_KEY_ID` | vides | Chiffrement côté serveur optionnel. |
| `BACKUP_OFFSITE_RETRIES`, `BACKUP_OFFSITE_TIMEOUT_MS` | `3`, `120000` | Bornes des transferts. |
| `PDF_WORKER_HEARTBEAT_FILE` | chemin temporaire système | Fichier de battement de cœur du worker. |
| `PDF_WORKER_HEARTBEAT_MAX_AGE_MS` | `180000` | Âge maximal avant détection de worker bloqué. |
| `RESTORE_ALLOW_NON_EMPTY` | `false` | Dérogation de restauration, **interdite en production**. |

## 4. Fichiers principaux modifiés

- Sécurité jetons/QR : `server/services/public-document-tokens.js`, `server/routes/public.js`, `server/routes/factures.js`, `server/routes/factures-recurrentes.js`, `server/routes/public-api.js`, `server/routes/professionnel/sales-team.js`, `public/js/whatsapp-share.js`, `public/consulter.html`, `public/verifier.html`, `server/database/migrations/017_public_document_tokens.sql`, `server/database/schema.sql`.
- Facturation/comptabilité : `server/routes/professionnel/sales-team.js`, `server/routes/professionnel/shared.js`, `server/routes/payment-webhooks.js`, `server/routes/factures.js`.
- Sauvegardes : `server/services/backup-offsite.js`, `server/backup-offsite-now.js`, `server/config/backup.js`, `server/restore-backup.js`, `docs/guides/BACKUP_OFFSITE_RUNBOOK.md`, `.env.example`, `server/.env.example`, `server/package.json`.
- Emails : `server/email-outbox.js`, `server/config/scheduler.js`, `server/services/recurring-invoice-email.js`, `server/routes/factures-recurrentes.js`, `.github/workflows/lint.yml`.
- Permissions/sessions : `server/middleware/tenant.js`, `server/middleware/auth.js` (inchangé fonctionnellement), `server/utils/session-identity.js`, `server/app.js`, `server/middleware/security-headers.js`, `public/js/api.js`, pages web concernées.
- Supervision/documentation : `server/pdf-worker-health.js`, `server/workers/pdf-worker.js`, `docker-compose.yml`, `public/conditions.html`, `public/confidentialite.html`.

## 5. Rollback

Chaque correction est un commit indépendant. Le retour arrière s’effectue par `git revert <sha>` sur la branche, sans toucher à `main` ni aux données :

1. `git revert 49da3262 3ae56541 cd3405f1 3ba309c9 d45a98f0 87727551 ce19dbeb d9fefd9c 34b9757e e8551f4f aa46945f 8048e04a 043c0c2f` — **attention :** le revert de `043c0c2f` doit être accompagné d’un plan de retour des liens de consultation déjà émis, sinon les jetons stockés deviennent orphelins.
2. La migration `017_public_document_tokens.sql` est **additive** : elle doit être conservée en cas de rollback applicatif (aucune colonne ni donnée supprimée).
3. Aucun secret, bucket, paiement ou volume de production n’est impliqué dans le rollback.

## 6. Risques résiduels explicites

- **Cookie-only web non livré** : `localStorage` contient toujours le JWT et la CSP autorise `'unsafe-inline'`. Le risque XSS → vol de session reste ouvert (P0/P1) et nécessite une migration côté frontend complète avec essai matériel, hors de ce lot.
- **Documents juridiques** : marqueurs `[À FOURNIR]` non remplacés, validation juridique absente.
- **Sauvegarde** : réplication S3 et restauration réelle non vérifiées ; RPO/RTO à mesurer par l’exploitant.
- **Worker PDF** : healthcheck testé par unité mais pas dans Docker.
- **Journal d’audit** : la couverture HMAC des événements métier repose sur l’état existant de `main` ; le module d’alertes de sécurité (branche non fusionnée) n’a pas été porté, faute de preuve de compatibilité avec le schéma v33.
- **Limitation publique** : `passOnStoreError: true` fait échouer ouvert si Redis tombe, pour ne pas bloquer l’authentification ; comportement documenté à accepter explicitement.

## 7. Décision attendue

La branche contient 13 commits locaux et aucun push. Une PR brouillon vers `main` peut être ouverte **uniquement après autorisation explicite**. Aucune fusion, aucune approbation et aucun déploiement ne doivent être effectués sans nouvel accord.
