# Sunupilot — App iOS / Android (Capacitor)

Ce dossier enveloppe votre site web existant (`public/`) dans une vraie app native, sans
réécrire le code. Le principe : l'app installée sur le téléphone ouvre directement votre
site en ligne (`https://votredomaine.com`) dans une coquille native — vous continuez à
mettre à jour votre site normalement, l'app se met à jour toute seule (pas besoin de
republier sur les stores à chaque changement de contenu).

## Ce qu'il vous faut

- **Node.js** installé sur votre machine (accès réseau nécessaire — impossible à faire
  dans l'environnement où cet audit a été réalisé).
- **Pour iOS** : un Mac avec Xcode installé (gratuit sur le Mac App Store), et un compte
  développeur Apple (99 $/an) pour publier sur l'App Store.
- **Pour Android** : Android Studio (Windows/Mac/Linux), et un compte développeur Google
  Play (25 $, paiement unique).

## Étape 1 — Configurer avant de commencer

Avant toute commande, ouvrez `capacitor.config.json` dans ce dossier et modifiez :

- `"appId"` : l’identifiant existant `com.samafacturepro.app` est volontairement conservé
  pour préserver la continuité des installations. Ne le changez pas pendant ce rebranding.
- `"server.url"` : remplacez `https://votredomaine.com` par le vrai domaine où votre
  serveur est déployé (voir la Phase 10 de `RAPPORT_AUDIT.md` pour le déploiement Docker).

## Étape 2 — Vérifier la configuration, puis générer les projets natifs

La commande de pré-vérification est volontairement bloquante tant que `server.url`
contient encore `https://votredomaine.com`, une URL HTTP, un domaine local/privé ou
une URL mal formée. Cela évite de générer une application qui ne peut pas joindre votre
serveur depuis un téléphone.

```bash
cd mobile
npm install
npm run preflight
npm run add:ios       # génère ios/ (nécessite un Mac avec Xcode)
npm run add:android   # génère android/
npm run sync
```

Après avoir remplacé `server.url` dans `capacitor.config.json` par le domaine public
réel en HTTPS, `npm run preflight` doit afficher une validation réussie. Les commandes
`add:ios`, `add:android` et `sync` relancent aussi ce contrôle automatiquement.
La pré-vérification ne contacte pas le serveur et ne valide donc pas son certificat,
sa disponibilité ou l'authentification : ces points doivent être testés sur un appareil
ou un simulateur après le déploiement.
La pré-vérification rejette aussi les suffixes DNS réservés ou non publics (par exemple `.test`, `.example`, `.invalid`, `.local`, `.lan`, `.home.arpa`, `.corp`, `.private` et `.onion`). Elle ne résout pas le DNS : un nom DNS public peut malgré tout pointer vers une adresse privée. Vérifiez la résolution, le certificat TLS et l'accès réel sur appareil/simulateur avant toute publication.

## Étape 3 — Icônes et écran de démarrage

Les icônes actuelles (`public/images/icon-192.png`, `icon-512.png`,
`icon-maskable-512.png`) sont un bon point de départ mais l'App Store demande une icône
**1024×1024 sans transparence**. Le plus simple :

```bash
npm install -D @capacitor/assets
npx capacitor-assets generate --iconBackgroundColor '#F6F7F5' --iconBackgroundColorDark '#29265E'
```

(fournissez une icône source haute résolution dans `resources/icon.png` avant de lancer
cette commande — voir la documentation de `@capacitor/assets` pour le détail).

## Étape 4 — Ouvrir et lancer

```bash
npx cap open ios       # ouvre Xcode
npx cap open android   # ouvre Android Studio
```

Depuis Xcode/Android Studio : bouton "Run" pour tester sur un simulateur/émulateur ou un
téléphone connecté en USB, comme n'importe quelle app native.

## Étape 5 — Avant de soumettre aux stores

- **CORS** : comme l'app charge directement votre vrai domaine (`server.url` ci-dessus),
  il n'y a **aucune configuration CORS supplémentaire à faire** — le navigateur intégré
  voit votre site comme si c'était un onglet normal sur ce domaine.
- **HTTPS obligatoire** : `"cleartext": false` dans `capacitor.config.json` bloque le
  HTTP non chiffré — assurez-vous que votre domaine a un certificat TLS valide (voir
  `deploy/nginx.conf.example` dans le dépôt principal) avant de publier.
- **Politique Apple** : Apple examine parfois les apps qui ne font "qu'envelopper un site
  web" (risque de rejet "4.2 Minimum Functionality"). Pour limiter ce risque : gardez le
  bouton d'installation PWA existant en plus (déjà en place), et envisagez d'ajouter au
  moins une fonctionnalité native perçue comme un vrai plus (notifications push,
  utilisation de la caméra pour scanner un reçu, etc.) avant la soumission — Capacitor
  fournit des plugins officiels pour ça (`@capacitor/push-notifications`,
  `@capacitor/camera`) si vous voulez aller plus loin.
- **Politique de confidentialité et permissions** : chaque store demande une fiche
  détaillant les données collectées — vos pages `public/confidentialite.html` et
  `public/conditions.html` existantes sont un bon point de départ, à adapter pour
  mentionner l'app mobile spécifiquement.

## Mode hors ligne dans l'app

L'app ouvre votre site HTTPS dans une WebView : le service worker (`public/sw.js`) et le stockage
local (IndexedDB) du mode hors ligne s'y appliquent comme dans un navigateur. Il n'y a pas de pages
embarquées dans l'app : l'API et le CORS restent inchangés.

- **Première ouverture** : une connexion est nécessaire une fois, le temps d'installer le service
  worker et de charger les pages. Sans réseau à la toute première ouverture, la WebView affiche
  son erreur de chargement native.
- **Android** : fonctionne sans configuration supplémentaire (à valider sur un appareil).
- **iOS (WKWebView)** : les service workers ne sont disponibles que pour les domaines déclarés
  « app-bound ». Sans cela, les pages ne s'ouvrent pas hors ligne, mais la lecture en cache et la
  file d'attente des saisies (IndexedDB) restent actives tant que l'app est ouverte sur une page déjà chargée.
  Pour l'activer (option **désactivée par défaut**, car elle limite la navigation de la WebView aux
  domaines déclarés et peut bloquer les redirections vers Wave, PayDunya ou la connexion Google ;
  à tester sur iPhone avant toute publication) :
  1. ajoutez `"ios": { "limitsNavigationsToAppBoundDomains": true }` dans `capacitor.config.json` ;
  2. après `npm run add:ios`, ajoutez dans `ios/App/App/Info.plist` la clé `WKAppBoundDomains`
     (tableau) contenant votre domaine, ainsi que ceux des pages de paiement/connexion utilisées (10 maximum) ;
  3. `npm run preflight` refuse la génération si cette déclaration manque.

## Solution alternative plus simple (déjà en place, gratuite, immédiate)

Sans rien de ce qui précède : votre site est déjà une PWA installable (voir
`public/manifest.json`, `public/sw.js`, bouton "Installer l'application" dans le menu).
Un visiteur iOS/Android peut déjà l'ajouter à son écran d'accueil depuis Safari/Chrome —
icône, plein écran, hors-ligne partiel — sans passer par les stores ni leurs frais/délais.
Capacitor n'est nécessaire que si vous voulez apparaître dans les résultats de recherche
de l'App Store / Google Play.
