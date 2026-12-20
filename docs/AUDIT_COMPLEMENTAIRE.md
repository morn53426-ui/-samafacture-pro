# Audit complémentaire — durcissement préproduction SUNUPILOT

**Branche auditée :** `fix/sunupilot-preproduction-hardening-20261220`  
**Base :** `origin/main` @ `f227a754863a88ffe76dd645886c7c1b3d29b5ff`  
**Commits :** `3fab25f7` et `59555a68` (Lot 0), `53157c2a` (Lots 1 et 2), `3cea32b4` et `99b5b688` (adaptation des tests UI/recette visuelle), commit de documentation sur la même branche  
**Date :** 20 décembre 2026  
**État :** branche de travail dédiée, **PR brouillon uniquement**, aucune fusion, aucun déploiement, aucun paiement réel, aucune migration ou restauration de production.

> Les preuves ci-dessous proviennent de tests locaux (Windows, MySQL WAMP local, bases de test `samafacture_test` et `samafacture_test_clean`) et d'outils statiques. Les validations externes (staging Docker, navigateur réel, S3, paiements sandbox, SMTP, Google, Safari iOS, validation comptable et juridique) n'ont **pas** été effectuées et restent bloquantes avant mise en production.

## 1. Résumé des constats

| # | Gravité | Constat | Correctif | Preuve locale | Reste à faire |
|---|---|---|---|---|---|
| 1 | P2 | Le heartbeat du worker PDF comparait un `mtimeMs` potentiellement fractionnaire à un horodatage entier, ce qui pouvait déclencher un faux positif de worker bloqué ; sous Windows, un fichier fraîchement écrit peut aussi avoir un `mtime` en avance de quelques millisecondes sur `Date.now()` | Troncature `Math.floor(stat.mtimeMs)` et tolérance bornée à 5 s pour un léger décalage futur dans `server/pdf-worker-health.js` (commits `3fab25f7` et `59555a68`) | `pdf-worker-health.test.js` : 5 réussis, 15 exécutions consécutives sans échec | Vérifier le healthcheck en conteneur Docker staging (daemon absent ici) |
| 2 | P1 | Le JWT de session web restait lisible dans `localStorage` et renvoyé dans le JSON d'authentification : une XSS pouvait le voler et le réutiliser | Contrat web cookie-only : `X-SF-Client: web` → cookie HttpOnly, `token` omis du JSON, `api.js` n'utilise plus de Bearer pour le web ; Bearer conservé pour Capacitor, API et rendu PDF interne ; contrôle d'origine CSRF ; déconnexion protégée contre le CSRF ; Socket.IO par cookie avec contrôle d'origine (commit `53157c2a`) | `auth-cookie-web.test.js` (5), `csrf-cookie-auth.test.js`, `realtime-cookie-auth.test.js`, `frontend-auth-centralisation.test.js` (8), `offline-mode.test.js` | Recette navigateur réelle, Safari iOS/Android, vérification du proxy inverse (`Host`/`X-Forwarded-Host`) |
| 3 | P1 | La CSP autorisait `'unsafe-inline'` dans `script-src` : une injection HTML pouvait exécuter du script arbitraire même avec échappement imparfait | Scripts de page externalisés dans `public/js/pages/*.js` (40 fichiers), gestionnaires inline remplacés par `data-sf-*` + `public/js/ui-actions.js`, `script-src` sans `'unsafe-inline'`, `script-src-attr 'none'`, service worker `v14` (commit `53157c2a`) | `security-headers.test.js`, `csp-no-inline.test.js` (6) | Recette navigateur console/CSP (Google Identity, Chart.js CDN, Socket.IO), réduction ultérieure de `style-src 'unsafe-inline'` |
| 4 | P2 (tests) | Après externalisation, plusieurs tests UI statiques ne lisaient que le HTML et ne voyaient plus le code déplacé dans `public/js/pages/` | Helper `server/tests/helpers/page-source.js` concaténant HTML + scripts de page référencés ; tests UI adaptés sans affaiblir les assertions | Tests UI ciblés et réexécutions : voir §3 | Aucun (correction de tests uniquement) |
| 5 | Environnement | La base locale `samafacture_test` contient une table ancienne `pro_avoir_lignes` (créée le 13/12/2026) absente de `schema.sql` et des migrations courantes ; `account-export.test.js` échoue sur ce résidu local | Aucun changement de code : le service d'export est inchangé et la table n'existe pas dans le schéma livré | Voir §3 (réexécution sur base propre) | Nettoyer la base de test jetable ou utiliser une base neuve ; ne jamais toucher aux bases de production |
| 6 | Environnement | `company-groups.test.js` dépasse le délai `--test-timeout=300000` sous Windows/WAMP (migrations v8→v33 très lentes fsync, ~250 s pour un seul test, commentaire du test le reconnaît) | Aucun changement de code | Voir §3 (réexécution avec délai adapté) | CI Linux/MySQL à confirmer sur le SHA exact |

