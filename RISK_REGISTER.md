# Registre des risques — Sunupilot

**Dernière mise à jour :** 23 décembre 2026
**Périmètre :** mise en production commerciale.  
**Règle :** un risque n'est clos que lorsque la preuve est archivée (test, capture, rapport, ticket).

## P0 — bloquants avant ouverture commerciale

| # | Risque | Impact | Propriétaire | Échéance | Statut | Preuve attendue |
|---|---|---|---|---|---|---|
| P0-1 | CGU, confidentialité, sous-traitants et durées non validés | Sanction CDP/RGPD, litige, refus de paiement | _à nommer_ | _à fixer_ | Ouvert | Documents datés, revus juridiquement, publiés |
| P0-2 | Règles de conservation et d'effacement final à valider | Risque de rétention ou suppression incompatible avec les obligations applicables | _à nommer_ | _à fixer_ | Partiellement traité — export portable et clôture de compte implémentés et testés ; la clôture conserve les données | Validation DPO/juridique des durées, pièces comptables, sauvegardes et anonymisation ; recette opérateur |
| P0-3 | Sauvegarde locale quotidienne chiffrée présente ; copie hors site et restauration depuis le bucket non opérationnelles | Perte définitive si l'hébergement local est perdu | _à nommer_ | _à fixer_ | **Ouvert** — manifeste de fraîcheur et commande de contrôle SHA-256 ajoutés sur branche dédiée ; aucun bucket réel, supervision externe configurée ni restauration distante établis | Bucket indépendant, clé de supervision en lecture seule, contrôle planifié hors VPS, test réel de restauration distante et rapport RPO/RTO |
| P0-4 | Client natif conserve un jeton Bearer dans le stockage WebView ; `style-src` conserve encore `unsafe-inline` pour les styles historiques | Vol de session en cas de XSS sur un client natif ; défense en profondeur CSP partielle | _à nommer_ | _à fixer_ | Partiellement traité — web HttpOnly + CSRF, `script-src` durci ; bundle Capacitor local préparé avec endpoint API HTTPS externe | Revue d'un stockage natif sécurisé, recette physique iOS/Android, réduction de `style-src 'unsafe-inline'` et recette CSP staging |
| P0-5 | Confirmation email des nouveaux comptes et MFA plateforme | Usurpation d'adresse et compromission d'un compte d'administration | _à nommer_ | _à fixer_ | Partiellement traité — confirmation obligatoire pour nouveaux comptes email/mot de passe ; anciens comptes préservés ; TOTP plateforme en place | Recette email/SMPP sandbox, parcours de récupération TOTP et validation opérateur sur staging |

## P1 — à traiter sous 30 à 60 jours

| # | Risque | Impact | Propriétaire | Échéance | Statut |
|---|---|---|---|---|---|
| P1-1 | Limiteurs auth en mémoire (corrigé pour Redis, reste le comptage par email) | Brute-force en cluster | _à nommer_ | _à fixer_ | Partiel |
| P1-2 | Sessions de 7 jours ; révocation immédiate disponible, rotation à la connexion non généralisée | Un jeton volé reste exploitable jusqu'à expiration ou révocation | _à nommer_ | _à fixer_ | Partiellement traité — `token_version` invalidée au logout, reset mot de passe et fermeture |
| P1-3 | Cache CSS/JS et service worker non versionnés | Anciens styles, comportement incohérent | _à nommer_ | _à fixer_ | Corrigé (bump v11) ; build ID à ajouter |
| P1-4 | SPF/DKIM/DMARC absents, clé outbox non versionnée | Emails en spam, messages illisibles après rotation | _à nommer_ | _à fixer_ | Partiel (`DATA_ENCRYPTION_KEY` obligatoire) |
| P1-5 | Back-office admin minimal | Support et remboursement manuels | _à nommer_ | _à fixer_ | Ouvert |
| P1-6 | Observabilité et alerting insuffisants | Panne silencieuse | _à nommer_ | _à fixer_ | Ouvert |
| P1-7 | Pas de staging ni de workflow de déploiement | Livraison manuelle risquée | _à nommer_ | _à fixer_ | Staging ajouté, workflow à créer |
| P1-8 | Lint partiel, couverture non bloquante, pas de SAST | Régression non détectée | _à nommer_ | _à fixer_ | Lint élargi ; seuils et SAST à ajouter |
| P1-9 | Pas de rotation versionnée des clés de sauvegarde | Archives illisibles après rotation | _à nommer_ | _à fixer_ | Partiellement traité — trousseau versionné (`BACKUP_ENCRYPTION_KEYRING`, format SFBK2 avec identifiant de clé authentifié) et procédure documentée (`BACKUP_OFFSITE_RUNBOOK.md`, section 5 bis) ; pas de rechiffrement automatique ; preuve de rotation et de restauration à exécuter en préproduction |
| P1-10 | Pas de `limit_req`/WAF au bord | Déni de service applicatif | _à nommer_ | _à fixer_ | Ouvert |
| P1-11 | Application mobile non finalisée | Blocage stores, jeton non sécurisé | _à nommer_ | _à fixer_ | Partiellement traité — ressources locales préparées dans `mobile/www/` ; build réel dépend de `SUNUPILOT_API_URL` et de la liste CORS serveur |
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
- **État historique au 12 décembre 2026 :** les constats ci-dessus ne couvraient pas encore l'export ni la clôture de compte.
- **État vérifié le 20 décembre 2026 :** `GET /api/compte/export` produit un export JSON portable (voir `server/routes/compte.js`, `server/services/account-export.js` et `server/tests/account-export.test.js`). `POST /api/compte/cloture` révoque l'accès sans supprimer les données (voir `server/routes/compte.js` et `server/tests/account-closure.test.js`).

