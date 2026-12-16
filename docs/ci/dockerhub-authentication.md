# Authentification Docker Hub pour GitHub Actions

Le workflow `.github/workflows/test.yml` démarre MySQL 8.0 comme service de test. Le téléchargement de cette image doit utiliser un jeton Docker Hub en lecture seule afin de ne pas dépendre d'un accès anonyme au registre.

## Secrets à créer

Dans le dépôt GitHub :

1. Ouvrir **Settings → Secrets and variables → Actions**.
2. Dans **Repository secrets**, créer les deux secrets suivants :
   - `DOCKERHUB_USERNAME` : le nom d'utilisateur Docker Hub du compte technique.
   - `DOCKERHUB_TOKEN` : un access token Docker Hub avec un droit de lecture (*Read-only*).
3. Ne jamais inscrire le mot de passe ou le jeton dans le code, un fichier `.env`, une variable publique ou un commentaire de PR.

## Fonctionnement

Le service `mysql` utilise ces secrets via la propriété native `services.mysql.credentials` de GitHub Actions. La même image `mysql:8.0` est ensuite réutilisée par l'étape qui lit la clé publique RSA MySQL ; elle doit donc déjà être présente dans le cache Docker du runner.

Si l'un des secrets manque ou est invalide, le service MySQL ne pourra pas démarrer. Après leur création, relancer le workflow échoué de la PR concernée et vérifier que le job atteint les étapes de checkout, d'installation, de tests et de recette visuelle.

## Sécurité

- Utiliser un access token dédié, avec le minimum de permissions.
- Révoquer et renouveler le jeton depuis Docker Hub en cas de fuite ou de changement de compte.
- Les secrets de dépôt ne doivent contenir que des identifiants d'accès au registre ; aucune donnée de production ou clé applicative n'est requise.
