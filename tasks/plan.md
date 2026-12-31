# Implementation Plan: Mode hors ligne SUNUPILOT — V1

Source specs :
- `spec/capability-map.md`
- `spec/SPEC-offline-storage.md`
- `spec/SPEC-offline-navigation.md`
- `spec/SPEC-offline-prefetch.md`
- `spec/SPEC-offline-writes.md`
- `spec/SPEC-offline-resilience.md`
- `spec/SPEC-offline-ui.md`

## Overview

Construire le mode hors ligne après une première connexion sur le socle existant
(`public/js/api.js`, IndexedDB `sunupilot-offline`, `public/sw.js` et pages métier), en quatre
incréments : fondations stockage/navigation, préchargement multi-société + file d'écriture,
résilience réseau, puis interface. Aucun calcul de facturation, TVA, remise, solde, numérotation
légale, contrat API, règle SYSCOHADA/OHADA ni contrôle de sécurité n'est modifié. Toute évolution
de contrat serveur serait hors plan et soumise à une décision explicite avec test dédié.

## Décisions d'architecture

- **Un seul moteur hors ligne** : toute logique IndexedDB, file, reprise et préchargement reste
  dans l'IIFE `Offline` de `public/js/api.js` ; les pages ne touchent jamais IndexedDB.
- **Stockage additif v2** : `sunupilot-offline` passe en version 2 ; `reads`, `queue` et `idmap`
  existants sont conservés, un store `meta` est ajouté. Les clés de lecture
  `"<userId>:<companyOwner>|<path>"` restent compatibles.
- **Portée explicite** : lecture/écriture de cache reçoivent explicitement
  `{ userId, companyOwner }` pour le préchargement. Une société cible n'écrit jamais
  `sf_company_owner` et ne réutilise jamais les en-têtes de la société active.
- **Préchargement isolé de l'état actif** : plan borné par société, concurrence 2, single-flight,
  déclenchement au repos uniquement, arrêt propre sur 401/quota/réseau, reprise partielle.
- **File avant tout envoi** : `attemptedAt`/`attemptCount` sont marqués dans IndexedDB avant le
  `fetch`. Édition/suppression locales réservées aux saisies jamais tentées ; clé d'idempotence
  et numéro provisoire conservés ; commit atomique `queue` + `idmap` ; aucune nouvelle route
  serveur, aucun `PUT`/`DELETE` mis en file.
- **Résilience conservatrice** : délais bornés 5 s / 2,5 s, disque d'échec 10 s → 60 s, repli
  cache immédiat en mode dégradé, sonde unique sans effet de bord, erreurs JSON toujours remontées.
- **UI progressive** : bandeau rendu par `Offline` via événements ; pages métier consommatrices
  de l'API `Offline` ; panneau stockage dans `parametres.html` via un nouveau script ajouté au
  shell. Aucun script inline, styles dans les tokens existants.
- **Tests d'abord** : chaque tâche ajoute ou met à jour un test ciblé avant le code, puis exécute
  les tests existants (`offline-mode.test.js`, `pwa-assets.test.js`) sans affaiblir leurs attentes.

## Hypothèses de plan issues des questions ouvertes des specs

Ces propositions sont retenues par défaut pour permettre le découpage ; elles doivent être
contredites avant l'implémentation si nécessaire :

1. `/pro/company-context` est préchargé uniquement pour ses champs `devise` et
   `fuseau_horaire`, dans la portée privée utilisateur+société, sans modifier l'en-tête serveur
   `Cache-Control: private, no-store`.
2. Plafonds de préchargement : 5 pages clients, 5 pages produits, 1 page dépenses
   (`limite=200`), 3 pages factures, 3 pages devis, 10 détails de documents, concurrence 2.
3. Édition d'une facture/devis jamais tenté via `nouvelle-facture.html?brouillon=<localId>` ;
   suppression locale confirmée maintenue pour un élément `failed` déjà refusé par le serveur.
4. Résilience : `ONLINE_READ_TIMEOUT_MS = 5000`, `DEGRADED_READ_TIMEOUT_MS = 2500`, backoff
   exponentiel 10 s → 60 s, sonde `/auth/me`.