## 2. Corrections de sécurité et d'architecture livrées

### Authentification

- Cookie de session HttpOnly toujours posé ; `token` retiré du JSON pour `X-SF-Client: web` (`chargeReponseAuth`, `estClientWeb` dans `server/routes/auth.js`).
- `public/js/api.js` : détection `estClientNative()`, `apiEstCrossOrigin()`, `clientUtiliseBearer()` ; purge des anciens `sf_token` en web ; `credentials: 'same-origin'` ; `X-Requested-With: SamaFacturePro` ; redirections basées sur `/api/auth/me` ; déconnexion attendant la révocation serveur.
- `server/middleware/auth.js` : en plus de l'en-tête anti-CSRF, rejet des mutations cookie avec `Origin` étranger ou invalide (`origineAutoriseePourCookie`).
- `server/routes/auth.js` : la déconnexion n'efface le cookie que si la requête n'est pas cookie-only ou si CSRF + origine sont valides ; la révocation `token_version` + audit reste atomique.
- `server/realtime.js` : repli cookie pour Socket.IO, `Origin` obligatoire et vérifiée (même hôte ou `ALLOWED_ORIGINS`), priorité au Bearer explicite.
- Rendu PDF interne (`server/utils/pdf.js` et harnais de test/recette visuelle) marqué `SAMAFACTURE_INTERNAL_RENDER = true` pour conserver le Bearer éphémère du contexte Chromium isolé.

### CSP et frontend

- `server/middleware/security-headers.js` : `script-src` sans `'unsafe-inline'`, ajout de `script-src-attr 'none'`, `style-src` inchangé (`'unsafe-inline'` conservé).
- `public/js/ui-actions.js` : délégation d'événements sur `data-sf-click` / `change` / `input` / `submit` / `keydown`, résolution stricte de fonctions existantes, liste d'actions système, aucun `eval`/`new Function`, échappement JSON dans les attributs, `data-sf-stop` pour borner la propagation.
- 40 scripts de page externalisés dans `public/js/pages/` ; les handlers générés en JS dans `billing-ui.js`, `theme.js`, `sidebar.js` et les scripts de page utilisent `data-sf-*` ou les helpers `sfClick`/`sfChange`.
- `public/groupe-entreprise.html` charge désormais `js/pwa.js` (action `installApp` utilisée par `ui-actions.js`).
- `public/sw.js` version `v14` : préchargement de `ui-actions.js` et de tous les scripts de page.

### Améliorations de sécurité / performances

- **Sécurité :** surface XSS réduite (plus de JWT web accessible au JavaScript, CSP sans script inline), CSRF renforcé par contrôle d'origine, CSWSH bloqué sur Socket.IO cookie, déconnexion non déclenchable par un site tiers, dégradation propre si une action déclarative est introuvable.
- **Performance :** pas de benchmark réalisé. Le HTML est allégé et les scripts de page sont mis en cache séparément par le service worker (`v14`) ; en contrepartie, `requireAuthPage()` effectue un appel `/api/auth/me` supplémentaire en web et le premier chargement demande quelques fichiers JS supplémentaires. Aucun impact mesuré en conditions réelles.

## 3. Résultats d'exécution

Toutes les exécutions ci-dessous ont été faites localement sous Windows avec MySQL WAMP (`127.0.0.1:3306`). Aucune validation externe n'est incluse.

### 3.1 Suite complète (exécution historique)

