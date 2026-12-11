# Audit de sécurité — registre, SQL, sauvegardes et paiements

Date : 11 décembre 2026  
HEAD de référence `main` : `59a4a383c2717dec488174dd0fb2f9bed2da8651`

## Éléments examinés

- Métadonnées et bases des PR #240, #243, #244, #301 et #326 à #332.
- Documentation d’exploitation `docs/security/AUDIT_LEDGER_OPERATIONS.md` dans la branche de #240.
- Résultats CI des SHA exacts indiqués dans `docs/PR_TRACKING.md`.
- Changements de fichiers des lots du registre, de sécurité, des paiements, des dépenses, remboursements, avoirs et essais gratuits.

Cette note est un audit de preuves disponibles via GitHub ; elle ne constitue pas une certification de sécurité ni une revue exhaustive du code en exécution.

## Registre d’audit

La documentation du lot #240 décrit :
- une chaîne HMAC-SHA256 par tenant ;
- la sérialisation des écritures par verrouillage de la tête de chaîne ;
- des triggers MySQL qui refusent UPDATE et DELETE sur les événements ;
- une clé HMAC dédiée et versionnée, avec procédure de rotation ;
- des permissions distinctes de lecture et d’export ;
- des exports CSV/PDF limités, avec neutralisation des cellules de type formule et rendu PDF sans réseau externe ;
- des événements métier conçus pour être écrits dans la même transaction que la mutation source.

La configuration documentée exige une clé HMAC persistante en production. Le service est décrit comme répondant HTTP 503 lorsque la clé n’est pas configurée, plutôt que de générer silencieusement une nouvelle clé.

## Limite forte du modèle append-only

La HMAC et les triggers SQL renforcent la détection d’altération, mais ne protègent pas contre un administrateur MySQL disposant de privilèges DDL ou de privilèges permettant de supprimer/désactiver les triggers, d’exécuter TRUNCATE ou de modifier les tables.

Contrôles d’exploitation à exiger :
1. Compte runtime limité au DML indispensable, sans DDL ni privilèges de gestion des triggers.
2. Compte de migration séparé, utilisé uniquement par le runner one-shot.
3. Compte de sauvegarde isolé, utilisé par le worker de sauvegarde et non exposé à l’API HTTP.
4. Conservation de sauvegardes indépendantes et protégées, et stockage externe de checkpoints/empreintes pour rendre une altération privilégiée détectable.
5. Protection et procédure de récupération de la clé HMAC indépendantes du dump SQL.
6. Vérification de la rotation sans suppression prématurée des clés historiques.

## Comptes SQL et restauration

Le périmètre #301 décrit une séparation des identifiants runtime, migration et sauvegarde, un provisionnement dédié, un worker de sauvegarde, un worker PDF sans secret root, et une restauration encadrée.

Le workflow de tests du HEAD #301 `0641b72a8699791857fedb6eab88d7fd486cf85c` est terminé avec succès. Les runs plus anciens de #244 comprennent des essais MySQL et restauration chiffrée, mais leur HEAD est ancien et leur base est obsolète. Le compte rendu d’un workflow ne prouve pas, à lui seul, que les identifiants réels d’un environnement de production sont correctement configurés.

À vérifier lors de la recette isolée :
- dump réel incluant les triggers ;
- chiffrement et déchiffrement avec clés sauvegardées et versions attendues ;
- refus de restauration sur une base non vide lorsque la protection production est active ;
- restauration vers une instance isolée, sans pointer un volume ou service de production ;
- vérification du schéma, du nombre d’événements, de la chaîne HMAC et des permissions après restauration ;
- absence de la clé et des mots de passe dans les logs, ZIP, artefacts et variables exposées à l’API.

## Isolation multi-tenant / API

Les descriptions des PR mentionnent un registre tenant-scoped, des permissions serveur, des filtres, des réponses non mises en cache et des contrôles sur les endpoints d’alerte et d’investigation.

