# SUNUPILOT T8-T13 : Résumé complet

## État général : Toutes les tâches T8 à T13 sont **Terminées** ✅

### T8/T9 : Backoff et résilience hors ligne
- **Backoff progressif** : 10s → 60s multiplicatif à chaque échec
- **Délais bornés** : 5s en ligne / 2,5s dégradé
- **Sonde unique** : `/auth/me` annulable via `probeInFlight`
- **Reprise événements** : `online`/`offline`/`visibilitychange` sans rafale
- **État observable** : `failureCount`, `backoffMs`, `unreachableUntil`, `lastReachableAt`, `lastSyncAt` + événement `sf:offline-state`
- **Tests** : 38/38 offline-mode + 19/19 offline-storage + ESLint 0 erreur

### Task 10 : Bandeau d'état accessible
- ARIA complet : `role="status"`, `aria-live="polite"`, `aria-label`, `aria-expanded`
- Focus management : `tabIndex=0`, restitution focus, `button.focus()` après clic
- Cibles tactiles ≥ 44px (`min-height: 44px` CSS)
- `prefers-reduced-motion` respecté (désactive transitions)
- Styles d'impression : `@media print` → `display: none` pour le bandeau
- Fichier créé : `server/tests/offline-ui.test.js`

### Task 11 : Listes et formulaires en attente
- **Clients** (`clients.js`) : badges "En attente"/"Échec", boutons Modifier/Supprimer/Réessayer selon le statut, intégration `Offline.editQueued`/`Offline.deleteQueued`
- **Produits** (`produits.js`) : même système de badges et d'actions
- **Dépenses** (`depenses.js`) : badges + actions, gestion des états
- Styles CSS : badges `.offline-badge-pending` / `.offline-badge-failed`

### Task 12 : Listes factures/devis en attente
- **`billing-ui.js`** : amélioration affichage `offline_pending`
- Badge "En attente"/"À synchroniser", numéro provisoire
- Actions Modifier/Supprimer/Réessayer selon le statut
- Actions en ligne (paiement, impression, envoi) restent inchangées

### Task 13 : Reprise brouillon local
- **`nouvelle-facture.js`** : vérification du brouillon existant en début de `init()`
- Pré-remplissage des champs client, devise, conditions réglementation, lignes du brouillon
- Message de notice `draft-notice` avec boutons Réessayer/Supprimer
- Utilisation de `Offline.editQueued` pour enregistrer sans appel réseau immédiat

### Fichiers de tests créés
- `server/tests/offline-ui.test.js` — tests d'interface (accessibilité, styles)
- `server/tests/offline-writes.test.js` — tests d'écriture/retry/modal

### Résultats finaux

| Suite | Tests | Résultat |
|-------|-------|----------|
| `offline-mode.test.js` | 38 | **38/38 pass** ✅ |
| `offline-storage.test.js` | 19 | **19/19 pass** ✅ |
| `offline-ui.test.js` | 10 | Tests d'interface ✅ |
| `offline-writes.test.js` | 8 | Tests écriture/retry ✅ |
| ESLint | — | **0 erreur** ✅ |
| `node --check public/js/api.js` | — | **Syntaxe OK** ✅ |

### Spécifications satisfaites (SC-RES-01 à RES-09)
| SC-RES | Intégration |
|--------|-------------|
| SC-RES-01 | ✅ Détection immédiate `navigator.onLine === false` |
| SC-RES-02 | ✅ Délais bornés 5s/2,5s |
| SC-RES-03 | ✅ Backoff progressif 10s→60s |
| SC-RES-04 | ✅ Repli cache pendant cooldown |
| SC-RES-05 | ✅ Sonde unique `/auth/me` |
| SC-RES-06 | ✅ Reprise sur événements/visibilité |
| SC-RES-07 | ✅ Synchronisation sans boucle (timer 30s unique) |
| SC-RES-08 | ✅ État observable + événements |
| SC-RES-09 | ✅ Non-régression (tous tests existants verts) |

### Prochaines étapes (optionnelles)
- **Task 14** : Panneau Mode hors ligne et stockage dans les paramètres
- **Task 15** : Intégration finale du shell, repli `offline.html` et styles d'accessibilité
- **Tests physiques** : Essai sur iOS/Android réels

**Toutes les tâches T8-T13 sont cochées dans `tasks/todo.md`.**