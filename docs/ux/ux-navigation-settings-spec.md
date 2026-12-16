# Spécification UX — Navigation et centre de paramètres Sunupilot

**Branche :** `ux/prototype-navigation-settings-20261216`  
**Statut :** maquette interactive autonome — validation UX requise avant intégration métier.  
**Périmètre :** navigation principale et organisation des paramètres. Aucun changement de règle métier, de permissions, de facturation ou de données.

## 1. Objectif produit

Réduire la charge cognitive, les doublons de destinations et les longues pages. L’utilisateur doit comprendre où aller en quelques secondes, sans faire défiler une page de paramètres interminable.

Principes retenus :

- Une seule destination principale par domaine métier.
- Les sous-rubriques restent dans le contexte du domaine concerné.
- Les paramètres transversaux sont séparés des fonctions métier.
- Une vue = un objectif principal ; les formulaires sont courts et regroupés.
- Les actions sensibles sont isolées, confirmées et traçables.
- La navigation reste utilisable au clavier, sur mobile et avec un lecteur d’écran.

## 2. Architecture cible de la navigation

| Ordre | Domaine principal | Sous-rubriques proposées | Destination canonique |
|---:|---|---|---|
| 1 | Tableau de bord | Synthèse, alertes, raccourcis, activité récente | `dashboard.html` |
| 2 | Ventes & clients | Factures, devis, clients, CRM, récurrence | Pages métier existantes, navigation locale |
| 3 | Catalogue | Produits, services, prix | `produits.html` |
| 4 | Achats & stocks | Fournisseurs, commandes, réceptions, entrepôts, inventaire, mouvements | `achats.html` ou vues dédiées |
| 5 | Gestion financière | Trésorerie/encaissements, dépenses, paiements en ligne, rapports financiers | Pages financières existantes, libellés différenciés |
| 6 | Comptabilité OHADA | Vue d’ensemble, plan comptable, journaux, écritures, grand livre, balance, états, rapports | `comptabilite.html?view=...` |
| 7 | Espace entreprise | Équipe, rôles/permissions, documents, automatisations, intégrations, audit | `professionnel.html?view=...` et modules dédiés |
| 8 | Paramètres | Entreprise, facturation, documents, apparence, préférences, compte/sécurité/abonnement | `parametres.html?view=...` |
| 9 | Aide & support | Centre d’aide, support, ressources | Pages d’assistance existantes |

### Règles anti-doublons

- OHADA reste une entrée principale dans la barre latérale ; ses huit vues restent dans la navigation interne de l’espace comptable. Ne pas reproduire les huit liens en permanence dans la barre latérale.
- « Paramètres » possède une seule entrée. Les réglages d’entreprise et les préférences ne sont pas recopiés dans « Compte » et « Espace professionnel ».
- « Automatisations » doit avoir un seul point d’entrée canonique ; les raccourcis éventuels renvoient vers cette destination.
- Distinguer « Trésorerie & encaissements » (suivi des flux reçus) de « Paiements en ligne » (configuration et suivi des prestataires).
- Les raccourcis du tableau de bord et de l’espace professionnel ne doivent pas créer de nouvelles destinations concurrentes.

## 3. Centre de paramètres — six vues courtes

| Vue | Contenu | Hors périmètre de cette vue |
|---|---|---|
| Entreprise | Nom commercial, raison sociale, NINEA, RCCM, contacts, adresse, logo | Taxes, modèles, sécurité |
| Facturation | Devise, règles de numérotation, taxes, conditions de paiement, arrondis | Identité juridique, modèle PDF |
| Documents & impression | Modèles, logo sur document, format papier, typographie, pied de page, aperçu | Paramètres comptables |
| Apparence | Thème, densité, contraste, état du menu | Formats régionaux |
| Préférences régionales | Langue, pays, fuseau, dates, nombres, début de semaine | Identifiants d’entreprise |
| Compte, sécurité & abonnement | E-mail du compte, rôles d’accès, sécurité, formule, export et fermeture | Réglages opérationnels de facturation |

Les six vues doivent être accessibles par une navigation locale persistante. Sur ordinateur, utiliser un rail latéral compact dans la page ; sur mobile, un sélecteur unique remplace le rail et évite une rangée de six onglets qui déborde.

## 4. Règles d’interface communes

1. En-tête court : titre explicite, phrase d’aide et une action principale.
2. Pas plus de quatre à six champs visibles par groupe logique lorsque cela est possible.
3. Les champs liés sont en grille de deux colonnes sur ordinateur et une colonne sur mobile.
4. Les actions « Enregistrer » et « Annuler » restent visibles en fin de carte ; les actions sensibles ne sont jamais mélangées aux actions courantes.
5. Les listes volumineuses utilisent recherche, filtres et pagination ; pas de chargement vertical illimité.
6. Les formulaires longs utilisent des étapes ou sections repliables avec un résumé clair.
7. Les onglets locaux doivent rester accessibles au clavier et synchronisés avec l’URL (`?view=` ou fragment de navigation).
8. Sur mobile, le menu principal devient un tiroir accessible ; le contenu ne doit jamais provoquer de débordement horizontal.

