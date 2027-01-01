# Spec: Mode hors ligne SUNUPILOT — offline-navigation — V1

Statut : proposé — en attente de validation humaine.
Module : `offline-navigation` · Dépend de : aucun · Carte : `spec/capability-map.md`.

## Objective

Garantir qu'après une première visite connectée, l'utilisateur peut ouvrir l'application, naviguer
entre les pages internes essentielles et obtenir une page de repli claire lorsque le réseau ou le
serveur manque, sans servir de page d'erreur de proxy ni de version obsolète après un déploiement.

Le module possède le service worker, la liste du shell statique préchargé, les pages internes
préchargées, le repli `offline.html`, le versionnement des caches et la purge des anciens caches.
Il ne met jamais les réponses `/api/` en cache et ne gère pas la file de saisies.

## Tech Stack

- Service worker navigateur natif (`public/sw.js`), Cache Storage API, PWA `public/manifest.json`.
- Script d'enregistrement `public/js/pwa.js`, page de repli `public/offline.html` et
  `public/js/pages/offline.js`, styles `public/css/offline.css`.
- Tests : `node:test` dans `server/tests/pwa-assets.test.js`, service worker exécuté en `vm` avec
  un `fetch` et un Cache Storage simulés.

## Commands

```powershell
cd server
node --test --test-concurrency=1 tests/pwa-assets.test.js
cd ..
node --check public/sw.js
node --check public/js/pwa.js
node --check public/js/pages/offline.js
npx --yes --package=eslint@10.15.0 eslint public/sw.js public/js/pwa.js public/js/pages/offline.js server/tests/pwa-assets.test.js
```

## Project Structure

- `public/sw.js` — `CACHE_NAME`, `PAGES_CACHE`, `KNOWN_CACHES`, `SHELL_FILES`, `PAGES_TO_WARM`,
  installation/activation, stratégies navigation et statiques, repli hors ligne.
- `public/manifest.json` — application installable existante.
- `public/offline.html`, `public/js/pages/offline.js`, `public/js/pages/offline-theme.js`,
  `public/css/offline.css` — page de repli et thème hors ligne.
- `public/js/pwa.js` — enregistrement du service worker et invite d'installation.
- `server/tests/pwa-assets.test.js` — tests du manifeste, du shell, du service worker et du repli.
- Tout nouveau script/style de shell doit être ajouté à `SHELL_FILES` et chargé par les pages
  concernées sans script inline (CSP `style-src`/`script-src`).

## Code Style

Stratégies existantes conservées : shell statique en cache d'abord et rafraîchi en arrière-plan,
navigation réseau d'abord avec repli sur la copie en cache puis `offline.html`. Exemple indicatif
pour l'ajout d'une page métier :

```js
// Toute page interne ajoutée doit exister dans public/ et être testée hors ligne.
const PAGES_TO_WARM = [
  '/dashboard.html',
  '/factures.html',
  '/nouvelle-facture.html',
  '/devis.html',
  '/clients.html',
  '/produits.html',
  '/depenses.html',
  '/facture-detail.html',
  '/parametres.html'
];
```

## Testing Strategy

- **Tests unitaires service worker** en `vm` : installation complète/échouée, activation et purge,
  navigation réseau/cache/redirection/erreur proxy, timeout réseau, ressources statiques,
  non-interception des API, requêtes non GET et autres origines.
- **Tests d'actifs** : présence des fichiers du shell, des scripts/styles référencés par les pages
  HTML, des icônes du manifeste et de `offline.html`.
- **Tests de cohérence** : les noms de caches lus depuis `sw.js` ; chaque modification de
  `SHELL_FILES` ou du HTML préchargé incrémente la version de cache correspondante.
- **Non-régression** : `pwa-assets.test.js` reste vert après adaptation des fixtures qui
  citaient explicitement un ancien nom de cache.

## Boundaries

- **Always** : mettre à jour `CACHE_NAME` (format `sunupilot-shell-vN`) à chaque changement de
  `SHELL_FILES`, et `PAGES_CACHE` si le contenu HTML préchargé change ; conserver la purge des
  anciens caches à l'activation ; tester l'installation complète et les échecs ; vérifier que
  les pages ajoutées existent et sont servies hors ligne.
