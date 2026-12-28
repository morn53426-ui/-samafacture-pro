# Sécurité et authentification — état après durcissement préproduction

**Branche :** `fix/sunupilot-preproduction-hardening-20261220`  
**Base :** `origin/main` @ `f227a754863a88ffe76dd645886c7c1b3d29b5ff`  
**Commits de durcissement :** `3fab25f7` et `59555a68` (heartbeat worker PDF), `53157c2a` (cookie HttpOnly web + CSP sans script inline), `3cea32b4` et `99b5b688` (adaptation des tests UI et de la recette visuelle)  
**Date :** 20 décembre 2026

> Ce document décrit le contrat d'authentification effectivement implémenté et testé localement. Il ne remplace pas la recette navigateur/staging décrite dans `docs/guides/RECETTE_PREPRODUCTION.md`. Aucun déploiement, aucune fusion et aucun paiement réel n'ont été effectués.

## 1. Contrat d'authentification

### 1.1 Navigateur web same-origin (mode par défaut)

- Le frontend web envoie l'en-tête `X-SF-Client: web` sur ses appels d'authentification et ses appels API.
- Le serveur pose toujours le cookie de session HttpOnly (`__Host-sf_token` en production, `sf_token` en développement ; `HttpOnly`, `SameSite=Lax`, `Secure` en production, `Path=/`) et **omet le champ `token`** de la réponse JSON (`/api/auth/register`, `/api/auth/login`, `/api/auth/google`).
- `public/js/api.js` ne lit, n'écrit et n'envoie plus de JWT en mode web same-origin :
  - `clientUtiliseBearer()` retourne `false` ;
  - les requêtes utilisent `credentials: 'same-origin'` et `X-Requested-With: SamaFacturePro` ;
  - `Api.setSession()` purge tout `sf_token` résiduel de `localStorage` ;
  - `Api.token()` retourne `null` (le cookie HttpOnly est illisible par JavaScript) ;
  - `requireAuthPage()` et les redirections de connexion s'appuient sur `GET /api/auth/me` (`Api.hasSession()`), avec repli sur le cache local hors ligne ;
  - la déconnexion appelle `POST /api/auth/logout`, attend la révocation serveur puis vide l'état local et redirige vers `login.html`.
- Les téléchargements, exports, PDF, documents et la file hors ligne passent par la stratégie centralisée (`Api.authHeaders()`, `Api.request()`, `Offline.runSync()`) et n'ajoutent plus de Bearer en mode web.

### 1.2 Application native Capacitor, intégrations API et rendu PDF interne

Le contrat Bearer existant est conservé sans changement pour :

- l'application native Capacitor (`window.Capacitor` natif ou `window.SAMAFACTURE_NATIVE_APP === true`) ;
- une API servie sur une autre origine (`window.SAMAFACTURE_API_URL` cross-origin) ;
- le rendu PDF interne de `server/utils/pdf.js` (`window.SAMAFACTURE_INTERNAL_RENDER === true`, contexte Chromium isolé et éphémère).

Dans ces modes, `clientUtiliseBearer()` retourne `true`, les réponses d'authentification contiennent `token`, et `Authorization: Bearer` reste prioritaire côté serveur. Un client API sans en-tête `X-SF-Client` ou avec `X-SF-Client: native` reçoit donc toujours le jeton, ce qui préserve les intégrations existantes.

## 2. Mesures serveur associées

- **Priorité d'authentification** (`server/middleware/auth.js`) : `Authorization: Bearer` reste prioritaire ; le cookie de session est utilisé en repli quand aucun Bearer n'est fourni.
- **Protection CSRF** : toute méthode sensible (`POST`, `PUT`, `PATCH`, `DELETE`) authentifiée par cookie exige `X-Requested-With: SamaFacturePro` **et** une origine autorisée lorsque l'en-tête `Origin` est présent (même hôte que `Host`/`X-Forwarded-Host`, ou origine listée dans `ALLOWED_ORIGINS`).
- **Déconnexion** (`server/routes/auth.js`) : la révocation (`users.token_version` incrémenté) et l'événement d'audit sont atomiques. Le cookie n'est effacé que si la requête n'est pas authentifiée par cookie ou si l'en-tête CSRF et l'origine sont valides : un `POST` intersite refusé en 403 ne peut pas déconnecter l'utilisateur.
- **Socket.IO** (`server/realtime.js`) : le handshake accepte soit un jeton explicite `auth.token` (natif/API), soit le cookie de session HttpOnly pour le web. Dans ce second cas, l'en-tête `Origin` est obligatoire et doit correspondre à l'hôte de la requête ou à une origine de `ALLOWED_ORIGINS` (protection CSWSH). La révocation de session et la résolution du tenant restent vérifiées.
- **Limitation de débit** : la reconnaissance de l'identité à partir du cookie (préparée sur `main`) reste active et n'a pas été affaiblie.

## 3. Content-Security-Policy (CSP)

