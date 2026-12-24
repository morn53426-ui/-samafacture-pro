# Agent Skills Addy Osmani — intégration OpenCode dans SUNUPILOT

## Source

Le dépôt amont est conservé comme sous-module Git dans `agent/` :

- Dépôt : https://github.com/addyosmani/agent-skills
- Commit amont épinglé au moment de cette intégration : `702dac3bb2282d8c88c003acb15070e21331cd08`
- Licence du dépôt amont : MIT (conserver les avis de copyright et le fichier LICENSE lors de toute redistribution).

Le sous-module garde une copie de référence du dépôt upstream. OpenCode ne découvre pas automatiquement les skills à l'intérieur d'un sous-module imbriqué dans `agent/` : ils doivent être installés dans le chemin de découverte du projet.

## Installation locale

Depuis la racine du dépôt SUNUPILOT :

```powershell
git submodule update --init --recursive agent
node scripts/install-agent-skills.mjs
```

Le script copie les répertoires de skills du sous-module vers `.agents/skills/`, chemin déjà utilisé par SUNUPILOT et reconnu par OpenCode.

Pour contrôler sans modifier de fichier :

```powershell
node scripts/install-agent-skills.mjs --check
```

Le script :
- vérifie que chaque skill source contient `SKILL.md` ;
- vérifie tous les conflits avant d'écrire le moindre fichier ;
- n'écrase jamais un skill existant ;
- ignore les skills déjà installés si leur contenu est identique ;
- copie tout le répertoire d'un skill, y compris ses références et scripts.

En cas de conflit, il s'arrête et demande une comparaison manuelle. Ne supprime pas les skills locaux existants pour forcer l'installation.

## Utilisation dans OpenCode

Ouvre la racine du dépôt dans OpenCode. Les skills doivent apparaître sous `.agents/skills/<nom>/SKILL.md`.

Pour une demande, l'agent doit :
1. identifier les skills correspondant réellement à la tâche ;
2. lire leur `SKILL.md` avant d'agir ;
3. suivre les étapes et critères du skill ;
4. combiner les skills SUNUPILOT existants avec les skills Addy Osmani sans remplacer les règles métier, comptables, de sécurité ou de déploiement du projet.

Les skills existants de SUNUPILOT, notamment `unslop`, `emil-design-eng`, `break-ui`, `mobile-native` et les skills d'animation, restent prioritaires pour leurs domaines spécifiques.

## Mise à jour de la source amont

Le sous-module est volontairement épinglé sur un commit précis. Pour proposer une mise à jour, sur une branche dédiée :

```powershell
git -C agent fetch origin
git -C agent checkout origin/main
git add agent
node scripts/install-agent-skills.mjs --check
```

Examine les différences et les conflits, puis actualise les skills installés avec une revue manuelle contrôlée. Mets à jour le gitlink du sous-module dans une Pull Request ; ne déplace jamais automatiquement le pointeur de `main`.

## Validation

Après installation :
- vérifier la présence de `SKILL.md` dans les 26 répertoires upstream ;
- lancer `node scripts/install-agent-skills.mjs --check` ;
- vérifier `git status --short` ;
- vérifier dans OpenCode que les skills pertinents sont détectables ;
- ne pas annoncer que des tests applicatifs ont été exécutés par la simple installation des skills.
