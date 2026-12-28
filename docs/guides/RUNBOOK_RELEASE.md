# Runbook de release — Sunupilot

**Objectif :** déployer une version sans perte de données, avec un retour arrière possible à chaque étape.

## 1. Préflight (J-1)

- [ ] La CI est verte sur le SHA à déployer (`Tests Node.js et MySQL`, `Gitleaks`, `ESLint`).
- [ ] La PR a été relue et le rollback est décrit.
- [ ] Les migrations sont **additives** (pas de `DROP`/`RENAME` dans la même release que le code).
- [ ] `cd server && npm audit --omit=dev` ne signale aucune vulnérabilité haute ou critique.
- [ ] Le staging a reçu la même image et le même schéma.
- [ ] Le smoke test staging est passé : `cd server && SAMAFACTURE_BASE_URL=https://staging…:8443 ALLOW_HTTP_STAGING=false npm run smoke:staging`.
- [ ] La sauvegarde de production de la veille est présente et lisible.
- [ ] Personne ne déploie un vendredi, un jour férié ou la veille d'un congé.

## 2. Sauvegarde avant migration

```bash
cd server
npm run backup
ls -lh backups/            # vérifier la taille et la date
```

Copier l'archive chiffrée hors site (voir `BACKUP_OFFSITE_RUNBOOK.md`) avant de continuer.
Si la sauvegarde échoue : **arrêt du déploiement**.

## 3. Déploiement

```bash
git fetch origin
git checkout <sha-validé>
docker compose --env-file .env \
  -f docker-compose.yml -f docker-compose.production.yml \
  up -d --build
```

Surveiller :

```bash
docker compose ps
docker compose logs -f --tail=200 app
curl -fsS https://<domaine>/api/health
curl -fsS https://<domaine>/api/ready
```

Le conteneur `app` doit être `healthy`, MySQL et Redis `up`, et `/api/ready` renvoyer `status=ready`.

## 4. Canari

