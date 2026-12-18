# Registre des risques techniques — 14 décembre 2026

| ID | Risque | Cause / preuve | P | Impact | Réponse | Dépendances / niveau de confiance |
|---|---|---|---|---|---|---|
| PDF-001 | CI impression A4 bloquée sur le HEAD initial | Logs CI : 8,5 pt et assertion USD obsolète | P1 | Livraison impression bloquée | Correctif CSS 9 pt et assertion 2 décimales ; attendre CI sur SHA 4c012d5 | Cause confirmée ; CI finale en cours |
| PDF-002 | Safari iOS non certifié | Recette Chromium mobile uniquement ; Safari natif non exécuté | P1 | Mauvaise pagination/colonnes chez certains utilisateurs | Recette native multi-navigateurs et test imprimante | Limitation d'environnement confirmée |
| OHADA-001 | Référentiel comptable incomplet/non certifié | Plan de démarrage explicite à valider par expert-comptable | P1 | Mauvaises imputations, états comptables inexacts | Validation métier, couverture des comptes/journaux/TVA/clôture | Cause du périmètre confirmée ; conformité réelle non évaluée |
| OPS-001 | Healthcheck MySQL peut être interprété comme validation des identifiants | `mysqladmin ping` mesure liveness ; readiness app contrôle connexion SQL/Redis | P2 | Faux positif d'infrastructure | Vérifier /api/ready et connexion du compte applicatif | Confirmé dans Compose et documentation |
| OPS-002 | PDF worker sans healthcheck Compose indépendant | `healthcheck: disable: true` ; process boucle Redis Streams | P2 | Worker bloqué détecté tardivement | Sonde légère process/Redis et métrique de backlog | Configuration confirmée |
| DB-001 | Migration sur volume existant non vérifiée | Aucun accès au volume local ; MySQL conserve les données persistantes | P2 | Échec auth/migration ou indisponibilité | Backup vérifié, clone isolé, test v21→v28 et v26→v28 | Limitation d'accès confirmée |
| SEC-001 | Confusion sur PR paiements #382 | PR ouverte alors que le code de quarantaine est visible sur main | P2 | Réintégration redondante ou revue incohérente | Comparer les commits/diffs, ne pas fusionner séparément | Observation confirmée |
| SEC-002 | Migration session Bearer→cookie non terminée | PR #377/#378 ouvertes ; transport téléchargement #379 ouvert | P2 | Incompatibilité clients ou CSRF si migration prématurée | Cartographie clients, tests CSRF/session/révocation | État PR confirmé, vulnérabilité non démontrée |
| PR-001 | Accumulation de branches et PR empilées | 217 branches, 381 PR, 82 ouvertes | P2 | Difficulté de revue et de CI | Graphe de dépendances et plan de disposition | Comptage confirmé |
| DOC-001 | Registres d'audit historiques | Docs existants indiquent un instantané du 11 décembre | P3 | Décisions fondées sur un état périmé | Maintenir ce lot documentaire sur branche dédiée | Confirmé |

## Garde-fous d'exploitation
- Ne pas supprimer de branche, PR, donnée, backup ou volume.
- Ne jamais lancer `docker compose down -v`, `docker volume prune` ou un reset de base.
- Ne pas exécuter de migration sur une base réelle sans copie vérifiée et validation.
- Ne pas activer de checkout ni de clés marchandes réelles.
- Ne pas fusionner ni fermer de PR.
- Préserver les essais déjà accordés et les écritures comptables historiques.


## Fiches détaillées — cause, remède, preuve, risque et dépendances

