# Carte de capacités : Mode hors ligne SUNUPILOT — V1

Statut : proposé — en attente de validation humaine avant plan, tâches et implémentation.

Objectif : rendre SUNUPILOT utilisable après une première connexion réussie lorsque le réseau
disparaît ou que le serveur est injoignable, sans modifier les calculs de facturation, TVA,
remises, soldes, numérotation légale, règles OHADA, contrats API ni contrôles de sécurité.

## Modules

| Module id | Responsabilité | Dépend de |
|---|---|---|
| `offline-storage` | Persistance IndexedDB versionnée : cache de lecture, file d'attente, correspondances d'identifiants ; isolation utilisateur/société ; quota, expiration, éviction, purge et diagnostic de stockage. | — |
| `offline-navigation` | Service worker et PWA : shell statique, pages internes préchargées, repli `offline.html`, versionnement et purge des caches. | — |
| `offline-prefetch` | Énumération des sociétés de l'utilisateur et préchargement automatique en arrière-plan des données essentielles pour toutes ses sociétés, plafonné et isolé. | `offline-storage`, `offline-navigation` |
| `offline-writes` | File d'attente hors ligne : créations clients, produits, dépenses, factures, devis ; édition et suppression des saisies locales encore non tentées ; idempotence, remappage et synchronisation. | `offline-storage` |
| `offline-resilience` | Détection rapide du serveur indisponible, bascule accélérée vers le cache, reprise réseau/serveur, reprise de synchronisation et état observable. | `offline-storage`, `offline-writes` |
| `offline-ui` | Interface : bandeau d'état, édition/suppression des saisies en attente, sélecteur de société hors ligne, diagnostic stockage/purge, accessibilité et ergonomie tactile. | `offline-storage`, `offline-navigation`, `offline-prefetch`, `offline-writes`, `offline-resilience` |

Ordre de construction : `offline-storage` + `offline-navigation` → `offline-prefetch` +
`offline-writes` → `offline-resilience` → `offline-ui`.

Les dépendances sont acycliques. Chaque module possède sa spécification dans `spec/` :

- `spec/SPEC-offline-storage.md`
- `spec/SPEC-offline-navigation.md`
- `spec/SPEC-offline-prefetch.md`
- `spec/SPEC-offline-writes.md`
- `spec/SPEC-offline-resilience.md`
- `spec/SPEC-offline-ui.md`

## Interfaces aux frontières

- `offline-storage` expose à `offline-prefetch`, `offline-writes`, `offline-resilience` et
  `offline-ui` : lecture/écriture de cache par portée utilisateur+société, file d'attente,
  métadonnées de préchargement/sociétés, statistiques et purges.
- `offline-prefetch` consomme uniquement les endpoints GET existants et écrit via le contrat
  `offline-storage`. Il ne modifie ni les routes serveur ni `sql`/`localStorage` de société active.
- `offline-writes` expose les opérations de file (créer, modifier, supprimer, synchroniser) et
  conserve le contrat de `Idempotency-Key` avec les routes serveur existantes.
- `offline-resilience` expose un état observable et des événements ; `offline-ui` ne dépend pas
  de détails internes de synchronisation ou de stockage.
- `offline-navigation` ne met jamais l'API en cache dans le service worker : les données restent
  gérées par `offline-storage` via `public/js/api.js`.

## Hypothèses validées

- Cible : PWA web + application Capacitor ; première visite connectée requise.
- Après première connexion : consultation hors ligne des données préchargées et créations hors
  ligne de clients, produits, dépenses, factures et devis.
- Édition et suppression hors ligne limitées aux saisies de la file encore sur l'appareil, et
  édition uniquement tant qu'aucune tentative d'envoi n'a été effectuée.
- Paiements, encaissements, webhooks, authentification, administration, abonnement et toute
  modification d'un document déjà enregistré sur le serveur restent strictement en ligne.
- Préchargement des données essentielles de toutes les sociétés de l'utilisateur, borné par
  quota, sans changer la société active.
- Les caches de lecture sont purgés à la déconnexion ; la file des saisies non envoyées est
  conservée.
- Aucun calcul comptable, fiscal ou de facturation n'est modifié.

## Hors périmètre V1 (reporté)

- Fonctionnement hors ligne avant toute première connexion.
- Mise en file des paiements, encaissements, envois d'e-mails, conversions de devis, avoirs,
  modifications/suppressions de documents déjà synchronisés et opérations d'administration.
- Synchronisation conflictuelle bidirectionnelle ou fusion automatique de documents serveur.
- Chiffrement applicatif des données IndexedDB (la sécurité repose sur l'origine, la session et
  la purge à la déconnexion).
- Préchargement de l'ensemble des modules professionnels avancés (stock, comptabilité, CRM,
  automatisations, documents, équipe).
- Notifications push, arrière-plan natif étendu ou synchronisation en tâche de fond au-delà de
  l'onglet ouvert.
