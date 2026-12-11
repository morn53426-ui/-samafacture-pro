# Suivi des Pull Requests — audit financier et sécurité

Date de vérification : 11 décembre 2026, 07:17 UTC  
Dépôt : `morn53426-ui/-samafacture-pro`  
HEAD observé de `main` : `59a4a383c2717dec488174dd0fb2f9bed2da8651`

## PR sources et dépendances

| PR | Titre abrégé | Base | HEAD | État | Mergeable |
|---|---|---|---|---|---|
| #240 | Registre d’audit signé | `main` | `5bf202a141e088845b1737c7350b2c5b75bd7b10` | ouverte, brouillon, non fusionnée | non |
| #301 | Durcissement intégré #244 | branche #240 | `0641b72a8699791857fedb6eab88d7fd486cf85c` | ouverte, brouillon, non fusionnée | oui |
| #326 | API publique et factures récurrentes | branche #301 | `b2f69d8e141dc06439a410f10cbba37d84055cb5` | ouverte, brouillon, non fusionnée | oui |
| #327 | Dépenses et paiements fournisseurs | branche #326 | `1e517f610d2b14cfcfecf07e09ba2ffa2cf767f2` | ouverte, brouillon, non fusionnée | oui |
| #328 | Acomptes et remboursements | branche #327 | `cf6fdb685c7ecef5a8ca8a232ec96711345bb079` | ouverte, brouillon, non fusionnée | oui |
| #329 | Avoirs, liens de paiement et caisse | branche #328 | `a8ec60c5abfebb543721b35b41d5017a5392b52e` | ouverte, brouillon, non fusionnée | oui |
| #330 | Configuration des prestataires marchands | branche #329 | `cceab113eaf7eead98afb537b2cbbd1ef9d9d2bf` | ouverte, brouillon, non fusionnée | oui |
| #331 | Cycle de vie des essais gratuits | branche #330 | `0d596765db5e2ea86b1b9b085d254fc27fb43589` | ouverte, brouillon, non fusionnée | oui |
| #332 | Google et expirations concurrentes | branche #331 | `2d2008c1e997ddc7f54ffa3433d88d54b252d740` | ouverte, brouillon, non fusionnée | oui |
| #243 | Alertes et investigations | ancienne base #240 à `c24e432...` | `410fb8dec9a6cf1899ef41a3ca39fcfaeb736782` | ouverte, brouillon, non fusionnée | oui, base obsolète |
| #244 | Durcissement SQL et atomicité | ancienne base #240 à `c24e432...` | `0bde422247572da0776ad3da90f5f6a85c9333cb` | ouverte, brouillon, non fusionnée | non |

Les états, SHA, branches de base et indicateurs `merged` / `mergeable` sont issus des métadonnées des PR vérifiées, pas de leur seule description.

## Runs CI sur les HEAD exacts

### PR #240 — HEAD `5bf202a141e088845b1737c7350b2c5b75bd7b10`

Les cinq workflows sont terminés avec succès :
- [Tests automatisés](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48407266993)
- [Détection de secrets](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48407267006)
- [ESLint](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48407266827)
- [Audit statique](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48407266780)
- [Package ZIP source](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48407266870)

### PR #301 — HEAD `0641b72a8699791857fedb6eab88d7fd486cf85c`

Les quatre workflows sont terminés avec succès :
- [Tests automatisés](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48643532105)
- [ESLint](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48643532057)
- [Audit statique](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48643532179)
- [Package ZIP source](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48643531870)

### PR #326 — HEAD `b2f69d8e141dc06439a410f10cbba37d84055cb5`

- [Tests automatisés](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48650084961)
- [ESLint](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48650084658)
- [Audit statique](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48650085164)
- [Package ZIP source](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48650085114)

### PR #327 — HEAD `1e517f610d2b14cfcfecf07e09ba2ffa2cf767f2`

- [Tests automatisés](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48650424011)
- [ESLint](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48650424136)
- [Audit statique](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48650424029)
- [Package ZIP source](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48650424044)

### PR #328 — HEAD `cf6fdb685c7ecef5a8ca8a232ec96711345bb079`

- [Tests automatisés](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651038827)
- [ESLint](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651038907)
- [Audit statique](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651038858)
- [Package ZIP source](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651038969)

### PR #329 — HEAD `a8ec60c5abfebb543721b35b41d5017a5392b52e`

- [Tests automatisés](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651161994)
- [ESLint](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651161948)
- [Audit statique](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651161904)
- [Package ZIP source](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651161906)

### PR #330 — HEAD `cceab113eaf7eead98afb537b2cbbd1ef9d9d2bf`

- [Tests automatisés](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651279713)
- [ESLint](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651279880)
- [Audit statique](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651279664)
- [Package ZIP source](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651280457)

### PR #331 — HEAD `0d596765db5e2ea86b1b9b085d254fc27fb43589`

- [Tests automatisés](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651383140)
- [ESLint](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651383234)
- [Audit statique](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651383217)
- [Package ZIP source](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651383195)

