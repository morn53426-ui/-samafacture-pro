# Plan de modernisation SUNUPILOT

## Priorités

- **P0** : sécurité, isolation multi-tenant, intégrité des données, sauvegardes et régressions.
- **P1** : facturation, TVA, paiements sandbox, abonnements et essai de 7 jours.
- **P2** : UX/UI responsive, PDF, impression et accessibilité.
- **P3** : CRM, stocks, achats et automatisations réellement testés.
- **P4** : IA contrôlée, internationalisation et intégrations.
- **P5** : performance, observabilité, charge et scalabilité.

## Méthode

Chaque lot doit avoir sa branche, son analyse d'impact, ses tests, son rollback et sa PR. Aucune fusion ou migration destructive sans autorisation explicite.

## Prochain lot

Revue des routes multi-tenant et tests d'accès croisé, sans modification de données de production.