### PDF-001 — lisibilité et format monétaire du PDF
- **Composants/fichiers :** `public/css/style.css`, `server/tests/facture-pdf.test.js`, `server/tests/local-date-format.test.js`.
- **Description :** le HEAD initial de #385 imprimait le corps du tableau à 8,5 pt ; un test attendait une sortie USD à une seule décimale alors que le formatteur émet deux décimales.
- **Cause :** confirmée par les logs CI du SHA `091b0475`.
- **Priorité :** P1.
- **Impact :** lisibilité en impression et échec du workflow automatisé.
- **Solution :** porter les règles print de l'en-tête et du corps à 9 pt ; aligner l'assertion sur `1,234.50 USD`.
- **Tests :** échec initial confirmé ; nouveau workflow sur `4c012d5` en cours au dernier contrôle. Exiger succès de Tests Node.js/MySQL et revue du diff.
- **Risque :** texte plus grand pouvant accroître les retours de ligne ; vérifier largeur des colonnes et pagination A4.
- **Dépendances :** recette native Safari iOS et contrôle de la PR #385, qui est 3 commits derrière main.

### PDF-002 — absence de validation Safari iOS natif
- **Composants/fichiers :** `public/facture-detail.html`, `public/css/style.css`, `server/tests/facture-print-mobile.test.js`.
- **Description :** le test CI utilise Puppeteer/Chromium avec viewport mobile et génération A4 ; Safari iOS natif n'a pas été exécuté.
- **Cause :** confirmée comme limite de l'environnement.
- **Priorité :** P1.
- **Impact :** différences possibles de pagination, largeur imprimable et pied légal sur iPhone.
- **Solution :** exécuter une recette manuelle sur Safari iOS avec PDF enregistré et impression physique/aperçu.
- **Tests :** scénario Chromium présent ; test Safari natif non exécuté.
- **Risque :** défauts propres au moteur WebKit non détectés.
- **Dépendances :** appareil iOS et jeu de factures anonymisé avec NINEA/RCCM et longues lignes.

### OHADA-001 — plan comptable de démarrage non certifié
- **Composants/fichiers :** `server/routes/professionnel/shared.js`, `server/routes/professionnel/accounting-crm.js`, migrations 003/004/011/012, tests comptables.
- **Description :** le code propose un ensemble de comptes de démarrage et contrôle classe 6 pour dépenses / classe 7 pour ventes ; l'API précise que le plan doit être validé localement.
- **Cause :** périmètre partiel confirmé ; non-conformité effective non démontrée.
- **Priorité :** P1.
- **Impact :** mauvaise imputation, TVA ou états financiers inexacts si le plan est pris comme exhaustif.
- **Solution :** faire valider comptes, journaux, TVA, immobilisations, stocks, clôture et états par un expert-comptable local ; compléter la couverture de tests.
- **Tests :** tests de correspondances, classes 6/7, équilibrage débit/crédit et idempotence présents ; certification complète non exécutée.
- **Risque :** modification incorrecte d'écritures historiques si corrections de données sont faites sans procédure.
- **Dépendances :** référentiel comptable et fiscal applicable, règles métier approuvées, données anonymisées.

### OPS-001 — liveness MySQL confondue avec readiness applicative
- **Composants/fichiers :** `docker-compose.yml`, `server/config/database-readiness.js`, `DOCKER_DEPLOIEMENT.md`.
- **Description :** le healthcheck MySQL utilise `mysqladmin ping`, qui ne prouve pas à lui seul que le compte applicatif peut s'authentifier et exécuter des requêtes.
- **Cause :** confirmée par la configuration et la documentation de PR #384.
- **Priorité :** P2.
- **Impact :** le conteneur MySQL peut sembler disponible alors que l'application ne peut pas se connecter avec ses identifiants.
- **Solution :** conserver la distinction liveness/readiness ; contrôler /api/ready et effectuer un test SQL avec le compte applicatif sans exposer le secret.
- **Tests :** CI valide Docker Compose et le démarrage MySQL/Redis ; diagnostic sur l'installation locale non exécuté.
- **Risque :** modifier le healthcheck en injectant des secrets en clair dans les arguments/logs.
- **Dépendances :** environnement Compose isolé, compte applicatif de test, accès lecture aux logs.