### PR #332 — HEAD `2d2008c1e997ddc7f54ffa3433d88d54b252d740`

- [Tests automatisés](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651601716)
- [ESLint](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651601820)
- [Audit statique](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651601731)
- [Package ZIP source](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651602348)

Les quatre workflows de chaque groupe sont revenus `status=completed`, `conclusion=success` sur le SHA indiqué dans le titre de chaque section. Les runs sont liés au SHA fourni à l’API GitHub pour le contrôle ; ne pas les transférer à un autre commit.

## PR dont la fusion est confirmée

- #314 : `state=closed`, `merged=true`, merge commit `5bf202a141e088845b1737c7350b2c5b75bd7b10`, intégrée à la branche de #240 le 9 décembre 2026.
- #337 : `state=closed`, `merged=true`, merge commit `01d66ebcfff07cc370947d86cd87b9c4607010af`, intégrée à `main` le 10 décembre 2026.

Une PR fermée ne doit jamais être considérée comme fusionnée sans le champ GitHub `merged=true` et/ou un merge commit vérifié.

## PR #243 et #244 — CI historique

- #244 — HEAD `0bde422247572da0776ad3da90f5f6a85c9333cb` : tests, ESLint, audit statique et ZIP terminés avec succès ([tests](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/45919963759), [ESLint](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/45919963796), [audit statique](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/45919963770), [ZIP](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/45919963757)).
- #243 — HEAD `410fb8dec9a6cf1899ef41a3ca39fcfaeb736782` : tests, ESLint, audit statique et ZIP terminés avec succès ([tests](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/45916063885), [ESLint](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/45916063755), [audit statique](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/45916063743), [ZIP](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/45916063784)).

Ces runs sont des validations de leurs HEAD historiques. Ils ne prouvent pas que ces branches sont compatibles avec le HEAD actuel de #240 ni avec `main`.

## Revue humaine

L’API de reviews et de threads de revue pour #301 a retourné des listes vides au moment du contrôle. Les validations CI ne sont pas une approbation humaine. Les autres PR de la pile doivent également recevoir une revue de code avant toute intégration.

## Consignes

- Aucun changement de statut ou de base de PR n’a été effectué par ce suivi.
- Aucune PR n’a été fusionnée ou fermée par ce suivi.
- Une nouvelle exécution CI est nécessaire après chaque modification de branche.


## Mise à jour de la pile des essais — contrôle du 11 décembre 2026

| PR | Base | HEAD exact | Commits | Fichiers | État GitHub |
|---|---|---|---:|---:|---|
| #331 | #330 / `cceab113eaf7eead98afb537b2cbbd1ef9d9d2bf` | `0d596765db5e2ea86b1b9b085d254fc27fb43589` | 3 | 5 | ouverte, brouillon, mergeable |
| #332 | #331 / `0d596765db5e2ea86b1b9b085d254fc27fb43589` | `2d2008c1e997ddc7f54ffa3433d88d54b252d740` | 8 | 2 | ouverte, brouillon, mergeable |
| #339 | #331 / `0d596765db5e2ea86b1b9b085d254fc27fb43589` | `4f02bf6653faf1f3b5545bba2527b1f63c535783` | 9 | 9 | ouverte, brouillon, mergeable |
| #341 | #339 / `4f02bf6653faf1f3b5545bba2527b1f63c535783` | `c0a97b9108b4fba6e873108c8fbf3d0d1c0b49d4` | 2 | 2 | ouverte, brouillon, mergeable |

### CI exactes de #339

HEAD `4f02bf6653faf1f3b5545bba2527b1f63c535783` :
- [Tests automatisés](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48723384592) — success.
- [ESLint](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48723384692) — success.
- [Audit statique](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48723384711) — success.
- [ZIP source](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48723384606) — success.

### CI exactes de #341

HEAD `c0a97b9108b4fba6e873108c8fbf3d0d1c0b49d4` :
- [Tests automatisés](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48723519771) — success.
- [Détection de secrets](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48723519626) — success.
- [ESLint](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48723519611) — success.
- [Audit statique](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48723519632) — success.
- [ZIP source](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48723519630) — success.

### CI historique de #332 — à ne pas confondre avec la politique courante

HEAD `2d2008c1e997ddc7f54ffa3433d88d54b252d740` :
- [Tests automatisés](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651601716) — success.
- [ESLint](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651601820) — success.
- [Audit statique](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651601731) — success.
- [ZIP source](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48651602348) — success.

La CI verte de #332 valide les tests qu’elle contient, mais ces tests attendent 15 jours. La politique de `main` est 7 jours. La branche #341 reprend les deux fichiers de test et corrige ces attentes à 7 jours tout en incluant #339.

Décision de suivi : privilégier #331 → #339 → #341. Ne pas intégrer #332 indépendamment. Aucune PR n’a été fermée, retargetée ou fusionnée.


## Suivi complémentaire — sauvegardes, verrouillage et paiements (11 décembre 2026)

### PR #343 — restauration Windows mysqldump

