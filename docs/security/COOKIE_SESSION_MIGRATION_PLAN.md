# Plan de migration progressive vers les sessions cookie HttpOnly

**État vérifié sur `main` :** `0fb59c7b625e7705c0fcd19783e6071f1336f321`  
**Date de vérification :** 12 décembre 2026  
**Statut :** plan de préparation ; aucune migration applicative incluse dans ce document.

## 1. Objectif

Réduire l'exposition des jetons de session dans le navigateur web en faisant du cookie HttpOnly la méthode d'authentification du web, tout en conservant une méthode Bearer adaptée à l'application native Capacitor et aux intégrations explicitement prévues.

La migration doit être progressive, testable et réversible. Elle ne doit ni invalider les sessions sans préavis, ni casser les flux hors ligne, les exports, les téléchargements, les groupes multi-sociétés ou les événements temps réel.

## 2. État technique constaté

### Backend

- `server/routes/auth.js` pose un cookie de session lors de l'inscription email, de la connexion email et de la connexion Google. Les réponses JSON contiennent aussi le JWT dans le champ `token`.
- Les réponses d'authentification posent `Cache-Control: no-store` dans le middleware de réponse de `server/app.js`.
- `server/utils/session-cookie.js` configure `HttpOnly`, `SameSite=Lax`, `Path=/`, et `Secure` en production. Le cookie de production utilise le préfixe `__Host-sf_token`; le nom `sf_token` reste utilisé en développement.
- `server/middleware/auth.js` donne la priorité à `Authorization: Bearer`; le cookie est un repli lorsque le Bearer est absent. Les requêtes mutantes authentifiées par cookie seul doivent fournir `X-Requested-With: SamaFacturePro`.
- Le middleware de limitation API de `server/app.js` calcule actuellement la clé utilisateur à partir du Bearer vérifié ; en l'absence de Bearer, il retombe sur l'adresse IP.
- Le middleware CORS applique une liste d'origines en production, mais n'active pas `credentials: true`. Le web servi sous la même origine utilise le chemin API relatif ; Capacitor peut utiliser `SAMAFACTURE_API_URL`.

### Frontend web et PWA

- `public/js/api.js` lit et écrit `sf_token` dans `localStorage`, puis envoie le Bearer dans `Api.request()`.
- `Api.currentUser()` lit également le profil local `sf_user`. Plusieurs pages utilisent `Api.token()` comme contrôle synchrone d'accès ou de redirection.
- La file hors ligne (`Offline.runSync()`) exige un jeton et rejoue les mutations avec un en-tête Bearer.
- Des pages font des appels `fetch()` directs avec `Api.token()`, notamment les exports Excel et les téléchargements de PDF / documents. Elles doivent toutes utiliser une stratégie d'authentification centralisée avant le basculement web.
- `public/js/sidebar.js` passe le jeton dans `io({ auth: { token, companyOwner } })`.

### Temps réel

- `server/realtime.js` exige actuellement `socket.handshake.auth.token`, vérifie le JWT et son état de révocation, puis résout le tenant sélectionné.
- Une bascule des requêtes HTTP sans migration Socket.IO laisserait le temps réel dépendant du Bearer et donc du jeton local.

### Tests présents

- `server/tests/csrf-cookie-auth.test.js` couvre le Bearer, le repli cookie, le refus 403 d'une mutation cookie sans en-tête anti-CSRF et l'acceptation avec l'en-tête attendu.
- `server/tests/auth.test.js` vérifie notamment la pose du cookie HttpOnly et les flux de révocation Bearer.
- Ces tests existants sont des points de départ ; ils ne prouvent pas à eux seuls que toutes les pages et tous les clients sont compatibles cookie-only.

## 3. Risques de régression à maîtriser

