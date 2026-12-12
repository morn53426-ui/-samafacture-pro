# Registre des tests de non-régression — 11 décembre 2026

> **Repère historique :** ce document conserve l’instantané du 11 décembre 2026 à 09:07 UTC, établi sur l’ancien HEAD `59a4a383c2717dec488174dd0fb2f9bed2da8651`. Pour l’état après les fusions et la validation de 12:14 UTC, consulter [l’addendum post-fusions](POST_MERGE_STATUS_20261211_1214.md).


Les résultats ci-dessous proviennent des exécutions GitHub Actions retournées pour le SHA indiqué. Un résultat CI sur un ancien commit ne valide pas une autre tête de branche.

## 1. Exécutions positives contrôlées

| PR / lot | HEAD exact | Workflows retournés en succès |
|---|---|---|
| #240 | `5bf202a141e088845b1737c7350b2c5b75bd7b10` | Tests automatisés, Gitleaks, ESLint, audit statique, ZIP |
| #301 | `0641b72a8699791857fedb6eab88d7fd486cf85c` | Tests automatisés détaillés ci-dessous, ESLint, audit statique, ZIP |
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

## 2. Inspection détaillée de la CI #301

**HEAD :** `0641b72a8699791857fedb6eab88d7fd486cf85c`  
**Workflow :** [Tests automatisés — run 48643532105](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48643532105)  
**Job :** `Tests Node.js et MySQL`, ID `149499291880`, terminé avec succès.

Les logs détaillés du job ont été consultés. Ils attestent des étapes suivantes sur ce HEAD exact :

### Base et rôles MySQL

- MySQL 8 et Redis du service CI deviennent healthy.
- Docker Compose est validé ; le PDF Worker doit dépendre de l'état `service_healthy` de l'application et l'image applicative doit exposer un HEALTHCHECK.
- Le test de configuration Nginx retourne `syntax is ok` et `test is successful`.
- Une base de smoke test SQL séparée est créée dans le runner CI.
- Le compte de sauvegarde dédié vérifie les protections append-only et peut exporter les triggers via mysqldump.
- Le compte runtime peut effectuer le DML prévu, mais un CREATE TABLE permanent échoue et la visibilité des définitions de triggers lui est refusée.

### Dépendances

- Le contrôle `npm audit` du job indique 0 vulnérabilité sur l'arbre contrôlé à cette date.
- Le journal affiche toutefois un avertissement sur les scripts d'installation de `@scarf/scarf` et `puppeteer`, non encore couverts par `allowScripts`. Ce point de chaîne d'approvisionnement reste à examiner.

### Tests Node/MySQL

- Résultat du runner : 892 tests, 79 suites, 891 réussis, 0 échec, 1 ignoré.
- Les tests visibles dans les logs couvrent notamment la redaction, la concurrence et l'intégrité de la chaîne signée, l'immuabilité SQL, l'isolation stricte des tenants, la pagination/filtres et l'atomicité des événements client, facture et encaissement.
- Le test de restauration est ignoré dans cette suite générale parce qu'il est piloté séparément dans l'étape de smoke dédiée.

### Restauration réelle en environnement CI isolé

- L'étape séparée de round-trip utilise `mysqldump` et `mysql` réels dans le conteneur CI.
- Une archive `.sql.gz.enc` AES-256-GCM est créée.
- La restauration complète dans une base cible éphémère réussit : 1 test, 1 passé, 0 échec, 0 ignoré.
- Les bases source/cible et le compte SQL de test sont des ressources aléatoires créées puis nettoyées par le test dans le MySQL éphémère de ce runner GitHub Actions. Aucune base ni sauvegarde de l'utilisateur n'a été touchée.

### Infrastructure et recette responsive