À démontrer avant approbation :
- tests d’accès croisé entre deux tenants pour chaque route du registre et de sécurité ;
- validation serveur de l’identité du tenant, sans se fier à un tenant ID fourni par le client ;
- couverture de tous les chemins d’export, pagination, filtres, erreurs et routes secondaires ;
- absence de fuite d’identifiants, secrets, coordonnées bancaires ou données personnelles dans les métadonnées d’audit ;
- vérification que les callbacks de webhooks n’acceptent pas un événement d’un autre tenant ou d’un autre compte marchand ;
- contrôles de permissions sur la lecture, l’export, les transitions d’état et les opérations d’administration.

Les métadonnées et les résultats CI observés ne suffisent pas à certifier ces propriétés pour tous les endpoints.

## Paiements, webhooks et idempotence

Les lots #327 à #330 touchent les abonnements, dépenses, paiements fournisseurs, webhooks, remboursements, acomptes, avoirs, opérations de caisse et configuration des prestataires.

Les workflows sont verts sur les HEAD répertoriés, mais les tests exacts de concurrence/idempotence doivent être lus dans les logs et revérifiés après toute mise à jour des bases. Les tests automatisés ne doivent jamais être remplacés par un paiement réel.

Cas à maintenir dans la suite :
- même webhook rejoué plusieurs fois ;
- deux callbacks concurrents ;
- réponse prestataire ambiguë ou non JSON ;
- timeout après acceptation distante mais avant accusé local ;
- signature absente, invalide ou d’un secret ancien ;
- association à la mauvaise entreprise ou au mauvais compte marchand ;
- remboursement/annulation répété ;
- événement d’audit écrit atomiquement avec l’état métier ;
- aucune transition vers « payé » sans preuve du prestataire et règle d’idempotence.

## Secrets et supply chain

Le HEAD #240 a un workflow « Détection de secrets » terminé avec succès. Cela ne remplace pas une vérification des secrets runtime, de la configuration CI, des artefacts ZIP et du coffre de secrets. Vérifier également les résultats `npm audit` et les dépendances transitives sur le HEAD final après synchronisation.

## Risques ouverts

- #240 est divergente de `main` (79 commits en avance, 13 en retard) et non fusionnable.
- #243/#244 reposent sur un ancien SHA de la branche #240.
- La revue humaine de #301 n’était pas enregistrée au moment du contrôle.
- Aucune restauration indépendante n’a été exécutée dans cet environnement.
- La configuration Docker réelle et les privilèges effectifs des comptes SQL n’ont pas été inspectés depuis une instance de déploiement.
- Aucun paiement réel n’a été et ne doit être utilisé pour ces validations.

## Recommandation

Maintenir le moindre privilège et les sauvegardes indépendantes comme exigences de sécurité bloquantes. Examiner les diffs et tests du nouveau HEAD de chaque PR après synchronisation, puis faire réaliser une revue humaine orientée menaces : privilèges DDL, séparation des secrets, tenant isolation, replay webhooks, concurrence, restauration et conservation des preuves.


## Contrôle ciblé complémentaire — PR #343 sauvegardes Windows

La PR #343 (HEAD `5f9b091d1e9ed122ca41e0bfbe9e80bdfe94cfef`) apporte :
- une normalisation des guillemets entourant `MYSQLDUMP_PATH` ;
- `shell=true` uniquement sous Windows pour les wrappers `.cmd/.bat`, chemin de commande explicitement cité ;
- `shell=false` pour les exécutables `.exe` et sur Linux/macOS ;
- un smoke test Windows réel qui crée un wrapper `.cmd` temporaire dans un chemin contenant des espaces, l’exécute puis vérifie le code retour et stdout.

Les workflows du HEAD #343 ont été interrogés et sont terminés avec succès : tests Node/MySQL, restauration chiffrée, cluster MySQL/Redis, Socket.IO, recette responsive, publication captures, smoke test Windows, ESLint, audit statique, Gitleaks et ZIP.

