# Registre des risques — Sunupilot

**Dernière mise à jour :** 4 décembre 2026  
**Périmètre :** mise en production commerciale.  
**Règle :** un risque n'est clos que lorsque la preuve est archivée (test, capture, rapport, ticket).

## P0 — bloquants avant ouverture commerciale

| # | Risque | Impact | Propriétaire | Échéance | Statut | Preuve attendue |
|---|---|---|---|---|---|---|
| P0-1 | CGU, confidentialité, sous-traitants et durées non validés | Sanction CDP/RGPD, litige, refus de paiement | _à nommer_ | _à fixer_ | Ouvert | Documents datés, revus juridiquement, publiés |
| P0-2 | Export complet des données et suppression du compte absents (réinitialisation métier seule disponible) | Droits des personnes non démontrables | _à nommer_ | _à fixer_ | Ouvert — reset métier protégé présent | Export portable + workflow de clôture avec règles de conservation et tests |
| P0-3 | Sauvegarde hors site manuelle, restauration non prouvée | Perte définitive de données | _à nommer_ | _à fixer_ | Ouvert | Copie distante chiffrée, alerte, rapport de restauration daté |
| P0-4 | Bearer JWT encore actif dans `localStorage` et CSP permissive (`unsafe-inline`) | Vol de session par XSS | _à nommer_ | _à fixer_ | Ouvert — cookie HttpOnly seulement en repli | Web cookie-only, séparation mobile, scripts inline extraits, CSP sans `unsafe-inline` et tests CSRF |
| P0-5 | Email non vérifié, admin sans 2FA | Usurpation d'adresse, prise de contrôle admin | _à nommer_ | _à fixer_ | Ouvert | `email_verified_at`, flux de vérification, TOTP admin testé |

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
