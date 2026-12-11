# Registre des tests de régression — SamaFacture-Pro

Date de mise à jour : 11 décembre 2026  
HEAD de référence `main) : `59a4a383c2717dec488174dd0fb2f9bed2da8651`

## Règle de preuve

Un test est déclaré réussi uniquement lorsque le run GitHub Actions correspondant au SHA exact affiche `status=completed` et `conclusion=success`. Une description de PR, un run réussi sur un ancien commit ou un workflow d’une branche parente ne vaut pas validation du HEAD courant.

Aucun test local n’a été exécuté pendant cette session, faute de clone et de runtime de test attachés à cette exécution.

## CI confirmée sur les HEAD exacts

| PR | SHA | Tests automatisés | ESLint | Audit statique | ZIP source | Autre |
|---|---|---|---|---|---|---|
| #240 | `5bf202a141e088845b1737c7350b2c5b75bd7b10` | succès | succès | succès | succès | détection de secrets : succès |
| #301 | `0641b72a8699791857fedb6eab88d7fd486cf85c` | succès | succès | succès | succès | — |
| #326 | `b2f69d8e141dc06439a410f10cbba37d84055cb5` | succès | succès | succès | succès | — |
| #327 | `1e517f610d2b14cfcfecf07e09ba2ffa2cf767f2` | succès | succès | succès | succès | — |
| #328 | `cf6fdb685c7ecef5a8ca8a232ec96711345bb079` | succès | succès | succès | succès | — |
| #329 | `a8ec60c5abfebb543721b35b41d5017a5392b52e` | succès | succès | succès | succès | — |
| #330 | `cceab113eaf7eead98afb537b2cbbd1ef9d9d2bf` | succès | succès | succès | succès | — |
| #331 | `0d596765db5e2ea86b1b9b085d254fc27fb43589` | succès | succès | succès | succès | — |
| #332 | `2d2008c1e997ddc7f54ffa3433d88d54b252d740` | succès | succès | succès | succès | — |

Les identifiants de run correspondants sont listés dans `docs/PR_TRACKING.md`.

## Périmètres de test déduits des fichiers modifiés

Les comparaisons de fichiers confirment que les lots concernés touchent les composants suivants :
- #240 : migrations du registre, HMAC, endpoints du registre, journalisation auth/client/facture, UI professionnelle et PDF.
- #301 : comptes SQL, migrations, Compose, sauvegardes/restauration, alertes de sécurité, registre et verrous produit.
- #326 : API publique et factures récurrentes.
- #327 : dépenses, abonnements et webhooks paiement.
- #328 : acomptes et remboursements.
- #329 : avoirs, liens de paiement et caisse.
- #330 : configuration des prestataires marchands.
- #331 : démarrage/expiration des essais gratuits.
- #332 : concurrence Google et expirations d’essais.

La présence d’un fichier de test dans une PR ne prouve pas que chaque cas métier de la liste ci-dessous est effectivement couvert. Consulter les logs et fichiers de tests de chaque HEAD avant de cocher les cas.

## Matrice de recette à conserver

| Domaine | Cas de non-régression exigé | État dans ce contrôle |
|---|---|---|
| Audit financier | append-only, HMAC, ordre concurrent, atomicité transactionnelle | CI des lots #240/#301–#332 verte ; revue de code à poursuivre |
| Isolation tenant | lecture/écriture/export cross-tenant refusés | non certifié exhaustivement |
| SQL | runtime sans DDL, migration séparée, backup séparé | tests CI des lots présents ; configuration de production non inspectée |
| Sauvegardes | dump chiffré, intégrité, restauration isolée, refus base non vide production | anciens runs de #244 documentent ce scénario ; revalidation sur HEAD intégré requise |
| Paiements | webhook rejoué, idempotence, timeout, réponse ambiguë, concurrence | CI #327–#330 verte ; examen des assertions détaillées restant nécessaire |
| Avoirs | lien d’origine, plafonds, cumul des remboursements et journalisation | PR #329 CI verte ; recette comptable non effectuée ici |
| Abonnements | Standard/Pro/Entreprise, essai de 7 jours, expirations concurrentes | CI #331/#332 verte ; matrice de tarifs complète non certifiée |
| PDF | A4, pagination, en-têtes répétés, impression Safari | traces documentaires historiques ; recette navigateur actuelle non exécutée |
| Responsive | 320 à 1920 px, pas de débordement horizontal, données extrêmes | tests visuels historiques documentés ; pas de nouvelle recette locale |
| Accessibilité | clavier, libellés, contrastes, thèmes clair/sombre | résultats historiques décrits dans des PR ; HEAD de référence à revalider |
| Docker | MySQL, Redis, Nginx, app, PDF worker, backup worker | CI ciblée présente ; démarrage local actuel non exécuté |
| Package ZIP | sources, manifests, absence de secrets et fichiers interdits | ZIP des HEAD listés : workflows réussis |
| Dépendances | `npm audit`, Knip, lint, références frontend | audit statique/lint/ZIP des HEAD listés : workflows réussis ; détail des sous-étapes à contrôler |

## Contrôles à exécuter après mise à jour de base

1. `npm ci`, tests Node.js et intégration MySQL sur le SHA exact.
2. Tests de course MySQL pour transitions d’abonnement, produits, factures, remboursements et webhooks.
3. `npm audit`, Knip, détection de duplication, références frontend, lint et Gitleaks.
4. ZIP source et contrôle de son contenu.
5. Démarrage Docker isolé : MySQL, Redis, app, Nginx, PDF worker et backup worker.
6. Sauvegarde chiffrée de test puis restauration dans une instance isolée non vide et vide, selon les politiques attendues.
7. Recette PDF A4 et impression Safari sur modèles facture/devis, données longues et multipages.
8. Recette responsive/accessibilité sur largeurs et thèmes prévus.

## Conditions de réussite

- Chaque run doit être associé au SHA exact et à la base exacte.
- Aucun test ne doit utiliser un compte marchand réel ni appeler un endpoint de paiement réel.
- Les bases et volumes de production ne doivent jamais être montés ou restaurés dans les tests.
- Les fixtures et clés de test doivent être dédiées, sans secret de production.
- Tout test ignoré ou non exécuté doit rester explicitement identifié comme tel.


## Mise à jour — essais gratuits, Google et concurrence (11 décembre 2026)

La politique actuellement présente dans `main` est `TRIAL_DAYS = 7`. La branche #341 a été examinée sur son contenu exact :
- `server/utils/free-trial.js` : `TRIAL_DAYS = 7`.
- `server/routes/auth.js` : insertions email/Google en `INTERVAL 7 DAY), métadonnées d’audit `duration_days: 7`.
- `server/tests/free-trial.test.js` : attentes de 7 jours.
- `server/tests/google-account-concurrency.test.js` : test de création Google, événement d’audit et durée attendue de 7 jours.