`node --test --test-concurrency=1 --test-timeout=300000 --test-reporter=spec "tests/*.test.js"` (154 fichiers) : **1068 tests, 1030 réussis, 30 échecs, 2 annulés, 6 ignorés**, durée ~39 min. Cette exécution a démarré avant la fin des adaptations de tests ; les 30 échecs se répartissent ainsi :

- tests UI statiques devenus obsolètes après l'externalisation des scripts (`catalogue-type` ×5, `dashboard-regression` ×3, `factures-icons-ui`, `factures-recurrentes-accessibility`, `factures-recurrentes-email-ui` ×3, `topbar-polish`) : **tous corrigés dans `3cea32b4` et `99b5b688`** ;
- `account-export.test.js` : résidu local `pro_avoir_lignes` dans `samafacture_test`, sans rapport avec le code (preuve sur base propre en §3.3) ;
- `company-groups.test.js` : dépassement du délai de 300 s sous Windows/WAMP (migration v8→v33, ~250 s pour un seul test) ;
- 17 échecs `Impossible d'obtenir le verrou d'initialisation du schéma après 60s` dans `health-rate-limit`, `idempotency-route-concurrency` et `invoice-checkout-concurrency` : cascade du blocage du verrou `GET_LOCK` par le test `company-groups` timeouté, **pas des régressions fonctionnelles**.

### 3.2 Suite statique rejouée sur le code final

86 fichiers de test sans base de données : **633 tests, 628 réussis, 0 échec, 5 ignorés** (30 s). Cela couvre notamment les tests UI adaptés, les tests CSP/CSRF/temps réel/hors ligne et le contrat d'authentification statique.

### 3.3 Suites DB rejouées sur le code final

