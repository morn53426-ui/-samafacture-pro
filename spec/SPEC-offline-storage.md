# Spec: Mode hors ligne SUNUPILOT — offline-storage — V1

Statut : proposé — en attente de validation humaine.
Module : `offline-storage` · Dépend de : aucun · Carte : `spec/capability-map.md`.

## Objective

Fournir une couche de persistance locale fiable et bornée pour le mode hors ligne, partagée par
le préchargement, les écritures en attente, la reprise réseau et l'interface. L'utilisateur doit
retrouver ses données après une coupure, sans mélange entre comptes ni entre sociétés, et sans
saturer l'appareil.

Le module possède le schéma IndexedDB, l'isolation des portées, le cycle de vie des copies de
lecture (TTL, quota, éviction, purge) et les statistiques de stockage. Il ne décide pas quelles
requêtes précharger, ne calcule aucun montant de facture et ne modifie aucun contrat serveur.

## Tech Stack

- Navigateur : IndexedDB (`sunupilot-offline`), `localStorage` pour les clés existantes de
  session/société, `navigator.storage.estimate()` lorsque disponible.
- Application : `public/js/api.js` (module `Offline`), sans dépendance npm navigateur.
- Tests : Node.js 22+ (`node:test`), harnais `vm` + IndexedDB simulée existant dans
  `server/tests/offline-mode.test.js`.

## Commands

```powershell
cd server
node --test --test-concurrency=1 tests/offline-mode.test.js tests/offline-storage.test.js
node --test --test-concurrency=1 tests/pwa-assets.test.js
cd ..
node --check public/js/api.js
node --check public/sw.js
npx --yes --package=eslint@10.15.0 eslint public/js/api.js public/sw.js server/tests/offline-mode.test.js server/tests/offline-storage.test.js
```

La vérification finale exécute aussi la suite complète `cd server; npm test` et signale
explicitement les tests préexistants hors périmètre en échec (`account-export.test.js`,
`currency-lock-concurrency.test.js`).

## Project Structure

- `public/js/api.js` — module `Offline` : schéma IndexedDB, portées, opérations CRUD de stockage,
  quota/TTL/éviction, statistiques, événements internes.
- `public/js/pages/*.js` — consommateurs des lectures et des saisies en attente (aucun accès direct
  à IndexedDB).
- `server/tests/offline-mode.test.js` — tests existants du comportement hors ligne à préserver.
- `server/tests/offline-storage.test.js` — nouveaux tests dédiés : migration, isolation, quota,
  TTL, éviction, pannes de stockage, purge.
- `server/tests/helpers/` ou harnais local au test — extension de l'IndexedDB simulée pour
  `onupgradeneeded` avec changement de version, `count()`, index et erreurs de quota.

## Code Style

Le code reste dans le style IIFE/CommonJS existant de `public/js/api.js` : fonctions courtes,
noms métier en français, commentaires expliquant les invariants de sécurité. Exemple indicatif
du contrat de portée (pas une implémentation finale) :

```js
// La portée est toujours explicite : aucune écriture ne dépend implicitement d'une société
// différente de celle du contexte courant.
function readKey(userId, companyOwner, path) {
  return scopeFor(userId, companyOwner) + '|' + path;
}

async function writeRead(userId, companyOwner, path, data, meta = {}) {
  // 1) valider portée et taille  2) purger les entrées expirées
  // 3) évincer les lectures les plus anciennes de CET utilisateur si nécessaire
  // 4) ne jamais évincer queue ni idmap
}
```

## Testing Strategy

- **Tests unitaires Node** avec harnais `vm` et IndexedDB en mémoire : chaque test isole la base,
  contrôle les enregistrements bruts et simule les erreurs (`onerror`, quota, IndexedDB absent).
- **Niveaux** : unitaire pour les règles de portée/quota/TTL/éviction/migration ; intégration
  légère avec `Offline.cacheRead/cacheWrite/queueWrite/overlayPending` et les tests existants.
- **Non-régression obligatoire** : les tests existants de lecture, file, total hors ligne,
  multi-société, purge à la déconnexion et synchronisation restent verts sans affaiblissement.
- **Couverture** : chaque critère de succès ci-dessous possède au moins un test ; les chemins
  d'échec de stockage sont testés explicitement.

## Boundaries

- **Always** : conserver l'isolation `userId` + `companyOwner` sur chaque lecture/écriture ;
  migrations additives sans perte des données v1 ; dégrader proprement si IndexedDB est
  indisponible ; préserver la file et les correspondances à la déconnexion ; exécuter les tests
  ciblés avant commit ; mettre à jour la spec si une décision change.
- **Ask first** : changer les plafonds/quotas/TTL proposés ci-dessous, ajouter une dépendance,
  modifier un schéma ou un contrat serveur, modifier un fichier hors périmètre.
- **Never** : modifier les calculs de facturation/TVA/soldes/numérotation légale, les règles
  OHADA, les contrats API ou les contrôles de sécurité ; stocker des secrets (jetons, clés API,
  mots de passe, données de paiement) dans `reads` ; supprimer automatiquement une saisie en
  attente ; partager une copie entre deux comptes ou deux sociétés ; pousser ou fusionner une PR
  sans autorisation explicite.

## Success Criteria

