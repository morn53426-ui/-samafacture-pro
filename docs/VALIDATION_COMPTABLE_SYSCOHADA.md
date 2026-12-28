# Validation comptable SYSCOHADA — état et points à faire valider

**Branche :** `fix/sunupilot-preproduction-hardening-20261220`  
**Date :** 20 décembre 2026

> **Aucune certification SYSCOHADA ou OHADA n'est revendiquée.** Ce document liste ce qui a été couvert par les tests automatisés locaux et ce qui doit être validé par un expert-comptable connaissant le référentiel applicable au Sénégal avant toute exploitation en production. Aucune validation par un expert-comptable n'a été réalisée dans le cadre de cette branche.

## 1. Périmètre examiné

Les modules et tests suivants ont été relus ou exécutés localement sur la base de test isolée `samafacture_test` (schéma v33) :

- écritures comptables, journaux, numérotation, contrepassation et clôture de période (`server/routes/professionnel/shared.js`, `accounting-crm.js`, migrations `003` à `016`) ;
- dépenses et comptes de catégorie (classe 6, compte de repli `638`) ;
- ventes, avoirs, acomptes, remboursements et encaissements ;
- stocks et valorisation ;
- journal d'audit HMAC des événements comptables.

## 2. Résultats des tests automatisés

Un lot groupé de 22 fichiers (comptabilité, paiements, sauvegardes) a été rejoué sur la base de test neuve `samafacture_test_clean` : **113 tests, 108 réussis, 0 échec, 5 ignorés**, code de sortie 0. Les fichiers comptables concernés sont `account-closure.test.js`, `account-export.test.js`, `accounting-expense-mappings.test.js`, `accounting-integrity.test.js`, `accounting-integrity-date.test.js`, `audit-ledger-manual-accounting-events.test.js`, `expense-accounting-protection.test.js`, `refund-accounting-integrity.test.js` et `stock.test.js`.

`account-export.test.js` échouait sur la base locale ancienne `samafacture_test` à cause d'une table résiduelle `pro_avoir_lignes` absente du schéma livré : **5/5 réussis sur la base neuve**, sans modification de code. `company-groups.test.js` (migrations v8→v33) a réussi avec un délai porté à 900 s ; le délai de 300 s utilisé lors de la suite complète était insuffisant sous Windows/WAMP.

Ces tests vérifient des invariants techniques (équilibre débit/crédit, idempotence, isolation entre entreprises, arrondis en centimes, immuabilité SQL, refus des dates futures, clôture non régressive). Ils **ne constituent pas** une validation de conformité au référentiel SYSCOHADA ni une revue de traitement comptable et fiscal.

## 3. Points à faire valider par l'expert-comptable

### 3.1 Référentiel et plan de comptes

- [ ] Confirmer le référentiel applicable au Sénégal (SYSCOHADA révisé et éventuelles obligations locales) et sa version de référence.
- [ ] Relire le plan de comptes livré et les comptes de repli (par exemple `638`) : libellés, classes, comptes de TVA, comptes de tiers, comptes de produits et de charges.
- [ ] Valider les journaux créés et leur codification.
- [ ] Confirmer les règles de paramétrage multi-devises et la précision des arrondis (montants stockés en centimes entiers).

### 3.2 Flux de vente et d'encaissement

- [ ] Factures : date comptable, numérotation séquentielle, ventilation HT / TVA / TTC, remises, frais et devise.
- [ ] Devis, commandes et bons de livraison : absence d'impact comptable avant facturation, cohérence des flux de conversion.
- [ ] Paiements manuels et en ligne : comptes de trésorerie, lettrage, paiement partiel, trop-perçu, doublons et rejeu idempotent.
- [ ] Acomptes : comptabilisation, annulation et coexistence avec un checkout en ligne.
- [ ] Avoirs : ventilation HT/TVA/TTC, comptes utilisés, traitement des avoirs historiques. **Point de vigilance documenté :** dans cette version, le montant d'un avoir validé n'est pas automatiquement déduit du solde de facture et relève d'une réconciliation comptable dédiée ; faire valider ce traitement ou décider de son évolution.
- [ ] Remboursements : écriture inverse liée au paiement d'origine, contrôle de l'écart d'un centime, restitution effective auprès du prestataire (suivi interne, restitution manuelle).

### 3.3 Dépenses, trésorerie et stocks

- [ ] Catégories de dépenses : comptes de classe 6, dépenses sans catégorie, TVA déductible le cas échéant.
- [ ] Caisses et mouvements de caisse : comptes de trésorerie, soldes, transferts.
- [ ] Stocks, entrepôts, mouvements, valorisation estimative et sorties liées aux ventes ; traitement des services exclus du stock.
- [ ] Immobilisations et amortissements : vérifier s'ils relèvent de la version livrée ou d'un module à valider séparément avant d'annoncer leur prise en charge.

### 3.4 Clôture, contrôle et reporting

- [ ] Clôture de période : date de clôture, écritures système datées dans une période clôturée, contrepassation interdite dans la période clôturée, réouverture éventuelle.
- [ ] Contrepassation : lien avec l'écriture d'origine, unicité, motif obligatoire, visibilité dans les états.
- [ ] Évolution mensuelle et rapports : cohérence entre chiffre d'affaires, encaissements, dépenses, marges et écritures comptables ; séparation des exercices et des devises.
- [ ] Journal d'audit : conservation, chaîne HMAC, export et accès restreint aux rôles autorisés.
- [ ] Export des données du compte et conservation légale des pièces.

### 3.5 Fiscalité et obligations déclaratives

- [ ] Taux de TVA, exonérations et mentions obligatoires sur factures (NINEA, RCCM, régime fiscal, etc.) : à confirmer avec l'expert-comptable et le conseil juridique.
- [ ] Obligations déclaratives et états à produire : le logiciel ne doit pas être présenté comme produisant automatiquement des déclarations fiscales certifiées sans validation dédiée.

## 4. Limites connues

- Les tests locaux utilisent MySQL local (WAMP) et non un environnement de staging Docker ; la CI Linux reste à vérifier sur le SHA exact de la PR.
- Aucune revue de données comptables réelles n'a été effectuée.
- Les documents `docs/accounting/AUDIT_AVOIRS_REMBOURSEMENTS_COMPTABILITE.md`, `docs/guides/RECETTE_PREPRODUCTION.md` et `docs/guides/MODULES_PROFESSIONNELS.md` décrivent les limites fonctionnelles existantes ; elles doivent rester cohérentes avec les affirmations commerciales.

## 5. Statut

| Élément | Statut |
|---|---|
| Tests techniques locaux | **Vert locaux** — 108 réussis / 0 échec sur le lot groupé (5 ignorés préexistants) |
| Validation expert-comptable SYSCOHADA/OHADA | **Non effectuée — requise avant production** |
| Certification / conformité revendiquée | **Aucune** |