HEAD `5f9b091d1e9ed122ca41e0bfbe9e80bdfe94cfef`, ouverte, brouillon, non fusionnée, base `main` au SHA `59a4a383c2717dec488174dd0fb2f9bed2da8651`, 5 commits, 5 fichiers, mergeable.
- [Tests automatisés](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48728619915) — success.
- [Smoke test wrapper Windows](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48728619958) — success.
- ESLint : run `48728619943` — success.
- Audit statique : run `48728619901` — success.
- Détection de secrets : run `48728619911` — success.
- ZIP source : run `48728619985` — success.
Fichiers : workflows de lint/tests, `server/config/backup.js`, script smoke Windows et tests de backup.

### PR #344 — verrouillage des produits API publique et facturation récurrente

HEAD `eea303e4694c2cbc254c9801fbfc7eb4e14347ed`, ouverte, brouillon, non fusionnée, base `main` au SHA `59a4a383c2717dec488174dd0fb2f9bed2da8651`, 6 commits, 6 fichiers, mergeable.
- Tests automatisés : [run 48728756109](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48728756109) — success.
- ESLint : run `48728756210` — success.
- Audit statique : run `48728756103` — success.
- Détection de secrets : run `48728756205` — success.
- ZIP source : run `48728756151` — success.
Fichiers : `server/utils/product-locking.js`, routes API publique et factures récurrentes, tests de verrouillage et workflows.

### PR #345 — classification des rejets prestataires

HEAD `072d214edf06939b4b8cbe9f1eb56b77c2e2a073`, ouverte, brouillon, non fusionnée, base `main` au SHA `59a4a383c2717dec488174dd0fb2f9bed2da8651`, 1 commit, 1 fichier, mergeable.
- Tests automatisés : [run 48730538137](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48730538137) — success.
- Audit statique : run `48730538150` — success.
- Détection de secrets : run `48730538188` — success.
- ZIP source : run `48730538220` — success.
Fichier : `server/tests/payment-timeouts.test.js`. Scénarios Wave/PayDunya pour séparer refus définitifs, réponses transitoires et timeouts.

### PR #346 — réponses prestataires invalides/non JSON

HEAD `b2403105160c85fc119c425a1e9c544485757134`, ouverte, brouillon, non fusionnée, base `main` au SHA `59a4a383c2717dec488174dd0fb2f9bed2da8651`, 4 commits, 2 fichiers, mergeable.
- Tests automatisés : [run 48732309017](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48732309017) — success.
- ESLint : run `48732308821` — success.
- Audit statique : run `48732308952` — success.
- Détection de secrets : run `48732308811` — success.
- ZIP source : run `48732309122` — success.
Fichiers : `server/config/payments.js` et `server/tests/payment-timeouts.test.js`.

### Dépendance/recouvrement #345 et #346

Les deux PR ciblent `main`, ont des bases identiques et touchent toutes deux `server/tests/payment-timeouts.test.js`. La comparaison des contenus confirme que #346 conserve les trois mêmes cas de test nommés présents dans #345 :
- délai maximal des requêtes Wave/PayDunya ;
- classification Wave des refus/statuts transitoires/timeouts ;
- classification PayDunya des refus métier/statuts ambigus.

#346 étend les scénarios avec des corps de réponse non JSON et des cas HTTP supplémentaires (notamment 401/403 et 503 non JSON), et ajoute le traitement défensif de `res.json()` dans `server/config/payments.js`. Il n’est pas nécessaire de superposer les deux branches en l’état : #346 constitue le candidat technique plus complet pour revue, tandis que #345 reste ouverte, non fermée et conservée comme historique/test isolé. Avant approbation, vérifier le diff complet de la fonction, la classification des 4xx transitoires (408/409/425/429), des 5xx, des refus métier 2xx et des réponses illisibles.

Aucun paiement réel n’a été lancé par ces tests simulés.

## PR #347 — validation finale sur HEAD observé

Snapshot GitHub interrogé le 11 décembre 2026 à 07:45 UTC :
- HEAD de la PR : `94047e48af5915ff355c80648db9dc958ac35102`.
- Base `main` : `59a4a383c2717dec488174dd0fb2f9bed2da8651`.
- PR ouverte, brouillon, mergeable ; six fichiers modifiés, tous sous `docs/`.
- Comparaison Git : 27 commits en avance, 0 en retard sur sa base déclarée.

CI terminée avec succès sur ce HEAD :
- Tests Node.js/MySQL — [run 48738884881](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48738884881) : completed/success ; **875 tests, 873 réussis, 0 échec, 2 ignorés**.
- Détection de secrets/Gitleaks — [run 48738884697](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48738884697) : completed/success.
- ZIP source — [run 48738884846](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48738884846) : completed/success.
- La recette responsive a produit 182 captures sur 7 largeurs avec le dataset `worst` et s’est terminée avec succès.

Artefact de recette : `samafacture-recette-visuelle-2659`, ID `16498308107`, taille 103 278 361 octets, SHA-256 `2e6e617fb02664a823b2fab9b6f00d8beb96b09e280530d16c71862d71b11b3a`, rétention jusqu’au 25 décembre 2026 à 07:50:46 UTC.

