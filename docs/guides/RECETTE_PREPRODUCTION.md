# Recette de préproduction — SamaFacture Pro

Ce document décrit le contrôle à réaliser sur un environnement **staging séparé** avant toute fusion vers `main` ou mise en production. La réussite de GitHub Actions ne remplace pas cette recette manuelle.

## 1. Isoler l'environnement

- Utiliser de préférence un **VPS de staging distinct** avec un sous-domaine dédié (par exemple `staging.votre-domaine.tld`) et son propre certificat TLS.
- L'overlay `docker-compose.production.yml` démarre Caddy et publie les ports 80/443. Ne pas démarrer une seconde instance Caddy sur le même hôte que la production si ces ports sont déjà occupés ; utiliser un VPS distinct ou une configuration de proxy partagé explicitement administrée (non décrite par cet overlay).
- Utiliser un nom de projet Compose distinct, `samafacture-staging`, afin de séparer les réseaux et volumes nommés de staging de ceux de production.
- Utiliser une base dédiée (par exemple `samafacture_staging`) et un utilisateur MySQL dédié. Ne jamais connecter cette instance à la base de production.
- Utiliser Redis de staging et un espace de sauvegarde distincts de la production.
- Ne pas copier de données personnelles réelles en staging. Créer des utilisateurs, clients, factures et documents fictifs.
- Conserver le SHA Git exact testé pour pouvoir reproduire la recette.

## 2. Préparer les deux fichiers d'environnement

Depuis la racine du dépôt, créer **les deux fichiers** attendus par Compose :

```bash
cp .env.example .env
cp server/.env.example server/.env
```

Ils ont deux rôles différents :

- Le fichier racine `.env` fournit les variables d'interpolation Compose (`APP_DOMAIN`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_ROOT_PASSWORD`, etc.). Il est lu par `--env-file .env`.
- `server/.env` est le fichier `env_file` monté dans les services `app` et `pdf-worker` pour leurs paramètres applicatifs. Ne pas le substituer à `--env-file .env` : cela laisserait les variables d'infrastructure du Compose racine absentes ou incohérentes.

### Fichier racine `.env`

Renseigner au minimum :

| Variable | Valeur attendue en staging |
|---|---|
| `APP_DOMAIN` | Nom DNS HTTPS du staging, sans protocole ni chemin |
| `DB_NAME` | Nom de base staging, par exemple `samafacture_staging` |
| `DB_USER` / `DB_PASSWORD` | Compte MySQL dédié au staging |
| `DB_ROOT_PASSWORD` | Mot de passe fort pour initialiser MySQL |
| `JWT_SECRET` | Secret aléatoire d'au moins 32 caractères, propre au staging |
| `HTTP_PORT` | Port local de Nginx si nécessaire ; ne pas l'exposer publiquement |

### Fichier applicatif `server/.env`

Renseigner au minimum :

| Variable | Valeur attendue en staging |
|---|---|
| `DATA_ENCRYPTION_KEY` | Clé aléatoire propre au staging, conservée durablement |
| `BACKUP_ENCRYPTION_KEY` | Clé dédiée au chiffrement des sauvegardes staging |
| `BACKUP_ENABLED` | `true` |
| `SMTP_HOST` / `SMTP_USER` / `SMTP_PASSWORD` | Boîte de test uniquement, qui ne contacte aucun client réel |
| `PAYDUNYA_MODE` | `test` ; n'utiliser aucune clé de compte marchand live |
| `ENABLE_API_DOCS` | `false` pour rester aligné sur la production |

Les services Compose reçoivent les variables DB et JWT explicites du fichier racine ; elles prévalent sur les valeurs de même nom dans `server/.env`. L'overlay de production construit `APP_URL` et `ALLOWED_ORIGINS` à partir de `APP_DOMAIN`.

Générer trois secrets indépendants, puis les conserver dans un gestionnaire de secrets :

```bash
openssl rand -hex 48  # JWT_SECRET dans .env
openssl rand -hex 32  # DATA_ENCRYPTION_KEY dans server/.env
openssl rand -hex 32  # BACKUP_ENCRYPTION_KEY dans server/.env
```

Ne jamais publier ces valeurs dans Git, les tickets ou les captures d'écran. Ne pas changer `DATA_ENCRYPTION_KEY` après avoir créé des webhooks/secrets chiffrés, ni `BACKUP_ENCRYPTION_KEY` après avoir créé des sauvegardes, sauf si les éléments concernés sont recréés ou ré-encryptés.

