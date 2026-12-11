# Registre des tests de régression — SamaFacture-Pro

Date de mise à jour : 11 décembre 2026  
HEAD de référence `main` : `59a4a383c2717dec488174dd0fb2f9bed2da8651`

## Règle de preuve

Un test est déclaré réussi uniquement lorsque le run GitHub Actions correspondant au SHA exact affiche `status=completed` et `conclusion=success`. Une description de PR, un run réussi sur un ancien commit ou un workflow d’une branche parente ne vaut pas validation du HEAD courant.

Aucun test local n’a été exécuté pendant cette session, faute de clone et de runtime de test attachés à cette exécution.

## CI confirmée sur les HEAD exacts

| PR | SHA | Tests automatisés | ESLint | Audit statique | ZIP source | Autre |
|---|---|---|---|---|---|---|
| #240 | `5bf202a141e088845b1737c7350b2c5b75bd7b10` | succès | succès | succès | succès | détection de secrets : succès |
| #301 | `0641b72a8699791857fedb6eab88d7fd486cf85c` | succès | succès | succès | succès | — |
| #326 | `b2f69d8e141dc06439a410f10cbba37d84055cb5` | succès | succès | succès | succès | — |
| #327 | `1e517f610d2b14cfcfecf07e09ba2ffa2cf767f2` | succès | succès | succès | succès | — |
| #328 | `cf6fdb685c7ecef5a8ca8a232ec96711345bb079` | succès | succès | succès | succès | — |
| #329 | `a8ec60c5abfebb543721b35b41d5017a5392b52e` | succès | succès | succès | succès | — |
| #330 | `cceab113eaf7eead98afb537b2cbbd1ef9d9d2bf` | succès | succès | succès | succès | — |
| #331 | `0d596765db5e2ea86b1b9b085d254fc27fb43589` | succès | succès | succès | succès | — |
| #332 | `2d2008c1e997ddc7f54ffa3433d88d54b252d740` | succès | succès | succès | succès | — |

Les identifiants de run correspondants sont listés dans `docs/PR_TRACKING.md`.

## Périmètres de test déduits des fichiers modifiés

Les comparaisons de fichiers confirment que les lots concernés touchent les composants suivants :
- #240 : migrations du registre, HMAC, endpoints du registre, journalisation auth/client/facture, UI professionnelle et PDF.
- #301 : comptes SQL, migrations, Compose, sauvegardes/restauration, alertes de sécurité, registre et verrous produit.
- #326 : API publique et factures récurrentes.
- #327 : dépenses, abonnements et webhooks paiement.
- #328 : acomptes et remboursements.
- #329 : avoirs, liens de paiement et caisse.
- #330 : configuration des prestataires marchands.
- #331 : démarrage/expiration des essais gratuits.
- #332 : concurrence Google et expirations d’essais.

La présence d’un fichier de test dans une PR ne prouve pas que chaque cas métier de la liste ci-dessous est effectivement couvert. Consulter les logs et fichiers de tests de chaque HEAD avant de cocher les cas.

## Matrice de recette à conserver