Réserve sécurité à conserver : `shell=true` signifie que tous les arguments de commande remis à `spawn` doivent être des valeurs contrôlées. Le code actuel compose les arguments à partir de la configuration d’exploitation (variables DB), et `MYSQLDUMP_PATH` n’est pas une entrée HTTP. Maintenir cette séparation et valider les variables d’environnement dans le déploiement ; ne jamais réutiliser ces arguments avec des valeurs fournies par un utilisateur ou une requête.

## Contrôle ciblé complémentaire — PR #344 verrouillage produit

Le helper `server/utils/product-locking.js` :
- convertit et filtre les identifiants positifs, déduplique et trie en ordre croissant ;
- verrouille uniquement les produits du tenant avec `SELECT ... ORDER BY id FOR UPDATE` ;
- retourne les identifiants effectivement verrouillés ;
- détache les références absentes/non détenues du tenant sans effacer la désignation, la quantité ou le prix de la ligne.

Les parcours `POST /api/v1/invoices` et `genererFactureDepuisModele` appellent le helper dans leur transaction avant d’écrire les lignes de facture. La suppression de produit verrouille la fiche avant de vérifier stock, mouvements, lignes de facture et achats. Les tests MySQL couvrent création prioritaire (facture conserve le produit, suppression renvoie 409) et suppression prioritaire (génération récurrente conserve les données de ligne mais détache la référence produit).

CI du HEAD #344 `eea303e4694c2cbc254c9801fbfc7eb4e14347ed` : tests, restauration chiffrée, cluster MySQL/Redis, Socket.IO, recette responsive, captures, ESLint, audit statique, Gitleaks et ZIP terminés avec succès.

Réserve : cette revue de code ciblée n’est pas une preuve exhaustive d’absence de deadlock pour toutes les routes stock/catalogue. Conserver l’ordre global des verrous lors de futurs changements et exécuter des tests de concurrence spécifiques à toute nouvelle route qui lie des produits à une facture.


## État réel des PR du socle sécurité/sauvegardes

Les lots #302, #311, #312, #313, #319, #323, #324 et #325 sont fermés avec `merged=true` dans les branches d’intégration de #301 ; leurs commits de fusion sont des ancêtres du HEAD #301 `0641b72...`. Ils ne sont toutefois pas fusionnés dans `main`, puisque la PR #301 reste elle-même ouverte et non fusionnée, et #240 reste ouverte/divergente.

Les variantes #303–#310 sont encore ouvertes en brouillon, avec divergences importantes. Les CI qui existent sont historiques, associées aux SHA de ces branches ; elles ne doivent pas être présentées comme les checks d’une branche synchronisée actuelle. Préserver ces branches/PR mais ne pas les intégrer sans comparer leur contenu avec les lots fusionnés dans #301.


## Mise à jour — registre d’audit et sécurité MySQL, 11 décembre 2026, 08:18 UTC

### Deux implémentations concurrentes du registre
#240 et #348 ajoutent toutes deux `pro_audit_events`, `pro_audit_chain_heads`, le moteur HMAC, la vérification de chaîne et les endpoints de consultation/export/intégrité. Neuf chemins sont communs, dont `server/config/db.js`, `server/database/migrations/015_audit_ledger.sql`, `server/routes/audit-events.js` et `server/utils/audit-ledger.js`. Une double intégration peut provoquer conflit de migration, création concurrente de triggers ou divergence de version ; une seule implémentation canonique doit être retenue.

### Configuration de connexion MySQL à préserver
Le HEAD `main` `59a4a383c2717dec488174dd0fb2f9bed2da8651` importe `buildMysqlSecurityOptions` depuis `server/config/mysql-security-options.js` et applique `mysqlSecurityOptions` au pool `mysql2`. Le HEAD #301 `0641b72a8699791857fedb6eab88d7fd486cf85c` ne présente pas cet import dans le début relu de `server/config/db.js` et initialise le pool sans ces options dans l’extrait contrôlé. Traiter cela comme risque de régression du durcissement RSA/TLS avant intégration. Ne pas supprimer ou contourner la validation TLS / l’épinglage RSA.