La couverture technique d'export et de clôture est désormais **présente et testée**, mais P0-2 reste **partiellement ouvert** tant que les durées de conservation, la portée de l'effacement, les pièces comptables, journaux append-only, sauvegardes et règles d'anonymisation n'ont pas été approuvés par les responsables juridique/DPO. Cette précision est un constat technique, pas une conclusion juridique.


## Constat historique — P0-4 (12 décembre 2026, remplacé par l'état de revue du 20 décembre 2026)

La migration de session était **partielle** à cette date, pas cookie-only :

- `public/js/api.js` lit le jeton actif via `localStorage.getItem('sf_token')`, l'enregistre via `Api.setSession()` et ajoute un en-tête `Authorization: Bearer` aux appels API.
- `server/routes/auth.js` pose en parallèle un cookie de session HttpOnly.
- `server/middleware/auth.js` privilégie le Bearer lorsqu'il est présent et n'utilise le cookie qu'en repli. Les mutations authentifiées uniquement par cookie exigent l'en-tête anti-CSRF `x-requested-with: SamaFacturePro`.
- `server/app.js` émet encore une CSP avec `'unsafe-inline'` dans `script-src` et `style-src`, car les pages contiennent des scripts inline, des gestionnaires `onclick` et des styles inline. Les commentaires de code documentent cette dépendance.

La présence d'un cookie HttpOnly ne clôt donc pas P0-4 tant que le navigateur continue d'utiliser le Bearer stocké dans `localStorage` et que la CSP autorise les scripts inline. La suite du travail nécessite une migration contrôlée du frontend web vers le cookie, une stratégie distincte pour Capacitor/mobile, l'extraction ou le nonce/hash des scripts inline, puis des tests de régression sur les routes authentifiées et la protection CSRF. Aucun de ces changements applicatifs n'est effectué dans cette PR documentaire.


## Constat historique — P0-5 (12 décembre 2026, remplacé par l'état de revue du 20 décembre 2026)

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
- `server/services/backup-offsite.js` permet une réplication S3-compatible intégrée, une relecture distante complète et une vérification SHA-256 ; `server/config/backup.js` conserve l'archive locale si la réplication échoue.
- Cette capacité reste désactivée tant que l'opérateur ne fournit pas un bucket et des secrets réels ; aucune infrastructure distante n'est configurée dans ce dépôt.
- Les politiques de rétention, alertes opérationnelles et restauration réelle depuis le stockage distant restent à configurer et à vérifier par l'administrateur de l'hébergement.
- Le runbook considère la sauvegarde hors site active uniquement après une copie vérifiée, un contrôle de contenu, des alertes et une restauration réelle depuis le bucket vers une base séparée.

Le P0-3 reste **ouvert** : le code de réplication distante et sa vérification SHA-256 existent, mais aucun bucket indépendant, aucune clé réelle, aucune supervision d'exploitation ni restauration depuis un bucket réel n'ont été établis dans cet environnement. Ne pas supprimer ou raccourcir manuellement les archives existantes pendant cette phase de contrôle.

## État de revue technique — 20 décembre 2026

**Base de travail :** `origin/main` synchronisé au commit `31436e33` ; branche dédiée `audit/global-review-20261220-run1`. Les notes datées du 12 décembre ci-dessus décrivent l'état historique à cette date et ne remplacent pas ce relevé courant.

