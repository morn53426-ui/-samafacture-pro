import { cp, lstat, mkdir, readFile, readdir, readlink } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceRoot = path.join(projectRoot, "agent", "skills");
const targetRoot = path.join(projectRoot, ".agents", "skills");
const checkOnly = process.argv.includes("--check");

async function exists(filePath) {
  try {
    await lstat(filePath);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

async function listTree(root, current = root) {
  const entries = await readdir(current, { withFileTypes: true });
  const result = [];

  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const absolutePath = path.join(current, entry.name);
    const relativePath = path.relative(root, absolutePath).split(path.sep).join("/");
    const stats = await lstat(absolutePath);

    if (stats.isDirectory()) {
      result.push(...await listTree(root, absolutePath));
    } else if (stats.isSymbolicLink()) {
      result.push({ path: relativePath, type: "symlink", value: await readlink(absolutePath) });
    } else if (stats.isFile()) {
      result.push({ path: relativePath, type: "file", value: await readFile(absolutePath) });
    } else {
      throw new Error("Type de fichier non pris en charge : " + absolutePath);
    }
  }

  return result;
}

async function isIdentical(source, destination) {
  const [sourceEntries, destinationEntries] = await Promise.all([
    listTree(source),
    listTree(destination)
  ]);

  if (sourceEntries.length !== destinationEntries.length) return false;

  return sourceEntries.every((entry, index) => {
    const other = destinationEntries[index];
    if (!other || entry.path !== other.path || entry.type !== other.type) return false;

    if (entry.type === "symlink") return entry.value === other.value;
    return entry.value.equals(other.value);
  });
}

try {
  if (!await exists(sourceRoot)) {
    throw new Error(
      "Le sous-module agent/skills est absent. Exécute d'abord : git submodule update --init --recursive agent"
    );
  }

  const sourceEntries = await readdir(sourceRoot, { withFileTypes: true });
  const skills = sourceEntries
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort((a, b) => a.localeCompare(b));

  if (skills.length === 0) {
    throw new Error("Aucun skill trouvé dans agent/skills.");
  }

  const planned = [];
  const conflicts = [];

  for (const name of skills) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) {
      conflicts.push(name + " : nom de skill inattendu");
      continue;
    }

    const source = path.join(sourceRoot, name);
    const destination = path.join(targetRoot, name);
    const skillFile = path.join(source, "SKILL.md");

    if (!await exists(skillFile)) {
      conflicts.push(name + " : SKILL.md absent de la source");
      continue;
    }

    if (await exists(destination)) {
      if (await isIdentical(source, destination)) {
        planned.push({ name, action: "identique" });
      } else {
        conflicts.push(name + " : le dossier cible existe avec un contenu différent ; aucune écriture effectuée");
      }
    } else {
      planned.push({ name, action: "copier" });
    }
  }

  if (conflicts.length > 0) {
    throw new Error(
      "Conflits détectés avant copie :\n- " + conflicts.join("\n- ") +
      "\nAucun skill n'a été modifié. Examine les conflits manuellement."
    );
  }

  const toCopy = planned.filter(item => item.action === "copier");
  const alreadyInstalled = planned.filter(item => item.action === "identique").length;

  if (checkOnly) {
    console.log("Vérification OK : " + toCopy.length + " à installer, " +
      alreadyInstalled + " déjà identiques. Aucun fichier modifié.");
    process.exit(0);
  }

  await mkdir(targetRoot, { recursive: true });

  for (const item of toCopy) {
    await cp(
      path.join(sourceRoot, item.name),
      path.join(targetRoot, item.name),
      { recursive: true, errorOnExist: true, force: false }
    );
  }

  console.log(
    "Installation terminée : " + toCopy.length + " skill(s) copié(s), " +
    alreadyInstalled + " déjà identique(s), " + skills.length + " contrôlé(s)."
  );
} catch (error) {
  console.error("Installation des Agent Skills impossible : " + error.message);
  process.exitCode = 1;
}
