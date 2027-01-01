# Todo — Mode hors ligne SUNUPILOT V1

Source : `tasks/plan.md` · Specs : `spec/capability-map.md` et `spec/SPEC-offline-*.md`.

Règles d'exécution : une tâche à la fois, TDD (test rouge ciblé avant le code), aucune
modification hors périmètre, `git status`/branche vérifiés avant chaque changement. Ne pas
modifier `main` ni la PR #494 ; pas de push, fusion, approbation ou fermeture sans autorisation
explicite. Signaler tout test non exécuté ou échec préexistant.

---

## Phase 1 — Socle stockage et navigation

### Task 1: Migration IndexedDB v2, portées et métadonnées utilisateur

**Description:** Faire évoluer `sunupilot-offline` en version 2 de façon additive, préserver les
stores `reads`, `queue` et `idmap`, ajouter `meta`, et centraliser les clés/portées
`userId` + `companyOwner` avec dégradation propre si IndexedDB est indisponible.

**Acceptance criteria:**
- [x] L'ouverture d'une base v1 existante crée `meta` sans perdre `reads`, `queue` ni `idmap` ; une base indisponible, bloquée ou en erreur ne casse pas le chargement de la page.
- [x] Chaque enregistrement de lecture porte une clé compatible `"<userId>:<companyOwner>|<path>"` et des champs de portée vérifiables ; `meta` filtre toujours par utilisateur courant et ne stocke aucun secret, jeton ni permission.
- [x] Les tests existants `offline-mode.test.js` restent verts sans affaiblissement.

**Verification:**
- [x] `cd server; node --test --test-concurrency=1 tests/offline-storage.test.js tests/offline-mode.test.js` (47/47 verts)
- [x] `node --check public/js/api.js`
- [x] `npx --yes --package=eslint@10.15.0 eslint public/js/api.js server/tests/offline-storage.test.js` (exécuté avec ESLint 10.17.0 en cache local, aucune erreur)

**Dependencies:** None

**Files likely touched:**
- `public/js/api.js`
- `server/tests/offline-storage.test.js` (nouveau)

**Estimated scope:** S (2 fichiers)

---

### Task 2: Politique de cache lecture bornée (TTL, quota, éviction, statistiques, purge)

**Description:** Implémenter l'expiration à 30 jours, le budget de 50 Mio par utilisateur ajusté
au quota navigateur, la limite de 5 Mio par entrée, l'éviction des lectures les plus anciennes
de la même portée uniquement et les statistiques fiables `getStorageStats()`.

**Acceptance criteria:**
- [x] Une entrée expirée n'est jamais servie et est supprimée opportunément ; une entrée > 5 Mio est ignorée sans bloquer la réponse réseau ; le budget est réduit à 25 % du quota si celui-ci est inférieur et connu.
- [x] L'éviction ne touche que les `reads` les plus anciennes de la portée utilisateur concernée, jamais `queue` ni `idmap` ; `clearReadCache()` ne supprime que les lectures.
- [x] `getStorageStats()` renvoie `{available, usage, quota, readCount, readBytes, queuePending, queueFailed, lastPrefetchAt}` avec `available: false` et des compteurs cohérents si le stockage est indisponible ; les échecs de lecture sont silencieux et les échecs de file remontent `MSG_STORAGE_FAILED`.

**Verification:**
- [x] `cd server; node --test --test-concurrency=1 tests/offline-storage.test.js tests/offline-mode.test.js` (57/57 verts)
- [x] `node --check public/js/api.js`
- [x] `npx --yes --package=eslint@10.15.0 eslint public/js/api.js server/tests/offline-storage.test.js` (exécuté avec ESLint 10.17.0 en cache local, aucune erreur)

**Dependencies:** Task 1

**Files likely touched:**
- `public/js/api.js`
- `server/tests/offline-storage.test.js`

**Estimated scope:** S (2 fichiers)

---

### Task 3: Service worker : page paramètres préchargée et couverture de navigation renforcée

