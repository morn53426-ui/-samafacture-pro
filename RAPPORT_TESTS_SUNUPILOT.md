# Rapport de tests SUNUPILOT

## Tests validés récemment

- PDF facture/devis : 11/11.
- Champs facture responsive : 4/4.
- Essai gratuit : 6/6.
- ESLint ciblé PDF : 0 erreur.
- Health API locale : HTTP 200.

## Tests validés depuis le dernier rapport

- Sécurité, authentification, CSRF, SSRF, webhooks et isolation tenant : **40/40 réussis**.
- Facturation, TVA, factures récurrentes, paiements, règlements, remboursements et comptabilité : **72/72 réussis**.
- PDF facture/devis et impression : **11/11 réussis** sur la suite ciblée.

## Limites restantes

- Les tests PDF sont longs et dépendent de Chromium.
- La compatibilité Node 22 n'est pas encore exécutée dans la CI actuelle.
- La restauration depuis un stockage hors hôte n'est pas reproduite dans ce lot.
- La recette sur téléphone physique reste à faire.

## Règle

Aucun test interrompu ou non exécuté n'est présenté comme réussi.
