# Règles de gestion des avoirs — Sénégal / SYSCOHADA

**État :** correction du solde commercial mise en œuvre dans la branche `fix/accounting-credit-note-balances-20261223`.  
**Périmètre :** calcul des créances, règlements, relances et lecture des soldes. Ce document ne certifie pas une comptabilité légale ni une déclaration de TVA.

## 1. Cadre à respecter

Le SYSCOHADA révisé, annexé à l'Acte uniforme relatif au droit comptable et à l'information financière (AUDCIF), constitue le référentiel comptable commun des entités relevant de son champ d'application. L'AUDCIF impose notamment une comptabilité régulière, sincère, transparente et justifiée par des pièces traçables.

Au Sénégal, l'article 447 du Code général des impôts prévoit qu'un document modifiant une facture doit faire clairement référence à la facture initiale et comporter les mentions obligatoires de facturation, notamment l'identification du fournisseur, un numéro unique chronologique, les taxes et leurs taux, ainsi que le prix TTC.

L'article 365, II, 2, c) du CGI sénégalais traite les réductions commerciales accordées après l'envoi de la facture : le fournisseur établit une facture rectificative ou une note d'avoir référencée à la facture initiale ; la TVA collectée sur la réduction peut être récupérée et le client qui a déduit la TVA initiale doit rectifier sa déduction correspondante.

Sources officielles et de référence :
- OHADA, AUDCIF et SYSCOHADA révisé : https://www.ohada.org/acte-uniforme-relatif-au-droit-comptable-et-a-linformation-financiere-audcif/
- Copie institutionnelle de l'AUDCIF publiée par le ministère sénégalais de la Justice : https://justice.sec.gouv.sn/wp-content/uploads/textes-reglements/OHADA/Acte-uniforme-relatif-droit-comptable-information-financiere-JAN-2017-JO.pdf
- CGI sénégalais, article 447 (version issue de la loi de finances 2025) : https://www.lexenegal.sn/code/code-general-impots/cgi-article-447
- CGI sénégalais, article 365 : https://www.lexenegal.sn/code/code-general-impots/cgi-article-365

## 2. Convention utilisée dans SUNUPILOT

Dans le schéma actuel, `factures.total` est le TTC de la facture et `pro_avoirs.montant` est comparé à ce total. Le montant d'avoir est donc traité dans le calcul de solde comme un **montant TTC**. Cette convention est retenue pour préserver les données et les contrats existants ; les installations doivent néanmoins afficher explicitement « montant TTC » dans leur écran de saisie avant de généraliser ce comportement.

Les montants sont manipulés au centime, avec les règles suivantes :

```
TTC net après avoirs = TTC facture - total TTC des avoirs VALIDÉS
Solde dû             = max(0, TTC net après avoirs - encaissements nets)
Crédit client        = max(0, encaissements nets - TTC net après avoirs)
```

Seuls les avoirs au statut `valide` sont déduits. Les brouillons et les avoirs rejetés n'affectent pas la créance. Le champ `factures.montant_paye` reste réservé aux encaissements nets (après remboursements réellement exécutés) : un avoir n'est jamais enregistré comme un paiement.

Un avoir validé après règlement intégral peut créer un crédit client. Ce crédit n'est **pas** automatiquement remboursé : un remboursement doit rester une opération distincte, avec une référence d'exécution réelle auprès du prestataire ou de la caisse.

Le cumul des avoirs ne peut pas dépasser le TTC d'origine. La validation verrouille la facture, recalcule le cumul sous transaction et refuse un dépassement. Les paiements manuels, acomptes, liens de paiement et checkouts utilisent ensuite le solde net et ne peuvent pas encaisser une somme déjà neutralisée par un avoir.

## 3. Ce qui est corrigé

Le service commun `server/utils/invoice-balance.js` calcule le TTC net, le solde dû, le crédit client et un état de règlement distinct du statut historique de la facture.

Les soldes enrichis sont exposés dans :
- la liste et le détail des factures ;
- les relevés et totaux clients ;
- le portail client ;
- la vérification publique et les consultations autorisées ;
- l'API publique des factures.

Le calcul est également appliqué lors :
- de la validation d'un avoir ;
- de l'enregistrement d'un paiement manuel ;
- de la réception d'un acompte ;
- de la création d'un lien de paiement ;
- de la réservation et de la confirmation des paiements en ligne ;
- de l'exécution d'un remboursement, qui recalcule ensuite le solde selon les avoirs déjà validés.

Les rappels et prévisions de créances sont calculés sur le solde net, sans présenter les créances comme des encaissements garantis.

## 4. Limite importante : pas encore d'écriture d'avoir dans le grand livre

La table actuelle `pro_avoirs` stocke uniquement un montant global et un motif. Elle ne mémorise pas :
- les lignes d'origine concernées, quantités retournées ou prestations annulées ;
- les bases HT et montants de TVA ventilés par taux ;
- l'allocation de remise initiale et de frais de livraison ;
- la ventilation des produits, services et produits accessoires ;
- les comptes, le journal et les références d'écritures d'origine.

En conséquence, un avoir global TTC ne suffit pas à déterminer de façon fiable une écriture de contrepassation sur une facture multi-lignes, multi-taux, avec remise ou frais de livraison. SUNUPILOT ne doit donc **pas** inventer une base HT ou une TVA à partir d'un montant TTC global, et ne doit pas présenter l'avoir comme déjà comptabilisé dans le grand livre ou comme une correction de TVA déclarative.

Les synthèses qui affichent le TTC des avoirs peuvent servir au suivi commercial des créances. Les indicateurs de TVA, de chiffre d'affaires comptable et de résultat restent des synthèses simplifiées tant que la ventilation et le posting comptable des avoirs ne sont pas mis en place.

## 5. Lot restant pour une conformité comptable complète

Avant toute écriture automatique, il faut valider avec le responsable comptable de l'entreprise (et, pour la conformité fiscale locale, un expert-comptable sénégalais inscrit/compétent) :
1. Le modèle de note d'avoir : références obligatoires, numérotation, NINEA/RCCM, mentions et archivage.
2. La méthode de sélection ou d'allocation des lignes d'origine, y compris retours, réductions commerciales, remises, exonérations et frais.
3. Le calcul HT/TVA/TTC par taux, l'arrondi et le traitement fiscal applicable à la nature de l'opération.
4. Les comptes du plan SYSCOHADA et le journal utilisés, en cohérence avec la pièce de vente d'origine et les règles de l'entité.
5. Le traitement d'un avoir lorsque la facture est déjà réglée : compensation sur une autre facture, maintien d'un crédit client ou remboursement effectivement exécuté.

La prochaine phase doit ajouter des lignes d'avoir immuables, des instantanés de taux et de bases HT/TVA/TTC, une validation arithmétique au centime et une comptabilisation atomique/idempotente. Les anciens avoirs globaux sans ventilation devront rester identifiés comme « non comptabilisés / à examiner » : aucune ventilation historique ne doit être inventée.

## 6. Tests attendus pour cette correction commerciale

- Un avoir en brouillon ne diminue pas le solde.
- Un avoir validé diminue le solde net et ne change pas `montant_paye`.
- Un paiement ultérieur ne dépasse pas le nouveau solde.
- Un avoir postérieur au règlement intégral crée un crédit client, pas un faux remboursement.
- Le cumul d'avoirs au-delà du TTC d'origine est refusé.
- Les opérations restent isolées par entreprise et sont compatibles avec les checkouts et remboursements.
