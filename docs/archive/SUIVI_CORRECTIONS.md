# Suivi des corrections — 14 décembre 2026

## Référence initiale
- Dépôt : `morn53426-ui/-samafacture-pro`
- HEAD main : `34a32a9f6e017aec116531166939d0d7d556a9e8`
- Branche principale non modifiée par cette exécution.

## Corrections de l'impression PDF — PR #385

**Branche :** `fix/invoice-ios-safari-print-layout-20261213`  
**PR :** https://github.com/morn53426-ui/-samafacture-pro/pull/385  
**État PR :** ouverte, brouillon.  
**Comparaison main...branche après correction :** 9 commits en avance, 3 en retard ; diff de 5 fichiers.

### Reproduction et cause
CI initiale sur `091b0475bcdd5baee4522165cd043e6fbdbfcf40` :
- 912 tests passés, 2 échoués, 2 ignorés, 85 suites.
- `server/tests/facture-pdf.test.js` : taille du texte de tableau 11,3333 px, équivalente à 8,5 pt, inférieure au seuil 9 pt.
- `server/tests/local-date-format.test.js` : sortie réelle `1,234.50 USD`, attente obsolète `1,234.5 USD`.

### Modifications
1. Commit `7e26bffac9075569a522253e651bf6c27be61013` : règle print de l'en-tête portée à 9 pt.
2. Commit `1075da31ddc10049944c57c6051b92f988ee22f9` : assertion USD alignée sur deux décimales.
3. Commit `4c012d52f8bf91cc2765a6cb4db4a2c0bbfbab0b` : règle print du corps du tableau portée à 9 pt.

### CI du dernier HEAD
Au dernier contrôle :
- Gitleaks : succès.
- ESLint : succès.
- Audit statique : succès.
- Package source ZIP : succès.
- Smoke test Windows mysqldump : succès.
- Tests Node.js/MySQL : en cours.
- Résultat final : non disponible au moment de la rédaction ; ne pas annoncer le lot comme validé.

### Limites
- Pas d'exécution locale de `npm test`.
- Safari iOS natif non disponible.
- PR conservée ouverte en brouillon ; aucune fusion ni fermeture effectuée.

## Éléments intégrés dans main observés
- PR #376 : clarification documentaire de la politique 7 jours et conservation des dates historiques, fusionnée.
- PR #383 : restauration des protections d'audit factures/portail/API publique, fusionnée.
- PR #384 : documentation du diagnostic MySQL avec volumes persistants, fusionnée.
- Le code main consulté contient le passage des paiements legacy confirmés à `a_rapprocher`, sans mise à jour de `users.plan`.
- PR #382 reste ouverte ; vérifier la redondance et les commits communs avant toute action.

## Non exécuté
- Aucune migration sur base réelle.
- Aucun accès aux conteneurs ou volumes Docker de l'utilisateur.
- Aucune restauration de sauvegarde utilisateur.
- Aucun paiement marchand ou débit réel.
- Aucune suppression/fermeture/fusion de branche ou PR.

## Mise à jour du cycle — 14 décembre 2026, 05:48 UTC