Ces résultats certifient uniquement le HEAD `94047e48...`. Toute modification documentaire poussée après ce snapshot crée un nouveau HEAD qui doit disposer de ses propres contrôles CI ; ne pas transférer ces conclusions à un commit ultérieur.


## Dépendance exacte des PR paiement #345 et #346

Le compare endpoint a été relancé sur les noms de branches exacts :
- `test/checkout-provider-rejection-classification-20261211` → `fix/provider-rejection-invalid-json-20261211` :  3 commits en avance, 0 retard, merge-base égal au HEAD de #345 (`072d214edf06939b4b8cbe9f1eb56b77c2e2a073`).
- La comparaison inverse établit que #345 est 3 commits en retard sur #346.

Le HEAD #346 `b2403105160c85fc119c425a1e9c544485757134` est donc un descendant de #345 et constitue son prolongement. #346 est le candidat consolidé à la revue. Ne pas fusionner #345 et #346 en deux opérations séparées ; conserver #345 ouverte, sans fermeture ni retargeting.


## Revue technique ciblée #343 et #344 — 11 décembre 2026

### #343 — wrapper Windows mysqldump
Le code normalise les guillemets optionnels de `MYSQLDUMP_PATH`. Seuls les wrappers `.cmd/.bat` sous Windows passent par le shell et leur chemin complet est cité ; `.exe` reste `shell=false`, tout comme les plateformes non Windows. Le smoke test crée un wrapper factice dans un chemin avec espaces sur un vrai runner Windows, vérifie sa sortie et le code retour, puis supprime son répertoire temporaire. La configuration reste locale opérateur, jamais issue d’une entrée HTTP.

HEAD #343 `5f9b091d1e9ed122ca41e0bfbe9e80bdfe94cfef` : les six contrôles sont tous réussis, incluant restauration chiffrée, cluster MySQL/Redis, Socket.IO, recette visuelle et captures, plus le job Windows indépendant.

### #344 — verrouillage produit
Le helper déduplique, trie et verrouille les lignes produit du tenant au moyen de `SELECT ... FOR UPDATE`. Les deux routes de création de facture appellent ce helper à l’intérieur de la transaction avant insertion des lignes. Si le produit est déjà supprimé ou n’appartient pas au tenant, l’association est détachée, sans perdre le libellé, la quantité ni le prix.

Les deux tests MySQL réels couvrent :
- API publique ayant le verrou en premier : facture conservée avec `produit_id`, suppression refusée avec HTTP 409 ;
- suppression gagnant avant la génération récurrente : facture générée avec `produit_id = NULL`, libellé, quantité et prix conservés.

HEAD #344 `eea303e4694c2cbc254c9801fbfc7eb4e14347ed` : les cinq workflows sont terminés avec succès. Cette revue est ciblée sur les fichiers modifiés et n’équivaut pas à un audit exhaustif de toutes les routes du catalogue.


## Statuts réels #302–#325 — contrôle du 11 décembre 2026

### Fermées avec fusion confirmée

| PR | Merged | Merge commit | Destination logique |
|---|---|---|---|
| #302 | true | `0641b72a8699791857fedb6eab88d7fd486cf85c` | branche #301 |
| #311 | true | `0143d4b4c3173c88f6edf31b37bddd73c4083eda` | branche #301 |
| #312 | true | `533e25c5b5c9ccc3935cb9ac7c6f49f015918e5b` | branche #301 |
| #313 | true | `738675c00bb8ca19765b23c200cad6e40c42c6ac` | branche #302, puis #301 |
| #319 | true | `cfdab9fd250b2c9ba00e7376bb87673dc96ae7a0` | branche #301 |
| #323 | true | `4ee28bf2bfcfc20dcda54a67f4a223ce76ef2021` | branche #301 |
| #324 | true | `e4336b5e809feab20fad369cd19b5389732d6fab` | branche #301 |
| #325 | true | `e532b901e1cf1d2b972f358b3d941342535007f2` | branche #301 |

La comparaison des merge commits avec `integration/audit-ledger-hardening-20261209` confirme qu’ils sont tous ancêtres du HEAD #301 `0641b72a8699791857fedb6eab88d7fd486cf85c`. Le HEAD #301 est identique au merge commit de #302.

### Toujours ouvertes en brouillon

| PR | État mergeable | En avance / retard sur base déclarée | CI sur HEAD exact |
|---|---|---:|---|
| #303 | non | 22 / 128, divergent | aucun run pull_request retourné |
| #304 | oui | 13 / 8, divergent | 4/4 success |
| #305 | oui | 14 / 167, divergent | 4/4 success |
| #306 | non | 9 / 128, divergent | 4/4 success |
| #307 | oui | 11 / 0 sur parent direct | 4/4 success |
| #308 | non | 17 / 128, divergent | 4/4 success |
| #309 | oui | 9 / 0 sur parent direct | 4/4 success |
| #310 | non | 5 / 128, divergent | 4/4 success |
| #320 | oui | PR de validation combinée | historique 7/7 success au HEAD documenté dans sa description |
| #321 | non | branche de staging | aucun run pull_request retourné |
| #322 | non | copie de garde restauration | 4/4 success sur son HEAD historique |

