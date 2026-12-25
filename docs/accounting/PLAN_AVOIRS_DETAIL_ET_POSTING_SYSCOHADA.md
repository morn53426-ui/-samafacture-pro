# Phase suivante — Avoirs détaillés et comptabilisation SYSCOHADA

**Statut : conception comptable et technique.** Cette phase n'est pas encore codée et aucun avoir historique n'est automatiquement ventilé ou passé au grand livre.

## 1. Référentiel et incidence comptable

L'AUDCIF et le SYSCOHADA révisé s'appliquent au cadre comptable des entités de l'espace OHADA. Le guide d'application du SYSCOHADA révisé décrit le traitement des retours et des réductions commerciales établis après la facture initiale : chez le fournisseur, le compte de ventes concerné est débité du montant hors taxes, la TVA facturée correspondante est débitée lorsqu'elle s'applique, et le compte client est crédité du montant TTC de l'avoir.

Le CGI sénégalais complète ce traitement fiscal : l'article 365 II 2 c) prévoit, pour les réductions commerciales accordées après facturation, l'établissement d'une facture rectificative ou d'une note d'avoir référencée à la facture initiale, avec régularisation correspondante de la TVA lorsque les conditions du texte sont remplies. L'article 447 précise les mentions qui doivent figurer sur les factures et documents rectificatifs.

Sources de référence :
- OHADA — AUDCIF : https://www.ohada.org/acte-uniforme-relatif-au-droit-comptable-et-a-linformation-financiere-audcif/
- Guide d'application du SYSCOHADA révisé — éléments soustractifs de facture et écritures d'avoir : https://icamo.sn/wp-content/uploads/2026/04/guidesyscohada.pdf
- SYSCOHADA révisé — fonctionnement du compte 70 et du compte 443 pour les retours/réductions hors facture : https://www.msg-innov.online/gallery/ACTE%20UNIFORME%20SYSCOHADA%20REVISE.pdf
- CGI Sénégal, article 365 : https://www.lexenegal.sn/code/code-general-impots/cgi-article-365
- CGI Sénégal, article 447 : https://www.lexenegal.sn/code/code-general-impots/cgi-article-447

Ce document donne la logique générale du schéma de vente à crédit. Le compte de produit précis, le traitement des taxes, les écritures de stock et les règles fiscales doivent être rapprochés de la pièce source et validés pour l'opération réelle.

## 2. Écriture cible côté fournisseur

Pour un avoir commercial ou un retour portant sur une facture déterminée, la logique générale à mettre en œuvre est :

| Compte / nature | Sens | Montant |
|---|---:|---:|
| Compte(s) de ventes d'origine (classe 7 : 701, 706, 707, etc.) | Débit | Base HT de l'avoir ventilée |
| Compte de TVA facturée d'origine (443, ou sous-compte réellement utilisé) | Débit | TVA régularisée justifiée |
| Client (411) | Crédit | Total TTC de l'avoir |

L'écriture doit être équilibrée au centime : **débit HT + débit TVA = crédit TTC**. Le montant porté au crédit du compte 411 diminue la créance si la facture n'est pas soldée ; si le client a déjà payé davantage que le TTC net, il crée un crédit client. Il ne représente pas un décaissement.

Un remboursement exécuté ultérieurement doit rester un flux distinct. Le système possède déjà une logique de remboursement qui contre-passe le paiement d'origine (débit 411, crédit 521 Banque ou 571 Caisse, selon le moyen de paiement). Cette écriture ne doit être déclenchée qu'après preuve du remboursement effectif, et jamais à la seule validation de l'avoir.

Pour un retour physique de marchandises, un mouvement de stock séparé ne sera généré qu'après confirmation de la réception physique et du contrôle des biens. Une remise commerciale, une ristourne ou une correction de prix n'entraîne pas automatiquement une entrée en stock.

## 3. Ventilation obligatoire à conserver sur la pièce

Le schéma actuel `pro_avoirs` conserve seulement un montant global TTC présumé et un motif. La phase suivante doit ajouter des lignes immuables reliées aux lignes de la facture initiale. Chaque ligne d'avoir devra mémoriser au minimum :

- la référence de la facture et de sa ligne source ;
- une désignation figée au moment de l'émission ;
- la nature de l'opération (retour, rabais, remise, ristourne, correction, frais de livraison, autre) ;
- la quantité retournée ou la base HT de réduction ;
- le prix HT de référence, le taux de TVA d'origine et le montant HT ;
- le montant de TVA calculé et le TTC de ligne ;
- le compte de produit d'origine utilisé à la comptabilisation, lorsque l'avoir sera posté.

Le pied de pièce devra totaliser les bases HT par taux, la TVA par taux et le TTC. L'application ne doit jamais déduire un taux de TVA par défaut d'un montant TTC global. Les taux, exonérations et régimes applicables viennent de la pièce initiale et de la nature réelle de l'opération.