1. **Détection de session côté page :** `requireAuthPage()`, les redirections de connexion et plusieurs pages supposent que le JWT est lisible dans `localStorage`. Un cookie HttpOnly ne peut pas être lu par JavaScript.
2. **Appels non centralisés :** un appel `fetch()` direct qui ajoute un Bearer pourrait continuer à utiliser le jeton local après la migration du client API principal.
3. **Mobile Capacitor :** le contenu natif utilise une origine locale et une API distante ; le fonctionnement actuel s'appuie sur le Bearer et ne doit pas être remplacé implicitement par les cookies du navigateur.
4. **File hors ligne :** la synchronisation des mutations doit rester possible après reconnexion et préserver les clés d'idempotence, le cloisonnement utilisateur / société et l'ordre de rejeu.
5. **Socket.IO :** la reconnexion, la révocation et la validation de l'espace société doivent rester protégées pour les sessions web et natives.
6. **Limitation de débit :** la voie cookie ne doit pas faire partager involontairement un quota IP à plusieurs utilisateurs authentifiés derrière le même réseau.
7. **Exports et téléchargements :** PDF, Excel et documents doivent continuer à télécharger des fichiers binaires sans exposer un jeton à des URL ou à des journaux.
8. **Déconnexion et révocation :** vider l'état local et supprimer le cookie ne doit pas laisser une session serveur active lorsqu'une révocation est attendue.

## 4. Séquence de mise en œuvre recommandée

### Phase A — Inventaire et centralisation, sans changer le comportement

- Inventorier tous les usages de `Api.token()`, `localStorage.getItem('sf_token')`, les en-têtes Bearer manuels et les appels `fetch()` authentifiés.
- Introduire une interface d'authentification centralisée qui distingue explicitement le client web / PWA du client natif, sans se baser uniquement sur le User-Agent.
- Faire passer les téléchargements, exports, la file hors ligne et les redirections de page par cette interface.
- Conserver le comportement Bearer existant pour tous les clients tant que la migration web n'est pas activée.
- Ajouter des tests de compatibilité avant tout changement de stockage.

**Critère de sortie :** aucune route ou page métier n'est oubliée dans l'inventaire ; tests Bearer web historique et Capacitor réussis.

### Phase B — Activer le cookie pour le web / PWA

- Utiliser le cookie HttpOnly déjà posé par le backend pour l'authentification web same-origin.
- Envoyer les requêtes avec les credentials same-origin et conserver l'en-tête anti-CSRF sur chaque mutation cookie.
- Hydrater l'état utilisateur depuis une route serveur protégée, au lieu de considérer la présence du JWT local comme preuve de session.
- Éviter de persister un JWT dans `localStorage` pour le client web. Définir séparément le contrat de réponse d'authentification web et celui du client natif ; ne pas masquer le token à un client par une simple heuristique User-Agent.
- Conserver le stockage Bearer pour Capacitor tant que les tests natifs n'ont pas validé une autre stratégie.

**Critère de sortie :** dans un navigateur web, aucun JWT de session n'est écrit dans `localStorage` ou envoyé dans un en-tête Bearer ; les pages et mutations continuent de fonctionner au moyen du cookie.

### Phase C — Temps réel, hors ligne et médias

- Définir une méthode d'authentification Socket.IO adaptée au web, avec validation d'origine stricte et vérification de la session serveur ; conserver le Bearer pour Capacitor.
- Migrer les appels directs de téléchargement / export vers le client centralisé.
- Faire authentifier la synchronisation hors ligne par la stratégie du client courant, sans changer les clés d'idempotence, la portée tenant ni l'ordre de rejeu.
- Tester reconnexion Socket.IO, changement de société, révocation de compte, coupure réseau, rejeu et téléchargements de fichiers.

**Critère de sortie :** web cookie et mobile Bearer passent la même suite de scénarios fonctionnels et de cloisonnement.

### Phase D — Durcissement et retrait contrôlé de l'ancien chemin web

