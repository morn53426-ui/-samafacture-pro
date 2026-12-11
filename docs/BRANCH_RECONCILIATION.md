# Réconciliation des branches — relevé du 11 décembre 2026

> **Repère historique :** ce document conserve l’instantané du 11 décembre 2026 à 09:07 UTC, établi sur l’ancien HEAD `59a4a383c2717dec488174dd0fb2f9bed2da8651`. Pour l’état après les fusions et la validation de 12:14 UTC, consulter [l’addendum post-fusions](POST_MERGE_STATUS_20261211_1214.md).


**Référence main :** `59a4a383c2717dec488174dd0fb2f9bed2da8651`  
**Nature :** instantané partiel obtenu par les métadonnées et comparaisons GitHub.

## 1. Piles d'audit financier

| PR | Base de PR | HEAD | Commits annoncés dans la PR | Fichiers modifiés |
|---|---|---|---:|---:|
| #240 | main | `5bf202a141e088845b1737c7350b2c5b75bd7b10` | 79 | 33 |
| #244 | `feat/compliance-audit-ledger-lot1-20261126` | `0bde422247572da0776ad3da90f5f6a85c9333cb` | 72 | 19 |
| #301 | `feat/compliance-audit-ledger-lot1-20261126` | `0641b72a8699791857fedb6eab88d7fd486cf85c` | 185 | 53 |
| #326 | `integration/audit-ledger-hardening-20261209` | `b2f69d8e141dc06439a410f10cbba37d84055cb5` | 4 | 8 |
| #327 | branche HEAD #326 | `1e517f610d2b14cfcfecf07e09ba2ffa2cf767f2` | 3 | 5 |
| #328 | branche HEAD #327 | `cf6fdb685c7ecef5a8ca8a232ec96711345bb079` | 9 | 4 |
| #329 | branche HEAD #328 | `a8ec60c5abfebb543721b35b41d5017a5392b52e` | 4 | 3 |
| #330 | branche HEAD #329 | `cceab113eaf7eead98afb537b2cbbd1ef9d9d2bf` | 3 | 3 |
| #331 | branche HEAD #330 | `0d596765db5e2ea86b1b9b085d254fc27fb43589` | 3 | 5 |
| #332 | branche HEAD #331 | `2d2008c1e997ddc7f54ffa3433d88d54b252d740` | 8 | 2 |

La chaîne #326 → #332 est empilée. Les nombres de commits de chaque PR ne doivent pas être additionnés comme s'il s'agissait de commits indépendants de main.

## 2. Sécurité et sauvegardes

| PR | Base | HEAD | État / note |
|---|---|---|---|
| #303 | `integration/security-alerts-lot2-v27-20261209` | `0e7060976c06effe3952c9b21fea5cffd6295e47` | ouverte, draft, mergeable=false |
| #310 | `integration/security-alerts-lot2-v27-20261209` | `fd06842e1fd020341e64dea806cd1058ed5734e4` | ouverte, draft, mergeable=false |
| #319 | `integration/audit-ledger-hardening-20261209` | `f82f2eeb2f14b549378a3f6a6e8d59840252b285` | fermée, fusionnée dans la branche de base, pas dans main |
| #320 | `integration/audit-ledger-hardening-20261209` | `da22dd334ea1d2cc689d75385c21b33533ee87d8` | ouverte, draft |
| #321 | branche HEAD #320 | `0c3e3555a30c357e29a3ad2091acaf40350d8ebd` | ouverte, draft, mergeable=false |
| #322 | `integration/audit-ledger-hardening-20261209` | `6188e480748761bb466422a84f985f161e723347` | ouverte, draft, mergeable=false |

La PR #319 a été fusionnée le 9 décembre 2026 à 22:42:57 UTC dans `integration/audit-ledger-hardening-20261209`. Le SHA de merge est `cfdab9fd250b2c9ba00e7376bb87673dc96ae7a0`.