Les HEAD exacts et exécutions historiques :
- #304 `a5403b9b67adbd7e40f3bac39f60bd843216ffec` : tests `48313740513`, ESLint `48313740500`, audit statique `48313740375`, ZIP `48313740355`.
- #305 `3c3bc3f295a7ec9e8305d3ad43ef2aaa44c6f707` : tests `48316650548`, ESLint `48316650643`, audit statique `48316650485`, ZIP `48316650665`.
- #306 `ea81628d6257c9be632b00e9edc9ba110e4e8ec8` : tests `48321422438`, ESLint `48321422546`, audit statique `48321422740`, ZIP `48321422595`.
- #307 `2990a792a2c006437a46ed615bf2f871c2d771b2` : tests `48324639028`, ESLint `48324639702`, audit statique `48324639078`, ZIP `48324639018`.
- #308 `4f5bee91ecd9e0b34b15beccc1364b4606f22707` : tests `48344327450`, ESLint `48344327121`, audit statique `48344327238`, ZIP `48344327154`.
- #309 `fdd543814fcd34be9c31c1c7dcb3703e0ee45863` : tests `48368845137`, ESLint `48368845234`, audit statique `48368845114`, ZIP `48368845154`.
- #310 `fd06842e1fd020341e64dea806cd1058ed5734e4` : tests `48351998137`, ESLint `48351998871`, audit statique `48351998221`, ZIP `48351998755`.
- #322 `6188e480748761bb466422a84f985f161e723347` : tests `48412337559`, ESLint `48412337428`, audit statique `48412337425`, ZIP `48412337401`.

Ces runs sont historiques sur des HEAD souvent très en retard sur leur branche de base. Ne pas en déduire que les anciennes PR sont prêtes à intégrer.


## Suivi CI — PR #347 et #348, 11 décembre 2026, 08:18 UTC

### PR #347 — rapports documentaires
- État : ouverte, brouillon ; base `main` ; branche `docs/technical-audit-20261211`.
- HEAD vérifié avant cette mise à jour documentaire : `42192fa40bfb53fda37b2aa39c2f4dc93dbbdb99`; 34 commits en avance, 0 en retard, 6 fichiers.
- Tests automatisés [48742195323](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48742195323), ZIP source [48742195392](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48742195392), Gitleaks [48742195407](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48742195407) : `completed/success` sur ce SHA avant la nouvelle mise à jour des six rapports. Les nouveaux commits documentaires exigent une nouvelle CI.

### PR #348 — portage du registre sur le main refactorisé
- État : ouverte, brouillon ; base `main` au SHA `59a4a383c2717dec488174dd0fb2f9bed2da8651`.
- Branche `fix/audit-ledger-module-port-20261211`, HEAD `dac90a51cea0c89afa65dc2aacb997b81c31d29d`, 12 commits en avance et 0 en retard, 11 fichiers (1 128 additions, 3 deletions).
- ZIP [48742045966](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48742045966), Gitleaks [48742046012](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48742046012), ESLint [48742046007](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48742046007), Knip [48742045917](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48742045917) : `completed/success`.
- Tests Node.js/MySQL [48742045932](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48742045932) : `in_progress` au dernier relevé. Job ID `149836389722`, étape « Exécuter les tests » en cours ; restauration chiffrée, smoke cluster, Socket.IO et recette responsive encore `pending`. Aucun verdict global final.

### Anomalie d’intégration
#240 et #348 partagent neuf chemins et les mêmes tables de registre. Leurs numéros de schéma v26 entrent en collision avec la lignée #301 en v28. Le HEAD #301 ne reprend pas l’import de sécurité MySQL présent sur `main`. Ne pas intégrer les deux lignées indépendamment ; une convergence de schéma et de code est requise.


## Suivi CI complémentaire — #348 et #347, 11 décembre 2026, 08:26 UTC

### PR #348 — correction du teardown
- Échec initial sur HEAD `dac90a51cea0c89afa65dc2aacb997b81c31d29d` : Tests Node.js/MySQL [48742045932](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48742045932) `failure`, dépassement process timeout 12 minutes, code 124.
- Diagnostic archivé [artifact 16500172146](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48742045932/artifacts/16500172146) : enfant PID 10346 et pipes FD 23/25 restés actifs, thread principal JavaScript inactif.
- Nouveau HEAD #348 : `02b43e5b7cc02581028aaaaae9aa168206afd007`, commit de test qui supprime explicitement avoirs et acomptes avant le nettoyage du compte, puis garantit le teardown par `finally`.
- Nouveaux contrôles : ZIP 48744470055, ESLint 48744470082, Knip 48744470350, Gitleaks 48744470149 = `completed/success`.
- Tests Node/MySQL [48744470126](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48744470126) : `in_progress`, étape tests active. Restauration chiffrée, smoke cluster, Socket.IO et recette responsive non encore validés.

