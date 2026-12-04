# Rapport sécurité SUNUPILOT

## Contrôles observés

- Branche dédiée utilisée ; `main` non modifiée directement.
- Paiements réels interdits ; tests locaux uniquement.
- Génération PDF : interception des requêtes hors origine de l'application et polices autorisées.
- Routes principales utilisant `req.tenantId` pour filtrer les données.
- Tests existants pour CSRF, cookies, webhooks et isolation professionnelle.

## Points à poursuivre

- Matrice complète route/ressource/tenant.
- Revue XSS des contenus injectés dans les modèles PDF.
- Vérification CSRF de toutes les mutations.
- Rotation et stockage des secrets staging.
- Tests de restauration sans écraser une sauvegarde existante.

Aucune certification de conformité ou OHADA n'est revendiquée.
