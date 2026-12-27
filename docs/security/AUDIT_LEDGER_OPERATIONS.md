# Registre d’audit signé — exploitation et portée actuelle

## Configuration des clés

Le registre signe chaque événement avec HMAC-SHA-256. En production, une clé dédiée est recommandée :

```dotenv
AUDIT_LOG_HMAC_KEY=<clé aléatoire persistante d'au moins 32 octets>
AUDIT_LOG_HMAC_KEY_VERSION=1
AUDIT_LOG_HMAC_KEYRING={}
```

Générez la valeur avec un gestionnaire de secrets ou `openssl rand -hex 32`. Ne la commitez jamais et ne la transmettez pas dans un ticket ou un journal. La clé doit être sauvegardée séparément des sauvegardes SQL.

Si `AUDIT_LOG_HMAC_KEY` est vide, le moteur dérive une clé depuis `DATA_ENCRYPTION_KEY`. En développement/test uniquement, il peut utiliser `JWT_SECRET` en dernier recours. Ne comptez pas sur ce repli en production.

Pour une rotation vers la version 2, conserver les anciennes clés et la nouvelle dans `AUDIT_LOG_HMAC_KEYRING`, puis définir `AUDIT_LOG_HMAC_KEY_VERSION=2`. Ne retirer aucune ancienne version tant que des événements utilisent cette version et que la procédure de conservation n'a pas été validée.

## API

- `GET /api/pro/audit-events?page=1&limit=25` : lecture paginée.
- Filtres : `from`, `to` (UTC, `YYYY-MM-DD`), `category`, `severity`, `event_type`, `actor_user_id`, `q`.
- `GET /api/pro/audit-events/integrity` : vérification de la chaîne du tenant actif.
- `GET /api/pro/audit-events/export.csv` et `/export.pdf` : exports réservés à la permission `audit.export`.

Les lectures et vérifications sont elles-mêmes journalisées. Les réponses sont déclarées non cacheables. Les rôles dotés de `audit.read` peuvent consulter ; l'export est séparé et réservé aux rôles disposant de tous les droits (propriétaire/administrateur par défaut).

## Modèle d'intégrité

Chaque tenant dispose de sa propre séquence. Les écritures sont sérialisées par verrouillage de la tête dans `pro_audit_chain_heads`. Chaque événement porte un HMAC du contenu normalisé, de sa séquence, de l'horodatage, de la version de clé et du hash précédent.

Les tables ne possèdent volontairement pas de clé étrangère vers `users` : les preuves ne sont pas supprimées en cascade avec un compte. Deux triggers SQL refusent UPDATE et DELETE sur les lignes du registre. Ces protections n'empêchent pas un administrateur MySQL disposant de privilèges DDL élevés de supprimer/désactiver les objets, ni un TRUNCATE. En production, séparer le compte applicatif du compte de migration, limiter les privilèges DDL et exporter périodiquement des checkpoints signés vers un stockage indépendant.

La migration v26 ajoute seulement les tables et les triggers du registre. Elle ne modifie ni ne supprime les données métier existantes.

## Couverture HMAC actuellement présente sur main (au 12 décembre 2026)

La migration v26 crée les tables du registre et les triggers d'immutabilité. Les routes HMAC et leurs tests couvrent actuellement les domaines suivants :

- **Authentification et essais** : `auth.account.registered`, `auth.login.succeeded`, `auth.login.failed`, `auth.logout`, `subscription.trial_started` et `subscription.trial_expired` (essais Standard/Pro/Entreprise de 7 jours).
- **Clients** : `client.created`, `client.updated`, `client.deleted`.
- **Factures et encaissements** : `invoice.created` pour les factures émises (pas les devis) et `payment.received` pour les règlements reçus.
- **Ventes et finances professionnelles** : `order.created`, `order.status_changed`, `delivery_note.created`, `credit_note.created`, `credit_note.status_changed`, `deposit.created`, `deposit.received`, `refund.requested`, `refund.status_changed`, `payment_link.created`, `cash_register.created`, `cash_operation.created`.
- **Accès au registre** : `audit.events.read`, `audit.events.integrity_checked`, `audit.events.exported`.

### Interface et permissions

L'interface du registre est intégrée à l'espace professionnel, indépendamment de la carte des intégrations. Elle propose filtres, pagination, vérification d'intégrité et exports CSV/PDF. La consultation exige `audit.read` ; les exports exigent séparément `audit.export`. Les rôles manager et comptable disposent de la consultation, mais pas de l'export par défaut. L'affichage des événements et métadonnées est échappé avant insertion dans le DOM.

### Atomicité des événements

Quand la route fournit la connexion MySQL existante à `appendAuditEvent`, l'écriture de l'événement HMAC partage la transaction avec la mutation métier. C'est le cas notamment des inscriptions, du démarrage des essais, des expirations (y compris via middleware/login/Google), des connexions réussies/déconnexions, du CRUD client, de la création de facture, de l'encaissement, de la création et des transitions de commande, de la génération des bons de livraison et des opérations financières professionnelles instrumentées. Une erreur de signature ou d'insertion annule alors la mutation associée.

Les tentatives de connexion échouées et les opérations de lecture/vérification/export du registre sont journalisées dans leur propre transaction : elles ne valident pas une mutation métier qui leur serait associée.

### Limites et dépendances restantes

**Commandes et bons de livraison :** ces opérations sont maintenant couvertes sur le `main` courant. `POST /api/pro/orders`, `PUT /api/pro/orders/:id/status` et `POST /api/pro/orders/:id/delivery-note` appellent `appendAuditEvent(..., conn)` avant le commit. La création du bon et sa transition de commande vers `preparee` partagent la même transaction. Le test `server/tests/audit-ledger-professional-events.test.js` vérifie les événements `order.created`, `order.status_changed` et `delivery_note.created`, la minimisation des métadonnées, l'intégrité de la chaîne et le rollback des trois opérations lorsque la configuration HMAC est invalide. L'ancien journal `pro_audit_logs` est conservé pour compatibilité ; il ne remplace pas la preuve HMAC.

La création et la suppression des webhooks sortants sont maintenant inscrites dans le registre HMAC dans la même transaction que la modification de configuration ; l'URL complète n'est pas recopiée dans les journaux. Les tentatives de livraison des webhooks (réponses HTTP, relances et échecs) ne sont pas couvertes par cette évolution. Cette version ne prétend pas couvrir exhaustivement le renouvellement, les changements de formule après l'essai et les paiements d'abonnement, la configuration des passerelles de paiement, les webhooks prestataires, les dépenses, les achats ou les paiements fournisseurs, ni les alertes et dossiers d'investigation. Les anciens journaux `pro_audit_logs` restent conservés ; aucune suppression de leur historique n'est effectuée.

Les métadonnées sont normalisées, limitées en taille/profondeur et filtrées par clés sensibles. Elles peuvent toutefois contenir certains libellés métier (par exemple le nom transmis à `client.created`). Les événements conservent aussi tenant/acteur, IP, user-agent et identifiant de requête. Restreindre l'accès au registre et définir une durée de conservation opérationnelle appropriée ; ne jamais y ajouter de secret, jeton, URL de paiement ou motif libre.

Ce registre améliore la détection d'altération, mais ne constitue ni une garantie inviolable contre un administrateur privilégié, ni une certification SYSCOHADA/OHADA, AML/KYC ou de conformité réglementaire.
