# Registre des risques — Sunupilot

**Dernière mise à jour :** 4 décembre 2026  
**Périmètre :** mise en production commerciale.  
**Règle :** un risque n'est clos que lorsque la preuve est archivée (test, capture, rapport, ticket).

## P0 — bloquants avant ouverture commerciale

| # | Risque | Impact | Propriétaire | Échéance | Statut | Preuve attendue |
|---|---|---|---|---|---|---|
| P0-1 | CGU, confidentialité, sous-traitants et durées non validés | Sanction CDP/RGPD, litige, refus de paiement | _à nommer_ | _à fixer_ | Ouvert | Documents datés, revus juridiquement, publiés |
| P0-2 | Export complet des données et suppression du compte absents (réinitialisation métier seule disponible) | Droits des personnes non démontrables | _à nommer_ | _à fixer_ | Ouvert — reset métier protégé présent | Export portable + workflow de clôture avec règles de conservation et tests |
| P0-3 | Sauvegarde locale quotidienne chiffrée présente ; copie hors site et restauration depuis le bucket non opérationnelles | Perte définitive si l'hébergement local est perdu | _à nommer_ | _à fixer_ | Ouvert — restauration AES-256-GCM vérifiée en CI, hors site non configuré | Bucket indépendant, transfert planifié et supervisé, test réel de restauration distante et rapport RPO/RTO |
| P0-4 | Bearer JWT encore actif dans `localStorage` et CSP permissive (`unsafe-inline`) | Vol de session par XSS | _à nommer_ | _à fixer_ | Ouvert — cookie HttpOnly seulement en repli | Web cookie-only, séparation mobile, scripts inline extraits, CSP sans `unsafe-inline` et tests CSRF |
| P0-5 | Inscription mot de passe sans vérification email générale ; MFA plateforme non trouvé | Comptes avec adresse non prouvée, compromission d'un compte admin | _à nommer_ | _à fixer_ | Ouvert — Google vérifié ; allowlist admin présente | Vérification email des comptes mot de passe + MFA/TOTP admin et tests de récupération |

## P1 — à traiter sous 30 à 60 jours

| # | Risque | Impact | Propriétaire | Échéance | Statut |
|---|---|---|---|---|---|
| P1-1 | Limiteurs auth en mémoire (corrigé pour Redis, reste le comptage par email) | Brute-force en cluster | _à nommer_ | _à fixer_ | Partiel |
| P1-2 | Sessions 7 jours sans révocation ni rotation | Session volée réutilisable | _à nommer_ | _à fixer_ | Ouvert |
| P1-3 | Cache CSS/JS et service worker non versionnés | Anciens styles, comportement incohérent | _à nommer_ | _à fixer_ | Corrigé (bump v11) ; build ID à ajouter |
| P1-4 | SPF/DKIM/DMARC absents, clé outbox non versionnée | Emails en spam, messages illisibles après rotation | _à nommer_ | _à fixer_ | Partiel (`DATA_ENCRYPTION_KEY` obligatoire) |
| P1-5 | Back-office admin minimal | Support et remboursement manuels | _à nommer_ | _à fixer_ | Ouvert |
| P1-6 | Observabilité et alerting insuffisants | Panne silencieuse | _à nommer_ | _à fixer_ | Ouvert |
| P1-7 | Pas de staging ni de workflow de déploiement | Livraison manuelle risquée | _à nommer_ | _à fixer_ | Staging ajouté, workflow à créer |
| P1-8 | Lint partiel, couverture non bloquante, pas de SAST | Régression non détectée | _à nommer_ | _à fixer_ | Lint élargi ; seuils et SAST à ajouter |
| P1-9 | Pas de rotation versionnée des clés de sauvegarde | Archives illisibles après rotation | _à nommer_ | _à fixer_ | Ouvert |
| P1-10 | Pas de `limit_req`/WAF au bord | Déni de service applicatif | _à nommer_ | _à fixer_ | Ouvert |
| P1-11 | Application mobile non finalisée | Blocage stores, jeton non sécurisé | _à nommer_ | _à fixer_ | Ouvert |
| P1-12 | Politique de mot de passe faible | Compromission de compte | _à nommer_ | _à fixer_ | Ouvert |

