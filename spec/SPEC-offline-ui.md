# Spec: Mode hors ligne SUNUPILOT — offline-ui — V1

Statut : proposé — en attente de validation humaine.
Module : `offline-ui` · Dépend de : `offline-storage`, `offline-navigation`, `offline-prefetch`,
`offline-writes`, `offline-resilience` · Carte : `spec/capability-map.md`.

## Objective

Rendre l'état hors ligne compréhensible et maîtrisable sans jargon : l'utilisateur voit s'il est
hors ligne ou si le serveur est injoignable, ce qui attend d'être synchronisé, ce qui a été
refusé et pourquoi ; il peut corriger ou supprimer une saisie encore jamais tentée, relancer une
synchronisation et diagnostiquer/purger uniquement les copies de lecture. Les actions qui
exigent le serveur restent clairement en ligne. L'interface reste accessible au clavier et au
lecteur d'écran, utilisable à 320 px et à 200 % de zoom, et ne dégrade ni les calculs ni les
écrans existants.

Le module possède le bandeau d'état, les actions des saisies en attente dans les listes et
formulaires, le panneau de diagnostic du stockage et les retours d'erreur. Il consomme les API
publiques de `Offline` et n'accède jamais directement à IndexedDB.

## Tech Stack

- HTML/CSS/JS sans framework, CSP sans script ni style inline, icônes SVG `Icon()` existantes,
  tokens de `public/css/style.css`.
- Pages/scripts concernés : `public/js/api.js` (bandeau `.offline-bar`), `public/offline.html`,
  `public/js/pages/offline.js`, `public/css/offline.css`, `public/parametres.html`,
  `public/js/pages/clients.js`, `produits.js`, `depenses.js`, `factures.js`, `devis.js`,
  `nouvelle-facture.js`, `public/js/billing-ui.js`, nouveau
  `public/js/pages/offline-settings.js`.
- API de `Offline` : `state`, `getStorageStats`, `getPrefetchState`, `isQueuedEditable`,
  `editQueued`, `deleteQueued`, `sync`, `retry`, événements `sf:offline-state`,
  `sf:offline-synced`, `sf:offline-recovered`.
- Tests : Node.js 22+ (`node:test`), DOM minimal simulé dans `vm` pour les transitions et
  actions, vérifications statiques d'actifs ; contrôle navigateur et appareil physique selon
  disponibilité réelle.

## Commands

```powershell
cd server
node --test --test-concurrency=1 tests/offline-ui.test.js tests/pwa-assets.test.js tests/offline-writes.test.js tests/offline-resilience.test.js
cd ..
node --check public/js/api.js
node --check public/js/pages/offline-settings.js
npx --yes --package=eslint@10.15.0 eslint public/js/api.js public/js/pages/offline-settings.js public/js/pages/clients.js public/js/pages/produits.js public/js/pages/depenses.js public/js/pages/nouvelle-facture.js server/tests/offline-ui.test.js
```

Contrôles manuels ou navigateur obligatoires avant de déclarer l'interface terminée :
320 px, largeurs intermédiaires, desktop, zoom 200 %, clavier seul, lecteur d'écran ou arbre
d'accessibilité, impression (bandeau masqué), puis téléphone iOS/Android physique pour tout
changement tactile. Si un de ces contrôles ne peut pas être exécuté, le signaler explicitement
sans le déclarer validé.

## Project Structure