- **Ask first** : ajouter une page à `PAGES_TO_WARM`, modifier le délai de repli, ajouter un
  cache ou une stratégie de navigation différente, modifier `manifest.json` ou la liste CSP.
- **Never** : mettre en cache `/api/`, les requêtes non GET, les autres origines ou des réponses
  d'authentification/redirection ; passer à l'état actif si le shell incomplet ; supprimer un
  cache inconnu en dehors de l'activation ; modifier les contrats API ou les calculs métier.

## Success Criteria

- **SC-NAV-01 — Shell complet et versionné** : `SHELL_FILES` référence tous les scripts, styles,
  polices/icônes et le repli `offline.html` nécessaires ; un échec d'installation du shell
  n'active pas le nouveau service worker. `CACHE_NAME` est incrémenté et `KNOWN_CACHES` contient
  le cache shell et le cache des pages courants.
- **SC-NAV-02 — Pages internes préchargées** : `PAGES_TO_WARM` contient au minimum
  `/dashboard.html`, `/factures.html`, `/nouvelle-facture.html`, `/devis.html`, `/clients.html`,
  `/produits.html`, `/depenses.html`, `/facture-detail.html` et `/parametres.html`. Un échec de
  préchauffage d'une page métier n'empêche pas l'installation du service worker ; la page reste
  mise en cache à sa première visite en ligne.
- **SC-NAV-03 — Navigation hors ligne fiable** : pour une page déjà en cache, la navigation tente
  le réseau, accepte la réponse fraîche `200` non redirigée et met à jour la copie ; en cas
  d'erreur réseau, de timeout ou de `502/503/504` HTML, la dernière copie valide est servie. Une
  page avec paramètres (`facture-detail.html?id=12`) retombe sur la version de base en cache. Une
  page jamais visitée affiche `offline.html` avec un message clair et un bouton Réessayer.
- **SC-NAV-04 — Jamais de mauvaise copie** : les réponses redirigées (ex. redirection vers la
  connexion), non `basic`, non `200` ou de type JSON d'erreur ne sont jamais enregistrées comme
  page. Le service worker n'intercepte ni `/api/`, ni les méthodes autres que `GET`, ni les
  requêtes d'une autre origine.
- **SC-NAV-05 — Statiques et mises à jour** : un fichier statique connu ou sous `/css/`, `/js/`,
  `/images/` est servi immédiatement depuis le cache et rafraîchi en arrière-plan ; l'activation
  purge les caches hors `KNOWN_CACHES` puis prend le contrôle des clients. Une nouvelle version
  publie le nouveau shell et les pages mises à jour sans rester bloquée sur l'ancien cache.
- **SC-NAV-06 — Repli imprimable/propre** : `offline.html` s'affiche correctement en mobile
  (viewport dynamique, safe areas), sans zoom désactivé, avec focus visible, contraste lisible et
  le thème clair/sombre existant ; le bandeau hors ligne n'apparaît jamais à l'impression.
- **SC-NAV-07 — Manifeste et Capacitor** : le manifeste reste installable (icônes locales
  existantes, `start_url`, `scope`, `display`) et le chargement dans l'enveloppe Capacitor ne
  bloque pas le démarrage de la page si l'enregistrement du service worker échoue.

## Out of Scope (Deferred)

- Mise en cache du HTML ou des assets des pages publiques non métier (accueil, tarifs,
  inscription, portail client, vérification) dans `PAGES_TO_WARM`.
- Synchronisation en arrière-plan via Background Sync ou Periodic Sync.
- Stratégies de cache par route API dans le service worker (les données restent dans
  `offline-storage`).
- Mise à jour automatique forcée sans accord de l'utilisateur sur une page en cours de saisie.

## Open Questions

1. `/parametres.html` doit-il rester dans `PAGES_TO_WARM` même si certains de ses panneaux
   appellent des API non préchargées, afin que le diagnostic hors ligne soit toujours accessible ?
   (Proposé : oui, avec un panneau diagnostic autonome.)
2. Faut-il conserver le délai de navigation actuel (6 s) ou le réduire à 3 s pour les pages déjà
   en cache ? (Proposé : conserver 6 s en V1 ; la bascule rapide des données est traitée par
   `offline-resilience`.)
