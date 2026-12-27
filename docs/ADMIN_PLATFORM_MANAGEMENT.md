# Centre de gestion administrateur Sunupilot — v38

Cette évolution ajoute un centre de gestion sous /api/admin/management. Toutes les routes héritent de l'authentification, de la liste blanche SUNUPILOT_ADMIN_USER_IDS, de la double authentification administrateur et des en-têtes no-store.

## Fonctions livrées
- Synthèse des utilisateurs, promotions, codes et réductions.
- Configuration administrative des fournisseurs Wave et PayDunya. Ce paramètre ne rend pas le checkout récurrent disponible : les routes publiques continuent d'annoncer ces moyens comme indisponibles jusqu'à validation des mandats récurrents.
- Visibilité des pages allowlistées. Le backend renvoie un 404 pour les pages masquées et leurs API dédiées mappées, y compris les routes paramétrées de portail client (CRM) et de checkout facture (Paiements professionnels), sauf pour l'administrateur plateforme. Les API partagées entre plusieurs écrans (clients, relevés clients, produits, factures et entrepôts utilisés par les devis/factures) restent accessibles ; les webhooks de paiement restent traités séparément.
- Blocage et déblocage d'un utilisateur, motif requis, échéance facultative et révocation des sessions via l'incrément de users.token_version. Les clés API de ce compte sont également refusées pendant la suspension, puis redeviennent utilisables après déblocage si elles n'ont pas été révoquées ou expirées. Les comptes administrateurs plateforme et le compte administrateur courant sont protégés.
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
La souscription SaaS récurrente demeure désactivée : aucun moyen de paiement réel n'est activé par ce module, aucun prélèvement n'est initié, et l'aperçu promo ne réserve ni ne consomme un code. Les seuils et plafonds exprimés en XOF sont des montants entiers de FCFA ; un tarif catalogue XOF fractionnaire est refusé au lieu d'être arrondi. Les pourcentages de remise sont limités à deux décimales, conformément à la précision de stockage. Avant toute ouverture du checkout, la consommation d'un code devra être atomique dans une transaction qui verrouille la promotion et le code, réserve une clé de checkout idempotente, contrôle les quotas globaux et individuels, puis fait évoluer la réservation uniquement après confirmation signée du prestataire. Les échecs, expirations et remboursements devront libérer ou réconcilier la réservation sans compter deux fois une utilisation. Les paiements professionnels et la comptabilité existants ne sont pas modifiés.


## Phases 11 à 20 — supervision et gouvernance de plateforme

| Phase | Livrable |
| --- | --- |
| 11 | Liste paginée des événements d’audit de portée plateforme, vérification de chaîne HMAC et export CSV borné. |
| 12 | Synthèse agrégée des alertes de sécurité : volumes, gravités et organisations concernées, sans lecture des dossiers d’autres entreprises. |
| 13 | Santé DB/Redis, heartbeat du worker PDF quand le fichier partagé est explicitement configuré, durée du processus et mémoire. |
| 14 | Inventaire des archives locales et état de configuration du stockage hors site ; la vérification distante reste marquée « non vérifiée ». |
| 15 | Présence des paramètres SMTP et transport déclaré ; aucun email de test ou envoi forcé. |
| 16 | Vue agrégée des abonnements, mandats, tentatives simulées et tarifs publiés ; aucun prélèvement ou changement d’abonnement. |
| 17 | Export CSV borné des campagnes, volumes de codes, redemptions et remises ; les codes personnels ne sont pas exportés dans ce rapport. |
| 18 | Inscriptions et débuts d’essai agrégés sur 30 jours UTC, sans affichage des emails ou identités des clients. |
| 19 | Annonce plateforme avec titre, texte, gravité et fenêtre de publication ; rendu DOM par textContent, masquage par session. |
| 20 | Diagnostics consolidés en lecture seule et rapport Go-Live Readiness : prérequis automatiques, blocages, avertissements et preuves manuelles. |

### Routes ajoutées
- GET /api/admin/management/audit-events
- GET /api/admin/management/audit-events/integrity
- GET /api/admin/management/audit-events/export.csv
- GET /api/admin/management/security-summary
- GET /api/admin/management/system-health
- GET /api/admin/management/backup-status
- GET /api/admin/management/email-status
- GET /api/admin/management/subscription-overview
- GET /api/admin/management/analytics
- GET /api/admin/management/promotions/export.csv
- GET/PUT /api/admin/management/platform-notice
- GET /api/admin/management/diagnostics
- GET /api/admin/management/go-live-readiness
- GET /api/public/platform-notice

### Limites de preuve et sécurité
Le rapport de sauvegarde vérifie uniquement la présence locale d’archives et la configuration de stockage distant ; il ne télécharge pas de bucket S3, ne valide pas le dernier objet distant et ne démontre pas une restauration. La supervision SMTP ne fait qu’observer la configuration, sans envoi réel. L’état du worker PDF n’est considéré comme vérifié que si PDF_WORKER_HEARTBEAT_FILE pointe explicitement vers un fichier partagé entre conteneurs. Les alertes de sécurité sont agrégées à l’échelle plateforme ; aucun détail de tenant n’est rendu disponible aux administrateurs globaux par ce tableau.

Les fichiers de journal exportés sont limités à 5 000 lignes ; les promotions à 1 000 lignes. Les exports CSV préfixent les cellules susceptibles d’être interprétées comme des formules. Les lectures privées d’administration ne sont ni persistées dans IndexedDB ni servies depuis un cache hors ligne.

La prévisualisation d’un code promo et le tableau de supervision ne rendent pas les paiements récurrents opérationnels : aucun prélèvement, mandat ou email n’est lancé. La consommation atomique d’un code au checkout reste à terminer après validation fournisseur, consentements et webhooks.


## Phase 20 — bilan de préparation à la mise en ligne

La route GET /api/admin/management/go-live-readiness produit un rapport en lecture seule :
- contrôle du schéma, de la base, de Redis, du worker PDF, SMTP et des secrets sans révéler leurs valeurs ;
- vérification de l’URL HTTPS, de la présence explicite d’ALLOWED_ORIGINS (APP_URL doit figurer dans la liste, sans repli implicite), des origins HTTPS canoniques et de l’unique origine native autorisée `capacitor://localhost`, de la liste blanche admin et du TOTP de tous les administrateurs ;
- contrôle de la présence, du chiffrement et de l’âge de la dernière sauvegarde locale ;
- distinction explicite entre blocage, avertissement et validation manuelle ;
- absence volontaire de toute action de paiement, email de test, upload S3 ou restauration.

Le contrôle CORS ne considère pas APP_URL comme une allowlist : en production, ALLOWED_ORIGINS doit être renseigné explicitement et inclure exactement l’origine APP_URL utilisée par le service ; l’absence de cette variable reste un blocage en production. Le rapport ne peut pas déclarer la production prête tant qu'une restauration réelle dans une base isolée n'a pas été attestée par l'exploitant. Le checkout SaaS récurrent reste désactivé tant que les mandats et webhooks ne sont pas validés. Une réponse verte sur les contrôles automatiques ne remplace ni les essais de staging ni les validations juridiques et opérationnelles.
