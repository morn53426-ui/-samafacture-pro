# Règle de gestion des avoirs — Sénégal / SYSCOHADA

**Statut :** règle opérationnelle implémentée dans la branche `fix/accounting-credit-note-balances-20261223`, à faire valider avant mise en production par le professionnel comptable de l'entité.  
**Référentiel :** AUDCIF / SYSCOHADA révisé et Code général des impôts du Sénégal (CGI).  
**Périmètre de cette implémentation :** calcul des créances clients et des règlements opérationnels. Ce document n'est ni un visa fiscal, ni une certification des comptes.

## 1. Fondements retenus

Le Sénégal applique le référentiel comptable OHADA. L'AUDCIF adopté le 26 janvier 2017 et publié le 15 février 2017, auquel est annexé le SYSCOHADA révisé, fixe le référentiel comptable applicable aux comptes des entités concernées.

Le CGI sénégalais impose notamment les règles suivantes :

- **Article 365, paragraphe 2(c) :** les rabais, remises, ristournes ou escomptes accordés après l'envoi de la facture donnent lieu à une facture rectificative ou à une note d'avoir faisant référence à la facture initiale. La TVA correspondante peut être récupérée par le fournisseur qui l'avait collectée ; le client ayant déjà déduit cette TVA doit corriger sa déduction.
- **Article 447, I, paragraphes 4 et 5 :** tout document modifiant la facture initiale doit clairement référencer celle-ci et comporter les mentions obligatoires de facturation, notamment l'identification et l'adresse de l'assujetti, son NINEA, un numéro unique suivant une séquence chronologique et continue, les taxes exigibles avec leurs taux et le prix TTC.

Ces textes impliquent qu'un simple montant global, sans détail fiscal et sans référence/document complet, ne suffit pas à produire automatiquement une note d'avoir fiscale complète ni une écriture d'avoir TVA fiable.

**Textes consultés :**
- OHADA — Acte uniforme relatif au droit comptable et à l'information financière (AUDCIF) : https://www.ohada.org/acte-uniforme-relatif-au-droit-comptable-et-a-linformation-financiere-audcif/
- Copie institutionnelle du texte AUDCIF (Ministère de la Justice du Sénégal) : https://justice.sec.gouv.sn/wp-content/uploads/textes-reglements/OHADA/Acte-uniforme-relatif-droit-comptable-information-financiere-JAN-2017-JO.pdf
- CGI du Sénégal — article 365 : https://www.lexenegal.sn/code/code-general-impots/cgi-article-365
- CGI du Sénégal — article 447 : https://www.lexenegal.sn/code/code-general-impots/cgi-article-447


### Facturation électronique : point de conformité distinct

L'article 447, II, ajouté par l'article 25 de la loi n° 2025-02 du 6 janvier 2025, prévoit l'émission, la transmission et la réception des factures électroniques par un portail public ou une autre plateforme mise en place par l'administration ; les données de facturation sont transmises électroniquement à l'administration. Le texte prévoit également la possibilité d'autoriser des machines électroniques de facturation et renvoie les conditions et modalités d'application à un arrêté du ministre chargé des Finances.

En conséquence, générer un PDF depuis SUNUPILOT ou envoyer une facture par email ne suffit pas, à lui seul, à démontrer la conformité à ce dispositif de facturation électronique. Avant la commercialisation comme solution conforme ou avant activation de la facturation réelle, il faudra vérifier auprès de la DGID les textes d'application, le calendrier d'entrée en vigueur, le portail ou les plateformes autorisés, les modalités d'agrément/connexion, les formats, les identifiants et les obligations de transmission en vigueur à la date de mise en production. Aucun raccordement DGID n'est prétendu par cette branche.

## 2. Règle de gestion mise en œuvre

Dans le modèle existant, `factures.total` représente le TTC de la facture. Le champ historique `pro_avoirs.montant` est désormais traité par l'API et l'interface comme le **montant TTC** de l'avoir, dans la devise de la facture source. Cette convention est cohérente avec le contrôle historique du montant contre le total TTC de la facture ; les avoirs historiques doivent néanmoins être rapprochés de leurs pièces justificatives avant production fiscale.

Pour chaque facture active :

```text
avoirs_valides_TTC = somme des avoirs dont le statut est « valide »
TTC_net_exigible   = TTC_facture - avoirs_valides_TTC
solde_a_payer      = max(TTC_net_exigible - encaissements_nets, 0)
credit_client      = max(encaissements_nets - TTC_net_exigible, 0)
```

Règles impératives :

1. Un avoir en brouillon ne réduit pas la créance.
2. Un avoir rejeté ne réduit pas la créance.
3. Seuls les avoirs validés réduisent le TTC exigible.
4. `factures.montant_paye` représente les encaissements nets réellement enregistrés ; la validation d'un avoir ne modifie jamais ce champ.
5. Un avoir n'est pas un encaissement et ne déclenche aucun remboursement automatique.
6. Si le client a payé avant l'émission de l'avoir, l'excédent devient un crédit client distinct. Un remboursement n'est constaté qu'après exécution réelle et enregistrement de sa référence de traitement.
7. Le cumul des avoirs validés ne peut pas dépasser le TTC de la facture. Les montants invalides ou incohérents bloquent les opérations de règlement.
8. Une facture portant déjà un avoir validé ne peut pas être annulée par le simple changement de statut : une pièce de régularisation appropriée doit d'abord traiter l'historique afin d'éviter une double réduction.
9. Une facture entièrement soldée par avoir, sans aucun encaissement, est présentée comme « soldée par avoir », et non comme un règlement en espèces ou par paiement.

