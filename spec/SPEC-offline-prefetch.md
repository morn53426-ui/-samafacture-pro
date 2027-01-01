# Spec: Mode hors ligne SUNUPILOT — offline-prefetch — V1

Statut : proposé — en attente de validation humaine.
Module : `offline-prefetch` · Dépend de : `offline-storage`, `offline-navigation` · Carte :
`spec/capability-map.md`.

## Objective

Précharger automatiquement, après une première connexion réussie, les données essentielles de
toutes les sociétés accessibles par l'utilisateur, afin que le passage hors ligne ou la coupure
du serveur laisse chaque société consultable sans attendre un nouvel accès réseau. Le
préchargement est borné, reprend après échec partiel et n'altère jamais la société active, les
calculs métier ni les contrats API.

Le module possède l'énumération des sociétés, le plan de requêtes GET par société, les plafonds
de pagination, l'ordonnancement au repos, la reprise et les métadonnées de progression. Il
s'appuie sur `offline-storage` pour l'écriture isolée par utilisateur et société et sur les
routes GET existantes sans les modifier.

## Tech Stack

- Navigateur : `fetch` GET same-origin avec `X-SF-Company-Owner` explicite, `AbortController`,
  `requestIdleCallback` (repli `setTimeout`), Page Visibility, `navigator.onLine`.
- Application : `public/js/api.js` (module `Offline` : nouvelle API de préchargement et accès
  stockage par portée explicite), sans dépendance supplémentaire.
- Contrats serveur existants uniquement :
  - `GET /pro/team/companies` → `{ entreprises, entreprise_active, permissions }`
  - `GET /pro/company-context` → `{ devise, fuseau_horaire }`
  - `GET /pro/warehouses` → `{ entrepots }`
  - `GET /dashboard`
  - `GET /clients?page=<n>`, `GET /produits?page=<n>`
  - `GET /depenses?limite=200` (défaut 200, maximum 500)
  - `GET /factures?type=facture|devis&page=<n>`
  - `GET /factures/:id` → `{ facture, lignes, paiements, qr_code, verify_url, issuer }`
- Tests : Node.js 22+ (`node:test`), harnais `vm` + IndexedDB simulée existant, faux
  minuteur / `requestIdleCallback` injectable, `fetch` simulé enregistrant en-têtes et URL.

## Commands

```powershell
cd server
node --test --test-concurrency=1 tests/offline-mode.test.js tests/offline-storage.test.js tests/offline-prefetch.test.js
node --test --test-concurrency=1 tests/pwa-assets.test.js
cd ..
node --check public/js/api.js
node --check public/js/pwa.js
npx --yes --package=eslint@10.15.0 eslint public/js/api.js public/js/pwa.js server/tests/offline-prefetch.test.js
```

La recette finale exécute aussi `cd server; npm test` et distingue les échecs préexistants hors
périmètre (`account-export.test.js`, `currency-lock-concurrency.test.js`).

## Project Structure

- `public/js/api.js` — plan de préchargement, énumération des sociétés à partir de
  `/pro/team/companies`, lecture/écriture de cache par portée explicite, reprise et événements.
- `public/js/pwa.js` ou point d'amorçage de page existant — déclenchement du préchargement au
  repos après authentification confirmée, sans bloquer le rendu.
- `server/tests/offline-prefetch.test.js` — nouveaux tests : portées, en-têtes, pagination
  plafonnée, pannes partielles, quota, annulation, reprise, absence de mutation de société.
- `server/tests/offline-mode.test.js` — tests existants de cache/lecture à préserver.
- `server/tests/helpers/` non requis si le harnais local au test suffit.

## Code Style

Fonctions courtes dans l'IIFE `Offline`, noms de domaine en français, commentaires sur les
invariants d'isolation et de non-mutation. Exemple indicatif du contrat interne :

```js
// La société cible est passée explicitement : jamais lue depuis localStorage pendant un
// préchargement, et jamais écrite dans localStorage ni dans l'état de la société active.
async function prefetchCompany(target, signal) {
  const headers = { 'Content-Type': 'application/json', 'X-SF-Client': clientType() };
  if (target.companyOwner) headers['X-SF-Company-Owner'] = target.companyOwner;
  const data = await fetchJson('/dashboard', headers, signal);
  await cacheWriteInScope(target.userId, target.companyOwner, '/dashboard', data);
}
```

