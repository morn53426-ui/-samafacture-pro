# Index des rapports SUNUPILOT

Ce fichier distingue les rapports techniques internes des rapports métier visibles dans l'application.

## Rapports métier — visibles dans l'application

Point d'entrée unique : `public/rapports.html`

- Vue d'ensemble des paiements et dépenses
- Ventes par jour, semaine, mois, année, client ou produit
- TVA inscrite sur les factures
- Écart paiements/dépenses
- Export CSV
- Export Excel selon le plan

## Rapports techniques — internes uniquement

| Document | Domaine | Statut |
|---|---|---|
| `AUDIT_GLOBAL_SUNUPILOT.md` | Architecture | Actif |
| `PLAN_MODERNISATION_SUNUPILOT.md` | Plan technique | Actif |
| `REGISTRE_ANOMALIES_SUNUPILOT.md` | Risques et anomalies | Actif |
| `RAPPORT_SECURITE_SUNUPILOT.md` | Sécurité | Actif |
| `RAPPORT_TESTS_SUNUPILOT.md` | Tests | Mis à jour |
| `ROADMAP_PRODUIT_SUNUPILOT.md` | Produit | Actif |
| `SUIVI_PULL_REQUESTS_SUNUPILOT.md` | Développement | Actif |
| `RAPPORT_MANQUEMENTS_2026-12-04.md` | Audit historique | Local uniquement |
| `PLAN_MISE_A_JOUR_SANS_REGRESSION_2026-12-04.md` | Plan historique | Local uniquement |

## Règle de présentation

Les utilisateurs finaux ne doivent voir que `Rapports` dans l'application. Les audits, risques, tests CI et rapports de sécurité restent dans la documentation interne et ne sont pas ajoutés au menu utilisateur.
