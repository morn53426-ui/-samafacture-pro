# Spec: Mode hors ligne SUNUPILOT — offline-writes — V1

Statut : proposé — en attente de validation humaine.
Module : `offline-writes` · Dépend de : `offline-storage` · Carte :
`spec/capability-map.md`.

## Objective

Permettre de créer hors ligne des clients, produits, dépenses, factures et devis, de corriger ou
supprimer sur l'appareil une saisie qui n'a encore jamais été tentée d'envoi, puis de synchroniser
la file au retour de la connexion sans doublon, sans perte et sans mélange entre comptes ou
sociétés. Les documents déjà enregistrés sur le serveur et toutes les opérations sensibles
(paiements, encaissements, envois, conversions, administration) restent strictement en ligne.

Le module possède la file d'attente IndexedDB, les règles d'édition/suppression locales, la
priorisation, le remappage des identifiants locaux, l'idempotence de bout en bout et l'overlay
des saisies en attente dans les listes. Il ne modifie aucune règle de calcul de facture/TVA,
aucun contrat serveur et aucune règle d'autorisation.

## Tech Stack

- IndexedDB `sunupilot-offline` : stores `queue` (clé `id`, index `userId`), `idmap`
  (clé `ownerScope + '|' + localId`), `reads` (cache d'affichage).
- Application : `public/js/api.js` (module `Offline`), pages client/produit/dépense/facture/devis.
- Routes serveur existantes consommées sans modification :
  - `POST /clients`, `POST /produits`, `POST /depenses` protégées par `idempotentCreate`
  - `POST /factures` (facture ou devis via `type: 'facture' | 'devis'`) avec en-tête
    `Idempotency-Key` de 8 à 100 caractères (UUID généré côté client)
  - Toutes les requêtes de synchronisation portent `X-SF-Company-Owner` de la société d'origine
    et `X-SF-Client` selon le client.
- Tests : Node.js 22+ (`node:test`), harnais `vm`/IndexedDB simulée de `offline-mode.test.js`.

## Commands

```powershell
cd server
node --test --test-concurrency=1 tests/offline-mode.test.js tests/offline-storage.test.js tests/offline-writes.test.js
cd ..
node --check public/js/api.js
npx --yes --package=eslint@10.15.0 eslint public/js/api.js public/js/pages/clients.js public/js/pages/produits.js public/js/pages/depenses.js public/js/pages/nouvelle-facture.js server/tests/offline-writes.test.js
```

La validation finale exécute `cd server; npm test` et rapporte séparément les échecs préexistants
hors périmètre (`account-export.test.js`, `currency-lock-concurrency.test.js`).

## Project Structure

- `public/js/api.js` — API interne/`Offline` de file : `queueWrite`, `editQueued`,
  `deleteQueued`, `queueItems`, `overlayPending`, `sync`, `retry`, `discard`, métadonnées
  `attemptedAt`/`attemptCount`/`updatedAt`, commit atomique file + `idmap`.
- `public/js/pages/clients.js`, `produits.js`, `depenses.js`, `nouvelle-facture.js` — branchement
  des formulaires sur l'édition locale d'une saisie jamais tentée (voir `offline-ui`).
- `server/tests/offline-mode.test.js` — tests existants à préserver.
- `server/tests/offline-writes.test.js` — nouveaux tests d'édition, suppression, tentative
  d'envoi, atomicité, priorité, idempotence et isolation.
- `server/middleware/idempotency.js`, `server/routes/*.js` — **aucune modification attendue** ;
  toute correction nécessaire serait hors périmètre et exigerait un test de non-régression dédié.

## Code Style

Conserver le style compact et commenté de l'IIFE `Offline`. Toute opération qui change l'état
d'une saisie vérifie d'abord le propriétaire et la société, puis écrit dans une transaction
unique. Exemple indicatif du contrat :

```js
// Une saisie n'est modifiable que si aucun octet n'a encore été envoyé au serveur.
function isNeverAttempted(item) {
  return Boolean(item) && item.status === 'pending' &&
    item.attemptedAt == null && Number(item.attemptCount || 0) === 0;
}

async function editQueued(id, body) {
  // 1) relire l'élément dans la portée userId + companyOwner courante
  // 2) refuser si non modifiable (déjà tenté, en cours de synchro, autre société)
  // 3) recalculer uniquement `summary` avec summarize/documentTotal existants
  // 4) put atomique : id, idempotencyKey, createdAt et provisionalNumber inchangés
}
```

Les formules de `documentTotal` et `summarize` restent strictement celles existantes ; elles ne
servent qu'à l'affichage local et le serveur reste l'autorité de calcul.

Mise à jour 2026-12-27 — parité `documentTotal` ↔ `computeTotals` : `documentTotal`
(`public/js/api.js`) reproduit `computeTotals` côté serveur
(`server/routes/factures.js`, inchangé) en arithmétique entière BigInt — parsing décimal à
l'échelle du serveur, arrondi demi-supérieur, remise plafonnée au sous-total puis répartie au
prorata (parts entières, centimes restants aux plus grands restes en tri stable), TVA calculée
sur la base nette de remise et arrondie une seule fois au document, frais de livraison — pour
toute saisie valide acceptée par le serveur (une saisie invalide ou hors bornes est rejetée 400
côté serveur et n'est jamais comptabilisée).
Affichage seulement : le serveur reste la référence pour le numéro et les totaux définitifs.

## Testing Strategy

- **Tests unitaires et d'intégration Node** avec IndexedDB simulée : création hors ligne pour
  les cinq types, y compris devis ; clé d'idempotence unique et conservée ; numéro provisoire
  local jamais envoyé comme numéro définitif.
- **Édition locale** : autorisée pour `attemptedAt === null` et `attemptCount === 0`, refusée
  après une tentative ou pendant une synchronisation ; champs protégés (`id`, `idempotencyKey`,
  `createdAt`, `provisionalNumber`, `userId`, `companyOwner`) inchangés ; `summary` recalculé
  avec les fonctions existantes.
- **Suppression locale** : autorisée pour une saisie jamais tentée ; refusée si une autre saisie
  en attente référence son `localId` comme `client_id` ou `produit_id` ; autorisée après
  confirmation pour un élément `failed` explicitement refusé par le serveur, sans message réseau.
- **Synchronisation** : ordre client/produit → dépense → facture/devis à `createdAt` croissant ;
  remappage uniquement dans la portée `userId:companyOwner` ; corps modifié localement envoyé
  avec la même clé ; commit `queue` + `idmap` atomique ; arrêt sur 401 et sur
  `IDEMPOTENCY_EN_COURS` (409) sans perte ; refus définitif passé à `failed` sans suppression ;
  409 `IDEMPOTENCY_KEY_CONFLIT_REQUETE` ne génère jamais de nouvelle clé automatique.
- **Non-régression** : les tests existants `offline-mode.test.js` (lecture, file, total hors
  ligne, multi-société, synchronisation, reprise, 401) restent verts ; aucun calcul comptable ni
  contrat API n'est modifié.

## Boundaries

- **Always** : limiter la file aux créations `POST /clients`, `/produits`, `/depenses`,
  `/factures` ; conserver la clé d'idempotence d'un élément jusqu'à sa synchronisation ; marquer
  `attemptedAt`/`attemptCount` avant tout envoi réseau ; vérifier `userId` et `companyOwner`
  avant édition/suppression ; isoler les remappages par portée ; préserver la file à la
  déconnexion ; utiliser `PUBLIC` messages existants ; tester chaque scénario avant commit.
- **Ask first** : ajouter un type de saisie hors ligne, mettre en file une modification ou
  suppression de document déjà enregistré, modifier une route/middleware serveur, changer la
  formule de total affiché, modifier les plafonds de file.
- **Never** : mettre en file paiements, encaissements, remboursements, webhooks, authentification,
  abonnement, administration, envoi d'e-mail, conversion de devis, avoirs, ou `PUT`/`DELETE`
  d'une ressource serveur ; envoyer un identifiant `local-*` non remappé ; générer une nouvelle
  clé après une tentative ; éditer une saisie après une tentative ; supprimer une dépendance
  référencée ; écraser une copie d'une autre société ; pousser, approuver ou fusionner sans
  autorisation.

## Success Criteria

- **SC-WRITE-01 — Périmètre strict** : seuls les `POST` vers `/clients`, `/produits`,
  `/depenses`, `/factures` sont `queueable`. Toute autre méthode ou route (y compris `PUT` et
  `DELETE`) reste en ligne et échoue hors ligne avec `MSG_ACTION_ONLINE`, sans écriture dans
  `queue`. Une facture et un devis sont distingués par `body.type` (`facture` par défaut).
- **SC-WRITE-02 — Champs de cycle de vie** : chaque élément de file stocke au minimum `id`
  (`local-...`), `userId`, `companyOwner`, `path`, `method`, `body`, `idempotencyKey`,
  `createdAt`, `updatedAt`, `attemptedAt` (`null` tant qu'aucun envoi n'a commencé), `attemptCount`
  (entier ≥ 0), `status` (`pending` | `failed`), `error`, `kind`, `label`, `provisionalNumber`
  (`BROUILLON-####` pour factures/devis) et `summary`. Les anciens éléments sans ces champs sont
  lus comme non tentés (`attemptedAt = null`, `attemptCount = 0`).
- **SC-WRITE-03 — Création hors ligne et plafond** : `navigator.onLine === false` met
  immédiatement la création en file sans appel réseau, avec `attemptedAt = null` et
  `attemptCount = 0`. Au-delà de 200 éléments pour l'utilisateur (toutes sociétés), la création
  est refusée avec le message de plafond existant et aucune ligne partielle n'est écrite.
  L'échec d'écriture IndexedDB remonte `MSG_STORAGE_FAILED` et ne laisse pas d'élément partiel.
- **SC-WRITE-04 — Première tentative et coupure** : si `navigator.onLine` n'est pas faux, la
  création part en ligne avec sa clé d'idempotence. En cas d'échec réseau, de timeout ou de
  502/503/504 non JSON, elle est mise en file avec la **même** clé, `attemptedAt` renseigné et
  `attemptCount = 1` (aucune édition ultérieure possible). Un refus JSON explicite du serveur
  (400/401/403/409/422/500 JSON) est remonté à l'utilisateur et n'est pas mis en file.
- **SC-WRITE-05 — Édition locale avant tentative** : `Offline.isQueuedEditable(id)` n'est vrai
  que pour une saisie `pending`, `attemptedAt == null`, `attemptCount === 0`, appartenant à
  l'utilisateur et à la société actifs. `Offline.editQueued(id, body)` remplace le corps
  (normalisé/validé par le formulaire de la page), met à jour `summary` via les fonctions
  existantes, `updatedAt`, et conserve `id`, `idempotencyKey`, `createdAt`,
  `provisionalNumber`, `userId`, `companyOwner`. Elle ne déclenche aucun appel réseau. Pour une
  facture/devis, la somme affichée reste calculée par `documentTotal` inchangé ; le total
  définitif reste attribué par le serveur à la synchronisation.
- **SC-WRITE-06 — Suppression locale et dépendances** : `Offline.deleteQueued(id)` supprime sans
  appel réseau une saisie jamais tentée de la société active. Elle refuse tant qu'une autre
  saisie en attente de la même portée référence `id` comme `client_id` ou
  `lignes[].produit_id`, avec un message demandant de corriger ou supprimer d'abord la
  dépendance. Pour un élément `failed` (refus explicite du serveur), la suppression reste
  possible après confirmation explicite, sans transmission au serveur, afin de préserver la
  gestion de file existante.
- **SC-WRITE-07 — Tentative et verrouillage atomiques** : avant chaque envoi réseau (direct ou
  synchronisation), l'élément est marqué `attemptedAt = Date.now()` (s'il était nul),
  `attemptCount` est incrémenté et `updatedAt` mis à jour, dans une transaction IndexedDB
  terminée avant l'appel `fetch`. Une édition ou suppression concurrente est alors refusée. Le
  marquage précède le `fetch` afin qu'un crash ou une coupure ne laisse jamais une saisie
  pourtant déjà envoyée modifiable.
- **SC-WRITE-08 — Idempotence et absence de doublon** : la clé générée au moment de la création
  est envoyée dans `Idempotency-Key` pour l'essai direct comme pour tous les rejeux, y compris
  après redémarrage ou édition locale avant tentative. Elle n'est jamais régénérée
  automatiquement, y compris sur `409 IDEMPOTENCY_KEY_CONFLIT_REQUETE`. Sur
  `409 IDEMPOTENCY_EN_COURS`, l'élément reste `pending`, la boucle s'arrête et il est réessayé
  ultérieurement avec la même clé. Un rejeu réussi qui renvoie le document existant supprime
  l'élément de la file comme un succès.
- **SC-WRITE-09 — Ordre, remappage et isolation** : la synchronisation traite les éléments
  `pending` de l'utilisateur courant par `createdAt` croissant, avec priorité
  clients/produits (0), dépenses (1), factures/devis (2). Chaque envoi porte la société
  `companyOwner` de l'élément et la clé d'idempotence propre à l'élément. Les correspondances
  `localId → id réel` sont stockées dans `idmap` sous `scopeFor(item.userId, item.companyOwner) + '|' + localId`
  et ne sont jamais utilisées pour une autre portée. Un client, une ligne produit ou une
  facture rattachée à un `localId` non résolu dans sa portée passe `failed` avec un message
  explicite et n'est pas envoyé avec un identifiant local.
- **SC-WRITE-10 — Commit atomique et conservation** : en cas de succès, l'enregistrement de la
  correspondance dans `idmap` et la suppression de l'élément de `queue` sont validés dans une
  même transaction IndexedDB. Si l'écriture échoue, l'élément reste en file pour un rejeu
  idempotent sans perte de correspondance. Statut 2026-12-27 : implémenté (`txStores(['idmap',
  'queue'], 'readwrite', …)` dans `runSync`) ; si le commit échoue, la boucle s'arrête sans
  compter l'élément comme synchronisé et l'élément reste en file pour le cycle suivant avec la
  même clé. Un échec réseau laisse l'élément `pending` et arrête
  la boucle dans l'ordre ; un refus explicite du serveur (hors 401 et 409 en cours) passe
  `failed` avec le message serveur et n'est pas supprimé. Un 401 arrête la synchronisation sans
  purger la file ni les correspondances.
- **SC-WRITE-11 — Affichage des saisies en attente** : `Offline.overlayPending(path, data)` ajoute
  les saisies `pending` de la société active aux listes `/clients`, `/produits`, `/depenses`
  (en plus des listes factures/devis existantes), avec `id` local, `offline_pending: true` et les
  champs d'affichage ; pour les factures/devis, uniquement en page 1 sans filtre de statut. Aucun
  élément d'une autre société ou d'un autre utilisateur n'apparaît. Les totaux affichés des
  factures/devis en attente proviennent de `summary.total` déjà calculé, sans nouvelle formule.
- **SC-WRITE-12 — Déconnexion et non-régression** : `clearReadCache()` n'efface ni `queue` ni
  `idmap` ; la file d'un utilisateur n'est jamais synchronisée avec la session d'un autre ; les
  tests existants de file, remappage, conflit, reprise et multi-société restent verts. Aucune
  règle de facturation, TVA, remise, devise, stock, comptabilité ou sécurité n'est modifiée.

## Out of Scope (Deferred)

- Modification ou suppression hors ligne d'un client, produit, dépense, devis ou facture déjà
  enregistré sur le serveur (`PUT`/`DELETE` restent en ligne).
- Mise en file des paiements, règlements, remboursements, avoirs, conversions de devis en
  facture, envois d'e-mails/WhatsApp, partages de liens, exports, opérations d'abonnement,
  d'équipe, d'administration ou d'intégration.
- Fusion automatique de conflits de version ou résolution de deux documents créés sur deux
  appareils.
- File multi-onglets coordonnée au-delà du verrou `navigator.locks` existant et de l'idempotence
  serveur.
- Synchronisation en arrière-plan quand l'application est fermée (Background Sync).

## Open Questions

1. Faut-il autoriser l'édition locale d'une facture/devis en attente via le formulaire
   `nouvelle-facture.html` prérempli (reprise d'un brouillon local), ou limiter V1 à l'édition
   des clients/produits/dépenses et à la seule suppression des factures/devis jamais tentées ?
   La spec couvre l'édition des cinq types ; la reprise du formulaire facture est le point
   d'implémentation le plus lourd.
2. Pour un élément `failed` après réponse explicite du serveur, confirmez-vous le maintien de la
   suppression locale avec confirmation (comportement actuel du bandeau), ou faut-il la limiter
   aux seuls éléments jamais tentés ?
