# Audit global SUNUPILOT

Date : 2026-12-04
Branche audit : `feat/trial-7-days-20261204`

## Périmètre

Frontend HTML/CSS/JavaScript, backend Node.js/Express, MySQL, authentification, isolation tenant, facturation/TVA, PDF, Docker, paiements sandbox, PWA/mobile et tests.

## État vérifié

- Backend Node.js + MySQL opérationnels localement.
- Health API locale : HTTP 200.
- Isolation par `req.tenantId` présente sur les routes principales clients, factures, dépenses, dashboard et assistant.
- Génération PDF couverte par les tests Puppeteer ; délai du premier rendu corrigé de 20 à 45 secondes.
- Champs Qté/Prix U./TVA corrigés sur les cartes mobile.
- Essai gratuit des nouveaux comptes aligné sur 7 jours côté serveur, interface et tests.

## Risques à traiter par lots

1. P0 : vérifier exhaustivement toutes les jointures et routes tenant restantes.
2. P1 : valider les calculs TVA, arrondis, avoirs, acomptes et paiements partiels avec un professionnel OHADA.
3. P1 : vérifier les paiements sandbox et l’idempotence des webhooks.
4. P2 : compléter la recette responsive 320/375/768/1024 px.
5. P3-P5 : architecture, modules professionnels, IA, internationalisation et performance.

Les éléments non reproduits ne sont pas déclarés corrigés.