| Domaine | Cas de non-régression exigé | État dans ce contrôle |
|---|---|---|
| Audit financier | append-only, HMAC, ordre concurrent, atomicité transactionnelle | CI des lots #240/#301–#332 verte ; revue de code à poursuivre |
| Isolation tenant | lecture/écriture/export cross-tenant refusés | non certifié exhaustivement |
| SQL | runtime sans DDL, migration séparée, backup séparé | tests CI des lots présents ; configuration de production non inspectée |
| Sauvegardes | dump chiffré, intégrité, restauration isolée, refus base non vide production | anciens runs de #244 documentent ce scénario ; revalidation sur HEAD intégré requise |
| Paiements | webhook rejoué, idempotence, timeout, réponse ambiguë, concurrence | CI #327–#330 verte ; examen des assertions détaillées restant nécessaire |
| Avoirs | lien d’origine, plafonds, cumul des remboursements et journalisation | PR #329 CI verte ; recette comptable non effectuée ici |
| Abonnements | Standard/Pro/Entreprise, essai de 7 jours, expirations concurrentes | CI #331/#332 verte ; matrice de tarifs complète non certifiée |
| PDF | A4, pagination, en-têtes répétés, impression Safari | traces documentaires historiques ; recette navigateur actuelle non exécutée |
| Responsive | 320 à 1920 px, pas de débordement horizontal, données extrêmes | tests visuels historiques documentés ; pas de nouvelle recette locale |
| Accessibilité | clavier, libellés, contrastes, thèmes clair/sombre | résultats historiques décrits dans des PR ; HEAD de référence à revalider |
| Docker | MySQL, Redis, Nginx, app, PDF worker, backup worker | CI ciblée présente ; démarrage local actuel non exécuté |
| Package ZIP | sources, manifests, absence de secrets et fichiers interdits | ZIP des HEAD listés : workflows réussis |
| Dépendances | `npm audit`, Knip, lint, références frontend | audit statique/lint/ZIP des HEAD listés : workflows réussis ; détail des sous-étapes à contrôler |

## Contrôles à exécuter après mise à jour de base

1. `npm ci`, tests Node.js et intégration MySQL sur le SHA exact.
2. Tests de course MySQL pour transitions d’abonnement, produits, factures, remboursements et webhooks.
3. `npm audit`, Knip, détection de duplication, références frontend, lint et Gitleaks.
4. ZIP source et contrôle de son contenu.
5. Démarrage Docker isolé : MySQL, Redis, app, Nginx, PDF worker et backup worker.
6. Sauvegarde chiffrée de test puis restauration dans une instance isolée non vide et vide, selon les politiques attendues.
7. Recette PDF A4 et impression Safari sur modèles facture/devis, données longues et multipages.
8. Recette responsive/accessibilité sur largeurs et thèmes prévus.

## Conditions de réussite

- Chaque run doit être associé au SHA exact et à la base exacte.
- Aucun test ne doit utiliser un compte marchand réel ni appeler un endpoint de paiement réel.
- Les bases et volumes de production ne doivent jamais être montés ou restaurés dans les tests.
- Les fixtures et clés de test doivent être dédiées, sans secret de production.
- Tout test ignoré ou non exécuté doit rester explicitement identifié comme tel.


## Mise à jour — essais gratuits, Google et concurrence (11 décembre 2026)

La politique actuellement présente dans `main` est `TRIAL_DAYS = 7`. La branche #341 a été examinée sur son contenu exact :
- `server/utils/free-trial.js` : `TRIAL_DAYS = 7`.
- `server/routes/auth.js` : insertions email/Google en `INTERVAL 7 DAY`, métadonnées d’audit `duration_days: 7`.
- `server/tests/free-trial.test.js` : attentes de 7 jours.
- `server/tests/google-account-concurrency.test.js` : test de création Google, événement d’audit et durée attendue de 7 jours.

La comparaison entre #332 et #341 confirme que les mêmes deux fichiers de test sont conservés ; les assertions de durée et les intitulés sont alignés de 15 à 7 jours. #341 inclut le correctif de code de #339.

CI observée :
- #339 HEAD `4f02bf6653faf1f3b5545bba2527b1f63c535783` : 4 workflows sur 4 terminés en succès.
- #341 HEAD `c0a97b9108b4fba6e873108c8fbf3d0d1c0b49d4` : 5 workflows sur 5 terminés en succès, dont détection de secrets.
- #332 HEAD `2d2008c1e997ddc7f54ffa3433d88d54b252d740` : 4 workflows sur 4 terminés en succès, mais avec les assertions historiques de 15 jours.

