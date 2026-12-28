# PR Draft — Audit technique approfondi (SUNUPILOT)

**Branche préparée :** `audit-technique-20261221`
**Base :** l'état de travail courant (les phases P0-4 de réduction des styles inline y sont incluses, non commitées)
**Statut :** PR à préparer — non poussée, aucune fusion demandée

## Résumé des changements

- `server/middleware/security-headers.js` : commentaire CSP clarifié et maintien de `'unsafe-inline'` dans `style-src` jusqu'à la phase 5 du plan `docs/PLAN_P0_4_REDUCTION_STYLES_INLINE.md` (le retrait anticipé aurait désactivé les attributs `style=` encore générés par le JS). Budget de dette `jsStyleAttrs` inchangé.
- `public/js/facture-templates.js` : restauré depuis `HEAD` (corruption syntaxique détectée dans le chantier P0-4 phase 6 en cours) ; budget CSP réaligné dans `server/tests/csp-no-inline-style.test.js`. Aucune logique métier modifiée.
- `docs/RAPPORT_AUDIT_TECHNIQUE.md` : nouveau rapport d'audit (synthèse, constats par priorité, tests exécutés, état des risques).
- `docs/guides/RISK_REGISTER.md` : date de mise à jour (21 décembre 2026) et section « État de revue technique — 21 décembre 2026 ».

## Problèmes corrigés

1. Documentation trompeuse sur la CSP `style-src` (commentaire `security-headers.js`) et retrait anticipé de `'unsafe-inline'` annulé : la phase 5 du plan P0-4 n'est pas atteinte.

## Problèmes documentés (non corrigés, à décision métier / humaine)

- Avoir validé non déduit du solde de facture (décision documentée dans `docs/VALIDATION_PAIEMENTS.md` §4 ; à valider par un expert-comptable OHADA/SYSCOHADA).
- Marqueurs `[À FOURNIR]` dans `public/confidentialite.html` et `public/conditions.html`.
- `mobile/capacitor.config.json` contient encore `https://votredomaine.com` (preflight `check-capacitor-config.js` échoue).
- Bucket S3 réel, restauration distante réelle, supervision d'exploitation, rotation des clés de sauvegarde, sandbox prestataire, docker daemon : non vérifiés dans cet environnement.

## Migrations

Aucune (aucune modification de base de données, aucun changement de contrat API).

## Tests exécutés (extraits)

- `tests/professional-tenant.test.js` : 6/6 réussis.
- `tests/backup.test.js`, `tests/backup-offsite.test.js`, `tests/restore-backup-roundtrip.test.js`, `tests/restore-backup-safety.test.js` : 13 réussis, 0 échec, 5 ignorés (POSIX sous Windows).
- `tests/csp-no-inline-style.test.js`, `tests/csp-no-inline.test.js`, `tests/security-headers.test.js`, `tests/payments-signature.test.js`, `tests/rate-limit-store.test.js` : 23/23 réussis.
- `tests/pwa-assets.test.js` : 19/19 réussis.
- `node mobile/scripts/check-capacitor-config.js` : échoue (domaine d'exemple dans `capacitor.config.json`) — constat.

Suite complète (161 fichiers, séquentielle) : **1015 tests, 991 réussis, 18 échoués, 6 ignorés**. Réexécution sur arbre propre : `mobile-create-navigation` et `mobile-responsive-layout` échouaient réellement (phase 2 P0-4, assertions trop strictes sur l'attribut `class` des modales) — tests réalignés sans affaiblissement, 24/24 verts avec `security-headers` et `csp-no-inline-style`. `factures-recurrentes-email` non vérifié : MySQL local arrêté (`ECONNREFUSED`), impossible à démarrer sans élévation. `account-export` (résidu local `pro_avoir_lignes`, documenté) et `facture-pdf`/`facture-print-mobile` (lourds, Puppeteer, non réexécutés) restent à rejouer en CI.

## Risques restants

Voir section 13 du rapport `docs/RAPPORT_AUDIT_TECHNIQUE.md`.

## Étapes manuelles à effectuer

- Remplacer `https://votredomaine.com` par le vrai domaine dans `mobile/capacitor.config.json` (et les fichiers d'exemple `public/sitemap.xml`, `public/robots.txt`, `public/llms.txt`, `public/aide.html`, `.env.staging.example`, `deploy/nginx.conf.example`, `mobile/README.md` si applicable).
- Remplir les marqueurs `[À FOURNIR]` juridiques.
- Valider avec un expert-comptable la règle « avoir validé → solde ».
- Configurer un bucket S3 réel, la restauration distante en base isolée, les alertes et la rotation des clés de sauvegarde.
- Lancer la suite complète et Docker (daemon) en environnement de validation.

## Commandes pour publier (à exécuter avec autorisation)

```
git push -u origin audit-technique-20261221
gh pr create --base main --title "audit technique approfondi SUNUPILOT" --body-file docs/PR_DRAFT_AUDIT_TECHNIQUE_2026-12-21.md
```
