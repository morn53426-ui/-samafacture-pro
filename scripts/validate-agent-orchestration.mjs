import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const agentsDir = path.join(root, ".opencode", "agents");
const configPath = path.join(root, "opencode.jsonc");

const expected = {
  "sunupilot-orchestrator": {
    mode: "primary",
    edit: "ask",
    shell: "ask",
    subagent: "deny",
    children: [
      "expert-comptable-syscohada",
      "auditeur-securite",
      "developpeur-backend",
      "developpeur-frontend",
      "qa-validateur",
      "reviewer-code"
    ]
  },
  "expert-comptable-syscohada": { mode: "subagent", edit: "deny", shell: "deny", subagent: "deny" },
  "auditeur-securite": { mode: "subagent", edit: "deny", shell: "deny", subagent: "deny" },
  "developpeur-backend": { mode: "subagent", edit: "ask", shell: "ask", subagent: "deny" },
  "developpeur-frontend": { mode: "subagent", edit: "ask", shell: "ask", subagent: "deny" },
  "qa-validateur": { mode: "subagent", edit: "deny", shell: "ask", subagent: "deny" },
  "reviewer-code": { mode: "subagent", edit: "deny", shell: "deny", subagent: "deny" }
};

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function frontmatter(content, file) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  assert(match, `Missing YAML frontmatter: ${file}`);
  return match[1];
}

function permissionBlocks(front) {
  return [...front.matchAll(/- action:\s*(\S+)\s*\r?\n\s*resource:\s*"?([^"\r\n]+)"?\s*\r?\n\s*effect:\s*(allow|ask|deny)/g)]
    .map(match => ({ action: match[1], resource: match[2].trim(), effect: match[3] }));
}

function permission(front, action, resource = "*") {
  const matching = permissionBlocks(front)
    .filter(rule => rule.action === action && rule.resource === resource);
  return matching.at(-1)?.effect ?? null;
}

const config = JSON.parse(await readFile(configPath, "utf8"));
assert(config.default_agent === "sunupilot-orchestrator", "default_agent must be sunupilot-orchestrator");

const diskFiles = (await readdir(agentsDir)).filter(name => name.endsWith(".md"));
const diskIds = diskFiles.map(name => name.slice(0, -3)).sort();
const expectedIds = Object.keys(expected).sort();

assert(
  JSON.stringify(diskIds) === JSON.stringify(expectedIds),
  `Unexpected agent profile set. Found: ${diskIds.join(", ")}`
);

for (const [id, rules] of Object.entries(expected)) {
  const file = path.join(agentsDir, id + ".md");
  const content = await readFile(file, "utf8");
  const front = frontmatter(content, file);

  assert(/^description:\s*.+$/m.test(front), `Missing description: ${id}`);
  assert(new RegExp(`^mode:\\s*${rules.mode}$`, "m").test(front), `Incorrect mode: ${id}`);

  for (const action of ["edit", "shell", "subagent"]) {
    assert(
      permission(front, action) === rules[action],
      `Incorrect ${action} permission for ${id}: expected ${rules[action]}, got ${permission(front, action)}`
    );
  }

  assert(
    !/^model:\s*\S+/m.test(front),
    `Agent ${id} must inherit the session model; do not pin a provider/model.`
  );

  if (rules.children) {
    const allowedChildren = permissionBlocks(front)
      .filter(rule => rule.action === "subagent" && rule.effect === "allow")
      .map(rule => rule.resource);

    for (const child of rules.children) {
      assert(allowedChildren.includes(child), `Orchestrator cannot delegate to ${child}`);
    }
  }
}

const instructions = await readFile(path.join(root, "AGENTS.md"), "utf8");
const orchestrator = await readFile(path.join(agentsDir, "sunupilot-orchestrator.md"), "utf8");
const memoryGuide = await readFile(path.join(root, "docs", "SHARED_MEMORY_OPENCODE.md"), "utf8");
assert(instructions.includes("sunupilot-orchestrator"), "AGENTS.md must document the orchestrator.");
assert(instructions.includes("expert-comptable-syscohada"), "AGENTS.md must document accounting delegation.");
assert(instructions.includes("auditeur-securite"), "AGENTS.md must document security delegation.");
assert(instructions.includes("Mémoire centrale partagée"), "AGENTS.md must document shared memory.");
assert(orchestrator.includes("check-shared-memory.mjs --strict"), "Orchestrator must check shared-memory authorization.");
assert(memoryGuide.includes("opencode-workstation"), "Shared-memory guide must document the local client identity.");
assert(memoryGuide.includes("lecture seule"), "Shared-memory integration must remain read-only.");

console.log(`Validated ${expectedIds.length} OpenCode agents, default agent and permission boundaries.`);