### Vérifications exigées sur la branche canonique
1. MySQL TLS vérifié ou clé RSA publique explicitement épinglée ; jamais `allowPublicKeyRetrieval`.
2. Privilèges runtime/migration/backup séparés ; pas de DDL au démarrage applicatif si le modèle de déploiement l’interdit.
3. Refus cross-tenant sur liste, intégrité, export CSV et PDF ; tester aussi les scopes système et les permissions.
4. Triggers UPDATE/DELETE idempotents, présents après relance du runner et après interruption partielle.
5. Rotation HMAC : conserver les clés historiques dans le keyring pour vérifier les événements antérieurs.
6. Exclure tokens, secrets, emails, téléphones, données carte et motifs libres des métadonnées.
7. Commit/rollback de l’événement d’audit dans la même transaction métier.
8. Vérification de chaîne cohérente pendant des append concurrents ; détecter trous, altérations et tête divergente.

Ces éléments restent des exigences de revue et de recette ; aucun test local ni migration MySQL n’a été exécuté ici.


## Mise à jour — export PDF du registre et pool MySQL, 11 décembre 2026

### Export PDF du registre
La revue statique a détecté que `server/routes/audit-events.js` importait `genererPdfDepuisHtml`, absent du module `server/utils/pdf.js`. L'endpoint `GET /api/pro/audit-events/export.pdf` aurait donc transmis une erreur lors de l'appel du helper absent. Le correctif ajouté sur #348 :
- implémente et exporte `genererPdfDepuisHtml` ;
- réutilise le navigateur partagé, la limite de concurrence et le mécanisme de fermeture existant ;
- bloque les requêtes sortantes hors `data:`, `blob:` et `about:blank) ;
- produit un PDF A4 paysage en Buffer ;
- ajoute un test d'intégration qui contrôle HTTP 200, MIME PDF et la signature binaire `%PDF-`.

Validation de sécurité fonctionnelle en attente de la CI du HEAD #348 `38fba311d7f6f499b8ba2c14097f18c657d4993b`, run Tests 48746495512.

### Sécurité de connexion MySQL
Contrairement à l'extrait initial de l'ancienne lignée #301, le HEAD #348 courant importe bien `buildMysqlSecurityOptions` et applique `mysqlSecurityOptions` au pool et à la connexion initiale. Il conserve donc le durcissement TLS / RSA visible sur le HEAD `main` `59a4a383...`. La divergence propre à #301 reste à résoudre séparément.

### Permissions du registre
Les endpoints audit sont montés sur `/api/pro` avant le routeur professionnel générique. `resolveTenant` fixe le tenant ; `permissionForRequest` distingue `audit.read` des exports `audit.export`. Les rôles administrateur/propriétaire disposent de `*`, tandis que les rôles manager/comptable qui ont `audit.read` n'obtiennent pas implicitement `audit.export`. Cette séparation restreint bien les exports aux rôles explicitement autorisés. Une recette complète des permissions personnalisées multi-tenant reste exigée.


## Mise à jour — événements financiers HMAC, 11 décembre 2026

### Acomptes et remboursements
La revue a montré que ces parcours utilisaient encore uniquement l'ancien helper `audit()` (écriture dans `pro_audit_logs`). #348 les a maintenant reliés au registre signé :
- `deposit.created` et `deposit.received` ;
- `refund.requested` et `refund.status_changed` (approbation, rejet ou remboursement effectif).

Les quatre événements sont écrits avec la même connexion transactionnelle que l'écriture métier, avant commit. Une erreur de signature fait donc échouer et annuler l'opération métier plutôt que de laisser un événement non signé. Les motifs et références de remboursement ne sont pas copiés dans le JSON de métadonnées.

Les tests d'intégration simulent uniquement les enregistrements de la base de test. Ils n'appellent aucun prestataire marchand et n'effectuent aucun paiement/remboursement réel.

### Validation du HEAD #348
Sur `17d4c920e842779025ee60ea4067a89b8b652977), ZIP/Gitleaks/ESLint/Knip ont réussi. Tests Node/MySQL run 48747856850 était encore en construction Docker au dernier relevé. Le nouveau parcours de remboursement ne doit pas être considéré validé avant la fin de cette CI.