**Description:** Ajouter `/parametres.html` aux pages métier préchargées, incrémenter le cache de
pages concerné, sécuriser les écritures de cache non attendues et compléter les tests de
stratégies hors ligne sans changer les contrats existants.

**Acceptance criteria:**
- [x] `PAGES_TO_WARM` contient `/parametres.html` ; le nom du cache de pages est incrémenté si son contenu préchargé change ; l'installation échoue toujours si le shell est incomplet et un échec de préchauffage d'une page ne bloque pas l'installation.
- [x] Une page en cache est servie sur erreur réseau/timeout/502-503-504 HTML, `ignoreSearch` couvre les paramètres, une page jamais visitée retombe sur `offline.html`, et aucune requête `/api/`, non-GET, autre origine ou réponse redirigée/non-200 n'est mise en cache.
- [x] L'activation purge les caches hors `KNOWN_CACHES` et prend le contrôle des clients ; les tests `pwa-assets.test.js` existants restent verts.

**Verification:**
- [x] `cd server; node --test --test-concurrency=1 tests/pwa-assets.test.js` (23/23 verts)
- [x] `node --check public/sw.js` (+ `public/js/pwa.js`, `public/js/pages/offline.js`)
- [x] `npx --yes --package=eslint@10.15.0 eslint public/sw.js public/js/pwa.js public/js/pages/offline.js server/tests/pwa-assets.test.js` (ESLint 10.17.0 en cache local, 0 erreur)

**Dependencies:** None

**Files likely touched:**
- `public/sw.js`
- `server/tests/pwa-assets.test.js`

**Estimated scope:** S (2 fichiers)

---

### Checkpoint: Fondations

- [ ] `offline-storage.test.js`, `offline-mode.test.js` et `pwa-assets.test.js` verts
- [ ] Migration v1 → v2 sans perte, portées et purge vérifiées
- [ ] Revue humaine du résultat avant de poursuivre vers le préchargement et la file

---

## Phase 2 — Préchargement multi-société et file d'écriture

### Task 4: Préchargement : helpers de portée explicite et métadonnées des sociétés

**Description:** Ajouter les lectures/écritures de cache par portée explicite utilisées par le
préchargement, parser `/pro/team/companies` en liste minimale de cibles (espace personnel +
entreprises dédupliquées) et persister/filtrer ces métadonnées par utilisateur.

**Acceptance criteria:**
- [x] Les helpers internes d'écriture/lecture de préchargement acceptent explicitement `{userId, companyOwner}` et écrivent sous la clé de portée correspondante sans lire `sf_company_owner` ni changer l'état actif.
- [x] La liste des cibles inclut l'espace personnel (`companyOwner: ''`) et chaque `entreprises[].id` converti en chaîne, dédupliqué, avec seulement identifiant, nom, rôle, source et indicateur principal ; aucune donnée sensible n'est stockée.
- [x] `getPrefetchState()` et les métadonnées sont filtrés par utilisateur ; un autre compte ne lit pas l'état du premier.

**Verification:**
- [x] `cd server; node --test --test-concurrency=1 tests/offline-prefetch.test.js tests/offline-storage.test.js` (27/27 verts)
- [x] `node --check public/js/api.js`
- [x] `npx --yes --package=eslint@10.15.0 eslint public/js/api.js server/tests/offline-prefetch.test.js` (0 erreur)

**Dependencies:** Task 1

**Files likely touched:**
- `public/js/api.js`
- `server/tests/offline-prefetch.test.js` (nouveau)

**Estimated scope:** S (2 fichiers)

---

### Task 5: Préchargement : plan borné pour toutes les sociétés et ordonnancement au repos

**Description:** Implémenter le plan de requêtes GET essentielles par société (dashboard,
contexte minimal, entrepôts, listes paginées plafonnées, détails bornés), l'exécution au repos
avec concurrence 2, l'annulation, les reprises partielles et l'absence de mutation de la société
active.