- Vérifier les journaux applicatifs, métriques de refus 401 / 403 et erreurs CSRF en préproduction.
- Effectuer une période de compatibilité avec possibilité de retour arrière documentée.
- Retirer le chemin Bearer du web uniquement après preuve que les usages directs et indirects ont été migrés.
- Garder le contrat Bearer documenté pour les clients natifs et intégrations qui en ont réellement besoin.
- Traiter la CSP `unsafe-inline` dans un chantier séparé : la migration des cookies ne supprime pas le risque XSS ni les scripts inline.

**Critère de sortie :** aucun usage web légitime ne dépend du Bearer local ; les tests de sécurité, de non-régression et la recette préproduction sont archivés.

## 5. Matrice minimale de non-régression

| Scénario | Web / PWA cookie | Capacitor Bearer |
|---|---|---|
| Inscription et connexion | Cookie posé ; aucun JWT stocké localement | JWT retourné et stocké selon le contrat natif existant |
| Lecture d'une route protégée | Cookie valide accepté | Bearer valide accepté |
| Mutation protégée | Cookie + en-tête anti-CSRF acceptés ; sans en-tête refusée | Bearer accepté selon le contrat existant |
| Session expirée ou révoquée | 401 ; état utilisateur nettoyé ; reconnexion requise | 401 ; jeton natif rejeté |
| Déconnexion | Cookie supprimé et révocation serveur vérifiée | Session / jeton révoqué et état local nettoyé |
| Export Excel et téléchargement PDF | Cookie transmis et fichier récupéré | Bearer transmis et fichier récupéré |
| File hors ligne | Rejeu cookie après reconnexion et idempotence conservée | Rejeu Bearer après reconnexion |
| Temps réel Socket.IO | Session web vérifiée et tenant autorisé | Bearer vérifié et tenant autorisé |
| Société sélectionnée | Isolation tenant identique | Isolation tenant identique |
| Plusieurs utilisateurs même IP | Quota attribué à l'identité authentifiée | Quota attribué à l'identité authentifiée |

## 6. Garde-fous de livraison

- Aucun changement direct sur `main` ; chaque phase sur une branche dédiée et PR descriptive.
- Aucun retrait forcé des jetons existants, aucune révocation massive et aucune modification de comptes utilisateurs dans le cadre de la migration.
- Aucun test n'est déclaré réussi sans résultat CI sur le SHA exact de la PR.
- Aucun vrai paiement ne doit être déclenché pour tester l'authentification.
- Aucune suppression de branche, de données, de volume ou de sauvegarde.
- Les étapes qui exigent l'environnement de production ou les certificats / identifiants d'exploitation restent des validations opérateur, pas des tests simulés présentés comme une preuve réelle.

## 7. Décision de départ

Le code actuel ne permet pas de passer directement en cookie-only sans traiter les dépendances frontend, Capacitor, Socket.IO, la file hors ligne, les téléchargements et la limitation de débit. La première livraison doit donc être la **Phase A (centralisation et couverture de tests)**, sans changement du comportement d'authentification.

## 8. Inventaire des points d'entrée vérifiés sur main

Inventaire statique effectué sur le SHA `0fb59c7b625e7705c0fcd19783e6071f1336f321`. Les numéros indiqués sont ceux de ce SHA ; ils devront être recalculés si les fichiers bougent.

### Stockage et transport du jeton

