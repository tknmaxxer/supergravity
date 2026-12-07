// Eval kernel for the superkit_eval MCP server: a persistent JS context with a read-only bridge.
// The vm context is not a security boundary. The read policy keeps bridge reads within what agy itself
// lets the agent read without asking; writes, shell commands and network stay on agy's native tools.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { inspect } from "node:util";
import vm from "node:vm";

const MAX_OUTPUT = 60_000;

export interface Permissions {
  readonly allow?: readonly string[];
  readonly deny?: readonly string[];
  readonly ask?: readonly string[];
}

// Mirrors agy's read rules: workspace roots and `read_file`/`write_file` allow rules are readable
// (write implies read); `read_file` deny or ask rules win over any allow.
export class ReadPolicy {
  readonly roots: readonly string[];
  private readonly allowed: readonly string[];
  private readonly blocked: readonly string[];
  private readonly allowAll: boolean;

  constructor(roots: readonly string[], extraReadable: readonly string[], permissions: Permissions) {
    this.roots = roots.map(root => canonical(root));
    const targets = (rules: readonly string[] | undefined, actions: readonly string[]) =>
      (rules ?? []).flatMap(rule => {
        const match = /^(\w+)\((.*)\)$/.exec(rule.trim());
        return match && actions.includes(match[1]) ? [match[2]] : [];
      });
    const allowTargets = targets(permissions.allow, ["read_file", "write_file"]);
    this.allowAll = allowTargets.includes("*");
    const resolveTarget = (target: string) => canonical(isAbsolute(target) ? target : resolve(this.roots[0] ?? "/", target));
    this.allowed = [...this.roots, ...extraReadable.map(canonical), ...allowTargets.filter(target => target !== "*").map(resolveTarget)];
    const blockTargets = [...targets(permissions.deny, ["read_file"]), ...targets(permissions.ask, ["read_file"])];
    this.blocked = blockTargets.includes("*") ? ["/"] : blockTargets.map(resolveTarget);
  }

  // Resolves a bridge path against the first workspace root and throws unless it is readable.
  check(path: string): string {
    const base = this.roots[0];
    if (!isAbsolute(path) && !base) throw new Error("No workspace root is known yet; pass an absolute path.");
    const target = canonical(isAbsolute(path) ? path : resolve(base, path));
    const inside = (root: string) => root === "/" || target === root || target.startsWith(root + sep);
    if (this.blocked.some(inside) || !(this.allowAll || this.allowed.some(inside))) {
      throw new Error(`Eval cannot read ${target}: outside the workspace and the read_file allow rules. Use agy's read_file tool, which asks for permission.`);
    }
    return target;
  }
}

function canonical(path: string): string {
  const absolute = resolve(path);
  return existsSync(absolute) ? realpathSync(absolute) : absolute;
}

