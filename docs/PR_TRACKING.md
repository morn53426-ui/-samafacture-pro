# Suivi des Pull Requests — relevé du 11 décembre 2026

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