La remise initiale et les frais de livraison doivent être traités explicitement. L'allocation d'une réduction à plusieurs lignes doit être déterministe, au centime, et conservée en base afin qu'une réédition produise exactement la même pièce.

## 4. Contrôles avant validation et posting

1. La facture source appartient au même tenant et existe ; elle n'est ni supprimée ni annulée.
2. La note référence la facture source et possède son numéro propre, sa date et les mentions du fournisseur/client exigées.
3. Toutes les lignes d'avoir sont justifiées par une ligne source ou par un élément distinct documenté (par exemple frais de livraison).
4. Les taux et bases fiscales sont compatibles avec la pièce d'origine ; aucune TVA n'est recalculée depuis un simple TTC global.
5. Le cumul des avoirs validés et en cours de validation ne peut dépasser la valeur encore disponible par ligne et au total TTC.
6. Les arrondis sont faits en centimes avec une règle explicite et testée ; les sommes des lignes sont égales aux bases, taxes et total de l'en-tête.
7. La validation de la pièce et l'écriture de journal sont transactionnelles et idempotentes.
8. Si l'écriture de vente d'origine existe, les comptes de produits et de TVA de l'avoir reprennent les comptes réellement utilisés sur cette écriture, plutôt que les correspondances courantes modifiables.
9. La date respecte la période ouverte ; si elle est clôturée, l'application suit la règle de premier jour ouvert déjà implémentée et garde la date d'opération d'origine.
10. L'écriture validée et ses lignes restent immuables. Une correction ultérieure crée une contrepassation/écriture justificative, jamais une modification de l'écriture historique.

## 5. Intégration au grand livre existant

Les points d'entrée présents dans le code sont :
- `buildInvoiceAccountingLines(uid, invoice, conn)` construit la ventilation HT par compte de produit, ajoute la TVA au compte 443 et débite le compte 411 ;
- `postSystemEntry(...)` contrôle l'équilibre, la période, la numérotation continue et l'idempotence par type/source ;
- `postRefundAccountingEntry(...)` génère déjà une contre-écriture de remboursement à partir du compte de trésorerie et du compte 411 ;
- les écritures validées sont protégées par des triggers d'immuabilité SQL.

La future route de posting devrait être dédiée, par exemple `POST /pro/accounting/post-credit-note/:id`, et doit :
- exiger un avoir validé et entièrement ventilé ;
- exiger que la facture source possède une écriture validée ;
- reconstituer les montants à partir des lignes figées de l'avoir et des comptes de la vente source ;
- débiter les comptes de ventes et de TVA justifiés, puis créditer le compte client 411 ;
- enregistrer l'écriture avec `source_type = 'avoir'` et `source_id = id de l'avoir`, dans le journal des ventes (VE) ;
- vérifier l'équilibre, la période et l'idempotence dans la même transaction ;
- ne pas modifier `factures.montant_paye` et ne pas créer un paiement.

La route de validation de l'avoir ne doit pas créer une écriture tant que la pièce ne contient pas une ventilation complète. La validation commerciale et le posting comptable pourront être deux étapes distinctes, clairement visibles.

## 6. Traitement des avoirs historiques

Les avoirs globaux créés avant la phase de ventilation doivent être conservés sans altération et marqués `ventilation_statut = 'a_ventiler'` (ou équivalent). Ils peuvent diminuer le solde commercial selon la convention TTC déjà documentée, mais ne sont pas admissibles au posting automatique tant que leurs justificatifs ne permettent pas de reconstituer les bases, taxes et comptes d'origine.

Aucun backfill ne doit répartir automatiquement un ancien montant TTC sur les lignes de la facture : une telle ventilation pourrait inventer la base taxable, le taux ou l'objet de la réduction.

## 7. Ordre de réalisation

1. Ajouter la migration additive des lignes d'avoir et des champs d'en-tête HT/TVA/TTC/état de ventilation.
2. Ajouter le contrat API et l'interface de saisie par lignes source, avec calcul serveur et aperçu de pièce.
3. Ajouter la validation transactionnelle des lignes, plafonds et arrondis.
4. Ajouter le posting comptable explicite, idempotent, fondé sur l'écriture d'origine, puis ses tests de grand livre/balance/contrepassation.
5. Ajouter le rapprochement et la migration d'état des avoirs historiques sans inventer de ventilation.
6. Tester sur jeux représentatifs : ventes multi-taux, exonérations, remises initiales, frais de livraison, avoir partiel, avoir total, facture déjà payée, remboursement effectif, clôture de période, duplication concurrente et isolation multi-tenant.

**Préalable de mise en service :** valider le modèle de la pièce et les règles fiscales avec le professionnel comptable de l'entité au Sénégal. Je ne suis pas expert-comptable inscrit et cette conception ne vaut pas visa comptable ou fiscal.