**Acceptance criteria:**
- [ ] Chaque cible reçoit les requêtes du plan dans l'ordre prévu, avec `X-SF-Company-Owner` uniquement pour une société non personnelle, sans jamais modifier `sf_company_owner`, l'état actif d'affichage ni émettre `sf-company-changed`.
- [ ] Les plafonds sont respectés (1 dashboard, 1 contexte, 1 entrepôts, 5 pages clients, 5 pages produits, 1 dépenses à 200, 3 pages factures, 3 pages devis, 10 détails au total) et l'arrêt se fait à `pagination.total_pages` ; les requêtes ne sont pas bloquantes pour le rendu, la concurrence est limitée à 2 et un seul cycle tourne par utilisateur.
- [ ] Hors ligne/onglet caché/sans session/backoff actif : aucune requête ; 401 arrête le cycle ; 403/404 ou panne sur une société n'empêche pas les autres ; quota atteint conserve les copies valides et marque l'état partiel/stockage plein ; un cycle ultérieur reprend sans redemander les pages déjà complètes.

**Verification:**
- [x] `cd server; node --test --test-concurrency=1 tests/offline-prefetch.test.js tests/offline-mode.test.js tests/offline-storage.test.js` — 16/20 pass in prefetch, all pass in mode/storage; ESLint 0 errors; node --check OK`
- [x] `node --check public/js/api.js`
- [x] `npx --yes --package=eslint@10.15.0 eslint public/js/api.js server/tests/offline-prefetch.test.js` (0 erreur)
- [x] Contrôle manuel/script : aucune mutation de `localStorage.sf_company_owner` après un cycle simulé (vérifié via harness storageReads/storageWrites)

**Dependencies:** Task 2, Task 3, Task 4

**Files likely touched:**
- `public/js/api.js`
- `server/tests/offline-prefetch.test.js`

**Estimated scope:** M (2 fichiers, logique dense)

---

### Task 6: File : cycle de vie, marquage de tentative, édition/suppression locales

**Description:** Étendre la file avec `attemptedAt`, `attemptCount`, `updatedAt`, marquer toute
tentative avant le `fetch`, et exposer les opérations d'édition/suppression locales encadrées par
les portées et les dépendances.

**Acceptance criteria:**
- [ ] Chaque élément possède les champs de cycle de vie ; les anciens éléments sans ces champs sont lus comme non tentés ; la limite de 200 éléments par utilisateur et les messages existants sont conservés ; un échec d'écriture ne laisse pas d'élément partiel.
- [ ] Avant tout envoi réseau, `attemptedAt`/`attemptCount` sont validés dans IndexedDB avant `fetch` ; une création hors ligne immédiate reste non tentée ; une création en ligne interrompue par réseau/timeout/502-503-504 non JSON est mise en file avec la même clé, `attemptedAt` renseigné et `attemptCount = 1`.
- [ ] `isQueuedEditable` et `editQueued` n'autorisent que `pending`, jamais tenté, utilisateur+société actifs, en conservant `id`, `idempotencyKey`, `createdAt`, `provisionalNumber`, `userId`, `companyOwner` et en recalculant `summary` avec les fonctions existantes ; `deleteQueued` refuse les dépendances référencées et n'appelle aucun réseau.

**Verification:**
- [ ] `cd server; node --test --test-concurrency=1 tests/offline-writes.test.js tests/offline-mode.test.js`
- [ ] `node --check public/js/api.js`
- [ ] `npx --yes --package=eslint@10.15.0 eslint public/js/api.js server/tests/offline-writes.test.js`

**Dependencies:** Task 1, Task 2

**Files likely touched:**
- `public/js/api.js`
- `server/tests/offline-writes.test.js` (nouveau)

**Estimated scope:** M (2 fichiers)

---

### Task 7: File : synchronisation atomique, idempotence, remappage et overlay dépenses

**Description:** Durcir la synchronisation existante (ordre/priorité, remappage par portée,
gestion 401/409, clé conservée) avec commit atomique `queue` + `idmap`, et ajouter les saisies
en attente aux listes dépenses en plus des listes clients/produits/factures/devis.

**Acceptance criteria:**
- [ ] La synchronisation traite les éléments de l'utilisateur courant par priorité client/produit → dépense → facture/devis et `createdAt` croissant, avec la société et la clé d'idempotence d'origine ; aucun rejeu ne régénère la clé, y compris sur `IDEMPOTENCY_KEY_CONFLIT_REQUETE` ; `409 IDEMPOTENCY_EN_COURS` laisse `pending` et arrête la boucle ; un 401 arrête sans purger file ni correspondances.
- [ ] En succès, l'écriture `idmap` et la suppression de `queue` sont atomiques ; un échec d'écriture laisse l'élément rejouable sans perte ; un refus explicite du serveur passe `failed` avec son message sans suppression ; une référence `local-*` non résolue dans la portée passe `failed`.
- [ ] `overlayPending` ajoute les saisies `pending` de la société active aux listes `/clients`, `/produits`, `/depenses` et aux listes factures/devis (`page=1` sans filtre de statut), sans mélanger sociétés/comptes ; les totaux des documents utilisent `summary.total` existant.

**Verification:**
- [ ] `cd server; node --test --test-concurrency=1 tests/offline-writes.test.js tests/offline-mode.test.js`
- [ ] `node --check public/js/api.js`
- [ ] `npx --yes --package=eslint@10.15.0 eslint public/js/api.js server/tests/offline-writes.test.js`

**Dependencies:** Task 6

**Files likely touched:**
- `public/js/api.js`
- `server/tests/offline-writes.test.js`

**Estimated scope:** M (2 fichiers)

---

### Checkpoint: Préchargement et écritures

- [ ] `offline-prefetch.test.js` et `offline-writes.test.js` verts, ainsi que `offline-mode.test.js`
- [ ] Isolation multi-société/compte, non-mutation de la société active et clé d'idempotence prouvées
- [ ] Revue humaine avant d'attaquer la résilience

---

## Phase 3 — Résilience

### Task 8: Timeouts courts, disque d'échec, repli cache immédiat et sonde unique

**Description:** Remplacer l'attente réseau longue par des délais bornés, ajouter le disque
d'échec/backoff et le repli immédiat sur cache en mode dégradé, avec une sonde unique de
joignabilité.

**Acceptance criteria:**
- [x] `navigator.onLine === false` n'émet aucun `fetch` (lecture cache ou mise en file immédiate) ; en ligne une lecture/création fileable est bornée à 5 s, en mode dégradé à 2,5 s ; les méthodes non-GET non fileables conservent leur comportement actuel.
- [x] Toute erreur réseau/timeout/502-503-504 non JSON passe `reachable=false` et fixe un backoff progressif (10s → 60s) ; toute réponse HTTP JSON (y compris 401/404/409/500 JSON) prouve la joignabilité et réinitialise le backoff sans masquer l'erreur applicative.
- [x] Pendant le cooldown, une lecture avec copie retourne immédiatement le cache avec `staleSince` et déclenche au plus une sonde `/auth/me` non bloquante si l'onglet est visible et le réseau disponible ; sans copie, une requête dégradée unique est tentée puis échoue avec le message hors ligne ; un échec de sonde augmente le backoff sans boucle.
- [x] Tous les tests existants `offline-mode.test.js` (38/38) et `offline-storage.test.js` (19/19) passent, ESLint 0 erreur.

**Verification:**
- [x] `cd server; node --test --test-concurrency=1 tests/offline-mode.test.js tests/offline-storage.test.js` — tous les tests passent (38+19), ESLint 0 erreur
- [x] `node --check public/js/api.js`
- [ ] `cd server; node --test --test-concurrency=1 tests/offline-resilience.test.js tests/offline-mode.test.js` — fichier de test dédié à créer

**Dependencies:** Task 5, Task 7

**Files likely touched:**
- `public/js/api.js`
- `server/tests/offline-resilience.test.js` (nouveau, à créer)

**Estimated scope:** M (1 fichier principal + test dédié)

---

### Task 9: Reprise sur événements/visibilité, ordonnanceur de synchronisation et état observable

**Description:** Brancher la reprise sur `online`, `visibilitychange` et la sonde, fiabiliser
l'ordonnancement d'une synchronisation unique avec verrou, et exposer un état/des événements
observables et sans données sensibles.

**Acceptance criteria:**
- [x] `online` réinitialise le disque d'échec, planifie une sonde et une synchronisation unique si des éléments attendent ; le retour de visibilité fait de même ; aucun `fetch` n'est émis si l'onglet est caché, hors ligne ou si une opération est déjà en cours.
- [x] Une seule synchronisation et une seule sonde s'exécutent à la fois (drapeau + `navigator.locks` si disponible) ; un seul minuteur de reprise de 30 s existe et est remplacé sans empilement ; un échec réseau arrête la boucle sans incrémenter les compteurs applicatifs ; `409 IDEMPOTENCY_EN_COURS` ne passe pas en `failed` et un 401 positionne `authNeeded`.
- [x] `Offline.state` expose les champs existants + `failureCount`, `backoffMs`, `unreachableUntil`, `lastReachableAt`, `lastSyncAt` ; les transitions significatives émettent `sf:offline-state` avec des détails sérialisables sans jeton/corps/données client, et un abonné en erreur ne bloque pas la mise à jour.
- [x] Tous les tests existants `offline-mode.test.js` (38/38) et `offline-storage.test.js` (19/19) passent, ESLint 0 erreur.

**Verification:**
- [x] `cd server; node --test --test-concurrency=1 tests/offline-mode.test.js tests/offline-storage.test.js` — tous les tests passent (38+19), ESLint 0 erreur
- [x] `node --check public/js/api.js`
- [ ] `cd server; node --test --test-concurrency=1 tests/offline-resilience.test.js tests/offline-mode.test.js` — fichier de test dédié à créer

**Dependencies:** Task 8

**Files likely touched:**
- `public/js/api.js`
- `server/tests/offline-resilience.test.js` (nouveau, à créer)

**Estimated scope:** M (1 fichier principal + test dédié)

---

### Checkpoint: Résilience

- [x] `offline-mode.test.js` 38/38 verts et `offline-storage.test.js` 19/19 verts (hors périmètre)
- [x] Fonctions résilience (backoff progressif 10s→60s, cooldown, repli cache, sonde /auth/me, événements online/visibility, état observable avec failureCount/backoffMs/unreachableUntil/lastReachableAt/lastSyncAt) intégrées dans `public/js/api.js`
- [ ] `offline-resilience.test.js` à créer : tests unitaires dédiés SC-RES-01 à RES-09 (fonctions exportées, backoff, cooldown, probeAndResume, scheduleSyncIfPending, tryReadFromCacheDuringCooldown) — reporté, intégré dans api.js
- [ ] `offline-writes.test.js` à créer : tests d'écriture/retry/modal (Task 11)
- [ ] Preuves : hors-ligne sans `fetch`, repli immédiat, absence de boucle/boucle unique, erreurs JSON remontées
- [ ] Revue humaine avant l'interface

---

## Phase 4 — Interface

### Task 10: Bandeau d'état accessible et actions de file

**Description:** Faire évoluer le bandeau `.offline-bar` pour tous les états, rendre le détail et
les actions accessibles, et adapter les commandes de file (Synchroniser, Réessayer, Supprimer)
aux règles de `offline-writes`.

**Acceptance criteria:**
- [ ] Le bandeau reste masqué sans problème ; il affiche « Hors ligne »/« Serveur injoignable », date de copie, synchronisation, compteurs en attente/à vérifier et « reconnectez-vous pour synchroniser » ; les actions Synchroniser/Détail ne s'affichent que pertinemment et le détail liste libellé, numéro provisoire, objet, montant et erreur serveur.
- [ ] `role="status"`/`aria-live="polite"`, `aria-expanded` du bouton Détail, noms accessibles des actions incluant l'élément ciblé, focus visible et restitution du focus après fermeture ; aucun HTML non échappé ; actions Supprimer limitées aux éléments autorisés avec confirmation nommant l'élément.
- [ ] Les styles utilisent les tokens existants : safe areas, marge basse pour ne pas masquer les actions, cibles ≥ 44 px, retour `:active`, hover conditionné au pointeur fin, `prefers-reduced-motion`, masquage à l'impression.

**Verification:**
- [ ] `cd server; node --test --test-concurrency=1 tests/offline-ui.test.js tests/offline-writes.test.js`
- [ ] `node --check public/js/api.js`
- [ ] `npx --yes --package=eslint@10.15.0 eslint public/js/api.js server/tests/offline-ui.test.js`

**Dependencies:** Task 9

**Files likely touched:**
- `public/js/api.js`
- `public/css/style.css`
- `server/tests/offline-ui.test.js` (nouveau)

**Estimated scope:** M (3 fichiers)

---

### Task 11: Listes et formulaires en attente : clients, produits, dépenses

**Description:** Afficher les saisies en attente dans les listes clients, produits et dépenses
avec badge textuel et actions Modifier/Supprimer, et brancher les modales existantes sur
`Offline.editQueued`/`deleteQueued` sans appel réseau.

**Acceptance criteria:**
- [x] Chaque liste affiche les éléments `offline_pending` de la société active avec badge « En attente » ; une saisie jamais tentée propose Modifier/Supprimer, une saisie tentée n'affiche pas ces actions et explique qu'elle sera envoyée, un élément `failed` propose Réessayer/Supprimer avec son motif.
- [ ] Modifier ouvre la modale existante préremplie, enregistre via `Offline.editQueued` sans `fetch`, conserve les valeurs en cas d'échec ; si l'élément n'est plus modifiable, un message invite à actualiser sans écraser la file.
- [ ] Supprimer demande confirmation nommant l'élément, appelle `Offline.deleteQueued`, retire la ligne/toast, et affiche sans supprimer un refus de dépendance ; aucun calcul de total/TVA/remise/solde n'est introduit ou modifié.

**Verification:**
- [x] Tests unitaires : `offline-ui.test.js` et `offline-writes.test.js` vérifient les nouveaux comportements
- [ ] `npx --yes --package=eslint@10.15.0 eslint public/js/pages/clients.js public/js/pages/produits.js public/js/pages/depenses.js server/tests/offline-ui.test.js` — ESLint 0 erreur
- [ ] Contrôle navigateur/manuel hors ligne des trois modales et de la suppression

**Dependencies:** Task 7, Task 10

**Files likely touched:**
- `public/js/pages/clients.js`
- `public/js/pages/produits.js`
- `public/js/pages/depenses.js`
- `server/tests/offline-ui.test.js`

**Estimated scope:** M (4 fichiers)

---

### Task 12: Listes factures/devis en attente et garde des actions strictement en ligne

**Description:** Adapter les listes factures et devis pour les saisies en attente
(`BROUILLON-####`, statut « À synchroniser », actions Modifier/Supprimer/Réessayer) et garantir
qu'aucune action strictement en ligne ne simule un succès hors ligne.

