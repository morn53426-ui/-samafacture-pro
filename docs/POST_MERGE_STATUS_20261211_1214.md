# Addendum post-fusions — 11 décembre 2026, 12:14 UTC

**Dépôt :** `morn53426-ui/-samafacture-pro`  
**HEAD de `main` :** `075e34b8b9b24856213fbc023ed30165e5192978`  
**Nature :** état post-fusions vérifié à partir des PR GitHub, comparaisons de commits, workflows et journaux CI.

> Les six autres rapports dans ce lot restent volontairement des instantanés datés de 09:07 UTC. Leur contenu n'est pas réécrit rétroactivement ; ce document apporte le delta courant et leurs en-têtes renvoient ici.

## Fusions confirmées dans main

| PR | Sujet | HEAD validé | Commit de fusion dans main | État |
|---|---|---|---|---|
| #342 | Validation de la recette responsive et des tests | `94f12729a96cdaba7cec1850e9baf7aef13018f6` | `59594b59b5e5c7ed94ae501891cf73e8ebdba140` | fusionnée |
| #343 | Wrapper Windows `mysqldump` avec chemins contenant des espaces | `9fcb4ca170816d6fce83831fcb91259c11a06878` | `3a1eb4cb0cf91076de2ed2bbe3cd1a11642d9d2e` | fusionnée |
| #344 | Verrouillage des produits pour API publique et factures récurrentes | `c114c620800e3613f0ce628e1102cc6cdb7bd0b5` | `a76df9807d2ae8f71e801570fd1865cfbf941b6a` | fusionnée |
| #345 | Tests de classification des refus Wave/PayDunya | `072d214edf06939b4b8cbe9f1eb56b77c2e2a073` | `ebf54ad905787593096fe24275db4dbfa8104f73` | fusionnée avec le lot #346 |
| #346 | Classification des refus définitifs et réponses ambiguës des prestataires | `80b58b5f70b760d9d0146d32ad0a80cc5d44b86a` | `ebf54ad905787593096fe24275db4dbfa8104f73` | fusionnée |
| #352 | Registre d’audit HMAC et événements métier | `56629b93e1224aa202498531c216ea92c6762304` | `5ec9c302a383c4f6ed2363721fabebcf0c50a5f2` | fusionnée |
| #353 | Atomicité de la journalisation commandes/livraisons | `9d47c955818223c5b2caf68b130bc94ae0d972ce` | `024bf5a28fa69a715fbce6c9bda424851ffc8e07` | fusionnée |
| #354 | Sérialisation facture/devis et suppression de produit | `5f6824abc1d82246fd1af50d0a3cf90a37053744` | `075e34b8b9b24856213fbc023ed30165e5192978` | fusionnée |

Les PR #345 et #346 retournent le même SHA de fusion ; le correctif #346 contient les tests de classification du lot #345. Il ne s’agit pas de deux commits de fusion distincts.

## Preuves CI des changements fonctionnels

Tous les cinq workflows requis sont terminés avec succès pour chacun des HEAD validés ci-dessus.

| PR | Suite Node.js/MySQL | Visuel responsive | Exécution |
|---|---:|---|---|
| #342 | 875 tests, 873 réussis, 0 échec, 2 ignorés | 182 captures, 7 largeurs, succès | [CI](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48725150415) |
| #343 | 876 tests, 874 réussis, 0 échec, 2 ignorés | 182 captures, 7 largeurs, succès | [CI](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48770025217) |
| #344 | 883 tests, 881 réussis, 0 échec, 2 ignorés | 182 captures, 7 largeurs, succès | [CI](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48771524972) |
| #346 | 885 tests, 883 réussis, 0 échec, 2 ignorés | recette complète, succès | [CI](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48772768544) |
| #352 | 892 tests, 890 réussis, 0 échec, 2 ignorés | 182 captures, 7 largeurs, succès | [CI](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48752640780) |
| #354 | 906 tests, 904 réussis, 0 échec, 2 ignorés | 182 captures, 7 largeurs, succès | [CI](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48778889395) |

Les journaux de #354 confirment les deux ordres de verrouillage :
1. La suppression obtient le verrou d'abord : la facture est créée comme ligne libre, avec sa désignation, sa quantité et son prix conservés.
2. Le devis obtient le verrou d'abord : la suppression est refusée avec HTTP 409 et la référence historique reste liée.

Compléments confirmés sur #354 :
- Restauration d'une sauvegarde chiffrée via de vrais clients MySQL : 1 réussi, 0 échec.
- Démarrage du cluster à deux workers MySQL/Redis : succès.
- Diffusion Socket.IO entre deux instances : succès.
- Smoke test Windows du wrapper `.cmd` depuis un chemin avec espaces : succès.
- Recette responsive : 182 captures, 7 largeurs, dataset `worst`.

Artefact visuel #354 : `samafacture-recette-visuelle-2751`, ID `16519638917`, SHA-256 `e976085e4d706c544b9dbad5bcde6d32eb94be6fa17e97d3441e616a780c1b51`, rétention jusqu’au 25 décembre 2026 à 12:12:19 UTC.

## Branches documentaires et doublons

- #351 est le rapport documentaire le plus récent de ce lot ; le présent addendum l'actualise et l'aligne sur le HEAD courant.
- #347 est un instantané documentaire antérieur recouvrant six fichiers de #351. Il reste une PR distincte en brouillon ; aucun second ajout des mêmes rapports n'est nécessaire.
- Les chemins des PR #348, #349 et #350 sont tous présents dans le diff de la PR #352 qui est fusionnée. Ces anciennes PR restent ouvertes en brouillon, mais ne constituent pas des lots supplémentaires à fusionner.
- #345 est intégrée au même commit de fusion que #346 ; ne pas la réintégrer séparément.

## Garanties et limites

- `main` était protégé au moment du contrôle ; les fusions ont été effectuées via les PR, avec vérification du HEAD attendu.
- Aucune branche source n'a été supprimée ; les branches correspondantes aux PR fusionnées sont conservées.
- Aucun déploiement ni paiement réel n'a été activé.
- Les tests prestataires Wave/PayDunya sont simulés ; aucun appel de transaction réel n'est revendiqué.
- Les tests CI et les recettes visuelles ne remplacent pas une recette métier humaine en environnement d'acceptation.