Le code doit réutiliser `pathOnly`, `scopeFor`, `isCacheable`, `NEVER_CACHE` et les constantes de
`offline-storage` ; aucune règle de calcul de montant n'est dupliquée.

## Testing Strategy

- **Tests unitaires avec faux réseau et IndexedDB en mémoire** : vérifier chaque requête (méthode
  GET uniquement, en-têtes, absence d'en-tête pour l'espace personnel), les clés de portée
  `"<userId>:<companyOwner>|<path>"` et l'isolation entre utilisateurs et sociétés.
- **Tests de contrat de lecture** : les réponses simulées respectent les formes listées ci-dessus
  (notamment `pagination.total_pages`) ; le plan s'arrête à `total_pages` ou au plafond.
- **Tests d'échec** : 401 interrompt tout le préchargement sans purger la file ; 403/404 sur une
  société n'empêchent pas les autres ; erreur réseau/timeout/5xx non JSON passe le statut en
  partiel sans effacer les copies précédentes ; quota atteint arrête proprement.
- **Tests de cycle de vie** : non-déclenchement hors connexion, non-déclenchement sans session,
  single-flight, annulation à la déconnexion ou au changement d'utilisateur, reprise d'un état
  partiel, pas de requête concurrente au-delà de `PREFETCH_CONCURRENCY = 2`.
- **Non-régression** : `offline-mode.test.js` et `pwa-assets.test.js` restent verts ; aucun
  contrat API ni calcul de facture n'est modifié.

## Boundaries

- **Always** : porter explicitement `X-SF-Company-Owner` pour chaque société cible ; écrire les
  copies dans la portée `userId` + `companyOwner` correspondante ; ne jamais modifier
  `sf_company_owner`, `localStorage` de société, l'état actif de `Offline.state` (hors compteur
  interne de préchargement) ni déclencher `sf-company-changed` ; plafonner les pages et les
  détails ; vérifier les portées à chaque écriture ; respecter `NEVER_CACHE` et `isCacheable` ;
  tester au moins une société membre et une société personnelle.
- **Ask first** : ajouter ou retirer un endpoint essentiel du plan ; modifier les plafonds de
  pages/détails/concurrence ; changer la stratégie `Cache-Control` de `/pro/company-context` ou
  une route serveur ; ajouter une dépendance ; étendre le préchargement aux modules avancés.
- **Never** : envoyer des requêtes autres que GET ; appeler une route mutante ou d'administration ;
  sauvegarder des secrets, jetons, permissions, réponses d'erreur ou liens signés ; mélanger les
  sociétés dans une même copie ; utiliser le cache d'une autre société pour répondre à la société
  active ; rendu bloquant ou spinner plein écran lié au préchargement ; supprimer les données
  existantes en cas d'échec de préchargement.

## Success Criteria

- **SC-PREF-01 — Énumération et portée** : après authentification, le module lit
  `/pro/team/companies` et construit la liste des cibles : espace personnel (`companyOwner: ''`)
  + chaque entrée `entreprises` avec `id` converti en chaîne. La liste est stockée dans `meta`
  pour l'utilisateur courant uniquement (identifiant, nom, rôle, source, indicateur principal) ;
  aucune autre donnée de réponse n'y est conservée. Les sociétés en double sont dédupliquées par
  identifiant.
- **SC-PREF-02 — En-tête et société active invariante** : pour une société cible non personnelle,
  chaque requête porte `X-SF-Company-Owner: <id>`; pour l'espace personnel, aucun en-tête
  `X-SF-Company-Owner`. Pendant et après le préchargement, `localStorage.getItem('sf_company_owner')`,
  la valeur de `Offline.state` autre que les compteurs de préchargement et le rendu de la page
  restent inchangés. Aucun événement `sf-company-changed` n'est émis.
- **SC-PREF-03 — Plan essentiel borné par société** : pour chaque cible, dans un ordre
  reproductible, le plan exécute au maximum :
  1. `/dashboard` (1) ;
  2. `/pro/company-context` (1) ;
  3. `/pro/warehouses` (1) ;
  4. `/clients?page=1..5` (5 pages maximum, arrêt à `pagination.total_pages`) ;
  5. `/produits?page=1..5` (5 pages maximum, arrêt à `pagination.total_pages`) ;
  6. `/depenses?limite=200` (1) ;
  7. `/factures?type=facture&page=1..3` (3 pages maximum, arrêt à `total_pages`) ;
  8. `/factures?type=devis&page=1..3` (3 pages maximum, arrêt à `total_pages`) ;
  9. `/factures/:id` pour au maximum 10 documents distincts de la première page de chaque type
     (5 factures et 5 devis au plus), uniquement si la liste correspondante a été chargée.
  Un total supérieur à 5 pages de clients/produits ou 3 pages de documents n'est pas préchargé
  au-delà des plafonds ; l'utilisateur peut charger les pages suivantes en ligne normalement.