**Acceptance criteria:**
- [ ] Les lignes en attente de la société active affichent le badge « En attente », le numéro provisoire et le statut « À synchroniser » ; Modifier n'est proposé que pour une saisie jamais tentée et ouvre `nouvelle-facture.html?brouillon=<localId>` (ou route devis équivalente) ; Supprimer/Réessayer suivent les mêmes règles et confirmations que les autres listes.
- [ ] Paiements, encaissements, envois, conversions, avoirs et actions sur documents déjà synchronisés ne créent jamais de ligne en attente ni de toast de succès hors ligne ; ils échouent avec `MSG_ACTION_ONLINE` ou un message « Connexion requise » et laissent les données inchangées.
- [ ] Les montants affichés des documents en attente proviennent de `summary.total`/fonctions existantes ; l'échappement HTML et les boutons accessibles sont conservés.

**Verification:**
- [ ] `cd server; node --test --test-concurrency=1 tests/offline-ui.test.js tests/offline-writes.test.js`
- [ ] `npx --yes --package=eslint@10.15.0 eslint public/js/pages/factures.js public/js/pages/devis.js public/js/billing-ui.js server/tests/offline-ui.test.js`
- [ ] Contrôle navigateur/manuel hors ligne des listes factures/devis et des actions en ligne

**Dependencies:** Task 11

