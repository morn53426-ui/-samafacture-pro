# Plan des corrections prioritaires — durcissement préproduction

**Branche :** `fix/sunupilot-preproduction-hardening-20261220`  
**Base :** `origin/main` @ `f227a754863a88ffe76dd645886c7c1b3d29b5ff`  
**Date :** 20 décembre 2026  
**Référence :** `docs/AUDIT_COMPLEMENTAIRE.md` et `docs/guides/RECETTE_PREPRODUCTION.md`

> Aucune fusion, aucun déploiement, aucune migration de production et aucun paiement réel ne font partie de ce plan sans nouvelle validation explicite de l'exploitant.

## 1. Lots réalisés dans cette branche

| Lot | Priorité | Sujet | État | Preuve |
|---|---|---|---|---|
| 0 | P2 | Sonde heartbeat du worker PDF robuste aux `mtimeMs` fractionnaires et au léger décalage d'horloge futur (tolérance bornée à 5 s) | **Terminé** — commits `3fab25f7` et `59555a68` | `server/tests/pdf-worker-health.test.js` : 5 réussis, stabilité vérifiée sur 15 exécutions consécutives |
| 1 | P1 | Session web par cookie HttpOnly, JWT retiré des réponses/réponses web et de `localStorage`, Bearer conservé pour natif/API/PDF interne, CSRF renforcé, déconnexion non déclenchable par CSRF, Socket.IO par cookie avec contrôle d'origine | **Terminé en code et tests locaux** — commit `53157c2a` | `auth-cookie-web.test.js` (5), `csrf-cookie-auth.test.js`, `realtime-cookie-auth.test.js`, `frontend-auth-centralisation.test.js` (8), `offline-mode.test.js` |
| 2 | P1 | CSP `script-src` sans `'unsafe-inline'`, `script-src-attr 'none'`, externalisation des scripts de page et remplacement des gestionnaires inline par `data-sf-*` + `public/js/ui-actions.js` | **Terminé en code et tests locaux** — commit `53157c2a` | `security-headers.test.js`, `csp-no-inline.test.js` (6) |
| 3 | P2 | Mise à jour des tests UI statiques pour lire le HTML et ses scripts de page externalisés (`server/tests/helpers/page-source.js`), et adaptation de la recette visuelle | **Terminé** — commits `3cea32b4` et `99b5b688` | 14 fichiers de test adaptés ; recette visuelle rejouée : 189 captures, 7 largeurs ; détails : `docs/AUDIT_COMPLEMENTAIRE.md` |
| 4 | — | Documentation d'audit, sécurité, validations comptables/paiements/sauvegardes et recette préproduction | **Terminé** — commit de documentation sur la même branche | Ce document, `docs/AUDIT_COMPLEMENTAIRE.md`, `docs/SECURITE_ET_AUTHENTIFICATION.md`, `docs/VALIDATION_COMPTABLE_SYSCOHADA.md`, `docs/VALIDATION_PAIEMENTS.md`, `docs/VALIDATION_SAUVEGARDES.md`, `docs/guides/RECETTE_PREPRODUCTION.md`, `docs/security/COOKIE_SESSION_MIGRATION_PLAN.md` |

## 2. Lots restant à réaliser (hors de la branche, validations opérateur)

| Lot | Priorité | Action attendue | Dépendances / critères de sortie |
|---|---|---|---|
| 5 | P0 avant mise en production | **Recette navigateur réelle** sur staging HTTPS : cookie HttpOnly, absence de JWT dans `localStorage`, CSP sans erreur console, Google Identity, Chart.js/CDN, Socket.IO cookie, service worker `v14`, parcours connexion/déconnexion/invitation/hors ligne | Staging isolé, comptes fictifs, navigateurs desktop + Safari iOS/Chrome Android réels ; voir `docs/guides/RECETTE_PREPRODUCTION.md` §4-5 |
| 6 | P0 avant mise en production | **Docker/Compose et staging** : `/api/ready`, MySQL/Redis, healthcheck du worker PDF en conteneur, conservation de l'hôte public par Nginx/Caddy (`Host`/`X-Forwarded-Host`) | Docker opérationnel ; daemon indisponible dans l'environnement de cette branche, donc non vérifié ici |
| 7 | P0 avant mise en production | **Sauvegardes** : configurer un bucket S3 réel distinct, vérifier la réplication et l'empreinte SHA-256, restaurer une archive dans une base temporaire isolée et consigner durée/résultat | Voir `docs/VALIDATION_SAUVEGARDES.md` et `docs/guides/BACKUP_OFFSITE_RUNBOOK.md` |
| 8 | P0 avant mise en production | **Paiements sandbox** : dérouler les 12 contrôles Wave/PayDunya de `docs/guides/RECETTE_PREPRODUCTION.md` §5 avec des clés sandbox uniquement, sans aucun paiement réel | Voir `docs/VALIDATION_PAIEMENTS.md` et `docs/guides/GUIDE_TESTS_PAIEMENTS_SANDBOX.md` |
| 9 | P0 avant mise en production | **SMTP réel de test** : invitations, vérifications, relances, réinitialisation de mot de passe vers une boîte de test uniquement ; vérifier absence de secrets dans les journaux | Serveur SMTP de test ; non configuré dans cet environnement |
| 10 | P0 avant mise en production | **Validation comptable SYSCOHADA** par un expert-comptable du référentiel applicable au Sénégal | Voir la liste de points dans `docs/VALIDATION_COMPTABLE_SYSCOHADA.md` ; aucune certification n'est revendiquée |
| 11 | P0 avant mise en production | **Pages légales** : remplacer les marqueurs `[À FOURNIR]` par les informations réelles de l'éditeur et faire relire par un professionnel du droit | Marqueurs conservés dans cette branche ; aucune identité juridique inventée |
| 12 | P1 | **CI GitHub Actions** verte sur le SHA exact de la PR (tests Linux/MySQL, ESLint, audit, smoke Windows) et revue de code de la PR brouillon | PR brouillon uniquement ; ne pas fusionner sans revue et recette |
| 13 | P2 | **Durcissement CSP ultérieur** : réduire `style-src 'unsafe-inline'`, envisager des nonces/hashes et`report-uri`, limiter les CDN si possible | Chantier séparé, non bloquant pour cette PR si la recette navigateur est verte |
| 14 | P2 | **Nettoyage de l'environnement de test local** : la base locale `samafacture_test` contient une table ancienne `pro_avoir_lignes` absente du schéma courant, ce qui fait échouer `account-export.test.js` | Utiliser une base de test propre/neuve ou faire nettoyer la base de test jetable par l'exploitant ; ne jamais toucher aux bases de production |

## 3. Ordre recommandé

1. Relire la PR brouillon et vérifier la CI sur le SHA exact.
2. Dérouler la recette navigateur + CSP + cookie sur staging (`docs/guides/RECETTE_PREPRODUCTION.md`).
3. Faire valider les sauvegardes/restauration, les paiements sandbox, SMTP, la comptabilité SYSCOHADA et les pages légales.
4. Lever les anomalies bloquantes, consigner les preuves et obtenir une validation explicite avant toute fusion ou mise en production.

## 4. Garde-fous

- Ne jamais travailler directement sur `main`, ne jamais fusionner automatiquement cette branche.
- Ne supprimer ni branche, ni volume, ni donnée, ni sauvegarde.
- Ne jamais utiliser de clés de paiement réelles ni de données personnelles réelles en staging.
- N'inventer aucune identité juridique et ne présenter aucune conformité SYSCOHADA/OHADA comme certifiée sans validation de l'expert-comptable.
