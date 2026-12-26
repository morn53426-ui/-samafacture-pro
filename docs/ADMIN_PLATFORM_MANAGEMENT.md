# Centre de gestion administrateur Sunupilot — v38

Cette évolution ajoute un centre de gestion sous /api/admin/management. Toutes les routes héritent de l'authentification, de la liste blanche SUNUPILOT_ADMIN_USER_IDS, de la double authentification administrateur et des en-têtes no-store.

## Fonctions livrées
- Synthèse des utilisateurs, promotions, codes et réductions.
- Configuration administrative des fournisseurs Wave et PayDunya. Ce paramètre ne rend pas le checkout récurrent disponible : les routes publiques continuent d'annoncer ces moyens comme indisponibles jusqu'à validation des mandats récurrents.
- Visibilité des pages allowlistées. Le backend renvoie un 404 pour les pages masquées et les API spécifiques mappées (Assistant, Abonnement, Rapports), sauf pour l'administrateur plateforme. Les webhooks de paiement restent traités séparément.
- Blocage et déblocage d'un utilisateur, motif requis, échéance facultative et révocation des sessions via l'incrément de users.token_version. Les comptes administrateurs plateforme et le compte administrateur courant sont protégés.
- Création de promotions en XOF, réduction en pourcentage ou FCFA, dates, ciblage plan/compte, plafonds d'utilisation et génération de codes individuels ou en lots.
- Prévisualisation utilisateur d'un code promo depuis la page Abonnement. Le prix est relu depuis le catalogue tarifaire actif côté serveur, les conditions et quotas sont vérifiés, et le montant final est calculé côté serveur.

## Routes principales
- GET /api/admin/management/overview
- GET/PATCH /api/admin/management/payment-methods
- GET/PATCH /api/admin/management/pages
- GET /api/admin/management/users
- PATCH /api/admin/management/users/:id/block
- GET/POST /api/admin/management/promotions
- PATCH /api/admin/management/promotions/:id
- POST/GET /api/admin/management/promotions/:id/codes
- PATCH /api/admin/management/codes/:id
- POST /api/abonnement/code-promo/preview
- GET /api/public/page-visibility

## Limites opérationnelles conservées
La souscription SaaS récurrente demeure désactivée : aucun moyen de paiement réel n'est activé par ce module, aucun prélèvement n'est initié, et l'aperçu promo ne réserve ni ne consomme un code. La consommation atomique d'un code devra être intégrée au checkout après validation des mandats, des webhooks et des tarifs définitifs. Les paiements professionnels et la comptabilité existants ne sont pas modifiés.
