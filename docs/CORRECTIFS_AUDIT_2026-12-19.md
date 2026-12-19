# Correctifs de l'audit approfondi — état au 19/12/2026

Branche : `fix/audit-approfondi-security-reliability` (aucun déploiement, `main` intacte).

## Jetons publics et privés (QR codes)
- **QR code** → `/verifier.html?id=&code=` (code court du document). Ouvre uniquement `/api/public/verifier` : émetteur, numéro, date, devise, montants, statut, heure. Jamais de coordonnées client ni bancaires.
- **Consultation détaillée** → `/consulter.html?id=&code=<jeton privé>`. Jeton de 32 octets aléatoires (64 hex), empreinte SHA-256 seule stockée (`facture_acces_publics`), expiration `INVOICE_ACCESS_TTL_DAYS` (30 j par défaut, 1–365), révocable.
- Émission : `POST /api/factures/:id/acces-public` (le jeton n'est affiché qu'une fois) ; révocation : `DELETE /api/factures/:id/acces-public`. E-mails d'envoi, relances, factures récurrentes et partage WhatsApp émettent un jeton dédié.
- **Transition** : les anciens liens `consulter` fondés sur le code du QR sont refusés (404) ; le propriétaire renvoie un nouveau lien. Les QR déjà imprimés continuent de fonctionner pour la vérification.
- La consultation ne renvoie plus banque, RIB, e-mail ni téléphone du client. Réponses publiques : `Cache-Control: no-store`, `Referrer-Policy: no-referrer`. Limiteur : 60 tentatives/15 min/IP, compteur partagé via Redis si `REDIS_URL` est défini.
- Limite connue : un lien privé reste valable jusqu'à expiration ou révocation ; le code court du QR ne peut pas être « révoqué » sans réimprimer le document.

## Règles de statut des factures (`server/services/invoice-status.js`)
- Montant encaissé ≥ total (total > 0) → `payee`, même si un statut contradictoire est demandé (la réponse porte `statut_corrige: true`).
- Montant < total → jamais `payee` ; un remboursement ramène à `en_attente`/`en_retard`.
- `annulee` : état explicite ; les paiements restent enregistrés ; la réactivation d'une facture soldée redonne `payee`.
- Comparaisons en centimes entiers. Applicable à : changement manuel de statut, paiement manuel, acompte, webhook de checkout, remboursement.
- Concurrence : verrou `FOR UPDATE` existant + champ optionnel `statut_attendu` (409 `STATUT_MODIFIE`).
- Limite : les avoirs (`pro_avoirs`) restent des documents distincts qui ne modifient pas `montant_paye` ni le statut.

## Sauvegardes : voir `BACKUP_RESTORE_GUIDE.md`.
## Documents juridiques : voir `LEGAL_A_COMPLETER.md`.

## Variables d'environnement nouvelles
`INVOICE_ACCESS_TTL_DAYS`, `BACKUP_S3_*`, `BACKUP_OFFSITE_REQUIRED`, `BACKUP_OFFSITE_DEEP_VERIFY`, `BACKUP_ALERT_EMAIL`, `BACKUP_ALERT_MIN_INTERVAL_HOURS`, `OPS_ALERT_EMAIL`, `RESTORE_CONFIRM_DB` (voir `.env.example`).

## Migration
Schéma v33, additive : tables `facture_acces_publics` et `backup_runs`. Aucune donnée existante modifiée. Rollback : ne pas déployer le code ; les tables inutilisées sont inoffensives.

## Tests ajoutés
`qr-privacy`, `invoice-status-rules`, `money-cents`, `backup-offsite`, `backup-retention-offsite`, `backup-offsite-failure`, `restore-integrity` (+ adaptations de tests existants). Exécution : `cd server && npm test` (MySQL requis).

## Non traité dans cette PR (à planifier)
- **Session par cookie / CSP sans `unsafe-inline`** : le serveur gère déjà le cookie HttpOnly + en-tête anti-CSRF ; le frontend stocke encore `sf_token` dans localStorage. La migration web (phases B–D du plan #377, PR #394) et le retrait de `unsafe-inline` (≈40 scripts inline, ≈121 attributs `on*`, ≈444 `style=`) exigent des essais navigateur non réalisables ici.
- **Journal d'audit** (HMAC, séquences, points de contrôle externes), **supervision du worker PDF** (heartbeat, file), **audit multi-tenant exhaustif**, **revue Wave/PayDunya**, **vérification e-mail** : non revus en profondeur ; des tests et PR existent déjà (#240-#350, #269/#270).
- Test de restauration réel depuis un vrai stockage S3 : nécessite vos identifiants.

## Résultats réels des tests (exécution locale, MariaDB 10.11 — CI = MySQL 8.0)
`node --test --test-concurrency=1 tests/*.test.js` : 1041 tests, **1032 réussis, 7 échecs**, 0 annulé.
- 4 échecs PDF (Puppeteer : polices externes bloquées par le réseau du bac à sable) — environnement.
- 3 échecs de tests de chaîne de migration/schéma historiques : différence de représentation des valeurs par défaut de colonnes entre MariaDB et MySQL (`"'not_started'"` vs `not_started`) — environnement ; à confirmer sur la CI MySQL 8.
- ESLint 10.15.0 (version de la CI) : propre sur les fichiers modifiés. Gitleaks, `npm audit`, Docker et workflows GitHub Actions : **non exécutés ici**.