| Fichier / lignes | Usage observé | Traitement requis |
|---|---|---|
| `public/js/api.js:578-586` | `Api.token()` lit `sf_token`, `Api.setSession()` écrit le JWT et `Api.clearSession()` l'efface. | Séparer l'état d'authentification web de l'état local ; ne pas confondre cache du profil et preuve de session. |
| `public/js/api.js:614-620` | `Api.request()` ajoute systématiquement `Authorization: Bearer` et l'en-tête anti-CSRF. | Introduire une stratégie par type de client ; conserver le header pour Capacitor. |
| `public/js/api.js:330-359` | La synchronisation hors ligne exige `Api.token()` et rejoue les opérations avec Bearer + clé d'idempotence. | Préserver l'ordre, les clés, le scope de société et le traitement 401/409 pendant la migration. |
| `public/js/api.js:718-720` | `requireAuthPage()` traite la présence du JWT local comme preuve synchrone de session. | Remplacer le garde local par un état d'initialisation/hydratation serveur pour le web. |
| `public/js/api.js:593-596` | La déconnexion envoie un Bearer à `/auth/logout` après capture du token puis efface le stockage local. | Assurer cookie + révocation serveur, sans dépendre d'un JWT lisible dans le navigateur web. |
| `public/js/sidebar.js:503-517` | Socket.IO reçoit `Api.token()` dans `auth.token` et le propriétaire sélectionné. | Ajouter une authentification Socket.IO web indépendante du JWT local ; maintenir la voie native. |
| `server/middleware/auth.js:20-43` | Le Bearer est prioritaire ; le cookie est un repli. Les mutations cookie exigent `X-Requested-With: SamaFacturePro`. | Préserver la priorité legacy pendant le rollout ; couvrir explicitement la voie cookie. |
| `server/app.js:273-283` | Le rate limiter calcule `user:id` à partir du Bearer uniquement, puis retombe sur l'IP. | Faire reconnaître une session cookie validée sans accepter un identifiant non vérifié. |
| `server/realtime.js:90-101` | Le middleware Socket.IO exige `handshake.auth.token`, vérifie JWT, révocation et tenant. | Ne pas basculer avant d'avoir validé un mécanisme cookie/websocket équivalent et l'isolation tenant. |

### Appels directs qui contournent Api.request()

| Fichier / lignes | Usage observé | Traitement requis |
|---|---|---|
| `public/rapports.html:212-213` | Export Excel par `fetch()` manuel avec Bearer. | Centraliser le transport et gérer le téléchargement binaire avec cookie côté web. |
| `public/facture-detail.html:128-129` | Téléchargement PDF par `fetch()` manuel avec Bearer. | Centraliser le transport binaire ; vérifier les flux de PDF côté web et Capacitor. |
| `public/professionnel.html:504-510` | Export CSV/PDF du registre d'audit avec Bearer et scope de société. | Garder le contrôle permission + scope société et passer par le transport commun. |
| `public/professionnel.html:752-755` | Téléchargement de document professionnel avec Bearer et scope de société. | Migrer sans perdre `X-SF-Company-Owner` ni le téléchargement Blob. |

### Redirections et pages qui dépendent de Api.token()

| Fichier / lignes | Usage observé | Risque si le JWT web disparaît de localStorage |
|---|---|---|
| `public/login.html:67`, `public/register.html:87`, `public/index.html:164` | Redirection immédiate si `Api.token()` est vrai. | Le navigateur cookie-auth pourrait afficher un formulaire de connexion à tort sans hydratation asynchrone. |
| `public/invitation.html:115` | Décide si l'espace invitation affiche le contenu d'un compte connecté. | Basculer cette décision sur la session serveur tout en conservant séparément les jetons d'invitation en sessionStorage. |
| `public/parametres.html:1267` | Efface la session locale lorsqu'aucun profil utilisateur local n'est présent mais qu'un token existe. | Revoir le cas du profil non hydraté pour éviter une déconnexion prématurée. |
| `public/abonnement-retour.html:77` | Réutilise le token courant avec `Api.setSession()` après relecture du profil. | Séparer la mise à jour du profil de la création d'une session Bearer. |

### Jetons techniques à ne pas confondre avec une session de navigateur

