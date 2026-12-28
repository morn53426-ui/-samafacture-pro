# Revue de la PR — Correctifs d’audit approfondi

**Branche :** `fix/audit-approfondi-security-reliability`
**Tête de branche :** dernier commit de `fix/audit-approfondi-security-reliability` (à vérifier avec `git rev-parse HEAD`)
**Base :** `main` @ `13782b340b87a8420ed84f4507f7bd0256a01c23`
**PR :** brouillon, à ouvrir depuis https://github.com/morn53426-ui/-samafacture-pro/pull/new/fix/audit-approfondi-security-reliability?base=main

> Document de préparation de revue. Aucune approbation ni fusion n’est autorisée par ce document.

## 1. Message à coller dans la PR (commentaire de description ou note aux relecteurs)

```markdown
Bonjour,

Cette PR brouillon regroupe 15 commits de correction issus de l’audit approfondi, sans fusion ni déploiement.

Elle traite en priorité :
- la séparation entre le QR de vérification et les jetons de consultation privée (plus d’exposition des coordonnées bancaires) ;
- la préservation du statut « payée » pour une facture entièrement soldée ;
- la réplication S3 vérifiée des sauvegardes chiffrées et le refus de restauration destructive en production ;
- le calcul des encaissements/remboursements au centime près ;
- le durcissement des permissions et des filtres multi-tenant ;
- la fiabilité des emails de factures récurrents ;
- la centralisation des en-têtes d’auth (phase A de la migration cookie) sans changement de comportement ;
- la supervision du worker PDF et des brouillons de pages légales.

Preuves locales sur le HEAD applicatif `0e907782` (avant les 3 commits de documentation de PR) : 277 tests réussis, 4 ignorés sous Windows, 0 échec. Détail dans `docs/AUDIT_FIXES_2026-12-19.md`.

Merci de vérifier en priorité les points de la checklist `docs/PR_REVIEW_CHECKLIST.md`. Merci de ne pas approuver ni fusionner avant la validation explicite du propriétaire.
```

## 2. Checklist de revue

### 2.1 Sécurité jetons et confidentialité — P0

| À vérifier | Où regarder | Preuve locale | À valider par |
|---|---|---|---|
| Le code QR ne donne accès qu’aux données minimales de vérification | `server/routes/public.js`, `server/services/public-document-tokens.js`, `server/tests/public-document-tokens.test.js` | 5 tests réussis | Relecture + CI |
| Les jetons de consultation sont aléatoires, stockés hachés, expirables et révocables | `public-document-tokens.js` | Testé | Relecture + CI |
| `entreprise_banque` / `entreprise_rib` absents des réponses publiques | `server/routes/public.js`, `phase4-api-publiques.test.js` | 7 tests réussis | Relecture + CI |
| Aucun lien WhatsApp/email ne réutilise le code QR | `public/js/whatsapp-share.js`, `server/services/recurring-invoice-email.js` | 8 + 6 tests réussis | Relecture + CI |
| Compatibilité transitoire des anciens liens 10 hex | `public-document-tokens.test.js` | Testé | Décider de la date de fermeture |

### 2.2 Statuts et calculs financiers — P0

| À vérifier | Où regarder | Preuve locale | À valider par |
|---|---|---|---|
| Facture soldée reste `payee` après réactivation | `server/routes/factures.js`, `phases-2-4.test.js` | 16 tests réussis | Relecture + CI |
| Acomptes/remboursements/webhooks en centimes entiers | `sales-team.js`, `shared.js`, `payment-webhooks.js`, `public.js` | 3 + 14 + 5 tests réussis | Relecture + CI |
| Écart d’un centime dans l’écriture d’origine bloque le remboursement | `shared.js`, `professional-payment-rounding.test.js` | Testé | Relecture + CI |
| Aucun changement des règles OHADA existantes | diff de `shared.js` | Tests comptables réussis | Relecture comptable humaine |

### 2.3 Sauvegardes et restauration — P0

| À vérifier | Où regarder | Preuve locale | À valider par |
|---|---|---|---|
| Signature SigV4 et vérification SHA-256 | `server/services/backup-offsite.js`, `backup-offsite.test.js` | 5 tests réussis avec S3 simulé | Relecture + CI |
| Refus HTTP en production et archives non chiffrées | `server/config/backup.js` | Testé | Relecture |
| Archive locale conservée si S3 échoue | `server/config/backup.js` | Testé | Relecture |
| `RESTORE_ALLOW_NON_EMPTY=true` refusé en production | `server/restore-backup.js`, `restore-backup-safety.test.js` | 2 réussis, 3 ignorés sous Windows | CI Linux + exploitation |
| Restauration réelle depuis archive chiffrée | `docs/guides/BACKUP_OFFSITE_RUNBOOK.md` | **Non exécuté** | Exploitant, base isolée |

### 2.4 Permissions et multi-tenant — P1

