# Guide de test des paiements de facture — environnement sandbox

Ce guide concerne les paiements **ponctuels de factures** en sandbox. Ils sont distincts des abonnements SaaS mensuels. Les abonnements payants restent indisponibles : `/api/abonnement/moyens-disponibles` expose `disponible: false` et `/api/abonnement/payer` renvoie HTTP 503 sans lancer de paiement. Ne configurez pas les clés décrites ici pour tenter d'activer les abonnements et ne simulez pas de mandat récurrent.

## 1. Préparer les clés PayDunya de test pour les factures

1. Connectez-vous à un compte PayDunya Business de test.
2. Créez une application dédiée à l'environnement de test.
3. Activez le mode sandbox et récupérez uniquement les clés de test.
4. Vérifiez les canaux autorisés pour le checkout ponctuel de facture : carte (`card`), Wave Sénégal (`wave-senegal`) et Orange Money Sénégal (`orange-money-senegal`). Leur disponibilité dépend de la configuration du compte marchand.

Les identifiants des canaux et le champ `invoice.channels` sont documentés ici :
- https://developers.paydunya.com/doc/FR/http_json
- https://developers.paydunya.com/index.php/doc/FR/introduction
- https://developers.paydunya.com/doc/FR/NodeJS

## 2. Configurer l’environnement local

Dans le fichier local `server/.env` (qui ne doit jamais être commité), renseignez les clés de test :

```dotenv
PAYDUNYA_MASTER_KEY=<votre_cle_maitre_de_test>
PAYDUNYA_PRIVATE_KEY=<votre_cle_privee_de_test>
PAYDUNYA_PUBLIC_KEY=<votre_cle_publique_de_test>
PAYDUNYA_TOKEN=<votre_token_de_test>
PAYDUNYA_MODE=test

# Renseignez les clés Wave Business seulement si vous testez aussi le parcours Wave direct.
WAVE_API_KEY=
WAVE_SIGNING_SECRET=
```

Ne placez jamais ces valeurs dans un commit, une capture d’écran, un ticket public ou un message de chat. Conservez les clés réelles hors du dépôt.

## 3. Lancer SamaFacture Pro localement

Depuis le dossier `server`, dans un environnement local isolé et sans clés live :

```bash
npm install
npm test
npm start
```

Le test `tests/paydunya-channels.test.js` vérifie sans appel réseau que chaque choix de paiement de facture transmet le bon tableau `invoice.channels` :
- Wave Sénégal : `wave-senegal`
- Orange Money Sénégal : `orange-money-senegal`
- Carte bancaire : `card`

## 4. Vérifier le parcours sandbox des factures dans le navigateur

1. Connectez-vous avec une entreprise de test et créez une facture fictive en XOF/FCFA.
2. Depuis les actions de cette facture, démarrez un checkout ponctuel avec un seul moyen activé par le compte sandbox.
3. Vérifiez que le montant, la devise et la référence correspondent à la facture et à son solde restant.
4. Sur la page hébergée PayDunya, vérifiez le canal choisi.
5. Terminez uniquement avec les comptes fictifs / scénarios sandbox fournis par le prestataire.
6. Vérifiez le retour, le statut du checkout, le paiement unique et le solde de la facture.

Pour Wave direct, exécutez aussi le parcours sandbox de facture du compte marchand si les clés correspondantes sont configurées. N'utilisez pas la page Abonnement pour ces essais : le paiement des abonnements est désactivé et aucun plan ne doit être activé par un checkout de facture.

## 5. Limites et sécurité

- Le mode test doit être utilisé jusqu’à validation complète des callbacks, montants, devises et scénarios d’échec.
- Un canal qui n’est pas activé dans la configuration du compte marchand peut être refusé par le fournisseur ; la simple présence des clés API ne prouve pas son activation.
- Ne testez jamais avec les clés de production ni avec un moyen de paiement réel.
- Les paiements restent actuellement **ponctuels** : aucun mandat, aucune échéance mensuelle automatique et aucun débit futur ne sont créés par cette intégration.
- Le renouvellement automatique sera une fonctionnalité distincte, activée uniquement si le client donne son consentement explicite et si le prestataire confirme la prise en charge des débits récurrents pour le canal choisi.
## Flutterwave (carte bancaire) — sandbox

Flutterwave est le prestataire carte bancaire des paiements de factures. Chaque entreprise renseigne ses propres identifiants dans « Paiements en ligne » :

- **Clé secrète** : `FLWSECK_TEST-…` pour le sandbox (aucun vrai paiement) ou `FLWSECK-…` pour la production. Le mode (`test` / `live`) est déduit du préfixe de la clé.
- **Hash secret du webhook** : valeur choisie dans le tableau de bord Flutterwave, à saisir identique dans Sunupilot. Il est comparé à l'en-tête `verif-hash`.
- **URL du webhook** à déclarer chez Flutterwave : `https://<votre-domaine>/api/payment-webhooks/flutterwave`.

Principes de sécurité identiques à Wave :

1. Le webhook n'est jamais cru sur parole : après vérification du hash, l'état réel est relu via `GET /v3/transactions/verify_by_reference` ; référence (`tx_ref`), devise et montant doivent correspondre exactement à la session attendue.
2. Un rejeu de webhook ne crée jamais un second paiement.
3. Un lien Flutterwave n'ayant pas d'état « expiré » natif, la facture n'est libérée qu'après l'échéance interne (24 h) et seulement si Flutterwave ne confirme aucun paiement réussi.
4. Les paiements en ligne restent limités aux factures en XOF/FCFA. La disponibilité de la carte en XOF sur le compte marchand est à confirmer avec Flutterwave avant la mise en production.
