// Links the plugin into the Antigravity CLI config and grants read access to the plugin's own files.
// Usage: bun scripts/install.ts
//
// The agent reads its skills and library from the plugin directory, which is outside the user's workspace.
// Only `auto` mode reads such files without asking, and `auto` is unavailable on some machines, so this adds
// documented `permissions.allow` rules: `read_file(<plugin directory>)` and the Eval tool below.
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const plugin = realpathSync(resolve(import.meta.dir, "../plugin"));
const link = join(homedir(), ".gemini/config/plugins/superkit");
const settingsPath = join(homedir(), ".gemini/antigravity-cli/settings.json");

mkdirSync(join(homedir(), ".gemini/config/plugins"), { recursive: true });
if (!existsSync(link) && !lstatSync(link, { throwIfNoEntry: false })) symlinkSync(plugin, link);
else if (!lstatSync(link).isSymbolicLink() || readlinkSync(link) !== plugin) throw new Error(`${link} exists and is not a link to ${plugin}`);

const settings = existsSync(settingsPath) ? JSON.parse(readFileSync(settingsPath, "utf8")) : {};
// `mcp(superkit_eval/eval)` lets the Eval tool run without a prompt. Its bridge is read-only and limited
// to what agy reads without asking (see plugin/mcp/kernel.ts), so the grant adds no new side effects.
const rules = [`read_file(${plugin})`, "mcp(superkit_eval/eval)"];
const allow: string[] = settings.permissions?.allow ?? [];
const missing = rules.filter(rule => !allow.includes(rule));
if (missing.length > 0) {
  settings.permissions = { ...settings.permissions, allow: [...allow, ...missing] };
  writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);
}
console.log(JSON.stringify({ link, plugin, rules, settings: settingsPath }));
