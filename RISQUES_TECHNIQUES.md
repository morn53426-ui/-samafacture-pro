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
