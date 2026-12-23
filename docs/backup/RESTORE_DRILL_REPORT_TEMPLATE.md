# Procès-verbal — exercice de restauration hors site

> À compléter après un exercice réel depuis le bucket indépendant. Ne jamais joindre de secret, clé de chiffrement, mot de passe, donnée client réelle ou export complet de production à ce rapport.

## 1. Identification de l’exercice

| Champ | Valeur |
|---|---|
| Date / heure UTC | [À compléter] |
| Opérateur responsable | [À compléter] |
| Environnement source | [Staging / Production — préciser] |
| Fournisseur S3 compatible | [À compléter] |
| Région / bucket / préfixe | [Sans identifiants] |
| Base cible isolée | [Nom de la base de test] |
| Base cible confirmée distincte de la production | [Oui / Non] |
| Approbateur | [À compléter] |

## 2. Archive distante contrôlée

| Contrôle | Résultat |
|---|---|
| Clé objet | [À compléter] |
| Nom de l'archive | [À compléter] |
| Horodatage de sauvegarde UTC | [À compléter] |
| Taille distante | [Octets] |
| SHA-256 annoncé par le manifeste | [64 caractères hexadécimaux] |
| SHA-256 après relecture/téléchargement | [64 caractères hexadécimaux] |
| Empreintes identiques | [Oui / Non] |
| Archive chiffrée `.sql.gz.enc` | [Oui / Non] |
| Résultat de `npm run backup:offsite:check` | [Code retour + date/heure] |

Ne pas valider l'exercice si l'empreinte ne correspond pas, si l'archive n'est pas déchiffrable ou si la cible n'est pas isolée.

## 3. Mesure RPO

- Heure UTC du point de défaillance simulé : [À compléter]
- Heure UTC de la sauvegarde restaurée : [À compléter]
- **RPO observé** = point de défaillance simulé − horodatage de la sauvegarde : [Heures / minutes]
- RPO maximal approuvé par l'entreprise : [À définir]
- Résultat : [Conforme / Non conforme]

Le RPO est la quantité maximale de données susceptibles d'être perdues, mesurée ici par l'âge du dernier point de sauvegarde disponible au moment du scénario.

## 4. Mesure RTO

| Étape | Heure UTC |
|---|---|
| Début de l'exercice / détection | [À compléter] |
| Téléchargement distant terminé | [À compléter] |
| Vérification SHA-256 terminée | [À compléter] |
| Restauration MySQL terminée | [À compléter] |
| Contrôles fonctionnels terminés | [À compléter] |
| Service de test déclaré utilisable | [À compléter] |

- **RTO observé** = heure de service de test utilisable − heure de début de l'exercice : [Minutes]
- RTO maximal approuvé par l'entreprise : [À définir]
- Résultat : [Conforme / Non conforme]

Le RTO ne s'arrête pas à la fin de l'import SQL : il s'arrête lorsque les contrôles minimaux et l'accès à l'application restaurée sont concluants.

## 5. Contrôles après restauration

- [ ] La base cible était vide avant l'import.
- [ ] La restauration a utilisé la clé de chiffrement conservée hors du VPS et hors du bucket (ne jamais reporter cette clé ici).
- [ ] L'import s'est terminé sans erreur.
- [ ] Les tables et index attendus sont présents.
- [ ] Les nombres de lignes des tables critiques ont été comparés aux valeurs de référence disponibles.
- [ ] Les factures, avoirs, paiements et soldes d'un jeu de données de test ont été contrôlés.
- [ ] Les documents/PDF et les pièces nécessaires sont accessibles ou leurs limites sont documentées.
- [ ] L'application de test démarre et les parcours critiques sont utilisables.
- [ ] Aucun service restauré n'envoie d'e-mail, de webhook ni de paiement réel.
- [ ] La base isolée et les fichiers temporaires ont été conservés ou supprimés selon la procédure approuvée.

## 6. Décision

- Résultat global : [RÉUSSI / ÉCHEC / PARTIEL]
- Écarts constatés : [À compléter]
- Actions correctives, responsable et échéance : [À compléter]
- Emplacement des preuves expurgées : [À compléter]
- Validation du responsable d'exploitation : [Nom / date]
- Validation métier/comptable si requise : [Nom / date]

**Règle :** ne clôturer le risque de sauvegarde hors site qu'après un exercice réussi depuis une archive réellement stockée dans le bucket indépendant, avec RPO/RTO mesurés et preuve conservée.
