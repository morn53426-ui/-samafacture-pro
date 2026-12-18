# Runbook incident — Sunupilot

**Objectif :** réduire le temps de rétablissement sans improviser, et garder une trace exploitable.

## 1. Gravité

| Niveau | Définition | Exemple | Délai de prise en charge |
|---|---|---|---|
| SEV1 | Service indisponible ou données menacées | API down, corruption, fuite de données | Immédiat, astreinte |
| SEV2 | Fonction majeure dégradée | Connexion impossible, PDF bloqués, paiements en échec | 30 minutes |
| SEV3 | Fonction secondaire dégradée | Emails en retard, analytics, exports | 4 heures ouvrées |
| SEV4 | Anomalie sans impact utilisateur | Alerte de capacité, erreur isolée | Prochain jour ouvré |

## 2. Les cinq premières minutes

1. **Constater** : noter l'heure, l'endpoint, le taux d'erreur, le nombre d'utilisateurs touchés.
2. **Protéger** : si la cause est un déploiement, préparer le rollback ; si c'est une fuite, révoquer les secrets concernés.
3. **Contenir** : couper la fonctionnalité en cause plutôt que tout le service si possible.
4. **Informer** : message interne court (quoi, depuis quand, impact, prochaine mise à jour).
5. **Journaliser** : ouvrir un ticket incident avec les commandes exécutées et leurs résultats.

> Ne jamais redémarrer « pour voir » sans avoir noté l'état précédent : les logs et les métriques sont la seule preuve.

## 3. Diagnostic rapide

```bash
# État des conteneurs et santé applicative
docker compose --env-file .env -f docker-compose.yml -f docker-compose.production.yml ps
curl -fsS https://<domaine>/api/health
curl -fsS https://<domaine>/api/ready

# Logs récents, sans suivre indéfiniment
docker compose logs --tail=300 app
docker compose logs --tail=200 pdf-worker
docker compose logs --tail=100 mysql

# Ressources
docker stats --no-stream
df -h
```

Vérifier dans cet ordre : DNS/TLS → proxy → conteneur `app` → MySQL → Redis → worker PDF → file d'attente email.

## 4. Scénarios

### 4.1 API indisponible ou 5xx massifs

- Vérifier `/api/health` et `/api/ready`.
- Si le dernier déploiement est en cause : rollback applicatif (voir `RUNBOOK_RELEASE.md` §6).
- Si MySQL est saturé : vérifier les connexions, les requêtes lentes, le pool (`DB_POOL_SIZE`).
- Si le disque est plein : purger les PDF temporaires et les logs, puis augmenter la capacité.
- Ne pas désactiver l'authentification pour « débloquer » : utiliser une page de maintenance si nécessaire.

### 4.2 MySQL indisponible ou corrompu

- Arrêter l'application avant toute restauration.
- Ne jamais restaurer directement sur la base de production sans sauvegarde de l'état courant.
- Restaurer dans une base séparée, vérifier les tables et les compteurs, puis basculer.
- Si les données sont corrompues : conserver les fichiers, ne pas réinjecter de données partielles.

### 4.3 Redis indisponible

- Le rate-limit doit rester fail-open : les connexions ne doivent pas être bloquées plus de quelques centaines de millisecondes.
- Vérifier `docker compose logs redis` et l'espace disque (AOF).
- Si Redis ne revient pas : redémarrer le service ; les limiteurs repasseront en mémoire par worker.
- Surveiller le taux de connexions échouées après le retour.

### 4.4 Attaque par force brute ou connexions suspectes

- Identifier les IP et les comptes ciblés dans les logs.
- Bloquer au niveau du proxy (`nginx`/Cloudflare), pas uniquement dans l'application.
- Révoquer les sessions des comptes compromis (`token_version`), forcer la réinitialisation du mot de passe.
- Ne pas communiquer publiquement les comptes touchés avant analyse.

