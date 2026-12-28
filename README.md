# SUNUPILOT

Votre entreprise, mieux pilotée. SUNUPILOT est une solution de facturation et de gestion pour commerçants, freelances, artisans et PME, pensée pour le contexte des entreprises sénégalaises et africaines.

SUNUPILOT est une plateforme de facturation et de gestion destinée aux commerçants, indépendants et PME. Le périmètre principal comprend l'authentification, les clients, le catalogue, les factures/devis, les encaissements, les dépenses et les rapports. Une extension de modules professionnels (commandes, avoirs, acomptes, équipes, établissements, caisses, documents, analyses, automatisations et intégrations API/webhooks) est décrite dans [MODULES_PROFESSIONNELS.md](docs/guides/MODULES_PROFESSIONNELS.md), avec ses limites actuelles.

Pour l'API publique versionnée, ses permissions, ses exemples de requêtes et la signature des webhooks, consultez [API_PUBLIQUE.md](docs/guides/API_PUBLIQUE.md).

Pour configurer et utiliser les modèles complets de factures et devis, consultez [GUIDE_MODELES_FACTURES_DEVIS.md](docs/guides/GUIDE_MODELES_FACTURES_DEVIS.md).

Pour consulter la stratégie commerciale, les offres envisagées, le plan d'acquisition des 100 premiers clients et la feuille de route d'internationalisation, consultez [PLAN_ENTREPRISE_SAMAFACTURE_PRO.md](docs/guides/PLAN_ENTREPRISE_SAMAFACTURE_PRO.md). Pour exécuter le premier test de marché au Sénégal, utilisez le [guide opérationnel du pilote commercial](docs/guides/PLAN_PILOTE_COMMERCIAL_SENEGAL.md).

## Ce qui est inclus