**Lignée vérifiée :** la comparaison du merge commit #319 `cfdab9fd250b2c9ba00e7376bb87673dc96ae7a0` vers le HEAD #301 `0641b72a8699791857fedb6eab88d7fd486cf85c` retourne `ahead`, 147 commits en avance et 0 en retard. Le HEAD #301 descend donc du merge commit #319. La correction de conservation des archives est présente dans cette pile, mais pas démontrée comme intégrée à main.

## 3. Paiements

| PR | HEAD | Commits propres vs main | Retard vs main | État |
|---|---|---:|---:|---|
| #253 | `5a6763fc2a34100a2c37bc61c8626a6f66a644b3` | 9 | 128 | diverged |
| #269 | `0643d2aaeca545310212fdb67436904d54203f0c` | 14 | 57 | diverged |
| #270 | `2efd4b02a2e059b624806c2dad8c2eff2416f2ff` | 7 | 54 | diverged |

#268 (HEAD `3eed1caabe6db80938337f6e6ef69fb5ddae8bb4`) compte 2 commits propres et 57 commits de retard par rapport au HEAD de main.

## 4. Facturation et avoirs

- #337 : fusionnée dans `main` le 10 décembre 2026 à 23:21:57 UTC, merge commit `01d66ebcfff07cc370947d86cd87b9c4607010af`.
- #336 : ouverte sur `refactor/professional-routes-clean-pr-20261210`, HEAD `93f93653895996859fd0462dbd87c74e0f73a48f`. Le patch des deux fichiers touchés est identique à celui de #337. Ne pas fermer ni rebaser automatiquement ; le refactor de base doit être examiné séparément.

## 5. PR récentes basées sur main observé

| PR | Branche | HEAD | Commits propres | Retard | État GitHub |
|---|---|---|---:|---:|---|
| #343 | `fix/restore-windows-mysqldump-main-20261211` | `5f9b091d1e9ed122ca41e0bfbe9e80bdfe94cfef` | 5 | 0 | ouverte, draft, mergeable=true |
| #344 | `fix/product-locking-public-recurring-main-20261211` | `eea303e4694c2cbc254c9801fbfc7eb4e14347ed` | 6 | 0 | ouverte, draft, mergeable=true |
| #348 | `fix/audit-ledger-module-port-20261211` | `17d4c920e842779025ee60ea4067a89b8b652977` | 25 | 0 | ouverte, draft, mergeable=true |
| #349 | `feat/audit-ledger-main-port-20261211` | `db9bbcdb5bd8d5c6c317f99446ecc4ce8ac13bab` | 31 | 0 | ouverte, draft, mergeable=true |

#348 et #349 ont une importante intersection de fichiers. Leur intégration indépendante n'est pas recommandée.

## 6. Limites

Le présent relevé ne remplace pas un inventaire exhaustif des refs Git distantes. Les SHAs des branches empilées peuvent évoluer. Avant toute correction ou intégration, relire les métadonnées de PR et les HEAD exacts.


## 7. Addendum — états complets des piles sécurité et actualisation des HEAD

### Sous-pile alertes, dérive SQL et verrous

