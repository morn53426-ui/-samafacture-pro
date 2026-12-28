# Validation des paiements — état préproduction

**Branche :** `fix/sunupilot-preproduction-hardening-20261220`  
**Date :** 20 décembre 2026

> **Aucun paiement réel n'a été initié, aucun compte marchand live n'a été configuré et aucune clé de production n'a été utilisée.** Cette branche ne modifie pas les flux de paiement ; elle documente ce qui est couvert par les tests locaux et ce qui reste à valider en sandbox sur un environnement de staging.

## 1. Périmètre

- Paiements d'abonnement SUNUPILOT via PayDunya / Wave / Orange Money (selon la configuration existante).
- Checkout de factures professionnelles (réservation `pro_invoice_checkouts`, liens/QR de paiement, webhooks signés, réconciliation).
- Paiements manuels, acomptes, avoirs, remboursements (suivi interne ; restitution au prestataire manuelle).
- Liens/QR de la zone professionnelle : **demandes de paiement**, et non encaissement automatique.
- Partage WhatsApp manuel via `wa.me` : message prérempli, pas d'API WhatsApp Business automatique.

## 2. Résultats des tests automatisés locaux

Un lot groupé de 22 fichiers (comptabilité, paiements, sauvegardes) a été rejoué sur la base de test neuve `samafacture_test_clean` : **113 tests, 108 réussis, 0 échec, 5 ignorés**, code de sortie 0. Les fichiers de paiement concernés sont `paiements.test.js`, `paydunya-channels.test.js`, `payments-signature.test.js`, `payment-timeouts.test.js`, `professional-payment-rounding.test.js`, `pro-webhooks-security.test.js`, `invoice-checkout-lifecycle.test.js`, `refund-request-concurrency.test.js` et `refund-tenant-isolation.test.js`.

`invoice-checkout-concurrency.test.js` a été rejoué séparément avec un délai porté à 900 s : **14 tests, 14 réussis, 0 échec**. Lors de la suite complète, ses échecs étaient une cascade du verrou de schéma bloqué par le test `company-groups` timeouté, ainsi que des valeurs d'environnement fictives injectées par un fichier `.env` temporaire créé pour une vérification Compose ; le fichier a été supprimé immédiatement après cette vérification.

Les tests locaux vérifient notamment : arrondis en centimes entiers, réservation concurrente d'un checkout, blocages paiement manuel/annulation/acompte/remboursement/avoir pendant un checkout actif, expiration locale sans confirmation prestataire, signature des webhooks, idempotence et isolation entre entreprises. Ils ne remplacent pas un essai réel contre les sandbox prestataires.

## 3. Validations externes restant à effectuer (staging uniquement)

Utiliser **exclusivement** des clés sandbox/test et des factures fictives en XOF. Ne jamais activer de clé live, de prélèvement automatique ou de compte client réel.

- [ ] PayDunya : créer une intégration applicative dédiée, activer le mode test, vérifier les canaux carte / Wave Sénégal / Orange Money Sénégal (`docs/guides/GUIDE_TESTS_PAIEMENTS_SANDBOX.md`).
- [ ] Wave : clé API créée sans l'option « Request signing » (ou clé régénérée) et secret de webhook distinct configuré.
- [ ] Dérouler les 12 contrôles de `docs/guides/RECETTE_PREPRODUCTION.md` §5 : création de session, deuxième checkout concurrent `CHECKOUT_DEJA_ACTIF`, blocages paiement manuel/annulation, expiration locale non libératoire, confirmation terminale prestataire, webhook tardif/dupliqué, isolation entre sociétés, polling/lock de réconciliation, acomptes, remboursements, avoirs, traçabilité.
- [ ] Vérifier les retours d'URL (`abonnement-retour.html`, `paiement-retour.html`) sur navigateur réel et mobile.
- [ ] Vérifier les webhooks avec un endpoint de test maîtrisé : signature HMAC-SHA256, retries, ordre et doublons.
- [ ] Vérifier que les journaux et réponses ne contiennent ni clé API, ni secret de webhook, ni jeton, ni donnée personnelle inutile.
- [ ] Vérifier la limitation de débit et le comportement en cas d'indisponibilité réseau du prestataire.

## 4. Limites fonctionnelles à ne pas présenter comme acquises

- Les remboursements restent un suivi interne : la restitution effective auprès du prestataire est manuelle tant qu'un connecteur dédié n'existe pas.
- Un avoir validé n'est pas automatiquement déduit du solde de facture dans cette version (réconciliation comptable dédiée ; voir `docs/VALIDATION_COMPTABLE_SYSCOHADA.md`).
- L'envoi WhatsApp Business automatique, l'antivirus des pièces jointes et la signature qualifiée/certifiée ne sont pas disponibles.
- Les sessions Wave/PayDunya peuvent expirer ou rester `open`/`pending` : ne jamais libérer un solde sur le seul chronomètre local ; suivre les règles de `docs/guides/RECETTE_PREPRODUCTION.md` §5.

## 5. Statut

| Élément | Statut |
|---|---|
| Tests automatisés locaux | **Vert locaux** — lot groupé sans échec, plus 14/14 sur `invoice-checkout-concurrency` |
| Essais sandbox réels Wave/PayDunya | **Non effectués — requis avant production** |
| Paiement réel / clé live | **Interdit et non effectué dans cette branche** |
