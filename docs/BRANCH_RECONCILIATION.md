# Réconciliation des branches — relevé du 11 décembre 2026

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