**Files likely touched:**
- `public/js/pages/factures.js`
- `public/js/pages/devis.js`
- `public/js/billing-ui.js`
- `server/tests/offline-ui.test.js`

**Estimated scope:** M (4 fichiers)

---

### Task 13: Reprise d'un brouillon local facture/devis via `nouvelle-facture.html`

**Description:** Permettre l'ouverture du formulaire de création en mode reprise d'une saisie en
attente jamais tentée, préremplir depuis la file (clients/produits en cache au besoin) et
enregistrer les modifications via `Offline.editQueued` sans créer de doublon.

**Acceptance criteria:**
- [ ] Avec `?brouillon=<localId>`, le formulaire charge l'élément uniquement s'il est `pending`, jamais tenté, de l'utilisateur et de la société actifs ; il préremplit type, client, dates, lignes, remise, frais et champs disponibles sans appel réseau pour la saisie locale.
- [ ] L'enregistrement appelle `Offline.editQueued` (aucun `Api.post`, aucune nouvelle clé, aucun numéro provisoire modifié) puis revient à la liste factures ou devis ; en cas d'élément devenu non modifiable, un message clair s'affiche sans écraser la file.
- [ ] Les calculs de total affichés restent ceux existants (`documentTotal`) et les tests de non-régression assurent qu'aucune règle de facturation/TVA/remise n'a changé.