## 3. Exemples de contrôle

Montants en FCFA, à titre illustratif.

| Situation | TTC initial | Encaissements nets | Avoirs validés TTC | Solde à payer | Crédit client |
|---|---:|---:|---:|---:|---:|
| Paiement partiel puis avoir | 1 000 000 | 200 000 | 300 000 | 500 000 | 0 |
| Facture entièrement payée puis avoir | 1 000 000 | 1 000 000 | 250 000 | 0 | 250 000 |
| Facture entièrement compensée par avoir | 1 000 000 | 0 | 1 000 000 | 0 | 0 |
| Avoirs supérieurs au TTC initial | 1 000 000 | 0 | 1 000 001 | Opération bloquée | Opération bloquée |

## 4. Modifications fonctionnelles de cette branche

La règle de solde est propagée dans les parcours suivants :

- liste et détail des factures, saisie de règlement manuel et changement de statut ;
- réservation d'un paiement en ligne et rapprochement du retour prestataire ;
- liens de paiement publics, acomptes et encaissement des acomptes ;
- relevés clients, relances manuelles et automatisées ;
- espace client et vérification publique de facture ;
- tableaux de bord, prévisions et synthèses de créances de l'assistant ;
- indicateurs de créances du groupe multi-sociétés ;
- rapport commercial personnalisé, avec séparation du TTC facturé, des avoirs validés, des ventes nettes et des encaissements.

Les tests couvrent notamment les brouillons, les avoirs validés, les règlements plafonnés au nouveau solde, le crédit client après paiement, l'absence de faux remboursement et les calculs au centime.

## 5. Ce qui n'est volontairement pas automatisé

La table `pro_avoirs` actuelle stocke un montant global et un motif ; elle ne conserve pas les lignes de l'avoir, l'allocation aux lignes de facture, les bases HT, les taux et montants de TVA par taux, les remises/frais ventilés, ni les snapshots des comptes de vente et de TVA.

En conséquence, cette branche :

- ne génère pas d'écriture SYSCOHADA automatique pour un avoir ;
- ne calcule pas de TVA à récupérer à partir d'un montant global TTC ;
- ne prétend pas produire un PDF de note d'avoir fiscalement complet ;
- n'invente pas de ventilation HT/TVA pour les avoirs historiques ;
- ne transforme pas les indicateurs de gestion simplifiés en balance générale ou en résultat comptable certifié.

Cette retenue est nécessaire : un avoir peut porter sur des lignes ou taux différents, sur une réduction générale, une remise, des frais accessoires ou des produits retournés. Sans allocation justifiée, une écriture automatique peut fausser le chiffre d'affaires et la TVA. Pour la même raison, le rapport de marge produit/service reste une estimation sur lignes de factures brutes et affiche un avertissement : il ne déduit pas les avoirs tant que ceux-ci ne sont pas affectés aux lignes d'origine.

## 6. Travaux indispensables avant conformité fiscale complète

Le prochain lot comptable devra fournir :

1. Un vrai document d'avoir daté et numéroté suivant une séquence chronologique continue, qui référence la facture initiale et porte toutes les mentions de l'article 447.
2. Des lignes d'avoir reliées aux lignes d'origine, avec quantités, prix, remises, base HT, taux de TVA, taxe, TTC et devise ; les totaux doivent être contrôlés au centime.
3. Des snapshots des comptes/journaux utilisés pour la facture initiale et une règle approuvée de correction des ventes et de la TVA.
4. Une validation atomique et idempotente : statut de l'avoir, pièce émise, écriture et audit doivent réussir ou échouer ensemble.
5. Une procédure de rapprochement pour les avoirs historiques dépourvus de détail, sans ventilation rétroactive inventée.
6. Des tests de TVA multi-taux, lignes exonérées, remises, frais, annulations, paiements préalables, remboursements, concurrence et séparation des entreprises.
7. Une recette documentée par un expert-comptable ou professionnel habilité au Sénégal, sur des exemples réels anonymisés et le régime fiscal de l'entreprise.

## 7. Contrôle avant production

Avant toute mise en production, rapprocher chaque avoir historique avec :
- la facture source et sa référence ;
- sa date et son statut ;
- le montant TTC effectivement accordé ;
- le traitement HT/TVA déclaré ;
- les encaissements et remboursements réellement exécutés ;
- le solde client restant ou créditeur.

Ne pas fusionner ni déployer cette branche avant la réussite de la CI, la revue du diff et la validation comptable de l'entreprise.


## Phase suivante : détail et comptabilisation

Le schéma d'écriture et le modèle de données nécessaires à une véritable comptabilisation SYSCOHADA des avoirs sont détaillés dans `docs/accounting/PLAN_AVOIRS_DETAIL_ET_POSTING_SYSCOHADA.md`. Cette phase n'est pas incluse dans le correctif du solde commercial de la PR #482 : elle exige des lignes HT/TVA/TTC justifiées, la reprise des comptes réellement utilisés sur la facture d'origine et une validation du modèle par le professionnel comptable de l'entreprise.
