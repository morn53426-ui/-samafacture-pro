# Guide de montée en charge — SUNUPILOT (10 000+ connexions simultanées)

Ce document complète `AGENTS.md` et décrit les réglages nécessaires pour absorber
des dizaines de milliers de connexions simultanées. Le code est déjà préparé
(cluster, pool MySQL, keep-alive, Redis optionnel) ; il reste à configurer
l'infrastructure.

## 1. Processus et CPU

- Toujours démarrer avec le mode cluster :
  ```bash
  npm run start:cluster
  ```
- Régler `WEB_CONCURRENCY` au nombre de cœurs CPU disponibles (ex. 8 sur une
  machine 8 cœurs). Chaque worker est un processus Node indépendant.
- Le processus primaire initialise le schéma MySQL une seule fois, puis ferme
  son pool ; les workers n'ont chacun que leur propre pool.

## 2. Base de données MySQL

- `max_connections` doit être supérieur à la somme des pools de tous les
  workers et conteneurs :
  ```
  max_connections >= WEB_CONCURRENCY * DB_POOL_SIZE * (nombre d'instances)
  ```
  Exemple : 4 workers × 25 connexions × 2 instances = 200 → mettre
  `max_connections = 300`.
- Activer le pool de connexions côté application (`DB_POOL_SIZE=25` par worker).
- Surveiller `Threads_connected` et `Threads_running` ; si `Threads_running`
  reste élevé, ajouter des réplicas en lecture ou mettre en cache les requêtes
  coûteuses.
- Ajouter des index sur les colonnes filtrées fréquemment :
  `factures(user_id, type, statut)`, `factures(client_id)`,
  `paiements(user_id, facture_id)`, `depenses(user_id, date_depense)`.

## 3. Cache et sessions (Redis)

- Configurer `REDIS_URL=redis://...` pour activer :
  - le rate-limit partagé entre instances ;
  - l'adaptateur Socket.IO (diffusion des notifications entre conteneurs) ;
  - le cache des données chaudes (tableau de bord, sessions).
- Sans Redis, chaque instance garde son propre état : acceptable pour un
  déploiement mono-conteneur, insuffisant pour du multi-instance.

## 4. Réseau et reverse proxy

- Placer Nginx / HAProxy / un load balancer devant les instances Node avec
  `least_conn` et health checks sur `/api/ready`.
- Activer `TRUST_PROXY=true` uniquement derrière un proxy de confiance, pour
  que `req.ip` reflète la vraie adresse du visiteur (rate-limit).
- Conserver `keepAliveTimeout` (65 s) et `headersTimeout` (66 s) côté Node ;
  aligner le timeout du proxy (`proxy_read_timeout`) au-dessus de 65 s.

## 5. Fichiers statiques et CDN

- Servir `public/` (CSS, JS, images) via un CDN ou un reverse proxy avec
  cache long (`Cache-Control: public, max-age=31536000, immutable` pour les
  assets versionnés).
- Compresser les images (WebP) et minifier CSS/JS dans un pipeline de build.
- Le service worker (`sw.js`) doit rester revalidé (`no-cache`).

## 6. Observabilité

- Surveiller la latence p95/p99 sur `/api/health` et `/api/ready`.
- Alerter si `pool` est saturé (`ER_CON_COUNT_ERROR` / « queue limit reached »).
- Journaliser les rejets `unhandledRejection` et les `uncaughtException`.

## 7. Commandes utiles

```bash
# Production mono-machine multi-cœurs
WEB_CONCURRENCY=8 DB_POOL_SIZE=25 npm run start:cluster

# Avec Redis
REDIS_URL=redis://localhost:6379 WEB_CONCURRENCY=8 DB_POOL_SIZE=25 npm run start:cluster
```

## 8. Limites connues du code actuel

- `mysqldump` n'est pas dans le PATH par défaut : la sauvegarde automatique
  échoue silencieusement. Installer `mysql-client` ou définir `MYSQLDUMP_PATH`.
- Le cache du tableau de bord est en mémoire par processus ; pour du
  multi-instance, le remplacer par un cache Redis partagé.
- Certaines requêtes lourdes (rapports, top produits) scannent de grandes
  tables : ajouter des index et, si besoin, des vues matérialisées.