5. Interface : nouvelle entrée « Hors ligne » dans la navigation de `parametres.html` ; les
   actions strictement en ligne conservent leur apparence actuelle et affichent
   `MSG_ACTION_ONLINE` au clic hors ligne (pas de passe globale de désactivation).

## Graphe de dépendances et ordre d'implémentation

```
T1 Migration IDB v2 + portées/meta
 ├── T2 Cache lecture borné (TTL/quota/éviction/stats)
 │    ├── T4 Préchargement - portée + métadonnées sociétés
 │    │    └── T5 Préchargement - plan borné + ordonnancement
 │    └── T6 File - cycle de vie + édition/suppression locales
 │         └── T7 File - sync atomique/idempotence/overlay
 └── T3 Service worker + pages préchargées
      └── T5 (navigation prérequise au repli)
           └── T8 Résilience - timeouts/circuit/repli/sonde
                └── T9 Résilience - reprise/état/événements
                     └── T10 Bandeau accessible
                          ├── T11 Listes clients/produits/dépenses
                          │    └── T12 Listes factures/devis + garde en ligne
                          │         └── T13 Reprise brouillon facture/devis
                          └── T14 Panneau stockage paramètres
                               └── T15 Shell final + repli offline.html/CSS
```

Exécution séquentielle : `public/js/api.js` et les fichiers de test `offline-ui.test.js`,
`offline-writes.test.js`, etc. sont partagés par plusieurs tâches. Aucune parallélisation sur ces
fichiers sans coordination ; seules des revues/tests indépendants peuvent être lancés en parallèle.

## Task List

### Phase 1 — Socle stockage et navigation

- [x] **T1** Migration IndexedDB v2, portées et métadonnées utilisateur
- [x] **T2** Politique de cache lecture bornée (TTL, quota, éviction, statistiques, purge)
- [x] **T3** Service worker : page paramètres préchargée et couverture de navigation renforcée

### Checkpoint : Fondations

- [ ] `offline-storage.test.js`, `offline-mode.test.js` et `pwa-assets.test.js` verts
- [ ] Migration v1 → v2 sans perte, lecture/écriture isolées par compte et société
- [ ] Revue humaine avant de construire le préchargement et la file

### Phase 2 — Préchargement multi-société et file d'écriture

- [x] **T4** Préchargement : helpers de portée explicite et métadonnées des sociétés
- [ ] **T5** Préchargement : plan borné pour toutes les sociétés et ordonnancement au repos
- [ ] **T6** File : cycle de vie, marquage de tentative, édition/suppression locales
- [ ] **T7** File : synchronisation atomique, idempotence, remappage et overlay dépenses

### Checkpoint : Préchargement et écritures

- [ ] `offline-prefetch.test.js` et `offline-writes.test.js` verts
- [ ] Aucune mutation de `sf_company_owner`, isolation multi-société prouvée
- [ ] Édition impossible après tentative, clé d'idempotence jamais régénérée
- [ ] Revue humaine avant la résilience

### Phase 3 — Résilience

- [ ] **T8** Timeouts courts, disque d'échec, repli cache immédiat et sonde unique
- [ ] **T9** Reprise sur événements/visibilité, ordonnanceur de synchronisation et état observable

### Checkpoint : Résilience

- [ ] `offline-resilience.test.js` et `offline-mode.test.js` verts
- [ ] Hors-ligne immédiat sans `fetch`, erreurs JSON jamais masquées, pas de boucle de sonde/sync
- [ ] Revue humaine avant l'interface

### Phase 4 — Interface

- [ ] **T10** Bandeau d'état accessible et actions de file
- [ ] **T11** Listes et formulaires en attente : clients, produits, dépenses
- [ ] **T12** Listes factures/devis en attente et garde des actions strictement en ligne
- [ ] **T13** Reprise d'un brouillon local facture/devis via `nouvelle-facture.html`
- [ ] **T14** Panneau « Mode hors ligne et stockage » dans les paramètres
- [ ] **T15** Intégration finale du shell, repli `offline.html` et styles d'accessibilité

### Checkpoint : Interface