- **Backend** : Node.js + Express + **MySQL** (`mysql2`), authentification web par cookie HttpOnly et Bearer pour mobile/API, bcrypt, API REST complète.
- **Frontend** : pages HTML/CSS/JS vanilla, responsive, avec menu latéral façon Brisk Invoicing, graphiques (Chart.js).
- **Fonctionnalités** :
  - Inscription / connexion (JWT)
  - Tableau de bord (chiffre d'affaires, factures payées/en attente/en retard, derniers paiements, derniers clients, évolution mensuelle en graphique)
  - Clients (CRUD, montant dû/payé calculé automatiquement)
  - Produits (CRUD, prix HT, TVA, stock)
  - Factures et devis : création avec lignes multiples, calcul automatique (sous-total, TVA, remise, livraison, total)
  - Transformation d'un devis en facture en un clic
  - Documents enrichis : objet, référence de commande, validité du devis, détail de TVA par taux, suivi du payé/reste à payer, conditions et zone « Bon pour accord »
  - Enregistrement manuel des règlements reçus (par exemple Wave, Orange Money, PayDunya, virement ou espèces) avec mise à jour du statut de facture ; cette saisie n'implique pas qu'un checkout automatisé soit intégré pour chaque moyen de règlement
  - Vue facture imprimable → export PDF via l'impression du navigateur (Ctrl/Cmd+P → "Enregistrer en PDF")
  - Dépenses (CRUD) pour suivre les sorties d'argent
  - Rapports : ventes par jour/semaine/mois/année/client/produit, export CSV, résumé comptable (recettes, dépenses, bénéfice net, TVA collectée)
  - Paramètres entreprise : identité, coordonnées légales, banque/RIB, conditions de règlement, logo et personnalisation visuelle ; **19 modèles de facture/devis** partagés entre aperçu, impression et PDF
  - **Base d’internationalisation** : paramètres pays, devise, fuseau IANA, langue préférée et formats de date ; échéances et plusieurs rapports utilisent la date civile de l’entreprise. Périmètre et limites (traduction complète, conversions de devises, fiscalité par pays) : [INTERNATIONALISATION_SCOPE.md](docs/guides/INTERNATIONALISATION_SCOPE.md).
  - Centre d'aide (FAQ), Support technique (formulaire de contact) et Politique de confidentialité
  - Checklist de préparation conformité (à compléter et faire valider) : [CONFORMITE_DONNEES_CHECKLIST.md](docs/guides/CONFORMITE_DONNEES_CHECKLIST.md)
  - Interface responsive : menu latéral escamotable sur mobile/tablette, tableaux et grilles adaptatifs
  - **Fonctionnalités Pro** : dupliquer une facture/devis, envoyer par email au client (avec lien de consultation en ligne sans compte), relance automatique par email pour les factures en attente/retard, QR code de vérification d'authenticité sur chaque document imprimé, signature électronique, factures récurrentes (génération automatique hebdomadaire/mensuelle/annuelle) — les échéances mensuelles/annuelles conservent le jour d'ancrage, et une génération manuelle anticipée ne décale pas la prochaine échéance planifiée.
  - **Email automatique des factures récurrentes (opt-in)** : case à cocher par modèle, désactivée par défaut. Nécessite un SMTP opérationnel et l'adresse email du client ; si l'envoi échoue, la facture demeure créée mais l'email n'est pas remis en file ni retenté automatiquement à ce stade.
  - **Partage WhatsApp manuel** des factures et devis depuis les listes et le détail : message prérempli et lien sécurisé de consultation ; l'utilisateur vérifie puis confirme l'envoi dans WhatsApp

## Installation avec WAMPserver

### 1. Démarrer WAMPserver

Lancez WAMPserver et attendez que l'icône dans la barre des tâches soit **verte** (MySQL et Apache démarrés). Seul le service **MySQL** est nécessaire ici — Apache/PHP ne sont pas utilisés, le serveur Node.js sert lui-même le site.

Par défaut, WAMPserver expose MySQL sur `localhost:3306` avec l'utilisateur `root` et **aucun mot de passe**. Si vous avez changé ces identifiants, adaptez le fichier `.env` (étape 3).

### 2. Installer Node.js

Installez [Node.js 26 LTS](https://nodejs.org/) (ou une version LTS maintenue compatible avec `engines` dans `server/package.json`). WAMPserver ne fournit que MySQL/Apache/PHP ; Node.js s'installe séparément et fait tourner le backend de l'application.

### 3. Configurer et lancer le serveur

```bash
cd server
npm install
copy .env.example .env    (ou "cp .env.example .env" sous Git Bash/Mac/Linux)
npm start
```

Le fichier `.env` contient déjà les valeurs par défaut d'une installation WAMPserver standard :

```
DB_HOST=localhost
DB_PORT=3306
DB_USER=root
DB_PASSWORD=
DB_NAME=samafacture
```

Au démarrage, le serveur :
1. Se connecte à MySQL avec ces identifiants.
2. **Crée automatiquement la base `samafacture`** si elle n'existe pas encore.
3. Crée automatiquement toutes les tables (`users`, `clients`, `produits`, `factures`, `facture_lignes`, `paiements`, `depenses`) si elles n'existent pas.

Vous pouvez vérifier le résultat dans **phpMyAdmin** (accessible depuis le menu WAMPserver → phpMyAdmin, ou `http://localhost/phpmyadmin`) : la base `samafacture` doit apparaître avec ses tables.

Si vous préférez importer le schéma manuellement via phpMyAdmin, le fichier `server/database/schema.sql` peut être importé tel quel (onglet "Importer" de phpMyAdmin, après avoir créé/sélectionné la base `samafacture`).

### 4. Ouvrir l'application

Le serveur démarre sur `http://localhost:4000` et sert à la fois l'API (`/api/...`) et le frontend statique (dossier `public/`). Ouvrez `http://localhost:4000` dans votre navigateur — pas besoin de configurer un VirtualHost Apache, Node.js gère tout lui-même sur son propre port.

Les nouveaux comptes créés par email/mot de passe doivent confirmer leur adresse avant d'accéder aux fonctions métier. Pour tester ce parcours localement, configurez un SMTP de test dans `server/.env` ; sans SMTP, aucun lien ne peut être remis et le compte reste en attente. N'utilisez pas de serveur ni de destinataires réels pour les tests.

### Dépannage

- **`ECONNREFUSED` ou "Impossible de se connecter à MySQL"** → WAMPserver n'est pas démarré, ou l'icône n'est pas encore verte. Attendez quelques secondes après le lancement de WAMPserver.
- **`ER_ACCESS_DENIED_ERROR`** → les identifiants dans `.env` (`DB_USER` / `DB_PASSWORD`) ne correspondent pas à votre configuration MySQL. Vérifiez dans phpMyAdmin ou le fichier `wampmanager` la configuration de votre utilisateur MySQL.
- **Port 3306 déjà utilisé** → un autre service MySQL tourne peut-être en parallèle (ex. XAMPP). Changez `DB_PORT` dans `.env` ou arrêtez l'autre service.
- **Port 4000 déjà utilisé** → changez `PORT` dans `.env` du serveur Node.js.

## Structure du projet

```
SamaFacturePro/
├── server/
│   ├── app.js               → point d'entrée Express (connexion MySQL + démarrage)
│   ├── config/db.js         → pool de connexions MySQL + création auto de la base/schéma
│   ├── middleware/auth.js   → vérification JWT
│   ├── routes/               → auth, clients, produits, factures, dashboard, depenses, rapports
│   └── database/schema.sql   → schéma MySQL complet (users, clients, produits, factures, lignes, paiements, depenses)
└── public/
    ├── login.html / register.html
    ├── dashboard.html
    ├── clients.html / produits.html
    ├── factures.html / devis.html / nouvelle-facture.html / facture-detail.html
    ├── depenses.html / rapports.html
    ├── parametres.html
    ├── aide.html / support.html / confidentialite.html / conditions.html
    ├── css/style.css
    └── js/ (api.js, sidebar.js)
```

## Déploiement en ligne (au-delà de WAMPserver local)

Pour héberger l'application en dehors de votre machine :
1. Utilisez un hébergeur MySQL managé (ex. PlanetScale, Railway, un VPS avec MySQL).
2. Renseignez ses identifiants dans `.env` (`DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`).
3. Déployez le dossier `server/` (qui sert aussi `public/`) sur Render, Railway ou un VPS classique.

### Avec Docker (VPS / serveur dédié)

Pour un hébergement auto-géré avec Docker plutôt qu'une plateforme comme Render/Railway :

```bash
cp server/.env.example server/.env   # renseignez toutes les variables avant le démarrage
# Générez JWT_SECRET avec `openssl rand -hex 48` et DATA_ENCRYPTION_KEY avec `openssl rand -hex 32`.
# En production, le serveur refuse de démarrer avec le JWT_SECRET de démonstration.
docker compose --env-file server/.env config --quiet
docker compose --env-file server/.env up -d --build
docker compose --env-file server/.env ps
docker compose --env-file server/.env logs -f app
```

`docker-compose.yml` démarre l'API, le worker PDF, MySQL, Redis et le proxy HTTP local. L'image applicative utilise `node:26-bookworm-slim` avec Chromium système pour les PDF. MySQL et Redis restent dans le réseau Docker privé ; MySQL n'est pas publié sur Internet. Pour la configuration complète de production avec HTTPS, consultez [DOCKER_DEPLOIEMENT.md](docs/guides/DOCKER_DEPLOIEMENT.md).

Le conteneur applicatif inclut :
- une vérification de disponibilité Docker (`HEALTHCHECK`) sur `/api/ready`, qui contrôle MySQL et Redis lorsqu'il est configuré (`/api/health` vérifie seulement que le processus HTTP répond) ;
- `dumb-init` comme processus n°1, pour que l'arrêt propre déjà implémenté dans `app.js` (fin des requêtes en cours, fermeture du pool MySQL) se déclenche réellement à l'arrêt du conteneur ;
- un utilisateur système non-root.

**TLS / reverse proxy** : le déploiement public recommandé utilise `docker-compose.production.yml` et `deploy/Caddyfile.production`. Caddy obtient et renouvelle les certificats TLS automatiquement. Avant démarrage, faites pointer le DNS du domaine vers le VPS et ouvrez les ports TCP 80/443 et UDP 443. Le serveur refuse de démarrer en mode production si `APP_URL` ou `ALLOWED_ORIGINS` n'utilise pas l'origine HTTPS publique attendue. Voir [DOCKER_DEPLOIEMENT.md](docs/guides/DOCKER_DEPLOIEMENT.md).

**Préproduction** : `docker-compose.staging.yml` et `.env.staging.example` démarrent la même image avec un domaine séparé, MailHog pour capturer les emails et des clés de paiement neutralisées. Les procédures de release, de remise à zéro du staging et de gestion d'incident sont dans [RUNBOOK_RELEASE.md](docs/guides/RUNBOOK_RELEASE.md) et [RUNBOOK_INCIDENT.md](docs/guides/RUNBOOK_INCIDENT.md).

**CORS en production** : définissez `ALLOWED_ORIGINS` dans `server/.env` si des clients
cross-origin doivent être autorisés (ex. `https://votredomaine.com`). En production, si la
variable est absente, les requêtes cross-origin sont refusées par défaut ; les requêtes
same-origin servies par l'application continuent de fonctionner.

### Tests et validation

Les tests se lancent depuis `server/` avec `npm test`. Ils nécessitent une base
MySQL de test dédiée (par défaut `samafacture_test`) et ne doivent jamais pointer vers la
base de production. Le workflow `.github/workflows/test.yml` exécute automatiquement cette
suite sur les pull requests vers `main` et les pushs sur `main`, avec un service MySQL 8.0
isolé. Il inclut les tests d'authentification, de facturation, de concurrence/idempotence,
d'isolation multi-entreprises et de permissions, de génération PDF, ainsi que les tests
autonomes de sécurité des webhooks. Le résultat réel (succès ou échec) est consultable
dans l'onglet **Actions** de GitHub après l'exécution du workflow.

Un contrôle HTTP non destructif de l'instance de staging peut être lancé avec
`SAMAFACTURE_BASE_URL=https://staging.votre-domaine.tld npm run smoke:staging`
depuis le dossier `server/`. Il vérifie la liveness, la readiness MySQL/Redis, la page
d'accueil et le refus d'une route API sans jeton. Pour les contrôles métier, la recette
détaillée est documentée dans [RECETTE_PREPRODUCTION.md](docs/guides/RECETTE_PREPRODUCTION.md).

La CI et le smoke test ne remplacent pas la recette de staging : il faut encore vérifier
les parcours complets dans un navigateur, les emails réels de test, les webhooks vers des
destinations de test contrôlées, ainsi que la sauvegarde et sa restauration dans une base
distincte.

**État de préparation (21 décembre 2026)** : la version fusionnée par la PR #466 est
considérée comme viable pour une **préproduction avec réserves**, pas pour une ouverture
commerciale. Le registre [RISK_REGISTER.md](docs/guides/RISK_REGISTER.md) fait foi : P0-3 (copie hors
site et restauration depuis le bucket) reste ouvert, et la recette complète exige Redis,
Docker, un SMTP de test et des clés prestataires sandbox. Les résultats de tests obtenus
sur un poste local ne remplacent ni la CI ni la recette de staging.

## Sécurité et fiabilité

La configuration des règles de protection de `main` et des contrôles requis avant fusion est documentée dans [GITHUB_MAIN_PROTECTION_RUNBOOK.md](docs/guides/GITHUB_MAIN_PROTECTION_RUNBOOK.md) ; elle doit être activée et vérifiée par un administrateur du dépôt.

Les points suivants ont été audités et corrigés :
- **Protection XSS** : toutes les données saisies par les utilisateurs (noms, notes, commentaires...) sont échappées avant affichage.
- **Clé JWT** : générée automatiquement et sauvegardée dans `.env` en développement ; en production, un `JWT_SECRET` explicite d'au moins 32 caractères est obligatoire et le serveur refuse de démarrer avec la valeur de démonstration.
- **Anti brute-force** : les tentatives de connexion et de création de compte sont limitées par adresse IP.
- **Numérotation des factures** : incrément atomique via une table de compteurs dédiée, sans risque de doublon même en cas de requêtes simultanées.
- **Validation serveur** : les montants, quantités et taux de TVA négatifs ou aberrants sont rejetés/corrigés côté serveur, pas seulement côté formulaire.
- **Anti double-soumission** : les boutons se désactivent pendant l'enregistrement pour éviter les doublons créés par un double-clic.

## ⚠️ Sauvegarde de la base de données — à lire absolument

**C'est le point le plus important pour une utilisation réelle.** Sans sauvegarde, une panne de disque ou une base corrompue efface définitivement toutes vos factures, clients et paiements.

### Ce qui est automatique dès l'installation

Une sauvegarde complète se déclenche chaque nuit à 2h (heure réglable). En production, le dump est compressé puis chiffré en AES-256-GCM (`.sql.gz.enc`) avant d'être enregistré dans le volume de sauvegarde. La date n'est enregistrée qu'après réussite de `mysqldump` et vérification du fichier ; un échec peut donc être retenté au prochain contrôle. Les sauvegardes plus anciennes que la durée de rétention sont supprimées.

Réglages disponibles dans `.env` (tous facultatifs, voir `.env.example`) :
```
BACKUP_ENABLED=true          # false pour désactiver complètement
BACKUP_HOUR=2                # heure de déclenchement (0-23)
BACKUP_RETENTION_DAYS=14     # nombre de jours conservés (valeur invalide/non positive : 14 jours)
BACKUP_DIR=./backups         # dossier de destination
BACKUP_ENCRYPTION_KEY=       # production : `openssl rand -hex 32`, à conserver hors du VPS
MYSQLDUMP_PATH=mysqldump     # chemin complet si mysqldump n'est pas dans le PATH système
```

**Trouver le chemin de `mysqldump.exe` sous WAMPserver** : il se trouve dans un dossier du type `C:\wamp64\bin\mysql\mysql8.0.xx\bin\mysqldump.exe` (le numéro de version varie). Copiez ce chemin complet dans `MYSQLDUMP_PATH`.

### Vérifier que ça fonctionne

Lancez une sauvegarde immédiate pour tester votre configuration, sans attendre 2h du matin :
```bash
cd server
npm run backup
```
En développement, le fichier est `.sql.gz`. En production, il doit se terminer par `.sql.gz.enc` et la clé `BACKUP_ENCRYPTION_KEY` doit être configurée. Une sauvegarde manuelle qui échoue renvoie un code de sortie non nul.

Sur MySQL 8, le dump utilise `--no-tablespaces` pour éviter d'exiger le privilège global `PROCESS`. L'application ne déclare actuellement aucune procédure ni fonction SQL ; `--routines` est donc volontairement omis, car il demanderait un privilège global `SELECT`. Le compte de l'application doit disposer des droits nécessaires uniquement sur sa base (notamment `SELECT`, `SHOW VIEW`, `TRIGGER` et `EVENT`), jamais de droits globaux pour le seul besoin des sauvegardes. Si des routines stockées sont ajoutées au schéma à l'avenir, la stratégie devra être réévaluée avec un compte de sauvegarde distinct et strictement contrôlé.

### Restaurer une sauvegarde

Restaurez dans une base cible vide, après avoir remis la même `BACKUP_ENCRYPTION_KEY` que celle utilisée lors de la sauvegarde :
```bash
cd server
npm run restore -- ./backups/nom-de-sauvegarde.sql.gz.enc
```
La commande vérifie le tag d'authentification AES-GCM, puis décompresse et valide toute l'archive gzip avant d'envoyer la moindre instruction SQL à MySQL. Elle contrôle également que la base cible ne contient aucun objet SQL (tables, vues, procédures, fonctions, événements ou déclencheurs) ; si elle n'est pas vide, la restauration est bloquée pour éviter d'écraser des données par accident. Une ancienne sauvegarde non chiffrée `.sql.gz` peut également être restaurée, et son intégrité gzip est vérifiée avant import.

Pour remplacer volontairement une base déjà utilisée, activez explicitement le mode dangereux après avoir vérifié le nom de la base et conservé une sauvegarde séparée :
```bash
RESTORE_ALLOW_NON_EMPTY=true npm run restore -- ./backups/nom-de-sauvegarde.sql.gz.enc
```
Ne perdez jamais la clé : les archives chiffrées deviennent irrécupérables sans elle.
### ⚠️ Ce que l'automatisation ne fait PAS

Les sauvegardes automatiques restent **sur le même disque dur** que la base de données elle-même. En cas de panne matérielle, de vol de l'ordinateur, ou d'incendie, elles seraient perdues en même temps que tout le reste. **Copiez régulièrement le dossier `server/backups/` hors de cette machine** :
- le plus simple : synchronisez `server/backups/` avec Google Drive, Dropbox ou OneDrive (installez leur application de synchronisation de dossier)
- ou copiez-le manuellement sur une clé USB / disque externe une fois par semaine
- pour une vraie mise en production, un stockage cloud (S3, Backblaze...) avec une tâche planifiée est recommandé

Une sauvegarde qui reste uniquement sur le serveur qui peut tomber en panne n'est qu'une protection partielle.

Pour organiser une copie chiffrée vers un stockage indépendant et tester une restauration hors serveur, consultez [BACKUP_OFFSITE_RUNBOOK.md](docs/guides/BACKUP_OFFSITE_RUNBOOK.md). Cette copie distante n'est pas activée automatiquement par défaut.

## Tests automatisés

Des tests couvrent l'authentification, les factures (calcul de la TVA, remises, validation des montants, numérotation concurrente, paiements et idempotence) l'isolation multi-entreprises (espaces, membres, rôles lecture seule et références croisées), la génération PDF (signature `%PDF-`, téléchargement binaire) et la sécurité des webhooks (plages IP non publiques, résolution DNS, protection contre le DNS rebinding et chiffrement des secrets).

### Lancer les tests

Les tests utilisent une base de données MySQL séparée (`samafacture_test` par défaut), créée et initialisée automatiquement — aucune préparation manuelle nécessaire, juste WAMPserver démarré.

```bash
cd server
npm install
npm test
```

Pour utiliser un nom de base différent :
```bash
TEST_DB_NAME=ma_base_de_test npm test
```

### Où les ajouter

Les tests se trouvent dans `server/tests/`. Chaque nouveau fichier `*.test.js` y est automatiquement détecté (`node --test tests/`, le testeur intégré à Node.js — aucune dépendance supplémentaire à part `supertest` pour simuler des requêtes HTTP). `tests/setup.js` fournit les outils communs (email de test unique, nettoyage automatique des données créées).

**Recommandation** : avant chaque mise à jour importante du code de facturation ou d'authentification, lancez `npm test` — c'est exactement le genre de vérification qui aurait détecté immédiatement le bug `consulter.html` évoqué plus haut.

## Suivi des erreurs en production (Sentry)

Par défaut, les erreurs serveur sont seulement journalisées dans la console — si personne ne regarde les logs, une panne chez un client réel peut passer inaperçue. En connectant [Sentry](https://sentry.io) (gratuit jusqu'à 5 000 erreurs/mois), vous recevez une alerte automatique par email dès qu'une erreur survient, avec la pile d'appels complète pour la déboguer rapidement.

1. Créez un compte gratuit sur [sentry.io](https://sentry.io), puis un projet de type "Node.js"
2. Copiez l'URL "DSN" fournie
3. Renseignez-la dans `server/.env` :
   ```
   SENTRY_DSN=https://xxxxxxxx@xxxxx.ingest.sentry.io/xxxxxxx
   ```
4. Relancez le serveur — le message `🛰️ Suivi des erreurs Sentry activé.` doit apparaître au démarrage

Sans cette configuration, tout continue de fonctionner normalement (comportement actuel, aucun changement).

## Performance et montée en charge

- **Mode cluster** (`npm run start:cluster`) : lance un processus par cœur CPU, avec redémarrage automatique en cas de plantage d'un worker.
- **Compression gzip/brotli** des réponses HTTP.
- **Requêtes SQL parallélisées** partout où c'est possible (tableau de bord, rapports, détail de facture) au lieu de s'exécuter une par une.
- **Pool de connexions MySQL** réglable via `DB_POOL_SIZE` (20 par défaut).
- **Limitation de requêtes générale** (300/minute/IP en plus des limites spécifiques sur l'authentification) pour absorber un pic de trafic sans tomber.
- **Mise en cache des fichiers statiques** (1 jour) en production (`NODE_ENV=production`).
- **Arrêt propre** : les requêtes en cours se terminent avant l'arrêt du serveur, le pool MySQL est fermé proprement.

**Limite honnête** : ces optimisations permettent à un seul serveur d'absorber un trafic bien plus élevé qu'une configuration par défaut, mais "des milliers d'utilisateurs simultanés" en continu nécessite en pratique plusieurs serveurs derrière un répartiteur de charge et une base de données dédiée (pas WAMPserver en local). Le code est prêt pour cette évolution (aucune donnée en mémoire locale au processus, tout passe par MySQL et des jetons JWT sans session serveur), mais l'infrastructure elle-même (plusieurs machines) doit être mise en place séparément le moment venu.

## Génération de PDF (téléchargement et pièce jointe email)

La facture "imprimable" (`facture-detail.html`) peut être exportée en vrai fichier PDF de deux façons :
- **Téléchargement direct** — bouton "⬇️ Télécharger le PDF" sur la page de détail (`GET /api/factures/:id/pdf`).
- **Pièce jointe email** — les emails envoyés via "Envoyer" et "Relancer" y joignent automatiquement le PDF (en plus du lien de consultation en ligne déjà présent). Si la génération du PDF échoue pour une raison quelconque, l'email part quand même sans pièce jointe plutôt que d'échouer entièrement.

**Fonctionnement technique** : un navigateur headless (Puppeteer) charge la vraie page `facture-detail.html` (avec un jeton temporaire de 2 minutes injecté directement, sans passer par une route publique) puis l'imprime en PDF — exactement le même rendu que ce que l'utilisateur voit à l'écran (logo, QR code, signature, les 6 modèles), sans dupliquer ce rendu dans une deuxième librairie PDF.

**Ce que ça implique en pratique** :
- Puppeteer installe son propre Chromium (~300 Mo) au premier `npm install` — normal, ce n'est pas une erreur.
- Chaque génération de PDF est nettement plus coûteuse en mémoire/CPU qu'un appel API classique. Un seul navigateur est réutilisé (pas relancé à chaque demande), et un maximum de 3 générations simultanées est appliqué pour éviter qu'un pic de demandes ne sature le serveur — au-delà, les demandes suivantes attendent leur tour au lieu d'échouer.
- Sur un hébergement Linux très limité en ressources (petit mutualisé), cette fonctionnalité peut nécessiter un plan supérieur ou un service séparé dédié à la génération de PDF. Sur Windows (WAMPserver local, développement) et sur la plupart des VPS/hébergements dédiés, elle fonctionne sans configuration supplémentaire.
- `APP_URL` doit être correctement renseigné dans `.env` (voir plus haut) : c'est l'adresse que Puppeteer utilise pour charger la page à imprimer.

**File de tâches asynchrones** : les nouvelles demandes sont traitées par Redis Streams avec consumer group, acquittement après état terminal (`XACK`) et reprise des tâches pending (`XAUTOCLAIM`). Les anciennes tâches encore présentes dans la liste Redis sont migrées au démarrage du worker. La livraison est au moins une fois : voir [PDF_QUEUE_OPERATIONS.md](docs/guides/PDF_QUEUE_OPERATIONS.md) pour le délai de visibilité, les tentatives, la persistance Redis et la recette de reprise.

Les PDF temporaires des tâches sont purgés automatiquement par le worker après une rétention configurable (25 heures par défaut), sans toucher aux fichiers étrangers au format UUID attendu. Les métadonnées de job expirent séparément selon `PDF_JOB_TTL_SECONDS`.

## Notifications en temps réel (Socket.io)

L'application pousse des notifications instantanées au navigateur, sans rechargement de page ni sondage répété du serveur : facture marquée payée, nouveau client ajouté, quota du plan Gratuit atteint. Elles apparaissent sous forme de petites notifications ("toast") en bas de l'écran, sur tous les onglets/appareils connectés au même compte.

**Isolation stricte par compte** : chaque connexion est authentifiée avec le même jeton JWT que l'API, et ne peut jamais recevoir les notifications d'un autre utilisateur.

**Mode cluster** (`npm run start:cluster`) : Socket.io ne fonctionne pas correctement en mode cluster sans configuration particulière (une notification émise par un worker n'atteint pas forcément un client connecté à un autre worker). Ce projet utilise les paquets officiels `@socket.io/sticky` et `@socket.io/cluster-adapter` pour résoudre ça nativement, sans dépendance supplémentaire (pas de Redis à installer). Aucune configuration additionnelle n'est nécessaire — que vous lanciez `npm start` ou `npm run start:cluster`, ça fonctionne.

**Limite connue** : si c'est vous-même qui venez de déclencher l'action (ex : vous venez d'enregistrer un paiement), la page affiche déjà sa propre confirmation, et la notification temps réel peut s'ajouter en double sur ce même onglet. Pas gênant en pratique, mais à garder en tête.

## Référencement (SEO)

- La page d'accueil (`index.html`) est une vraie page publique avec balises meta (description, Open Graph, Twitter Card, URL canonique) — les visiteurs déjà connectés sont redirigés vers leur tableau de bord, les autres (et les moteurs de recherche) voient la page normalement.
- `robots.txt` et `sitemap.xml` générés automatiquement à partir de `APP_URL`, qui autorisent l'indexation des pages publiques (accueil, connexion, inscription, aide, support, confidentialité, conditions) et bloquent celles qui nécessitent une connexion.
- Les pages légales (confidentialité, conditions) et d'aide sont accessibles sans compte, avec leurs propres balises meta.

**Pour être bien référencé**, pensez à renseigner `APP_URL` avec votre vrai nom de domaine une fois en ligne (pas `localhost`), et à soumettre `sitemap.xml` à [Google Search Console](https://search.google.com/search-console).

## Souscriptions aux plans (en préparation)

Les formules payantes Starter, Pro et Entreprise sont prévues **au mois**. Le renouvellement automatique sera facultatif, présenté séparément et désactivé par défaut ; il ne pourra être activé qu'après consentement explicite du client et validation du mandat par le prestataire. Cette cible produit n'est pas encore disponible : **aucune souscription mensuelle, aucun mandat récurrent et aucun débit automatique ne sont activés**.

### État réel de l'application

- `GET /api/abonnement/moyens-disponibles` renvoie actuellement `wave: false`, `paydunya: false`, `tarifs: {}` et `facturation.disponible: false`.
- `POST /api/abonnement/payer` refuse les demandes de souscription payante avec HTTP `503` et le code `PAIEMENT_RECURRENT_NON_CONFIGURE`. Il ne crée pas de paiement ponctuel de remplacement.
- `PUT /api/auth/plan` n'autorise que le plan Gratuit ; toute demande directe d'un plan Starter, Pro ou Entreprise renvoie HTTP `403` (`PAIEMENT_REQUIS`).
- La page Abonnement laisse les formules payantes en préparation et n'ouvre aucun checkout.
- Le champ `renouvellement_automatique: true` retourné dans l'objet de facturation décrit la cible mensuelle souhaitée ; il ne prouve ni l'existence d'un mandat ni l'activation d'un débit.
- Aucun tarif mensuel n'est actuellement publié par l'API. Les anciens montants associés aux paiements ponctuels ne doivent pas être présentés comme des prix mensuels approuvés.

### Pourquoi les clés de paiement existantes ne suffisent pas

Les fonctions fournisseurs actuellement présentes sont des parcours de transaction ponctuelle :
- [Wave Checkout API](https://docs.wave.com/checkout) crée et suit une session de checkout individuelle.
- [PayDunya HTTP/JSON](https://developers.paydunya.com/doc/FR/http_json) crée une facture de paiement avec un token permettant de vérifier cette transaction.

Ces parcours ne sont pas utilisés comme mandat de débit récurrent. Renseigner `WAVE_API_KEY`, `WAVE_SIGNING_SECRET` ou les clés PayDunya dans `.env` ne rend donc pas les abonnements mensuels disponibles et ne doit pas être considéré comme une autorisation de renouvellement automatique. Ne réactivez pas les boutons et ne remplacez pas le blocage HTTP 503 par un checkout ponctuel.

PayDunya présente aussi [Collect](https://paydunya.com/collect) comme une solution de collecte de paiements récurrents ou de masse. Son guide d'entreprise indique qu'une collecte peut avoir une fréquence et des dates définies ; les payeurs reçoivent un SMS avec un lien pour effectuer le paiement. Cela peut automatiser l'envoi des demandes mensuelles, mais le parcours documenté demande toujours une action du payeur. Il ne prouve pas qu'une API tierce permette de créer un mandat réutilisable ou de débiter automatiquement chaque client tous les mois. Une demande de paiement envoyée automatiquement ne signifie pas que le client est prélevé automatiquement. Pour vérifier une éventuelle API Collect ou un mandat récurrent, le guide PayDunya mentionne le WhatsApp d'assistance intégration **+221 77 190 26 41**. Tant que la nature du débit, l'autorisation du compte marchand et le consentement révocable ne sont pas confirmés par écrit, le blocage HTTP 503 reste obligatoire.

Les paiements reçus manuellement pour une facture (espèces, virement, paiement mobile ou carte) restent des écritures de suivi comptable ; ils ne constituent pas une souscription SaaS ni un mandat de prélèvement.

### Conditions avant activation

Avant toute mise en service, il faut obtenir une confirmation écrite du fournisseur pour le compte marchand concerné, intégrer le parcours de mandat récurrent autorisé, recueillir et conserver le consentement explicite et révocable du client, puis tester les renouvellements, échecs, notifications, résiliations, remboursements et rapprochements. Les décisions et critères de sortie sont suivis dans [ABONNEMENTS_RECURRENTES_DECISIONS.md](docs/guides/ABONNEMENTS_RECURRENTES_DECISIONS.md).

**En développement local, aucun débit réel ne doit être lancé.** Tant que ces contrôles ne sont pas terminés, la page et l'API doivent continuer à annoncer « en préparation » et à bloquer la souscription.
  
## Authentification : Google et mot de passe oublié

### Connexion avec Google (facultatif)

Le bouton "Se connecter avec Google" n'apparaît que si vous configurez un identifiant OAuth :
1. Allez sur [console.cloud.google.com/apis/credentials](https://console.cloud.google.com/apis/credentials)
2. Créez un identifiant OAuth 2.0 de type "Application Web"
3. Ajoutez `http://localhost:4000` (ou votre domaine) dans "Origines JavaScript autorisées"
4. Copiez l'identifiant client dans `server/.env` :
   ```
   GOOGLE_CLIENT_ID=votre-identifiant.apps.googleusercontent.com
   ```

Sans cette configuration, le bouton reste simplement masqué — la connexion classique (email/mot de passe) continue de fonctionner normalement.

### Mot de passe oublié

Le parcours répond toujours avec un message générique pour ne pas révéler si une adresse est enregistrée. Sans SMTP, aucun email ne part et aucun lien/token sensible n'est affiché dans les journaux. Pour un envoi réel, renseignez dans `server/.env` :
```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=votre-adresse@gmail.com
SMTP_PASSWORD=un-mot-de-passe-d-application-google
```
(Avec Gmail, il faut un ["mot de passe d'application"](https://myaccount.google.com/apppasswords), pas votre mot de passe habituel.)

## Feuille de route (non inclus dans cette version)

- Extension des moyens de paiement internationaux (Stripe, PayPal et autres prestataires), après validation des parcours réellement autorisés ; aucune intégration d'abonnement récurrent Wave ou PayDunya n'est actuellement activée.
- Application mobile native (React Native / Flutter) avec scan QR/code-barres et mode hors ligne.
- Génération de facture par IA à partir d'un texte libre.
- Signature électronique interactive (dessin/upload de signature).
- Authentification à deux facteurs (2FA), chiffrement AES avancé.
- Multi-utilisateurs avec rôles et permissions personnalisées par entreprise.
- Espace administrateur SaaS (gestion des abonnements, statistiques globales, support).
- Envoi automatique par WhatsApp Business et notifications SMS (le partage WhatsApp manuel via un message `wa.me` prérempli est déjà disponible dans les listes Factures/Devis et le détail ; l'envoi reste confirmé par l'utilisateur dans WhatsApp).
- Comptabilité avancée (journal, balance détaillée) — l'export Excel et le résumé comptable (recettes/dépenses/bénéfice/TVA) sont déjà disponibles dans Rapports.
- Marketing site complet (tarifs, blog...) — la page d'accueil existe déjà (`index.html`).

Cette base est volontairement pensée pour être étendue module par module plutôt que livrée comme une coquille vide : chaque fonctionnalité listée ci-dessus peut s'ajouter en suivant les patterns déjà en place (une route Express + une page HTML).

## Déploiement scalable

Pour une charge importante, utiliser `docker-compose.yml` avec Redis et Nginx, puis plusieurs réplicas API :

```bash
docker compose --env-file server/.env up -d --build
docker compose --env-file server/.env up -d --scale app=3
```

Configurer au minimum `REDIS_URL=redis://redis:6379`, `TRUST_PROXY=1`, `WEB_CONCURRENCY` et `DB_POOL_SIZE` selon les ressources du serveur. Le rate-limit et Socket.IO utilisent Redis en mode multi-conteneurs. Voir `deploy/nginx.scalable.conf.example` et `docs/guides/LOAD_TEST_10000.md`.

**Important :** plusieurs milliers d'utilisateurs simultanés nécessitent un test de charge réel sur l'infrastructure cible. La présence d'une architecture horizontale ne constitue pas à elle seule une garantie de 10 000 VU.