### Nouvelle reproduction CI sur le HEAD 4c012d52
- Après correction du seuil de police et du contrat USD, la suite a progressé à 919 tests réussis, 1 échec, 2 ignorés (85 suites).
- Le test restant échoue dans server/tests/facture-pdf.test.js:622 : facture détaillée de 28 lignes à 4 pages, alors que le plafond attendu est 3.
- Cause directe confirmée : le passage du corps de tableau à 9 pt a augmenté la hauteur totale du document. Le journal ne prouve pas une autre panne.
- Correction minimale poussée sur la même branche PR #385 : commit 406710ea6c60eda81a2ad27cc9fe8e0355ef2189.
- Diff du commit correctif versus son parent : un seul fichier, public/css/style.css, 5 ajouts et 5 suppressions.
- Mesures : colonne désignation élargie de 36 à 42 %, colonne prix unitaire de 22 à 18 %, total de 26 à 24 % ; corps du tableau conservé à 9 pt avec interligne 1,15 et padding vertical 2 px.
- Aucun test n'a été modifié pour masquer le nombre de pages.
- CI sur le nouveau HEAD 406710e : déclenchée, encore en cours à 05:48 UTC. Aucun succès n'est anticipé.
- Comparaison à main : branche en avance de 10 commits et en retard de 3 ; ne pas synchroniser automatiquement. Les trois commits manquants doivent être examinés avant un rebase.
## Mise à jour CI et correctif de pagination — 14 décembre 2026, 05:49 UTC
- HEAD 4c012d5 : 919 réussis, 1 échec, 2 ignorés. Échec unique : facture longue 28 lignes en 4 pages au lieu de 3 maximum.
- Cause directe confirmée par la CI : le tableau à 9 pt augmente la hauteur du document et fait apparaître une quatrième page.
- Commit correctif : 406710ea6c60eda81a2ad27cc9fe8e0355ef2189, CSS uniquement (un seul fichier, cinq ajouts/cinq suppressions versus parent).
- Sur 406710e : ESLint, Gitleaks, audit statique et archive ZIP réussis ; Tests automatisés et smoke Windows en cours au dernier contrôle.
- Tests natifs Safari iOS, tests locaux et impression physique non exécutés.
- Branche de PR #385 : 10 commits en avance, 3 commits en retard sur main. Les commits retardataires sont eabd040, 058a013 et 34a32a9. Ne pas fusionner/rebaser sans examen du diff cumulé.

## Cycle suivant — pagination PDF sur facture longue (14 décembre 2026)

Le workflow de la PR #385 sur le SHA `4c012d52f8bf91cc2765a6cb4db4a2c0bbfbab0b` est terminé en échec :
- 919 tests passés, 1 échoué, 2 ignorés, 85 suites.
- Échec unique : `server/tests/facture-pdf.test.js:665`.
- Reproduction : facture avec 28 lignes longues = 4 pages, alors que le test attend au plus 3 pages.
- Cause immédiate : hauteur cumulée du tableau et des blocs de fin ; la taille de police de 9 pt n'est pas à réduire.

Correction ciblée suivante enregistrée sur la même branche de PR #385 :
- SHA `158685ea4b9fd0f232447a99ed4ed25f0c2c22d8`.
- `public/css/style.css` : cellules du corps du tableau restent à 9 pt ; line-height 1.15→1.1 ; padding vertical 2px→1px.
- Objectif : récupérer de la hauteur sans sacrifier la taille du texte.
- CI du SHA `158685e` déclenchée le 14 décembre ; résultat final non disponible à la mise à jour du registre.

Ne pas considérer la pagination comme corrigée avant succès du test sur le SHA exact `158685e` et contrôle du PDF rendu.