### OPS-002 — absence de healthcheck indépendant du PDF worker
- **Composants/fichiers :** `docker-compose.yml`, `server/workers/pdf-worker.js`, `server/pdf-queue`.
- **Description :** le service désactive son healthcheck Compose et consomme Redis Streams dans une boucle.
- **Cause :** configuration confirmée ; panne effective non observée.
- **Priorité :** P2.
- **Impact :** worker vivant mais bloqué ou backlog croissant potentiellement détecté tard.
- **Solution :** définir une sonde non destructive et superviser pending/failed/oldest age, sans générer de PDF depuis le healthcheck.
- **Tests :** smoke test Redis Streams CI réussi ; test de blocage du worker et alerte de backlog non vérifiés dans cet audit.
- **Risque :** sonde trop intrusive qui consomme des tâches ou ouvre Chromium.
- **Dépendances :** métriques de file, endpoint/commande de diagnostic sans mutation.

### DB-001 — migration d'une base existante non vérifiée localement
- **Composants/fichiers :** `server/config/db.js`, `server/database/schema.sql`, `server/database/migrations/*`.
- **Description :** schéma version 28 et migrations additives ; aucune lecture/écriture sur le volume MySQL réel de l'utilisateur n'a été effectuée.
- **Cause :** accès runtime local indisponible dans cette session.
- **Priorité :** P2.
- **Impact :** risque d'écart entre version attendue et base existante, notamment sur authentification ou migration.
- **Solution :** clone isolé, backup vérifié, migration v21→v28 et v26→v28, contrôle d'idempotence et restauration.
- **Tests :** tests de schéma et compatibilité sont présents dans le dépôt ; tests locaux non exécutés.
- **Risque :** toute migration directe peut rendre la base indisponible si les prérequis ou données diffèrent.
- **Dépendances :** autorisation explicite, sauvegarde vérifiée, environnement de restauration isolé.

### SEC-001 — statut de la PR #382 à réconcilier
- **Composants/fichiers :** `server/routes/abonnement.js`, migration v27, PR #382 et #383.
- **Description :** #382 reste ouverte ; le code actuellement lu sur main met les paiements legacy confirmés en rapprochement et n'exécute pas `UPDATE users.plan`.
- **Cause :** différence entre statut de PR, branche empilée et contenu actuellement intégré ; cause de cette divergence à confirmer par graphe de commits.
- **Priorité :** P2.
- **Impact :** risque de revue redondante ou de confusion sur ce qui est déjà actif.
- **Solution :** comparer précisément les SHAs et fichiers de #382/#383 avec main ; ne pas fusionner #382 indépendamment.
- **Tests :** main CI réussie ; tests paiements et conservation historique présents ; revue de la pile complète non exécutée dans cet audit.
- **Risque :** réintroduire une version legacy qui active un plan ou perdre des événements d'audit.
- **Dépendances :** graphe de commits, diff complet, CI sur le HEAD cumulatif exact.

### PR-001 — accumulation de branches et PR
- **Composants :** refs Git, PR, workflows GitHub Actions.
- **Description :** 217 branches et 381 PR inventoriées au début du cycle ; 82 PR ouvertes.
- **Cause :** accumulation de branches empilées, historiques, essais remplacés et lots d'audit.
- **Priorité :** P2.
- **Impact :** dépendances difficiles à suivre, CI redondante, risque de fusion dans le mauvais ordre.
- **Solution :** matrice branches/PR/base/commits/CI ; proposition de conservation ou archivage à faire valider.
- **Tests :** inventaire paginé terminé ; aucune suppression testée ou effectuée.
- **Risque :** suppression d'une branche encore utilisée comme base d'une PR ou source de travail.
- **Dépendances :** validation explicite avant toute fermeture ou suppression.

## Nouvelle étape — validation finale du lot PDF
1. Attendre la CI du HEAD 406710e et enregistrer les résultats exacts.
2. En cas d'échec, examiner le log du test concerné et corriger uniquement la cause reproduite.
3. Contrôler le PDF de 28 lignes : 9 pt minimum, 3 pages maximum, totaux et suivi de règlement conservés.
4. Faire la recette Safari iOS native, non remplaçable par Chromium mobile.
5. Examiner les trois commits main manquants de la branche #385 avant toute synchronisation ; ne pas rebaser ou fusionner automatiquement.