- **P0-2 :** l'export portable (`GET /api/compte/export`) et la clôture (`POST /api/compte/cloture`) sont présents, avec tests d'isolation et de conservation des données. La clôture ne supprime pas les pièces ; les durées légales de conservation et l'anonymisation restent à approuver par le DPO/juridique.
- **P0-4 :** le navigateur same-origin utilise le cookie HttpOnly (pas de Bearer dans `localStorage`), les mutations cookie exigent la protection CSRF, `script-src` n'autorise plus `unsafe-inline`. Le client natif conserve le contrat Bearer ; `style-src 'unsafe-inline'` demeure pour les styles historiques et nécessite une recette visuelle.
- **P0-5 :** le TOTP des administrateurs plateforme est présent (`server/routes/admin.js`, `server/utils/admin-mfa.js`, tests `admin-mfa.test.js`). La branche d'audit ajoute une exigence de confirmation pour les nouvelles inscriptions email/mot de passe ; les comptes antérieurs restent non bloqués et les identités Google vérifiées restent compatibles.
- **Sauvegardes distantes :** `server/services/backup-offsite.js` sait répliquer, relire et contrôler l'empreinte ; l'activation réelle reste opérateur, sans configuration inventée.
- **Vérifications exécutées :** tests ciblés d'authentification/cookie/email : 37 réussis, 0 échec ; tests UI de confirmation email : 2 réussis, 0 échec. La suite complète séquentielle est en cours ; aucun résultat global n'est revendiqué ici.
- **Limites d'environnement :** SMTP et clés de prestataires non configurés ; Redis n'écoute pas sur `localhost:6379` ; Docker daemon indisponible. Aucune sauvegarde distante ou recette matérielle n'a été exécutée.

## État de revue technique — 21 décembre 2026

