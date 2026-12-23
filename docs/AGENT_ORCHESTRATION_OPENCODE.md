# Orchestration multi-agents OpenCode — SUNUPILOT

## Point d'entrée

Le fichier racine `opencode.jsonc` définit `sunupilot-orchestrator` comme agent principal par défaut. Les profils sont enregistrés sous `.opencode/agents/`, au format Markdown V2 documenté par OpenCode.

Aucun modèle n'est fixé dans les profils. Un sous-agent sans champ `model` hérite du modèle de la session parente. Le choix du fournisseur et du modèle reste donc celui de la session OpenCode ; le routage des compétences et le choix du modèle sont deux mécanismes distincts.

## Équipe

| Agent | Rôle | Autorisations principales |
|---|---|---|
| `sunupilot-orchestrator` | Coordonne les tâches et délègue | Édition et shell avec approbation ; délégation limitée aux six profils déclarés |
| `expert-comptable-syscohada` | Revue des factures, taxes, soldes, règlements et règles comptables | Lecture seule |
| `auditeur-securite` | Authentification, autorisations, isolation multi-sociétés, webhooks et paiements | Lecture seule |
| `developpeur-backend` | API, Node.js, MySQL, migrations et intégrations | Édition et shell avec approbation |
| `developpeur-frontend` | UI, responsive, accessibilité et Capacitor | Édition et shell avec approbation |
| `qa-validateur` | Tests ciblés, intégration et non-régression | Shell avec approbation ; aucune édition |
| `reviewer-code` | Revue indépendante du diff | Lecture seule |

## Cycle recommandé

1. L'orchestrateur classe la demande et charge les skills nécessaires.
2. Il consulte les spécialistes comptable et sécurité lorsque la portée concerne leurs domaines.
3. Il demande un plan, les fichiers concernés, les critères d'acceptation et les tests.
4. Après autorisation, il délègue l'implémentation à un seul développeur à la fois.
5. QA exécute uniquement les commandes de test approuvées dans un environnement isolé.
6. Le reviewer indépendant examine le diff et les risques de régression.
7. L'orchestrateur synthétise preuves, résultats, limites et fichiers modifiés.

Les analyses read-only peuvent être menées en parallèle. Ne jamais lancer deux agents développeurs en écriture simultanément sur des zones qui se recoupent.

## Limites de sécurité

- Les spécialistes d'analyse et le reviewer ne peuvent ni éditer ni lancer de commandes shell.
- Les développeurs sont soumis à une approbation pour les éditions et commandes.
- QA peut exécuter des commandes uniquement après approbation et doit vérifier que les tests sont isolés.
- Seul l'orchestrateur peut lancer des sous-agents, et uniquement les six profils explicitement autorisés ; les spécialistes ne peuvent pas imbriquer de délégations.
- Aucun profil n'est autorisé à effectuer un paiement live, une migration destructive, un déploiement, un push ou une fusion implicite.
- Les règles spécifiques SUNUPILOT dans `AGENTS.md` restent prioritaires.

## Mémoire centrale partagée

SUNUPILOT utilise un clone séparé du dépôt privé claude-shared-memory, non inclus comme sous-module. Voir [SHARED_MEMORY_OPENCODE.md](SHARED_MEMORY_OPENCODE.md) pour l'installation et les limites.

Le coordinateur doit lancer node scripts/check-shared-memory.mjs --strict avant toute lecture de la mémoire. L'identité opencode-workstation est actuellement en attente d'enrôlement ; tant que le contrôle échoue, aucun fichier mémoire SUNUPILOT ne doit être ouvert. Après autorisation, seuls SECURITY.md, RULES.md, ACCESS-CONTROL.json, PROJECTS/registry.json, PROJECTS/SUNUPILOT.md et TASKS/SUNUPILOT.md sont dans le périmètre. Aucun autre projet ni recherche globale.

L'accès est en lecture seule. Les sous-agents reçoivent le contexte nécessaire via l'orchestrateur ; aucune écriture dans le dépôt mémoire, aucun commit ni push. Le propriétaire doit accorder séparément tout futur droit d'écriture.

## Vérification locale

Depuis la racine du projet :

```powershell
node --check scripts/validate-agent-orchestration.mjs
node scripts/validate-agent-orchestration.mjs
opencode
```

Dans OpenCode, sélectionner l'agent `sunupilot-orchestrator` ou créer une nouvelle session pour prendre en compte le nouveau `default_agent`. Lister les agents disponibles, puis tester d'abord une demande de diagnostic en lecture seule.

Le workflow GitHub `.github/workflows/agent-skills-integration.yml` vérifie également la présence des profils, leurs permissions et l'absence de modèle fournisseur épinglé.

## Note

Les profils réduisent les droits disponibles via les outils OpenCode, mais ne remplacent pas l'isolation de l'environnement, les sauvegardes, les protections GitHub, la revue humaine ni les contrôles de production. La conformité d'un agent dépend aussi de son comportement et du modèle utilisé.
