import { execFileSync } from "node:child_process";
import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const strict = args.includes("--strict");
const dirIndex = args.indexOf("--dir");
const configuredDir = dirIndex >= 0 ? args[dirIndex + 1] : process.env.SUNUPILOT_SHARED_MEMORY_DIR;
const memoryDir = path.resolve(
  configuredDir || path.join(projectRoot, "..", "claude-shared-memory")
);

const controlFiles = ["SECURITY.md", "RULES.md", "ACCESS-CONTROL.json", "PROJECTS/registry.json"];
const projectFiles = ["PROJECTS/SUNUPILOT.md", "TASKS/SUNUPILOT.md"];

async function resolveRegularFile(relativePath, memoryRoot) {
  const fullPath = path.join(memoryDir, relativePath);
  const stats = await lstat(fullPath);
  if (!stats.isFile() || stats.isSymbolicLink()) {
    throw new Error("Expected a regular, non-symlink file: " + relativePath);
  }

  const resolved = await realpath(fullPath);
  const relative = path.relative(memoryRoot, resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Memory path escapes repository: " + relativePath);
  }
  return resolved;
}

async function main() {
  let rootStats;
  try {
    rootStats = await lstat(memoryDir);
  } catch (error) {
    if (error?.code === "ENOENT") {
      console.log("SHARED_MEMORY_NOT_CONFIGURED");
      console.log("Expected path: " + memoryDir);
      console.log("Clone the private memory repository beside SUNUPILOT or set SUNUPILOT_SHARED_MEMORY_DIR.");
      if (strict) process.exitCode = 2;
      return;
    }
    throw error;
  }

  if (!rootStats.isDirectory() || rootStats.isSymbolicLink()) {
    throw new Error("Shared memory path must be a real directory, not a symlink.");
  }

  const memoryRoot = await realpath(memoryDir);
  execFileSync("git", ["-C", memoryDir, "rev-parse", "--show-toplevel"], { stdio: "ignore" });
  const dirty = execFileSync(
    "git",
    ["-C", memoryDir, "status", "--porcelain", "--untracked-files=no"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
  ).trim().length > 0;

  const controlPaths = {};
  for (const file of controlFiles) controlPaths[file] = await resolveRegularFile(file, memoryRoot);

  const access = JSON.parse(await readFile(controlPaths["ACCESS-CONTROL.json"], "utf8"));
  const registry = JSON.parse(await readFile(controlPaths["PROJECTS/registry.json"], "utf8"));
  const project = registry.projects?.find(item => item?.id === "sunupilot");
  const aclProject = access.projects?.sunupilot;
  const principal = access.principals?.["opencode-workstation"];

  if (!project || !aclProject) {
    throw new Error("The SUNUPILOT project is missing from the memory registry or access policy.");
  }
  if (project.memory_file !== "PROJECTS/SUNUPILOT.md" ||
      project.handoff_file !== "TASKS/SUNUPILOT.md" ||
      aclProject.path !== project.memory_file ||
      aclProject.task_path !== project.handoff_file) {
    throw new Error("SUNUPILOT memory paths do not match the approved integration paths.");
  }
  if (access.policy?.default !== "deny" || access.policy?.project_isolation !== true) {
    throw new Error("Shared memory policy must keep deny-by-default and project isolation enabled.");
  }

  const grant = aclProject.grants?.["opencode-workstation"];
  const rolePermissions = grant ? access.roles?.[grant] : null;
  const enrolled = principal?.status === "active";
  const canRead = Array.isArray(rolePermissions) &&
    (rolePermissions.includes("*") || rolePermissions.includes("memory:read"));

  if (!enrolled || !canRead) {
    console.error("SHARED_MEMORY_ACCESS_BLOCKED");
    console.error("opencode-workstation is not enrolled with memory:read access to sunupilot.");
    console.error("No SUNUPILOT project file was read. The owner must explicitly configure enrollment and the project grant.");
    if (strict) process.exitCode = 2;
    return;
  }

  for (const file of projectFiles) await resolveRegularFile(file, memoryRoot);

  console.log("SHARED_MEMORY_READ_ALLOWED");
  console.log("Project: sunupilot");
  console.log("Allowed files: SECURITY.md, RULES.md, ACCESS-CONTROL.json, PROJECTS/registry.json, PROJECTS/SUNUPILOT.md, TASKS/SUNUPILOT.md");
  console.log("Shared clone working tree: " + (dirty ? "modified (do not pull automatically)" : "clean"));
  console.log("This check grants read access only; it never authorizes memory writes.");
}

main().catch(error => {
  console.error("Shared memory check failed: " + error.message);
  process.exitCode = 1;
});
