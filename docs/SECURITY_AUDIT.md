# Audit de sécurité — registre, SQL, sauvegardes et paiements

Date : 11 décembre 2026  
HEAD de référence `main) : `59a4a383c2717dec488174dd0fb2f9bed2da8651`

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
