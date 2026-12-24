# Audit de sécurité — SUNUPILOT / SamaFacture Pro

**Date :** 23 décembre 2026
**Branche auditée :** `audit-technique-20261221` (PR #478), base fusionnée `eac13c86`
**Périmètre :** authentification et sessions, autorisation et isolation multi-tenant, injection (SQL, XSS, SSRF, traversée de chemin), secrets, paiements/webhooks, exposition de données publiques.
**Méthode :** lecture seule du code, recherche ciblée des points sensibles, reproduction unitaire isolée. Aucun test n'a été exécuté contre la production, aucune clé live utilisée, aucune donnée supprimée ou modifiée.
**Verdict global :** aucune vulnérabilité critique, élevée ou moyenne reproduite dans le périmètre. Deux constats de sévérité **faible** sont retenus, tous deux **probables** (conditionnels à un proxy ou un environnement mal configuré), ainsi que des points de vigilance.

## Synthèse des constats

| Réf | Sévérité | Statut | Titre | Emplacement principal |
|---|---|---|---|---|
| F-01 | Faible | Probable (logique reproduite unitairement, exploitation prod non démontrée) | `X-Forwarded-Host` prioritaire et non filtré dans le contrôle d'origine CSRF / WebSocket | `server/utils/origin-check.js:13-16`, `server/middleware/auth.js:25-29`, `server/realtime.js:27-29` |
| F-02 | Faible | Probable (conditionnel : `NODE_ENV` différent de `production`) | Liens absolus construits depuis l'en-tête `Host` quand `APP_URL` est absent | `server/routes/professionnel/sales-team.js:1015,1314,1431`, `server/routes/professionnel/company-group.js:214,510`, `server/routes/factures.js:498,1365,1402,1462` |

---

## F-01 — `X-Forwarded-Host` prioritaire et non filtré dans le contrôle d'origine CSRF / WebSocket

- **Sévérité :** faible
- **Statut :** probable — logique reproduite au niveau unitaire ; exploitation en production non démontrée (voir atténuations).
- **Emplacements :**
  - `server/utils/origin-check.js:13-16` : `hoteAttendu` choisit `x-forwarded-host` avant `host`, sans vérifier qu'il correspond à une origine autorisée.
  - `server/utils/origin-check.js:18-26` : `origineCorrespond` accepte `parsed.host === host` même si l'origine ne figure pas dans `ALLOWED_ORIGINS`.
  - `server/middleware/auth.js:25-28,59` : `origineAutoriseePourCookie` s'appuie sur `hoteAttendu`.
  - `server/realtime.js:27-28,133` : `origineSocketAutorisee` s'appuie sur le même calcul.
- **Cause racine :** l'en-tête `X-Forwarded-Host` est placé au-dessus de `Host` et sa valeur est reprise sans confrontation à `ALLOWED_ORIGINS`/`APP_URL`. Si un attaquant peut injecter cet en-tête (proxy qui le laisse passer — les exemples `deploy/nginx*.conf.example` ne le réécrivent pas — ou développement sans `ALLOWED_ORIGINS`), une origine tierce peut se faire passer pour l'hôte courant.
- **Reproduction (exécutée le 23/12/2026) :**
  ```js
  const { hoteAttendu, origineCorrespond, originesAutorisees } = require('./server/utils/origin-check');
  const expected = hoteAttendu({ host: 'app.sunupilot.test', 'x-forwarded-host': 'evil.test' });
  // expected === 'evil.test'
  origineCorrespond('https://evil.test', expected,
    originesAutorisees({ ALLOWED_ORIGINS: 'https://app.sunupilot.test' }));
  // true  -> l'origine tierce est acceptée
  ```
- **Impact théorique :** contournement de la défense en profondeur CSRF sur les mutations authentifiées par cookie, et CSWSH sur le handshake Socket.IO par cookie, si un attaquant parvient à faire porter `X-Forwarded-Host` à l'origine de la requête.
- **Atténuations observées (non contournées par cette reproduction) :**
  - `server/config/runtime.js:19-75` : en `NODE_ENV=production`, le démarrage échoue si `APP_URL` ou `ALLOWED_ORIGINS` manque ; `ALLOWED_ORIGINS` doit contenir l'origine HTTPS de `APP_URL`.
  - `server/app.js:106-140` : CORS de production restreint aux seules `ALLOWED_ORIGINS`. Poser `X-Forwarded-Host` ou `X-Requested-With` en cross-origin déclenche un préflight, refusé pour une origine tierce.
  - `server/middleware/auth.js:55-62` : une mutation par cookie exige aussi `X-Requested-With: SamaFacturePro`.
  - `server/realtime.js:86-98` : en production, Socket.IO n'accepte que les origines autorisées (la requête de polling cross-origin porte `Origin`).
  - En développement sans `ALLOWED_ORIGINS`, CORS et Socket.IO sont ouverts et seule cette défense s'applique : risque local uniquement.
- **Correctif minimal proposé :** dans `origin-check.js`, ne retenir `X-Forwarded-Host` que si son hôte correspond à une origine de `originesAutorisees()` (ou à l'hôte d'`APP_URL`), sinon retomber sur `Host` ; à défaut, refuser. Ne jamais accepter un hôte issu d'un en-tête client non validé.
- **Test de non-régression à ajouter :** dans `server/tests/origin-check.test.js` et `server/tests/csrf-cookie-auth.test.js` :
  - `hoteAttendu({ host: 'app.test', 'x-forwarded-host': 'evil.test' }, ['https://app.test'])` ne doit pas retourner `evil.test` ;
  - `origineAutoriseePourCookie({ headers: { host: 'app.test', 'x-forwarded-host': 'evil.test', origin: 'https://evil.test', 'x-requested-with': 'SamaFacturePro' } })` doit renvoyer `false` ;
  - même cas pour `origineSocketAutorisee` (socket cookie refusé).
  - Cas légitime conservé : proxy qui transmet `X-Forwarded-Host: app.sunupilot.test` avec `ALLOWED_ORIGINS` correspondant reste accepté.

## F-02 — Liens absolus construits depuis l'en-tête `Host` quand `APP_URL` est absent

- **Sévérité :** faible
- **Statut :** probable — conditionnel à `NODE_ENV` différent de `production` (ou à un démarrage contournant `validateProductionConfig`).
- **Emplacements :**
  - `server/routes/professionnel/sales-team.js:1015,1314,1431` (liens d'invitation/vérification d'équipe)
  - `server/routes/professionnel/company-group.js:214,510` (liens d'invitation de groupe)
  - `server/routes/factures.js:498,1365,1402,1462` (lien de vérification / consultation / relance)
  - `server/app.js:281,304` (`robots.txt`, `sitemap.xml`)
  - `server/routes/auth.js:490,908`, `server/routes/factures-recurrentes.js:613`, `server/utils/pdf.js:103` : replis sur `localhost:4000`.
- **Cause racine :** en l'absence d'`APP_URL`, `base` est reconstruit avec `req.protocol + '://' + req.get('host')`. Un en-tête `Host` (ou `X-Forwarded-Proto`) forgé peut alors empoisonner les liens envoyés par email (invitation, vérification, réinitialisation) ou exposer un lien erroné.
- **Atténuation observée :** en production, `validateProductionConfig()` (`server/app.js:58`, `server/config/runtime.js:23-35`) exige un `APP_URL` HTTPS public et bloque le démarrage sinon. Le défaut ne s'applique donc qu'aux environnements dont `NODE_ENV` n'est pas `production` (staging mal étiqueté, développement).
- **Impact :** conditionnel — détournement de liens envoyés par email vers un domaine attaquant si un attaquant peut fixer `Host` sur un déploiement non-production sans `APP_URL`.
- **Correctif minimal proposé :** supprimer le repli sur `req.get('host')` pour les liens envoyés par email (exiger `APP_URL`, sinon 503) ; pour `robots.txt`/`sitemap.xml`, dériver de `ALLOWED_ORIGINS` ou d'une configuration explicite.
- **Test de non-régression à ajouter :** test de route avec `Host: evil.test` et `APP_URL` défini → le lien généré contient l'origine `APP_URL` ; avec `APP_URL` absent → 503 (ou absence de l'hôte forgé) pour les routes d'invitation.

---

## Contrôles vérifiés sans vulnérabilité reproduite

| Domaine | Contrôle observé | Preuve |
|---|---|---|
| Sessions | JWT vérifié en HS256 explicite ; `token_version` contrôlée en base à chaque requête ; révocation par incrément | `server/middleware/auth.js:31-106`, `server/utils/session.js:12-50` |
| Cookie web | Cookie `HttpOnly`, `Secure` et préfixe `__Host-` en production, `SameSite=Lax` | `server/utils/session-cookie.js:13-21` |
| CSRF | En-tête `X-Requested-With` + contrôle d'origine sur les méthodes sensibles liées au cookie | `server/middleware/auth.js:11-29,55-62` |
| Login Google | `verifyIdToken` avec `audience: GOOGLE_CLIENT_ID` | `server/routes/auth.js:727` |
| Réinitialisation mot de passe | Jeton stocké haché, expiration, consommation atomique dans la transaction, incrément `token_version` | `server/routes/auth.js:965-975` |
| Administration | Liste blanche `SUNUPILOT_ADMIN_USER_IDS`, MFA TOTP obligatoire en production, codes à usage unique (pas strictement croissant), limiteur dédié | `server/routes/admin.js:90-221` |
| Multi-tenant / rôles | Résolution via `resolveTenant`, échec fermé des permissions ; routes professionnelles revues avec filtre `user_id`/`owner(req)` | `server/middleware/tenant.js`, `server/routes/professionnel/*.js` |
| Invitations équipe/groupe | Correspondance email du compte connecté, jeton haché, vérification de contrôle d'email, verrous `FOR UPDATE`, transaction | `server/routes/professionnel/sales-team.js:1366-1566`, `server/routes/professionnel/company-group.js:442-672` |
| SQL | Requêtes paramétrées ; seules des listes de `?` générées pour `IN (...)` ; pas de concaténation de saisie utilisateur | ex. `server/routes/factures.js:292-303`, `server/routes/admin.js:265-277` |
| Documents publics | Champs limités, `no-store`/`no-referrer`/`noindex`, jeton de consultation/paiement stocké haché, limites de tentatives | `server/routes/public.js:16-247` |
| PDF | JWT éphémère (2 min) ; interception réseau limitée à l'application, `data:`/`blob:` et polices ; téléchargement de job limité au propriétaire et à la facture | `server/utils/pdf.js:72-93,103-138`, `server/pdf-queue.js:171-183`, `server/routes/factures.js:1198-1232` |
| Webhooks sortants | HTTPS port 443 uniquement, rejet des plages privées IPv4/IPv6 et de `localhost`/`.internal`, résolution DNS filtrée, lookup épinglé sur l'IP validée, timeout 10 s ; secret chiffré | `server/utils/pro-webhooks.js:48-140` |
| Paiements | Signature Wave vérifiée sur le corps brut ; montant, devise et référence comparés en centimes ; idempotence et transaction ; limiteur dédié | `server/routes/payment-webhooks.js:62-107,171-216,394-403`, `server/app.js:242-249` |
| API publique | Clé `sf_live_` hachée SHA-256, expiration/révocation, scopes en liste blanche, quota | `server/routes/public-api.js:15-42,51-56,87-173` |
| Secrets | Production bloquée si `JWT_SECRET` faible/absent, `DATA_ENCRYPTION_KEY` non conforme ou clique de sauvegarde absente | `server/config/secrets.js:22-36`, `server/config/runtime.js:19-50` |
| Limiteurs | Limiteur API global compté par utilisateur vérifié ou IP, limiteurs dédiés login/inscription/reset/vérification/admin/MFA | `server/app.js:185-223`, `server/routes/auth.js:218-241,449-468`, `server/routes/admin.js:13-17,139-144` |

## Points de vigilance (non vulnérabilités reproduites)

- **Dépendance à `NODE_ENV=production`** : les garde-fous de production (`APP_URL`, `ALLOWED_ORIGINS`, `JWT_SECRET`, clés de chiffrement) ne s'activent que lorsque `NODE_ENV=production` est défini. À vérifier dans chaque pipeline de déploiement.
- **Reverse proxy** : `app.set('trust proxy', 1)` n'est activé que si `TRUST_PROXY` est défini (`server/app.js:82`) ; avec plusieurs sauts, la configuration doit être alignée pour que le quota par IP reste pertinent. Les exemples Nginx (`deploy/nginx.conf.example:39-42`, `deploy/nginx.scalable.conf.example:52-57`) réécrivent `Host` mais pas `X-Forwarded-Host` (voir F-01).
- **Limites de l'audit** : aucun test d'intrusion, aucune vérification navigateur/téléphone physique, aucun essai de charge ou de configuration Docker/proxy réelle dans cette session. Les tests unitaires/intégration de la suite Node ne remplacent pas une recette staging de bout en bout.

## Vérifications exécutées

- Reproduction unitaire F-01 : exécutée le 23/12/2026 (résultat `hoteAttendu=evil.test`, origine tierce acceptée `true`).
- `node --check` sur tous les fichiers `.js` modifiés par la branche : OK (0 échec).
- ESLint (`npx --no-install eslint`) sur les fichiers `.js` modifiés et les 3 nouveaux tests : 0 erreur.
- Suite Node complète (`npm test` dans `server/`, 23/12/2026) : **1151 tests, 1143 réussis, 2 échecs, 6 ignorés, 0 annulé** (durée ≈ 34 min 26 s).
  - Échec 1 — `tests/account-export.test.js` « toute table de la base est exportée ou explicitement exclue » : table résiduelle locale `pro_avoir_lignes` absente du schéma livré (écart d'environnement déjà documenté dans `docs/RAPPORT_AUDIT_TECHNIQUE.md` et `docs/VALIDATION_COMPTABLE_SYSCOHADA.md`, pas une régression de code).
  - Échec 2 — `tests/audit-ledger-professional-events.test.js:315` (export PDF du registre, attendu 200, reçu 500) : lancement Puppeteer en échec transitoire (`The browser is already running for ...\puppeteer_dev_chrome_profile-...`). Relancé en isolation le même jour : **6/6 réussis, 0 échec** — incident de lancement transitoire de Chromium, pas une régression de route.
- Aucun fichier de code n'a été modifié par l'audit lui-même ; le présent rapport et `docs/REVUE_BASE_DONNEES_20261223.md` sont les seuls ajouts documentaires. Les conflits de fusion préexistants sur la branche (`public/js/api.js`, `public/js/pages/facture-detail.js`, `server/routes/depenses.js`, `server/routes/professionnel/sales-team.js`) ont été résolus séparément dans le cadre de la synchronisation avec `main`.

## Suivi des correctifs ? 23 d?cembre 2026

- **F-01 corrig? :** `hoteAttendu()` ne retient `X-Forwarded-Host` que si son h?te correspond ? une origine explicitement autoris?e (`ALLOWED_ORIGINS`/`APP_URL`) ; sinon l'h?te de confiance retombe sur `Host`. Le changement est appliqu? au contr?le CSRF HTTP (`server/middleware/auth.js`) et au handshake Socket.IO (`server/realtime.js`), via `server/utils/origin-check.js`. Un `X-Forwarded-Host` tiers ne peut plus valider `https://evil.test`, tandis qu'un proxy l?gitime doit d?clarer son h?te public dans `ALLOWED_ORIGINS`/`APP_URL`. Tests NR : `server/tests/origin-check.test.js`, `server/tests/csrf-cookie-auth.test.js`, `server/tests/realtime-cookie-auth.test.js` (24/24 r?ussis, ESLint cibl? 0 erreur).