- `public/js/api.js` — rendu et comportement du bandeau `.offline-bar` (états, détail, actions,
  focus, `aria-live`, mise en pause de l'annonce répétitive).
- `public/js/pages/offline-settings.js` (nouveau) — chargement des statistiques, rendu du
  panneau, bouton de purge des lectures avec confirmation, états vides/indisponibles.
- `public/parametres.html` — section/panneau « Mode hors ligne et stockage » accessible aussi
  hors ligne, script ajouté à `SHELL_FILES` et `CACHE_NAME` incrémenté.
- `public/js/pages/clients.js`, `produits.js`, `depenses.js` — lignes en attente et édition via
  les modales existantes.
- `public/js/pages/factures.js`, `devis.js`, `nouvelle-facture.js`, `public/js/billing-ui.js` —
  lignes factures/devis `a_synchroniser`, reprise d'un brouillon local jamais tenté, actions
  Modifier/Supprimer/Réessayer.
- `public/css/style.css`, `public/css/offline.css` — styles additionnels dans les tokens
  existants (bandeau, badges, panneau diagnostic, mise en page mobile).
- `public/offline.html`, `public/js/pages/offline.js`, `public/js/pages/offline-theme.js` — page
  de repli accessible et thémée.
- `server/tests/offline-ui.test.js` — nouveaux tests ; `server/tests/pwa-assets.test.js` — ajout
  des nouveaux actifs au shell et au manifeste concerné.

## Code Style

DOM construit avec `document.createElement`/`textContent` pour toute donnée utilisateur
(interdiction d'`innerHTML` avec des valeurs non échappées) ; gestion par événements délégués
sur `button[data-action]` ; libellés français courts et cohérents avec l'existant. Exemple
indicatif :

```js
// Le badge ne repose jamais sur la seule couleur : le texte « En attente » est lisible
// et le bouton porte l'objet concerné dans son nom accessible.
button.type = 'button';
button.dataset.action = item.offline_pending && !item.attempted_at ? 'edit-pending' : 'retry';
button.setAttribute('aria-label', 'Modifier le client ' + nom);
button.textContent = 'Modifier';
```

Les styles réutilisent les tokens `--space-*`, `--radius-*`, `--shadow-*`, couleurs et
typographies existants ; ne créer aucune nouvelle palette isolée.

## Testing Strategy

- **Tests DOM simulé** : états du bandeau (en ligne sans file → masqué ; hors ligne ; serveur
  injoignable ; données du cache ; synchronisation ; en attente ; refus ; authentification
  requise), contenu du détail, `aria-expanded`, `role=status`/`aria-live`, actions
  `sync`/`retry`/`discard`, focus restitué après fermeture du détail, aucun rendu si
  `document.body` absent.
- **Tests de listes** : overlay des saisies en attente pour clients, produits, dépenses,
  factures et devis ; badge « En attente » ; numéro provisoire ; actions Modifier/Supprimer
  absentes ou remplacées après tentative ; suppression appelée uniquement après confirmation.
- **Tests de formulaire** : reprise d'une saisie jamais tentée sans appel réseau ; refus propre
  si l'élément a été tenté entre l'ouverture et l'enregistrement ; conservation des valeurs en
  cas d'échec ; aucun changement de formule de total.
- **Tests de panneau stockage** : valeurs réelles de `getStorageStats()`/`getPrefetchState()`,
  disponibilité inconnue affichée comme telle, purge des lectures limitée à `reads` (file et
  `idmap` intactes), confirmation avant purge, mise à jour après action.
- **Vérifications statiques/actifs** : nouveau script présent dans `parametres.html`,
  `SHELL_FILES`, cache versionné ; pas de script inline ; focus visible ; libellés accessibles.
- **Recette réelle obligatoire** : contrôles listés dans `Commands` (320 px, zoom 200 %,
  clavier, impression, mobile physique) ; consigner les preuves ou les limites rencontrées.

## Boundaries

- **Always** : tester chaque action destructive par confirmation explicite ; annoncer les
  changements d'état avec un `aria-live` discret et non répétitif ; conserver le focus clavier
  lors de l'ouverture/fermeture du détail ; laisser le zoom utilisateur actif ; garantir 16 px
  minimum sur les champs au pointeur tactile ; préserver les libellés traduits/échappés ; utiliser
  les tokens existants ; masquer le bandeau à l'impression ; respecter
  `prefers-reduced-motion` ; vérifier le rendu réel avant de conclure.
- **Ask first** : ajouter une entrée de navigation dans `parametres.html` (emplacement de la
  section hors ligne), ajouter un script/CSS au shell, modifier l'apparence globale du bandeau,
  ajouter une action en masse de suppression, modifier les écrans de paiement/abonnement.
- **Never** : faire croire qu'une action en ligne (paiement, encaissement, envoi, abonnement,
  administration) a réussi hors ligne ; afficher un total ou un solde recalculé autrement que
  par les fonctions existantes ; supprimer une saisie sans confirmation ou après tentative sans
  règle de `offline-writes` ; afficher des jetons, URL privées, données d'un autre compte ou
  messages techniques bruts en production ; désactiver le zoom/`user-scalable=no` ; ajouter une
  animation décorative répétée ; copier un design générique au détriment de l'identité
  SUNUPILOT ; déclarer un contrôle visuel ou mobile comme exécuté sans l'avoir réalisé.

## Success Criteria

- **SC-UI-01 — Bandeau d'état fidèle** : le bandeau reste masqué quand l'application est
  joignable sans file ni erreur. Il affiche les libellés compréhensibles correspondant à :
  « Hors ligne » / « Serveur injoignable », « données du <date/heure> » quand une copie est
  servie, « synchronisation en cours… », « N en attente », « N à vérifier », « reconnectez-vous
  pour synchroniser ». Les actions « Synchroniser » et « Détail » ne s'affichent que dans les
  états pertinents ; le détail liste chaque élément avec son libellé, son numéro provisoire le
  cas échéant, son objet et son montant formaté par l'existant, ainsi que l'erreur serveur pour
  un refus. Le contenu reste en texte brut échappé.
- **SC-UI-02 — Accessibilité du bandeau** : le conteneur principal a un rôle de statut
  (`role="status"`/`aria-live="polite"`), le bouton Détail expose `aria-expanded` synchronisé ;
  tous les boutons sont atteignables au clavier, avec focus visible et un nom accessible
  incluant l'action et l'élément ciblé ; la fermeture du détail restitue le focus au bouton
  déclencheur ; les libellés longs reviennent à la ligne sans masquer les actions ; la couleur
  n'est jamais le seul indicateur.
- **SC-UI-03 — Saisies en attente dans les listes** : les clients, produits, dépenses, factures
  et devis en attente apparaissent dans la société active avec le badge textuel « En attente »
  et, pour les documents, le numéro provisoire `BROUILLON-####` et le statut
  « À synchroniser » ; ils sont absents des autres sociétés et des autres comptes. Pour un
  élément jamais tenté, les actions « Modifier » et « Supprimer » sont proposées ; pour un
  élément déjà tenté resté en attente, « Modifier »/« Supprimer » sont absents et une mention
  explique qu'il sera envoyé ou réessayé ; pour un élément `failed`, « Réessayer » et
  « Supprimer » restent disponibles avec le motif.
- **SC-UI-04 — Édition et suppression locales** : « Modifier » ouvre le formulaire existant
  prérempli (modale client/produit/dépense ; formulaire de facture/devis en mode reprise pour
  `BROUILLON-####`) sans appel réseau et enregistre via `Offline.editQueued`. Si l'élément
  n'est plus modifiable au moment d'enregistrer, un message clair invite à actualiser sans
  écraser la file. « Supprimer » demande une confirmation nommant l'élément, appelle
  `Offline.deleteQueued`, retire la ligne et affiche un toast ; un refus lié à une dépendance
  (client/produit utilisé par un document en attente) est affiché sans supprimer. Aucun calcul
  de total, TVA, remise ou solde n'est modifié côté interface.
- **SC-UI-05 — Actions strictement en ligne** : paiements, encaissements, envois d'e-mails,
  conversions de devis, avoirs, abonnement, administration et toute écriture d'un document déjà
  synchronisé ne produisent jamais de succès, de toast de mise en file ni de ligne « en attente »
  hors ligne. L'action échoue avec un message contextuel reprenant `MSG_ACTION_ONLINE` (ou un
  message plus précis indiquant « Connexion requise ») et laisse les données inchangées.