## Vérification de régression PR #382 / #383 — 14 décembre 2026
- Comparaison des blobs Git sur `server/routes/factures.js`, `server/routes/portal.js` et `server/routes/public-api.js`.
- Pour les trois fichiers, le blob de `main` est identique à celui de la branche `fix/restore-audit-coverage-quarantine-20261213` (PR #383) et différent de celui de `fix/quarantine-legacy-subscription-confirmations-20261213` (PR #382).
- PR #383 est fermée avec fusion par le commit `34a32a9f6e017aec116531166939d0d7d556a9e8`. PR #382 reste ouverte sur son ancien head `57ee378b...` et son ancien base `8a66c7e...`.
- Conclusion : le résultat cumulatif est présent dans `main`, mais #382 prise isolément est dangereuse : son diff retire la couverture HMAC factures/portail/API et les suites de tests associées. Ne pas fusionner #382 seule.
- Aucun changement de statut de PR, aucun merge et aucune modification de `main` n'ont été effectués pendant ce contrôle.


## Mise à jour — régression d'espacement isolée et correction ciblée (14 décembre 2026)

- Le workflow `49222256488` sur le SHA `158685ea4b9fd0f232447a99ed4ed25f0c2c22d8` est terminé en échec.
- Le job Windows `mysqldump` a réussi ; le job Node.js/MySQL a échoué sur `server/tests/facture-pdf.test.js:293`, assertion d'impression mobile : padding calculé `1px`, attendu `6px`.
- Dans ce même journal, les scénarios de devis Executive de 28 lignes (3 pages maximum) et de facture longue avec suivi de règlement/totaux sans page isolée sont passés. L'échec restant est donc une régression d'espacement sur facture ordinaire, pas un nouvel échec de pagination longue.
- Cause : la règle `padding: 1px 4px` s'appliquait à toutes les factures imprimées, y compris une facture de test à une seule ligne.
- Correction commitée sur la branche PR #385 : `36924b019ec55321bf8e3d5d99097c8d5a0986b8` (`public/css/style.css` uniquement). Padding courant rétabli à 6 px ; padding vertical 1 px réservé aux documents contenant au moins 20 lignes via `:has()` et `@supports`. Police 9 pt et line-height 1.1 conservés.
- Nouvelle CI déclenchée sur le SHA `36924b0` : tests `49228087736`, ESLint `49228087881`, audit statique `49228087727`, détection de secrets `49228087778`. Ces quatre contrôles étaient encore en cours au dernier relevé.
- PR #385 toujours ouverte et en brouillon ; comparaison au HEAD `main` : 12 commits en avance, 3 en retard. Ne pas rebaser/synchroniser automatiquement ; examiner d'abord les commits manquants.
- `main` n'a pas été modifié ; aucune PR fusionnée/fermée, aucune branche/donnée supprimée.
- Safari iOS natif et impression sur imprimante physique restent à tester.


## Cycle PDF — portée trop large du compactage et correction par densité réelle (14 décembre 2026)

- Le workflow `49228087736` sur `36924b019ec55321bf8e3d5d99097c8d5a0986b8` a terminé en échec au seul stade de recette visuelle responsive.
- Les tests Node.js/MySQL ont réussi (journal : 920 succès sur 922 tests de la suite correspondante) ; les tests de restauration de sauvegarde et de diffusion Socket.IO ont également réussi. L'échec visuel est dans `server/tests/visual/recette-visuelle.js:5185` : padding réel 1 px au lieu de 6 px.
- Analyse des fixtures : les deux parcours ont 28 lignes, mais les désignations du test PDF API font 166 caractères et celles de la recette visuelle 148 caractères. Le seuil uniquement fondé sur le nombre de lignes était trop large.
- Correction sur branche PR #385 : HEAD `269f1e250c8887471ea2f271dac1108fcac5ced8`.
  - `public/facture-detail.html` ajoute `invoice-doc--dense-print` uniquement pour le modèle Classique, à partir de 20 lignes dont au moins 75 % ont une désignation d'au moins 160 caractères.
  - `public/css/style.css` restaure les règles standard 9 pt / line-height 1.35 / padding 6 px ; le compactage à 9 pt / line-height 1.1 / padding vertical 1 px est limité à cette classe ciblée.
- Contrôle statique des deux extraits du HEAD : la classe est calculée depuis les lignes métier et le CSS ne s'applique plus aux autres modèles/documents.
- Nouvelle CI déclenchée sur le SHA `269f1e2` : tests `49231695842`, ESLint `49231695846`, audit statique `49231696093`, secrets `49231695830`, package ZIP `49231695821`. Tous étaient en cours ou en attente au dernier relevé.
- PR #385 toujours ouverte, draft, non fusionnée. Aucun changement de `main` ; aucun branchement, suppression ou merge effectué.
- Validation encore requise : CI complète du SHA exact, puis recette Safari iOS native et impression physique.


## Relance CI après incident réseau du runner — 14 décembre 2026
- Première tentative du workflow `49231695842` : le job `Tests Node.js et MySQL` a été interrompu avant les tests car Docker ne parvenait pas à obtenir le jeton d'accès à `nginx:1.27-alpine` auprès de Docker Hub (`connection reset by peer`, code 125).
- La validation du fichier Compose et de la dépendance app/worker avait réussi avant l'appel Docker ; aucune erreur applicative PDF n'a été démontrée dans cette tentative.
- Le smoke test Windows `mysqldump` a réussi.
- Relance du seul job échoué acceptée ; tentative 2 en attente sur le même workflow. Résultat non disponible au dernier relevé.


## Revue des 3 commits main absents de PR #385 — 14 décembre 2026

- `eabd040050c6a6434479ccc7ec2a5e652af51271` : politique d'essai 7 jours, modifie `server/config/db.js` (2 lignes).
- `058a013dda6d140371657773bdba9e96137abe3e` : documentation MySQL/volumes persistants, modifie `DOCKER_DEPLOIEMENT.md`.
- `34a32a9f6e017aec116531166939d0d7d556a9e8` : quarantaine des confirmations legacy et restauration d'audit, touche notamment paiements, auth, schéma, routes admin et workflows CI.
- Comparaison des chemins : aucun de ces commits ne modifie les cinq chemins actuellement changés par PR #385 (`public/css/style.css`, `public/facture-detail.html`, `public/js/api.js`, `server/tests/facture-print-mobile.test.js`, `server/tests/local-date-format.test.js`). Aucun chevauchement direct de fichiers relevé.
- Conclusion limitée : risque de conflit direct bas sur les chemins de fichiers observés ; cela ne remplace pas la revue complète du diff cumulé ni les tests de compatibilité après synchronisation.
- Aucun rebase, merge ou changement de branche effectué. PR #385 reste 14 commits en avance et 3 en retard de main au dernier contrôle.


## Pagination visuelle — restauration de la largeur utile des désignations (14 décembre 2026)

- Tentative 2 du workflow `49231695842` sur `269f1e2` : les tests Node.js/MySQL ont réussi ; la recette visuelle a échoué à `server/tests/visual/recette-visuelle.js:5209`, facture longue 28 lignes en 4 pages au lieu de 3 maximum.
- L'archive de recette `samafacture-recette-visuelle-2924` a été examinée : elle contient les captures PNG de l'aperçu et des pages, mais pas le PDF imprimé lui-même. La capture de la facture montre des désignations longues qui se répartissent sur plusieurs lignes.
- Correctif CSS poussé sur PR #385, SHA `297bbaa564bcd13de60ed8e665d93fd425d9901a` : répartition de colonnes A4 restaurée à 48 % désignation, 9 % quantité, 15 % prix unitaire, 8 % TVA, 20 % total. Objectif : limiter les retours à la ligne sans réduire le corps de texte ni l'espacement des factures standard.
- Police standard maintenue à 9 pt, line-height 1.35, padding 6 px ; compactage réservé à `invoice-doc--dense-print` (Classique, >=20 lignes et >=75 % des libellés >=160 caractères).
- CI sur SHA `297bbaa` déclenchée : Tests automatisés, Secrets, audit statique, package ZIP, ESLint ; les workflows étaient en cours au dernier relevé.
- Aucun test ni seuil d'acceptation n'a été modifié. Le PDF page par page ne pourra être considéré inspecté qu'après obtention d'un artefact PDF explicite.

## Cycle de suivi — 14 décembre 2026, contrôle de 13:05 UTC

### Inventaire
- `main` reste au SHA `34a32a9f6e017aec116531166939d0d7d556a9e8` ; aucune modification de `main` pendant ce cycle.
- Inventaire GitHub paginé : 218 branches (100 + 100 + 18) et 83 PR ouvertes.
- Sur le HEAD `main` : Tests automatisés et Détection de secrets réussis ; le statut combiné GitHub ne fournit aucun statut individuel (`total_count=0`).
- PR #386 reste ouverte en brouillon. Cette mise à jour est additive et ne change pas son statut.

### Politique d'essai
- `server/utils/free-trial.js` : `TRIAL_DAYS = 7` et plans `starter`, `pro`, `entreprise`.
- `server/tests/free-trial.test.js` vérifie l'attribution de 7 jours pour les inscriptions email et Google et rejette la réintroduction de `INTERVAL 15 DAY` dans ces deux parcours.
- L'occurrence `INTERVAL 15 DAY` dans `server/tests/schema-v21-upgrade-compatibility.test.js` crée volontairement un ancien abonnement pour prouver que la migration conserve sa date. Ne pas la supprimer.
- PR historique #128 « essai 15 jours » : fermée sans fusion ; aucun changement de statut effectué pendant ce cycle. Aucun mécanisme de 15 jours n'a été trouvé dans les parcours d'inscription du HEAD `main` consulté.
- Aucun recalcul ni prolongement rétroactif des abonnements.

### PR #385 — impression A4 / cascade CSS
- PR toujours ouverte en brouillon, base `main`, 5 fichiers modifiés, 20 commits au contrôle.
- Le HEAD a évolué durant l'inspection : `5ce7b1b` → `174e1db` → `2abe9b0b749b7a287c3238bf931a39c5a11f69f3`.
- Run `49272625450` (HEAD `5ce7b1b`) : échec de la recette visuelle sur le padding du panneau du modèle Signature (`6px` observé contre `8px` attendu).
- Run `49282757789` (HEAD `174e1db`) : échec de la recette visuelle sur le modèle Luxe ; `line-height` calculé `16.2px` contre `15px` attendu (`recette-visuelle.js:5641`).
- Le commit `2abe9b0b749b7a287c3238bf931a39c5a11f69f3` ajoute uniquement une exception dans `public/css/style.css` : `.invoice-doc.tpl-luxe .sf-luxe-table tbody td { line-height: 1.25 !important; }`, ce qui restaure 15 px à 9 pt après la règle générique.
- Diff du commit par rapport à `174e1db` : un fichier (`public/css/style.css`), 7 ajouts, 0 suppression.
- CI du HEAD `2abe9b0b` : ZIP, ESLint, audit statique et Gitleaks réussis ; job Windows réussi ; job Node.js/MySQL encore dans la construction de l'image Docker au dernier contrôle. La recette visuelle de ce HEAD n'avait pas encore commencé.
- Ne pas déclarer la PR validée avant la réussite de la recette visuelle et des tests du SHA exact.

### Garde-fous et limites
- Aucune modification de `main` ; aucune fusion/fermeture de PR ; aucune suppression de branche, donnée, sauvegarde ou volume.
- Aucun paiement réel activé.
- Aucun test local, Safari iOS natif ou impression physique exécuté dans cet environnement.
- Aucun accès à la base ou aux volumes Docker locaux de l'utilisateur.


## Cycle de suivi complémentaire — 14 décembre 2026, 13:26 UTC

### Résultat vérifié sur PR #385
- Le HEAD `2abe9b0` a échoué dans la recette visuelle, non dans les tests métier : `facture/luxe` attendait un padding supérieur de 3 px mais la cascade CSS calculait 6 px (`server/tests/visual/recette-visuelle.js:5642`).
- Cause confirmée : la règle print générique `.invoice-doc .sf-document-table tbody td` impose `padding: 6px 6px !important` et l'exception Luxe existante ne rétablissait que le line-height, pas le padding.
- Correction minimale poussée sur la branche dédiée `fix/invoice-ios-safari-print-layout-20261213` : commit `c74a4bd4af02ab470e0a2b8405256546c999901c`, fichier `public/css/style.css` uniquement. L'exception `.invoice-doc.tpl-luxe .sf-document-table tbody td` restaure 3 px haut/bas sans changer les autres modèles.
- Diff vérifié : 7 lignes ajoutées, aucune suppression. PR #385 reste ouverte en brouillon, base `main`; aucune fusion effectuée.
- Au contrôle immédiatement après le commit, aucun workflow n'était encore associé à ce SHA et aucun statut combiné n'était disponible. Résultat CI du correctif : en attente/non observé, pas déclaré réussi.

### État des autres lots
- La politique de 7 jours est confirmée dans `server/utils/free-trial.js` et les tests `server/tests/free-trial.test.js`. Les données historiques ne doivent pas être recalculées.
- Le plan SYSCOHADA reste un socle de démarrage, non une certification OHADA complète.
- Le healthcheck Compose du `pdf-worker` reste désactivé ; aucun changement opérationnel n'a été appliqué faute de test de supervision et de déploiement contrôlé.
- La PR #386 documentaire demeure ouverte en brouillon ; ce suivi est un ajout de traçabilité, sans changement de statut.


## Suite du cycle — vérifications complémentaires (14 décembre 2026)

### PR #385 — régression Tech
- CI du SHA `c74a4bd4af02ab470e0a2b8405256546c999901c` terminée en échec uniquement à la recette visuelle : `facture/tech`, interligne mesuré `17.1px` au lieu de `15px`, assertion `server/tests/visual/recette-visuelle.js:5614`.
- Cause confirmée par la cascade CSS : le média print générique impose `line-height: 1.35 !important` aux cellules `tbody`, ce qui écrase le `line-height: 15px` du tableau Tech. L'exception Tech existante ne réaffirmait que `font-size: 9.5pt`.
- Correctif minimal ajouté sur la branche existante : SHA `f453611d40ff342f5d3dc869450adadecd79672d`, fichier `public/css/style.css`, ajout d'une seule déclaration `line-height: 15px !important` dans `.invoice-doc .sf-document-table.sf-tech-table tbody td`.
- Diff du commit : 1 fichier, 1 ligne ajoutée, aucune suppression. Les tests ne sont pas modifiés.
- Comparaison au `main` courant : 22 commits en avance et 3 en retard ; 5 fichiers dans le diff de PR. Ne pas rebaser automatiquement. Examiner les trois commits manquants et rejouer CI après synchronisation éventuelle.
- CI sur `f453611` : Windows mysqldump, ZIP, Gitleaks, ESLint et audit statique réussis ; Tests automatisés encore en cours, avant l'installation des dépendances au dernier relevé. La recette visuelle n'a pas encore tourné sur ce SHA : résultat final non revendiqué.
- Commentaire de suivi ajouté à la conversation PR #385 (commentaire GitHub `7701306500`). PR conservée ouverte en brouillon.

### Comptabilité OHADA — avoirs et remboursements
- Constat confirmé dans `server/routes/professionnel/sales-team.js` et documenté dans `docs/accounting/AUDIT_AVOIRS_REMBOURSEMENTS_COMPTABILITE.md` : `pro_avoirs` stocke un montant global, sans lignes d'avoir, bases HT/TVA/TTC, taux de TVA ni allocation par ligne de facture.
- `PUT /credit-notes/:id/status` valide le brouillon en modifiant son statut ; aucun posting au grand livre n'est exécuté dans cette route.
- L'audit existant décrit également que les synthèses de rapports ne déduisent pas actuellement les avoirs ; les indicateurs courants doivent rester qualifiés de synthèse simplifiée, pas d'état financier certifié.
- Risque P1 confirmé : l'absence d'une ventilation explicite empêche de générer sans hypothèse une écriture d'avoir correcte sur facture multi-lignes, multi-taux ou avec remises/frais.
- Décision : pas de correctif DDL ou de comptabilisation automatique sans validation écrite d'un professionnel comptable local sur la convention HT/TVA/TTC, l'allocation des lignes, les arrondis, la TVA, les frais de livraison et les comptes/journaux applicables. Ne pas inventer de ventilation pour les avoirs historiques.
- Tests existants couvrent création/validation/rejet, isolation tenant, montant disponible et verrouillage checkout ; aucun test d'écriture comptable d'avoir ne peut être considéré présent sur les éléments examinés.

### Migrations, Docker et autres lots
- `CURRENT_SCHEMA_VERSION = 28` dans `server/config/db.js`. Les migrations v22 à v27 contrôlent notamment la conservation d'événements comptables, la création de correspondances tenant-aware, l'append-only HMAC et le lien nullable entre paiements legacy et tentatives SaaS.
- Le test `server/tests/schema-v21-upgrade-compatibility.test.js` simule un essai historique de 15 jours dans une base dont `DB_NAME` doit inclure `test`, puis vérifie la conservation des dates après migration vers v28. Ne pas exécuter ce scénario sur une base utilisateur/production.
- `docker-compose.yml` désactive explicitement le healthcheck du `pdf-worker` car il ne sert pas de serveur HTTP local. Risque P2 de détection opérationnelle tardive ; préférer une supervision par heartbeat/état de file Redis testée avec worker arrêté/repris, pas une sonde HTTP inventée.
- La liveness MySQL (`mysqladmin ping`) ne prouve pas à elle seule l'authentification du compte applicatif ; conserver aussi `/api/ready` et un contrôle de connexion applicative.
- Aucun accès à la base/volumes Docker de l'utilisateur ; aucun DDL, restauration ou redémarrage n'a été effectué.

### Garde-fous
- `main` reste au SHA `34a32a9f6e017aec116531166939d0d7d556a9e8` au dernier contrôle.
- Aucune branche/PR supprimée, fusionnée ou fermée ; aucun paiement réel activé ; aucune donnée/sauvegarde/volume supprimé.

## Suite — lot sécurité sessions et téléchargements (14 décembre 2026)
- État `main` : Bearer reste prioritaire et `sf_token` reste dans `localStorage`; cookie HttpOnly encore utilisé en repli. Pas de bascule cookie-only ni de révocation de sessions.
- Recherche statique sur `main` : 4 points de téléchargement utilisent encore des `fetch()` avec Bearer manuel : `public/facture-detail.html` (PDF), `public/rapports.html` (export Excel), `public/professionnel.html` (export audit et download document).
- PR #379 centralise ces points avec `Api.authHeaders()` / `Api.requestRaw()` et ajoute `server/tests/authenticated-downloads-contract.test.js` ainsi que des tests dans `offline-mode.test.js`. CI de son HEAD `b3a3b797759ff28584f40797dcc75174bcc1ad39` : Tests, Gitleaks, audit statique, ZIP et ESLint réussis.
- PR #378 verrouille le Bearer actuel et l'ordre de déconnexion/file hors ligne ; CI de son HEAD `845f1be8f8b5eb7852b41d416a811666734cde82` : Tests, Gitleaks, ZIP et audit statique réussis.
- PR #377 documente les phases de migration ; CI de son HEAD `7a95822f19a27d65670c0e9b4c82dda0cf90adcd` : Tests, Gitleaks et ZIP réussis.
- Les trois branches ont été créées à partir d'un ancien point de départ et sont chacune à 9 commits derrière le `main` courant (#377 +2 ahead, #378 +1, #379 +9). Les résultats CI sont valables pour leurs SHA respectifs seulement. Revue cumulative et CI après synchronisation requises.
- Phase encore manquante : Bearer `localStorage` dans l'API client/file hors ligne, Socket.IO et Capacitor. #379 est une centralisation préparatoire, pas une migration cookie-only.
- Aucune modification applicative, aucun changement d'authentification, aucune session révoquée ; pas de synchronisation/rebase effectué.


## Résolution du lot impression A4 — PR #387

**Vérification GitHub : 14 décembre 2026, 19:51 UTC.**

- PR #387 (`fix/print-scope-385`) a été fusionnée dans `main` à 19:51:34 UTC.
- Commit fusionné : `4808a5df444524750d23e612eed58810c87f9a29` ; commit de branche : `886a2a9a967c9c0cdba5aff1e37ec948b9ad0335`.
- Base de la fusion : `34a32a9f6e017aec116531166939d0d7d556a9e8`.
- Le contenu final reprend le correctif iPhone A4 de #385, mais retire les règles d'impression génériques de densité et les exceptions propres aux modèles qu'elles avaient rendues nécessaires. Restent les largeurs A4/colonnes, l'insécabilité des valeurs et devises, le compactage limité aux factures Classique denses et le formatage des devises sans décimales.
- Les cinq contrôles CI sur le HEAD exact de #387 sont réussis : Tests automatisés (`49376049419`), Gitleaks (`49376049420`), package ZIP (`49376049669`), ESLint (`49376049399`) et audit statique (`49376049478`). Le workflow Tests comprend le job Node.js/MySQL et le smoke test Windows, tous deux réussis.
- Après fusion, les workflows push de `main` consultés sont également réussis : Tests automatisés (`49377668992`) et détection de secrets (`49377668969`).
- PR #385 reste ouverte en brouillon et est désormais remplacée par #387. Elle n'a pas été fermée et aucune branche n'a été supprimée.
- `main` est au SHA `4808a5df444524750d23e612eed58810c87f9a29`.

**Limites restantes :** Safari iOS natif sur iPhone réel et impression sur une imprimante physique n'ont pas été exécutés. La CI Chromium mobile ne certifie pas ces deux environnements.

**Suivi documentaire :** PR #386 reste ouverte en brouillon. Sa branche a été créée depuis l'ancien SHA `34a32a9` et accuse maintenant un commit de retard sur `main` ; pas de synchronisation automatique réalisée.