| PR | Base | HEAD observé | État | Merge réel |
|---|---|---|---|---|
| #243 | lot audit #240 | `410fb8dec9a6cf1899ef41a3ca39fcfaeb736782` | ouverte, draft | non |
| #303 | security alerts lot2 v27 | `0e7060976c06effe3952c9b21fea5cffd6295e47` | ouverte, draft, mergeable=false | non |
| #304 | branche #303 | `a5403b9b67adbd7e40f3bac39f60bd843216ffec` | ouverte, draft, mergeable=true | non |
| #305 | audit hardening | `3c3bc3f295a7ec9e8305d3ad43ef2aaa44c6f707` | ouverte, draft, mergeable=true | non |
| #306 | security alerts v27 | `ea81628d6257c9be632b00e9edc9ba110e4e8ec8` | ouverte, draft, mergeable=false | non |
| #307 | branche #306 | `2990a792a2c006437a46ed615bf2f871c2d771b2` | ouverte, draft, mergeable=true | non |
| #308 | security alerts v27 | `4f5bee91ecd9e0b34b15beccc1364b4606f22707` | ouverte, draft, mergeable=false | non |
| #309 | branche #308 | `fdd543814fcd34be9c31c1c7dcb3703e0ee45863` | ouverte, draft, mergeable=true | non |
| #310 | security alerts v27 | `fd06842e1fd020341e64dea806cd1058ed5734e4` | ouverte, draft, mergeable=false | non |
| #311 | audit hardening | `07203bb2b1ed812c657e30f9d908a8756b7f662c` | fermée, fusionnée | oui, dans audit hardening |
| #312 | audit hardening | `c6fcc2fc86611f918f876faad0e4b94f8d3ff274` | fermée, fusionnée | oui, dans audit hardening |
| #313 | security alerts lot2 v27 | `46c046eed91b93c1e14acc4ecb1505f684c52d1e` | fermée, fusionnée | oui, dans security alerts lot2 |
| #319 | audit hardening | `f82f2eeb2f14b549378a3f6a6e8d59840252b285` | fermée, fusionnée | oui, dans audit hardening |
| #320 | audit hardening | `da22dd334ea1d2cc689d75385c21b33533ee87d8` | ouverte, draft, mergeable=true | non |
| #321 | branche #320 | `0c3e3555a30c357e29a3ad2091acaf40350d8ebd` | ouverte, draft, mergeable=false | non |
| #322 | audit hardening | `6188e480748761bb466422a84f985f161e723347` | ouverte, draft, mergeable=false | non |
| #323 | audit hardening | `6f8299b5ba99806b2626dfb57618d17ce0927ae3` | fermée, fusionnée | oui, dans audit hardening |
| #324 | audit hardening | `df9c51facb58165600ec7a6245c917b174ee97a0` | fermée, fusionnée | oui, dans audit hardening |
| #325 | audit hardening | `8951a5c3eab0a986f3198d911de1d878c2818c00` | fermée, fusionnée | oui, dans audit hardening |

Les merges #311, #312, #313, #319, #323, #324 et #325 ne sont pas des merges dans main. Ils restent sur leurs branches de pile respectives.

### HEADs directs sur main actualisés

Les PR #343, #344, #348 et #349 ciblent le HEAD main `59a4a383c2717dec488174dd0fb2f9bed2da8651`. Actualisation au dernier relevé :

| PR | HEAD actuel | Avance / retard | CI du HEAD actuel |
|---|---|---|---|
| #343 | `c2f7b2f9560c85eaa44378a1763b5340a8ed6677` | 9 / 0 | tous les checks retournés réussis |
| #344 | `eea303e4694c2cbc254c9801fbfc7eb4e14347ed` | 6 / 0 | tous les checks retournés réussis |
| #348 | `17d4c920e842779025ee60ea4067a89b8b652977` | 25 / 0 | tous les checks retournés réussis |
| #349 | `d1a090b4b51292bc288f512787332d8bb4641e8d` | 33 / 0 | tous les checks retournés réussis |

#351 : documentation seulement, HEAD `781b38e5cfd38209504e9a3add56be915dd79d3c`, 12 commits en avance, 0 retard, PR draft ouverte.

### Ruleset de main

Ruleset `protect main`, ID `27410527`, enforcement `active`, inclus `refs/heads/main` :
- suppression de branche interdite ;
- non-fast-forward/force-push interdit ;
- PR requise ;
- résolution des fils de discussion requise ;
- deux status checks stricts : `Tests Node.js et MySQL`, `Build complete source archive` ;
- aucun bypass actor, bypass impossible pour l'intégration ;
- **approbations obligatoires configurées à zéro**, aucun reviewer exigé.

L'endpoint de protection classique a retourné 403, mais le ruleset effectif est consultable. La protection de main est donc vérifiée par ruleset, avec la réserve explicite de l'absence d'approbation obligatoire.

