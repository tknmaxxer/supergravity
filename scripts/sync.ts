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

// One main agent per model agy offers (`agy models`, 1.5.25). `model` is the ID superkit's own routing
// resolves to a preset (all Gemini models share gemini-4-argon); `tuning` names a supergravity file in
// source/models/ that adds model-specific guidance on top. agy agents cannot pin a model (frontmatter
// `model` accepts only tiers such as `inherit`), so the user pairs the agent with `--model`.
export const AGENTS = [
  { name: "superkit", model: "gemini-4-neon", label: "Gemini 4 Neon" },
  { name: "superkit-carbon", model: "gemini-4-carbon", label: "Gemini 4 Carbon", tuning: "gemini-4-carbon" },
  { name: "superkit-hydrogen", model: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", tuning: "gemini-4-hydrogen" },
  { name: "superkit-orchestrator", model: "gemini-pro-orchestrator", label: "Orchestrator (Neon, Carbon or Argon planner)", tuning: "orchestrator" },
  { name: "superkit-opus", model: "claude-opus-5-5", label: "Claude Opus 5.5" },
  { name: "superkit-sonnet", model: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
] as const;

// superkit selects rules by the host's tool names. agy offers the same capabilities as OMP's `ask`,
// `todo` and `task` under other names, so render with OMP's names and then rename them in the text,
// the way superkit itself renames upstream tool names for OMP.
const OMP_EQUIVALENTS: Record<string, string> = { ask: "ask_question", todo: "update_steps", task: "invoke_subagent" };

interface Presets {
  readonly renderPreset: (model: { id: string }, options: { surface: "terminal"; toolNames: string[]; subagent: boolean }) => { readonly name: string; readonly prompt: string } | undefined;
}

function renderAgent(presets: Presets, model: string, tuning: string, host: string): { preset: string; body: string } {
  const toolNames = [...AGY_TOOLS, ...Object.keys(OMP_EQUIVALENTS)];
  const rendered = presets.renderPreset({ id: model }, { surface: "terminal", toolNames, subagent: false });
  if (!rendered) throw new Error(`omp-superkit has no preset for ${model}`);
  let prompt = rendered.prompt
    .replace("## OMP todo updates", "## Step updates")
    .replaceAll("emit todo in the same response", "emit update_steps in the same response")
    .replaceAll("task's advertised", "invoke_subagent's advertised");
  for (const [omp, agy] of Object.entries(OMP_EQUIVALENTS)) prompt = prompt.replaceAll(`\`${omp}\``, `\`${agy}\``);
  return { preset: rendered.name, body: [prompt.trim(), tuning.trim(), host].filter(Boolean).join("\n\n") + "\n" };
}

function frontmatter(fields: Record<string, string>): string {
  return ["---", ...Object.entries(fields).map(([key, value]) => `${key}: ${value}`), "---", ""].join("\n");
}

async function main(): Promise<void> {
  const presetsPath = join(superkit, "src/request/presets.ts");
  if (!existsSync(presetsPath)) throw new Error(`omp-superkit not found at ${superkit}`);
  const version: string = JSON.parse(readFileSync(join(superkit, "package.json"), "utf8")).version;
  // The superkit checkout is chosen at run time, so its module path cannot be a static import.
  const presets: Presets = await import(presetsPath);
  // Shared blocks, in the order superkit assembles them: agy host rules, then superkit's environment blocks.
  const host = ["host.md", "environment.md"].map(file => readFileSync(join(source, file), "utf8").trim()).join("\n\n");

  const agents = join(plugin, "agents");
  rmSync(agents, { recursive: true, force: true });
  mkdirSync(agents, { recursive: true });
  for (const agent of AGENTS) {
    const tuning = "tuning" in agent ? readFileSync(join(source, "models", `${agent.tuning}.md`), "utf8") : "";
    const { preset, body } = renderAgent(presets, agent.model, tuning, host);
    writeFileSync(join(agents, `${agent.name}.md`), frontmatter({
      name: agent.name,
      description: JSON.stringify(`Main agent for ${agent.label}: omp-superkit ${version} preset ${preset}${"tuning" in agent ? " with supergravity model tuning" : ""}, adapted to the Antigravity CLI.`),
      mainAgent: "true",
      subagent: "false",
      tools: `[${AGY_TOOLS.join(", ")}]`,
    }) + "\n" + body);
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