- **SC-UI-06 — Panneau de diagnostic et purge** : `parametres.html` comporte une section
  « Mode hors ligne et stockage » accessible depuis la navigation, y compris lorsque seule la
  copie en cache de la page est disponible. Elle affiche : disponibilité du stockage, utilisation
  et quota formatés (ou « non disponible » sans inventer de zéro), nombre et taille des copies
  de lecture, nombre de saisies en attente et refusées, dernière date de préchargement et son
  statut par société sans données sensibles. « Actualiser » relit les statistiques ;
  « Purger les copies de lecture » demande confirmation, appelle uniquement la purge des
  lectures et indique le résultat sans toucher à la file, aux correspondances ni aux autres
  utilisateurs. Aucune purge automatique de saisie n'est déclenchée.
- **SC-UI-07 — Mobile, zoom, clavier et impression** : le bandeau respecte les zones sûres
  (`env(safe-area-inset-*)`, unités de viewport dynamiques), ne masque pas les actions
  principales (marge basse ajoutée quand il est visible) et ne provoque pas de débordement
  horizontal à 320 px ni à 200 % de zoom. Les cibles tactiles font au moins 44 × 44 px, les
  champs mobiles ont une police ≥ 16 px, le zoom n'est jamais désactivé. Les actions tactiles
  ont un retour `:active` ; les états `:hover` sont conditionnés à
  `(hover: hover) and (pointer: fine)`. Le bandeau est masqué à l'impression et les animations
  éventuelles se limitent à `opacity`/`transform`, sont courtes et désactivées par
  `prefers-reduced-motion`.
