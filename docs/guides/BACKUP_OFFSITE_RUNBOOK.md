# Sauvegardes hors serveur — procédure opérateur

**État actuel :** le backend crée des sauvegardes chiffrées dans le volume Docker local `app_backups` et peut les répliquer automatiquement vers un stockage compatible S3 via le module `server/services/backup-offsite.js` (signature AWS SigV4 intégrée, sans dépendance externe). Chaque réplication est suivie d'une relecture complète de l'objet distant pour vérifier son empreinte SHA-256. La configuration réelle du bucket, des identifiants, de la rétention et la restauration depuis un bucket réel restent des actions opérateur : aucun bucket de production n'est configuré par cette PR et aucune restauration réelle n'a été exécutée.

## 1. Préconditions

- [ ] `BACKUP_ENABLED=true`.
- [ ] `BACKUP_ENCRYPTION_KEY` configurée en production avec une clé aléatoire forte (32 octets / 64 caractères hexadécimaux, selon le validateur de l'application).
- [ ] La clé est conservée dans un coffre de secrets séparé du VPS et du bucket. Sa perte rend les archives chiffrées inutilisables.
- [ ] Un bucket distant dans un compte/projet indépendant de l'hébergement de l'application.
- [ ] Versioning / protection contre suppression et politique de rétention du fournisseur configurés côté stockage.
- [ ] Une identité d'écriture limitée au bucket et au préfixe dédiés, avec `PutObject` **et** `GetObject` (la vérification utilise `HEAD` puis `GET` après chaque `PUT`), sans `DeleteObject`, sans administration du bucket et sans accès aux autres préfixes.
- [ ] Les secrets S3 sont fournis par le gestionnaire de secrets de l'hébergement, jamais commités dans le dépôt.

Les archives de production doivent porter l'extension `.sql.gz.enc`. En production, l'application refuse de répliquer un dump non chiffré, refuse un point de terminaison HTTP et ne supprime jamais l'archive locale si la réplication échoue.

## 2. Identifier le volume local

Depuis le dossier du projet :

```bash
docker compose --env-file server/.env config --volumes
docker volume ls
```

Identifiez le volume Docker monté sur `/app/server/backups` pour le service `app`. Le nom est généralement préfixé par le nom du projet Compose ; vérifiez-le avec `docker volume inspect` et ne choisissez pas un volume uniquement par ressemblance.

Avant la première sauvegarde après déploiement, vérifiez les droits du point de montage depuis le conteneur applicatif :

```bash
docker compose exec app sh -lc 'id; stat -c "%u:%g %a %n" /app/server/backups'
```

Le processus Node s'exécute sous l'utilisateur non-root `samafacture`. Le répertoire doit lui appartenir pour que le durcissement `chmod 0700` puisse réussir. Un nouveau volume nommé hérite normalement du propriétaire préparé dans l'image ; un ancien volume peut conserver un propriétaire historique différent. Dans ce cas, ne lancez pas `chmod 777` et ne changez pas récursivement le propriétaire à l'aveugle : planifiez une correction de propriété contrôlée, après vérification de l'UID/GID et de l'existence d'une sauvegarde récupérable. L'application ne tente volontairement pas de s'approprier le volume automatiquement.

## 3. Configurer la destination S3-compatible

### Option A — réplication intégrée (recommandée)

Renseignez dans `server/.env` (ou le gestionnaire de secrets du conteneur) les variables suivantes, sans jamais les committer :

```bash
BACKUP_OFFSITE_ENABLED=true
BACKUP_S3_ENDPOINT=https://s3.eu-west-1.amazonaws.com
BACKUP_S3_REGION=eu-west-1
BACKUP_S3_BUCKET=nom-du-bucket-independant
BACKUP_S3_PREFIX=samafacture/production
BACKUP_S3_ACCESS_KEY_ID=...
BACKUP_S3_SECRET_ACCESS_KEY=...
BACKUP_S3_FORCE_PATH_STYLE=true   # false pour bucket.s3.region.amazonaws.com
# Optionnel : BACKUP_S3_SERVER_SIDE_ENCRYPTION=AES256 (ou aws:kms + BACKUP_S3_KMS_KEY_ID)
```

La réplication intégrée appelle uniquement `PutObject`, `HeadObject` et `GetObject` sur les clés du préfixe configuré ; elle ne liste pas le bucket et n'efface aucun objet. Pour AWS IAM, accordez `s3:PutObject` et `s3:GetObject` sur `arn:aws:s3:::<bucket>/<préfixe>/*` à l'identité d'écriture. L'API S3 `HeadObject` est autorisée par `s3:GetObject` ; il n'existe pas d'action IAM distincte `s3:HeadObject`. Pour le moniteur externe, `s3:GetObject` seul sur les clés du manifeste et des archives suffit. Les fournisseurs compatibles S3 utilisent leurs propres noms de capacités : accordez les équivalents lecture + écriture au worker et lecture seule au moniteur, sans permission de suppression.

Le module utilise HTTPS obligatoirement en production (HTTP local réservé aux tests ou via `BACKUP_OFFSITE_ALLOW_HTTP=true` hors production), signe les requêtes en SigV4 et stocke dans les métadonnées de l'objet `x-amz-meta-sha256`, la taille et la date de création. Après l'envoi (`PUT`), il effectue `HEAD` puis relit l'objet (`GET`) pour comparer le SHA-256 et la taille réels. En cas d'échec transitoire (5xx/429/réseau), il retente selon `BACKUP_OFFSITE_RETRIES` (3 par défaut).

Lorsque `BACKUP_OFFSITE_ENABLED=true`, la sauvegarde quotidienne réplique et vérifie automatiquement l'archive après sa publication atomique. Si la réplication échoue, l'archive locale valide est conservée, la journée n'est pas marquée comme sauvegardée dans `backup_meta`, l'erreur est journalisée/remontée à la supervision et une nouvelle tentative est faite au contrôle horaire suivant.

Vérifiez manuellement une réplication depuis `server/` :

```bash
npm run backup:offsite -- /app/server/backups/samafacture-ARCHIVE.sql.gz.enc
```

### Option B — copie par rclone depuis l'hôte

Si vous préférez un transfert externe, installez rclone et configurez une destination distante avec `rclone config`. Le fichier de configuration doit être lisible uniquement par l'administrateur (`chmod 600`).

```bash
export BACKUP_VOLUME='nom_exact_du_volume_app_backups'
export RCLONE_CONFIG='/etc/samafacture/rclone.conf'
export BACKUP_REMOTE='sama-backups:nom-du-bucket/samafacture/production'
# Remplacer par une version précise validée après vérification de la publication officielle.
export RCLONE_IMAGE='rclone/rclone:VERSION_APPROUVEE'
docker pull "$RCLONE_IMAGE"
export RCLONE_IMAGE_DIGEST="$(docker image inspect --format '{{index .RepoDigests 0}}' "$RCLONE_IMAGE")"
test -n "$RCLONE_IMAGE_DIGEST" || { echo "Impossible de résoudre le digest de l'image rclone." >&2; exit 1; }
```

Copiez sans effacer les archives distantes depuis le volume en lecture seule :

```bash
docker run --rm --read-only --cap-drop=ALL --security-opt=no-new-privileges \
  --env HOME=/tmp --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  --mount type=volume,src="$BACKUP_VOLUME",dst=/source,readonly \
  --mount type=bind,src="$RCLONE_CONFIG",dst=/config/rclone/rclone.conf,readonly \
  "$RCLONE_IMAGE_DIGEST" --config /config/rclone/rclone.conf copy /source "$BACKUP_REMOTE" \
  --include 'samafacture-*.sql.gz.enc' \
  --immutable --checkers 4 --transfers 2
```

Vérifiez ensuite la copie avec exactement le même digest rclone :

```bash
docker run --rm --read-only --cap-drop=ALL --security-opt=no-new-privileges \
  --env HOME=/tmp --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  --mount type=volume,src="$BACKUP_VOLUME",dst=/source,readonly \
  --mount type=bind,src="$RCLONE_CONFIG",dst=/config/rclone/rclone.conf,readonly \
  "$RCLONE_IMAGE_DIGEST" --config /config/rclone/rclone.conf check /source "$BACKUP_REMOTE" \
  --include 'samafacture-*.sql.gz.enc'
```

N'utilisez pas `sync` comme première mise en place : il peut supprimer des objets distants absents de la source locale. La copie `copy --immutable` est volontairement non destructive.

## 4. Planification et supervision

Pour l'option A, la réplication est lancée par le planificateur de sauvegarde quotidien déjà actif ; vérifiez dans les journaux les lignes « Sauvegarde répliquée et vérifiée » et configurez une alerte sur les erreurs « réplication distante échouée » / « Sauvegarde quotidienne non validée ». Pour l'option B, programmez le transfert sur l'hôte après l'heure de sauvegarde locale (par exemple 03:00 si les sauvegardes locales sont prévues à 02:00) et alertez en cas d'échec ou d'absence de nouvelle archive copiée dans le délai attendu.

Chaque réplication validée publie aussi `<préfixe>/_monitor/latest.json` après avoir relu et comparé le manifeste. Ce pointeur contient uniquement le bucket, la clé de l'archive, son nom, sa taille, son SHA-256 et les horodatages de création/vérification. Il ne contient aucune donnée métier ni secret.

**Contrôle indépendant (obligatoire pour fermer le risque P0).** Depuis une machine différente du VPS (ou un service de supervision externe), installez la version du dépôt et fournissez une identité S3 **en lecture seule** avec `GetObject` sur le manifeste `_monitor/latest.json` et les archives sous le préfixe de sauvegarde. Le contrôle effectue aussi un `HEAD` sur l'archive ; sur AWS S3, `s3:GetObject` autorise cette lecture des métadonnées, sans nécessiter `s3:ListBucket` ni `s3:DeleteObject`. Définissez `BACKUP_OFFSITE_ENABLED=true`, les variables de connexion S3, `BACKUP_OFFSITE_MAX_AGE_HOURS=30` (seuil RPO ajustable) et, facultativement, l'URL secrète Healthchecks.io.

Depuis le dossier `server/`, le contrôle peut être lancé ainsi :

```bash
npm ci
npm run backup:offsite:check
```

Le contrôle lit le manifeste, refuse une archive plus ancienne que le seuil, puis relit intégralement l'archive distante et compare **SHA-256 et taille**. Il sort avec le code 1 en cas d'absence, de retard, d'indisponibilité ou de corruption. Programmez-le une fois par jour (au minimum), sur la machine externe, et configurez le service de supervision avec une échéance légèrement supérieure à la fréquence (par exemple 36 h pour un contrôle quotidien). Avec `BACKUP_OFFSITE_HEALTHCHECK_URL`, le script envoie un ping après succès et un ping `/fail` après échec ; l'absence de ping permet de détecter aussi l'arrêt du moniteur.

Ne réutilisez pas la clé d'écriture de l'application si le fournisseur permet de créer une clé distincte en lecture seule. L'URL de ping est un secret et ne doit jamais être commitée.

Surveillez également :
- date de la dernière sauvegarde locale réussie ;
- date de la dernière copie distante vérifiée ;
- âge et taille de l'archive la plus récente ;
- espace disponible et rétention du bucket ;
- expiration/rotation des clés d'accès.

La politique de rétention du stockage distant doit être configurée indépendamment. Ne supprimez pas les anciennes versions avant d'avoir validé une restauration depuis une sauvegarde récente et une sauvegarde plus ancienne.

## 5. Tester une restauration réelle

Téléchargez une archive distante dans un répertoire temporaire, puis restaurez-la dans une base de test vide, jamais dans la base de production.

Avec l'option A, le téléchargement vérifie le SHA-256 avant d'écrire le fichier final (aucun fichier partiel n'est conservé en cas de corruption) :

```bash
npm run backup:offsite:download -- samafacture/production/samafacture-ARCHIVE.sql.gz.enc /tmp/samafacture-restore-test/
```

Avec l'option B :

```bash
rclone copy "$BACKUP_REMOTE/samafacture-ARCHIVE.sql.gz.enc" /tmp/samafacture-restore-test/
```

Configurez un fichier d'environnement de test avec une base MySQL dédiée (`DB_NAME` de test, jamais la production) et la même `BACKUP_ENCRYPTION_KEY`, puis depuis `server/` :

```bash
npm run restore -- /tmp/samafacture-restore-test/samafacture-ARCHIVE.sql.gz.enc
```

La restauration refuse une base cible non vide sans `RESTORE_ALLOW_NON_EMPTY=true`, vérifie l'authentification AES-256-GCM et le CRC gzip avant tout import. N'utilisez pas `RESTORE_ALLOW_NON_EMPTY=true` pour ce test : cette dérogation est de toute façon refusée lorsque `NODE_ENV=production`. Toute bascule vers la base de production doit être manuelle, contrôlée et précédée d'une vérification de la base isolée.

Vérifiez ensuite les comptes de lignes/tables, les factures, les paiements, les clients et l'accès à l'application de test. Documentez la durée de restauration (RTO) et la perte maximale de données (RPO). Utilisez le procès-verbal prêt à compléter : `docs/backup/RESTORE_DRILL_REPORT_TEMPLATE.md`.

## 5 bis. Rotation de la clé de chiffrement des sauvegardes (P1-9)

**Deux formats d'archive.**
- `SFBK1` (historique) : chiffré avec `BACKUP_ENCRYPTION_KEY`, **sans identifiant de clé**. Écrit tant que `BACKUP_ENCRYPTION_KEYRING` n'est pas défini ; le comportement existant est inchangé.
- `SFBK2` : l'en-tête contient l'identifiant de la clé, authentifié par GCM (le modifier invalide l'archive). Écrit dès que `BACKUP_ENCRYPTION_KEYRING` est défini.

**Trousseau.** `BACKUP_ENCRYPTION_KEYRING` est un objet JSON : `{"current":"2026-12","keys":{"2026-12":"<64 hex>","2026-06":"<64 hex>","legacy":"<64 hex>"}}`. Les identifiants font 1 à 32 caractères parmi `A-Z a-z 0-9 . _ -`. `current` désigne la clé d'écriture ; les autres servent uniquement à la lecture. La clé nommée `legacy` relit les archives `SFBK1` une fois `BACKUP_ENCRYPTION_KEY` retirée de la configuration. En production, la validation de démarrage refuse un trousseau invalide.

**Ce que le code ne fait pas.** Pas de rechiffrement automatique des archives anciennes, pas de gestion du coffre de secrets, pas d'alerte sur une clé manquante avant une restauration. Une archive dont la clé est perdue est définitivement irrécupérable.

Procédure (en préproduction d'abord, jamais directement en production) :

1. **Inventaire.** Notez la date de début d'usage de la clé actuelle et la date de l'archive la plus ancienne encore conservée (locale et distante, rétention comprise).
2. **Preuve avant rotation.** Restaurez l'archive la plus récente dans une base de test vide avec la configuration actuelle (section 5). Ne continuez pas si cette restauration échoue.
3. **Mise en coffre.** Copiez la clé actuelle dans un coffre de secrets **hors du VPS et hors dépôt**, avec une étiquette : date de début, date de fin d'usage, plage d'archives concernées.
4. **Nouvelle clé.** Générez-la avec `openssl rand -hex 32` et enregistrez-la dans le même coffre.
5. **Trousseau.** Première rotation depuis une configuration à clé unique : définissez `BACKUP_ENCRYPTION_KEYRING` avec la nouvelle clé comme `current` **et l'ancienne clé sous l'identifiant `legacy`**, puis retirez `BACKUP_ENCRYPTION_KEY` (ou laissez-la : elle reste prioritaire pour relire `SFBK1`). Rotations suivantes : ajoutez la nouvelle clé, changez `current`, **conservez** les précédentes. Redémarrez le service.
6. **Preuve après rotation.** Déclenchez une sauvegarde : le journal indique `(clé <id>)`. Restaurez-la dans une base de test. Restaurez aussi une archive antérieure à la rotation et archivez les deux rapports.
7. **Fin de vie d'une clé.** Elle n'est retirée du trousseau et du coffre qu'après expiration de la dernière archive qu'elle protège (rétention locale et distante), avec une trace écrite de la décision. Toute suppression d'archive ou de clé exige une autorisation explicite. Une archive dont la clé a été retirée échoue avec un message « Clé de sauvegarde « <id> » introuvable ».

**Retour arrière.** Un code antérieur à ce trousseau ne sait pas lire les archives `SFBK2` : avant tout retour arrière, restaurez ou conservez les archives `SFBK1` et ne supprimez aucune archive `SFBK2`. Pour rester en `SFBK1`, ne définissez pas `BACKUP_ENCRYPTION_KEYRING`.

**Compromission d'une clé.** Générez une nouvelle clé sans attendre, mais sachez que les archives déjà copiées restent lisibles par quiconque détient l'ancienne clé. Ne supprimez ni archive ni clé sans décision écrite : évaluez d'abord l'impact (RPO, obligations de conservation) avec le responsable des données.

**Limites.** La preuve de restauration à froid depuis un bucket réel n'a pas été exécutée dans cet environnement ; voir P0-3 et l'issue #469.

## 6. Critère de sortie

La sauvegarde hors serveur n'est considérée active que lorsque :
1. le transfert est planifié et supervisé depuis un système indépendant du VPS (contrôle de fraîcheur + ping/alerte) ;
2. le manifeste de dernière sauvegarde et l'archive chiffrée sont relus ; SHA-256 et taille sont conformes dans le bucket indépendant ;
3. une restauration réelle depuis cette archive a réussi dans une base distincte ;
4. la clé de chiffrement est récupérable séparément ;
5. le responsable d'exploitation a accepté le RPO/RTO et la politique de conservation.

**État de l'audit :** le module S3 SigV4, la vérification d'intégrité distante, le téléchargement contrôlé et le refus des archives non chiffrées sont couverts par des tests locaux avec un serveur S3 simulé (`server/tests/backup-offsite.test.js`). Aucun bucket réel n'a été contacté, aucune restauration réelle n'a été exécutée dans cette mission ; la configuration du stockage et le test de restauration restent à réaliser par l'administrateur de l'hébergement.
