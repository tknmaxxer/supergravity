import { afterAll, describe, expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const hook = resolve(import.meta.dir, "../plugin/hooks/superkit.ts");
const dir = mkdtempSync(join(tmpdir(), "supergravity-"));
const transcript = join(dir, "transcript.jsonl");
const pluginRoot = join(dir, "plugin");
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function step(step_index: number, source: string, type: string, content: string): void {
  appendFileSync(transcript, `${JSON.stringify({ step_index, source, type, content })}\n`);
}

function run(payload: Record<string, unknown>): Record<string, unknown> {
  const result = Bun.spawnSync(["bun", hook], {
    stdin: Buffer.from(JSON.stringify({ conversationId: "c1", rootConversationId: "c1", transcriptPath: transcript, ...payload })),
    env: { ...process.env, PLUGIN_DATA: join(dir, "data"), PLUGIN_ROOT: pluginRoot },
  });
  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
  return JSON.parse(result.stdout.toString());
}

describe("hook entry", () => {
  test("a SUPER turn injects once, continues an unmarked reply, and stops on the status line", () => {
    writeFileSync(transcript, "");
    step(0, "USER_EXPLICIT", "USER_INPUT", "<USER_REQUEST>/super ship it</USER_REQUEST>");
    const pre = run({ hookEventName: "PreInvocation", lastUserInput: "/super ship it", invocationNum: 0, initialNumSteps: 1 });
    expect(JSON.stringify(pre)).toContain("Objective: ship it");
    expect(JSON.stringify(pre)).toContain(join(pluginRoot, "library"));

    step(1, "MODEL", "PLANNER_RESPONSE", "Started on it.");
    const stop = run({ hookEventName: "Stop", lastUserInput: "/super ship it", terminationReason: "NO_TOOL_CALL", fullyIdle: true });
    expect(stop.decision).toBe("continue");

    step(2, "SYSTEM", "SYSTEM_MESSAGE", "continue");
    // A forced continuation is not a new user turn, so nothing is injected again.
    expect(run({ hookEventName: "PreInvocation", lastUserInput: "/super ship it", invocationNum: 1, initialNumSteps: 3 })).toEqual({});

    step(3, "MODEL", "PLANNER_RESPONSE", "Shipped and verified.\nSUPER: done");
    expect(run({ hookEventName: "Stop", lastUserInput: "/super ship it", terminationReason: "NO_TOOL_CALL", fullyIdle: true })).toEqual({});
    expect(run({ hookEventName: "Stop", lastUserInput: "/super ship it", terminationReason: "NO_TOOL_CALL", fullyIdle: true })).toEqual({});
  });

  test("child conversations are left alone", () => {
    expect(run({ hookEventName: "PreInvocation", conversationId: "child", rootConversationId: "c1", lastUserInput: "/super x", invocationNum: 0 })).toEqual({});
  });
});