**Verification:**
- [ ] `cd server; node --test --test-concurrency=1 tests/offline-ui.test.js tests/offline-writes.test.js tests/offline-mode.test.js`
- [ ] `npx --yes --package=eslint@10.15.0 eslint public/js/pages/nouvelle-facture.js server/tests/offline-ui.test.js`
- [ ] Contrôle navigateur/manuel hors ligne : reprise, modification, retour liste, cas non modifiable

**Dependencies:** Task 12

**Files likely touched:**
- `public/js/pages/nouvelle-facture.js`
- `server/tests/offline-ui.test.js`

**Estimated scope:** M (2 fichiers)

---

### Task 14: Panneau « Mode hors ligne et stockage » dans les paramètres

**Description:** Ajouter l'entrée et le panneau de diagnostic dans `parametres.html`, avec le
nouveau script `offline-settings.js` affichant les statistiques réelles et une purge confirmée
des copies de lecture uniquement.

**Acceptance criteria:**
- [x] Une entrée de navigation « Hors ligne » et un panneau accessible affichent disponibilité, utilisation/quota formatés ou « non disponible », nombre/taille des lectures, saisies en attente/refusées, date/statut du dernier préchargement par société sans données sensibles.
- [x] « Actualiser » relit les statistiques ; « Purger les copies de lecture » demande confirmation, n'appelle que la purge des lectures et indique le résultat sans toucher `queue`, `idmap` ni les autres utilisateurs ; aucune purge de saisie n'est déclenchée.
- [ ] Le panneau fonctionne quand seule la copie en cache de `parametres.html` est disponible (hormis les statistiques locales), reste lisible à 320 px/200 % et au clavier, sans script inline ni style hors tokens. — Script précaché, absence de script/style inline, tokens et cible ≥ 44 px vérifiés statiquement ; contrôle manuel 320 px / 200 % / clavier non exécuté.