### Inventaire exhaustif

Le snapshot paginé a retourné 186 branches et 348 PR. L'inventaire individuel est conservé dans `docs/BRANCH_INVENTORY_20261211.md`.


## 8. Branche de consolidation candidate v2

| Branche | HEAD | Écart à main | Écart à #349 | CI |
|---|---|---:|---:|---|
| `feat/audit-ledger-consolidated-main-20261211` | `99e8694b841229df6f03349c9e01ace6e6d794ad` | +39 / 0 | +8 / -2 (divergence) | aucun workflow retourné |
| `feat/audit-ledger-consolidated-main-20261211-v2` | `8ed12e482e0b16e3a0d62479e69d01a6b02c91d2` | +39 / 0 | +6 / 0 | tests Node et MySQL / visuel partiellement en cours |

La v2 est strictement descendante de #349 selon la comparaison GitHub, avec six commits supplémentaires et aucun commit manquant de #349. Elle contient la migration, l'utilitaire et les routes de base du registre et ajoute notamment le portage dans les modules professionnels. La v1 et la v2 divergent de 8 commits chacune.

La CI v2 (run `48752640780`) montre les étapes tests, restauration chiffrée, smoke cluster MySQL/Redis et diffusion Socket.IO terminées en succès. La recette responsive visuelle était encore en cours au dernier relevé ; le job global ne doit donc pas être déclaré terminé. Gitleaks, ESLint, audit statique et ZIP sont réussis.

### Revue ciblée

Le test `server/tests/audit-ledger-professional-events.test.js` couvre les événements d'avoirs, acomptes, remboursements, liens de paiement, caisses et opérations de caisse ; les handlers correspondants transmettent la connexion transactionnelle à `appendAuditEvent`.

Le périmètre ne couvre pas encore les routes de commande, changement d'état de commande et création de bon de livraison : elles utilisent encore le helper historique `audit()` (`pro_audit_logs`) sans ajout à la chaîne signée. Le helper historique intercepte les erreurs de journalisation. Les revendiquer comme événements HMAC et atomiques serait inexact.

Cette branche n'a pas de PR associée au snapshot. Ne pas la fusionner directement ni créer une nouvelle PR tant que la recette visuelle est incomplète et que la portée attendue n'est pas décidée.


### Correction d'état CI — v2

Le run `48752640780` est maintenant terminé avec succès sur `8ed12e482e0b16e3a0d62479e69d01a6b02c91d2` :
- 892 tests, 83 suites, 890 passés, 0 échoué, 2 ignorés ;
- npm audit : 0 vulnérabilité ; scripts d'installation @scarf/scarf et puppeteer non couverts par allowScripts à examiner ;
- restauration AES-256-GCM par vrais clients MySQL : 1/1 réussi ;
- smoke cluster MySQL/Redis et diffusion Socket.IO : réussis ;
- recette Chromium : 182 captures, 7 largeurs, dataset worst ;
- Gitleaks, ESLint, Knip/audit statique et ZIP : réussis.

La recette responsive n'est plus en cours. Cette preuve reste attachée exclusivement au SHA v2 indiqué.


## 9. Correctif empilé — PR #353

- Branche : `fix/audit-ledger-sales-orders-delivery-atomic-20261211`
- HEAD : `e54abe9476f05ea255d5166d38a8ce3774dd6bac`
- Base : `feat/audit-ledger-consolidated-main-20261211-v2`, SHA `8ed12e482e0b16e3a0d62479e69d01a6b02c91d2`
- Comparaison : 3 commits en avance, 0 retard.
- Diff : uniquement `sales-team.js` et `audit-ledger-professional-events.test.js`.
- PR #353 ouverte en brouillon, mergeable=true / mergeable_state=clean au snapshot, non fusionnée.
- Aucun check-run disponible au premier relevé ; la validation reste en attente.

#353 est une PR empilée sur v2 et ne cible pas main.