**Branche :** `audit-technique-20261221` (créée depuis l'état de travail courant).
**Preuve principale :** `docs/RAPPORT_AUDIT_TECHNIQUE.md`.

- **P0-1 (sauvegardes) :** code de réplication distante et vérification SHA-256 en place et testés en local (13 réussis, 0 échec, 5 ignorés sur les 4 fichiers de sauvegarde) ; bucket réel, restauration distante réelle et supervision d exploitation non établis — le risque reste partiellement ouvert.
- **P0-2 (avoir / solde) :** point documenté comme décision métier (`docs/VALIDATION_PAIEMENTS.md` §4) ; non déduit automatiquement du solde — décision à valider par un expert-comptable.
- **P0-3 (juridique) :** marqueurs `[À FOURNIR]` conservés volontairement dans `public/confidentialite.html` et `public/conditions.html` ; validation juridique humaine requise.
- **P0-4 (paiements) :** `/api/abonnement/payer` renvoie 503 (blocage volontaire) ; signatures Wave/PayDunya validées par tests ; aucun paiement réel.
- **P0-4 (mobile) :** le bundle Capacitor local est préparé ; le jeton natif reste Bearer et son stockage sécurisé n'est pas encore validé. La build réelle demande `SUNUPILOT_API_URL` et `ALLOWED_ORIGINS` configurés par l'exploitant.
- **P1-1 (auth) :** mot de passe ≥ 8 caractères, confirmation email obligatoire, TOTP admin, anti-CSRF et révocation `token_version` en place et testés ciblés.
- **P1-3 (attaques) :** `script-src` sans `'unsafe-inline'`, `script-src-attr 'none'` ; `style-src` conserve `'unsafe-inline'` jusqu'à la phase 5 du plan P0-4 (migration des styles JS inachevée). Tests ciblés verts (csp-no-inline-style, csp-no-inline, security-headers, pwa-assets, payments-signature).

Limites de cet audit : suite complète non aboutie dans la fenêtre ; Docker daemon indisponible ; aucun sandbox prestataire ni bucket S3 réel.

## État de revue post-fusion — 21 décembre 2026

**Base de travail :** fusion de la PR #466 (`main` au commit `5adfad72300b57a82ce145733b21a44724f7a1c9`) ; `main` a depuis avancé jusqu'à `92c0992` (PR #467 et #468, hors périmètre de ce relevé). Ce relevé complète celui du 20 décembre ; il ne remplace aucune preuve antérieure.

### P0-3 — Sauvegarde hors site

- **Prouvé :** sauvegarde locale quotidienne chiffrée AES-256-GCM, restauration automatisée d'une archive chiffrée dans une base de test distincte en CI (PR #372), et code de réplication S3-compatible avec relecture distante et contrôle SHA-256 (`server/services/backup-offsite.js`).
- **Non prouvé :** aucun bucket indépendant réel, aucune clé de production, aucune supervision d'exploitation et aucune restauration depuis une copie distante n'ont été établis dans cet environnement. `BACKUP_OFFSITE_ENABLED` reste désactivé par défaut.
- **Statut :** **ouvert**. Le risque de perte définitive demeure si l'hébergement local est perdu.
- **Actions de clôture :**
  1. Provisionner un bucket S3-compatible indépendant de l'hébergeur applicatif, avec rétention et versioning.
  2. Configurer les secrets hors dépôt, puis activer `BACKUP_OFFSITE_ENABLED=true` en préproduction avant la production.
  3. Superviser la réplication : alerte sur échec, contrôle d'empreinte et âge de la dernière copie.
  4. Restaurer réellement une archive depuis le bucket vers une base séparée et archiver le rapport RPO/RTO.
  5. Documenter la rotation des clés sans rendre les archives existantes illisibles (voir P1-9).

### Vérifications locales du 21 décembre 2026

- Suite locale exécutée sur le poste de travail : **156 tests réussis et 3 échecs** (lignes `ok`/`not ok` du rapporteur Node). Les trois échecs sont attribués à l'environnement local :
  - `audit-ledger-professional-events.test.js` : réponse HTTP 500, clé HMAC du journal d'audit absente en local (`AUDIT_LOG_HMAC_KEYRING`) ;
  - `facture-pdf.test.js` (2 tests) : réponse HTTP 502, worker PDF/Chromium et Redis indisponibles sur cette machine.
- Ces résultats ne constituent pas une validation CI. L'état réel des contrôles doit être lu dans l'onglet **Actions** du dépôt pour le commit de `main` concerné (`5adfad72` pour la PR #466, `92c0992` pour l'état actuel).
- Tests ciblés d'authentification, de cookie, de vérification e-mail et de Socket.IO exécutés séparément : réussis dans la limite des mêmes dépendances d'environnement.

### Limites d'environnement constatées

- Redis n'écoute pas sur `localhost:6379` : limiteurs distribués, sessions Socket.IO multi-instances et files PDF non testables localement.
- Docker daemon indisponible : `docker compose config`, construction d'image et healthchecks non exécutés ici.
- SMTP non configuré : aucun envoi réel d'e-mail ; les parcours sont couverts par des mocks et `SAMAFACTURE_TEST_EMAIL_VERIFICATION`.
- Aucune clé sandbox Wave / PayDunya / Orange Money : les parcours prestataires restent à valider en staging (voir `docs/VALIDATION_PAIEMENTS.md`).
- Aucune recette matérielle iOS/Android : P0-4 et P1-11 restent partiels.

### Conclusion de revue

La plateforme est **techniquement viable pour une préproduction avec réserves**. Elle n'est **pas déclarée prête pour une ouverture commerciale** tant que P0-1 et P0-3 ne sont pas clos, que les validations DPO/juridique de P0-2 ne sont pas obtenues et que la recette de staging (Redis, SMTP, sandbox paiements, restauration distante, appareils physiques) n'a pas été exécutée et archivée.

## Audit technique du 22 décembre 2026 — correctifs et points ouverts

**Branche :** `audit-technique-20261221`. Aucun commit, push, PR, fusion ou déploiement effectué dans cette passe. Aucune modification de `main`, des migrations existantes ou des données de production.
**Preuves :** `docs/RAPPORT_AUDIT_TECHNIQUE.md` §11.3 (suite complète), §12.1 (correctifs) et §13 (risques résiduels).

### Corrigés et couverts par un test de non-régression

Chaque anomalie a été reproduite sur le code d'origine (rejeu de `git show HEAD:...` hors dépôt, ou fichiers serveur remis temporairement à `HEAD` puis restaurés à l'identique par contrôle SHA-256) avant correctif.

- **P0 frontend — encaissement :** la modale vidait `#pay-facture-id` juste après l'avoir rempli (`reset()` après assignation) ; le POST partait sur `/factures//paiements`. Corrigé dans `public/js/pages/factures.js` ; test `billing-ui-regressions.test.js`.
- **P1 frontend — total hors ligne :** la TVA était calculée sur le HT brut au lieu du HT net de remise ; la remise est maintenant répartie au prorata avant TVA, comme le serveur (10 800 → 10 620 sur 10 000 HT à 18 % avec 1 000 de remise). Corrigé dans `public/js/api.js` ; test `offline-mode.test.js`.
- **P1 frontend — devise :** liste et détail affichaient la devise courante de l'utilisateur au lieu de celle, figée, du document. Corrigé dans `public/js/billing-ui.js` et `public/js/pages/facture-detail.js` ; test `billing-ui-regressions.test.js`.
- **P2 frontend :** label `date_validite` associé, `min="0"` et bornage des montants négatifs (remise, livraison) dans l'aperçu et le payload ; test `nouvelle-facture-accessibility.test.js`.
- **P1 backend — acomptes :** un acompte déjà encaissé était déduit une seconde fois du solde disponible (déjà compris dans `factures.montant_paye`) ; seuls les acomptes `a_encaisser` réservent désormais. Test `professional-deposits-payment-links.test.js`.
- **P2 backend — liens de paiement :** refusés (404) sur un devis ou une facture annulée. Même test.
- **P2 backend — dépenses :** montant négatif/non numérique et date impossible refusés en 400 (au lieu d'enregistrer 0 ou de provoquer un 500 MySQL). Tests `validation-update.test.js`.
- **P2 backend — webhook Wave :** secret absent → rejet propre (401) au lieu d'une exception (500). Test `payments-signature.test.js`.
- **P2 backend — API publique :** remise/frais invalides → 400 au lieu de 500. Test `public-api-currency.test.js`.
- **P2 backend — dashboard :** `top_clients` et `top_produits` excluent les factures annulées, comme les autres agrégats. Test `rapports.test.js`.
- **Documentation OpenAPI :** `facture_personnalisation` décrite conformément au comportement réel d'un PUT complet (omettre le champ l'efface).

### Vérifications exécutées

- Suite complète : **1114 tests, 1106 réussis, 2 échecs, 6 ignorés** (~38,5 min). Les 2 échecs sont qualifiés environnement local : `account-export` (table résiduelle `pro_avoir_lignes`) et export PDF du journal d'audit (message Puppeteer trompeur sur Windows ; relancé isolément : 6/6 réussis). Aucune autre régression.
- ESLint 10.15.0 sur les 19 fichiers modifiés : 0 erreur ; `node --check` : 0 échec ; tests ciblés : 64/64 (sans base) et 19/19 (avec base) après correctif.

### Ouverts / à arbitrer (non corrigés)

- **Idempotence API publique :** une même `Idempotency-Key` avec un corps différent rejoue la première facture sans conflit. Nécessite une empreinte de requête (migration additive sur `factures` ou réutilisation d'`idempotency_receipts`) — décision de schéma à valider.
- **`total_ligne` :** calculé hors remise et arrondi par ligne ; sémantique d'affichage à qualifier avant toute modification.
- **Cookie historique `sf_token` :** encore accepté en production, ce qui contourne la protection `__Host-` ; durcissement = changement de contrôle de sécurité à décider explicitement (un test existant l'affirme volontairement).
- **Écritures système futures :** `postSystemEntry` n'applique pas `assertNotFuture`, contrairement aux écritures manuelles.
- **Relevé client :** les paiements de factures annulées restent agrégés ; le solde peut être négatif après annulation d'une facture payée (remboursement dû ou bug à qualifier).
- **`X-Forwarded-For` :** comportement non modifié à l'aveugle, à vérifier en staging derrière le reverse-proxy.
- **Déjà bloqués, inchangés :** sauvegarde hors site réelle (pas de bucket), domaine mobile `votredomaine.com`, paiements sandbox réels, SMTP réel, recette matérielle iOS/Android, validation juridique et comptable.
---

## Mise à jour du suivi mobile — 23 décembre 2026

Branche de travail : fix/mobile-bundled-runtime-20261223.

- Capacitor utilise les ressources web locales de mobile/www/ ; aucun server.url distant n'est livré dans capacitor.config.json.
- Le build exige SUNUPILOT_API_URL (HTTPS public) et la configuration serveur ALLOWED_ORIGINS doit inclure capacitor://localhost et https://localhost, en plus des origines web légitimes.
- La pré-vérification contrôle le bundle, l'ordre de chargement de native-config.js, le précache et la cohérence des caches.
- En attente de validation CI sur le commit final ; aucune compilation native, aucun test sur appareil physique ni aucun déploiement réel n'a été effectué.
- Les risques liés au stockage Bearer natif, à la recette matérielle et à la réduction de style-src unsafe-inline restent ouverts.
- Les parcours de retour de paiement et d'espace client utilisent maintenant `public/js/api-url.js` afin de joindre le endpoint configuré dans la WebView ; le résolveur est inclus dans le shell PWA v19. La vérification CI sur le commit final reste à confirmer.
- Le skill Unslop et ses références/scripts sous licence CC BY 4.0 sont versionnés dans `.agents/skills/unslop/` ; `AGENTS.md` l'impose pour les travaux de présentation UI.
