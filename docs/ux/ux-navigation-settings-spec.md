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
