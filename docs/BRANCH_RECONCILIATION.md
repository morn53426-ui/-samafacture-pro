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

Les PR #243 et #244 utilisent encore comme `base_sha` l’ancien commit `c24e4328896f3147cb889fce9a2578ee6afc5391` de la branche du lot 1. La branche actuelle de #240 est au SHA `5bf202a141e088845b1737c7350b2c5b75bd7b10`, soit 138 commits plus loin que ce point de base selon le compare GitHub.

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


## Revue détaillée des 13 commits manquants sur #240

La comparaison `b13f200fb4e80026d8faa218cc323bb9fd3c0d77...main` confirme exactement 13 commits en avance sur la base historique. Les commits observés dans l’historique de `main` sont :

1. `59a4a383c2717dec488174dd0fb2f9bed2da8651` — essai gratuit ramené à 7 jours pour les inscriptions email et Google.
2. `14e5afbb486e3b3b552c935e99288629dbe4e96c` — durcissement de session/cookies, limitation de débit partagée et runbooks staging/incident.
3. `01d66ebcfff07cc370947d86cd87b9c4607010af` — éligibilité des avoirs : refus sur devis/factures annulées, revalidation et sérialisation concurrente.
4. `80c34bac1204902682bcfa90afda810a2e43fa49` — découpage des routes professionnelles par domaine.
5. `5027a3dd3832089d8cb3d081bdf3098a4de195d3` — génération de clés RSA temporaires pour les tests.
6. `898fb8ab08f53c09b51a171d840be27d687e0bf0` — mise à niveau de mysql2 vers 3.26.0.
7. `32cc8a0e789f6802b8092c61dc3dcdeed9db4bc9` — mise à niveau de Redis/node-redis vers 6.4.0.
8. `d7ca1f50b758b3eb2911c0aae738ab556bde0778` — mise à niveau de Gitleaks Action vers v3.
9. `0544e4f7d6b6ac60760b7ad454894da5e55941a9` — mise à niveau de dotenv vers 18.0.10.
10. `f5d286dba51e3ca3d527b21e750b43888e34cbbb` — mise à niveau de Nodemailer vers 10.6.4.
11. `b991a9bd5b24dc762682ba345a9861bd162ae373` — mise à niveau de bcryptjs vers 3.0.3.
12. `23659af25088d35485e94276e091b946cff16a69` — correction de la dépendance vulnérable unzipper vers 0.12.5.
13. `1a1652bf80cc0d5ef511ff544e479c9f791940a6` — correction du destinataire des partages WhatsApp (#298).

## Chemins communs entre le delta main et la pile #240 → #332

La comparaison GitHub `main...test/trial-audit-google-concurrency-20261210` confirme que la pile complète #332 est 298 commits en avance et 13 commits en retard par rapport à `main`. Sur les 73 chemins touchés par le delta des 13 commits de `main`, 25 apparaissent aussi dans la comparaison de la pile #332 :

- `.github/workflows/lint.yml`
- `.github/workflows/test.yml`
- `README.md`
- `docker-compose.yml`
- `public/js/whatsapp-share.js`
- `server/.env.example`
- `server/app.js`
- `server/config/backup.js`
- `server/config/db.js`
- `server/middleware/auth.js`
- `server/package-lock.json`
- `server/package.json`
- `server/restore-backup.js`
- `server/routes/auth.js`
- `server/routes/factures.js`
- `server/routes/professionnel.js`
- `server/tests/catalogue-type.test.js`
- `server/tests/dashboard-regression.test.js`
- `server/tests/factures.test.js`
- `server/tests/free-trial.test.js`
- `server/tests/restore-backup-roundtrip.test.js`
- `server/tests/schema-v21-upgrade-compatibility.test.js`
- `server/tests/setup.js`
- `server/tests/whatsapp-share.test.js`
- `server/utils/pdf.js`

Cette intersection est un indicateur de risque de réconciliation, pas un résultat de conflit de contenu. Les modifications peuvent être compatibles, identiques ou nécessiter un portage manuel ; chaque fichier doit être examiné avant une mise à jour de base.

## Portage prioritaire à vérifier

- `server/routes/professionnel.js` : le découpage récent en modules de domaines et les ajouts des lots de sécurité/audit ne doivent pas être superposés en écrasant les nouveaux modules. Vérifier en particulier les ajouts #328/#329 de remboursement, acomptes, avoirs et caisse.
- `server/routes/auth.js`, `server/middleware/auth.js`, `server/utils/free-trial.js`, `server/tests/free-trial.test.js` : préserver la durée de 7 jours de `main` et le cycle d’audit de #331, sans réinitialiser les essais historiques.
- `server/config/db.js`, `server/config/backup.js`, `server/restore-backup.js`, `docker-compose.yml` : conserver le durcissement SQL, les comptes séparés, le worker de sauvegarde et les configurations de déploiement/staging.
- `server/package.json` et `server/package-lock.json` : recalculer la résolution combinée et exécuter `npm audit` sur le résultat, sans réintroduire l’ancienne version vulnérable d’un paquet.
- `public/js/whatsapp-share.js` : vérifier que le correctif du destinataire #298 demeure présent, sans duplication de logique.
- `server/utils/pdf.js`, routes facture et tests associés : conserver les corrections d’impression, de pagination et de données longues.

## Recommandation après cette analyse

Ne pas synchroniser #240 ou #332 en une seule opération. Créer une branche de réconciliation à partir du HEAD exact de #240, porter les 13 commits de `main` par intégration non destructive et vérifier les 25 chemins communs. Commencer par la refactorisation professionnelle, l’authentification/essai 7 jours, la configuration SQL/Docker et les dépendances. Exécuter les tests au fur et à mesure ; mettre à jour la pile enfant une branche à la fois. Aucune opération de ce type n’a encore été réalisée.


## Cas concret de portage requis : PR #329 après le découpage des routes professionnelles

Le code actuel de `main` ne conserve plus le routeur professionnel monolithique. `server/routes/professionnel.js` est désormais un dispatcher d’environ 18 lignes qui enregistre les modules `sales-team`, `company-group`, `operations` et `accounting-crm`.

La PR #329 ajoute les appels `appendAuditEvent` dans l’ancien fichier monolithique `server/routes/professionnel.js`, notamment :
- `POST /credit-notes` → `credit_note.created` ;
- `PUT /credit-notes/:id/status` → `credit_note.status_changed` ;
- `POST /payment-links` → `payment_link.created` ;
- `POST /cash/registers` → `cash_register.created` ;
- `POST /cash/registers/:id/operations` → `cash_operation.created`.

Dans `main`,  ces routes se trouvent désormais dans `server/routes/professionnel/sales-team.js`. Les fichiers `sales-team.js`, `operations.js` et `shared.js` examinés ne contiennent pas d’appel `appendAuditEvent` au moment du contrôle.

Point essentiel : le code de crédit d’avoir présent dans `sales-team.js` contient déjà les contrôles d’éligibilité de facture active, la revalidation au moment de la validation et le verrouillage transactionnel, apportés par la PR #337 réellement fusionnée dans `main`. Le patch #329 ne doit pas remplacer ces contrôles par son ancienne version monolithique. Il faut porter uniquement les événements d’audit et leurs assertions dans le module courant, en conservant les vérifications métier déjà présentes.

Cette inspection confirme un portage manuel nécessaire, pas une fusion de fichiers ou une simple résolution automatique de conflit. Les tests associés doivent confirmer que l’événement est écrit dans la même transaction SQL que l’opération métier, que les refus/rollbacks ne créent pas d’événement de succès et que les courses concurrentes conservent leurs protections.


## Mise à jour de la pile des essais — 11 décembre 2026, 07:25 UTC

La vérification fraîche des métadonnées des PR confirme le graphe suivant, sans modification des bases :
```text
#330
└── #331  feat/audit-ledger-trial-lifecycle-20261210
    ├── #332  test/trial-audit-google-concurrency-20261210       [15 jours — ancienne règle]
    └── #339  fix/trial-seven-days-parent-331                    [7 jours]
        └── #341  fix/trial-seven-days-google-332-stacked         [7 jours + tests Google/concurrence]
```

| PR | Base exacte | HEAD | Commits propres sur sa base | Fichiers modifiés | Conclusion |
|---|---|---|---:|---:|---|
| #331 | HEAD #330 `cceab113eaf7eead98afb537b2cbbd1ef9d9d2bf` | `0d596765db5e2ea86b1b9b085d254fc27fb43589` | 3 | 5 | Socle cycle de vie, 7 jours à porter depuis main |
| #332 | HEAD #331 `0d596765db5e2ea86b1b9b085d254fc27fb43589` | `2d2008c1e997ddc7f54ffa3433d88d54b252d740` | 8 | 2 | Tests Google/concurrence, attentes de 15 jours |
| #339 | HEAD #331 `0d596765db5e2ea86b1b9b085d254fc27fb43589` | `4f02bf6653faf1f3b5545bba2527b1f63c535783` | 9 | 9 | Correctif de politique 7 jours |
| #341 | HEAD #339 `4f02bf6653faf1f3b5545bba2527b1f63c535783` | `c0a97b9108b4fba6e873108c8fbf3d0d1c0b49d4` | 2 | 2 | Correctif de tests Google/concurrence alignés à 7 jours |

Les quatre PR sont ouvertes, en brouillon et non fusionnées. GitHub les marque fusionnables à la dernière interrogation.

### Comparaison exacte #332 / #341

Les branches divergent depuis #331 :
- #332 : 8 commits propres de test, base #331 ;
- #341 : 11 commits depuis #331 (9 commits de #339 + 2 commits spécifiques de #341).

Les deux branches modifient `server/tests/free-trial.test.js` et `server/tests/google-account-concurrency.test.js`. Une comparaison ligne à ligne des assertions confirme que #341 conserve les tests de concurrence et les assertions d’événement de #332, en remplaçant uniquement les attentes de durée de 15 par 7 jours. #341 inclut également le code applicatif de #339 ; #332 ne doit donc pas être intégrée indépendamment dans la pile.

### Contrôle des sources sur #341

Sur `fix/trial-seven-days-google-332-stacked` :
- `server/utils/free-trial.js` expose `TRIAL_DAYS = 7` ;
- `server/routes/auth.js` utilise `INTERVAL 7 DAY` pour la création email et Google et journalise `duration_days: 7` ;
- `docs/security/AUDIT_LEDGER_OPERATIONS.md` documente les essais de 7 jours ;
- `server/tests/free-trial.test.js` attend 7 jours ;
- `server/tests/google-account-concurrency.test.js` attend 7 jours et conserve le scénario concurrent.

Sur la branche #332, la constante, les parcours d'inscription et les tests attendent encore 15 jours. La CI de #332 est verte pour son propre comportement historique, mais cette règle n'est pas alignée avec `main`.

### Ordre recommandé

Conserver la chaîne #330 → #331 → #339 → #341. Garder #332 ouverte comme branche historique de tests, mais ne pas la fusionner séparément ni reporter ses assertions de 15 jours dans la pile. Avant toute intégration, actualiser et valider le parent #330/#331 selon l'ordre autorisé, puis exécuter une nouvelle CI sur les HEAD exacts.


## Mise à jour — chaîne de classification des paiements (#345 → #346)

La comparaison Git directe confirme que la branche #346 descend de la branche #345 :
- Base #345 : `test/checkout-provider-rejection-classification-20261211`, HEAD `072d214edf06939b4b8cbe9f1eb56b77c2e2a073`.
- Tête #346 : `fix/provider-rejection-invalid-json-20261211`, HEAD `b2403105160c85fc119c425a1e9c544485757134`.
- Compare #345 → #346 : `ahead`, 3 commits en avance, 0 en retard, merge-base exact = HEAD #345.
- Compare inverse #346 → #345 : #345 est 3 commits en retard, aucun commit spécifique.

#346 modifie les mêmes tests `server/tests/payment-timeouts.test.js` que #345, conserve les trois tests de classification, ajoute des corps Wave/PayDunya invalides/non JSON et modifie `server/config/payments.js` pour préserver la classification du statut HTTP en cas d’échec de parsing JSON.

Conclusion : ordre de pile #345 → #346. Le candidat consolidé est le HEAD #346. Ne pas intégrer #345 comme PR indépendante en plus de #346. Garder #345 ouverte et en brouillon jusqu’à arbitrage humain ; aucun statut ou base de PR n’a été modifié.


## Réconciliation sécurité/sauvegardes #302–#325 — vérification du 11 décembre 2026

### Intégrations réellement fusionnées dans la chaîne #301

Les métadonnées GitHub confirment les PR fermées avec `merged=true`, et les comparaisons de commits confirment que leurs commits de fusion sont ancêtres du HEAD actuel de `integration/audit-ledger-hardening-20261209` (`0641b72a8699791857fedb6eab88d7fd486cf85c`) :

| PR | Sujet | État | Merge commit | Inclusion dans le HEAD #301 |
|---|---|---|---|---|
| #302 | Alertes et investigations v27 | fermée, fusionnée | `0641b72a8699791857fedb6eab88d7fd486cf85c` | HEAD #301 identique au merge #302 |
| #311 | Surveillance append-only | fermée, fusionnée | `0143d4b4c3173c88f6edf31b37bddd73c4083eda` | ancêtre confirmé |
| #312 | Ordre des verrous stock/facture | fermée, fusionnée | `533e25c5b5c9ccc3935cb9ac7c6f49f015918e5b` | ancêtre confirmé |
| #313 | Durcissement sécurité v28 | fermée, fusionnée dans la branche #302 | `738675c00bb8ca19765b23c200cad6e40c42c6ac` | ancêtre confirmé via #302 |
| #319 | Conservation des archives sans purge | fermée, fusionnée | `cfdab9fd250b2c9ba00e7376bb87673dc96ae7a0` | ancêtre confirmé |
| #323 | Garde-fou restauration production | fermée, fusionnée | `4ee28bf2bfcfc20dcda54a67f4a223ce76ef2021` | ancêtre confirmé |
| #324 | Wrapper Windows mysqldump | fermée, fusionnée | `e4336b5e809feab20fad369cd19b5389732d6fab` | ancêtre confirmé |
| #325 | Verrouillage API publique/récurrent | fermée, fusionnée | `e532b901e1cf1d2b972f358b3d941342535007f2` | ancêtre confirmé |

#314 est aussi réellement fusionnée dans la branche racine #240 au SHA `5bf202a141e088845b1737c7350b2c5b75bd7b10`. #337 est réellement fusionnée dans `main` au SHA `01d66ebcfff07cc370947d86cd87b9c4607010af`.

### Variantes ouvertes et divergentes #303–#310

Toutes les PR #303 à #310 sont encore ouvertes et en brouillon. Les comparaisons Git ont été relancées entre leur branche de base déclarée et leur branche de tête :

| PR | Comparaison base → tête | En avance | En retard | Statut compare | Mergeable GitHub |
|---|---|---:|---:|---|---|
| #303 | #302 security v27 → alert guards v27 | 22 | 128 | divergent | non |
| #304 | #303 alert guards → stock lock v27 | 13 | 8 | divergent | oui |
| #305 | #301 hardening → audit drift monitor | 14 | 167 | divergent | oui |
| #306 | #302 security v27 → audit drift v27 | 9 | 128 | divergent | non |
| #307 | #306 audit drift v27 → stock lock after audit | 11 | 0 | ahead | oui |
| #308 | #302 security v27 → audit drift v28 | 17 | 128 | divergent | non |
| #309 | #308 audit drift v28 → inventory lock v29 | 9 | 0 | ahead | oui |
| #310 | #302 security v27 → stock lock | 5 | 128 | divergent | non |

Les bases #303/#304/#306/#307/#308/#309/#310 reposent sur des variantes historiques de #302 ; #305 est elle-même 167 commits en retard par rapport à sa base actuelle. #307 et #309 n’ont pas de retard relatif à leur parent direct, mais leurs parents (#306 et #308) sont obsolètes de 128 commits. Les PR #311 et #312 ont déjà été réellement fusionnées dans la chaîne #301 et couvrent la surveillance append-only et l’ordre des verrous. Les anciennes variantes #303–#310 ne doivent pas être intégrées sur la base de leurs seules CI vertes ; comparer leurs patches avec les lots effectivement fusionnés (#302, #311, #312, #313) avant toute réutilisation.

### CI observée sur les HEAD exacts des branches ouvertes

- #303 — HEAD `0e7060976c06effe3952c9b21fea5cffd6295e47` : aucun workflow `pull_request` retourné pour ce SHA par l’API lors du contrôle.
- #304 — HEAD `a5403b9b67adbd7e40f3bac39f60bd843216ffec` : 4 workflows terminés avec succès.
- #305 — HEAD `3c3bc3f295a7ec9e8305d3ad43ef2aaa44c6f707` : 4 workflows terminés avec succès.
- #306 — HEAD `ea81628d6257c9be632b00e9edc9ba110e4e8ec8` : 4 workflows terminés avec succès.
- #307 — HEAD `2990a792a2c006437a46ed615bf2f871c2d771b2` : 4 workflows terminés avec succès.
- #308 — HEAD `4f5bee91ecd9e0b34b15beccc1364b4606f22707` : 4 workflows terminés avec succès.
- #309 — HEAD `fdd543814fcd34be9c31c1c7dcb3703e0ee45863` : 4 workflows terminés avec succès.
- #310 — HEAD `fd06842e1fd020341e64dea806cd1058ed5734e4` : 4 workflows terminés avec succès.

Ces résultats sont attachés à ces SHA historiques et ne remplacent pas une nouvelle CI sur une branche réconciliée avec #301/#240.

### PR #320–#325

- #320 : ouverte, brouillon, mergeable ; PR de validation combinée uniquement, base #301 au SHA `0641b72...`. Ne pas fusionner comme doublon des PR sources.
- #321 : ouverte, brouillon, non mergeable ; copie de staging, aucun workflow retourné pour son HEAD.
- #322 : ouverte, brouillon, non mergeable ; 4 workflows historiques réussis sur son HEAD, mais la PR #323 de garde-fou restauration a été réellement fusionnée dans #301 sur la même base historique. Ne pas intégrer #322 sans comparer précisément son patch à #323.
- #323 : fermée, réellement fusionnée dans #301.
- #324 et #325 : fermées, réellement fusionnées dans #301.

## Décision d'intégration

Le socle de sécurité et de sauvegarde est déjà agrégé dans la branche #301 : #302 + #311 + #312 + #313 + #319 + #323 + #324 + #325. Le contrôle combiné #320 n’est qu’un artefact de validation. Les anciennes variantes ouvertes #303–#310 et #321/#322 sont à conserver mais à examiner comme branches historiques, pas à intégrer directement. Les mises à jour de cette pile nécessitent une nouvelle branche dédiée depuis un HEAD exact et une nouvelle CI.


## Mise à jour — comparaison des lignées du registre, 11 décembre 2026, 08:18 UTC

### Comparaisons actuelles
| PR | HEAD | Base déclarée | En avance / en retard sur cette base | État |
|---|---|---|---:|---|
| #240 | `5bf202a141e088845b1737c7350b2c5b75bd7b10` | `main` (`59a4a383...`) | 79 / 13 | divergée, `mergeable=false` |
| #301 | `0641b72a8699791857fedb6eab88d7fd486cf85c` | #240 (`5bf202a...`) | 185 / 0 | empilée |
| #326 | `b2f69d8e141dc06439a410f10cbba37d84055cb5` | #301 (`0641b72...`) | 4 / 0 | empilée |
| #327 | `1e517f610d2b14cfcfecf07e09ba2ffa2cf767f2` | #326 (`b2f69d8...`) | 3 / 0 | empilée |
| #328 | `cf6fdb685c7ecef5a8ca8a232ec96711345bb079` | #327 (`1e517f6...`) | 9 / 0 | empilée |
| #329 | `a8ec60c5abfebb543721b35b41d5017a5392b52e` | #328 (`cf6fdb6...`) | 4 / 0 | empilée |
| #330 | `cceab113eaf7eead98afb537b2cbbd1ef9d9d2bf` | #329 (`a8ec60c...`) | 3 / 0 | empilée |
| #331 | `0d596765db5e2ea86b1b9b085d254fc27fb43589` | #330 (`cceab11...`) | 3 / 0 | empilée |
| #332 | `2d2008c1e997ddc7f54ffa3433d88d54b252d740` | #331 (`0d59676...`) | 8 / 0 | empilée |
| #348 | `dac90a51cea0c89afa65dc2aacb997b81c31d29d` | `main` (`59a4a383...`) | 12 / 0 | lignée alternative |

### Chevauchement #240 / #348
Neuf chemins communs ont été confirmés : `.env.example`, `docs/security/AUDIT_LEDGER_OPERATIONS.md`, `server/.env.example`, `server/app.js`, `server/config/db.js`, `server/database/migrations/015_audit_ledger.sql`, `server/middleware/tenant.js`, `server/routes/audit-events.js`, `server/utils/audit-ledger.js`. Les deux PR créent les mêmes tables `pro_audit_events` / `pro_audit_chain_heads`, le même moteur HMAC et les mêmes endpoints du registre. #240 intègre les triggers dans le SQL et les rend reprenables via le runner ; #348 sépare la création idempotente des deux triggers dans `server/config/db.js`. Elles ne doivent pas être intégrées comme deux fonctionnalités indépendantes.

### Incompatibilité de schéma et de configuration DB
- #240 : `CURRENT_SCHEMA_VERSION = 26`.
- #348 : `CURRENT_SCHEMA_VERSION = 26` depuis `main` version 25.
- #301 : `CURRENT_SCHEMA_VERSION = 28`.
- `main` importe `buildMysqlSecurityOptions` depuis `./mysql-security-options` ; l’extrait du HEAD #301 ne contient pas cet import et initialise le pool sans appliquer ces options. Ce delta doit être conservé lors de tout portage.

### Séquence de convergence recommandée
1. Cartographier le runner et toutes les migrations du HEAD actuel de `main`, #240, #301 et #348.
2. Choisir une seule implémentation canonique du registre ; éviter deux migrations v26 concurrentes.
3. Porter endpoints et permissions sur le routeur professionnel actuel sans restaurer l’ancien monolithe.
4. Garder le numéro de schéma monotone et attribuer un numéro unique après les migrations réellement présentes sur le parent retenu.
5. Préserver `mysql-security-options`, TLS vérifié et épinglage de la clé RSA.
6. Tester migration répétée, interruption/reprise des triggers, append atomique, vérification HMAC et accès cross-tenant.
7. Faire la convergence sur une branche dédiée ; garder toutes les PR historiques intactes.

Aucune branche n’a été rebasée, retargetée, supprimée ou fusionnée dans cette mise à jour.


## Mise à jour — CI #347 et convergence #348, 11 décembre 2026

### PR #348 — HEAD actuel
- Branche `fix/audit-ledger-module-port-20261211`, HEAD `38fba311d7f6f499b8ba2c14097f18c657d4993b`, base `main` (`59a4a383...`).
- Compare GitHub : 22 commits en avance, 0 en retard ; statut `ahead`. GitHub indique la PR mergeable ; elle reste ouverte en brouillon.
- Six tests de migration ont été alignés sur la version finale v26. Le correctif n'a pas modifié les transitions de données historiques.
- Correctif supplémentaire : l'export PDF audit utilisait une fonction absente. `genererPdfDepuisHtml` est maintenant implémentée dans `server/utils/pdf.js`, exportée et testée via le endpoint PDF.
- CI sur ce SHA : ZIP 48746495449 et Gitleaks 48746495479 réussis ; Tests 48746495512, audit statique 48746495492 et ESLint 48746495520 en cours lors du dernier contrôle.

### PR #350 — ne pas intégrer en parallèle
La PR #350 avait été créée comme enfant de l'ancien HEAD #348 `02b43e5...`. #348 a ensuite avancé, intégrant les changements d'attentes v26 dans cinq fichiers, puis le dernier fichier `company-groups.test.js`. Le HEAD de #350 est donc divergent de sa base actuelle et redondant. PR conservée ouverte en brouillon, sans fusion ni fermeture. Les changements utiles sont déjà présents sur #348.

### PR #347 — preuve de réussite
La PR documentaire `docs/technical-audit-20261211` a terminé le run [48744940316](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48744940316) avec `completed/success) : 875 tests, 873 passés, 0 échec, 2 ignorés ; restauration réelle, cluster MySQL/Redis, Socket.IO inter-serveurs et recette responsive réussis. 182 captures sur 7 largeurs. Artefact 16500084786, SHA-256 `4e496e993111bffaf74bf0886eef2945737c624729f77224ec224e5d26b909b6`, expiration 25 décembre 2026 08:34:23 UTC.
  
La mise à jour documentaire présente déclenchera une nouvelle CI ; le succès ci-dessus est strictement associé au HEAD `798717ed...`.


## Mise à jour — preuve CI #347 et évolution #348, 11 décembre 2026

### Validation documentaire #347
HEAD `0a50138e246ae45272943104f88af6f37d32d5ca), run [48746708053](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48746708053) : succès complet. 875 tests, 873 passés, 0 échec, 2 ignorés. Restauration chiffrée réelle, démarrage cluster MySQL/Redis, Socket.IO multi-instance et recette responsive worst réussis. 182 captures, 7 largeurs. Artefact 16501813109, SHA-256 `64ea0de73115e8f89707c79c5598342b05029089c967607113fdbb3bf90421a8`, expire le 25 décembre 2026 à 08:45:06 UTC.