### PDF-003 — facture longue avec page finale isolée
- **Composants/fichiers :** `public/css/style.css`, `server/tests/facture-pdf.test.js:622-665`.
- **Description :** une facture avec 28 lignes longues produit 4 pages au lieu de 3 maximum ; le suivi de règlement et les compléments occupent une quatrième page.
- **Cause :** hauteur cumulée des lignes et des blocs de fin ; cause immédiate confirmée par le test et le PDF généré dans CI. La contribution exacte de chaque bloc de fin reste à isoler.
- **Priorité :** P1.
- **Impact :** document A4 moins compact, éléments de règlement isolés et impression moins professionnelle.
- **Solution tentée :** conserver 9 pt et réduire seulement le remplissage vertical des cellules de 2 px à 1 px, line-height de 1.15 à 1.1.
- **Tests :** échec confirmé sur SHA `4c012d5`; nouveau workflow sur `158685e` en cours. Pas de validation avant résultat vert et inspection du PDF.
- **Risque :** si la quatrième page persiste, réduire encore les marges globales pourrait nuire à la lisibilité ; préférer ajuster les blocs de fin avec des règles ciblées.
- **Dépendances :** test PDF MySQL/Chromium, inspection des pages extraites, recette Safari iOS.


## SEC-003 — branche de quarantaine #382 dangereuse si intégrée seule
- **Composants :** PR #382, PR #383, `server/routes/factures.js`, `server/routes/portal.js`, `server/routes/public-api.js`.
- **Constat confirmé par comparaison des blobs Git :** les trois fichiers de `main` sont identiques octet pour octet à ceux de la branche de restauration d'audit de #383, et différents de ceux de la branche #382.
- **PR #382 :** reste ouverte, head `57ee378b024ab0c761aa4c9d6e5a8c0b21f195ef`, base `main` au SHA `8a66c7e...` ; son diff supprime des appels d'audit des factures, portail et API publique ainsi que leurs suites de tests.
- **PR #383 :** fermée avec fusion le 13 décembre 2026 ; commit d'intégration `34a32a9f6e017aec116531166939d0d7d556a9e8`. La branche de restauration contient les trois fichiers restaurés et les blobs de ces fichiers sont identiques à `main`.
- **Priorité : P1.** Une fusion isolée de #382 pourrait retirer les protections d'audit et les tests restaurés.
- **Solution :** conserver #382 non fusionnée ; ne jamais fusionner sa branche seule. Toute réconciliation doit partir de `main` courant et inclure la restauration des événements d'audit et tests.
- **Tests/preuves :** comparaison des blobs Git sur les trois routes effectuée ; CI sur `main` réussie au HEAD 34a32a9. Aucun changement de PR ou fusion n'a été effectué dans ce cycle.
- **Risque résiduel :** le statut ouvert de #382 peut induire en erreur lors d'une revue future ; documenter clairement son caractère remplacé/cumulatif et exiger une revue avant toute action.


## PDF-003 — mise à jour après correction ciblée (14 décembre 2026)

- Le run `49222256488` sur `158685e` a confirmé le passage des tests de pagination longue, mais a échoué sur l'espacement du tableau d'une facture courte : padding calculé 1 px au lieu des 6 px attendus par `server/tests/facture-pdf.test.js:293`.
- Cause : le padding compact était global à toutes les factures imprimées.
- Correctif ciblé : commit `36924b019ec55321bf8e3d5d99097c8d5a0986b8`, padding 6 px par défaut et 1 px uniquement à partir de 20 lignes via `:has()` / `@supports` ; police maintenue à 9 pt.
- CI du nouveau SHA encore en cours au dernier contrôle : tests `49228087736`, ESLint `49228087881`, audit statique `49228087727`, détection de secrets `49228087778`.
- Risque résiduel : compatibilité et résultat réel de la règle `:has()` dans Safari iOS doivent être validés sur appareils/navigateurs ciblés ; sans prise en charge du sélecteur, les longues factures retombent sur l'espacement standard 6 px.
- Statut : P1 ouvert jusqu'au succès CI du SHA exact et à la recette Safari iOS. Aucun merge et aucune synchronisation de branche effectués.


