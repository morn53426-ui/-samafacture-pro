# Réconciliation des branches — audit financier

Date du contrôle : 11 décembre 2026, 07:17 UTC  
HEAD de référence `main` : `59a4a383c2717dec488174dd0fb2f9bed2da8651`

## Graphe de dépendances confirmé par les bases des PR

```text
main
└── #240  feat/compliance-audit-ledger-lot1-20261126
    └── #301  integration/audit-ledger-hardening-20261209
        └── #326  fix/audit-ledger-public-api-recurring-20261210
            └── #327  feat/audit-ledger-expenses-provider-payments-20261210
                └── #328  feat/audit-ledger-refunds-deposits-20261210
                    └── #329  feat/audit-ledger-credit-notes-cash-20261210
                        └── #330  feat/audit-ledger-payment-gateway-config-20261210
                            └── #331  feat/audit-ledger-trial-lifecycle-20261210
                                └── #332  test/trial-audit-google-concurrency-20261210
```

## Comparaisons Git des branches empilées

| PR | Base de comparaison | Head exact | En avance | En retard | Fichiers touchés |
|---|---|---|---:|---:|---:|
| #240 | `main` | `5bf202a141e088845b1737c7350b2c5b75bd7b10` | 79 | 13 | 33 |
| #301 | branche #240 | `0641b72a8699791857fedb6eab88d7fd486cf85c` | 185 | 0 | 53 |
| #326 | branche #301 | `b2f69d8e141dc06439a410f10cbba37d84055cb5` | 4 | 0 | 8 |
| #327 | branche #326 | `1e517f610d2b14cfcfecf07e09ba2ffa2cf767f2` | 3 | 0 | 5 |
| #328 | branche #327 | `cf6fdb685c7ecef5a8ca8a232ec96711345bb079` | 9 | 0 | 4 |
| #329 | branche #328 | `a8ec60c5abfebb543721b35b41d5017a5392b52e` | 4 | 0 | 3 |
| #330 | branche #329 | `cceab113eaf7eead98afb537b2cbbd1ef9d9d2bf` | 3 | 0 | 3 |
| #331 | branche #330 | `0d596765db5e2ea86b1b9b085d254fc27fb43589` | 3 | 0 | 5 |
| #332 | branche #331 | `2d2008c1e997ddc7f54ffa3433d88d54b252d740` | 8 | 0 | 2 |

Le nombre de commits « en avance » ci-dessus est le résultat du compare endpoint pour la branche de tête contre sa base déclarée ; il ne faut pas additionner ces valeurs pour calculer un nombre global de changements métier.

## Principaux fichiers touchés par lot

- #240 : `server/database/migrations/015_audit_ledger.sql`, son rollback, `server/utils/audit-ledger.js`, `server/routes/audit-events.js`, routes auth/clients/factures, configuration DB, UI professionnelle, PDF et tests du registre.
- #301 : Docker Compose et Compose production, provisioning SQL, configuration DB/backup, worker backup, restauration, migrations sécurité, routes auth/factures/professionnel, registre et tests de concurrence/verrouillage.
- #326 : `server/routes/factures-recurrentes.js`, `server/routes/public-api.js`, tests du registre et documentation d’exploitation.
- #327 : routes abonnement, dépenses et webhooks paiement ; tests du registre.
- #328 : routes professionnelles et tests du registre/setup (remboursements et acomptes).
- #329 : routes professionnelles et tests du registre (avoirs, liens de paiement et caisse).
- #330 : routes professionnelles et tests du registre (configuration prestataires marchands).
- #331 : middleware auth, route auth, nouveau service de cycle de vie essai gratuit et tests associés.
- #332 : tests d’essai gratuit et de concurrence des comptes Google.

## Anomalie principale : divergence #240 / main

Le compare `main...feat/compliance-audit-ledger-lot1-20261126` retourne :
- 79 commits en avance ;
- 13 commits en retard ;
- statut `diverged` ;
- 33 chemins modifiés côté branche de travail.

GitHub signale la PR #240 comme non fusionnable (`mergeable=false`). Le retard de 13 commits doit être inspecté fichier par fichier avant toute tentative de synchronisation. Ne pas faire de rebase forcé ni pousser une mise à jour de branche sans validation des changements concernés.

## Branches sécurité anciennes #243 et #244

Les PR #243 et #244 utilisent encore comme `base_sha` l’ancien commit `c24e4328896f3147cb889fce9a2578ee6afc5391) de la branche du lot 1. La branche actuelle de #240 est au SHA `5bf202a141e088845b1737c7350b2c5b75bd7b10`, soit 138 commits plus loin que ce point de base selon le compare GitHub.

- #244 : ouverte, brouillon, `mergeable=false`.
- #243 : ouverte, brouillon, `mergeable=true`, mais base obsolète.
- #301 : PR d’intégration actualisée, basée sur le HEAD courant de #240, et titrée comme portage du durcissement #244.

Recommandation : comparer les patches #244 et #243 au contenu réel de #301 avant d’actualiser ou d’abandonner quoi que ce soit. Ne pas fusionner les anciennes PR sur la base actuelle sans cette revue.

## Branche de rejeu

`replay/audit-ledger-v26-main-20261211` existe, mais la comparaison avec `main` indique `identical`, 0 commit en avance, 0 en retard et aucun fichier modifié. La branche ne constitue pas un lot de rejeu autonome.

## Intégrations confirmées

- #314 est fusionnée dans la branche de #240 (merge commit `5bf202a141e088845b1737c7350b2c5b75bd7b10`).
- #337 est fusionnée dans `main` (merge commit `01d66ebcfff07cc370947d86cd87b9c4607010af`).

## Règles de réconciliation

1. Garder les branches existantes intactes ; créer une branche dédiée pour chaque correction ou synchronisation.
2. Actualiser une seule branche de la pile à la fois.
3. Après chaque changement de base, contrôler le SHA du parent, le nombre de commits en avance/en retard, les fichiers partagés, la mergeabilité et la CI du nouveau HEAD.
4. Pour les fichiers partagés — notamment `server/routes/professionnel.js`, `server/tests/audit-ledger.test.js`, les fichiers workflow, `server/config/backup.js` et les routes de facturation — vérifier explicitement que les contributions des lots précédents sont conservées.
5. Ne pas fusionner une PR de validation combinée comme si elle était un lot fonctionnel distinct.
6. Aucune action sur `main` n’est permise dans cette procédure sans autorisation explicite.
