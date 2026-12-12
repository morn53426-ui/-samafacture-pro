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