- `server/utils/pdf.js:124` injecte un jeton temporaire signé (durée courte) dans le contexte Chromium isolé de Puppeteer via `localStorage`, afin que la page de facture appelle son API pendant le rendu PDF. Ce contexte n'est pas le stockage persistant du navigateur utilisateur ; il doit être conservé ou remplacé par une authentification interne dédiée au rendu PDF.
- `public/invitation.html` utilise des jetons d'invitation et de vérification dans `sessionStorage`. Ils ont une finalité et une durée différentes ; ne pas les supprimer lors du retrait du JWT de session.
- `public/portail-client.html` envoie un jeton dédié au portail dans `X-SF-Portal-Token`. Ce mécanisme est public/limité et hors migration de la session utilisateur.
- Les scripts `load/k6-*.js`, le smoke test de staging, les tests backend et les connecteurs d'API publics utilisent Bearer pour des clients non navigateur. Ils ne doivent pas être convertis automatiquement vers des cookies web.

### Portée connue de l'inventaire

Les usages du frontend applicatif principal trouvés par recherche de code sont centralisés dans les fichiers ci-dessus. Les autres occurrences de `Authorization: Bearer` observées concernent des scénarios de charge, des scripts de recette, des tests, l'API publique ou l'appel sortant de la passerelle Wave — pas l'authentification de navigation du client web. Cet inventaire statique est une base de travail ; il doit être complété par des tests d'intégration qui prouvent qu'aucun appel utilisateur ne dépend encore du Bearer local avant le retrait du mécanisme.


## Addendum — réévaluation sur main du 14 décembre 2026

**SHA main vérifié :** `4808a5df444524750d23e612eed58810c87f9a29`.

Ce plan initial a été rédigé sur `0fb59c7b625e7705c0fcd19783e6071f1336f321`. La branche de cette PR est désormais en retard de 10 commits sur `main` ; les numéros de lignes et l'inventaire ci-dessus ne doivent donc pas être utilisés comme référence opérationnelle sans nouvelle vérification.

### État confirmé sur le main courant

- Les connexions email, l'inscription et la connexion Google continuent de poser un cookie de session HttpOnly et de renvoyer également `token` dans le JSON.
- En production, le cookie utilise le préfixe `__Host-sf_token`, `Secure`, `HttpOnly`, `SameSite=Lax` et `Path=/`; le helper efface aussi l'ancien nom `sf_token`.
- `server/middleware/auth.js` donne toujours priorité au Bearer ; le cookie est un repli. Les mutations authentifiées par cookie restent soumises au contrôle anti-CSRF `X-Requested-With: SamaFacturePro`.
- Le rate limiter API vérifie actuellement l'identité à partir du Bearer ; en l'absence de Bearer valide, il retombe sur l'adresse IP. La phase de migration devra traiter ce point avant de rendre le cookie principal.
- Le client web `public/js/api.js` conserve toujours son architecture historique localStorage/Bearer. La centralisation des téléchargements est proposée dans la PR #379, encore ouverte en brouillon et fondée sur un ancien SHA ; elle n'est pas considérée comme intégrée.
- Le mécanisme Socket.IO et la file hors ligne doivent rester explicitement dans le périmètre de non-régression. Aucune preuve n'autorise une bascule cookie-only à ce stade.

### Décision de séquencement

1. Ne pas activer le cookie-only et ne pas retirer le champ JSON `token`.
2. Reprendre l'inventaire sur le SHA courant avant d'utiliser les numéros de lignes de ce document.
3. Traiter et valider les transports binaires / téléchargements via une PR dédiée, après réconciliation de #379 avec le main courant.
4. Ajouter les tests de contrat web-cookie et Capacitor-Bearer, puis tester séparément la limitation de débit, le CSRF, Socket.IO, le rejeu hors ligne, la révocation et les changements de société.
5. Garder chaque phase réversible et sur une branche dédiée ; aucune révocation massive ni invalidation de sessions.

**Statut :** plan documentaire uniquement. Cet addendum ne modifie aucun comportement d'authentification, aucune session, aucun compte ni aucune donnée.

## Addendum — livraison du durcissement préproduction (20 décembre 2026)

