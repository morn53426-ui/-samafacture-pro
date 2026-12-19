# Sauvegardes distantes et restauration — guide

## Ce que fait l'application

1. Chaque jour (heure `BACKUP_HOUR`), `mysqldump` → gzip → chiffrement AES-256-GCM (`BACKUP_ENCRYPTION_KEY`) → archive locale `samafacture-*.sql.gz.enc`.
2. Si `BACKUP_S3_BUCKET` est défini, l'archive est copiée vers le stockage compatible S3, puis **vérifiée** : existence de l'objet, taille, empreinte SHA-256 calculée localement (métadonnée `sha256` + checksum SHA-256 du stockage). `BACKUP_OFFSITE_DEEP_VERIFY=true` relit en plus l'objet et recalcule l'empreinte.
3. Un marqueur local `<archive>.offsite.json` atteste la copie vérifiée.
4. La sauvegarde du jour n'est marquée « réussie » qu'après cette preuve. Si le stockage distant est en panne, l'archive locale est **conservée**, l'échec est journalisé (`backup_runs`), une alerte est envoyée et la copie est retentée au contrôle horaire suivant (sans refaire de dump).
5. Rétention locale (`BACKUP_RETENTION_DAYS`) : une archive n'est jamais supprimée sans copie distante vérifiée dès que la réplication est configurée.
6. Un objet distant existant n'est jamais écrasé (nom unique par archive).

## Variables d'environnement (aucun secret dans le dépôt)

| Variable | Rôle |
|---|---|
| `BACKUP_ENCRYPTION_KEY` | 64 caractères hexadécimaux. **À conserver dans un coffre séparé du VPS et du bucket.** |
| `BACKUP_S3_BUCKET` | Active la réplication distante. |
| `BACKUP_S3_ENDPOINT` | URL du stockage S3-compatible (vide pour AWS). |
| `BACKUP_S3_REGION` | Région (défaut `auto`). |
| `BACKUP_S3_PREFIX` | Préfixe des objets (défaut `samafacture/`). |
| `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` | Identifiants, ou `..._FILE` (secrets Docker). |
| `BACKUP_S3_FORCE_PATH_STYLE` | `true` pour certains stockages (MinIO…). |
| `BACKUP_OFFSITE_REQUIRED` | `true` : l'absence de configuration distante est une erreur. |
| `BACKUP_OFFSITE_DEEP_VERIFY` | `true` : relecture complète de l'objet après envoi. |
| `BACKUP_ALERT_EMAIL` | Destinataire des alertes (nécessite SMTP). |
| `BACKUP_ALERT_MIN_INTERVAL_HOURS` | Délai minimal entre deux alertes (défaut 6). |

Côté stockage, à configurer chez le fournisseur : versionnement du bucket, règle de cycle de vie pour la rétention distante, clé d'accès limitée au préfixe dédié **sans droit de supprimer** les versions. L'application ne supprime jamais d'objet distant.

Limite : l'envoi utilise un `PutObject` unique (archives jusqu'à 5 Go). Au-delà, passer à l'envoi multipart.

## Suivi

Table `backup_runs` : date, statut (`succes`/`echec`), fichier, taille, SHA-256, statut de la copie distante, erreur. Une alerte « Sauvegardes uniquement locales » est émise en production si aucun stockage distant n'est configuré.

## Restaurer

Toujours **tester d'abord dans une base séparée** :

```bash
cd server
# 1. base de test vide (nom différent de la production)
mysql -e "CREATE DATABASE samafacture_restore_test CHARACTER SET utf8mb4"
# 2. depuis le stockage distant (empreinte vérifiée avant déchiffrement)
BACKUP_ENCRYPTION_KEY=<clé du coffre> DB_USER=... DB_PASSWORD=... \
  node restore-backup.js --target-db=samafacture_restore_test --from-s3=samafacture-AAAA-MM-JJT..-xxxxxx.sql.gz.enc
# ou depuis un fichier local (empreinte reprise du marqueur .offsite.json, ou --sha256=<hex>)
node restore-backup.js --target-db=samafacture_restore_test ./backups/samafacture-....sql.gz.enc
```

Le script : (1) vérifie l'empreinte SHA-256 ; (2) authentifie/déchiffre (AES-GCM) ; (3) lit tout le gzip ; (4) refuse une sauvegarde de schéma plus récent que l'application ; (5) refuse une base cible non vide. Puis contrôlez : nombre d'utilisateurs, de factures, de paiements, connexion de l'application de test.

Restauration réelle (après décision humaine) : base cible **vide**. Écraser une base non vide exige à la fois `RESTORE_ALLOW_NON_EMPTY=true` et `RESTORE_CONFIRM_DB=<nom exact de la base>` ; ne le faites qu'après avoir sauvegardé l'état actuel.

## Ce qui reste à votre charge

- Créer le bucket, les identifiants limités, le versionnement et la rétention chez le fournisseur.
- Conserver `BACKUP_ENCRYPTION_KEY` hors du VPS.
- Réaliser un **test de restauration réel** depuis le stockage distant avec vos vrais identifiants (non réalisable ici : aucun secret ni compte fournis) et le répéter périodiquement.
