import { describe, expect, test } from "bun:test";
import { INITIAL_STATE, MAX_CONTINUATIONS, decideStop, parseCommand, startTurn, statusLine, type Command, type FinalStatus, type State } from "../plugin/hooks/core";

const LIB = "/plugin/library";
const idleStop = { terminationReason: "NO_TOOL_CALL", fullyIdle: true, lastReply: "Edited the parser." };

describe("parseCommand", () => {
  test.each([
    ["/super fix the retry", { kind: "super", objective: "fix the retry", keyword: false }],
    ["super fix the retry", { kind: "super", objective: "fix the retry", keyword: false }],
    ["/super", { kind: "super", objective: "", keyword: false }],
    ["super superstack orchestrate the batch", { kind: "super", objective: "superstack orchestrate the batch", keyword: true }],
    ["/superstack Why does a retry send twice?", { kind: "superstack", task: "Why does a retry send twice?" }],
    ["superstack fix it", { kind: "superstack", task: "fix it" }],
    ["/superstack", { kind: "superstack", task: "" }],
    ["/superstack off", { kind: "superstack-off" }],
    ["/stop-continuation", { kind: "stop-continuation" }],
    ["/resume-continuation", { kind: "resume-continuation" }],
    ["Fix this using superstack", { kind: "keyword" }],
    ["Explain what `superstack` does", { kind: "none" }],
    ["What is 'superstack' for?", { kind: "none" }],
    ["/super-plan the migration", { kind: "none" }],
    ["superstacks are not the keyword", { kind: "none" }],
    ["superb work", { kind: "none" }],
  ])("%p", (input, expected) => {
    expect(parseCommand(input)).toEqual(expected as Command);
  });
});

describe("startTurn", () => {
  test("SUPER activation records the objective and resets the continuation count", () => {
    const { state, messages } = startTurn({ ...INITIAL_STATE, continuations: 2 }, 0, "/super fix the retry", LIB);
    expect(state).toMatchObject({ userStep: 0, superStatus: "active", objective: "fix the retry", continuations: 0 });
    expect(messages.some(message => message.includes("Objective: fix the retry"))).toBe(true);
  });

  test("persistent Superstack points at the library and survives later turns until off", () => {
    const first = startTurn(INITIAL_STATE, 0, "/superstack why twice?", LIB);
    expect(first.state.superstack).toBe(true);
    const second = startTurn(first.state, 4, "now fix it", LIB);
    expect(second.messages.some(message => message.includes(`${LIB}/superstack/SKILL.md`))).toBe(true);
    const off = startTurn(second.state, 8, "/superstack off", LIB);
    expect(off.state.superstack).toBe(false);
    expect(off.messages.some(message => message.includes(`${LIB}/superstack/SKILL.md`))).toBe(false);
  });

  test("the keyword enables Superstack for one request only", () => {
    const first = startTurn(INITIAL_STATE, 0, "Fix this using superstack", LIB);
    expect(first.state.superstack).toBe(false);
    expect(first.messages.some(message => message.includes("for this request"))).toBe(true);
    const second = startTurn(first.state, 3, "thanks", LIB);
    expect(second.messages.some(message => message.includes("Superstack"))).toBe(false);
  });

  test("a new user turn reopens a blocked or waiting objective", () => {
    const blocked: State = { ...INITIAL_STATE, superStatus: "blocked", objective: "ship it" };
    expect(startTurn(blocked, 5, "the token is set now", LIB).state.superStatus).toBe("active");
  });

  test("a finished objective stays finished on ordinary follow-ups", () => {
    const done: State = { ...INITIAL_STATE, superStatus: "done", objective: "ship it" };
    const { state, messages } = startTurn(done, 5, "thanks", LIB);
    expect(state.superStatus).toBe("done");
    expect(messages.some(message => message.includes("SUPER mode is active"))).toBe(false);
  });

  test("stop and resume toggle continuation without clearing the objective", () => {
    const active: State = { ...INITIAL_STATE, superStatus: "active", objective: "ship it" };
    const stopped = startTurn(active, 2, "/stop-continuation", LIB).state;
    expect(stopped).toMatchObject({ continuationStopped: true, superStatus: "active", objective: "ship it" });
    expect(startTurn(stopped, 4, "/resume-continuation", LIB).state.continuationStopped).toBe(false);
  });

  test("every turn carries the clarification reminder", () => {
    expect(startTurn(INITIAL_STATE, 0, "hello", LIB).messages.at(-1)).toContain("materially different deliverables");
  });
});

describe("statusLine", () => {
  test.each([
    ["Done.\nSUPER: done", "done"],
    ["Need the token.\nSUPER: blocked - set API_TOKEN", "blocked"],
    ["Which branch?\n`SUPER: waiting`\n", "waiting"],
    ["SUPER: done\nmore text after", undefined],
    ["no marker", undefined],
  ])("%p", (reply, expected) => {
    expect(statusLine(reply)).toBe(expected as FinalStatus | undefined);
  });
});

describe("decideStop", () => {
  const active: State = { ...INITIAL_STATE, superStatus: "active", objective: "ship it" };

  test("an unmarked reply continues, up to the per-turn cap", () => {
    let state = active;
    for (let i = 1; i <= MAX_CONTINUATIONS; i++) {
      const result = decideStop(state, idleStop);
      expect(result.reason).toContain(`${i}/${MAX_CONTINUATIONS}`);
      state = result.state;
    }
    expect(decideStop(state, idleStop).reason).toBeUndefined();
  });

  test("a status line ends continuation and records the status", () => {
    const result = decideStop(active, { ...idleStop, lastReply: "Shipped and verified.\nSUPER: done" });
    expect(result.reason).toBeUndefined();
    expect(result.state.superStatus).toBe("done");
  });

  test.each([
    ["stopped continuation", { ...active, continuationStopped: true }, idleStop],
    ["user cancel", active, { ...idleStop, terminationReason: "USER_CANCELED" }],
    ["pending background work", active, { ...idleStop, fullyIdle: false }],
    ["inactive SUPER", INITIAL_STATE, idleStop],
  ])("no continuation on %s", (_label, state, input) => {
    expect(decideStop(state as State, input).reason).toBeUndefined();
  });
});