La cause la plus probable de l'ancien blocage est le nettoyage de fixtures : `pro_avoirs` et `pro_acomptes` ont des FK vers `factures` en `ON DELETE RESTRICT`, alors que le helper de nettoyage ne les supprimait pas. Le log de l'ancien run ne contient pas l'erreur SQL de suppression ; conserver cette conclusion comme hypothèse fortement étayée, en attente de preuve par le nouveau run.

### PR #347 — rapports documentaires
- HEAD avant le présent addendum : `a91a9281f5231b80b3c640c3cccce073fe82b3b2`.
- Tests automatisés 48744181387 : en cours au smoke test de démarrage cluster MySQL/Redis.
- Gitleaks 48744181310 et ZIP source 48744181571 : succès sur ce SHA avant le nouvel addendum.
- Les exécutions précédentes ne valident pas le nouveau HEAD créé par ce complément documentaire.


## Relevé actualisé — 11 décembre 2026

### PR #347 — audit documentaire
- HEAD contrôlé avant ce nouvel addendum : `798717edf22764a89c6847b4b2edd8f820691eee`, base `main`, PR ouverte en brouillon.
- Tests [48744940316](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48744940316) : `completed/success`, 875 tests, 873 passés, 0 échec, 2 ignorés.
- ZIP [48744940357](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48744940357) et Gitleaks [48744940414](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48744940414) : succès.
- Étapes complémentaires : restauration réelle chiffrée, cluster MySQL/Redis, Socket.IO multi-instance et responsive réussis ; 182 captures / 7 largeurs.
- Artefact responsive ID `16500084786`, nom `samafacture-recette-visuelle-2678`, SHA-256 `4e496e993111bffaf74bf0886eef2945737c624729f77224ec224e5d26b909b6`, expiration 25/12/2026 08:34:23 UTC.

### PR #348 — portage audit ledger
- HEAD courant `38fba311d7f6f499b8ba2c14097f18c657d4993b`, base `main`, 22 commits en avance / 0 en retard, 18 fichiers modifiés, ouverte et brouillon.
- Six suites de compatibilité ont été adaptées au schéma final v26 ; le contrôle des dates d'essai et la conservation des données restent inchangés.
- Le renderer PDF manquant a été ajouté à `server/utils/pdf.js`, avec restrictions réseau et partage de la file de concurrence. Le test d'intégration appelle l'export PDF en binaire.
- CI courante : ZIP 48746495449 `success`, Gitleaks 48746495479 `success`; tests 48746495512, Knip 48746495492, ESLint 48746495520 en cours lors du dernier relevé. Aucun succès global n'est présumé sur ce SHA.

### PR #350 — branche v26 de tests
- HEAD `492b856785bd5c4de1e5a7d136d9bcb5105b5d05`, base historique `fix/audit-ledger-module-port-20261211` à `02b43e5...`.
- Après avancée de la branche #348, les mêmes corrections de cinq fichiers et le dernier fichier `company-groups.test.js` ont été appliqués directement dans #348. #350 est ouverte, brouillon, `mergeable=false`, sans CI pertinente pour son ancien HEAD. Ne pas l'intégrer séparément ; aucune fermeture effectuée.

### Anciens blocages toujours ouverts
- #240 : 79 ahead / 13 behind sur `main`, `mergeable=false`.
- Lignée #240/#348 : neuf fichiers communs et implémentations concurrentes du registre.
- #301 : schéma v28 ; revalider l'import de sécurité MySQL avant convergence avec le HEAD #348 courant.


## Suivi CI actualisé — 11 décembre 2026

### PR #347 — rapports documentaires
- HEAD `0a50138e246ae45272943104f88af6f37d32d5ca), base `main), ouverte en brouillon.
- Tests [48746708053](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48746708053) : `completed/success`; 875 tests, 873 passés, 0 échec, 2 ignorés.
- ZIP [48746708061](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48746708061) et Gitleaks [48746708050](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48746708050) : succès.
- Étapes additionnelles de restauration chiffrée, cluster MySQL/Redis, Socket.IO et responsive : succès ; 182 captures / 7 largeurs.
- Artefact captures 16501813109, SHA-256 `64ea0de73115e8f89707c79c5598342b05029089c967607113fdbb3bf90421a8`, expiration 25/12/2026 08:45:06 UTC.

### PR #348 — registre et événements financiers
- HEAD courant `17d4c920e842779025ee60ea4067a89b8b652977), base `main`, 25 commits en avance / 0 en retard, 18 fichiers, PR ouverte en brouillon, mergeable.
- ZIP 48747856726, Gitleaks 48747856819, audit statique 48747856725 et ESLint 48747856940 : succès.
- Tests Node/MySQL [48747856850](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48747856850) : en cours au dernier relevé, construction Docker ; aucune réussite globale présumée.
- Couverture HMAC ajoutée : `deposit.created`, `deposit.received`, `refund.requested`, `refund.status_changed), tous dans la transaction métier. Le test vérifie 11 événements, l'absence de motifs privés et l'export PDF binaire.
- Ajout d'une vérification activeTrials au scénario de migration v20, pour préserver les périodes d'essai existantes.

