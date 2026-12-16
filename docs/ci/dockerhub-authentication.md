# Authentification Docker Hub pour GitHub Actions

Le workflow `.github/workflows/test.yml` démarre MySQL 8.0 comme service de test. Il accepte un jeton Docker Hub en lecture seule lorsqu'il est configuré. Si les secrets ne sont pas présents, GitHub Actions reçoit une map de credentials vide et tente un téléchargement anonyme : l'absence de secrets ne doit donc pas invalider le workflow avant son démarrage.

## Secrets recommandés

Pour authentifier les téléchargements et éviter de dépendre du quota anonyme, configurer ces deux secrets dans le dépôt GitHub :

1. Ouvrir **Settings → Secrets and variables → Actions**.
2. Dans **Repository secrets**, créer :
   - `DOCKERHUB_USERNAME` : le nom d'utilisateur Docker Hub du compte technique.
   - `DOCKERHUB_TOKEN` : un access token Docker Hub avec un droit de lecture (*Read-only*).
3. Ne jamais inscrire le mot de passe ou le jeton dans le code, un fichier `.env`, une variable publique ou un commentaire de PR.

Les deux secrets sont facultatifs pour la validité du workflow. Ils doivent être présents ensemble pour activer l'authentification ; si l'un manque, le workflow transmet une map vide et tente le pull sans authentification.

## Fonctionnement

Le service `mysql` utilise ces secrets via la propriété native `services.mysql.credentials` de GitHub Actions. La même image `mysql:8.0` est ensuite réutilisée par l'étape qui lit la clé publique RSA MySQL ; elle doit donc déjà être présente dans le cache Docker du runner.

Si les deux secrets sont absents ou si un seul est renseigné, le pull est tenté sans authentification. Si les deux sont renseignés mais que le jeton est invalide ou expiré, le pull authentifié échoue. Après avoir créé ou corrigé les secrets, relancer le workflow échoué de la PR concernée et vérifier que le job atteint les étapes de checkout, d'installation, de tests et de recette visuelle.

## Sécurité

- Utiliser un access token dédié, avec le minimum de permissions.
- Révoquer et renouveler le jeton depuis Docker Hub en cas de fuite ou de changement de compte.
- Les secrets de dépôt ne doivent contenir que des identifiants d'accès au registre ; aucune donnée de production ou clé applicative n'est requise.