- **SC-PREF-04 — Isolation stricte** : chaque copie est écrite avec la portée
  `scopeFor(cible.userId, cible.companyOwner)` ; une lecture de la société active ne retourne
  jamais une copie d'une autre société ni d'un autre utilisateur. Les réponses utilisant des
  identifiants d'une autre portée ne sont pas écrites.
- **SC-PREF-05 — Non-blocage et ordonnancement** : le préchargement ne démarre qu'après une
  session confirmée, quand l'application est visible et en ligne, au repos (`requestIdleCallback`
  avec délai de repli borné) et hors d'une synchronisation active. Il existe un seul cycle par
  utilisateur à la fois (single-flight). La concurrence réseau est limitée à 2 requêtes et le
  module cède le thread entre les requêtes ; le rendu et la navigation ne l'attendent jamais.
- **SC-PREF-06 — Pannes partielles et reprise** : une erreur réseau, un timeout, un statut 5xx ou
  un quota atteint passe le statut global à `partial` (ou `storage-full`) et conserve toutes les
  copies déjà valides. Une erreur 403/404 sur une société marque uniquement cette société comme
  ignorée et continue les suivantes. Un 401 arrête le cycle, positionne l'état d'authentification
  requis et ne lance aucune nouvelle requête. Les cycles suivants (au repos, retour en ligne ou
  prochaine ouverture) reprennent les cibles/pages non terminées sans redemander les pages déjà
  complètes tant que la liste de sociétés n'a pas changé.
- **SC-PREF-07 — Offline d'abord, pas de rafale** : `navigator.onLine === false`, un onglet caché,
  une session absente ou un état déjà hors service avec backoff actif n'enclenchent aucune requête
  de préchargement. Au retour en ligne, un seul cycle est planifié. Les échecs de préchargement
  n'affichent pas de toast d'erreur agressif et ne modifient pas `staleSince` de la page active.
- **SC-PREF-08 — Métadonnées et diagnostic** : `meta` contient par utilisateur la dernière liste
  de sociétés et un résumé de préchargement (`status`, `startedAt`, `completedAt`,
  `companies: { [owner]: { status, fetched, failed, lastAt } }`). Ces valeurs sont exposées via
  `Offline.getStorageStats()` / `Offline.getPrefetchState()` et sont filtrées par utilisateur.
  Un rechargement de page ne perd pas l'état `complete`/`partial`.
- **SC-PREF-09 — Compatibilité et non-régression** : les copies écrites restent lisibles par
  `Offline.cacheRead(path)` dans la société active correspondante ; `NEVER_CACHE`, `isCacheable`,
  les clés existantes et tous les tests `offline-mode.test.js`/`pwa-assets.test.js` restent verts.
  Aucun calcul, contrat API ou contrôle de sécurité n'est modifié.

## Out of Scope (Deferred)

- Précharger les pages ou données des modules avancés (stock détaillé, comptabilité, CRM,
  automatisations, paiements, documents, équipe, rapports, administration).
- Précharger toutes les pages au-delà des plafonds ou télécharger les PDF.
- Synchronisation en tâche de fond via Background Sync / Periodic Background Sync.
- Préchargement avant la première connexion réussie ou sur un appareil sans session.
- Compression ou déduplication des copies au-delà du quota de `offline-storage`.

## Open Questions

1. `/pro/company-context` répond actuellement avec `Cache-Control: private, no-store`. Le
   préchargement propose de ne conserver que les deux champs nécessaires (`devise`,
   `fuseau_horaire`) dans la portée privée utilisateur+société, sans modifier l'en-tête serveur.
   Confirmez-vous cette exception fonctionnelle, ou faut-il exclure cet endpoint du
   préchargement (les pages retombant alors sur la devise déjà connue du profil) ?
2. Les plafonds proposés (5 pages clients, 5 pages produits, 1 page dépenses limitée à 200,
   3 pages factures, 3 pages devis, 10 détails de documents, concurrence 2) sont-ils adaptés aux
   comptes les plus volumineux, ou souhaitez-vous des valeurs plus basses ?