### PR #350 — variante de tests
- HEAD `492b856785bd5c4de1e5a7d136d9bcb5105b5d05`, ancienne base `02b43e5...`, PR ouverte en brouillon.
- Les six fichiers de test sont maintenant équivalents à ceux de #348 ; la vérification d'essai actif a été reprise dans #348. Aucune correction unique ne reste. Ne pas intégrer séparément ; aucune fermeture ni suppression.

### Risques actifs
#240 diverge toujours 79/13 de `main). Les lignées #240/#348 se chevauchent sur neuf fichiers ; #301 est en version v28 et doit être reconcilié avec une seule migration v26+ continue.


## CI finales — #347 et #348, 11 décembre 2026, 08:56 UTC

### PR #348
- HEAD `17d4c920e842779025ee60ea4067a89b8b652977`, base `main), ouverte en brouillon, mergeable, 25 commits en avance et 0 en retard.
- Tests [48747856850](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48747856850) : `completed/success), 877 tests, 875 pass, 0 fail, 2 skipped, 83 suites.
- Restauration chiffrée, cluster MySQL/Redis, Socket.IO inter-serveurs et responsive : succès. 182 captures / 7 largeurs.
- ESLint 48747856940, Knip 48747856725, Gitleaks 48747856819, ZIP 48747856726 : succès.
- Artefact visuel 16502222770, SHA-256 `18c6e8442ca48b37de195f11438b615d72599e8e1e516602879343ed082b1720`, expiration 25/12/2026 08:53:47 UTC.

