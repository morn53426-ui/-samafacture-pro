# Registre des risques — Sunupilot

**Dernière mise à jour :** 4 décembre 2026  
**Périmètre :** mise en production commerciale.  
**Règle :** un risque n'est clos que lorsque la preuve est archivée (test, capture, rapport, ticket).

## P0 — bloquants avant ouverture commerciale

| # | Risque | Impact | Propriétaire | Échéance | Statut | Preuve attendue |
|---|---|---|---|---|---|---|
| P0-1 | CGU, confidentialité, sous-traitants et durées non validés | Sanction CDP/RGPD, litige, refus de paiement | _à nommer_ | _à fixer_ | Ouvert | Documents datés, revus juridiquement, publiés |
| P0-2 | Export et suppression de compte absents | Droits des personnes non démontrables | _à nommer_ | _à fixer_ | Ouvert | Routes + UI + test de suppression avec conservation légale |
| P0-3 | Sauvegarde hors site manuelle, restauration non prouvée | Perte définitive de données | _à nommer_ | _à fixer_ | Ouvert | Copie distante chiffrée, alerte, rapport de restauration daté |
| P0-4 | JWT dans `localStorage`, CSP `unsafe-inline` | Vol de session par XSS | _à nommer_ | _à fixer_ | Ouvert | Web cookie-only, scripts inline extraits, CSP sans `unsafe-inline` |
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
