# Sunupilot — Application iOS / Android (Capacitor)

Ce dossier prépare une application native qui embarque localement les pages web du dossier public/ et communique avec le backend Sunupilot via une API HTTPS.

La version distribuée ne charge pas une page distante dans la WebView. Elle utilise les fichiers construits dans mobile/www/. Les changements du frontend nécessitent donc une nouvelle synchronisation et une nouvelle livraison de l'application native ; les changements du backend restent déployables côté serveur.

## Prérequis

- Node.js compatible avec le dépôt (voir server/package.json).
- Un domaine public joignable en HTTPS qui sert l'API Sunupilot.
- Pour Android : Android Studio et un appareil ou émulateur Android.
- Pour iOS : macOS avec Xcode et un appareil ou simulateur iOS.

## 1. Configurer l'URL de l'API

Ne mettez pas de domaine de production fictif dans capacitor.config.json. L'URL de l'API est injectée au moment de la construction depuis la variable d'environnement SUNUPILOT_API_URL.

Valeur attendue : l'origine publique de l'API, avec éventuellement le suffixe /api, par exemple https://api.votre-domaine.sn/api. Le script refuse HTTP, les IP, les domaines locaux/réservés, les identifiants, les paramètres et les chemins autres que /api.

PowerShell :

~~~powershell
$env:SUNUPILOT_API_URL = "https://api.votre-domaine.sn/api"
~~~

Bash :

~~~bash
export SUNUPILOT_API_URL="https://api.votre-domaine.sn/api"
~~~

N'utilisez pas une URL localhost, une adresse privée ou un certificat HTTPS non valide pour une version destinée à être installée sur un téléphone.

## 2. Autoriser les origines natives côté serveur

L'application embarquée possède une origine WebView locale et appelle une API HTTPS distante. Le backend doit donc autoriser les deux origines natives Capacitor par défaut dans ALLOWED_ORIGINS.

Ajoutez-les à la liste existante, sans effacer les autres origines web légitimes :

~~~dotenv
ALLOWED_ORIGINS=https://votre-domaine.sn,capacitor://localhost,https://localhost
~~~

N'utilisez jamais * pour contourner CORS. Les appels natifs utilisent le jeton Bearer ; ils n'ont pas besoin d'activer les cookies cross-origin. Ne placez aucun secret API ou jeton de session dans le fichier de configuration mobile.

Après modification de la configuration serveur, redémarrez le backend par la procédure normale de votre environnement puis vérifiez le préflight CORS depuis un vrai appareil.

## 3. Construire et vérifier les ressources web embarquées

À partir du dossier mobile/ :

~~~bash
npm install
npm run build:web
npm run preflight
~~~

build:web copie public/ vers mobile/www/, injecte js/native-config.js avant js/api.js dans les pages HTML et prépare le service worker mobile. La source public/ n'est pas modifiée.

Le contrôle preflight vérifie l'URL HTTPS, les fichiers embarqués, la configuration du mode natif et l'absence de server.url dans la configuration de livraison.

## 4. Générer ou synchroniser les projets natifs

Première génération :

~~~bash
npm run add:android
# Sur macOS avec Xcode :
npm run add:ios
~~~

Après une mise à jour du frontend ou de la configuration :

~~~bash
npm run sync
npm run open:android
# ou :
npm run open:ios
~~~

npm run sync reconstruit les ressources locales, exécute le preflight, puis lance npx cap sync.

## 5. Vérifications avant publication

- Tester la connexion, l'inscription, la déconnexion et l'expiration de session avec le contrat Bearer natif.
- Vérifier CORS et TLS sur un appareil physique iOS et un appareil physique Android.
- Tester les téléchargements PDF, les exports, les ouvertures de liens externes, les retours Wave/PayDunya et Google si ces parcours sont activés.
- Vérifier le clavier, les zones sûres, l'orientation, les permissions et le comportement de reprise après mise en arrière-plan.
- Vérifier les états réseau lent / indisponible et les données hors ligne. Ne pas déclarer le mode hors ligne validé sans essais iOS/Android réels.
- Remplacer les informations juridiques de démonstration et finaliser la politique de confidentialité mobile avant de soumettre l'app aux stores.

Les tests sur simulateur ou émulateur ne remplacent pas un essai matériel. Les limites iOS autour des Service Workers et de WKWebView doivent être vérifiées sur l'appareil cible.

## 6. Live reload en développement uniquement

Pour le développement sur le réseau local, utilisez les options de live reload de Capacitor (par exemple npx cap run android --live-reload --host IP_LAN avec une configuration locale adaptée). Ne commitez pas une valeur server.url de live reload et ne l'incluez jamais dans un binaire de production.

## Alternative PWA

Sunupilot reste aussi installable comme PWA depuis son site HTTPS. La PWA évite la génération de projets iOS/Android et la publication sur les stores, mais elle n'est pas équivalente à une application native signée.