| À vérifier | Où regarder | Preuve locale | À valider par |
|---|---|---|---|
| Filtres `user_id` sur les 5 requêtes sensibles | `assistant.js`, `factures.js`, `factures-recurrentes.js`, `payment-webhooks.js`, `portal.js` | `professional-tenant.test.js` réussi | Relecture + CI |
| Liste blanche des permissions complète et correcte | `server/middleware/tenant.js` | 10 + 12 + 2 tests réussis | **Revue humaine attentive** |
| `accounting.close` non délégable | `tenant.js`, test dédié | Testé | Relecture |
| Aucune permission légitime oubliée de la liste blanche | diff vs `server/routes/**` | Non vérifié exhaustivement | Relecture + CI |

### 2.5 Sessions, cookies et en-têtes — P1

| À vérifier | Où regarder | Preuve locale | À valider par |
|---|---|---|---|
| `Api.authHeaders()` utilisé partout, aucun Bearer fabriqué ailleurs | `public/js/api.js`, `frontend-auth-centralisation.test.js` | 3 tests réussis | Relecture + CI |
| Comportement Bearer inchangé (pas de migration cookie-only) | `public/js/api.js`, `offline-mode.test.js` | 32 tests réussis | Relecture |
| Limitation par identité pour Bearer et cookie | `server/utils/session-identity.js`, `rate-limit-par-utilisateur.test.js` | 8 tests réussis | Relecture |
| `Cache-Control: no-store` sur toutes les réponses `/api` | `server/middleware/security-headers.js`, `security-headers.test.js` | 4 tests réussis | Relecture + CI |
| CSP, HSTS et en-têtes inchangés | middleware + test | Testé | Relecture |
| Risque XSS/`unsafe-inline` toujours documenté comme ouvert | `docs/guides/SECURITY_REPORT.md`, `docs/AUDIT_FIXES_2026-12-19.md` | Documenté | Ne pas cocher comme résolu |

### 2.6 Emails, PDF, juridique — P1/P2

| À vérifier | Où regarder | Preuve locale | À valider par |
|---|---|---|---|
| Outbox durable et annulation avant livraison | `server/email-outbox.js`, `factures-recurrentes-email.test.js` | 6 tests réussis | Relecture + CI |
| PDF reconstruit à l’envoi, jeton consultation dédié | `server/services/recurring-invoice-email.js` | Testé | Relecture |
| Healthcheck worker PDF actif | `pdf-worker-health.js`, `docker-compose.yml`, test | 5 tests réussis | **Vérifier dans Docker** |
| Pages légales sans information inventée | `public/conditions.html`, `public/confidentialite.html`, test | 5 tests réussis | **Validation juridique humaine** |

## 3. Commandes de vérification reproductibles

Depuis `server/`, base `samafacture_test`, schéma v33 :

```bash
node --test --test-concurrency=1 \
  tests/security-headers.test.js tests/session-cookie.test.js \
  tests/csrf-cookie-auth.test.js tests/rate-limit-par-utilisateur.test.js \
  tests/tenant-permissions-fail-closed.test.js tests/permissions-fail-closed.test.js \
  tests/audit-ledger-permissions.test.js tests/frontend-auth-centralisation.test.js \
  tests/audit-ledger-ui.test.js tests/legal-pages-draft.test.js \
  tests/pdf-worker-health.test.js

node --test --test-concurrency=1 \
  tests/public-document-tokens.test.js tests/phases-2-4.test.js \
  tests/professional-payment-rounding.test.js tests/factures-recurrentes-email.test.js \
  tests/backup-offsite.test.js

node --test --test-concurrency=1 \
  tests/factures.test.js tests/envoyer-facture.test.js tests/templates.test.js \
  tests/professional-tenant.test.js tests/client-history-protection.test.js \
  tests/phase4-api-publiques.test.js tests/whatsapp-share.test.js

node --test --test-concurrency=1 \
  tests/refund-accounting-integrity.test.js tests/refund-request-concurrency.test.js \
  tests/refund-tenant-isolation.test.js tests/invoice-checkout-concurrency.test.js \
  tests/audit-ledger.test.js tests/backup.test.js

node --test --test-concurrency=1 tests/restore-backup-safety.test.js
```

Vérifications statiques : `node --check` sur les fichiers JS modifiés et `git diff --check`.

## 4. Points de vigilance pour le relecteur

- La liste blanche de permissions est **fail-closed** : une permission oubliée refusera une action légitime. À comparer avec tous les `requirePermission`.
- La migration `017_public_document_tokens.sql` est **additive** : la conserver même en cas de revert applicatif.
- Le commit `043c0c2f` modifie la nature des liens publics ; un rollback doit prévoir le sort des jetons déjà émis.
- Les 4 tests ignorés concernent des comportements POSIX non exécutables sous Windows ; ils doivent passer en CI Linux.
- Aucun test matériel mobile, aucune impression A4, aucune restauration réelle, aucun bucket S3 réel et aucun paiement réel n’ont été effectués.

## 5. Décision

- [ ] CI verte sur le dernier commit de la branche
- [ ] Revue des permissions terminée
- [ ] Validation juridique obtenue
- [ ] Exploitation : S3/restauration et Docker vérifiés
- [ ] Recette mobile/impression effectuée
- [ ] **Autorisation explicite du propriétaire avant fusion**

Tant que ces cases ne sont pas cochées, la PR reste **brouillon**.
