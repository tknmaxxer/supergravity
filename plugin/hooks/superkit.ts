// Antigravity CLI hook entry: reads the hook payload on stdin, writes the hook result on stdout.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { INITIAL_STATE, decideStop, startTurn, type State } from "./core";

interface Payload {
  readonly hookEventName: string;
  readonly conversationId: string;
  readonly rootConversationId?: string;
  readonly transcriptPath?: string;
  readonly lastUserInput?: string;
  readonly invocationNum?: number;
  readonly initialNumSteps?: number;
  readonly terminationReason?: string;
  readonly fullyIdle?: boolean;
}

interface TranscriptStep {
  readonly step_index: number;
  readonly source: string;
  readonly type: string;
  readonly content?: string;
}

const pluginRoot = resolve(process.env.PLUGIN_ROOT ?? join(import.meta.dir, ".."));
const dataDir = process.env.PLUGIN_DATA ?? join(homedir(), ".local/state/supergravity");

function readTranscript(path: string | undefined): TranscriptStep[] {
  if (!path || !existsSync(path)) return [];
  return readFileSync(path, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line) as TranscriptStep);
}

function statePath(conversationId: string): string {
  if (!/^[\w-]+$/.test(conversationId)) throw new Error(`unexpected conversationId: ${conversationId}`);
  return join(dataDir, "conversations", `${conversationId}.json`);
}

function loadState(conversationId: string): State {
  const path = statePath(conversationId);
  return existsSync(path) ? { ...INITIAL_STATE, ...JSON.parse(readFileSync(path, "utf8")) } : INITIAL_STATE;
}

function saveState(conversationId: string, state: State): void {
  const path = statePath(conversationId);
  mkdirSync(join(dataDir, "conversations"), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(state));
  renameSync(`${path}.tmp`, path);
}

function handle(payload: Payload): object {
  // Child agents do not inherit SUPER or Superstack from their parent conversation.
  if (payload.rootConversationId && payload.rootConversationId !== payload.conversationId) return {};
  if (payload.hookEventName === "PreInvocation") {
    const steps = readTranscript(payload.transcriptPath);
    const userStep = steps.findLast(step => step.source === "USER_EXPLICIT" && step.type === "USER_INPUT")?.step_index
      ?? (payload.invocationNum === 0 ? payload.initialNumSteps ?? 0 : undefined);
    const state = loadState(payload.conversationId);
    if (userStep === undefined || userStep === state.userStep) return {};
    const turn = startTurn(state, userStep, payload.lastUserInput ?? "", join(pluginRoot, "library"));
    saveState(payload.conversationId, turn.state);
    return { injectSteps: turn.messages.map(systemMessage => ({ systemMessage: { systemMessage } })) };
  }
  if (payload.hookEventName === "Stop") {
    const state = loadState(payload.conversationId);
    if (state.superStatus !== "active") return {};
    const lastReply = readTranscript(payload.transcriptPath).findLast(step => step.type === "PLANNER_RESPONSE")?.content ?? "";
    const result = decideStop(state, {
      terminationReason: payload.terminationReason ?? "",
      fullyIdle: payload.fullyIdle !== false,
      lastReply,
    });
    saveState(payload.conversationId, result.state);
    return result.reason ? { decision: "continue", reason: result.reason } : {};
  }
  return {};
}

const payload = JSON.parse(await Bun.stdin.text()) as Payload;
process.stdout.write(JSON.stringify(handle(payload)));
