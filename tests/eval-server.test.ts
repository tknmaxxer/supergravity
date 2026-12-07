import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "agy-superkit-server-"));
const workspace = join(dir, "workspace");
mkdirSync(workspace);
writeFileSync(join(workspace, "hello.txt"), "hello from the workspace\n");

// HOME points at an empty directory so the user's real agy settings do not affect the test.
const server = Bun.spawn(["bun", resolve(import.meta.dir, "../plugin/mcp/eval.ts")], {
  stdin: "pipe", stdout: "pipe", stderr: "pipe",
  env: { ...process.env, HOME: dir, PLUGIN_ROOT: resolve(import.meta.dir, "../plugin") },
});
afterAll(() => {
  server.kill();
  rmSync(dir, { recursive: true, force: true });
});

interface Message {
  readonly id?: number | string | null;
  readonly method?: string;
  readonly result?: {
    readonly content?: readonly { readonly type: string; readonly text: string }[];
    readonly isError?: boolean;
    readonly tools?: readonly { readonly name: string }[];
    readonly [key: string]: unknown;
  };
  readonly error?: { readonly code: number; readonly message: string };
}
const received: Message[] = [];
const waiters: { match: (message: Message) => boolean; resolve: (message: Message) => void }[] = [];

(async () => {
  let buffer = "";
  for await (const chunk of server.stdout) {
    buffer += new TextDecoder().decode(chunk);
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const message: Message = JSON.parse(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      const waiter = waiters.findIndex(w => w.match(message));
      if (waiter >= 0) waiters.splice(waiter, 1)[0].resolve(message);
      else received.push(message);
    }
  }
})();

// Registers the waiter before the caller writes, then resolves on the first matching message.
function next(match: (message: Message) => boolean, timeoutMs = 5_000): Promise<Message> {
  const early = received.findIndex(match);
  if (early >= 0) return Promise.resolve(received.splice(early, 1)[0]);
  const { promise, resolve: done, reject } = Promise.withResolvers<Message>();
  // A bound on waiting for a real subprocess's reply, not a sleep: the message itself resolves the wait.
  const timer = setTimeout(() => reject(new Error("timed out waiting for a server message")), timeoutMs);
  waiters.push({ match, resolve: message => { clearTimeout(timer); done(message); } });
  return promise;
}

function write(message: object): void {
  server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  server.stdin.flush();
}

async function request(id: number, method: string, params: object = {}): Promise<Message> {
  const reply = next(message => message.id === id);
  write({ id, method, params });
  return reply;
}

async function evaluate(id: number, code: string, conversation: string): Promise<Message> {
  return request(id, "tools/call", { name: "eval", arguments: { code }, _meta: { "antigravity.google/conversation_id": conversation } });
}

describe("superkit_eval server", () => {
  test("initializes, learns the workspace from roots, and evaluates per conversation", async () => {
    const init = await request(1, "initialize", { protocolVersion: "2025-11-25", capabilities: { roots: { listChanged: true } } });
    expect(init.result).toMatchObject({ protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "superkit-eval" } });

    const rootsRequest = next(message => message.method === "roots/list");
    write({ method: "notifications/initialized", params: {} });
    const { id } = await rootsRequest;
    write({ id, result: { roots: [{ uri: pathToFileURL(workspace).href }] } });

    const tools = await request(2, "tools/list");
    expect(tools.result?.tools?.map(tool => tool.name)).toEqual(["eval"]);

    // The roots reply is processed before the next message, so relative reads resolve in the workspace.
    expect((await evaluate(3, 'const greeting = (await tool.read({path: "hello.txt"})).trim(); globalThis.greeting = greeting; return greeting', "conv-a")).result)
      .toEqual({ content: [{ type: "text", text: "hello from the workspace" }], isError: false });
    expect((await evaluate(4, "greeting.toUpperCase()", "conv-a")).result?.content?.[0]?.text).toBe("HELLO FROM THE WORKSPACE");

    const isolated = await evaluate(5, "typeof greeting", "conv-b");
    expect(isolated.result?.content?.[0]?.text).toBe("undefined");
  });

  test("unknown methods and malformed lines get JSON-RPC errors", async () => {
    expect((await request(10, "resources/list")).error?.code).toBe(-32601);
    const parseError = next(message => message.error?.code === -32700);
    server.stdin.write("not json\n");
    server.stdin.flush();
    expect((await parseError).id).toBeNull();
  });
});