La comparaison entre #332 et #341 confirme que les mêmes deux fichiers de test sont conservés ; les assertions de durée et les intitulés sont alignés de 15 à 7 jours. #341 inclut le correctif de code de #339.

CI observée :
- #339 HEAD `4f02bf6653faf1f3b5545bba2527b1f63c535783` : 4 workflows sur 4 terminés en succès.
- #341 HEAD `c0a97b9108b4fba6e873108c8fbf3d0d1c0b49d4` : 5 workflows sur 5 terminés en succès, dont détection de secrets.
- #332 HEAD `2d2008c1e997ddc7f54ffa3433d88d54b252d740` : 4 workflows sur 4 terminés en succès, mais avec les assertions historiques de 15 jours.

Scénarios à maintenir simultanément :
1. Standard, Pro et Entreprise : exactement 7 jours pour les nouveaux comptes.
2. Inscriptions par mot de passe et Google : même durée et mêmes dates UTC.
3. Un seul démarrage d’essai et un seul événement d’audit pour les créations concurrentes.
4. Deux expirations simultanées : une seule transition et un seul événement d’expiration.
5. Changement de formule pendant l’essai : ne pas réinitialiser la date de fin.
6. Comptes historiques : conserver leur date de fin initiale ; aucune migration rétroactive ne doit raccourcir un essai déjà attribué.
7. Après expiration : retour au plan Gratuit et refus d’une réactivation directe sans paiement/autorisation.
8. Aucune carte bancaire ni aucun paiement réel pendant les tests.

Recommandation : utiliser #341 comme branche de tests consolidée pour le cycle de vie à 7 jours, sans fusionner #332 en parallèle. Les tests doivent être relancés si la base de la chaîne change.
