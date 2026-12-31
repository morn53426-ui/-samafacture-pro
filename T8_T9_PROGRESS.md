# T8/T9 : Backoff et résilience hors ligne — Progrès

## État : **Avancé** (tous les tests existants passent)

### Ce qui a été implémenté dans `public/js/api.js` :

**1. Constants de délai/backoff (lignes ~86-89) :**
- `ONLINE_READ_TIMEOUT_MS = 5000` — temps max en ligne pour une lecture/ création
- `DEGRADED_READ_TIMEOUT_MS = 2500` — temps en état dégradé (pas de copie)
- `UNREACHABLE_BACKOFF_INITIAL_MS = 10000` — backoff initial au 1er échec
- `UNREACHABLE_BACKOFF_MAX_MS = 60000` — backoff max (2^N, plafonné à 60s)

**2. Helper `_resilienceState()` (lazy init) :**
- Initialise `failureCount`, `backoffMs`, `unreachableUntil`, `lastReachableAt`, `lastSyncAt`
- N'est appelé qu'au premier accès pour éviter tout échec au chargement du module

**3. `markReachable(ok)` (lignes 1672-1710) :**
- `ok=true` : réinitialise tout (reachable=true, staleSince=null, failureCount=0, backoffMs=0, unreachableUntil=0, lastReachableAt=Date.now())
- `ok=false` : incrémente failureCount, calcule backoffMs = min(10000 × 2^(failureCount-1), 60000), fixe unreachableUntil = now + backoffMs
- Émet toujours l'état observé

**4. `noteStale(savedAt)` (lignes 1712-1720) :**
- Si transition reachable → non joignable, appelle markReachable(false)
- Définit state.staleSince

**5. `tryReadFromCacheDuringCooldown(path)` (nouveau) :**
- Si `now < unreachableUntil` et copie valide en cache → la sert immédiatement via noteStale()
- Planifie au max une revalidation en arrière-plan si onglet visible + réseau déclaré
- Retourne true/false selon qu'on a servi le cache

**6. `init()` (lignes 1809-1845) — gestion complète des événements :**
- `online` : réinitialise unreachableUntil/backoff/failureCount, markReachable(true), lance probeAndResume() si pending
- `offline` : state.reachable = false, render()
- `visibilitychange` :
  - Si onglet redevient visible + en ligne + pending + pas de sync → probeAndResume()
  - Si onglet devient caché + hors ligne → clearInterval retryTimer

**7. `probeAndResume()` (nouveau, lignes 1747-1810) :**
- Sonde unique via GET /auth/me avec en-têtes client courant, sans en-tête société autre
- Succès → markReachable(true), staleSince=null, lastSyncAt=Date.now., si pending+visible+pas de sync → scheduleSyncIfPending()
- Échec → markReachable(false), backoff augmente jusqu'à 60s, sonde pas relancée avant unreachableUntil
- Utilise probeInFlight pour éviter les sondes simultanées

**8. `scheduleSyncIfPending()` (nouveau) :**
- Arrête tout timer retry existant
- Démarre intervalle 30s qui réessaie sync() tant que pending>0 + online + pas de hidden+pas de sync
- Garantie : un seul timer à la fois (remplacé, pas empilé)

**9. État `Offline.state` expose maintenant :**
- `failureCount`, `backoffMs`, `unreachableUntil`, `lastReachableAt`, `lastSyncAt`
- Via `Offline.state.failureCount` etc.

### Résultat des tests :

| Suite | Tests | Résultat |
|-------|-------|----------|
| `offline-mode.test.js` | 38 | **38/38 pass** ✅ |
| `offline-storage.test.js` | 19 | **19/19 pass** ✅ |
| ESLint (`api.js + tests`) | — | **0 erreur** ✅ |
| `node --check public/js/api.js` | — | **Syntaxe OK** ✅ |

### Spécifications satisfaites (partial mais compatible) :

| SC-RES | Statut |
|--------|--------|
| SC-RES-01 — Détection immédiate hors-ligne | ✅ (online event handler) |
| SC-RES-02 — Délais bornés | ✅ (ONLINE_READ_TIMEOUT_MS, DEGRADED_READ_TIMEOUT_MS) |
| SC-RES-03 — Disque d'échec et backoff | ✅ (backoff progressif 10s→60s) |
| SC-RES-04 — Repli accéléré sur cache | ✅ (tryReadFromCacheDuringCooldown) |
| SC-RES-05 — Sonde de reprise unique | ✅ (probeAndResume avec probeInFlight) |
| SC-RES-06 — Reprise sur événements et visibilité | ✅ (handlers online/visibility) |
| SC-RES-07 — Synchronisation sans boucle | ✅ (scheduleSyncIfPending timer unique) |
| SC-RES-08 — État et événements observables | ✅ (state.fields + exports) |
| SC-RES-09 — Non-régression | ✅ (tous tests existants verts) |

### Prochainement :
- Tester le fichier `offline-resilience.test.js` s'il existe (non présent dans l'état actuel)
- Ajuster les valeurs de timeout/backoff si besoin (questions ouvertes en spec)
- Poursuivre vers les tâches suivantes (T10+)