# Docker — SUNUPILOT

## Prérequis et versions

Le runtime du projet est **Node.js 26 LTS** (image Docker `node:26-bookworm-slim`). Pour une installation hors Docker, utilisez Node.js 26 LTS et installez les dépendances depuis le lockfile versionné :

```bash
cd server
npm ci
```

Ne supprimez pas `server/package-lock.json` et n'utilisez pas `npm install` pour déployer une version existante : le lockfile assure que l'environnement installé correspond aux versions testées dans la CI.

## Développement local

### Préparer les fichiers d'environnement

Depuis la racine du dépôt, créer les deux fichiers locaux une seule fois. Ne jamais remplacer un fichier `.env` qui contient déjà vos valeurs :

**Git Bash / macOS / Linux :**

```bash
[ -f .env ] || cp .env.example .env
[ -f server/.env ] || cp server/.env.example server/.env
```

**PowerShell Windows :**

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
if (-not (Test-Path server/.env)) { Copy-Item server/.env.example server/.env }
```

Dans le fichier `.env` à la racine, remplacer les valeurs `CHANGE_ME` et vérifier au minimum les variables suivantes :

```dotenv
DB_ROOT_PASSWORD=mot-de-passe-root-local-long
DB_USER=samafacture_app
DB_PASSWORD=mot-de-passe-app-local-long
DB_NAME=samafacture
HTTP_PORT=4000
ALLOWED_ORIGINS=http://localhost:4000
APP_URL=http://localhost:4000
JWT_SECRET=secret-local-aleatoire-de-32-caracteres-minimum
```

Dans `server/.env`, définir aussi un `JWT_SECRET` local solide et conserver les paramètres applicatifs. Ne pas copier de clés de production dans ces fichiers. Pour un environnement local sans paiement, laisser vides les clés Wave, PayDunya et autres fournisseurs : aucun moyen de paiement ni prélèvement réel ne doit être activé pour les essais locaux.

**Important — deux rôles distincts :** le fichier `.env` à la racine fournit les variables utilisées par l'interpolation de Docker Compose (identifiants MySQL, port, URL et origine). Le fichier `server/.env` est injecté dans les conteneurs applicatifs par `env_file: ./server/.env`. Ne passez pas `server/.env` à `--env-file` à la place du fichier racine.

### Démarrer et contrôler les conteneurs

Depuis la racine du dépôt :

```bash
docker compose config --quiet
docker compose up -d --build
docker compose ps
docker compose logs --tail=100 app
```

La commande `config --quiet` doit se terminer sans erreur avant le démarrage. Attendre que MySQL et Redis soient sains et que les services `app` et `nginx` soient démarrés. Vérifier ensuite l'API :

```bash
curl http://localhost:4000/api/health
```

L'interface locale est accessible sur `http://localhost:4000`. Le proxy HTTP de développement est lié à `127.0.0.1` : il n'expose pas un endpoint HTTP public non chiffré sur le VPS.

Pour arrêter les services sans supprimer les données, utiliser `docker compose stop` ou `docker compose down` sans option `-v`. Ne jamais supprimer le volume `mysql_data` pendant un simple redémarrage ou une mise à jour.

## Déploiement public HTTPS

Le fichier `docker-compose.production.yml` ajoute Caddy, qui obtient et renouvelle automatiquement le certificat TLS. Le port HTTP public sert uniquement à la validation ACME et redirige vers HTTPS.

1. Faire pointer le DNS A/AAAA du domaine vers le VPS.
2. Autoriser les ports TCP 80/443 et UDP 443 dans le pare-feu et chez l'hébergeur.
3. Ajouter les variables d'infrastructure dans le fichier `.env` à la racine (ne jamais le committer) :

```dotenv
APP_DOMAIN=app.votre-domaine.com
DB_NAME=samafacture
DB_USER=samafacture
DB_PASSWORD=mot-de-passe-base-long-et-aleatoire
DB_ROOT_PASSWORD=autre-mot-de-passe-root-long-et-aleatoire
JWT_SECRET=secret-aleatoire-d-au-moins-32-caracteres
```

4. Dans `server/.env` (fichier secret non versionné), configurer les secrets de l'application, dont une clé dédiée au chiffrement des sauvegardes :

```dotenv
BACKUP_ENCRYPTION_KEY=64-caracteres-hexadecimaux
```

