# Spec: Mode hors ligne SUNUPILOT — offline-resilience — V1

Statut : proposé — en attente de validation humaine.
Module : `offline-resilience` · Dépend de : `offline-storage`, `offline-writes` · Carte :
`spec/capability-map.md`.

## Objective

Rendre la bascule vers le mode hors ligne rapide et réversible : détecter sans délai l'absence
de réseau, borner l'attente lorsqu'un serveur ne répond pas, servir immédiatement la dernière
copie connue pendant une panne, puis reprendre automatiquement la synchronisation et le trafic
normal dès que le serveur redevient joignable. Aucune erreur serveur réelle ne doit être masquée
par le cache et aucune boucle de requêtes ne doit saturer le réseau ou la batterie.

Le module possède les délais, le disque d'échec (cooldown/backoff), la sonde de reprise à vol
unique, la machine d'état observable, les événements et l'ordonnancement de la synchronisation.
Il ne modifie ni les règles de file de `offline-writes`, ni le schéma de `offline-storage`, ni
les contrats API.

## Tech Stack

- Navigateur : `navigator.onLine`, événements `online`/`offline`, `visibilitychange`,
  `AbortController`, `setTimeout`/`setInterval`, `navigator.locks` si présent.
- Application : `public/js/api.js` (`Offline.state`, `fetchWithTimeout`, `markReachable`,
  `noteStale`, `sync`, `scheduleRetry`, bandeau `.offline-bar`).
- Tests : Node.js 22+ (`node:test`), harnais `vm` existant, horloge et minuteurs simulés,
  `fetch` programmable, verrou `navigator.locks` simulé ou absent.

## Commands

```powershell
cd server
node --test --test-concurrency=1 tests/offline-mode.test.js tests/offline-resilience.test.js tests/offline-storage.test.js tests/offline-writes.test.js
cd ..
node --check public/js/api.js
npx --yes --package=eslint@10.15.0 eslint public/js/api.js server/tests/offline-resilience.test.js
```

La vérification finale exécute `cd server; npm test` et liste séparément les échecs préexistants
hors périmètre (`account-export.test.js`, `currency-lock-concurrency.test.js`).

## Project Structure

- `public/js/api.js` — constantes de délais/backoff, sonde de reprise, `markReachable`,
  `noteStale`, machine d'état, événements, `sync`/`scheduleRetry`, branchements d'événements
  navigateur.
- `public/js/pages/offline.js`, `public/js/pwa.js` — aucune logique de reprise dupliquée ;
  éventuellement écoute des événements pour rafraîchir l'affichage.
- `server/tests/offline-resilience.test.js` — nouveaux tests de délais, disque d'échec, cache
  immédiat, sonde unique, reprise, événements, verrou et absence de requêtes en boucle.
- `server/tests/offline-mode.test.js` — tests existants de repli 502/503/504, erreurs JSON non
  masquées et synchronisation à préserver.

## Code Style

Rester dans l'IIFE `Offline` avec des constantes nommées et des fonctions pures pour les
transitions d'état ; commenter chaque invariant de sécurité (ne jamais masquer une erreur
applicative, ne jamais mettre en file une action non autorisée). Exemple indicatif :

```js
const ONLINE_READ_TIMEOUT_MS = 5000;
const DEGRADED_READ_TIMEOUT_MS = 2500;
const UNREACHABLE_BACKOFF_MS = 10000;
const UNREACHABLE_BACKOFF_MAX_MS = 60000;

// Un serveur qui répond en JSON est joignable, même s'il renvoie une erreur métier :
// l'erreur doit alors remonter et le cache ne doit pas la remplacer.
function isReachableResponse(res) {
  const type = (res.headers && res.headers.get('content-type')) || '';
  return type.includes('application/json') || ![502, 503, 504].includes(res.status);
}
```

## Testing Strategy

- **Tests unitaires avec horloge simulée** : progression exacte du timeout 5 s → repli,
  `navigator.onLine === false` sans appel réseau, cooldown 10 s puis 20/40/60 s, réinitialisation
  complète après réponse valide.
