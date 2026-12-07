// superkit_eval: a stdio MCP server exposing one `eval` tool backed by a per-conversation JS kernel.
// Hand-rolled JSON-RPC instead of the MCP SDK so the plugin directory runs without an install step.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Kernel, ReadPolicy, type Permissions } from "./kernel";

const VERSION = "0.2.0";
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 300_000;
const MAX_KERNELS = 8;

const pluginRoot = resolve(process.env.PLUGIN_ROOT ?? join(import.meta.dir, ".."));
const settingsPath = join(homedir(), ".gemini/antigravity-cli/settings.json");

const INSTRUCTIONS = `Eval runs JavaScript in a persistent per-conversation kernel with a read-only bridge. Use it to batch reads, searches and data processing in one call and return only what you need. Writes, edits, shell commands, questions and subagents stay on agy's native tools.`;

const DESCRIPTION = `Run JavaScript in a persistent kernel for this conversation. Top-level declarations persist across calls, except in cells that use top-level await or return. The value of the last expression (or of a top-level return) is printed.

Read-only bridge (paths resolve against the workspace root; reads are limited to the workspace and the user's read_file allow rules):
- await tool.read({path, offset?, limit?}) -> file text (1-based line offset), or entries for a directory
- await tool.ls({path?}) -> entries, directories end with "/"
- await tool.glob({pattern, path?}) -> sorted relative file paths (respects .gitignore)
- await tool.grep({pattern, path?, glob?, ignoreCase?, limit?}) -> [{path, line, text}] (regex, respects .gitignore)
- print(...values) / console.log(...) -> output

Run independent bridge calls in parallel with Promise.all. Writes, edits, shell commands, network, questions and subagents are not available here: use agy's native tools.`;

let roots: string[] = [];
const kernels = new Map<string, Kernel>();
const queues = new Map<string, Promise<unknown>>();
let nextRequestId = 1;

function send(message: object): void {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
}

function currentPolicy(): ReadPolicy {
  const settings = existsSync(settingsPath) ? JSON.parse(readFileSync(settingsPath, "utf8")) : {};
  const permissions: Permissions = settings.permissions ?? {};
  return new ReadPolicy(roots, [pluginRoot], permissions);
}

function kernelFor(conversationId: string): Kernel {
  let kernel = kernels.get(conversationId);
  if (kernel) {
    kernels.delete(conversationId);
  } else {
    kernel = new Kernel(currentPolicy);
    if (kernels.size >= MAX_KERNELS) {
      const oldest = kernels.keys().next().value!;
      kernels.delete(oldest);
      queues.delete(oldest);
    }
  }
  kernels.set(conversationId, kernel);
  return kernel;
}

function requestRoots(): void {
  send({ id: `roots-${nextRequestId++}`, method: "roots/list" });
}

interface Message {
  readonly id?: number | string;
  readonly method?: string;
  readonly params?: Record<string, unknown>;
  readonly result?: Record<string, unknown>;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

async function handle(message: Message): Promise<void> {
  // Responses to our own requests: only roots/list is ever sent.
  if (message.method === undefined) {
    const list = message.result?.roots;
    if (Array.isArray(list)) {
      roots = list.flatMap(root => {
        const uri = record(root).uri;
        return typeof uri === "string" && uri.startsWith("file://") ? [fileURLToPath(uri)] : [];
      });
    }
    return;
  }
  switch (message.method) {
    case "initialize":
      send({ id: message.id, result: {
        protocolVersion: record(message.params).protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "superkit-eval", version: VERSION },
        instructions: INSTRUCTIONS,
      } });
      return;
    case "notifications/initialized":
    case "notifications/roots/list_changed":
      requestRoots();
      return;
    case "tools/list":
      send({ id: message.id, result: { tools: [{
        name: "eval",
        description: DESCRIPTION,
        inputSchema: {
          type: "object",
          properties: {
            code: { type: "string", description: "JavaScript to run." },
            timeout: { type: "number", description: `Seconds before the cell is abandoned (default ${DEFAULT_TIMEOUT_MS / 1000}, max ${MAX_TIMEOUT_MS / 1000}).` },
          },
          required: ["code"],
        },
      }] } });
      return;
    case "tools/call": {
      const params = record(message.params);
      const args = record(params.arguments);
      const code = args.code;
      if (params.name !== "eval" || typeof code !== "string") {
        send({ id: message.id, error: { code: -32602, message: `Unknown tool or missing code: ${String(params.name)}` } });
        return;
      }
      const timeoutMs = Math.min(MAX_TIMEOUT_MS, Math.max(1_000, Number(args.timeout ?? DEFAULT_TIMEOUT_MS / 1000) * 1000));
      const conversation = String(record(params._meta)["antigravity.google/conversation_id"] ?? "default");
      // Cells of one conversation run in order; Kernel.run reports failures in its result instead of throwing.
      const run = (queues.get(conversation) ?? Promise.resolve()).then(() => kernelFor(conversation).run(code, timeoutMs));
      queues.set(conversation, run);
      const result = await run;
      send({ id: message.id, result: { content: [{ type: "text", text: result.text }], isError: result.isError } });
      return;
    }
    default:
      if (message.id !== undefined) {
        // `ping` and discovery probes get an empty result; anything else is unsupported.
        if (message.method === "ping" || message.method === "server/discover") send({ id: message.id, result: {} });
        else send({ id: message.id, error: { code: -32601, message: `Method not found: ${message.method}` } });
      }
  }
}

let buffer = "";
const decoder = new TextDecoder();
for await (const chunk of process.stdin) {
  buffer += decoder.decode(chunk as Uint8Array, { stream: true });
  let newline: number;
  while ((newline = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    if (!line) continue;
    let message: Message;
    try {
      message = JSON.parse(line);
    } catch {
      send({ id: null, error: { code: -32700, message: "Parse error" } });
      continue;
    }
    handle(message).catch(error => {
      process.stderr.write(`superkit_eval: ${error instanceof Error ? error.stack : String(error)}\n`);
      if (message.id !== undefined) send({ id: message.id, error: { code: -32603, message: String(error) } });
    });
  }
}
