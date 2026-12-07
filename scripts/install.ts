// Links the plugin into the Antigravity CLI config and grants read access to the plugin's own files.
// Usage: bun scripts/install.ts
//
// The agent reads its skills and library from the plugin directory, which is outside the user's workspace.
// Only `auto` mode reads such files without asking, and `auto` is unavailable on some machines, so this adds
// documented `permissions.allow` rules: `read_file(<plugin directory>)` and the Eval tool below.
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const plugin = realpathSync(resolve(import.meta.dir, "../plugin"));
const link = join(homedir(), ".gemini/config/plugins/superkit");
const settingsPath = join(homedir(), ".gemini/antigravity-cli/settings.json");

mkdirSync(join(homedir(), ".gemini/config/plugins"), { recursive: true });
// A link left by an earlier checkout location is replaced, and its read rule is dropped below.
const existing = lstatSync(link, { throwIfNoEntry: false });
if (existing && !existing.isSymbolicLink()) throw new Error(`${link} exists and is not a symlink; remove it first`);
const previous = existing ? readlinkSync(link) : undefined;
if (previous !== plugin) {
  if (previous !== undefined) unlinkSync(link);
  symlinkSync(plugin, link);
}

const settings = existsSync(settingsPath) ? JSON.parse(readFileSync(settingsPath, "utf8")) : {};
// `mcp(superkit_eval/eval)` lets the Eval tool run without a prompt. Its bridge is read-only and limited
// to what agy reads without asking (see plugin/mcp/kernel.ts), so the grant adds no new side effects.
const rules = [`read_file(${plugin})`, "mcp(superkit_eval/eval)"];
const stale = previous !== undefined && previous !== plugin ? `read_file(${previous})` : undefined;
const current: string[] = settings.permissions?.allow ?? [];
const allow = [...current.filter(rule => rule !== stale), ...rules.filter(rule => !current.includes(rule))];
if (allow.length !== current.length || allow.some((rule, i) => rule !== current[i])) {
  settings.permissions = { ...settings.permissions, allow };
  writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);
}
console.log(JSON.stringify({ link, plugin, rules, settings: settingsPath }));