Scénarios à maintenir simultanément :
1. Standard, Pro et Entreprise : exactement 7 jours pour les nouveaux comptes.
2. Inscriptions par mot de passe et Google : même durée et mêmes dates UTC.
3. Un seul démarrage d’essai et un seul événement d’audit pour les créations concurrentes.
4. Deux expirations simultanées : une seule transition et un seul événement d’expiration.
5. Changement de formule pendant l’essai : ne pas réinitialiser la date de fin.
6. Comptes historiques : conserver leur date de fin initiale ; aucune migration rétroactive ne doit raccourcir un essai déjà attribué.
7. Après expiration : retour au plan Gratuit et refus d’une réactivation directe sans paiement/autorisation.
8. Aucune carte bancaire ni aucun paiement réel pendant les tests.

Recommandation : utiliser #341 comme branche de tests consolidée pour le cycle de vie à 7 jours, sans fusionner #332 en parallèle. Les tests doivent être relancés si la base de la chaîne change.


## Mise à jour de preuve CI — 11 décembre 2026, 08:18 UTC

| PR | HEAD exact | Tests automatisés | Gitleaks | ESLint | Knip | ZIP source |
|---|---|---|---|---|---|---|
| #347 | `42192fa40bfb53fda37b2aa39c2f4dc93dbbdb99` | completed/success | completed/success | non retourné pour ce SHA | non retourné pour ce SHA | completed/success |
| #348 | `dac90a51cea0c89afa65dc2aacb997b81c31d29d` | in_progress | completed/success | completed/success | completed/success | completed/success |

Pour #348, le job Tests Node.js/MySQL `149836389722` reste actif à l’étape « Exécuter les tests ». Les étapes suivantes sont encore en attente : restauration réelle d’une sauvegarde chiffrée, smoke test cluster MySQL/Redis, diffusion Socket.IO entre deux instances Redis, recette responsive et publication des captures. Ne pas cocher ces validations avant les conclusions du run.

Le test d’intégration de #348 couvre sept événements provenant des avoirs, d’un lien de paiement, de la caisse et d’une opération de caisse ; il vérifie la chaîne HMAC, des champs de métadonnées et les triggers append-only. Le code de test a été inspecté, mais son exécution n’est pas considérée réussie tant que le job #348 est en cours.

### Tests bloquants de convergence des deux lignées
- Appliquer les migrations #240, #301 et #348 uniquement sur bases MySQL isolées et distinctes.
- Vérifier que la version de schéma est monotone et que les migrations v26 à v28 sont uniques et ordonnées.
- Relancer le runner pour vérifier l’idempotence des triggers ; simuler une interruption entre tables et triggers.
- Effectuer des append concurrents sur un tenant et sur deux tenants distincts.
- Vérifier le rollback métier, puis les refus cross-tenant sur liste, intégrité, CSV et PDF.
- Vérifier le pool MySQL contre le durcissement du HEAD actuel de `main` (TLS vérifié / RSA épinglée).

Aucun de ces tests supplémentaires n’a été exécuté localement.


## Analyse d'échec et revalidation attendue — 11 décembre 2026, 08:26 UTC

### Run #348 initial : preuve
Sur `dac90a51cea0c89afa65dc2aacb997b81c31d29d`, le run [48742045932](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48742045932) a échoué au bout de 12 minutes (code 124). Les tests de journalisation des opérations professionnelles et de rollback ont affiché des succès, mais le fichier de test a été marqué en échec et le runner a conservé un enfant PID 10346 ainsi que deux pipes actifs (FD 23/25). Le rapport Node diagnostic ne fournit pas de stack JavaScript.

### Cause probable et correctif du hook
Le test crée des lignes `pro_avoirs` et `pro_acomptes` pointant vers une facture ; les deux tables ont une FK vers `factures` avec `ON DELETE RESTRICT`. L'ancien helper ne les supprimait pas avant la suppression du compte, et l'ancien hook sautait le teardown si la suppression échouait. Le journal ne capture pas l'erreur SQL : ne pas présenter cette cause comme reproduite.

Le commit #348 `02b43e5b7cc02581028aaaaae9aa168206afd007` supprime les deux types de fixtures avant le nettoyage utilisateur, puis appelle le teardown dans un `finally`.

