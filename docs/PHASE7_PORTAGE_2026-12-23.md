# Portage Phase 7 — facturation / 23 décembre 2026

## Portée

Ce portage est construit sur le commit main `3c6c6815509599650483f0157331142ca9348db6` (et non sur l'ancien instantané PR234).

Les protections déjà présentes sur main sont conservées :
- codes QR de vérification minimale séparés des jetons privés de consultation ;
- jetons privés aléatoires stockés sous forme hachée, expirables et révocables ;
- contrôles existants sur les checkouts actifs avant annulation et sur les transitions comptables.

## Modifications apportées

### Instantanés documentaires
- Ajout de `facture_document_snapshots`, table isolée de la table `factures` pour éviter l'exposition des coordonnées privées par les routes qui sérialisent `SELECT *`.
- Instantané sur création manuelle, API publique, génération récurrente, duplication et conversion devis → facture.
- Capture des champs documentaires, de l'identité émetteur, du client, des paramètres de modèle/personnalisation et des lignes imprimées.
- Le détail authentifié et la consultation client utilisent l'instantané quand il existe.
- Les coordonnées bancaires restent exclues de la réponse publique de consultation.
- Les documents antérieurs à la migration restent lisibles avec le comportement historique ; aucune reconstruction trompeuse des anciennes données n'est effectuée.

### Statuts
- Ajout d'un service commun de calcul du statut à partir du total, du montant payé, de l'échéance et de la date locale de l'entreprise.
- Application aux listes et détails de factures, au tableau de bord, à la vérification QR et à l'API publique de lecture.
- Les calculs de lecture ne modifient pas la base de données.
- Le statut documentaire `annulee` et les statuts de devis sont conservés.

### Base de données
- Version de schéma portée à 37.
- Création idempotente de la table dédiée via `runMigrations`.
- Mise à jour du schéma d'initialisation `schema.sql`.

## Tests ajoutés

- tests unitaires de calcul des statuts ;
- tests unitaires de filtrage/lecture d'instantanés et de liste blanche de champs ;
- test d'intégration couvrant la modification des profils après émission, le statut en retard et le filtre de liste.

Les tests d'intégration nécessitent l'environnement MySQL du projet. Ils doivent être exécutés par la CI de la Pull Request puis dans un environnement local de test avant fusion.

## Limites explicites

- Les anciennes factures sans ligne dans `facture_document_snapshots` ne sont pas rétro-remplies avec les profils actuels.
- Aucun nouveau comportement fiscal, d'avoir ou de remboursement n'est inventé dans ce portage.
- Les workflows existants de remboursement/annulation sont conservés et ne sont pas remplacés.
- La PR ne doit être fusionnée qu'après réussite de la CI et validation d'une migration sur une copie de la base.