- [ ] `offline-ui.test.js`, `pwa-assets.test.js` et vérifications statiques verts
- [ ] Contrôles 320 px, intermédiaires, desktop, zoom 200 %, clavier/lecteur d'écran, impression
- [ ] Essai téléphone iOS/Android physique pour tout comportement tactile ; consigner ce qui
      n'a pas pu être exécuté

### Checkpoint : Livraison V1

- [ ] `cd server; npm test` exécuté ; échecs préexistants `account-export.test.js` et
      `currency-lock-concurrency.test.js` distingués explicitement le cas échéant
- [ ] `node --check` et ESLint ciblé passés sur les fichiers modifiés
- [ ] Tous les critères `SC-*` des specs tracés vers au moins un test ou une preuve de recette
- [ ] Aucun calcul comptable/facturation, contrat API, migration destructive ou secret touché
- [ ] Revue humaine et autorisation avant commit/push/PR ; pas de fusion automatique

## Risks and Mitigations

| Risque | Impact | Mitigation |
|---|---|---|
| La migration v2 ou les transactions multi-stores cassent la file existante | Élevé | Migration additive, tests v1→v2 et transactions atomiques avec faux IndexedDB ; ne jamais effacer `queue`/`idmap` |
| Le quota IndexedDB ou une écriture concurrente évince des données utiles | Élevé | Budget par utilisateur, TTL, éviction limitée aux `reads` de la même portée, validation des portées avant écriture |
| La synchronisation envoie deux fois ou perd un remappage | Élevé | Marquage avant `fetch`, clé conservée, commit `queue`+`idmap` atomique, tests de rejeu et d'échec d'écriture |
| Le préchargement modifie la société active ou mélange les en-têtes | Élevé | Requêtes et cache à portée explicite, test d'invariance `sf_company_owner` et en-têtes par société |
| Les timeouts courts dégradent l'expérience sur réseau lent | Moyen | Valeurs paramétrées centralisées, mode dégradé plus court, sonde/backoff, tests et question ouverte sur le délai |
| Un test existant dépend d'une ancienne constante ou d'un ancien comportement | Moyen | Lire les tests avant modification, préserver les attentes, signer toute adaptation dans la tâche concernée |
| Les tests navigateur/visuels lourds ou appareils physiques sont indisponibles | Moyen | Tests Node/DOM simulé + contrôles manuels documentés ; ne jamais déclarer « validé » un contrôle non exécuté |
| Le panneau paramètres ou le nouveau script casse le shell hors ligne | Moyen | Ajout au `SHELL_FILES`, bump `CACHE_NAME`, tests `pwa-assets.test.js` avant/après |
| Le périmètre glisse vers paiements, documents synchronisés ou administration | Élevé | Hors-périmètre explicite dans les specs ; refus des tâches non tracées, toute extension passe par delta spec |

## Parallelization Opportunities

- **Séquentiel obligatoire** : toutes les tâches touchant `public/js/api.js` (T1, T2, T4–T10) et
  les fichiers de test partagés ; les bumps de cache/service worker (T3, T15).
- **Parallélisable après le socle** : rédaction/relecture de tests indépendants ou revue de code
  par un agent en lecture seule ; à défaut, exécution séquentielle task par task.
- **Coordination requise** : `offline-ui.test.js` partagé par T10–T14 ; `offline-prefetch`
  dépend de la portée explicite de T4 et de la navigation de T3.

## Verification and Reporting

Commandes de référence par tâche :

```powershell
cd server
node --test --test-concurrency=1 tests/<fichier-cible>.test.js tests/offline-mode.test.js tests/pwa-assets.test.js
cd ..
node --check public/js/api.js
npx --yes --package=eslint@10.15.0 eslint public/js/api.js server/tests/<fichier-cible>.test.js
```

À la fin de chaque checkpoint : résumer les tests exécutés, les preuves, les risques, les fichiers
concernés et les contrôles non exécutés. Ne pas pousser, merger, approuver ou fermer de PR sans
autorisation explicite ; ne jamais toucher `main` ni la PR #494.

## Open Questions

Les cinq hypothèses de plan ci-dessus restent ouvertes à contradiction avant implémentation. Si
elles sont confirmées telles quelles, aucune modification de spec préalable n'est nécessaire ;
sinon, mettre à jour la spec concernée puis le plan avant de coder.