### Revalidation à attendre
Le run Tests Node/MySQL [48744470126](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48744470126) est encore `in_progress` sur ce nouveau HEAD. Les contrôles ZIP, ESLint, Knip et Gitleaks du même SHA sont terminés avec succès. Les tests de restauration chiffrée, cluster MySQL/Redis, Socket.IO et responsive ne sont pas considérés validés avant l'achèvement de leurs étapes.


## Mise à jour — résultats #347 et corrections #348, 11 décembre 2026

### Résultat complet documenté sur #347
HEAD `798717edf22764a89c6847b4b2edd8f820691eee), run [48744940316](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48744940316) : `completed/success), 875 tests, 873 pass, 0 fail, 2 skipped. Les étapes séparées ont aussi réussi :
- restauration chiffrée réelle avec clients MySQL ;
- cluster MySQL/Redis ;
- Socket.IO entre deux serveurs ;
- recette responsive worst : 182 captures, 7 largeurs.
  
Artefact captures 16500084786, SHA-256 `4e496e993111bffaf74bf0886eef2945737c624729f77224ec224e5d26b909b6`. Les workflows ZIP 48744940357 et Gitleaks 48744940414 sont aussi réussis.

### Tests de migration v26 sur #348
Les tests catalogue, dashboard, groupes, quota v7, upgrades v19/v20/v21 et abonnement ont été alignés sur la version finale 26. Les assertions de conservation des essais et des données restent actives ; l'échec secondaire `activeTrials=1` provenait du fait qu'un test v19 interrompu avant son nettoyage laissait son fixture actif.
  
### Export PDF du registre sur #348
Un test d'intégration vérifie maintenant l'endpoint `/api/pro/audit-events/export.pdf` avec parsing binaire explicite Supertest, réponse 200, `Content-Type: application/pdf` et signature `%PDF-`. Le renderer HTML est désormais exporté depuis `server/utils/pdf.js`. CI du HEAD `38fba311...` encore en cours au dernier relevé ; la correction n'est pas déclarée validée.

### Anciens échecs à ne pas attribuer au HEAD courant
Le timeout 12 minutes du HEAD `dac90a51...` et les attentes version 25 du HEAD `02b43e5...` sont des runs historiques. Ils ont déclenché les correctifs décrits ci-dessus. Seul le run attaché à `38fba311...` déterminera l'état actuel.


## Résultats et tests étendus — 11 décembre 2026

### PR #347 — validation finale du HEAD 0a50138
Run [48746708053](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48746708053) : `completed/success), 875 tests, 873 pass, 0 fail, 2 skipped. Restauration réelle chiffrée, cluster MySQL/Redis, Socket.IO entre deux serveurs et recette responsive worst réussis. Captures : 182 sur 7 largeurs, artefact 16501813109.

### PR #348 — scénario complet des événements professionnels
Le test `audit-ledger-professional-events.test.js` vérifie désormais les types suivants, ordonnés dans la chaîne :
- création et transition d'avoir ;
- création de lien de paiement ;
- création et encaissement d'acompte ;
- demande et transition de remboursement ;
- création de caisse et mouvement de caisse.

Il vérifie 11 lignes d'événement, les résultats `success`, `denied` et `pending), l'intégrité de la chaîne et l'absence de motifs privés, références de caisse, tokens ou hashes dans les métadonnées. Il teste aussi l'export PDF réel en mode binaire et sa signature `%PDF-`.

Le scénario de migration v20 conserve l'assertion qu'aucun essai déjà actif n'est effacé/réinitialisé. Les tests conservent aussi les assertions de dépense bancaire, d'événements comptables, d'idempotence et de version finale v26.