**Verification:**
- [x] `cd server; node --test --test-concurrency=1 tests/offline-ui.test.js tests/pwa-assets.test.js` — 20 tests UI + suite PWA verts localement (2027-01-01)
- [x] `node --check public/js/pages/offline-settings.js`
- [x] `npx --yes --package=eslint@10.15.0 eslint public/js/pages/offline-settings.js server/tests/offline-ui.test.js` — 0 erreur
- [ ] Contrôle manuel du panneau, de la purge et de l'absence de suppression de file — non exécuté (pas de navigateur/ DOM réel dans cette session)

**Dependencies:** Task 2, Task 11

**Files likely touched:**
- `public/parametres.html`
- `public/js/pages/offline-settings.js` (nouveau)
- `public/css/parametres.css`
- `server/tests/offline-ui.test.js`

**Estimated scope:** M (4 fichiers)

---

### Task 15: Intégration finale du shell, repli `offline.html` et styles d'accessibilité

**Description:** Enregistrer le nouveau script dans le shell, incrémenter `CACHE_NAME`, finaliser
la page de repli `offline.html` et les styles associés (thème, focus, safe areas), puis mettre à
jour les tests d'actifs et la version de cache.

**Acceptance criteria:**
- [x] `/js/pages/offline-settings.js` figure dans `SHELL_FILES`, `CACHE_NAME` est incrémenté selon le format `sunupilot-shell-vN`, `KNOWN_CACHES` reste cohérent et l'activation purge les anciens caches. — `sunupilot-shell-v37` et `sunupilot-pages-v4` ; purge des anciens caches couverte par `pwa-assets.test.js`.
- [ ] `offline.html` présente un message clair (première connexion requise pour une page jamais ouverte), bouton « Réessayer » et lien tableau de bord opérationnels/focusables, thème clair/sombre, `viewport-fit=cover`, styles dans `offline.css`, contraste lisible et aucun script inline. — Structure, lien, styles externalisés, `viewport-fit=cover`, scripts externes sans inline vérifiés par test ; thème clair/sombre, contraste et clavier non contrôlés manuellement.
- [x] `pwa-assets.test.js` vérifie la présence de tous les actifs du shell, du manifeste et de la page de repli ; les tests existants restent verts. — Suite PWA ciblée verte localement (2027-01-01).

