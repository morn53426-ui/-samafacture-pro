# syntax=docker/dockerfile:1
# ---------------------------------------------------------------------------
# Image de production pour SamaFacture Pro.
#
# A construire depuis la RACINE du dépôt (celle où se trouvent server/ et public/) :
#   docker build -t samafacture-pro .
# Le contexte doit inclure les deux dossiers, car server/app.js sert le frontend statique
# depuis ../public (chemin relatif à server/, voir express.static(PUBLIC_DIR) dans app.js).
#
# Basée sur node:26-bookworm-slim (pas "alpine") : Puppeteer a besoin de Chromium et de
# ses bibliothèques système (libnss3, libatk, etc.), disponibles en paquets .deb standards
# mais pas toujours compatibles/simples à installer sous Alpine (musl) — c'est le choix
# recommandé par la documentation officielle de Puppeteer pour un déploiement Docker fiable.
# ---------------------------------------------------------------------------
FROM node:26-bookworm-slim

# Dépendances système requises par Chromium (Puppeteer, génération PDF — voir
# server/utils/pdf.js) + mysqldump (sauvegarde automatique quotidienne — voir
# server/config/backup.js) + certificats TLS à jour (appels sortants vers
# Wave/PayDunya/Google) + dumb-init (voir plus bas, gestion propre de l'arrêt).
RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium \
    ca-certificates \
    fonts-liberation \
    dumb-init \
    gnupg \
    dirmngr \
    && rm -rf /var/lib/apt/lists/*

# Utiliser les outils CLI Oracle MySQL 8.0 (mysql/mysqldump), pas les clients
# MariaDB installés par les paquets clients de la distribution : ils ne prennent
# pas en charge --server-public-key-path pour caching_sha2_password.
# Le dépôt APT est limité au canal MySQL 8.0 et sa clé de signature est vérifiée
# par empreinte complète avant d'être ajoutée au trousseau APT dédié.
RUN set -eux; \
    export GNUPGHOME="$(mktemp -d)"; \
    gpg --batch --keyserver hkps://keyserver.ubuntu.com --recv-keys B7B3B788A8D3785C; \
    fingerprint="$(gpg --batch --with-colons --fingerprint B7B3B788A8D3785C | awk -F: '$1 == "fpr" { print $10; exit }')"; \
    test "$fingerprint" = "BCA43417C3B485DD128EC6D4B7B3B788A8D3785C"; \
    mkdir -p /etc/apt/keyrings; \
    gpg --batch --export B7B3B788A8D3785C > /etc/apt/keyrings/mysql.gpg; \
    gpgconf --kill all; \
    rm -rf "$GNUPGHOME"; \
    echo "deb [signed-by=/etc/apt/keyrings/mysql.gpg] https://repo.mysql.com/apt/debian/ bookworm mysql-8.0" > /etc/apt/sources.list.d/mysql.list; \
    apt-get update; \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends mysql-community-client; \
    rm -rf /var/lib/apt/lists/*

# Indique à Puppeteer d'utiliser le Chromium système installé ci-dessus plutôt que de
# télécharger sa propre copie (~300 Mo) pendant `npm install` — image plus légère, et
# évite un téléchargement qui pourrait échouer selon les restrictions réseau du build.
ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium \
    NODE_ENV=production

WORKDIR /app

# Utilisateur non-root créé AVANT les COPY, pour utiliser COPY --chown plus bas : l'ancien
# `chown -R /app` après `npm ci` parcourait tout node_modules et prenait plusieurs minutes.
# Seuls les dossiers d'écriture (sauvegardes, jobs PDF) sont explicitement donnés à l'utilisateur.
RUN groupadd --system samafacture && useradd --system --gid samafacture --home /app samafacture \
    && mkdir -p /app/server/backups /app/server/pdf-jobs \
    && chown samafacture:samafacture /app /app/server /app/server/backups /app/server/pdf-jobs

# Le lockfile est versionné : le copier avant le code permet de profiter du cache Docker,
# et npm ci garantit que toutes les images de production utilisent exactement les versions
# validées par la CI. Le build échoue explicitement si le lockfile est absent ou incohérent.
COPY server/package.json server/package-lock.json ./server/
RUN cd server && npm ci --omit=dev --no-audit --no-fund

# Code serveur, puis frontend statique (servi par Express depuis ../public — voir app.js).
COPY --chown=samafacture:samafacture server ./server
COPY --chown=samafacture:samafacture public ./public

# Utilisateur non-root : limite l'impact d'une éventuelle faille dans une dépendance
# (Chromium/Puppeteer tourne déjà en sandbox limité par --no-sandbox, voir utils/pdf.js —
# s'exécuter en non-root ici est une couche de défense supplémentaire).
USER samafacture

WORKDIR /app/server
EXPOSE 4000

# Vérification de disponibilité : /api/ready vérifie une requête MySQL et Redis lorsqu'il est
# configuré. /api/health reste une sonde de vie qui ne dépend volontairement pas de la base.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "require('http').get('http://localhost:4000/api/ready', r => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))"

# dumb-init comme PID 1 : transmet correctement SIGTERM/SIGINT au process Node pour que
# l'arrêt propre déjà implémenté dans app.js (fermeture du pool MySQL, requêtes en cours
# terminées avant de quitter) se déclenche réellement, au lieu d'être ignoré par le PID 1
# (comportement par défaut du noyau Linux pour les signaux reçus par le PID 1).
ENTRYPOINT ["dumb-init", "--"]

# Mode cluster par défaut (voir server/cluster.js) : exploite tous les cœurs CPU alloués au
# conteneur. Réglable via WEB_CONCURRENCY si vous préférez fixer explicitement le nombre de
# workers plutôt que de suivre os.cpus().length du conteneur (utile si le conteneur a accès
# à plus de cœurs que ce qui lui est réellement alloué en pratique, via des cgroups limités).
CMD ["node", "cluster.js"]