1. Ouvrir 10 % du trafic (ou un sous-ensemble d'utilisateurs/testeurs) pendant 30 minutes.
2. Surveiller : taux de 5xx, échecs de connexion, latence P95, files PDF/email, erreurs Sentry.
3. Si tout est stable : 50 % pendant 30 minutes, puis 100 %.
4. Surveiller 48 heures avant de considérer la release terminée.

## 5. Vérifications fonctionnelles (5 minutes)

- [ ] Inscription email : session métier refusée avant confirmation, lien unique utilisable une fois, renvoi générique et connexion après confirmation ; comptes historiques et Google vérifiés restent accessibles.
- [ ] Connexion web cookie HttpOnly et Bearer natif/API après confirmation.
- [ ] Déconnexion puis reconnexion.
- [ ] Création d'une facture, calcul TVA, téléchargement PDF.
- [ ] Consultation publique d'une facture.
- [ ] Invitation d'équipe (si le module est activé).
- [ ] Mobile 320 px, thème clair/sombre, modale tactile.
- [ ] `/api/health` et `/api/ready`.

## 6. Rollback

### Rollback applicatif (le plus courant)

```bash
git fetch origin
git checkout <sha-précédent-validé>
docker compose --env-file .env \
  -f docker-compose.yml -f docker-compose.production.yml \
  up -d --build
```

Si les images sont publiées dans un registre, redéployer explicitement le tag précédent plutôt que de reconstruire.

### Rollback base de données

- Les migrations étant additives, l'ancienne version doit continuer à fonctionner sans suppression de colonne.
- **Politique email v34 :** les colonnes d'exigence de confirmation sont additives et restent en place lors d'un rollback. Ne pas remettre en service un binaire antérieur qui ignore cette barrière tant que des comptes nouvellement inscrits sont en attente ; suspendre les nouvelles inscriptions ou déployer un correctif de retour compatible avant de rétablir le trafic. Ne pas modifier les lignes utilisateurs pour contourner la vérification.
- Si une migration doit être annulée : restaurer la sauvegarde pré-déploiement dans une base **séparée**, vérifier les données, puis basculer.
- Ne jamais restaurer directement sur la base de production sans avoir arrêté l'application.

### Rollback service worker

Si un déploiement front laisse des navigateurs bloqués sur un ancien cache :

1. Déployer un `sw.js` qui supprime tous les caches et se désinscrit.
2. Bumper `CACHE_NAME` dans `public/sw.js`.
3. Demander aux utilisateurs concernés d'ouvrir un onglet privé ou de vider les données du site.

## 7. Après la release

- [ ] Archiver le SHA déployé, l'heure et les résultats du canari.
- [ ] Mettre à jour `CHANGELOG.md` (à créer) ou les notes de version.
- [ ] Vérifier que la sauvegarde post-déploiement existe.
- [ ] Créer un ticket pour chaque anomalie observée.

## 8. Incident

1. **Constater** : quel endpoint, quel taux d'erreur, depuis quand ?
2. **Contenir** : désactiver le flag concerné, retirer un worker, bloquer une route.
3. **Informer** : message interne, puis page de statut si l'impact dépasse 15 minutes.
4. **Restaurer** : rollback applicatif ou restauration de sauvegarde.
5. **Apprendre** : post-mortem sans blâme sous 5 jours ouvrés, avec action corrective datée.

Les scénarios détaillés (MySQL, Redis, PDF, emails, paiements, sécurité, cache) sont dans `RUNBOOK_INCIDENT.md`.

## 9. Staging — arrêt/redémarrage sans suppression de données

Le staging utilise un projet Docker et des volumes distincts de la production. Le point d’entrée HTTPS est publié sur `STAGING_HTTPS_PORT` (8443 par défaut), pas sur les ports 80/443 réservés à la production. Le certificat est émis par l’autorité locale Caddy : les testeurs doivent faire confiance au certificat racine public avant d’ouvrir le site.

**Règle de conservation :** ne jamais utiliser `down -v`, `docker volume rm` ou une commande de prune pour cette stack. L’arrêt des conteneurs ne doit pas supprimer les volumes MySQL, Redis, PDF, sauvegardes ou Caddy.

```bash
# 1. Préserver les volumes : down sans -v ne supprime pas les données nommées.
docker compose --env-file .env.staging -p samafacture_staging \
  -f docker-compose.yml -f docker-compose.staging.yml down

# 2. Reconstruire et démarrer la préproduction, avec son port HTTPS dédié.
docker compose --env-file .env.staging -p samafacture_staging \
  -f docker-compose.yml -f docker-compose.staging.yml up -d --build

# 3. Exporter uniquement le certificat racine PUBLIC de l'autorité Caddy locale.
docker compose --env-file .env.staging -p samafacture_staging \
  -f docker-compose.yml -f docker-compose.staging.yml \
  exec -T caddy cat /data/caddy/pki/authorities/local/root.crt > caddy-staging-root.crt
openssl x509 -in caddy-staging-root.crt -noout -fingerprint -sha256 -subject

# 4. Après avoir installé le certificat racine dans le magasin de confiance du poste testeur,
#    restaurer, si nécessaire, un dump anonymisé dans la base staging (sans supprimer les volumes).
docker compose --env-file .env.staging -p samafacture_staging \
  -f docker-compose.yml -f docker-compose.staging.yml \
  exec -T mysql sh -c 'exec mysql -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE"' \
  < dump-anonymise.sql

# 5. Vérifier le domaine et le port HTTPS dédiés.
cd server
SAMAFACTURE_BASE_URL=https://<staging>:8443 ALLOW_HTTP_STAGING=false npm run smoke:staging
```

- Ouvrir uniquement le port TCP 8443 (ou la valeur de `STAGING_HTTPS_PORT`) dans le pare-feu ; ne pas modifier les ports 80/443 de production.
- Installer `caddy-staging-root.crt` dans le magasin de confiance des seuls postes de test. Ne jamais exporter ni partager la clé privée de l'autorité Caddy.
- MailHog : `http://127.0.0.1:8025` (aucun email réel ne sort).
- Vérifier que `server/.env` ne contient aucun secret de production ; le compose neutralise les clés sensibles, mais la prudence reste de mise.
- Après un redémarrage, recréer le compte de recette uniquement si nécessaire et vérifier la connexion, une facture et un PDF.
- Les volumes sont conservés même si les conteneurs staging sont arrêtés ou recréés. Pour une base de test vierge, créer un jeu de volumes distinct, sans effacer le jeu existant.

## 10. Contacts

| Rôle | Nom | Téléphone | Responsabilité |
|---|---|---|---|
| Release manager | _à compléter_ | | Déclenche et annule le déploiement |
| Base de données | _à compléter_ | | Sauvegarde, restauration, migrations |
| Sécurité | _à compléter_ | | Incident, rotation de secrets |
| Juridique / DPO | _à compléter_ | | Données personnelles, notification |