## 5. Comportement et sécurité lors de l’intégration

La maquette est volontairement autonome et ne fait aucun appel API. Au moment de l’intégration :

- Conserver les routes existantes et leurs paramètres `?view=` ; mettre en place une table de correspondance avant tout renommage.
- Conserver les contrôles d’accès côté serveur. Masquer un lien dans la navigation ne remplace jamais une vérification d’autorisation sur l’API.
- Préserver le contexte multi-sociétés et les destinations accessibles uniquement au plan Entreprise.
- Ne pas enregistrer de préférence, de changement d’abonnement ou de paramètre d’entreprise sans API, validation, contrôle de permission et journalisation adaptés.
- Ne pas activer de paiements réels ni de changement d’offre dans le cadre de cette refonte.
- Les suppressions, exports, fermetures et réinitialisations doivent rester dans une zone distincte, avec confirmation et traitement explicite.

## 6. Critères d’acceptation UX / QA

- Une seule entrée « Paramètres » dans la navigation principale.
- Les huit vues OHADA ne sont pas dupliquées dans la barre latérale globale.
- La navigation principale présente au plus neuf destinations de premier niveau, regroupées et repliables.
- Chaque sous-rubrique est atteignable en deux actions maximum depuis le menu principal.
- Navigation complète au clavier ; focus visible et états actifs annoncés.
- À 320 px, 390 px, 768 px et 1440 px : aucun débordement horizontal du document.
- À 320 px et 390 px : les formulaires sont à une colonne et le menu est accessible sans masquer le contenu.
- Retour/avant navigateur et lien direct vers une vue locale fonctionnels.
- Les permissions, l’isolation des sociétés et les règles OHADA sont inchangées.
- Les données métier restent inchangées si l’utilisateur ouvre, parcourt ou quitte la maquette.
- Tests visuels en thème clair et sombre (quand le thème sera raccordé) sur dashboard, paramètres, achats/stocks, OHADA, espace professionnel et création de facture.

## 7. Stratégie de livraison recommandée

**Lot A — validation du prototype (présent PR).** Valider les libellés, les catégories, la hiérarchie et les six vues de paramètres. Aucun écran métier existant n’est remplacé.

**Lot B — navigation partagée.** Adapter le moteur de navigation dans une PR dédiée, en conservant les contrôles d’accès, le menu mobile, le raccourci d’accès au contenu et les destinations conditionnelles.

**Lot C — paramètres.** Extraire progressivement les six vues de `parametres.html`, en gardant les mêmes identifiants de champs, appels API, validations et permissions. Ajouter des tests de navigation directe et de non-régression.

**Lot D — pages longues.** Traiter séparément achats/stocks, espace professionnel, tableau de bord et formulaires de création. Une PR par périmètre fonctionnel.

**Règle de merge :** aucune intégration directe sur `main`. Chaque lot doit passer la revue, les tests automatisés et la recette responsive avant toute fusion autorisée.

## 8. Limites de cette maquette

Le fichier `public/ux-prototype/navigation-settings.html` est une démonstration statique et autonome. Les valeurs affichées sont fictives ; la sauvegarde est simulée par un message, et aucune API n’est appelée. Ce n’est ni une modification de la navigation active ni une migration des paramètres existants. La validation fonctionnelle et l’intégration réelle doivent faire l’objet de lots distincts.

## 9. Lot B — intégration de la navigation partagée

La première intégration du menu global est isolée dans la branche `ux/shared-navigation-20261216`, empilée sur la branche du prototype. Elle ne remplace encore aucune page métier.

### Rubriques livrées dans le menu

- Tableau de bord — accès direct.
- Ventes & clients — factures, devis, clients, CRM, facturation récurrente et création assistée par IA.
- Catalogue — produits et services.
- Achats & stocks — entrée vers l’espace achats.
- Gestion financière — trésorerie/encaissements, paiements en ligne, dépenses et rapports financiers.
- Comptabilité OHADA — entrée unique vers l’espace, les huit vues restent dans son rail de navigation interne.
- Espace entreprise — vue d’ensemble, utilisateurs, rôles, configurations, automatisations et assistant IA. L’entrée Groupe & sociétés reste injectée uniquement si les droits déjà en place le permettent.
- Paramètres — centre de paramètres, informations de l’entreprise, facturation/réglages, préférences régionales et abonnement.
- Aide & ressources — centre d’aide, support, confidentialité et conditions.