- **SC-STOR-01 — Base versionnée et migrée** : `sunupilot-offline` passe en version 2 avec les
  stores `reads`, `queue`, `idmap` conservés et un store `meta` pour les métadonnées de
  préchargement/sociétés. Une base v1 existante (lectures, file, idmap) est reprise sans perte
  lors de l'ouverture. Une ouverture impossible (`indexedDB` absent, `onerror`, `onblocked`)
  n'empêche pas le chargement de l'application.
- **SC-STOR-02 — Portées étanches** : chaque enregistrement `reads` porte au minimum `key`,
  `userId`, `companyOwner` (chaîne vide pour l'espace personnel), `path`, `savedAt`, `expiresAt`,
  `size` et `data`. La clé reste compatible avec le format existant
  `"<userId>:<companyOwner>|<path>"`. Une lecture d'un autre utilisateur ou d'une autre société
  renvoie `null` ; une écriture pour une société cible n'écrit que dans cette portée.
- **SC-STOR-03 — Expiration** : les copies de lecture expirent après 30 jours
  (`READ_TTL_MS = 30 * 24 * 60 * 60 * 1000`). Une entrée expirée n'est jamais servie, même hors
  ligne, et est supprimée opportunément. La file d'attente et les correspondances d'identifiants
  n'expirent jamais.
- **SC-STOR-04 — Quota de lecture maîtrisé** : le budget de lecture par utilisateur est
  `READ_CACHE_BUDGET_BYTES = 50 Mio`, réduit à `floor(quota * 0.25)` si
  `navigator.storage.estimate()` renvoie un quota fini inférieur. Une entrée de lecture dont la
  sérialisation dépasse `MAX_READ_ENTRY_BYTES = 5 Mio` est ignorée (non mise en cache) sans
  bloquer la réponse réseau. Avant une écriture qui dépasse le budget, le module purge les
  entrées expirées puis évince les lectures les plus anciennes (`savedAt` croissant) de la même
  portée utilisateur, sans jamais toucher `queue` ni `idmap` des autres utilisateurs.
- **SC-STOR-05 — Échec d'écriture explicite** : l'échec d'une écriture de lecture
  (`QuotaExceededError`, transaction avortée, IndexedDB indisponible) est silencieux pour la
  lecture et ne corrompt pas le cache ; l'échec d'une écriture en file (création/modification)
  remonte le message utilisateur existant `MSG_STORAGE_FAILED` et ne laisse pas d'élément
  partiel dans `queue`.
- **SC-STOR-06 — File plafonnée et priorisée** : la file reste limitée à 200 éléments par
  utilisateur (`QUEUE_LIMIT`), toutes sociétés confondues, avec le message de refus existant.
  Les champs ajoutés `attemptedAt` (nombre ou `null`), `attemptCount` (entier ≥ 0) et `updatedAt`
  sont persistés ; les éléments existants sans ces champs sont lus comme non tentés
  (`attemptedAt = null`, `attemptCount = 0`).
- **SC-STOR-07 — Purge maîtrisée** : `clearReadCache()` supprime toutes les copies de lecture
  (tous utilisateurs) sans toucher `queue` ni `idmap` ; l'appel reste déclenché à la
  déconnexion. Une purge de lecture ciblée par utilisateur est disponible pour le diagnostic et
  le nettoyage des sociétés retirées. Un nettoyage des saisies n'est possible que par suppression
  explicite d'éléments identifiés, jamais par expiration ou éviction automatique.
- **SC-STOR-08 — Statistiques fiables** : `Offline.getStorageStats()` expose au minimum
  `{available, usage, quota, readCount, readBytes, queuePending, queueFailed, lastPrefetchAt}`.
  Les valeurs proviennent des enregistrements réels et de `navigator.storage.estimate()` si
  présent ; en cas d'indisponibilité, `available: false` et des compteurs cohérents sans lever
  d'exception.
- **SC-STOR-09 — Métadonnées de préchargement et sociétés** : le store `meta` stocke par
  utilisateur la liste minimale des sociétés connues (identifiant, nom, rôle, indicateur espace
  personnel) et l'état de préchargement (`status`, `startedAt`, `completedAt`, compteurs par
  société). Aucun corps de réponse sensible, jeton ou permission n'y est stocké. La lecture de
  ces métadonnées est toujours filtrée par l'utilisateur courant.
- **SC-STOR-10 — Compatibilité avec l'existant** : les tests `offline-mode.test.js` continuent de
  passer sans modification de leurs attentes fonctionnelles ; le total hors ligne, les numéros
  provisoires `BROUILLON-####`, l'overlay des saisies et les règles `NEVER_CACHE` restent
  inchangés.

## Out of Scope (Deferred)

- Chiffrement applicatif IndexedDB et coffre de secrets locaux.
- Compression des copies de lecture ou stockage dans OPFS / Cache Storage.
- Politique multi-profils simultanés sur un même navigateur au-delà de l'isolation par portée.
- Nettoyage automatique des lectures d'un autre utilisateur encore connecté sur un autre onglet.
- Export/import de la file d'attente entre appareils.

## Open Questions

1. Les valeurs par défaut (50 Mio de lectures par utilisateur, 5 Mio par entrée, TTL 30 jours)
   conviennent-elles, ou faut-il des plafonds plus bas pour les petits appareils ?
2. Faut-il demander `navigator.storage.persist()` lors d'une action explicite de l'utilisateur
   (hors V1 par défaut, pour éviter une permission navigateur intrusive) ?