## PDF-003 — correctif ciblé après échec de la recette visuelle (14 décembre 2026)

- Le seuil précédent (20 lignes) s'est révélé insuffisant : deux fixtures de 28 lignes ont des exigences différentes. La fixture PDF API contient des libellés de 166 caractères ; la recette visuelle, 148 caractères.
- La CI `49228087736` a validé les tests Node.js/MySQL et échoué au contrôle visuel demandant 6 px. Ce n'est pas un échec du test de pagination mais une portée CSS trop large.
- Nouveau HEAD PR #385 : `269f1e250c8887471ea2f271dac1108fcac5ced8`.
- Le compactage est désormais déterminé dans `facture-detail.html` : modèle Classique, au moins 20 lignes et 75 % des désignations >=160 caractères. Le CSS standard conserve 9 pt, line-height 1.35 et padding 6 px ; le mode dense conserve 9 pt, line-height 1.1 et padding 1 px vertical.
- Risque résiduel : le seuil de 160 caractères/75 % est établi à partir des deux fixtures existantes ; il doit être corroboré par la CI sur ce HEAD et par des factures réelles diversifiées.
- CI du nouveau SHA : tests `49231695842`, ESLint `49231695846`, audit statique `49231696093`, secrets `49231695830`, ZIP `49231695821` ; en attente/en cours.
- Statut P1 ouvert jusqu'à validation complète et recette Safari iOS. Pas de merge, pas de rebase, pas de modification de main.


## Risque d'infrastructure — accès Docker Hub durant la CI PDF (14 décembre 2026)
- Workflow `49231695842`, tentative 1 : le runner a échoué au téléchargement de l'image `nginx:1.27-alpine` avec une réinitialisation de connexion lors de la demande de jeton à Docker Hub. Code de sortie 125.
- Les vérifications Compose/dépendance applicative ont passé avant le téléchargement ; les tests du code n'ont pas été exécutés dans cette tentative.
- Le job Windows `mysqldump` a réussi.
- Relance du seul job échoué acceptée (tentative 2) ; verdict encore en attente. Risque transitoire de dépendance au registre externe, distinct du défaut PDF.


## Revue des commits main manquants — PR #385 (14 décembre 2026)
- Les trois commits manquants ont été examinés : essai 7 jours (`eabd040`), documentation MySQL/volumes persistants (`058a013`), restauration cumulée paiements/audit (`34a32a9`).
- Leurs listes de fichiers ne recoupent pas les cinq chemins modifiés par #385. Pas de conflit de fichier direct identifié à ce stade.
- Le commit `34a32a9` contient néanmoins des changements sensibles de sécurité/audit et de paiements, qui doivent être conservés lors de toute synchronisation.
- Le risque de conflit direct semble bas, mais le risque d'intégration fonctionnelle n'est pas déclaré nul. Aucun rebase/merge automatique ; synchronisation seulement après CI PDF concluante et comparaison du diff cumulé.


## PDF-003 — nouveau correctif pagination visuelle (14 décembre 2026)
- Tentative 2 CI sur `269f1e2` : tests Node.js/MySQL réussis ; la recette visuelle de facture longue 28 lignes a échoué à 4 pages, plafond 3.
- Le contrôle de padding 6 px est désormais passé pour le document visuel standard. Il faut donc préserver cet espacement et ne pas réintroduire une règle générale de compaction.
- Les captures de recette montrent des désignations qui se répartissent sur plusieurs lignes. L'archive ne contient pas le PDF imprimé, donc aucune inspection page par page n'est revendiquée.
- Correctif de largeur sur `297bbaa564bcd13de60ed8e665d93fd425d9901a` : colonnes A4 48 % désignation / 9 % quantité / 15 % prix unitaire / 8 % TVA / 20 % total.
- Risque résiduel : des valeurs XOF longues peuvent être serrées dans les colonnes chiffrées ; contrôler l'absence de débordement et la pagination dans la CI du nouveau SHA.
- CI du SHA `297bbaa` encore en cours au dernier relevé. Statut P1 non résolu jusqu'à passage de la recette visuelle et des tests API de pagination, plus recette Safari iOS.

