# Vidéo de présentation — Sunupilot

## Dernière version du montage

- Master intégré : `public/videos/sunupilot-presentation.mp4`, H.264 Full HD 1920 × 1080, 24 i/s, AAC stéréo 48 kHz, 45,4 secondes.
- Sept scènes : quotidien, devis/factures, clients/catalogue, encaissements, dépenses/rapports, mobilité, signature.
- Captures réelles de la session de démonstration `samafacture_demo` (données fictives).
- Transitions lumineuses, léger mouvement de caméra, musique instrumentale originale.
- Sous-titres français WebVTT (7 repères, 0 → 45,4 s).
- Piste parlée française de synthèse provisoire pour vérifier le timing et le script ; pas une voix humaine de studio.

## Écrans fondés sur le code source

Les écrans montrés sont les pages réelles de l'application, capturées dans la session de démonstration :
- `public/factures.html` : titre Facturation, indicateurs Chiffre d’affaires / Factures payées / En attente / En retard, filtres Toutes / En attente / Payées / En retard et colonnes de la liste des factures.
- `public/clients.html` : Recherche rapide, Répertoire clients et colonnes Client / Contact / Montant dû / Total facturé.
- `public/rapports.html` : filtres de période, regroupement, Paiements enregistrés, Dépenses, Écart paiements - dépenses et TVA inscrite sur factures.
- `public/dashboard.html` : indicateurs Encaissements cumulés, Factures payées, Factures en attente et Solde net estimé, graphiques et dernières factures.

## Transparence des données

Ces images sont de **vraies captures d'écran** prises dans une session Sunupilot authentifiée, sur la base isolée `samafacture_demo`. Les valeurs, références et noms visibles sont entièrement fictifs et n'appartiennent à aucun client réel. Ce montage n'utilise aucune personne générée. Le jeu de données de démonstration est isolé de toute base de production.

## Identité et périmètre

Le nom affiché est exclusivement **Sunupilot**. L'emblème officiel vient de `public/images/icon-192.png`. Le montage présente les fonctions documentées : factures et devis, clients, produits, suivi des règlements reçus, dépenses, rapports et interface responsive. Il ne promet ni paiement automatique ni abonnement payant.

## Narration et sous-titres

Le master de prévisualisation contient une voix de synthèse hors ligne, utile pour valider le texte et le minutage, et une musique instrumentale originale. Cette piste de synthèse n'est pas une prise de voix humaine définitive. Le script et les repères sont conservés dans `docs/SCRIPT_VOIX_OFF_SUNUPILOT.md`.

## Lecteur web

La page d'accueil attend le fichier :
`public/videos/sunupilot-presentation.mp4`

Les sous-titres sont :
`public/videos/sunupilot-presentation-fr.vtt`

Le MP4 master est intégré au dépôt au chemin prévu. Sa validation s'effectue avec `npm run validate:video-asset` (signature MP4, boîtes `moov`/`mdat`, sous-titres WebVTT, affiche).

Avant fusion, vérifier la lecture réelle : audio, sous-titres, plein écran, chargement mobile et repli (`fallback`). Ne pas fusionner avant cette recette.