CI du HEAD courant `17d4c920e842779025ee60ea4067a89b8b652977) :
- ZIP 48747856726 : succès.
- Gitleaks 48747856819 : succès.
- ESLint 48747856940 : succès.
- Knip 48747856725 : succès.
- Tests Node/MySQL 48747856850 : en cours au dernier contrôle, étape 6 construction Docker. Ne pas valider les tests nouvellement ajoutés avant la fin du run.


## Résultats finaux de validation — 11 décembre 2026

### HEAD #348 `17d4c920e842779025ee60ea4067a89b8b652977`
Run [48747856850](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48747856850) : `completed/success), 877 tests, 875 pass, 0 fail, 2 skipped, 83 suites.
- Restauration réelle d'une sauvegarde chiffrée : succès.
- Démarrage du cluster MySQL/Redis : succès.
- Diffusion Socket.IO entre deux serveurs : succès.
- Recette responsive avec données extrêmes : succès, 182 captures, 7 largeurs.
- Publication des captures : succès ; artefact 16502222770, SHA-256 `18c6e8442ca48b37de195f11438b615d72599e8e1e516602879343ed082b1720`.
- ESLint, Knip, Gitleaks et ZIP : succès.

### HEAD #347 `bbaecd6be05410c38c6ccbc0b89e6fd08c388f0f`
Run [48748232087](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48748232087) : `completed/success), 875 tests, 873 pass, 0 fail, 2 skipped, 83 suites.
Restauration chiffrée, cluster, Socket.IO, responsive et publication captures réussis ; 182 captures / 7 largeurs. Artefact 16502905991, SHA-256 `686b67ff8e7196d4d3f51de3fbed7b673634c33fa3b73063ced92cec5d19cf5e`.

Les résultats sont associés aux HEAD exacts. La prochaine modification documentaire sur #347 relance la CI.


## Cas de non-régression liés à la divergence legacy — 11 décembre 2026

Les 13 commits absents de #240 doivent être conservés et testés lors de toute convergence :
- WhatsApp : champ WhatsApp invalide → repli téléphone ; pays entreprise transmis.
- Dépendances : unzipper 0.12.5, bcryptjs 3.0.3, nodemailer 10.6.4, dotenv 18.0.10, Redis 6.4.0, mysql2 3.26.0.
- Connexion MySQL : clé publique RSA éphémère de test, épinglage RSA ou TLS vérifié, rejet de clés invalides, jamais de récupération publique non authentifiée.
- Routeur professionnel : tous les domaines de l'ancien fichier monolithique mappés vers les cinq modules refactorisés ; ordre d'enregistrement et permissions conservés.
- Avoirs : devis/facture annulée refusés, brouillon revalidé à l'approbation, demandes concurrentes sérialisées et cumul limité au TTC.
- Essai gratuit : 7 jours pour les nouvelles inscriptions email et Google ; ne pas réinitialiser les dates existantes.
- Staging : base/volumes distincts, MailHog, clés sandbox, pas de paiement live, runbooks de restauration/incidents.

Ces scénarios sont des exigences de convergence ; ils ne sont pas déclarés manquants sur le HEAD #348 lorsque la suite courante prouve déjà leur passage. Chaque portage ultérieur doit avoir une CI liée au nouveau SHA.


## Résultats CI ajoutés — 11 décembre 2026

### PR #348 — HEAD `17d4c920e842779025ee60ea4067a89b8b652977`
Run Tests Node.js/MySQL [48747856850](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48747856850) : `completed/success`. Toutes les étapes listées dans le job se terminent en succès :
- install, smoke Redis Streams du worker PDF, détection Chromium, extraction/validation de la clé RSA publique MySQL ;
- tests Node.js/MySQL ;
- restauration réelle d'une sauvegarde chiffrée ;
- démarrage cluster MySQL/Redis ;
- diffusion Socket.IO entre deux instances Redis ;
- recette responsive avec données extrêmes et publication des captures.
Les contrôles ZIP, ESLint, Knip et Gitleaks du même HEAD sont également `completed/success`. Ces résultats CI ne remplacent pas une recette Safari physique/réelle.

### PR #347 — HEAD `24f23f648d3899c326e78205f2b90721509c7b1f`
Tests automatisés [48750497896](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48750497896), ZIP [48750498029](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48750498029), Gitleaks [48750497981](https://github.com/morn53426-ui/-samafacture-pro/actions/runs/48750497981) : tous réussis sur le HEAD exact. Le présent addendum modifiera ce HEAD et déclenchera une nouvelle validation documentaire.

### Autres piles sécurité
Les contrôles Tests/ZIP/ESLint/Knip des HEAD #243, #244, #304–#310, #320 et #322 ont tous terminé en succès individuellement. #303 et #321 n'ont aucun run CI retrouvé pour leurs HEAD. Les bases de plusieurs PR ont fortement divergé ; ces résultats ne prouvent pas une validation après rebase ou fusion combinée.

### Scénarios exigés avant intégration combinée
1. Upgrade MySQL v25→v27 depuis un socle sans audit, puis depuis un socle v26 avec registre et chaînes déjà remplies.
2. Confirmer que la migration sécurité 016 crée ses tables pour un tenant dont le marqueur de schéma était déjà v26.
3. Vérifier les triggers audit append-only, les chaînes HMAC et la vérification après restauration chiffrée.
4. Vérifier que le pool runtime et les connexions migratoires appliquent les options TLS/RSA du socle courant.
5. Recette cross-tenant sur liste/consultation/export des alertes, dossiers et pièces d'investigation.
6. Concurrence stock sous ordre de verrouillage commun (produit → commande → lignes), y compris deadlock/retry et isolation tenant.

Aucun test de convergence multi-PR n'a été exécuté dans cette étape.


## Addendum — checkout et avoirs

### Paiements en concurrence
Sur les HEAD exacts des PR #253 (`5a6763fc...`), #269 (`0643d2aa...`) et #270 (`2efd4b02...`), les workflows Tests automatisés, ZIP, ESLint et Knip sont `completed/success`. Cependant, les trois PR sont divergées de `main` et changent les mêmes routes/services/tests. Les suites doivent être rejouées après portage sur un unique HEAD actuel, notamment pour :
- réservation simultanée de deux checkouts pour la même facture ;
- course entre checkout, paiement manuel et annulation ;
- délai local versus expiration effective Wave/PayDunya ;
- webhook tardif ou doublon après expiration ;
- isolation tenant et idempotence.

### Avoirs
#337, fusionnée dans `main`, contient les tests refusant les avoirs sur devis/factures annulées et vérifiant la concurrence. Les patches correspondants de #336 sont identiques et ne constituent pas une seconde preuve indépendante. Le test de non-dépassement du TTC et le rollback des fixtures doivent rester dans la suite canonique.


## Rectification des tests de checkout déjà présents sur main

Les tests de checkout de `main` au HEAD `59a4a383c2717dec488174dd0fb2f9bed2da8651`, fichier `server/tests/invoice-checkout-concurrency.test.js` (blob `0fd28c23b10819c546a54e40e241c9359b7c9941`), couvrent déjà :
- deux réservations concurrentes et unicité d'une réservation active ;
- délais Wave et PayDunya ;
- refus d'un checkout en présence d'un avoir brouillon ou d'un acompte non encaissé ;
- throttling de polling provider et réconciliation via Wave ;
- confirmation webhook PayDunya et idempotence d'un rejeu ;
- refus cross-tenant ;
- statuts terminaux Wave/PayDunya : une session Wave ouverte avec un paiement échoué n'est pas terminale, une session payée n'est pas une expiration, PayDunya pending n'est pas terminal.

Les PR #253/#269/#270 ont chacune une CI verte sur leurs HEAD anciens, mais elles ne constituent pas le socle de ces tests actuels. Les tests de `main` sont le socle courant ; toute correction future doit d'abord démontrer un scénario non couvert ou un test échouant sur main. Aucun nouveau test local n'a été exécuté dans cet addendum.