La revue précédente de l'export PDF reste valable comme changement de code : le générateur est exporté, limite les requêtes externes et est testé en mode binaire ; son exécution nécessite encore une preuve CI du HEAD courant.


## Résultat de validation finale — registre HMAC #348, 11 décembre 2026

Le HEAD #348 `17d4c920e842779025ee60ea4067a89b8b652977` a une CI complète réussie :
- 877 tests, 875 passés, 0 échec, 2 ignorés ;
- restauration chiffrée, cluster MySQL/Redis et diffusion Socket.IO réussis ;
- recette responsive : 182 captures sur 7 largeurs ;
- ESLint, Knip, Gitleaks et ZIP réussis.

La couverture HMAC comprend désormais les transitions d'avoirs, liens de paiement, caisse, acomptes et remboursements. Les nouveaux événements acompte/remboursement sont ajoutés via la connexion transactionnelle partagée avant le commit métier. Les tests vérifient la redaction des motifs sensibles et le rollback.

Limites de preuve : cette CI n'est pas une revue exhaustive de toutes les routes authentifiées/multi-tenant ; les routes hors périmètre mentionné dans la PR conservent l'ancien journal `pro_audit_logs`. Le risque d'altération par un compte DBA disposant de privilèges DDL, la rotation des secrets HMAC et les checkpoints externes restent à traiter dans le modèle opérationnel.


## Écarts de sécurité manquants dans la pile legacy #240/#301

Les 13 commits de main absents de #240 incluent plusieurs corrections de sécurité et de chaîne d'approvisionnement :
- mysql2 3.26.0 accompagné de mysql-security-options.js : TLS CA vérifiée, validation du certificat, clé publique RSA explicitement épinglée, aucun allowPublicKeyRetrieval=true.
- Génération de clés RSA temporaires pour les tests ; éviter d'intégrer du matériel de clé privé statique.
- Override unzipper 0.12.5 pour corriger la dépendance transitive signalée par le commit main.
- Upgrades bcryptjs, nodemailer, dotenv, Redis et Gitleaks.
- Rate limiting partagé, cookies de session et mesures staging sécurisées dans les commits runbooks.

Le HEAD #240 ne comporte pas l'import MySQL sécurité dans server/config/db.js. Le HEAD #301 contrôlé utilise mysql2 ^3.11.0 et recrée un pool sans les options TLS/RSA visibles sur main. Le HEAD #348 les applique au pool et à la connexion de bootstrap.

Les tests CI #348 sont verts ; cela valide son chemin, pas la sécurité exhaustive de toutes les anciennes routes de la pile. Avant de porter d'autres lots, conserver les options de connexion, les tests négatifs RSA/TLS et les contraintes de staging.


## Addendum — collision des migrations d'audit et alertes, 11 décembre 2026

### Conflit de version #243 vs registre d'audit déjà présent
La base de branche vivante `feat/compliance-audit-ledger-lot1-20261126` est à `CURRENT_SCHEMA_VERSION = 26` et son runner applique `015_audit_ledger.sql`. #243 est 138 commits en retard sur cette branche et sa variante de `server/config/db.js` déclare également v26, mais appelle `015_security_alerts_cases.sql` sans reprendre le runner `015_audit_ledger.sql` du parent actuel. Cela crée deux versions incompatibles d'un palier v26 : sur une base déjà marquée v26, le test `meta.version < CURRENT_SCHEMA_VERSION` est faux et la migration d'alertes n'est pas rejouée. Une simple résolution textuelle de conflit ne suffit pas.

**Correction architecturale à préparer :** préserver le registre d'audit v26 ; déplacer les alertes vers la migration 016, porter le schéma à v27, réutiliser les helpers/permissions du parent et mettre à jour le rollback correspondant. Exiger des recettes d'upgrade v25→v27 et v26→v27, dont une base ayant déjà le registre et des événements HMAC existants.