## PDF-004 — interligne du modèle Tech (14 décembre 2026)
- Composant : `public/css/style.css`; test : `server/tests/visual/recette-visuelle.js:5614`.
- Reproduction CI sur SHA `c74a4bd4af02ab470e0a2b8405256546c999901c` : `facture/tech`, interligne calculé 17,1 px au lieu de 15 px.
- Cause confirmée : règle générale de fin de média print `line-height: 1.35 !important` écrase le réglage spécifique Tech de 15 px ; le sélecteur Tech ne réaffirmait auparavant que la taille de police.
- Priorité P1 ; impact : écart du contrat de rendu A4 et blocage de la recette visuelle de tous modèles.
- Correctif : SHA `f453611d40ff342f5d3dc869450adadecd79672d`, une ligne `line-height: 15px !important` ajoutée au sélecteur spécifique Tech. Un seul fichier, une seule insertion, aucun seuil de test modifié.
- Contrôles sur `f453611` : Windows mysqldump, ZIP, Gitleaks, ESLint et audit statique réussis ; job Tests automatisés encore en cours. La recette visuelle du nouveau SHA reste non exécutée/non validée au dernier relevé.
- Risque résiduel : d'autres modèles peuvent avoir des valeurs propres écrasées par les règles génériques ; vérifier les assertions modèle par modèle avant d'ajouter d'autres exceptions.
- Dépendances : CI complète sur SHA exact, captures de recette, Safari iOS natif et impression physique.

## OHADA-002 — ventilation et comptabilisation des avoirs (14 décembre 2026)
- Composants : `server/routes/professionnel/sales-team.js`, `server/database/migrations/003_professional_modules.sql`, `docs/accounting/AUDIT_AVOIRS_REMBOURSEMENTS_COMPTABILITE.md`.
- Constat confirmé : l'avoir conserve un montant global et ne dispose pas de lignes avec bases HT, taux/base TVA, TTC, remise, frais ou compte de vente ; la validation `brouillon → valide` modifie son statut mais ne crée pas d'écriture de grand livre.
- Cause : contrat métier historique insuffisant pour déduire une ventilation comptable fiable à partir d'un montant global sur une facture multi-lignes/multi-taux.
- Priorité P1 ; impact : les avoirs validés ne sont pas intégrés au grand livre, et les rapports simplifiés ne représentent pas les ventes nettes d'avoirs.
- Solution : obtenir une règle métier/comptable écrite ; ensuite modéliser les lignes/snapshots immuables, répartir HT/TVA/TTC au centime, poster une écriture équilibrée/idempotente dans la transaction de validation, et réconcilier les rapports.
- Tests requis : avoir partiel/total, remises, frais, plusieurs taux TVA, arrondis, rejet sans écriture, validation, rejeu, concurrence, tenant A/B, migration/restore et non-double-déduction avec remboursement.
- Risque : une implémentation sans consigne locale peut produire des journaux/TVA inexacts. Aucun DDL ni code ne doit être ajouté avant validation professionnelle.
- Dépendances : validation expert-comptable local, spécification API HT/TVA/TTC, modèle de données et procédure de reprise des anciens avoirs non ventilés.

## OPS-003 — supervision du PDF worker
- Composant : `docker-compose.yml`, service `pdf-worker`.
- Cause confirmée : `healthcheck: disable: true` ; le worker n'expose pas de serveur HTTP local.
- Priorité P2 ; impact : Docker ne distingue pas directement un worker vivant d'un processus bloqué ou d'une file qui ne progresse plus.
- Solution proposée : heartbeat horodaté/état de dernier job et métrique de lag Redis, avec supervision externe et seuils ; ne pas ajouter une sonde HTTP ou un simple `ps` sans conception.
- Tests requis : worker arrêté, process bloqué, Redis indisponible, reprise de tâche, double worker, tâche longue et redémarrage sans perte.
- Risque : une fausse alerte ou une fausse santé si l'état Redis n'est pas atomiquement mis à jour ; dépend d'un protocole de heartbeat et d'une surveillance de production.
- Aucun changement Compose ou redémarrage n'a été effectué.

