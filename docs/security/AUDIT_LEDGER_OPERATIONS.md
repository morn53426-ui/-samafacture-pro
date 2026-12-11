# Registre d’audit HMAC — exploitation et portée

## Configuration des clés

Le registre signe chaque événement avec HMAC-SHA-256. En production, configurez une clé dédiée, aléatoire et persistante :

\`\`\`dotenv
AUDIT_LOG_HMAC_KEY=<clé aléatoire d'au moins 32 octets>
AUDIT_LOG_HMAC_KEY_VERSION=1
AUDIT_LOG_HMAC_KEYRING={}
\`\`\`

Générez-la avec un gestionnaire de secrets ou \`openssl rand -hex 32\`. Ne commitez jamais sa valeur et ne l'envoyez pas dans un ticket ou un journal. Sauvegardez la clé séparément des sauvegardes SQL ; restaurer la base sans la clé correspondante empêche de vérifier les événements historiques.

Si \`AUDIT_LOG_HMAC_KEY\` n'est pas défini, le moteur peut dériver la clé depuis \`DATA_ENCRYPTION_KEY\`. Le repli vers \`JWT_SECRET\` est limité au développement et aux tests. En production, utilisez une clé HMAC dédiée et vérifiez le démarrage avec cette configuration.

### Rotation

Pour passer à la version 2 :

1. Conservez la clé de version 1 et ajoutez les deux clés dans \`AUDIT_LOG_HMAC_KEYRING\`.
2. Déployez la nouvelle clé courante et définissez \`AUDIT_LOG_HMAC_KEY_VERSION=2\`.
3. Vérifiez l'intégrité des chaînes avant et après rotation.
4. Ne retirez aucune ancienne clé tant que des événements conservés portent cette version.

Ne réutilisez pas la clé HMAC comme clé de chiffrement applicatif.

## API et permissions

- \`GET /api/pro/audit-events?page=1&limit=25\` : lecture paginée, permission \`audit.read\`.
- Filtres : \`from\`, \`to\` (UTC, \`YYYY-MM-DD\`), \`category\`, \`severity\`, \`event_type\`, \`actor_user_id\`, \`q\`.
- \`GET /api/pro/audit-events/integrity\` : vérification de la chaîne du tenant actif, permission \`audit.read\`.
- \`GET /api/pro/audit-events/export.csv\` et \`/api/pro/audit-events/export.pdf\` : export séparé, permission \`audit.export\`.

Les rôles Manager et Comptable peuvent consulter lorsqu'ils disposent de \`audit.read\`, sans recevoir automatiquement le droit d'export. Les événements de lecture, de vérification et d'export sont eux-mêmes journalisés. Les réponses d'audit sont déclarées non cacheables.

Le rendu PDF du registre utilise Chromium avec JavaScript désactivé, une taille HTML plafonnée et des requêtes réseau externes bloquées. Les données injectées dans le document sont échappées avant rendu.

## Modèle d'intégrité

Chaque tenant dispose de sa propre séquence. Les écritures sont sérialisées par verrouillage de la tête dans \`pro_audit_chain_heads\`. Chaque événement signe le contenu normalisé, sa séquence, son horodatage, la version de clé et l'empreinte précédente.

Les tables du registre ne possèdent volontairement pas de clé étrangère vers \`users\` : la preuve d'audit ne disparaît pas en cascade lors de la suppression d'un compte. Deux triggers SQL refusent \`UPDATE\` et \`DELETE\` sur les événements.

Ces protections ne neutralisent pas un administrateur MySQL disposant de privilèges DDL élevés : il peut modifier les triggers ou les tables, et \`TRUNCATE\` ne déclenche pas les triggers de ligne. En production, séparez le compte applicatif du compte de migration, limitez les privilèges DDL et exportez périodiquement des checkpoints signés vers un stockage indépendant.

La migration v26 est additive : elle crée les tables et triggers du registre sans supprimer ni réinitialiser de données métier existantes.

## Couverture instrumentée

Les événements HMAC actuellement ajoutés couvrent les familles suivantes :

- **Authentification** : inscription, connexions par mot de passe réussies/échouées, connexion Google réussie et déconnexion. Les succès qui modifient le compte ou la session partagent la transaction MySQL avec leur événement HMAC. Une tentative échouée, sans mutation de compte, est journalisée séparément.
- **Clients** : création, mise à jour et suppression.
- **Facturation et paiements** : création de facture et paiement reçu.
- **Avoirs** : création, validation et rejet.
- **Acomptes** : création et encaissement.
- **Liens de paiement** : création, sans enregistrer le jeton ni l'URL sensible.
- **Remboursements** : demande, approbation, rejet et enregistrement du remboursement effectué. Un statut approuvé ne signifie pas qu'un prestataire externe a réellement exécuté le remboursement.
- **Caisse** : création d'une caisse et création d'un mouvement.

Pour les opérations métier instrumentées dans les routes concernées, l'événement est inséré avec la mutation métier dans la même transaction MySQL : si l'écriture HMAC échoue, la mutation est annulée. Les métadonnées excluent les motifs libres, les références confidentielles, les jetons et les URL de paiement.

Les anciennes traces \`pro_audit_logs\` restent en place ; elles ne sont ni converties ni supprimées par cette migration. Les opérations non énumérées ci-dessus ne doivent pas être considérées comme couvertes par le nouveau registre sans instrumentation et test dédiés.

## Tests et limites de portée

La suite d'intégration vérifie les événements des modules professionnels, l'isolation du tenant, la vérification d'intégrité, la neutralisation des données sensibles dans les métadonnées et l'immutabilité SQL. Les tests d'authentification forcent également l'indisponibilité de la clé HMAC pour vérifier le rollback de la création de compte, de la transition d'expiration d'essai et de la révocation de session.

Le parcours d'authentification Google est encapsulé dans la transaction, mais l'échange de jeton OAuth réel n'est pas simulé par cette suite. Les tests ne déclenchent pas de débit ni de paiement réel ; ils vérifient les enregistrements applicatifs dans la base de test.

Ce registre améliore la détection d'altération et la traçabilité. Il ne constitue pas une garantie inviolable contre un administrateur privilégié, une certification SYSCOHADA/OHADA, ni une attestation de conformité AML/KYC ou réglementaire.
