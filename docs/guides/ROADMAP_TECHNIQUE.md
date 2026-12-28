# Roadmap technique — SamaFacture-Pro

## Immédiat — sécuriser les preuves de livraison (P1)
1. Terminer CI du HEAD `4c012d5` de la PR #385.
2. Si un nouveau test échoue, récupérer le log du job et reproduire avant modification.
3. Synchroniser la branche #385 avec main uniquement après revue des 3 commits de retard et du diff ; aucune fusion automatique.
4. Faire une recette Safari iOS native pour A4, pied légal, bandeau, quantités, prix et montants XOF/FCFA.

## Court terme — comptabilité OHADA (P1)
1. Confirmer le référentiel applicable avec un expert-comptable local.
2. Valider plan de comptes, journaux, TVA, lettrage, stocks, immobilisations, amortissements, clôture et états.
3. Ajouter tests d'équilibrage et de non-réécriture des écritures validées.
4. Produire un jeu de données de recette anonymisé et versionné.

## Court terme — infrastructure (P2)
1. Formaliser les contrôles liveness/readiness MySQL, Redis et app.
2. Ajouter une sonde worker PDF non destructive et surveiller les tâches pending/failed.
3. Tester reprise Redis Streams et idempotence après arrêt simulé dans un Compose isolé.
4. Vérifier sauvegarde chiffrée, restauration et capacité de stockage sans purge automatique.
5. Ne jamais utiliser les volumes de l'utilisateur pour ces tests.

## Moyen terme — schéma et données (P2)
1. Tester les migrations v21→v28 et v26→v28 sur copies éphémères.
2. Vérifier que les essais historiques, paiements legacy, factures, avoirs et écritures sont conservés.
3. Contrôler index, FK, contraintes, idempotence et compatibilité avec installations existantes.
4. Documenter la procédure de rollback et les critères d'arrêt.

## Moyen terme — sécurité (P2)
1. Cartographier clients web/mobile et usages du token Bearer.
2. Revoir les PR #377–#379 ensemble, sans migration partielle.
3. Tester CSRF, cookies, révocation, logout, expiration, téléchargements et sessions concurrentes.
4. Vérifier la couverture HMAC des événements métier et les règles d'accès SQL.

## Moyen terme — assainissement du portefeuille GitHub (P2)
1. Produire un graphe branches→PR→base→commits→CI.
2. Détecter les branches déjà fusionnées, remplacées, empilées ou sans PR.
3. Soumettre une proposition de conservation/archivage/fermeture à validation.
4. Aucune suppression ou fermeture automatique.

## Continu — qualité produit (P3)
- Maintenir les six documents d'audit à chaque cycle.
- Attacher chaque constat à un SHA, un fichier, un test et une preuve CI.
- Distinguer confirmé, hypothèse, non testé et bloqué.
- Ne jamais déclarer « prêt production » sans recette complète, sécurité, sauvegarde restaurable et validation métier.
undefined

## Mise à jour de la priorité impression — 14 décembre 2026

1. **Terminé :** correction A4 intégrée dans `main` par PR #387, commit `4808a5df444524750d23e612eed58810c87f9a29`. Les cinq contrôles CI de la PR sont réussis.
2. **À valider sur le terrain :** impression avec Safari iOS natif sur iPhone réel et imprimante physique ; conserver ce point comme bloquant pour toute déclaration de compatibilité iOS certifiée.
3. **À traiter ensuite :** spécification comptable des avoirs et remboursements OHADA avec un expert-comptable local, sans migration ni écriture automatique avant validation écrite.
4. **À maintenir dans le backlog :** supervision heartbeat/lag du PDF worker, contrôles readiness MySQL et essais de migration/restauration strictement isolés.
5. **Réconciliation GitHub :** PR #385 reste ouverte mais remplacée par #387 ; toute fermeture de PR/branche nécessite une autorisation explicite. PR #386 documentaire est encore en retard d'un commit sur `main`.