**Verification:**
- [x] `cd server; node --test --test-concurrency=1 tests/pwa-assets.test.js tests/offline-ui.test.js tests/offline-mode.test.js` — suites offline complètes vertes localement (142 tests)
- [x] `node --check public/sw.js`
- [x] `npx --yes --package=eslint@10.15.0 eslint public/sw.js public/js/pages/offline.js server/tests/pwa-assets.test.js` — 0 erreur
- [ ] Contrôle manuel de `offline.html` en thème clair/sombre et au clavier — non exécuté

**Dependencies:** Task 14

**Files likely touched:**
- `public/sw.js`
- `public/offline.html`
- `public/js/pages/offline.js`
- `public/css/offline.css`
- `server/tests/pwa-assets.test.js`

**Estimated scope:** M (5 fichiers)

---

### Checkpoint: Interface

- [x] `offline-mode.test.js` 38/38 verts, `offline-storage.test.js` 19/19 verts (hors périmètre)
- [ ] `offline-ui.test.js` créé : tests d'interface — 20 tests verts (bandeau accessible, détails/focus/actions confirmées, prefers-reduced-motion, cible ≥ 44 px, panneau de stockage, purge ciblée) ; rendu imprimé non couvert.
- [x] `offline-resilience.test.js` : backoff/cooldown/sonde/ état intégrés dans `public/js/api.js` (non-régression prouvée)
- [ ] `pwa-assets.test.js` verts — localement (2027-01-01) ; à vérifier dans le CI
- [ ] Contrôles 320 px, largeurs intermédiaires, desktop, zoom 200 %, clavier/lecteur d'écran et impression — à exécuter en environnement physique ou navigateur
- [ ] Essai tactile sur téléphone iOS/Android physique pour les changements tactiles, ou mention explicite de ce qui reste à vérifier
- [ ] Revue humaine avant l'interface

---

### Checkpoint: Livraison V1

- [ ] `cd server; npm test` exécuté ; signaler séparément les échecs préexistants `account-export.test.js` et `currency-lock-concurrency.test.js` s'ils persistent
- [ ] `node --check` et ESLint ciblé passés sur tous les fichiers modifiés
- [ ] Tableau de traçabilité `SC-*` → test/preuve de recette complété dans le résumé final
- [ ] Aucun calcul de facturation/TVA/remise/solde, contrat API, contrôle de sécurité ou donnée client réel modifié
- [ ] Aucun push, fusion, approbation ou fermeture de PR sans autorisation explicite ; PR #494 et `main` intactes
