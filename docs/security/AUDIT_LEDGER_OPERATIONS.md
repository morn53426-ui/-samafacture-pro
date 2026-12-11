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

## Couverture portée par cette PR

Cette PR active l'API et instrumente les événements métier suivants dans une transaction MySQL avec l'opération concernée :
- authentification : inscription, connexion réussie (mot de passe/Google) et échec de connexion ;
- clients : création, mise à jour (liste des champs modifiés) et suppression ;
- facturation : création de facture et réception de paiement de facture ;
- avoirs : création, validation ou rejet ;
- acomptes : création et encaissement ;
- remboursements : demande et changement de statut ;
- liens de paiement : création ;
- caisse : création d'une caisse et d'un mouvement.

Les lectures, vérifications d'intégrité et exports du registre sont également journalisés. Les événements de ces mutations métier sont ajoutés dans la même transaction MySQL que l'opération concernée : si l'écriture d'audit échoue, la mutation est annulée. Les métadonnées évitent notamment les motifs et références libres ainsi que les jetons et URL de paiement.

**La couverture reste partielle et événementielle, pas exhaustive par domaine.** Toutes les modifications de profil, transitions de facture, opérations d'abonnement, webhooks et actions d'administration ne sont pas nécessairement instrumentés. Les journaux historiques `pro_audit_logs` restent présents. L'interface professionnelle du registre, les alertes et les dossiers d'investigation restent hors périmètre.

Ce registre améliore la détection d'altération, mais ne constitue ni une garantie inviolable contre un administrateur privilégié, ni une certification SYSCOHADA/OHADA, AML/KYC ou de conformité réglementaire.
