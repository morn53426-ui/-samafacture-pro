# Suivi des Pull Requests — relevé du 11 décembre 2026

> **Repère historique :** ce document conserve l’instantané du 11 décembre 2026 à 09:07 UTC, établi sur l’ancien HEAD `59a4a383c2717dec488174dd0fb2f9bed2da8651`. Pour l’état après les fusions et la validation de 12:14 UTC, consulter [l’addendum post-fusions](POST_MERGE_STATUS_20261211_1214.md).


Les statuts ci-dessous sont ceux retournés par GitHub au moment du relevé. `merged=true` est distingué de `state=closed`; la branche de base est précisée pour ne pas confondre fusion dans une branche empilée et fusion dans main.

| PR | État GitHub | Draft | Base | HEAD (40 caractères) | Fusion réelle |
|---|---|---:|---|---|---|
| #240 | open | oui | main | `5bf202a141e088845b1737c7350b2c5b75bd7b10` | non |
| #244 | open | oui | lot #240 | `0bde422247572da0776ad3da90f5f6a85c9333cb` | non |
| #301 | open | oui | lot #240 | `0641b72a8699791857fedb6eab88d7fd486cf85c` | non |
| #303 | open | oui | lot sécurité v27 | `0e7060976c06effe3952c9b21fea5cffd6295e47` | non |
| #310 | open | oui | lot sécurité v27 | `fd06842e1fd020341e64dea806cd1058ed5734e4` | non |
| #319 | closed | non | branche `integration/audit-ledger-hardening-20261209` | `f82f2eeb2f14b549378a3f6a6e8d59840252b285` | oui, dans la branche de base |
| #320 | open | oui | intégration audit | `da22dd334ea1d2cc689d75385c21b33533ee87d8` | non |
| #321 | open | oui | branche HEAD #320 | `0c3e3555a30c357e29a3ad2091acaf40350d8ebd` | non |
| #322 | open | oui | intégration audit | `6188e480748761bb466422a84f985f161e723347` | non |
| #326–#332 | open | oui | branches empilées | voir BRANCH_RECONCILIATION.md | non |
| #253 | open | non | main (base historique) | `5a6763fc2a34100a2c37bc61c8626a6f66a644b3` | non |
| #268 | open | non | main (base historique) | `3eed1caabe6db80938337f6e6ef69fb5ddae8bb4` | non |
| #269 | open | oui | main (base historique) | `0643d2aaeca545310212fdb67436904d54203f0c` | non |
| #270 | open | oui | main (base historique) | `2efd4b02a2e059b624806c2dad8c2eff2416f2ff` | non |
| #336 | open | non | refactor professionnel | `93f93653895996859fd0462dbd87c74e0f73a48f` | non |
| #337 | closed | non | main | `f25f25f55a01789c588a7bb7293e615c9dbf45fa` | oui, dans main |
| #343 | open | oui | main | `5f9b091d1e9ed122ca41e0bfbe9e80bdfe94cfef` | non |
| #344 | open | oui | main | `eea303e4694c2cbc254c9801fbfc7eb4e14347ed` | non |
| #348 | open | oui | main | `17d4c920e842779025ee60ea4067a89b8b652977` | non |
| #349 | open | oui | main | `db9bbcdb5bd8d5c6c317f99446ecc4ce8ac13bab` | non |

## Détails des merges contrôlés

### PR #319

- Fusion réelle : oui.
- Date : 9 décembre 2026, 22:42:57 UTC.
- Branche cible : `integration/audit-ledger-hardening-20261209`.
- Merge commit : `cfdab9fd250b2c9ba00e7376bb87673dc96ae7a0`.
- **Ne pas présenter comme fusionnée dans main.**

### PR #337

- Fusion réelle : oui.
- Date : 10 décembre 2026, 23:21:57 UTC.
- Branche cible : `main`.
- Merge commit : `01d66ebcfff07cc370947d86cd87b9c4607010af`.

## Doublons et dépendances

- #336 reproduit le patch fonctionnel et les tests d'éligibilité des avoirs de #337 ; sa branche comprend aussi un refactor de routes professionnelles.
- #348 et #349 sont des portages parallèles du registre d'audit avec fichiers communs.
- #326 à #332 constituent une chaîne empilée ; leur statut individuel ne signifie pas que l'ensemble est fusionnable dans main.

## Politique de suivi

Aucune PR n'a été fusionnée ou fermée pendant ce relevé. Ne pas modifier les bases des PR empilées sans comparaison préalable et sans préserver les HEAD et l'historique existants.


## Actualisation exhaustive — 11 décembre 2026

Snapshot paginé GitHub : **348 PR**, dont 73 ouvertes, 275 fermées, 175 fusionnées et 100 fermées sans fusion.

### Pile sécurité, sauvegardes et stock