### Comportement d’interface

Les groupes sont construits avec les éléments natifs `details/summary`, donc restent utilisables au clavier. Seul le groupe qui contient la route courante est ouvert au chargement ; les autres restent repliés pour limiter la hauteur du menu. Dans le rail compact, chaque groupe conserve une icône cible cliquable. Le rail spécial Groupe & sociétés reçoit le même traitement : ses anciennes règles visuelles de séparateur sont neutralisées pour garder les catégories accessibles.

La résolution de l’élément actif donne priorité à une route exacte avec sa query string avant de retomber sur une destination parent à correspondance large. Cela évite que `professionnel.html?view=users` soit simultanément présenté comme la vue d’ensemble. Les pages OHADA et les sous-vues non listées restent rattachées à leur espace parent.

### Préservation des routes et des droits

Les destinations existantes sont conservées ; seuls les libellés et leur regroupement changent. Les pages autonomes de l’assistant, des automatisations, de l’internationalisation et de l’abonnement restent accessibles. Le contrôle d’accès multi-sociétés demeure côté application et n’est pas remplacé par le simple masquage d’un lien.

### Tests ajoutés

Le test `server/tests/workspace-navigation.test.js` vérifie désormais la liste des huit domaines, l’unicité du point d’entrée OHADA, l’organisation du centre de paramètres, le repli natif et la priorité des routes exactes. La CI doit confirmer ces tests ainsi que la non-régression du reste du dépôt avant toute fusion.

### Limite de cette livraison

Le présent lot intègre uniquement la navigation partagée. Le découpage de `parametres.html` en six panneaux réellement distincts, la séparation des pages Achats/Stocks et la refonte des longues pages restent des lots ultérieurs, chacun avec ses propres tests.

## 10. Lot C — centre de paramètres en six vues

La branche `ux/settings-views-20261216` applique le découpage au fichier existant sans réécrire les traitements métier.

| URL | Contenu affiché | Traitement conservé |
|---|---|---|
| `parametres.html?view=company` | Logo, signature, identité juridique et coordonnées | Les identifiants et le chargement de profil existants |
| `parametres.html?view=billing` | Devise par défaut et conditions de règlement | Les champs `devise` et `entreprise_conditions_reglement` dans le même payload |
| `parametres.html?view=documents` | Galerie de modèles et mentions/pied de page | La galerie de modèles, la sélection et le champ `entreprise_mentions_legales` |
| `parametres.html?view=appearance` | Couleurs, taille du logo, police et lisibilité | Le payload `facture_personnalisation` et ses contrôles existants |
| `parametres.html?view=preferences` | Carte de synthèse avec lien vers les préférences régionales | Les réglages pays/langue/fuseau restent dans `internationalisation.html` |
| `parametres.html?view=account` | Résumé d’abonnement et zone de réinitialisation | Le lien vers la gestion d’abonnement et les fonctions de confirmation de réinitialisation |

### Compatibilité des anciennes URL

- `?view=parameters` reste reconnu, mais ouvre uniquement Facturation afin de ne pas réintroduire une page longue ; Documents et Apparence disposent de leurs propres vues.
- `?view=subscription` et `?view=reset` renvoient vers la vue Compte.
- Sans paramètre `view`, l’écran ouvre directement la rubrique Entreprise.
- Les routes sont conservées dans l’URL ; chaque onglet du centre est partageable et rechargeable. Les anciennes routes `subscription` et `reset` ouvrent la vue Compte.

### Garde-fous techniques

- Un seul formulaire `entreprise-form` reste utilisé pour la sauvegarde ; aucun identifiant de champ n’a été renommé.
- Le payload existant `Api.put('/auth/entreprise', ...)` reste le point d’enregistrement.
- Les panneaux inactifs sont masqués sans supprimer leurs contrôles du DOM ; la sauvegarde garde l’ensemble des champs du formulaire.
- La section Préférences ne duplique pas les commandes du module d’internationalisation et ne simule pas de paramètres qui n’existent pas.
- La zone de réinitialisation reste dans la vue Compte et conserve sa confirmation explicite.
- Le menu global ouvre directement les vues Entreprise, Facturation, Documents, Apparence et Compte ; l’entrée « Préférences » conserve son accès direct à `internationalisation.html`, tandis que la vue Préférences du centre de paramètres propose ce même point d’accès sans dupliquer ses champs.

### Tests ajoutés ou adaptés

`server/tests/parametres-accessibility.test.js` contrôle les six liens, les panneaux, la présence des champs dans leur rubrique, les associations de labels et les alias d’anciennes URL. La suite `server/tests/workspace-navigation.test.js` continue de contrôler la navigation globale et ses icônes. Les contrôles CI et la recette visuelle restent requis avant une intégration sur `main`.