- **Tests d'intégration `Api.request`/`Offline.sync`** : lecture en cache immédiate pendant le
  cooldown (sans attendre le fetch), revalidation en arrière-plan unique, reprise sur `online`
  et au retour de visibilité, synchronisation en attente déclenchée une seule fois.
- **Tests d'erreurs** : 503 JSON de l'application reste une erreur visible ; 502/503/504 non JSON
  déclenche le repli ; 401 arrête la synchronisation et exige l'authentification sans effacer la
  file ; `IDEMPOTENCY_EN_COURS` reste en attente sans boucle serrée.
- **Tests de concurrence** : deux lectures simultanées et plusieurs onglets/verrous ne lancent
  qu'une sonde et qu'une synchronisation ; absence de requêtes quand l'onglet est caché ou hors
  ligne.
- **Non-régression** : `offline-mode.test.js`, `offline-writes.test.js` et `pwa-assets.test.js`
  restent verts ; le message d'erreur local vs production et les contrats d'API sont inchangés.

## Boundaries

- **Always** : borner chaque attente réseau de lecture/création ; marquer l'état joignable
  uniquement sur preuve réelle ; servir le cache seulement en cas de panne réseau/timeout/5xx
  non JSON ; préserver les erreurs métier JSON ; utiliser une seule sonde et une seule
  synchronisation à la fois ; respecter la visibilité et le mode économie de réseau ; exposer un
  état observable sans données sensibles.
- **Ask first** : modifier les valeurs de timeout/backoff, ajouter un endpoint de santé, changer
  le traitement d'un code HTTP, ajouter une synchronisation périodique de fond ou modifier le
  comportement des méthodes non-GET non fileables.
- **Never** : mettre en file une action hors du périmètre de `offline-writes` ; réessayer en
  boucle serrée ; masquer un 4xx/5xx JSON applicatif par une copie ; servir une copie expirée ;
  lancer un `fetch` quand `navigator.onLine === false` ; effacer `queue`/`idmap` sur erreur
  réseau ou 401 ; partager une sonde entre utilisateurs/sociétés avec les en-têtes d'un autre ;
  modifier une facture, un solde ou une règle comptable.

## Success Criteria

- **SC-RES-01 — Détection immédiate du hors-ligne** : quand `navigator.onLine === false`, aucune
  requête `fetch` n'est tentée. Une lecture avec copie est servie depuis le cache sans attendre
  de délai réseau (résolution locale, hors accès IndexedDB, ≤ 100 ms en test) ; une création
  éligible est mise en file immédiatement et non marquée tentée. L'événement `offline` positionne
  l'état non joignable et affiche le bandeau sans bloquer l'interface.
- **SC-RES-02 — Délais bornés** : en ligne, une lecture ou une création fileable utilise
  `ONLINE_READ_TIMEOUT_MS = 5000` au maximum avant de conclure à l'échec réseau. En état dégradé,
  une requête réseau sans copie ou une création utilise `DEGRADED_READ_TIMEOUT_MS = 2500`.
  Les méthodes non-GET non fileables conservent leur comportement actuel (aucun timeout ajouté
  qui pourrait interrompre un paiement ou une action sensible déjà commencée).
- **SC-RES-03 — Disque d'échec et backoff** : toute erreur réseau, tout timeout ou toute réponse
  502/503/504 sans `application/json` appelle `markReachable(false)` et fixe
  `unreachableUntil = now + backoffMs`, avec `backoffMs = min(10000 × 2^(failureCount − 1), 60000)`.
  Toute réponse HTTP réelle avec `application/json` (y compris 400, 401, 404, 409 ou 500 JSON)
  prouve que le serveur est joignable : `reachable = true`, compteurs et backoff remis à zéro,
  et l'erreur applicative n'est jamais remplacée par le cache.
- **SC-RES-04 — Repli accéléré sur cache** : pendant `now < unreachableUntil`, une lecture GET
  disposant d'une copie valide de la société active la retourne immédiatement (avec
  `noteStale(savedAt)`) et déclenche au plus une revalidation en arrière-plan si l'onglet est
  visible et le réseau déclaré disponible. Une lecture sans copie tente une requête unique avec
  le délai dégradé puis échoue avec le message hors-ligne existant. Une lecture après expiration
  du cooldown retente normalement avec le délai en ligne.