Le fichier Compose définit `REDIS_URL=redis://redis:6379` dans le réseau interne. Ne remplacez pas cette adresse par `localhost` depuis un conteneur. Garder les clés des prestataires en mode sandbox/test lorsqu'un parcours existant les utilise ; en absence de sandbox vérifiée, laisser ces intégrations désactivées.

## 3. Vérifier la configuration et démarrer

Depuis la racine du dépôt, utiliser **la même combinaison de fichiers et le même nom de projet pour toutes les commandes** :

```bash
docker compose --project-name samafacture-staging --env-file .env -f docker-compose.yml -f docker-compose.production.yml config --quiet
docker compose --project-name samafacture-staging --env-file .env -f docker-compose.yml -f docker-compose.production.yml build --pull
docker compose --project-name samafacture-staging --env-file .env -f docker-compose.yml -f docker-compose.production.yml up -d
docker compose --project-name samafacture-staging --env-file .env -f docker-compose.yml -f docker-compose.production.yml ps
```

Contrôler les journaux de chaque service :

```bash
docker compose --project-name samafacture-staging --env-file .env -f docker-compose.yml -f docker-compose.production.yml logs --tail=200 mysql redis app pdf-worker nginx caddy
```

Les conteneurs `mysql` et `redis` doivent être sains. Le conteneur `app` doit passer à l'état `healthy` : son contrôle Docker appelle `/api/ready`, qui vérifie MySQL et Redis lorsque Redis est configuré. `/api/health` reste une sonde de vie du processus et ne prouve pas que la base est disponible.

Les migrations sont appliquées au démarrage de l'application. Faire une sauvegarde vérifiée de la base de staging avant le premier démarrage sur une base qui contient déjà des données.

## 4. Vérifier les sondes, HTTPS et le frontend

Depuis une machine qui peut joindre l'URL HTTPS de staging :

```bash
curl -fsS https://staging.votre-domaine.tld/api/health
curl -fsS https://staging.votre-domaine.tld/api/ready
curl -fsSI https://staging.votre-domaine.tld/
```

Résultats attendus :
- `/api/health` renvoie HTTP 200 et `status: ok`.
- `/api/ready` renvoie HTTP 200 et `status: ready`, avec MySQL actif et Redis actif.
- La page d'accueil se charge en HTTPS sans erreur serveur.
- Le certificat TLS est valide pour le nom DNS staging.

Le script non destructif suivant automatise ces contrôles de base :

```bash
cd server
SAMAFACTURE_BASE_URL=https://staging.votre-domaine.tld EXPECT_STAGING_REDIS=true npm run smoke:staging
```

Le script vérifie aussi qu'une route métier protégée refuse une requête sans jeton. Il ne crée ni ne modifie de données. Pour vérifier en plus une session propriétaire, fournir un jeton de test via `SAMAFACTURE_STAGING_TOKEN` dans l'environnement du shell sans l'écrire dans le dépôt ni dans une commande conservée dans l'historique. La recette métier manuelle reste obligatoire.

### Contrôle dédié — session cookie HttpOnly, CSP et temps réel

Effectuer ces contrôles sur le staging HTTPS avec un navigateur desktop réel (outils de développement ouverts) et un compte fictif. Ne jamais utiliser de compte de production.