- **SC-UI-08 — Page de repli `offline.html`** : titre et message compréhensibles, bouton
  « Réessayer » et lien vers le tableau de bord opérationnels et focusables, thème clair/sombre
  et `viewport-fit=cover` conservés, styles dans `offline.css` sans script inline, contraste
  lisible ; sur un écran jamais mis en cache, l'utilisateur comprend qu'il doit d'abord se
  connecter une fois.
- **SC-UI-09 — Identité et non-régression** : les ajouts réutilisent la palette, la
  typographie, les rayons, ombres, espacements, icônes et ton de microcopy SUNUPILOT existants ;
  aucun contenu, témoignage ou promesse n'est inventé ; les écrans existants ne changent pas
  hors des zones listées ; aucun script inline ni dépendance externe n'est ajouté ; les tests
  `pwa-assets.test.js`, `offline-*.test.js` et les parcours liste/formulaire existants restent
  verts.

## Out of Scope (Deferred)

- Refonte visuelle globale des pages métier ou du bandeau au-delà des états hors ligne.
- Centre de notifications ou historique détaillé des synchronisations.
- Panneau de gestion de la file dans les paramètres (la gestion élément par élément reste dans
  le bandeau et les listes).
- Import/export de file, chiffrement applicatif ou coffre local.
- Indicateurs proactifs « Connexion requise » sur chaque bouton de l'application hors des
  parcours listés en SC-UI-05.
- Traductions supplémentaires au-delà des clés existantes.

## Open Questions

1. Emplacement du panneau de stockage : ajouter une entrée « Hors ligne » dans la navigation
   de `parametres.html` (proposé), ou l'intégrer dans la section existante « Données &
   réinitialisation » ?
2. La reprise d'un brouillon de facture/devis en attente passe par
   `nouvelle-facture.html?brouillon=<localId>` (proposé) ; confirmez-vous ce point d'entrée et
   son retour vers la liste après enregistrement ?
3. Faut-il aussi griser/avertir les actions en ligne dès l'ouverture des modales concernées
   (paiement, envoi, abonnement), ou conserver leur apparence actuelle avec le message
   `MSG_ACTION_ONLINE` au clic ? La spec autorise les deux tant qu'aucun faux succès n'est
   affiché ; précisez la préférence.