- **SC-RES-05 — Sonde de reprise unique** : la revalidation en arrière-plan utilise une seule
  sonde à la fois, annulable, avec un délai borné, sans écriture de données métier dans le cache
  ni file. Elle vérifie la joignabilité via une route GET authentifiée sans effet de bord
  (`/auth/me`) avec les en-têtes du client courant et sans en-tête de société d'un autre compte.
  En cas de succès : `reachable = true`, `staleSince = null`, backoff réinitialisé, événement
  `sf:offline-state` émis, et si des éléments sont en attente et l'onglet visible, une
  synchronisation unique est planifiée. En cas d'échec : le backoff augmente jusqu'à 60 s ; la
  sonde n'est pas relancée avant `unreachableUntil`.
- **SC-RES-06 — Reprise sur événements et visibilité** : l'événement `online` réinitialise le
  disque d'échec, met l'état joignable en attente de preuve, planifie une sonde et une
  synchronisation si des éléments sont en attente. Le retour de visibilité avec des éléments en
  attente ou un état dégradé déclenche la même reprise sans lancer de requête si l'onglet reste
  caché, si `navigator.onLine === false` ou si une opération est déjà en cours.
- **SC-RES-07 — Synchronisation sans boucle ni doublon** : une seule synchronisation s'exécute à
  la fois (drapeau `state.syncing` et verrou `navigator.locks` si disponible) ; tant que des
  éléments restent en attente, un seul minuteur de reprise de 30 s existe, remplacé et non
  empilé à chaque planification. Un échec réseau arrête la boucle sans incrémenter les compteurs
  d'échec applicatif ; `409 IDEMPOTENCY_EN_COURS` arrête la boucle sans passer l'élément en
  `failed` ; un 401 positionne `authNeeded`, arrête la boucle et conserve file et correspondances.
  Aucune requête n'est émise par le minuteur lorsque l'onglet est caché ou hors ligne.
- **SC-RES-08 — État et événements observables** : `Offline.state` contient au minimum
  `reachable`, `syncing`, `pending`, `failed`, `items`, `staleSince`, `authNeeded` et expose
  `failureCount`, `backoffMs`, `unreachableUntil`, `lastReachableAt`, `lastSyncAt`. Chaque
  transition significative émet `sf:offline-state` avec `detail` sérialisable sans jeton, corps
  de réponse, identifiant client ni message sensible ; le succès d'une synchronisation continue
  d'émettre `sf:offline-synced`. Les abonnés échouent isolément sans casser la mise à jour d'état.
- **SC-RES-09 — Non-régression et respect des erreurs** : les tests existants de repli HTML
  502/503/504, de non-masquage des erreurs JSON 500/503, de messages local/production, de
  synchronisation, de file et de multi-société restent verts. Aucun calcul de facturation/TVA/
  solde, contrat API ou contrôle de sécurité n'est modifié.

## Out of Scope (Deferred)

- Endpoint serveur `/health` dédié ou télémétrie de disponibilité.
- Synchronisation en arrière-plan lorsque tous les onglets sont fermés (Background Sync,
  Service Worker périodique, tâche native Capacitor).
- Nouvel algorithme de file, fusion de conflits ou rejeu de paiements.
- Rechargement automatique agressif des pages après reprise (l'interface propose/actualise au
  prochain rendu ou via la navigation).
- Détection de latence lente mais fonctionnelle (serveur joignable au-delà du timeout) au-delà
  du repli et du prochain essai.

## Open Questions

1. Les valeurs 5 s (en ligne), 2,5 s (dégradé) et backoff 10 s → 60 s sont-elles acceptables sur
   les réseaux mobiles lents d'Afrique de l'Ouest, ou faut-il un délai en ligne plus long
   (ex. 8 s) avec un repli immédiat sur le cache en parallèle ?
2. Faut-il exposer la sonde `/auth/me` ou une route dédiée sans effet de bord ? La présente spec
   retient `/auth/me` pour ne modifier aucun contrat serveur.