**Branche :** `fix/sunupilot-preproduction-hardening-20261220`
**Base :** `origin/main` @ `f227a754863a88ffe76dd645886c7c1b3d29b5ff`
**Commit :** `53157c2a` (authentification cookie HttpOnly + CSP sans script inline), complété par `3cea32b4` et `99b5b688` (adaptation des tests UI et de la recette visuelle)
**Statut :** migration livrée en code et testée localement ; **non déployée**, **non fusionnée**, PR brouillon uniquement. Aucune session existante n'a été invalidée et aucune donnée de production n'a été touchée.

### Phases livrées

- **Phase A (déjà sur `main`)** : centralisation des en-têtes d'authentification (`Api.authHeaders()`, appels directs et téléchargements centralisés) et reconnaissance de l'identité cookie par le limiteur de débit.
- **Phase B (livrée dans `53157c2a`)** : le frontend web same-origin envoie `X-SF-Client: web` ; le serveur omet le JWT du JSON d'authentification et la session repose uniquement sur le cookie HttpOnly. `public/js/api.js` ne lit plus, n'écrit plus et n'envoie plus de Bearer en mode web ; les redirections et vérifications de session passent par `/api/auth/me` (avec repli cache hors ligne). Les clients natifs Capacitor, API et rendu PDF interne conservent le contrat Bearer.
- **Phase C (livrée dans `53157c2a`)** : Socket.IO accepte le cookie de session en repli du Bearer explicite, avec `Origin` obligatoire et validée (même hôte ou `ALLOWED_ORIGINS`) ; la file hors ligne et les téléchargements utilisent la stratégie d'authentification centralisée (`credentials: 'same-origin'`, en-tête anti-CSRF) ; les clés d'idempotence, le tenant et l'ordre de rejeu sont inchangés.
- **Phase D (livrée dans `53157c2a`, partiellement)** : le navigateur web n'utilise plus le chemin Bearer local ; le Bearer reste documenté et supporté pour Capacitor et les intégrations API. La CSP `'unsafe-inline'` a été traitée dans le même commit : scripts de page externalisés dans `public/js/pages/`, gestionnaires inline remplacés par `data-sf-*` + `public/js/ui-actions.js`, `script-src` sans `'unsafe-inline'`, `script-src-attr 'none'`. `style-src 'unsafe-inline'` reste nécessaire.

### Durcissements complémentaires

- Contrôle d'origine sur les mutations authentifiées par cookie (`origineAutoriseePourCookie`).
- Déconnexion : le cookie n'est effacé que si la requête n'est pas cookie-only ou si CSRF + origine sont valides ; la révocation `users.token_version` et l'événement d'audit restent atomiques.
- Tests de non-régression ajoutés : `auth-cookie-web.test.js` (5 tests, base MySQL de test), `realtime-cookie-auth.test.js`, `csp-no-inline.test.js` (6 tests), mises à jour de `csrf-cookie-auth.test.js`, `offline-mode.test.js`, `frontend-auth-centralisation.test.js`, `security-headers.test.js` et des tests UI statiques.

### Limites et validations restantes

- Aucun essai dans un vrai navigateur, ni sur Safari iOS/Chrome Android réel : la recette de `docs/guides/RECETTE_PREPRODUCTION.md` reste obligatoire (console CSP, Google Identity, CDN, Socket.IO cookie, service worker `v14`, proxy inverse conservant `Host`/`X-Forwarded-Host`).
- Les tests locaux utilisent MySQL WAMP sous Windows ; la CI GitHub Actions sur le SHA exact de la PR reste à confirmer.
- `style-src 'unsafe-inline'`, les origines CDN externes et l'absence de nonce/`report-uri` restent des limites CSP documentées.
- Le jeton natif Capacitor reste dans `localStorage` (hors périmètre de cette migration web).
- Rollback : annuler les commits dans l'ordre inverse (`git revert 99b5b688`, `git revert 3cea32b4`, puis `git revert 53157c2a`), sans migration de base ni invalidation de session.
