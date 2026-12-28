# Recette manuelle et revue — PR #400 (vues OHADA / Espace professionnel)

Commit relu : `060b23bd1ca6929137fb54d28cb23f89d792c1d0` (branche `ux/ohada-professional-pages-20261215`).
Document préparé le 16/12/2026. **Aucune des cases ci-dessous n'a été cochée : la recette reste à exécuter en préproduction avec des comptes de test, jamais en production, sans paiement réel.**

## 1. Contrôles exécutés lors de la revue

| Contrôle | Résultat |
| --- | --- |
| Checks GitHub du commit de tête | Succès (Knip encore en cours au dernier contrôle) |
| Tests hors base de données (`workspace-navigation`, `pwa-assets`, `professional-routes-split`, `audit-ledger`) exécutés localement | 50 réussis, 6 en échec |
| Cause des 6 échecs | MySQL indisponible dans cet environnement (`ECONNREFUSED 127.0.0.1:3306`) : **non vérifié localement**, couverts uniquement par la CI |
| Tests de calcul monétaire, écritures, évolution, concurrence | **Non exécutés localement** (base requise) |
| Essai sur téléphone, tablette, impression/PDF | **Non exécuté** |

## 2. Constats de la relecture (statut : probable / à confirmer)

1. **Doublon de conversion décimale → centimes** : `decimalToCents` (`server/routes/factures.js`, plafond 99 999 999 999 999 centimes) et `decimalToScaledInteger` (`server/routes/professionnel/shared.js`, plafond 99 999 999 999 900 centimes) répètent la même logique avec deux plafonds différents. Risque de divergence future. *Probable, non bloquant.*
2. **`GET /accounting/evolution`** : la période est validée (dates ISO, `from <= to`) mais **sans durée maximale**. Une plage très large reste correcte mais coûteuse. Isolation entre entreprises couverte par un test. *Probable, à borner si la description « période contrôlée » doit être stricte.*
3. **Détection de numéros de carte (audit)** : seuls les nombres qui passent le contrôle de Luhn sont masqués. Les références de facture ne sont plus masquées à tort, mais un numéro de carte saisi avec une faute de frappe (Luhn invalide) serait conservé en clair dans le registre. *Probable, arbitrage sécurité à valider.* Le contournement par clé sensible (`card.?number`, etc.) reste actif.
4. **Vues masquées côté client** (`public/js/workspace-views.js`) : les panneaux sont masqués avec `hidden`. Ce n'est pas un contrôle d'accès (les routes serveur restent la référence), mais les appels API des panneaux masqués peuvent quand même partir. *Probable, performance uniquement.*

## 3. Checklist de recette manuelle

Comptes de test à préparer : propriétaire, comptable, rôle sans droit comptable, membre d'une autre entreprise.

### Comptabilité OHADA (`/comptabilite.html?view=…`)
- [ ] Les 8 vues s'ouvrent par URL : `overview`, `accounts`, `journals`, `entries`, `ledger`, `balance`, `statements`, `reports`
- [ ] Une valeur `view` inconnue retombe sur la vue d'ensemble
- [ ] Titre, onglet actif et `aria-current` corrects à chaque vue
- [ ] Graphique Débit / Crédit : 6 mois, entreprise sans écriture (état vide), écritures non validées exclues
- [ ] Écriture manuelle : déséquilibrée refusée ; montant 1,005 arrondi à 1,01 ; ligne avec débit et crédit refusée ; plafond refusé
- [ ] « États financiers » et « Rapports » n'affichent aucun bilan ni état réglementaire fictif
- [ ] Rôle sans droit comptable : accès refusé côté serveur, pas seulement masqué

### Espace professionnel (`/professionnel.html?view=…`)
- [ ] 13 vues : `overview`, `users`, `roles`, `configurations`, `pro-sales`, `pro-clients`, `pro-payments`, `pro-management`, `pro-documents`, `pro-reports`, `pro-automation`, `pro-integrations`, `pro-audit`
- [ ] Les 9 modules opérationnels restent accessibles
- [ ] `users` et `roles` n'affichent que leur sous-panneau

### Transversal
- [ ] 320 px, largeurs intermédiaires, desktop, zoom 200 %
- [ ] Libellés longs, noms d'entreprise très longs, grands nombres, texte traduit
- [ ] Clavier, focus visible, contraste, `prefers-reduced-motion`
- [ ] Téléphone iOS et Android physiques (une émulation ne suffit pas)
- [ ] Cache PWA : après mise à jour, plus d'ancienne version des pages
- [ ] Facture et devis en impression/PDF : marges, sauts de page, totaux
- [ ] Règlements : solde exact au centime, rejeu idempotent sans double encaissement

## 4. Reste hors périmètre technique
- Validation des règles et états SYSCOHADA par un expert comptable avant toute annonce de conformité.
- Décision de sortie du brouillon, fusion ou fermeture : **uniquement sur accord explicite du propriétaire du projet.**