## SEC-002 — migration progressive des sessions web (14 décembre 2026)
- État de `main` : le Bearer reste le mécanisme prioritaire ; le cookie HttpOnly (`__Host-sf_token` en production) n'est qu'un repli dans `server/middleware/auth.js`. Le frontend conserve `sf_token` dans `localStorage` et l'envoie dans `Authorization` via `public/js/api.js`. `server/app.js` conserve `unsafe-inline` dans la CSP en raison des scripts/attributs inline actuels.
- Risque P1/P2 : une XSS peut encore exposer le JWT stocké côté navigateur ; le cookie préparé ne réduit pas à lui seul cette exposition tant que le client web continue d'envoyer le Bearer.
- PR #377 : plan de migration uniquement (`docs/security/COOKIE_SESSION_MIGRATION_PLAN.md`), CI Tests/ZIP/Gitleaks réussies sur `7a95822f19a27d65670c0e9b4c82dda0cf90adcd`.
- PR #378 : baseline de tests du transport Bearer et de la file hors ligne, CI Tests/ZIP/Gitleaks/audit statique réussies sur `845f1be8f8b5eb7852b41d416a811666734cde82`.
- PR #379 : centralisation des en-têtes via `Api.authHeaders()` et des téléchargements via `Api.requestRaw()` ; migrations de l'export Excel, du PDF facture, de l'export d'audit et du téléchargement de documents ; tests ciblés des quatre voies, des cookies same-origin et du contexte société. Cinq contrôles CI réussis sur `b3a3b797759ff28584f40797dcc75174bcc1ad39`.
- Comparaison de chacune de ces branches avec le `main` courant : elles sont toutes en retard de 9 commits ; #377 est en avance de 2, #378 de 1, #379 de 9. Elles ont été créées sur l'ancien point de départ `0fb59c7b...`. Les succès CI sur ces HEAD ne prouvent pas leur compatibilité avec le `main` actuel.
- Dépendance et ordre : conserver la séquence #377 (plan) → #378 (baseline) → #379 (centralisation) ; examiner le diff cumulatif et synchroniser chaque phase sur une branche dédiée, puis rejouer la CI. Aucun rebase/merge automatique réalisé.
- Limite restante après #379 : `localStorage`/Bearer demeure dans l'API client et la file hors ligne ; Socket.IO garde son flux d'authentification natif. Ne pas annoncer cookie-only tant que ces chemins et Capacitor ne sont pas migrés/testés séparément.
- Tests requis avant toute phase cookie-only : web same-origin cookie + CSRF, PWA/offline replay/idempotency, Capacitor Bearer cross-origin, Socket.IO, sélection de société/tenant, déconnexion/révocation, exports et téléchargements, rate-limit, sessions actives et retour arrière.
- Aucun jeton révoqué, aucune session utilisateur modifiée et aucun changement d'authentification déployé pendant ce cycle.


## Mise à jour du risque impression A4 — après fusion #387

- Le correctif A4 est intégré à `main` au commit `4808a5df444524750d23e612eed58810c87f9a29` via PR #387.
- Revue du diff fusionné : les règles génériques de taille, interligne, padding, marges du pied et des compléments introduites pendant les essais #385 ont été retirées ; les ajustements de mise en page A4 et de devises restent ciblés.
- Les cinq contrôles CI du HEAD #387 sont réussis, dont le workflow complet Node.js/MySQL et son smoke test Windows.
- Risque de régression CSS inter-modèles : réduit par le retrait des règles génériques ; la CI ne constitue toutefois pas une preuve exhaustive de toutes les combinaisons utilisateur.
- Risque résiduel P1 de validation terrain : Safari iOS natif et imprimante physique non testés. Maintenir ce point ouvert jusqu'à une recette sur appareil réel avec facture courte, facture longue, NINEA/RCCM, QR code, XOF/FCFA et page A4.
- PR #385 demeure ouverte en brouillon et est remplacée par #387 ; aucune fermeture ni suppression automatique.