- `company-groups.test.js`, `health-rate-limit.test.js`, `idempotency-route-concurrency.test.js` avec `--test-timeout=900000` : **6 tests, 6 réussis, 0 échec**.
- `invoice-checkout-concurrency.test.js` : **14 tests, 14 réussis, 0 échec**.
- `account-export.test.js` sur la base neuve `samafacture_test_clean` : **5 tests, 5 réussis** (la table ancienne `pro_avoir_lignes` n'y existe pas). La base de test jetable `samafacture_test` n'a pas été nettoyée ni modifiée.

### 3.4 Comptabilité, paiements et sauvegardes

Un lot groupé de **22 fichiers** couvrant comptabilité, paiements et sauvegardes a été rejoué sur la base neuve `samafacture_test_clean` : **113 tests, 108 réussis, 0 échec, 5 ignorés** (~280 s), code de sortie 0.

- **Comptabilité** : `account-closure`, `account-export`, `accounting-expense-mappings`, `accounting-integrity`, `accounting-integrity-date`, `audit-ledger-manual-accounting-events`, `expense-accounting-protection`, `refund-accounting-integrity`, `stock`. Vérifications observées : numérotation continue sous concurrence, immuabilité SQL, arrondis des demi-centimes, clôture non régressive, journal HMAC sans contenu privé, isolation entre entreprises, export complet de la base.
- **Paiements** : `paiements`, `paydunya-channels`, `payments-signature`, `payment-timeouts`, `professional-payment-rounding`, `pro-webhooks-security`, `invoice-checkout-lifecycle`, `refund-request-concurrency`, `refund-tenant-isolation`. Vérifications observées : idempotence HTTP, canaux PayDunya, signature Wave HMAC-SHA256 et anti-rejeu, délais maximaux des appels sortants, états terminaux confirmés par le prestataire, isolation des remboursements.
- **Sauvegardes** : `backup`, `backup-offsite`, `restore-backup-roundtrip`, `restore-backup-safety`. Vérifications observées : sauvegardes automatiques, réplication S3 compatible avec empreinte, garde-fous de restauration. Aucun bucket réel ni restauration réelle n'a été utilisé.

Les 5 tests ignorés le sont par des marqueurs `skip` préexistants (notamment des scénarios POSIX non exécutables sous Windows pour `restore-backup-safety`) ; aucun test n'a été désactivé pour masquer un échec.

### 3.5 Authentification, CSP et temps réel (ciblés)

`auth-cookie-web.test.js` **5/5** (sur `samafacture_test`), `csrf-cookie-auth.test.js` **12/12**, `realtime-cookie-auth.test.js` **6/6**, `offline-mode.test.js` **36/36**, `security-headers.test.js` **4/4**, `csp-no-inline.test.js` **6/6**, `frontend-auth-centralisation.test.js` **8/8**, `pdf-worker-health.test.js` **5/5** (stabilité vérifiée sur 15 exécutions consécutives).

### 3.6 Recette visuelle, outils statiques et configuration

- `npm run test:visual` (Puppeteer/Chromium 159, dataset `worst`) : **succès, 189 captures, 7 largeurs**, code de sortie 0. Deux sélecteurs `onclick` obsolètes de la recette ont été adaptés aux attributs `data-sf-*` dans `99b5b688`.
- `node --check` sur 83 fichiers JS modifiés/ajoutés : **0 échec** ; ESLint 10.15.0 : **0 erreur, 0 avertissement** ; `git diff --check` : **OK**.
- `npm audit --registry=https://registry.npmjs.org --json` dans `server/` : **0 vulnérabilité** sur 377 dépendances (339 prod, 18 dev, 20 optionnelles, 1 peer).
- `docker compose -f docker-compose.yml config --quiet` avec des valeurs d'interpolation fictives : **code de sortie 0** (syntaxe Compose valide). Le daemon Docker reste indisponible : **aucun conteneur n'a été démarré**, aucun healthcheck en conteneur n'a été exécuté.

### npm audit

Commande exécutée dans `server/` avec le registre officiel : `npm audit --registry=https://registry.npmjs.org --json`.

- **0 vulnérabilité** (info 0, low 0, moderate 0, high 0, critical 0) sur 377 dépendances analysées (339 prod, 18 dev, 20 optionnelles, 1 peer).

## 4. Blocages avant mise en production

1. **Recette navigateur réelle non effectuée** : staging HTTPS, desktop + Safari iOS/Chrome Android, console CSP, Google Identity, CDN, Socket.IO cookie, service worker `v14`, parcours cookie/hors ligne/invitation.
2. **Docker/staging non vérifié** : daemon Docker indisponible ; `/api/ready`, santé des conteneurs, healthcheck worker PDF et conservation de l'hôte par le proxy inverse restent à contrôler.
3. **Sauvegardes/restauration non validées en réel** : aucun bucket S3 réel, aucune restauration dans une base isolée, RPO/RTO non mesurés.
4. **Paiements sandbox non déroulés** : aucun essai réel Wave/PayDunya/Orange Money en mode test ; aucun paiement réel effectué.
5. **SMTP de test non configuré** : invitations/relances/réinitialisation non vérifiées vers une vraie boîte de test.
6. **Validation comptable SYSCOHADA non effectuée** : aucun expert-comptable n'a validé le plan de comptes, les flux TVA/avoirs/remboursements/clôture ; aucune certification n'est revendiquée (`docs/VALIDATION_COMPTABLE_SYSCOHADA.md`).
7. **Pages légales** : marqueurs `[À FOURNIR]` conservés ; validation juridique et identité de l'éditeur à fournir (`conditions.html`, `confidentialite.html`).
8. **CI GitHub Actions** sur le SHA exact de la PR non encore observée.
9. **Limites de sécurité résiduelles** : `style-src 'unsafe-inline'`, CDN externes autorisés, pas de nonce/`report-uri`, jeton Bearer toujours en `localStorage` pour Capacitor, pas de test antivirus sur les pièces jointes, pas de signature qualifiée/certifiée.

## 5. Verdict préproduction

**Pas prêt pour une mise en production immédiate en l'état.** La branche apporte des correctifs de sécurité substantiels et testés localement (cookie HttpOnly web, CSP sans script inline, CSRF/Socket.IO renforcés, heartbeat PDF fiabilisé) et peut être soumise en **PR brouillon** pour revue et CI. La mise en production reste conditionnée à la recette staging/navigateur, aux validations opérateur (Docker, sauvegardes/restauration, paiements sandbox, SMTP), à la validation comptable SYSCOHADA et au traitement des pages légales, ainsi qu'à une revue et une fusion explicites — jamais automatiques.