`server/middleware/security-headers.js` envoie désormais :

- `script-src 'self' https://accounts.google.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net` — **sans `'unsafe-inline'`** ;
- `script-src-attr 'none'` — les attributs `onclick`, `onchange`, etc. sont interdits par le navigateur ;
- `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com` — `'unsafe-inline'` reste nécessaire pour les styles inline existants ;
- les autres directives (`default-src`, `img-src`, `font-src`, `connect-src`, `frame-src`, `object-src`, `base-uri`, `form-action`, `frame-ancestors`) sont inchangées.

Mise en œuvre :

- tous les scripts exécutables des pages ont été externalisés dans `public/js/pages/*.js` (40 fichiers) ;
- les gestionnaires d'événements inline ont été remplacés par des attributs déclaratifs `data-sf-click`, `data-sf-change`, `data-sf-input`, `data-sf-submit`, `data-sf-keydown` (avec `data-sf-args` JSON) traités par `public/js/ui-actions.js` ;
- `ui-actions.js` résout uniquement des fonctions globales existantes (aucune chaîne évaluée, pas d'`eval` ni de `new Function`) et échappe les arguments générés par les helpers `sfClick`/`sfChange`/etc. ;
- `public/sw.js` passe en version `v14` et précharge `ui-actions.js` ainsi que tous les scripts de page ;
- les seuls blocs `<script>` inline tolérés sont les données non exécutées `application/ld+json`.

## 4. Tests de non-régression

| Test | Objet | Résultat |
|---|---|---|
| `server/tests/auth-cookie-web.test.js` | Contrat HTTP réel web/natif sur base MySQL de test : cookie HttpOnly, absence de `token` pour `X-SF-Client: web`, présence pour natif/absence d'en-tête, CSRF/origine, déconnexion et révocation | 5 réussis |
| `server/tests/frontend-auth-centralisation.test.js` | Absence de lecture/écriture directe du JWT dans les pages, stratégie centralisée, détection web/natif, scripts de page externalisés | 8 réussis |
| `server/tests/csrf-cookie-auth.test.js` | Bearer prioritaire, repli cookie, refus 403 sans en-tête CSRF, origine refusée, acceptation avec en-tête et origine valides | 12 réussis |
| `server/tests/realtime-cookie-auth.test.js` | Handshake Socket.IO par cookie avec contrôle d'origine, rejet sans origine ou origine tierce, priorité du Bearer | 6 réussis |
| `server/tests/offline-mode.test.js` | File hors ligne, idempotence, en-têtes d'authentification et rejeu web/natif | 36 réussis |
| `server/tests/security-headers.test.js` | CSP sans `'unsafe-inline'` dans `script-src`, `script-src-attr 'none'`, `style-src` conservé, autres en-têtes | 4 réussis |
| `server/tests/csp-no-inline.test.js` | Aucun script inline exécutable ni attribut `on*`, aucun gestionnaire généré en JS, ordre de chargement de `ui-actions.js`, résolution des actions, préchargement service worker, absence d'`eval` et échappement des arguments | 6 réussis |

La suite complète et les résultats détaillés figurent dans `docs/AUDIT_COMPLEMENTAIRE.md` (section Résultats d'exécution).

## 5. Limites et validations restant à effectuer

- **Aucun test dans un vrai navigateur** n'a été exécuté dans cet environnement : il faut vérifier en staging que la CSP ne bloque aucune ressource légitime (Google Identity, Chart.js via CDN, Socket.IO), que le service worker se met à jour vers `v14`, et que les parcours connexion/déconnexion/inscription/mot de passe oublié/invitation fonctionnent.
- **Safari iOS et Chrome Android** réels : non testés.
- **Proxy inverse** : le contrôle d'origine utilise `Host` ou `X-Forwarded-Host` ; vérifier que Nginx/Caddy conservent l'hôte public afin que les mutations web et Socket.IO par cookie ne soient pas refusés en 403.
- **CSP** : `style-src 'unsafe-inline'` reste en place ; aucun nonce ni `report-uri` n'est configuré ; les origines CDN externes restent autorisées.
- **Le jeton natif** reste stocké dans `localStorage` côté Capacitor : c'est le contrat assumé pour ce client, à traiter séparément si le stockage sécurisé natif devient disponible.
- Les tests automatisés ne remplacent pas la recette manuelle de `docs/guides/RECETTE_PREPRODUCTION.md` ni les validations externes listées dans `docs/AUDIT_COMPLEMENTAIRE.md`.

## 6. Rollback

Le retour arrière se fait sans toucher à `main`, aux données ni aux sessions existantes, en annulant les commits de la branche dans l'ordre inverse : `git revert 99b5b688`, `git revert 3cea32b4`, puis `git revert 53157c2a`, puis, si nécessaire, `git revert 59555a68` et `git revert 3fab25f7`. Aucune migration de base n'est impliquée par ces commits.
