# Registre des tests de non-régression — 11 décembre 2026

Les résultats ci-dessous proviennent des exécutions GitHub Actions retournées pour le SHA indiqué. Un résultat de CI ancien ou vert sur un commit différent ne valide pas un autre HEAD.

## 1. Exécutions positives contrôlées

| PR / lot | HEAD exact | Workflows retournés en succès |
|---|---|---|
| #240 | `5bf202a141e088845b1737c7350b2c5b75bd7b10` | Tests automatisés, Gitleaks, ESLint, audit statique, ZIP |
| #301 | `0641b72a8699791857fedb6eab88d7fd486cf85c` | Tests automatisés, ESLint, audit statique, ZIP |
| #326 | `b2f69d8e141dc06439a410f10cbba37d84055cb5` | Tests automatisés, ESLint, audit statique, ZIP |
| #331 | `0d596765db5e2ea86b1b9b085d254fc27fb43589` | Tests automatisés, ESLint, audit statique, ZIP |
| #332 | `2d2008c1e997ddc7f54ffa3433d88d54b252d740` | Tests automatisés, ESLint, audit statique, ZIP |
| #253 | `5a6763fc2a34100a2c37bc61c8626a6f66a644b3` | Tests automatisés, ESLint, audit statique, ZIP |
| #268 | `3eed1caabe6db80938337f6e6ef69fb5ddae8bb4` | Tests automatisés, ESLint, audit statique, ZIP |
| #269 | `0643d2aaeca545310212fdb67436904d54203f0c` | Tests automatisés, ESLint, audit statique, ZIP |
| #270 | `2efd4b02a2e059b624806c2dad8c2eff2416f2ff` | Tests automatisés, ESLint, audit statique, ZIP |
| #319 | `f82f2eeb2f14b549378a3f6a6e8d59840252b285` | Tests automatisés, ESLint, audit statique, ZIP |
| #343 | `5f9b091d1e9ed122ca41e0bfbe9e80bdfe94cfef` | Tests automatisés, ESLint, Gitleaks, audit statique, ZIP, smoke Windows mysqldump |
| #344 | `eea303e4694c2cbc254c9801fbfc7eb4e14347ed` | Tests automatisés, ESLint, Gitleaks, audit statique, ZIP |
| #348 | `17d4c920e842779025ee60ea4067a89b8b652977` | Tests automatisés, ESLint, Gitleaks, audit statique, ZIP |
| #349 | `db9bbcdb5bd8d5c6c317f99446ecc4ce8ac13bab` | Tests automatisés, ESLint, Gitleaks, audit statique, ZIP |

Aucune exécution n'est ici extrapolée à un commit plus récent.

## 2. Exemples d'identifiants Actions

- #240 : tests `48407266993`, Gitleaks `48407267006`, ESLint `48407266827`, audit statique `48407266780`, ZIP `48407266870`.
- #319 : tests `48420082965`, ESLint `48420082791`, audit statique `48420082767`, ZIP `48420082772`.
- #343 : tests `48728619915`, smoke Windows `48728619958`, ESLint `48728619943`, Gitleaks `48728619911`, audit statique `48728619901`, ZIP `48728619985`.
- #344 : tests `48728756109`, ESLint `48728756210`, Gitleaks `48728756205`, audit statique `48728756103`, ZIP `48728756151`.
- #348 : tests `48747856850`, ESLint `48747856940`, Gitleaks `48747856819`, audit statique `48747856725`, ZIP `48747856726`.
- #349 : tests `48744513060`, ESLint `48744513080`, Gitleaks `48744514412`, audit statique `48744513123`, ZIP `48744513081`.

## 3. Ce qui n'a pas été exécuté par l'auditeur

Aucun environnement local du dépôt n'était disponible dans cette session. Par conséquent, les éléments suivants ne sont pas annoncés comme exécutés :

- `node --check`, tests Node ciblés et suites d'intégration en local.
- `npm audit`, Knip local, ESLint local, Gitleaks local.
- Tests de concurrence sur une base MySQL isolée.
- Tests d'isolation tenant, API et webhooks en conditions réelles.
- Création et validation complète d'un ZIP local.
- Restauration isolée d'une sauvegarde chiffrée.
- Smoke test Docker/Compose MySQL, Redis, Nginx et PDF Worker.
- Recette PDF A4, Safari, responsive et impression.

## 4. Matrice de tests à exécuter après réconciliation

| Domaine | Tests indispensables |
|---|---|
| Audit financier | Chaîne HMAC, rotation de clés, concurrence, atomicité, export et vérification par tenant |
| Paiements | Double checkout, paiement manuel concurrent, timeout, replay webhook, idempotence |
| Avoirs | Devis/annulée refusés, facture active acceptée, plafond cumulé, concurrence |
| Sauvegardes | Chiffrement, intégrité, restauration en environnement isolé, protection production |
| Produit/stock | Factures publiques et récurrentes, verrous de stock, deadlocks contrôlés |
| PDF | A4, marges, pagination, bandeau, police, Safari, export et impression |
| Abonnements | Standard/Pro/Entreprise, essai gratuit 7 jours, expiration et renouvellement simulés |
| OHADA | Journaux, comptes, écritures, équilibrage, périodes et états |
| Infrastructure | MySQL healthcheck, Redis, Nginx, worker PDF, redémarrage et reprise |

Les tests doivent être exécutés sur le SHA exact de la branche candidate après réconciliation, jamais sur une branche similaire ou un ancien HEAD.