- Le smoke test cluster démarre deux workers ; MySQL et Redis sont opérationnels et les routes `/api/ready` et `/api/config` répondent 200.
- Le fichier de configuration Nginx est validé par `nginx -t`.
- La recette visuelle Chromium indique : **182 captures, 7 largeurs, dataset=worst**, avec dépôt d'un artefact de 412 fichiers.
- Artefact : [captures et rapport visuel CI #301](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48643532105/artifacts/16456106624).

Ces résultats établissent une bonne couverture automatisée sur le HEAD #301, pas sur main ni sur les autres HEAD. Ils ne certifient pas Safari, l'impression A4 ou le rendu PDF physique.

## 3. Autres identifiants Actions

- #240 : tests `48407266993`, Gitleaks `48407267006`, ESLint `48407266827`, audit statique `48407266780`, ZIP `48407266870`.
- #319 : tests `48420082965`, ESLint `48420082791`, audit statique `48420082767`, ZIP `48420082772`.
- #343 : tests `48728619915`, smoke Windows `48728619958`, ESLint `48728619943`, Gitleaks `48728619911`, audit statique `48728619901`, ZIP `48728619985`.
- #344 : tests `48728756109`, ESLint `48728756210`, Gitleaks `48728756205`, audit statique `48728756103`, ZIP `48728756151`.
- #348 : tests `48747856850`, ESLint `48747856940`, Gitleaks `48747856819`, audit statique `48747856725`, ZIP `48747856726`.
- #349 : tests `48744513060`, ESLint `48744513080`, Gitleaks `48744514412`, audit statique `48744513123`, ZIP `48744513081`.

## 4. Ce qui n'a pas été exécuté par l'auditeur

Aucun environnement local du dépôt n'était disponible dans cette session. Par conséquent, les éléments suivants ne sont pas annoncés comme exécutés par l'auditeur :

- `node --check`, tests Node ciblés ou suites locales.
- `npm audit`, Knip local, ESLint local, Gitleaks local.
- Tests de concurrence supplémentaires sur une base locale isolée.
- Validation de la configuration réelle d'une installation de production.
- Restauration d'une sauvegarde utilisateur ou d'un volume Docker existant.
- Smoke test Docker/Compose exécuté par l'auditeur.
- Recette Safari, impression A4 physique et PDF sur navigateurs réels.

## 5. Matrice de tests restant à exécuter après réconciliation

| Domaine | Tests indispensables |
|---|---|
| Audit financier | Rotation de clés, concurrence prolongée, atomicité sur tous les événements critiques, exports adversariaux par tenant |
| Paiements | Double checkout, paiement manuel concurrent, timeout, rejeu webhook, idempotence |
| Avoirs | Devis/annulée refusés, facture active acceptée, plafond cumulé et concurrence |
| Sauvegardes | Capacité, archivage hors site, chiffrement, rotation de clés et restauration indépendante |
| Produit/stock | Factures publiques et récurrentes, verrous de stock, deadlocks contrôlés |
| PDF | A4, marges, pagination, bandeau, police, Safari, export et impression |
| Abonnements | Standard/Pro/Entreprise, essai gratuit de 7 jours, expiration et renouvellement simulés |
| OHADA | Journaux, comptes, écritures, équilibrage, périodes et états |
| Infrastructure | MySQL healthcheck, Redis, Nginx, PDF Worker, redémarrage et reprise sur l'environnement cible |

Les tests doivent être exécutés sur le SHA exact de la branche candidate après réconciliation, jamais sur une branche similaire ou un ancien HEAD.


## 6. Actualisation des HEAD suivis après le premier snapshot

Les workflows récents ont déclenché de nouveaux commits pendant l'audit. Les résultats ne doivent pas être reportés d'un ancien SHA au nouveau.

| PR | HEAD courant au dernier relevé | Tests principaux | Autres checks |
|---|---|---|---|
| #343 | `c2f7b2f9560c85eaa44378a1763b5340a8ed6677` | run `48752011577` réussi | Gitleaks, ESLint, audit statique et ZIP réussis |
| #344 | `eea303e4694c2cbc254c9801fbfc7eb4e14347ed` | run `48728756109` réussi | Gitleaks, ESLint, audit statique et ZIP réussis |
| #348 | `17d4c920e842779025ee60ea4067a89b8b652977` | run `48747856850` réussi | Gitleaks, ESLint, audit statique et ZIP réussis |
| #349 | `d1a090b4b51292bc288f512787332d8bb4641e8d` | run `48751823643` réussi | Gitleaks, ESLint, audit statique et ZIP réussis |
| #351 | `781b38e5cfd38209504e9a3add56be915dd79d3c` | run `48753281236` en cours | Gitleaks et ZIP réussis |

Les anciennes exécutions #343 (`5f9b091d...`) et #349 (`db9bbcdb...`) ont été réussies sur leurs SHA historiques mais ne certifient pas les HEAD actuels.

#351 est documentaire uniquement : sept fichiers docs, 18 commits d'avance et zéro retard par rapport à main au HEAD observé. La PR reste draft, ouverte et non fusionnée.


La dernière relecture a confirmé le succès des jobs de tests #343 et #349 sur les HEAD listés ci-dessus. Le workflow de tests de #351 est toujours en cours sur son HEAD documentaire `781b38e5cfd38209504e9a3add56be915dd79d3c`; seuls Gitleaks et le ZIP étaient terminés avec succès au dernier relevé.


## 7. CI du candidat consolidé v2

**Branche :** `feat/audit-ledger-consolidated-main-20261211-v2`  
**HEAD :** `8ed12e482e0b16e3a0d62479e69d01a6b02c91d2`  
**Run :** [48752640780](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48752640780)  
**Job :** Tests Node.js et MySQL, ID `149871983036`.

Au dernier relevé des steps :
- tests Node/MySQL : step terminé avec succès ;
- restauration chiffrée : step terminée avec succès ;
- smoke cluster MySQL/Redis : terminé avec succès ;
- diffusion Socket.IO entre deux instances Redis : terminée avec succès ;
- recette responsive visuelle : toujours en cours ;
- publication des captures : en attente.

Gitleaks, ESLint, audit statique/Knip et ZIP ont des checks réussis sur ce HEAD. Le workflow ne doit pas être présenté comme globalement terminé tant que la recette visuelle ne l'est pas. Le contenu des logs de sortie n'a pas pu être récupéré (réponse 404 du blob des logs) ; aucun nombre total de tests ni résultat détaillé de `npm audit` n'est repris ici.

La suite de test `audit-ledger-professional-events.test.js` couvre les événements de crédit note, dépôt/acompte, refund, payment link, cash register et cash operation. Ajouter explicitement les scénarios de commande, de transition de commande et de livraison si ces activités doivent faire partie du périmètre du registre signé.


### Correction — run #48752640780 entièrement terminé

La relecture des logs après la fin du run confirme, sur le HEAD `8ed12e482e0b16e3a0d62479e69d01a6b02c91d2` :
- tests Node/MySQL : 892 tests, 83 suites, 890 passés, 0 échec, 2 ignorés ;
- `npm audit` : `found 0 vulnerabilities` ; avertissements `allowScripts` pour `@scarf/scarf@1.4.0` et `puppeteer@25.17.0` ;
- restauration chiffrée AES-256-GCM via mysqldump/mysql : 1 test réussi ;
- smoke cluster MySQL/Redis et Socket.IO entre deux instances : réussite ;
- recette visuelle Chromium : 182 captures, 7 largeurs, dataset=worst ;
- Gitleaks, ESLint, Knip/audit statique, ZIP et workflow tests : tous en succès.

Lien du run : [Tests automatisés — consolidation v2](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48752640780).

Le nombre exact de tests est maintenant établi pour cette branche. Les deux tests ignorés sont ceux du runner Node général ; le test de restauration est exécuté séparément et passe.


## 8. Couverture HMAC des commandes et livraisons — présente sur main

Le main courant contient les événements signés suivants dans `server/routes/professionnel/sales-team.js` :
- `order.created` à la création d'une commande ;
- `order.status_changed` lors d'un changement de statut ;
- `delivery_note.created` lors de la création d'un bon de livraison ;
- la transition automatique vers `preparee` est journalisée dans la même transaction que le bon de livraison.

Le test `server/tests/audit-ledger-professional-events.test.js` vérifie :
- la séquence d'événements après création, changement de statut et génération d'un bon ;
- les identifiants d'entité, les métadonnées minimisées et l'absence de notes privées ;
- la vérification d'intégrité de la chaîne HMAC ;
- le rollback de la création de commande, d'une transition de statut et de la création d'un bon lorsque la clé/keyring HMAC est invalide.

Ces scénarios sont présents dans le code de main au SHA `0fb59c7b625e7705c0fcd19783e6071f1336f321`. La validation d'une version déployée et la recette opérationnelle restent des contrôles séparés.