### PR #348 — HEAD exact courant
`17d4c920e842779025ee60ea4067a89b8b652977), base `main` (`59a4a383...`), compare GitHub `ahead`, 25 commits en avance et 0 en retard. PR ouverte en brouillon, mergeable.
- ZIP 48747856726, Gitleaks 48747856819, audit statique 48747856725, ESLint 48747856940 : réussis.
- Tests Node/MySQL 48747856850 : en cours au dernier relevé, avant l'exécution des tests (étape construction Docker).

### Couverture HMAC étendue
#348 ajoute dans la même transaction les événements de création et d'encaissement d'acompte, demande de remboursement et transition de remboursement. Le test porte désormais sur 11 événements et contrôle les résultats, les métadonnées sans motif privé et l'export PDF binaire. La protection des dates d'essai actives dans le scénario v20 est aussi conservée.

### PR #350
Les six fichiers de tests de #350 ont été comparés à ceux du HEAD #348 : cinq identiques au premier contrôle ; le dernier écart était l'assertion des essais actifs et a maintenant été repris dans #348. Après normalisation du commentaire supplémentaire et des lignes vides, les six fichiers sont équivalents. La PR #350 reste ouverte en brouillon sur l'ancienne base ; aucun changement unique à intégrer. Ne pas fermer ou supprimer la PR/branche sans autorisation.

Les blocages #240 (79 ahead / 13 behind) et le conflit de lignées v26/#301 v28 restent inchangés.


## Preuves CI finales — 11 décembre 2026, 08:56 UTC

### #348 — branche d'audit signée
HEAD `17d4c920e842779025ee60ea4067a89b8b652977), base `main), compare 25 commits en avance et 0 en retard. Tests [48747856850](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48747856850) : succès, 877 tests, 875 pass, 0 fail, 2 skipped, 83 suites. Restauration chiffrée, cluster MySQL/Redis, Socket.IO, recette responsive et publication des captures réussis. 182 captures / 7 largeurs ; artefact 16502222770, SHA-256 `18c6e8442ca48b37de195f11438b615d72599e8e1e516602879343ed082b1720`. ESLint, Knip, Gitleaks et ZIP réussis.

### #347 — branche documentaire
HEAD `bbaecd6be05410c38c6ccbc0b89e6fd08c388f0f), base `main). Tests [48748232087](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48748232087) : succès, 875 tests, 873 pass, 0 fail, 2 skipped, 83 suites. Restauration chiffrée, cluster, Socket.IO, responsive et captures réussis. 182 captures / 7 largeurs ; artefact 16502905991, SHA-256 `686b67ff8e7196d4d3f51de3fbed7b673634c33fa3b73063ced92cec5d19cf5e`. ZIP et Gitleaks réussis.

### Structure non résolue
La divergence de #240 (79 ahead / 13 behind, `mergeable=false`) et le chevauchement de neuf fichiers entre #240/#348 subsistent. #301 conserve sa version de schéma v28. Les validations CI vertes de #348 ne résolvent pas automatiquement le graphe de migrations ni n'autorisent une fusion. Les PR restent ouvertes en brouillon.


## Matrice des 13 commits de main absents de #240 — 11 décembre 2026

Comparaisons contre le main actuel 59a4a383 :
- #240 HEAD 5bf202a : main est 13 commits devant ; #240 a 79 commits non présents dans main ; diverged.
- #301 HEAD 0641b72 : main est 13 commits devant ; #301 a 264 commits propres à la branche ; diverged par rapport au main, bien que mergeable contre sa base historique #240.
- #326 HEAD b2f69d8 : main est 13 commits devant ; #326 a 268 commits propres à la branche ; diverged par rapport au main.

Les 13 commits absents de la pile sont :
1. 1a1652bf — WhatsApp : fallback du téléphone et code pays entreprise.
2. 23659af2 — Dépendance unzipper corrigée avec override 0.12.5.
3. b991a9bd — bcryptjs 3.0.3.
4. f5d286db — nodemailer 10.6.4.
5. 0544e4f7 — dotenv 18.0.10.
6. d7ca1f50 — Gitleaks Action v3.
7. 32cc8a0e — Redis 6.4.0.
8. 898fb8ab — mysql2 3.26.0.
9. 5027a3dd — clés RSA éphémères de fixtures de tests.
10. 80c34bac — découpage du routeur professionnel par domaine.
11. 01d66ebc — éligibilité des avoirs, verrouillage et concurrence.
12. 14e5afbb — quick wins sécurité et runbooks staging/incident/release.
13. 59a4a383 — essai gratuit ramené à 7 jours.

Le diff global comprend notamment server/config/mysql-security-options.js, le passage de server/routes/professionnel.js à cinq modules, les scénarios de tests de sécurité MySQL, le staging et les runbooks. Le HEAD #240 ne possède pas le module MySQL TLS/RSA et garde le routeur monolithique. #301 conserve également le monolithe et, à son HEAD contrôlé, les dépendances et l'essai v15.

Plan sûr : branche de convergence depuis main, portage métier sélectif des changements encore utiles de #301/#326, conservation du module sécurité MySQL et du découpage professionnel, puis migration d'audit canonique et monotone. Pas de rebase forcé ni de merge global.


## Addendum — comparaison aux références de branche vivantes, 11 décembre 2026

Les valeurs ci-dessous sont des comparaisons du HEAD de chaque PR à la référence de base nommée actuellement, pas uniquement à l'ancien `base_sha` mémorisé dans l'objet PR.

| PR | Branche base vivante | HEAD | Ahead | Behind | Note |
|---|---|---|---:|---:|---|
| #243 | `feat/compliance-audit-ledger-lot1-20261126` | `410fb8de` | 50 | 138 | base obsolète ; version de schéma v26 concurrente |
| #244 | même branche | `0bde4222` | 72 | 138 | base obsolète ; mergeable=false |
| #303 | `integration/security-alerts-lot2-v27-20261209` | `0e706097` | 22 | 128 | divergence |
| #304 | `integration/security-alert-guards-v27-20261209` | `a5403b9b` | 13 | 8 | divergence ; recouvrement avec #303 et #307 |
| #305 | `integration/audit-ledger-hardening-20261209` | `3c3bc3f2` | 14 | 167 | divergence forte |
| #306 | `integration/security-alerts-lot2-v27-20261209` | `ea81628d` | 9 | 128 | divergence |
| #307 | `integration/audit-ledger-drift-v27-20261209` | `2990a792` | 11 | 0 | parent aligné |
| #308 | `integration/security-alerts-lot2-v27-20261209` | `4f5bee91` | 17 | 128 | divergence |
| #309 | `integration/audit-ledger-drift-v28-20261209` | `fdd54381` | 9 | 0 | parent aligné |
| #310 | `integration/security-alerts-lot2-v27-20261209` | `fd06842e` | 5 | 128 | divergence |
| #320 | `integration/audit-ledger-hardening-20261209` | `da22dd33` | 30 | 0 | parent aligné |
| #321 | `integration/stacked-security-stock-audit-verify-20261209` | `0c3e3555` | 2 | 68 | divergence, doublon probable de #323 |
| #322 | `integration/audit-ledger-hardening-20261209` | `6188e480` | 12 | 152 | divergence forte |

### Collision de migrations v26
La référence vivante `feat/compliance-audit-ledger-lot1-20261126` possède déjà `CURRENT_SCHEMA_VERSION = 26` et appelle `015_audit_ledger.sql`. Le HEAD #243, 138 commits en retard sur cette référence, déclare aussi v26 mais ajoute `015_security_alerts_cases.sql` sans reprendre l'appel du registre d'audit du parent vivant. Comme les migrations de bases existantes ne sont relancées que si `meta.version < CURRENT_SCHEMA_VERSION`, un tenant déjà en v26 pourrait sauter la migration des tables d'alertes. Prévoir v27 + migration 016, puis mettre à jour tests et rollbacks ; ne pas diminuer la version ni remplacer le registre d'audit.

### Piles avec fichiers communs
- #243 et #244 : `server/app.js`, `server/config/db.js`.
- #303 et #304 : workflows, documentation alertes, `server/routes/security-alerts.js`, `server/tests/security-alerts.test.js`.
- #305, #306 et #308 : schéma d'audit, configuration de sauvegarde, worker et tests de restauration.
- #304, #307, #309 et #310 : `server/routes/factures.js`, `server/routes/professionnel.js`, `server/tests/stock.test.js` (à des degrés différents).

Aucune branche n'a été rebasée, retargetée, supprimée ou fusionnée pendant ce contrôle.


## Addendum — checkout et avoirs

### Paiements — comparaison aux refs vivantes
| PR | Branche de base | HEAD | Ahead | Behind | Fichiers communs checkout |
|---|---|---|---:|---:|---|
| #253 | `main` | `5a6763fc` | 9 | 128 | oui |
| #269 | `main` | `0643d2aa` | 14 | 57 | oui |
| #270 | `main` | `2efd4b02` | 7 | 54 | oui |

#253, #269 et #270 changent les mêmes fichiers de routes facture/professionnel, le service `invoice-checkout-lifecycle.js` et le test de concurrence. Leurs bases déclarées sont anciennes ; elles doivent être portées sur le main actuel avant intégration, puis validées ensemble. Les CI sur les SHA listés sont toutes terminées en succès, mais n'effacent pas les divergences.

### Avoirs
#337 a été fusionnée dans `main` (2026-12-10 23:21:57 UTC). Le diff de #336 sur `sales-team.js` et `professional-tenant.test.js` est identique au diff de #337. #336 cible une branche `refactor/professional-routes-clean-pr-20261210` dont la tête est à 2 commits en avance / 4 en retard sur `main`. Ne pas reprendre le même correctif une deuxième fois.


## Rectification — checkout déjà intégré au main actuel

L'inspection du HEAD actuel `main` `59a4a383c2717dec488174dd0fb2f9bed2da8651` montre que le service `server/services/invoice-checkout-lifecycle.js` (blob `cc4e49c086fffe4202f052dc858631332da2bdd8`) comprend déjà une logique plus complète que les variantes #253/#269/#270 :
- facture verrouillée avec `SELECT ... FOR UPDATE` avant réservation ;
- checkout actif conservé tant qu'un statut terminal du prestataire n'a pas été confirmé ; `expire_at` déclenche une réconciliation mais ne libère pas seul ;
- confirmation terminale explicite Wave (`checkout_status=expired`) et PayDunya (`cancelled`, `canceled`, `failed`) ;
- blocage d'un nouveau checkout lorsqu'un avoir est en brouillon ou un acompte est à encaisser.

Les trois branches anciennes vérifiaient l'expiration locale de façon différente (et #269 ajoutait une marge), mais aucune ne reproduit la règle plus stricte déjà sur `main`. Les trois PR doivent être classées **supersédées pour la logique de réservation**. Ne pas les rebaser ou recopier sans un delta précis démontré par un test ; ne pas les fermer automatiquement. La base actuelle est l'autorité de convergence.
