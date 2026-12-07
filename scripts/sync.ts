// Regenerates the plugin's agent preset and skill library from an omp-superkit checkout.
// Usage: bun scripts/sync.ts [path-to-omp-superkit]
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const superkit = resolve(process.argv[2] ?? process.env.SUPERKIT_DIR ?? join(homedir(), ".omp/agent/extensions/omp-superkit"));
const plugin = resolve(import.meta.dir, "../plugin");
const source = resolve(import.meta.dir, "../source");

// Tools an agent definition may list, from the default main agent's tools (observed with `agy -p`, 1.5.25).
// `call_mcp_tool`, `list_resources` and `read_resource` are attached by the host with MCP, and `swarm` by
// the built-in swarm plugin; listing them in an agent fails with `tool ... not found in registry`.
export const AGY_TOOLS = [
  "ask_question", "define_subagent", "edit_file", "invoke_subagent", "manage_subagents", "manage_task",
  "read_file", "run_command", "run_workflow", "schedule", "search_web", "send_message", "update_steps", "write_file",
] as const;

// Skills left out of the library: they need OMP-only surfaces (Eval browser/computer, session archive,
// native goals with Boulder ledgers, memory) that this port does not provide yet.
const EXCLUDED: Record<string, true> = Object.fromEntries([
  "browser", "frontend", "visual-qa", "recall", "recap-current-session", "recap-session-video", "reflection",
  "super", "super-plan", "super-run", "super-loop", "super-graph", "super-research",
].map(name => [name, true]));

// Skills exposed to agy as real skills (advertised and slash-invocable); the rest stay in the library.
const EXPOSED = ["superstack", "moonshot"] as const;

// One main agent per model family agy offers (`agy models`, 1.5.25), each with the omp-superkit preset
// that superkit's own routing picks for that model. agy agents cannot pin a model (frontmatter `model`
// accepts only tiers such as `inherit`), so the user pairs the agent with `--model`.
export const AGENTS = [
  { name: "superkit", preset: "gemini-4-argon", models: "Gemini models (Neon, Carbon, Hydrogen, Orchestrator)" },
  { name: "superkit-opus", preset: "claude-opus-5-5", models: "Claude Opus 5.5" },
  { name: "superkit-sonnet", preset: "claude-sonnet-5-5", models: "Claude Sonnet 5.5" },
] as const;

interface Catalog {
  readonly buildPreset: (name: string, options: object) => { readonly prompt: string } | undefined;
}

function renderPreset(catalog: Catalog, name: string, host: string): string {
  // Same entry point superkit uses at run time, so per-model shared-section settings apply.
  const preset = catalog.buildPreset(name, { selectedTools: [...AGY_TOOLS], surface: "terminal", subagent: false });
  if (!preset) throw new Error(`omp-superkit has no preset named ${name}`);
  return `${preset.prompt.trim()}\n\n${host}\n`;
}

function frontmatter(fields: Record<string, string>): string {
  return ["---", ...Object.entries(fields).map(([key, value]) => `${key}: ${value}`), "---", ""].join("\n");
}

async function main(): Promise<void> {
  const catalogPath = join(superkit, "prompts/models/catalog.js");
  if (!existsSync(catalogPath)) throw new Error(`omp-superkit not found at ${superkit}`);
  const version: string = JSON.parse(readFileSync(join(superkit, "package.json"), "utf8")).version;
  // The superkit checkout is chosen at run time, so its module path cannot be a static import.
  const catalog: Catalog = await import(catalogPath);
  const host = readFileSync(join(source, "host.md"), "utf8").trim();

  const agents = join(plugin, "agents");
  rmSync(agents, { recursive: true, force: true });
  mkdirSync(agents, { recursive: true });
  for (const agent of AGENTS) {
    writeFileSync(join(agents, `${agent.name}.md`), frontmatter({
      name: agent.name,
      description: JSON.stringify(`Main agent for ${agent.models}: omp-superkit ${version} preset ${agent.preset}, adapted to the Antigravity CLI.`),
      mainAgent: "true",
      subagent: "false",
      tools: `[${AGY_TOOLS.join(", ")}]`,
    }) + "\n" + renderPreset(catalog, agent.preset, host));
  }

  const library = join(plugin, "library");
  rmSync(library, { recursive: true, force: true });
  mkdirSync(library, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(join(superkit, "skills")).sort()) {
    if (EXCLUDED[name] || !existsSync(join(superkit, "skills", name, "SKILL.md"))) continue;
    cpSync(join(superkit, "skills", name), join(library, name), { recursive: true });
    copied.push(name);
  }

  const skills = join(plugin, "skills");
  for (const name of EXPOSED) rmSync(join(skills, name), { recursive: true, force: true });
  for (const name of EXPOSED) {
    const original = readFileSync(join(library, name, "SKILL.md"), "utf8");
    const description = /^description:\s*(.+)$/m.exec(original)?.[1] ?? JSON.stringify(name);
    mkdirSync(join(skills, name), { recursive: true });
    writeFileSync(join(skills, name, "SKILL.md"), frontmatter({ name, description }) + `
# ${name}

This is an entry point. The full procedure is the library copy of \`${name}\`: read \`../../library/${name}/SKILL.md\`, resolved against the directory of this file, and follow it. Apply the library rules from the superkit agent preset ("Superkit library") while doing so.
`);
  }
  writeFileSync(join(plugin, "library/SOURCE.md"), `# Library source\n\nCopied by \`scripts/sync.ts\` from omp-superkit ${version}. Do not edit by hand; edit upstream or the sync script.\n\nSkills: ${copied.join(", ")}\n`);
  console.log(JSON.stringify({ superkit, version, agents: AGENTS.map(agent => agent.name), library: copied.length, exposed: EXPOSED }));
}

if (import.meta.main) await main();