1. **Connexion web sans jeton lisible** : se connecter avec `login.html` puis vérifier dans l'onglet Réseau que la réponse de `/api/auth/login` contient `user` mais **aucun champ `token`**, que le cookie de session est `HttpOnly`, `Secure`, `SameSite=Lax` et nommé `__Host-sf_token` en production, et que `localStorage` ne contient plus de `sf_token` ni de JWT (seul le profil `sf_user` peut être mis en cache).
2. **Cookie invisible au JavaScript** : dans la console, vérifier que `document.cookie` ne contient pas le cookie de session et que `localStorage.getItem('sf_token')` vaut `null`.
3. **Requêtes API web** : vérifier que les appels API partent en same-origin avec le cookie et `X-Requested-With: SamaFacturePro`, **sans** en-tête `Authorization` ; qu'une mutation (`POST`/`PUT`/`DELETE`) fonctionne et qu'une requête avec cookie mais sans en-tête anti-CSRF ou avec une origine étrangère est refusée en HTTP 403.
4. **Déconnexion** : cliquer sur « Se déconnecter » ; vérifier la révocation côté serveur (l'ancien cookie ne permet plus d'appeler `/api/auth/me`, réponse 401), l'effacement du cookie et la redirection vers `login.html`. Tenter un `POST` intersite vers `/api/auth/logout` avec le cookie : il doit être refusé sans déconnecter la session.
5. **Expiration/révocation** : invalider la session (ou attendre l'expiration) et vérifier qu'un appel API renvoie 401, nettoie l'état local et redirige vers la connexion.
6. **Contrat natif/API inchangé** : avec `curl` sans `X-SF-Client` ou avec `X-SF-Client: native`, vérifier que la connexion renvoie bien `token` et que `Authorization: Bearer <token>` fonctionne.
7. **CSP sans erreur** : parcourir accueil, connexion, tableau de bord, factures, paramètres et espace professionnel avec la console ouverte ; aucune violation CSP ne doit apparaître. Vérifier que Google Identity, Chart.js (CDN), Socket.IO et les actions déclaratives (menu, modales, thème, déconnexion) fonctionnent, et qu'aucun script inline ni attribut `onclick` n'est requis.
8. **Service worker** : vérifier que le service worker passe en cache `v14`, précharge `js/ui-actions.js` et `js/pages/*.js`, et qu'une ancienne version en cache ne sert pas une page sans ses scripts.
9. **Temps réel** : vérifier que Socket.IO se connecte avec le cookie en same-origin (sans jeton dans `auth.token`), qu'un handshake avec une origine tierce est refusé, et que les notifications arrivent après changement de société puis cessent après déconnexion.
10. **Hors ligne** : couper le réseau, créer un élément fictif mis en file, reconnecter et vérifier le rejeu par cookie avec la même clé d'idempotence et sans doublon ; vérifier aussi qu'un rejeu avec jeton natif/Bearer fonctionne toujours.

Les résultats de ces contrôles ne peuvent pas être déduits des seuls tests unitaires locaux : consigner le navigateur, la version, le SHA testé, les observations et les éventuelles violations CSP.

## 5. Parcours métier à réaliser dans le navigateur

Créer un compte propriétaire de test et un second compte membre. Utiliser uniquement des données fictives.

- **Authentification** : créer un compte email/mot de passe fictif, vérifier qu'aucun cookie/JWT métier web n'est émis et qu'aucune route métier n'est accessible avant confirmation ; confirmer via le lien, vérifier que le jeton limité est révoqué puis se connecter. Tester le renvoi public avec une adresse existante et inconnue (réponse identique), les comptes préexistants, Google vérifié, le Bearer natif/API après confirmation, la déconnexion et l'accès refusé sans authentification.
- **Catalogue et clients** : créer, modifier, consulter et supprimer un client et un produit fictifs.
- **Facturation** : établir un devis, le convertir en facture, générer le PDF, consulter la version publique avec code/QR et vérifier les montants, la TVA, la devise et la date de validité du devis. Le client doit voir le modèle choisi par l'entreprise.
- **Encaissements** : enregistrer un paiement manuel de test, contrôler le solde restant et l'historique. Les liens/QR de cette extension sont des demandes de paiement ; ils ne déclenchent pas un débit Wave/Orange Money/PayDunya.
- **Équipe** : inviter le second compte, accepter l'invitation, ouvrir l'espace entreprise, attribuer le rôle lecture seule et vérifier qu'une création/modification est refusée.
- **Séparation des entreprises** : tester deux espaces distincts et confirmer qu'un utilisateur ne voit ni ne modifie les clients, factures, documents et caisses de l'autre entreprise.
- **Ventes et gestion** : créer une commande, un bon de livraison, un avoir de test, un acompte, un établissement, une caisse et des mouvements. Vérifier le solde et les historiques.
- **Documents** : déposer un PDF/JPEG/PNG fictif, le télécharger, vérifier le refus des formats non autorisés et des fichiers dépassant 5 Mo. Ne pas considérer la validation MIME comme un antivirus : l'analyse antivirus n'est pas intégrée.
- **Rapports** : comparer le chiffre d'affaires, les paiements, dépenses et marges avec les écritures fictives réellement créées.
- **Automatisations** : tester une relance email vers la boîte de test et une livraison webhook vers un endpoint HTTPS public contrôlé. Vérifier signature et retries. Ne pas cibler localhost, une IP privée, ni un service de production.
- **Responsive** : refaire au minimum les parcours connexion, liste clients, facture, paiement et espace professionnel sur mobile Safari/Chrome et sur ordinateur.

### Contrôle dédié — synchronisation hors ligne et idempotence

Effectuer ce contrôle uniquement sur le staging, avec deux comptes propriétaires de test distincts et des noms de clients fictifs. Ne jamais réutiliser une clé d'idempotence depuis un environnement différent.

1. **Rejeu d'une création** : avec le jeton du compte A, lancer deux requêtes POST quasi simultanées sur `/api/clients`, avec le même corps JSON strictement identique et la même valeur `Idempotency-Key` (8 à 100 caractères). Les deux requêtes doivent renvoyer HTTP 201, le même identifiant client et un seul en-tête `Idempotent-Replay: true`. Une seule fiche client doit exister.
2. **Conflit de contenu** : réutiliser cette clé du compte A avec un corps différent (par exemple un autre nom). L'API doit renvoyer HTTP 409 avec le code `IDEMPOTENCY_KEY_CONFLIT_REQUETE`. Aucune seconde fiche ne doit être créée.
3. **Isolation entre sociétés** : refaire une création avec exactement la même clé, mais avec le jeton du compte B et un autre nom fictif. Le compte B doit recevoir son propre identifiant et sa propre réponse ; le compte A ne doit jamais voir la fiche de B dans sa liste clients.
4. **Livraison webhook** : configurer sur le compte A un webhook actif pointant vers un endpoint HTTPS public de test maîtrisé, abonné à `client.created`. Refaire le rejeu concurrent avec une nouvelle clé. L'événement doit être enregistré une seule fois et être livré avec une signature HMAC valide. Le rejeu HTTP ne doit pas générer une deuxième livraison.
5. **Reprise réseau** : interrompre le client HTTP après l'envoi de la requête, sans annuler la transaction côté serveur. Renvoyer exactement la même requête avec la même clé. L'API doit rejouer le résultat initial ou répondre explicitement qu'une opération est encore en cours ; elle ne doit jamais créer une deuxième fiche.
6. **Traçabilité** : conserver les heures, les codes HTTP, les identifiants retournés et les résultats observés. Masquer les jetons, secrets webhook et données personnelles dans les captures et le compte rendu.

Exemple de requête (remplacer les valeurs fictives par celles du staging) :

```bash
curl -i --request POST "$SAMAFACTURE_BASE_URL/api/clients" \
  --header "Authorization: Bearer $SAMAFACTURE_STAGING_TOKEN" \
  --header "Content-Type: application/json" \
  --header "Idempotency-Key: staging-client-unique-20261129" \
  --data '{"nom":"Client recette hors ligne A"}'
```

Pour le rejeu concurrent, exécuter exactement cette commande dans deux terminaux avec le même jeton, la même clé et le même corps. Ne pas poursuivre vers la production en cas de réponse inattendue, d'identifiants différents ou de doublon métier.

### Contrôle dédié — réservation des factures et sessions Wave/PayDunya

Effectuer les contrôles suivants exclusivement avec des clés sandbox/test et une facture fictive en XOF. Ne jamais utiliser de clé Wave/PayDunya de production pour cette recette.

1. **Création de session** : créer une facture active de 10 000 XOF, puis demander un checkout en mode test. Vérifier qu'une ligne unique apparaît dans `pro_invoice_checkouts`, avec le bon `user_id`, `facture_id`, le montant exact, la devise `XOF`, le fournisseur, une référence interne de 64 caractères et un statut `creation` ou `en_attente`.
2. **Deuxième checkout concurrent** : envoyer deux POST quasi simultanés pour la même facture et le même compte. Une seule réservation doit être créée ; l'autre demande doit être refusée avec HTTP 409 et le code `CHECKOUT_DEJA_ACTIF`. Ne pas partager le lien de paiement de test entre deux acheteurs.
3. **Paiement manuel et annulation** : tant que la session est active, tenter un règlement manuel et l'annulation de la facture. Les deux opérations doivent être refusées en HTTP 409 avec `CHECKOUT_DEJA_ACTIF`. Le solde payé et le statut de la facture doivent rester inchangés.
4. **Expiration locale sans confirmation provider** : sur la base de staging uniquement, mettre `expire_at` dans le passé sans modifier le statut fournisseur, ou simuler une indisponibilité de l'API provider. La réservation doit rester bloquante. Le simple chronomètre local ne doit jamais libérer le solde.
5. **Confirmation terminale** : vérifier qu'une nouvelle tentative devient possible uniquement après lecture d'un état terminal confirmé auprès du prestataire : Wave `checkout_status=expired`, ou PayDunya `cancelled`/`failed`. Un état Wave `open` ou un échec de tentative de paiement encore réutilisable ne suffit pas.
6. **Webhook tardif et duplicata** : ouvrir une session sandbox, désactiver ensuite le prestataire dans les réglages de l'entreprise, puis faire terminer le paiement sandbox. Le webhook signé doit encore pouvoir confirmer la session existante. Rejouer exactement le même événement : le paiement de facture ne doit être enregistré qu'une seule fois et l'événement doit finir au statut `traite`.
7. **Isolation entre sociétés** : avec le compte B, tenter de réserver une facture du compte A et de consulter/réconcilier une référence appartenant à A. Aucune réservation ni consultation provider ne doit être déclenchée pour le tenant étranger ; les données de A ne doivent jamais apparaître dans la réponse de B.
8. **Réconciliation et polling** : sonder plusieurs fois immédiatement la page de retour/statut, puis répéter une opération métier après un statut fournisseur toujours `open`/`pending`. Le polling de statut et les tentatives métier doivent partager le même bail : au maximum un appel de réconciliation provider par checkout sur une fenêtre de 30 secondes ; les sondages/tentatives suivants doivent conserver la dernière donnée locale connue et ne pas multiplier les appels API.
9. **Acomptes** : créer une demande d'acompte de test, puis tenter de créer un checkout pour la même facture. Le checkout doit être refusé tant qu'un acompte reste `a_encaisser`. À l'inverse, lorsqu'un checkout actif existe, la création d'une nouvelle demande d'acompte et l'encaissement d'un acompte existant doivent être refusés sans modifier le montant payé. Simuler aussi une ligne d'acompte héritée qui coexiste avec un ancien checkout : lorsque le paiement en ligne confirmé solde la facture, cet acompte restant `a_encaisser` doit passer à `annule` dans la même transaction.
10. **Remboursements** : préparer une demande de remboursement approuvée à partir d'un paiement fictif, ouvrir une session checkout active sur le solde restant, puis tenter de passer le remboursement à `rembourse`. L'opération doit être refusée avec `CHECKOUT_DEJA_ACTIF` ; le solde de facture, la demande et le checkout doivent rester inchangés.
11. **Avoirs** : créer un avoir brouillon, puis tenter de réserver le checkout pour cette facture : l'API doit refuser avec `AVOIR_EN_ATTENTE`. Tenter aussi un paiement manuel, la création d'un acompte et l'encaissement d'un acompte existant : ces trois opérations doivent être bloquées avec `AVOIR_EN_ATTENTE`, sans modifier le montant payé. Inversement, ouvrir un checkout puis tenter de créer ou valider un avoir : l'opération doit être bloquée avec `CHECKOUT_DEJA_ACTIF`. Le rejet d'un brouillon peut être effectué pendant le checkout et doit laisser la session intacte. Les avoirs validés restent soumis à la réconciliation comptable dédiée : leur montant n'est pas automatiquement déduit du solde de facture dans cette version.
12. **Traçabilité** : relever les références internes, IDs de session provider de test, statuts observés et horodatages. Masquer les API keys, secrets de signature et jetons dans le compte rendu.

Limites opérationnelles à respecter :
- Les sessions Wave ont une expiration par défaut de 30 minutes ; PayDunya peut faire passer une facture `PENDING` à `CANCELLED` après 24 heures. Le statut doit cependant être confirmé auprès du provider avant de libérer la facture.
- Les webhooks Wave peuvent être dupliqués, retardés ou livrés dans le désordre ; le traitement doit rester idempotent.
- Pour Wave, cette version utilise le secret distinct de webhook mais ne signe pas les requêtes API sortantes. Utiliser une clé API créée sans l'option « Request signing ». Si cette option a déjà été activée sur une clé, Wave indique qu'elle ne peut pas être désactivée : révoquer la clé et en créer une nouvelle sans cette option.
- Si la création PayDunya expire côté réseau avant que le token de facture soit reçu, la réservation reste volontairement bloquante jusqu'à réconciliation opérationnelle avec le prestataire/support. Ne pas créer une deuxième facture de paiement pour contourner cette situation.
- Ne jamais activer de clé marchand live, initier de paiement réel ou utiliser un compte client réel dans cette recette.

## 6. Vérifier les emails, les webhooks et les paiements

- Les invitations et relances doivent arriver uniquement dans la boîte de test configurée.
- Contrôler le contenu des liens, l'expiration des invitations et l'absence de secrets dans les emails et journaux.
- Sans SMTP configuré, vérifier que l'API refuse de confirmer un envoi facture/relance (HTTP 503) et que les journaux ne contiennent ni destinataire, ni objet, ni lien/token.
- Pour un webhook, vérifier la signature HMAC-SHA256, le statut de livraison et le comportement après réponse HTTP en erreur.
- Ne pas tester avec un compte marchand réel ni effectuer de transactions réelles.
- Les nouveaux liens et QR codes de la zone professionnelle sont des demandes de paiement, pas une intégration d'encaissement automatique.
- Les demandes de remboursement restent un suivi interne : la restitution effective auprès du prestataire doit être manuelle tant qu'un connecteur dédié n'est pas réalisé.
- Le partage WhatsApp manuel ouvre un message prérempli via `wa.me` depuis les listes Factures/Devis et le détail : tester le champ WhatsApp enregistré (prioritaire au téléphone), un numéro sénégalais local et un numéro international explicite, puis confirmer manuellement l'envoi dans WhatsApp. Il ne s'agit pas d'un envoi automatique WhatsApp Business.
- L'envoi WhatsApp Business automatique, l'antivirus des pièces jointes et la signature qualifiée/certifiée ne sont pas disponibles dans cette version.

## 7. Vérifier sauvegarde et restauration

1. Déclencher une sauvegarde de staging depuis le service applicatif ou la commande documentée.
2. Vérifier que l'archive existe, qu'elle n'est pas vide et que `gzip -t archive.sql.gz` réussit.
3. Restaurer l'archive dans une **base de test temporaire distincte**, jamais par-dessus staging ou production.
4. Vérifier les tables, les comptes de test, les factures et les montants restaurés.
5. Consigner le résultat, la durée et l'emplacement de l'archive. Une sauvegarde non restaurée n'est pas une preuve de restauration opérationnelle.

## 8. Critères de validation avant fusion

La recette est acceptée uniquement si :
- les services Docker sont sains et `/api/ready` est stable ;
- les tests automatisés GitHub Actions sont verts sur le SHA exact ;
- la recette navigateur cookie HttpOnly / CSP sans script inline / Socket.IO cookie est terminée sans violation ni régression (voir le contrôle dédié ci-dessus) ;
- les parcours métier prioritaires sont terminés sans erreur bloquante ;
- les permissions et l'isolation entre entreprises ont été vérifiées avec deux comptes ;
- les PDFs sont de vrais fichiers lisibles ;
- les emails et webhooks de test fonctionnent sans contacter de destinataires réels ;
- une sauvegarde a été restaurée avec succès dans une base distincte (voir `docs/VALIDATION_SAUVEGARDES.md`) ;
- les paiements sandbox ont été validés sans paiement réel (voir `docs/VALIDATION_PAIEMENTS.md`) ;
- le traitement comptable a été validé par un expert-comptable SYSCOHADA/OHADA compétent, sans revendication de certification non prouvée (voir `docs/VALIDATION_COMPTABLE_SYSCOHADA.md`) ;
- les marqueurs `[À FOURNIR]` des pages légales ont été remplacés par les informations réelles et validés par un professionnel du droit ;
- les limites fonctionnelles décrites dans `MODULES_PROFESSIONNELS.md` sont acceptées et ne sont pas présentées comme des fonctions déjà intégrées.

Consigner le SHA de la branche, les appareils/navigateurs testés, les résultats, les anomalies ouvertes et le nom de la personne qui a validé. Ne fusionner qu'après fermeture des anomalies bloquantes et validation explicite de la recette.

## 9. Nettoyage après la recette

Arrêter et supprimer les conteneurs staging selon la politique de conservation, sans supprimer les volumes tant que les preuves de recette et sauvegardes ne sont pas archivées. Révoquer les comptes/jetons de test, désactiver les webhooks et SMTP de test, et conserver les secrets staging séparés de ceux de production.