Générer cette clé avec `openssl rand -hex 32`, la conserver dans un gestionnaire de secrets et stocker une copie hors du VPS. Sans une clé valide, l'application refuse de démarrer en production afin de ne pas produire de sauvegardes en clair.

**Deux fichiers d'environnement sont utilisés :** `--env-file .env` à la racine sert à l'interpolation des variables Compose ; `env_file: ./server/.env` injecte les paramètres applicatifs dans `app` et `pdf-worker`. Ne remplacez pas le premier par `server/.env`. Pour une préproduction isolée, utilisez également un nom de projet Docker distinct et suivez [RECETTE_PREPRODUCTION.md](RECETTE_PREPRODUCTION.md).

5. Vérifier la configuration, puis démarrer :

```bash
docker compose --env-file .env -f docker-compose.yml -f docker-compose.production.yml config --quiet
docker compose --env-file .env -f docker-compose.yml -f docker-compose.production.yml up -d --build
docker compose --env-file .env -f docker-compose.yml -f docker-compose.production.yml ps
```

L'URL publique est `https://APP_DOMAIN`. En mode production, le serveur refuse de démarrer si `APP_URL` ou `ALLOWED_ORIGINS` n'utilise pas exactement cette origine HTTPS publique.

Ne publiez jamais le port MySQL. N'exposez pas le port HTTP local 4000. Gardez les volumes Docker et ne lancez pas `docker compose down -v`.

## Montée en charge horizontale

Le chemin de production est **Caddy (HTTPS) → Nginx (répartition) → réplicas API**. Nginx restaure l'adresse client transmise par Caddy avant le routage persistant `ip_hash`; Redis reste partagé pour Socket.IO et les limites de requêtes.

Profil de départ à mesurer sur votre VPS :

- `WEB_CONCURRENCY=2` : deux processus Node par conteneur API.
- `DB_POOL_SIZE=10` : dix connexions MySQL au maximum par processus.
- `DB_QUEUE_LIMIT=200` : file d'attente locale bornée par processus.
- `DB_POOL_SIZE=10` est également appliqué à chaque worker PDF.

Exemple pour trois conteneurs API et deux workers PDF :

```bash
docker compose --env-file .env -f docker-compose.yml -f docker-compose.production.yml up -d --build --scale app=3 --scale pdf-worker=2
```

Budget de connexions à vérifier avant d'augmenter les réplicas :

```text
(conteneurs API × WEB_CONCURRENCY × DB_POOL_SIZE)
+ (workers PDF × DB_POOL_SIZE)
+ connexions réservées à l'administration et aux tâches système
```

Avec le profil ci-dessus, les pools applicatifs peuvent ouvrir jusqu'à **80 connexions MySQL** (3 × 2 × 10 + 2 × 10), avant les connexions réservées. Ajustez `max_connections` et la mémoire MySQL en fonction du VPS ; augmenter le pool sans dimensionner MySQL déplace simplement le goulot d'étranglement. Mesurez le temps de réponse p95/p99, les connexions actives, la file d'attente et la mémoire avant chaque augmentation.

La génération PDF reste asynchrone et isolée de l'API. Augmentez le nombre de workers PDF séparément avec `--scale pdf-worker=N`, en gardant un budget MySQL et mémoire adapté à chaque worker. Les tests à forte charge doivent être exécutés sur un environnement de staging dédié, avec une machine de génération de charge séparée ; une configuration multi-instance n'est pas une garantie de capacité sans mesure sur l'infrastructure cible.

## Sauvegardes et restauration

Les sauvegardes quotidiennes utilisent un verrou MySQL partagé entre les workers. La date de dernière sauvegarde n'est mise à jour qu'après réussite de `mysqldump`, vérification du fichier et fermeture du flux ; un échec laisse donc la possibilité de réessayer au contrôle horaire suivant.

En production, chaque dump est compressé puis chiffré en AES-256-GCM dans `app_backups` sous la forme `.sql.gz.enc`. Le fichier n'est restauré qu'après vérification du tag d'authentification. Pour restaurer, utilisez une base cible vide et exécutez depuis le conteneur applicatif :

```bash
docker compose --env-file .env -f docker-compose.yml -f docker-compose.production.yml exec app \
  npm run restore -- /app/server/backups/nom-de-sauvegarde.sql.gz.enc
```

