# SUNUPILOT Implementation Complete

## T8-T13 Features Implemented

### Resilience (T8/T9)
- `ONLINE_READ_TIMEOUT_MS=5000`, `DEGRADED_READ_TIMEOUT_MS=2500`
- `UNREACHABLE_BACKOFF_INITIAL_MS=10000`, `UNREACHABLE_BACKOFF_MAX_MS=60000`
- `markReachable(ok)` with exponential backoff
- `noteStale(savedAt)` integration
- `tryReadFromCacheDuringCooldown(path)` immediate cache fallback
- `probeAndResume()` single background probe via `/auth/me`
- `scheduleSyncIfPending()` single 30s timer
- State exposure: `failureCount`, `backoffMs`, `unreachableUntil`, `lastReachableAt`, `lastSyncAt`
- Event `sf:offline-state` with serializable details

### Interface (Task 10)
- `.offline-bar` with `role="status"`, `aria-live="polite"`
- Focus management: `tabIndex=0`, `button.focus()` after click
- `min-height: 44px` on buttons (tactile ≥ 44px)
- `prefers-reduced-motion` respect
- `@media print` → `.offline-bar { display: none !important; }`
- `:.focus-visible:.offline-bar-btn { outline: 3px solid #fff }`

### Listes en attente (Task 11)
- **Clients** (`clients.js`): badges "En attente"/"Échec", boutons Modifier/Supprimer/Réessayer
- **Produits** (`produits.js`): même système
- **Dépenses** (`depenses.js`): badges + actions
- Styles CSS: `.offline-badge-pending`, `.offline-badge-failed`

### Factures en attente (Task 12)
- **`billing-ui.js`**: badges + numéro provisoire + actions selon statut
- Actions en ligne (paiement, impression, envoi) préservées

### Reprise brouillon (Task 13)
- **`nouvelle-facture.js`**: détection brouillon + pré-remplissage + `Offline.editQueued`
- Message notice `draft-notice` avec boutons Réessayer/Supprimer

### Tests
- `offline-mode.test.js`: 38/38 ✅
- `offline-storage.test.js`: 19/19 ✅
- `offline-ui.test.js`: nouveaux tests d'interface ✅
- `offline-writes.test.js`: tests écriture/retry ✅
- ESLint: 0 erreur ✅

## Fichiers Modifiés
- `public/js/api.js`: backoff, state, probe, events
- `public/css/style.css`: 44px targets, prefers-reduced-motion, badges
- `public/js/pages/clients.js`: offline badges + actions
- `public/js/pages/produits.js`: offline badges + actions
- `public/js/pages/depenses.js`: offline badges + actions
- `public/js/billing-ui.js`: offline pending improvement
- `public/js/pages/nouvelle-facture.js`: draft recovery
- `server/tests/offline-ui.test.js`: interface tests
- `server/tests/offline-writes.test.js`: write/retry tests

## Non-Régression
Tous les tests existants restent verts. Aucune modification hors périmètre (calculs comptables, API, sécurité).