## P2/P3

Les éléments P2/P3 sont suivis dans le backlog produit et ne bloquent pas une ouverture limitée. Le rapport d'audit complet et le plan de mise à jour sont conservés hors dépôt.

## Règles de suivi

- Revue du registre à chaque release et une fois par mois.
- Tout P0 doit avoir un propriétaire nommé et une date, même provisoire.
- Un risque accepté doit être écrit avec la signature de l'exploitant.
- Ne jamais marquer « clos » sans preuve archivée.


## Précision de vérification — P0-2 (12 décembre 2026)

L'état du code sur `main` distingue trois opérations différentes :

- **Réinitialisation métier existante :** `DELETE /api/auth/donnees` dans `server/routes/auth.js`. Elle ne supprime pas le compte utilisateur ni les informations de l'entreprise. Elle supprime seulement certains brouillons/données métier lorsqu'aucun historique protégé n'est présent.
- **Protection de l'historique :** la route verrouille le compte et les tables principales dans une transaction, vérifie les factures émises, paiements, écritures/lignes comptables, contrepassations, avoirs, acomptes, remboursements, liens et sessions de paiement, mouvements/stock, commandes/réceptions, factures récurrentes, accès et décisions portail, activités CRM, documents liés, journaux d'audit et opérations de caisse. Si un historique protégé existe, la transaction est annulée et la route retourne HTTP 409 avec `RESET_HISTORIQUE_PROTEGE`.
- **Tests existants :** `server/tests/auth-reset-history-guard.test.js` vérifie les refus et la conservation effective des données, le chemin de réinitialisation d'un compte sans historique et une course concurrente avec création de facture.
- **Export portable complet :** aucune route ou interface d'export de l'ensemble des données du compte n'a été trouvée dans le relevé des routes `server/routes/auth.js` et des recherches de code effectuées.
- **Suppression du compte :** aucune route de suppression du compte authentifié n'a été trouvée dans `server/routes/auth.js`. `DELETE /api/auth/donnees` ne doit pas être présenté comme une suppression de compte.

Le risque P0-2 reste donc **ouvert**. Le reset métier existant est une protection utile, mais ne prouve ni la portabilité complète des données ni un processus de clôture/suppression de compte. Toute implémentation future devra définir la conservation des pièces comptables, journaux append-only, sauvegardes, obligations de rétention et éventuelles anonymisations avant d'autoriser une suppression définitive. Cette précision est un constat technique, pas une conclusion juridique.


## Précision de vérification — P0-4 (12 décembre 2026)

La migration de session est **partielle**, pas cookie-only :

- `public/js/api.js` lit le jeton actif via `localStorage.getItem('sf_token')`, l'enregistre via `Api.setSession()` et ajoute un en-tête `Authorization: Bearer` aux appels API.
- `server/routes/auth.js` pose en parallèle un cookie de session HttpOnly.
- `server/middleware/auth.js` privilégie le Bearer lorsqu'il est présent et n'utilise le cookie qu'en repli. Les mutations authentifiées uniquement par cookie exigent l'en-tête anti-CSRF `x-requested-with: SamaFacturePro`.
- `server/app.js` émet encore une CSP avec `'unsafe-inline'` dans `script-src` et `style-src`, car les pages contiennent des scripts inline, des gestionnaires `onclick` et des styles inline. Les commentaires de code documentent cette dépendance.

La présence d'un cookie HttpOnly ne clôt donc pas P0-4 tant que le navigateur continue d'utiliser le Bearer stocké dans `localStorage` et que la CSP autorise les scripts inline. La suite du travail nécessite une migration contrôlée du frontend web vers le cookie, une stratégie distincte pour Capacitor/mobile, l'extraction ou le nonce/hash des scripts inline, puis des tests de régression sur les routes authentifiées et la protection CSRF. Aucun de ces changements applicatifs n'est effectué dans cette PR documentaire.