### 4.5 File PDF bloquée

- Vérifier `docker compose logs pdf-worker` et la profondeur de la file Redis.
- Redémarrer le worker ; les jobs sont réclamés avec un délai d'inactivité, pas perdus immédiatement.
- Si Puppeteer échoue systématiquement : vérifier la mémoire, les polices et le disque.
- Ne pas supprimer la file sans avoir exporté les jobs en échec.

### 4.6 Emails bloqués ou illisibles

- Vérifier l'outbox et les logs du worker d'envoi.
- Si `DATA_ENCRYPTION_KEY` a changé : restaurer l'ancienne clé en lecture, ne pas réécrire les messages.
- Si le fournisseur SMTP est en panne : les messages restent en file, ne pas les marquer comme envoyés.
- Vérifier SPF/DKIM/DMARC avant de conclure à un problème applicatif.

### 4.7 Paiements ou webhooks en échec

- Vérifier la signature du webhook et l'horloge serveur.
- Ne jamais marquer une facture payée sans preuve du prestataire.
- En cas de doute : désactiver les nouveaux paiements, conserver les webhooks reçus, rapprocher manuellement.
- Utiliser les clés sandbox en staging uniquement.

### 4.8 Perte ou corruption de données

- Déclarer SEV1 immédiatement.
- Geler les écritures (mode maintenance) avant toute manipulation.
- Identifier la dernière sauvegarde saine et son délai de restauration (RPO/RTO).
- Restaurer dans un environnement isolé, vérifier, puis basculer.
- Conserver les journaux et les fichiers corrompus pour l'analyse.

### 4.9 Fuite de secret ou de données personnelles

- Révoquer le secret concerné (JWT, clé de paiement, clé de chiffrement, accès base).
- Si `JWT_SECRET` est compromis : invalider toutes les sessions (`token_version`), prévenir les utilisateurs.
- Ne pas supprimer les logs : ils servent à délimiter l'impact.
- Appliquer la procédure de notification légale (DPO/juridique) dans les délais applicables.

### 4.10 Ancien cache ou page blanche sur mobile

- Déployer un `sw.js` de secours qui supprime les caches et se désinscrit.
- Bumper `CACHE_NAME` et vérifier que `sw.js` est servi avec `Cache-Control: no-cache`.
- Demander aux utilisateurs concernés d'ouvrir un onglet privé ou de vider les données du site.
- Ne pas modifier les fichiers du shell sans bump de cache.

## 5. Communication

| Moment | Contenu |
|---|---|
| Prise en charge | « Incident en cours sur …, impact …, équipe mobilisée à … » |
| Mise à jour | Toutes les 30 minutes pour un SEV1, toutes les 2 heures pour un SEV2 |
| Résolution | « Service rétabli à …, surveillance en cours » |
| Post-mortem | Sous 5 jours ouvrés, sans blâme, avec actions datées |

## 6. Post-mortem (modèle)

- **Résumé** : une phrase.
- **Chronologie** : heures, actions, résultats.
- **Impact** : utilisateurs, données, durée, revenus.
- **Cause racine** : facteur déclenchant et facteurs contributifs.
- **Détection** : comment l'incident a été vu, pourquoi pas plus tôt.
- **Rétablissement** : ce qui a fonctionné, ce qui a ralenti.
- **Actions** : propriétaire, date, preuve de réalisation.
- **Leçons** : ce que l'on change dans le runbook ou les tests.

## 7. Contacts

| Rôle | Nom | Téléphone | Responsabilité |
|---|---|---|---|
| Astreinte | _à compléter_ | | Première réponse, qualification |
| Release manager | _à compléter_ | | Rollback, décision de déploiement |
| Base de données | _à compléter_ | | Sauvegarde, restauration |
| Sécurité | _à compléter_ | | Révocation, analyse |
| Juridique / DPO | _à compléter_ | | Notification, conformité |