| PR | État | Base | HEAD | Fusion réelle |
|---|---|---|---|---|
| #243 | ouverte, draft | lot #240 | `410fb8dec9a6cf1899ef41a3ca39fcfaeb736782` | non |
| #303 | ouverte, draft, mergeable=false | alertes v27 | `0e7060976c06effe3952c9b21fea5cffd6295e47` | non |
| #304 | ouverte, draft | branche #303 | `a5403b9b67adbd7e40f3bac39f60bd843216ffec` | non |
| #305 | ouverte, draft | audit hardening | `3c3bc3f295a7ec9e8305d3ad43ef2aaa44c6f707` | non |
| #306 | ouverte, draft, mergeable=false | alertes v27 | `ea81628d6257c9be632b00e9edc9ba110e4e8ec8` | non |
| #307 | ouverte, draft | branche #306 | `2990a792a2c006437a46ed615bf2f871c2d771b2` | non |
| #308 | ouverte, draft, mergeable=false | alertes v27 | `4f5bee91ecd9e0b34b15beccc1364b4606f22707` | non |
| #309 | ouverte, draft | branche #308 | `fdd543814fcd34be9c31c1c7dcb3703e0ee45863` | non |
| #310 | ouverte, draft, mergeable=false | alertes v27 | `fd06842e1fd020341e64dea806cd1058ed5734e4` | non |
| #311 | fermée, fusionnée | audit hardening | `07203bb2b1ed812c657e30f9d908a8756b7f662c` | dans branche empilée |
| #312 | fermée, fusionnée | audit hardening | `c6fcc2fc86611f918f876faad0e4b94f8d3ff274` | dans branche empilée |
| #313 | fermée, fusionnée | alertes v27 | `46c046eed91b93c1e14acc4ecb1505f684c52d1e` | dans branche empilée |
| #319 | fermée, fusionnée | audit hardening | `f82f2eeb2f14b549378a3f6a6e8d59840252b285` | dans branche empilée |
| #320 | ouverte, draft | audit hardening | `da22dd334ea1d2cc689d75385c21b33533ee87d8` | non |
| #321 | ouverte, draft, mergeable=false | branche #320 | `0c3e3555a30c357e29a3ad2091acaf40350d8ebd` | non |
| #322 | ouverte, draft, mergeable=false | audit hardening | `6188e480748761bb466422a84f985f161e723347` | non |
| #323 | fermée, fusionnée | audit hardening | `6f8299b5ba99806b2626dfb57618d17ce0927ae3` | dans branche empilée |
| #324 | fermée, fusionnée | audit hardening | `df9c51facb58165600ec7a6245c917b174ee97a0` | dans branche empilée |
| #325 | fermée, fusionnée | audit hardening | `8951a5c3eab0a986f3198d911de1d878c2818c00` | dans branche empilée |

### Têtes main et état CI actuel

| PR | HEAD actuel | Statut |
|---|---|---|
| #343 | `c2f7b2f9560c85eaa44378a1763b5340a8ed6677` | tous les checks retournés réussis |
| #344 | `eea303e4694c2cbc254c9801fbfc7eb4e14347ed` | tests, Gitleaks, ESLint, audit statique et ZIP réussis |
| #348 | `17d4c920e842779025ee60ea4067a89b8b652977` | tests, Gitleaks, ESLint, audit statique et ZIP réussis |
| #349 | `d1a090b4b51292bc288f512787332d8bb4641e8d` | tous les checks retournés réussis |
| #351 | `781b38e5cfd38209504e9a3add56be915dd79d3c` | tests en cours ; Gitleaks et ZIP réussis |

Les anciens checks verts de #343 sur `5f9b091d...` et de #349 sur `db9bbcdb...` ne certifient pas leurs HEAD actualisés.

### Protection de main

Ruleset GitHub `protect main` ID `27410527`, actif :
- interdiction de suppression et force-push ;
- passage obligatoire par PR ;
- résolution des conversations requise ;
- status checks stricts obligatoires : `Tests Node.js et MySQL`, `Build complete source archive` ;
- aucun bypass actor et bypass impossible ;
- **zéro approbation obligatoire et aucun reviewer requis**.

L'API classique de protection de branche a renvoyé 403, mais le ruleset actif a été lu intégralement. Les détails de l'inventaire sont dans `docs/BRANCH_INVENTORY_20261211.md`.

Aucune PR n'a été fusionnée ou fermée dans ce suivi ; aucune branche n'a été supprimée.


## Branche de consolidation sans PR — candidate audit v2

La branche `feat/audit-ledger-consolidated-main-20261211-v2` (HEAD `8ed12e482e0b16e3a0d62479e69d01a6b02c91d2`) n'avait pas de PR associée au snapshot.

- 39 commits en avance, 0 retard vs main.
- 6 commits en avance, 0 retard vs HEAD #349.
- run CI `48752640780` : tests, restauration chiffrée, smoke cluster, Socket.IO réussis ; recette visuelle encore en cours.
- Gitleaks, ESLint, audit statique et ZIP réussis.
- La variante v1 est divergente : +8/-8 par rapport à v2.

La v2 est la meilleure piste identifiée pour consolider #349 avec les événements professionnels issus du portage parallèle. Elle n'est pas une PR, n'a pas été fusionnée et n'a pas été modifiée dans le cadre de ce suivi. Aucune nouvelle PR n'est ouverte afin d'éviter de multiplier des propositions superposées avant la fin de ses validations.


### Résultat CI final du candidat v2

Le run `48752640780` sur `8ed12e482e0b16e3a0d62479e69d01a6b02c91d2` est terminé avec succès : suite Node/MySQL 892 tests (890 passés, 0 échec, 2 ignorés), restauration chiffrée 1/1, smoke cluster MySQL/Redis et Socket.IO, recette Chromium 182 captures / 7 largeurs. Gitleaks, ESLint, Knip et ZIP sont également réussis. `npm audit` signale 0 vulnérabilité, mais les scripts d'installation de @scarf/scarf et puppeteer restent à examiner.

La v2 reste une branche sans PR et n'a pas été fusionnée.


## Nouvelle PR empilée — #353

| PR | État | Base | HEAD | Vérification |
|---|---|---|---|---|
| #353 | ouverte, draft | `feat/audit-ledger-consolidated-main-20261211-v2` | `e54abe9476f05ea255d5166d38a8ce3774dd6bac` | mergeable_state clean ; aucun check-run retourné au relevé |

#353 ne cible pas main. Elle ajoute l'audit atomique des commandes, statuts et bons de livraison, avec tests de rollback. Elle doit rester ouverte en brouillon jusqu'aux résultats CI exacts et à la revue du diff.