function runRipgrep(args: readonly string[], cwd: string): string {
  const result = Bun.spawnSync(["rg", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  // rg exits 1 when nothing matches.
  if (result.exitCode !== 0 && result.exitCode !== 1) throw new Error(`rg failed: ${result.stderr.toString().trim()}`);
  return result.stdout.toString();
}

export interface GrepMatch {
  readonly path: string;
  readonly line: number;
  readonly text: string;
}

// The bridge is read-only by design. Names follow omp-superkit's Eval bridge where the meaning matches.
function createBridge(policy: () => ReadPolicy): Record<string, (args: Record<string, unknown>) => Promise<unknown>> {
  const stringArg = (args: Record<string, unknown>, key: string, fallback?: string): string => {
    const value = args?.[key] ?? fallback;
    if (typeof value !== "string") throw new Error(`Missing string argument "${key}".`);
    return value;
  };
  return {
    async read(args) {
      const path = policy().check(stringArg(args, "path"));
      if (statSync(path).isDirectory()) return readdirSync(path, { withFileTypes: true }).map(entry => entry.name + (entry.isDirectory() ? "/" : ""));
      const lines = readFileSync(path, "utf8").split("\n");
      const offset = Math.max(1, Number(args.offset ?? 1));
      const limit = args.limit === undefined ? lines.length : Number(args.limit);
      return lines.slice(offset - 1, offset - 1 + limit).join("\n");
    },
    async ls(args) {
      const path = policy().check(stringArg(args, "path", "."));
      return readdirSync(path, { withFileTypes: true }).map(entry => entry.name + (entry.isDirectory() ? "/" : ""));
    },
    async glob(args) {
      const cwd = policy().check(stringArg(args, "path", "."));
      return runRipgrep(["--files", "--glob", stringArg(args, "pattern")], cwd).split("\n").filter(Boolean).sort();
    },
    async grep(args) {
      const target = policy().check(stringArg(args, "path", "."));
      const cwd = statSync(target).isDirectory() ? target : resolve(target, "..");
      const flags = ["--json", ...(args.ignoreCase ? ["-i"] : []), ...(typeof args.glob === "string" ? ["--glob", args.glob] : [])];
      const limit = Number(args.limit ?? 200);
      const matches: GrepMatch[] = [];
      for (const line of runRipgrep([...flags, "-e", stringArg(args, "pattern"), "--", relative(cwd, target) || "."], cwd).split("\n")) {
        if (!line || matches.length >= limit) continue;
        const event = JSON.parse(line);
        if (event.type !== "match") continue;
        matches.push({ path: join(relative(policy().roots[0] ?? cwd, cwd), event.data.path.text), line: event.data.line_number, text: event.data.lines.text?.trimEnd() ?? "" });
      }
      return matches;
    },
  };
}

const NATIVE_ROUTES: Record<string, string> = {
  write: "write_file", edit: "edit_file", bash: "run_command", sh: "run_command", ask: "ask_question",
  task: "invoke_subagent", todo: "update_steps", web_search: "search_web", fetch: "search_web",
};

export interface RunResult {
  readonly text: string;
  readonly isError: boolean;
}

function format(value: unknown): string {
  return typeof value === "string" ? value : inspect(value, { depth: 6, maxArrayLength: 500, maxStringLength: 20_000, breakLength: 120 });
}

export class Kernel {
  private readonly context: vm.Context;
  private output: string[] = [];

  constructor(policy: () => ReadPolicy) {
    const bridge = createBridge(policy);
    const tool = new Proxy(bridge, {
      get(target, name) {
        if (typeof name !== "string") return undefined;
        if (name in target) return target[name];
        const native = NATIVE_ROUTES[name];
        return async () => {
          throw new Error(native
            ? `tool.${name} is not available in Eval: the bridge is read-only. Use agy's native ${native} tool.`
            : `tool.${name} does not exist. Available: ${Object.keys(target).join(", ")}.`);
        };
      },
    });
    const print = (...values: unknown[]) => { this.output.push(values.map(format).join(" ")); };
    this.context = vm.createContext({
      tool, print,
      console: { log: print, info: print, warn: print, error: print },
      setTimeout, clearTimeout, URL, URLSearchParams, TextEncoder, TextDecoder, structuredClone, atob, btoa,
    });
  }

  async run(code: string, timeoutMs: number): Promise<RunResult> {
    this.output = [];
    let script: vm.Script;
    try {
      // Plain scripts keep top-level declarations in the context across calls.
      script = new vm.Script(code, { filename: "eval.js" });
    } catch (scriptError) {
      // Cells with top-level await or return compile only as an async function; their declarations do not persist.
      try {
        script = new vm.Script(`(async () => {\n${code}\n})()`, { filename: "eval.js", lineOffset: -1 });
      } catch {
        return { text: describeError(scriptError), isError: true };
      }
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const completion = script.runInContext(this.context, { timeout: timeoutMs });
      const expired = Promise.withResolvers<never>();
      timer = setTimeout(() => expired.reject(new Error(`Eval timed out after ${timeoutMs} ms.`)), timeoutMs);
      const value = await Promise.race([Promise.resolve(completion), expired.promise]);
      if (value !== undefined) this.output.push(format(value));
      return { text: clip(this.output.join("\n")) || "(no output)", isError: false };
    } catch (error) {
      return { text: clip([...this.output, describeError(error)].join("\n")), isError: true };
    } finally {
      clearTimeout(timer);
    }
  }
}

// Keeps the error and the cell's own frames; host frames and Bun's source excerpt are noise to the model.
// Errors thrown inside the vm context come from its own realm, so `instanceof Error` cannot identify them.
function describeError(error: unknown): string {
  if (typeof error !== "object" || error === null || !("message" in error)) return format(error);
  const { name = "Error", message, stack = "" } = error as { name?: string; message: string; stack?: string };
  const frames = stack.split("\n").filter(line => /^\s+at .*eval\.js:\d+/.test(line));
  return [`${name}: ${message}`, ...frames].join("\n");
}

function clip(text: string): string {
  return text.length <= MAX_OUTPUT ? text : `${text.slice(0, MAX_OUTPUT)}\n… output truncated at ${MAX_OUTPUT} characters; return less.`;
}
