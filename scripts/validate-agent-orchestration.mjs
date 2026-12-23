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
    subagents: [
      "expert-comptable-syscohada",
      "auditeur-securite",
      "developpeur-backend",
      "developpeur-frontend",
      "qa-validateur",
      "reviewer-code"
    ]
  },
  "expert-comptable-syscohada": { mode: "subagent", edit: "deny", shell: "deny" },
  "auditeur-securite": { mode: "subagent", edit: "deny", shell: "deny" },
  "developpeur-backend": { mode: "subagent", edit: "ask", shell: "ask" },
  "developpeur-frontend": { mode: "subagent", edit: "ask", shell: "ask" },
  "qa-validateur": { mode: "subagent", edit: "deny", shell: "ask" },
  "reviewer-code": { mode: "subagent", edit: "deny", shell: "deny" }
};

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function frontmatter(content, file) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  assert(match, `Missing YAML frontmatter: ${file}`);
  return match[1];
}

function permission(front, action, resource = "*") {
  const blocks = [...front.matchAll(/- action:\s*(\S+)\s*\n\s*resource:\s*"?([^"\n]+)"?\s*\n\s*effect:\s*(allow|ask|deny)/g)];
  const matching = blocks
    .filter(match => match[1] === action && match[2].trim() === resource)
    .map(match => match[3]);
  return matching.at(-1) ?? null;
}

const configText = await readFile(configPath, "utf8");
const config = JSON.parse(configText);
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

  assert(new RegExp(`^description:\\s*.+$`, "m").test(front), `Missing description: ${id}`);
  assert(new RegExp(`^mode:\\s*${rules.mode}$`, "m").test(front), `Incorrect mode: ${id}`);

  for (const action of ["edit", "shell"]) {
    assert(permission(front, action) === rules[action], `Incorrect ${action} permission for ${id}: expected ${rules[action]}, got ${permission(front, action)}`);
  }

  assert(!/^model:\s*\S+/m.test(front), `Agent ${id} must inherit the session model; do not pin a provider/model.`);

  if (rules.subagents) {
    for (const child of rules.subagents) {
      assert(
        new RegExp(`- action: subagent\\s*\\n\\s*resource: "?\\${child}"?\\s*\\n\\s*effect: allow`).test(front),
        `Orchestrator cannot delegate to ${child}`
      );
    }
  }
}

const readme = await readFile(path.join(root, "AGENTS.md"), "utf8");
assert(readme.includes("sunupilot-orchestrator"), "AGENTS.md must document the orchestrator.");
assert(readme.includes("expert-comptable-syscohada"), "AGENTS.md must document accounting delegation.");
assert(readme.includes("auditeur-securite"), "AGENTS.md must document security delegation.");

console.log(`Validated ${expectedIds.length} OpenCode agents, default agent and permission boundaries.`);