### Durcissement du pool MySQL dans #244
#244 crée un pool de migration dédié et une connexion racine de migration, mais son patch ne propage pas les options `mysql-security-options` aux deux connexions. Le `server/config/db.js` du HEAD actuel de `main` importe et applique `buildMysqlSecurityOptions` au pool et à la connexion initiale. Lors d'une convergence sur le socle actuel, ces options de TLS vérifié / clé RSA épinglée doivent être passées également au pool et à la connexion de migration ; ne pas réintroduire de récupération RSA non vérifiée ou contourner la validation des certificats.

### Séparation runtime / migration
La séparation des privilèges dans #244 est pertinente, mais doit être validée avec une identité de migration réellement distincte, l'absence de privilèges DDL du runtime, et un chemin d'upgrade/restart sûr. Vérifier que l'API ne reçoit pas de trafic quand `DB_SKIP_MIGRATIONS=true` et que la version du schéma est effectivement vérifiée avant écoute.

### Conflits de piles
Les routes alertes (#303/#304), les variantes de validation du schéma de registre/sauvegarde (#305/#306/#308), et les changements d'ordre de verrous stock (#304/#307/#309/#310) se recouvrent. Les CI réussies sont isolées à chaque HEAD. Une suite combinée sur une branche de convergence reste nécessaire avant intégration.


## Addendum — réservations checkout

Les HEAD des #253, #269 et #270 ont des tests CI réussis mais sont respectivement 128, 57 et 54 commits derrière `main`, tous `mergeable=false`. Chaque PR modifie le même service `server/services/invoice-checkout-lifecycle.js` et les mêmes routes facture/professionnel ; leurs implémentations de réservation diffèrent :
- #253/#270 retiennent le verrou facture et l'expiration enregistrée ; leur helper ne valide pas explicitement la liste des fournisseurs dans le code examiné.
- #269 ajoute une whitelist `wave/paydunya`, une marge de 5 minutes au verrou local et un repli temporel par fournisseur pour détecter une session encore payable.

La marge et le contrôle fournisseur de #269 sont des éléments à réévaluer lors de la convergence, pas un choix d'intégration automatique : tester l'appel réseau du prestataire, le décalage d'horloge, les webhooks tardifs, la reprise après panne et les paiements manuels concurrents. Ne pas fusionner les variantes indépendamment et ne pas activer de paiement réel.

### Déduplication de la correction d'avoirs
Les modifications de #336 sont identiques à #337, déjà fusionnée dans `main` : refus de créer/valider un avoir pour un devis ou une facture annulée, et tests correspondants. #336 vise une branche refactorisée qui a divergé 2 ahead / 4 behind de main ; vérifier le diff net avant tout portage additionnel.


## Rectification technique — réservation et réconciliation provider sur main

Le HEAD actuel de `main` possède une stratégie fail-closed plus robuste que les variantes #253/#269/#270 :
- `expire_at` ne libère jamais à lui seul une réservation ; les checkouts `creation/en_attente` restent bloquants jusqu'à réconciliation et état terminal confirmé.
- Wave : seul `checkout_status === 'expired'` marque le checkout expiré.
- PayDunya : seuls `cancelled`, `canceled`, `failed` sont traités comme terminaux ; `pending` conserve le verrou.
- L'erreur réseau/provider pendant la réconciliation conserve la réservation ; un échec d'appel n'est pas une preuve d'expiration.
- Les nouveaux checkouts sont bloqués si une note de crédit `brouillon` ou un acompte `a_encaisser` demeure sur la facture ; les opérations facture et réservation utilisent le verrou de la facture.

Ces protections sont dans `server/services/invoice-checkout-lifecycle.js` et `server/routes/payment-webhooks.js` du main courant ; les tests couvrent statuts terminaux, concurrence, throttling de réconciliation, webhook PayDunya idempotent et isolation tenant. Les anciennes variantes #253/#269/#270 reposent sur la fenêtre locale `expire_at` et sont donc moins strictes. Ne pas reprendre ce code ancien, même si sa CI historique est verte.