Les sauvegardes restent dans un volume du même VPS : le chiffrement protège les fichiers au repos, mais ne protège pas contre la perte complète du serveur. Configurez également une réplication régulière de ce volume chiffré vers un stockage indépendant (objet S3 compatible ou serveur distant), et testez périodiquement une restauration.

Sauvegarde manuelle :

```bash
docker compose --env-file .env -f docker-compose.yml -f docker-compose.production.yml exec app npm run backup
```

## Commandes utiles

```bash
docker compose --env-file .env -f docker-compose.yml -f docker-compose.production.yml logs -f app
docker compose --env-file .env -f docker-compose.yml -f docker-compose.production.yml restart app
docker compose --env-file .env -f docker-compose.yml -f docker-compose.production.yml down
```

Pour augmenter le nombre d'instances API, utiliser la commande de montée en charge ci-dessus : Caddy transmet le trafic à Nginx, qui répartit les requêtes entre les réplicas app. Ne supprimez jamais le volume `mysql_data` si vous souhaitez conserver les données.

## Diagnostic MySQL 8 et volume persistant

Les variables `MYSQL_ROOT_PASSWORD`, `MYSQL_DATABASE`, `MYSQL_USER` et `MYSQL_PASSWORD` de `docker-compose.yml` servent à **initialiser une base neuve**. L'image officielle MySQL les ignore lorsque le répertoire de données contient déjà une base. Modifier `.env` ne change donc pas automatiquement les mots de passe des comptes MySQL stockés dans le volume `mysql_data`. Voir la documentation de l'image officielle : https://hub.docker.com/_/mysql.

En cas de `ERROR 1045 (28000): Access denied`, ne supprimez pas le volume et ne lancez pas `docker compose down -v`. Commencez par collecter les états et les messages réels :

```bash
docker compose ps
docker inspect --format '{{json .State.Health}}' "$(docker compose ps -q mysql)"
docker compose logs --tail=150 mysql
```

**Deux sondes ont des rôles différents dans ce dépôt :**
- Le healthcheck du service `mysql` utilise `mysqladmin ping` : il mesure la disponibilité du serveur MySQL. Le manuel MySQL précise que cette commande peut renvoyer le code 0 même si la réponse est `Access denied`. Un statut `healthy` ne prouve donc pas que le compte applicatif est correctement authentifié.
- Le healthcheck de l'image applicative (voir `Dockerfile`) appelle `/api/ready`. Cette route exécute réellement `SELECT 1` via le pool de l'application et vérifie Redis lorsqu'il est configuré. Elle mesure la capacité de l'application à servir les requêtes dépendantes de ses services.

Si le service `mysql` est `unhealthy`, inspectez en priorité son journal et son état de démarrage : un mauvais mot de passe seul ne suffit pas à conclure que le serveur est arrêté. Si `mysql` est sain mais que `app` est `unhealthy`, vérifiez le compte applicatif et la connexion Redis à partir des logs de `app`.

Pour vérifier l'accès SQL du compte applicatif avec le mot de passe saisi de façon interactive (sans l'écrire dans l'historique du terminal) :

```bash
docker compose exec mysql sh -lc 'mysql --protocol=TCP --host=127.0.0.1 --user="$MYSQL_USER" --password --database="$MYSQL_DATABASE" --execute="SELECT 1"'
```

Pour vérifier séparément le compte `root`, utiliser le même test SQL avec `--user=root` et sans `--database`. Ne publiez jamais le résultat complet de `docker compose config` ou les variables d'environnement du conteneur : ces sorties peuvent contenir des secrets.

**Interprétation du healthcheck :** `mysqladmin ping` mesure si le serveur répond, pas si le compte applicatif peut exécuter une requête. La documentation MySQL précise que son code de retour peut rester `0` même lorsque la réponse indique `Access denied`. Inspectez donc `State.Health.Log[].ExitCode` et lancez le test SQL ci-dessus au lieu de conclure à partir du seul texte d'erreur : https://dev.mysql.com/doc/refman/8.0/en/mysqladmin.html.

Si le mot de passe initial est perdu, interrompez les services applicatifs qui écrivent dans la base et préparez une sauvegarde vérifiée avant toute procédure de récupération des privilèges. La récupération doit être adaptée au volume et à la version exacte de MySQL ; ne réinitialisez jamais le volume pour corriger une erreur d'authentification.