### PR #347
- HEAD `bbaecd6be05410c38c6ccbc0b89e6fd08c388f0f), base `main), ouverte en brouillon, mergeable.
- Tests [48748232087](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48748232087) : `completed/success), 875 tests, 873 pass, 0 fail, 2 skipped, 83 suites.
- Restauration chiffrée, cluster, Socket.IO et responsive : succès. 182 captures / 7 largeurs.
- ZIP 48748232032 et Gitleaks 48748232018 : succès.
- Artefact 16502905991, SHA-256 `686b67ff8e7196d4d3f51de3fbed7b673634c33fa3b73063ced92cec5d19cf5e`, expiration 25/12/2026 08:55:23 UTC.

La prochaine mise à jour documentaire sur #347 déclenche une nouvelle CI ; les preuves ci-dessus sont attachées exclusivement aux HEAD indiqués.


## Mise à jour — commits de main absents de la pile #240/#301/#326

Comparaison actuelle :
| PR | HEAD | Main en avance | Commits propres à la branche | Statut contre main |
|---|---|---:|---:|---|
| #240 | 5bf202a... | 13 | 79 | diverged, non mergeable |
| #301 | 0641b72... | 13 | 264 | diverged |
| #326 | b2f69d8... | 13 | 268 | diverged |

Les 13 commits absents de la pile incluent : fix WhatsApp (#298), override unzipper 0.12.5, upgrades bcryptjs 3.0.3 / nodemailer 10.6.4 / dotenv 18.0.10 / Redis 6.4.0 / mysql2 3.26.0, Gitleaks v3, clés RSA temporaires de tests, routeur professionnel découpé, éligibilité/locking des avoirs, runbooks et staging sécurisés, essai gratuit 7 jours.

Écarts les plus dangereux :
- #240/#301 ne conservent pas buildMysqlSecurityOptions de main ; #348 le préserve.
- #240/#301 gardent le routeur professionnel monolithique au lieu des cinq modules actuels.
- #301 garde à son HEAD TRIAL_DAYS=15 et plusieurs dépendances antérieures aux versions main.
- #301 est v28, #348 v26 ; le choix de migration doit être fait sur le parent réellement retenu, sans diminuer ni dupliquer les versions.

Aucune branche de cette pile n'a été rebasée, fusionnée, retargetée ou fermée.


## Suivi des PR sécurité/sauvegarde — 11 décembre 2026

| PR | État | HEAD abrégé | CI sur HEAD | Base vivante |
|---|---|---|---|---|
| #243 | ouverte, draft | `410fb8de` | Tests/ZIP/ESLint/Knip OK | +50 / −138 |
| #244 | ouverte, draft, mergeable=false | `0bde4222` | Tests/ZIP/ESLint/Knip OK | +72 / −138 |
| #303 | ouverte, draft | `0e706097` | aucun run retourné | +22 / −128 |
| #304 | ouverte, draft | `a5403b9b` | Tests/ZIP/ESLint/Knip OK | +13 / −8 |
| #305 | ouverte, draft | `3c3bc3f2` | Tests/ZIP/ESLint/Knip OK | +14 / −167 |
| #306 | ouverte, draft | `ea81628d` | Tests/ZIP/ESLint/Knip OK | +9 / −128 |
| #307 | ouverte, draft | `2990a792` | Tests/ZIP/ESLint/Knip OK | +11 / 0 |
| #308 | ouverte, draft | `4f5bee91` | Tests/ZIP/ESLint/Knip OK | +17 / −128 |
| #309 | ouverte, draft | `fdd54381` | Tests/ZIP/ESLint/Knip OK | +9 / 0 |
| #310 | ouverte, draft | `fd06842e` | Tests/ZIP/ESLint/Knip OK | +5 / −128 |
| #320 | ouverte, draft | `da22dd33` | Tests/ZIP/ESLint/Knip OK | +30 / 0 |
| #321 | ouverte, draft | `0c3e3555` | aucun run retourné | +2 / −68 |
| #322 | ouverte, draft | `6188e480` | Tests/ZIP/ESLint/Knip OK | +12 / −152 |

`+` et `−` mesurent l'avance et le retard par rapport à la référence de base vivante nommée. Ils ne représentent pas les commits propres face à `main`.

### PR fermées et fusionnées dans des branches d'intégration
Les PR #311, #312, #313, #319, #323, #324 et #325 sont bien fermées avec `merged=true`, mais leurs bases sont des branches `integration/*` ou `fix/*`, pas `main`. Leur fusion ne prouve donc pas que leurs changements sont présents dans `main`.

### PR #321 / #323 — même garde de restauration
Les patches de `server/restore-backup.js` et `server/tests/backup.test.js` de #321 sont identiques à ceux de #323 (garde empêchant `RESTORE_ALLOW_NON_EMPTY=true` en production). #323 est déjà fusionnée dans `integration/audit-ledger-hardening-20261209`; #321 reste ouverte sur une autre pile et n'a aucun run CI pour son HEAD. Ne pas intégrer en doublon ; garder ouverte jusqu'à réconciliation.

### PR #350 — branche de tests v26 obsolète
#350 reste ouverte en brouillon, HEAD `492b856785bd5c4de1e5a7d136d9bcb5105b5d05`, base mémorisée `02b43e5b...`. Son parent #348 a avancé au HEAD `17d4c920...` ; la comparaison au parent vivant donne 6 ahead / 12 behind. Les six modifications de tests v26 de #350 sont déjà présentes dans la PR #348 actuelle. Aucun run CI exact n'a été retourné pour #350. Ne pas fusionner séparément et ne pas fermer automatiquement.


## Suivi des PR checkout et avoirs — 11 décembre 2026

| PR | État | HEAD | Ahead / behind sur base vivante | CI |
|---|---|---|---:|---|
| #253 | ouverte, non draft, mergeable=false | `5a6763fc2a34100a2c37bc61c8626a6f66a644b3` | 9 / 128 vs main | Tests/ZIP/ESLint/Knip OK |
| #269 | ouverte, draft, mergeable=false | `0643d2aaeca545310212fdb67436904d54203f0c` | 14 / 57 vs main | Tests/ZIP/ESLint/Knip OK |
| #270 | ouverte, draft, mergeable=false | `2efd4b02a2e059b624806c2dad8c2eff2416f2ff` | 7 / 54 vs main | Tests/ZIP/ESLint/Knip OK |
| #336 | ouverte, non draft, mergeable=true | `93f93653895996859fd0462dbd87c74e0f73a48f` | 3 / 0 vs sa base refactor (base elle-même 2 / 4 vs main) | aucun run retourné |
| #337 | fermée, merged=true | `f25f25f55a01789c588a7bb7293e615c9dbf45fa` | PR fusionnée dans main | merged 2026-12-10 23:21:57 UTC |

Les trois PR checkout changent les mêmes quatre chemins cœur. #269 a une validation du fournisseur et une marge locale de 5 minutes sur l'expiration ; #253/#270 sont des variantes différentes. Une seule lignée doit être retenue et adaptée au HEAD main après revue. Aucun paiement réel n'est activé.

#336 porte le même patch fonctionnel et le même test de tenant que #337 déjà fusionnée. La laisser ouverte tant que l'utilisateur n'a pas autorisé sa fermeture, mais ne pas la réintégrer en double.


### Rectification checkout après comparaison au code de main

Les PR #253/#269/#270 sont ouvertes et non fusionnées, mais leurs fonctionnalités de réservation sont maintenant dépassées par `main` au HEAD `59a4a383...`. Le service actuel `server/services/invoice-checkout-lifecycle.js` (blob `cc4e49c0...`) conserve une réservation jusqu'à confirmation terminale du prestataire ; l'échéance locale ne libère pas la facture. Il bloque aussi une nouvelle réservation si un avoir brouillon ou un acompte à encaisser existe. Le test actuel `server/tests/invoice-checkout-concurrency.test.js` (blob `0fd28c23...`) couvre ces règles, les états terminaux Wave/PayDunya et la concurrence.

**Statut de suivi :** garder #253/#269/#270 ouvertes sans les rebaser/porter telles quelles. Ne pas fusionner leur service ou les quatre fichiers communs par-dessus main ; ne considérer qu'un défaut nouveau, non déjà testé, après comparaison de comportement.