## Précision de vérification — P0-5 (12 décembre 2026)

### Vérification de l'adresse email
- Le schéma `users` de `server/database/schema.sql` ne comporte pas de colonne `email_verified_at` ni de statut de vérification général.
- `POST /api/auth/register` accepte un email et un mot de passe, crée l'utilisateur et renvoie immédiatement une session (JWT + cookie HttpOnly). Le parcours ne déclenche pas de vérification email avant l'accès au compte.
- `POST /api/auth/login` authentifie l'adresse et le mot de passe puis renvoie également une session, sans contrôle d'un état email vérifié.
- Le parcours Google est différent : `POST /api/auth/google` vérifie explicitement `payload.email_verified` auprès de Google et refuse l'authentification lorsque la valeur n'est pas vraie.
- Les vérifications observées dans les invitations d'équipe et de groupe prouvent l'adresse de l'invité pour le rattachement à cet espace ; elles ne constituent pas un flux général de validation des comptes créés par email/mot de passe.

### Accès à l'administration plateforme
- `server/routes/admin.js` protège les routes par `requireAuth` puis `requirePlatformAdmin`.
- `requirePlatformAdmin` limite l'accès aux IDs présents dans `SUNUPILOT_ADMIN_USER_IDS`. Le champ `users.role` n'est pas utilisé comme rôle admin plateforme.
- Dans les routes d'administration et leur garde d'accès consultées, aucune vérification TOTP, application d'authentification, code de secours ou second facteur n'a été identifiée.

Le risque reste **ouvert**, avec deux périmètres distincts : vérifier les adresses des comptes créés par mot de passe sans bloquer les comptes Google déjà vérifiés ; renforcer l'accès plateforme par MFA/TOTP avec procédure de récupération et tests dédiés. La liste d'autorisation des IDs admin est une mesure de restriction d'accès, pas un second facteur. Cette précision constitue un constat technique et non une évaluation juridique.


## Précision de vérification — P0-3 (12 décembre 2026)

### Sauvegarde locale dans l'application
- `server/config/backup.js` écrit dans `BACKUP_DIR`, avec repli vers le répertoire local `server/backups`.
- Le scheduler exécute une sauvegarde quotidienne ; l'heure par défaut est 02:00 (`BACKUP_HOUR=2`).
- En production, `BACKUP_ENCRYPTION_KEY` est obligatoire et la sauvegarde utilise AES-256-GCM. Une sauvegarde en clair est refusée en production.
- La rétention locale par défaut est de 14 jours (`BACKUP_RETENTION_DAYS=14`). La rétention et la capacité du volume restent à surveiller.

### Preuve de restauration
- Le workflow CI de la PR #372 a terminé avec succès l'étape de restauration réelle d'une archive chiffrée dans une base de test distincte.
- Cette preuve porte sur l'environnement éphémère de CI ; elle ne prouve pas la restauration d'une archive provenant du bucket distant de l'hébergeur ni d'une sauvegarde opérationnelle de l'entreprise.

### Copie hors site
- `BACKUP_OFFSITE_RUNBOOK.md` indique explicitement que le backend ne crée que des sauvegardes dans le volume Docker local.
- Le transfert vers un stockage S3-compatible doit être configuré et planifié par l'administrateur de l'hébergement à l'aide d'un outil externe (le runbook décrit rclone).
- Les identifiants du bucket, la planification du transfert, le contrôle d'intégrité distant, les alertes de transfert et la politique de rétention distante ne sont pas activés par le code de sauvegarde.
- Le runbook considère la sauvegarde hors site active uniquement après une copie vérifiée, un contrôle de contenu, des alertes et une restauration réelle depuis le bucket vers une base séparée.

Le P0-3 reste **ouvert** : la génération locale chiffrée et une restauration CI sont prouvées, mais aucune copie indépendante supervisée ni restauration depuis cette copie n'est établie par ce dépôt. Ne pas supprimer ou raccourcir manuellement les archives existantes pendant cette phase de contrôle.
