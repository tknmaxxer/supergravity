// Pure SUPER/Superstack state logic for the Antigravity CLI hooks. No I/O here.

// Forced continuations allowed per user turn. The host's own `continuationActive` flag stays false
// across hook-forced continuations (observed in agy 1.5.25), so this cap is the loop guard.
export const MAX_CONTINUATIONS = 3;

export type SuperStatus = "active" | "done" | "blocked" | "waiting";

export interface State {
  readonly userStep: number;
  readonly superStatus?: SuperStatus;
  readonly objective: string;
  readonly continuationStopped: boolean;
  readonly superstack: boolean;
  readonly continuations: number;
}

export const INITIAL_STATE: State = { userStep: -1, objective: "", continuationStopped: false, superstack: false, continuations: 0 };

export type Command =
  | { readonly kind: "super"; readonly objective: string; readonly keyword: boolean }
  | { readonly kind: "superstack"; readonly task: string }
  | { readonly kind: "superstack-off" }
  | { readonly kind: "stop-continuation" }
  | { readonly kind: "resume-continuation" }
  | { readonly kind: "keyword" }
  | { readonly kind: "none" };

// Mentions inside code spans, fenced blocks or single quotes do not activate the keyword.
export function hasKeyword(text: string): boolean {
  const visible = text
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/(?<!\w)'[^'\n]+'(?!\w)/g, " ");
  return /(?<![\w-])superstack(?![\w-])/i.test(visible);
}

export function parseCommand(input: string): Command {
  const text = input.trim();
  if (/^\/stop-continuation$/i.test(text)) return { kind: "stop-continuation" };
  if (/^\/resume-continuation$/i.test(text)) return { kind: "resume-continuation" };
  if (/^\/superstack\s+off$/i.test(text)) return { kind: "superstack-off" };
  const superstack = /^\/?superstack(?:\s+([\s\S]*))?$/i.exec(text);
  if (superstack) return { kind: "superstack", task: superstack[1]?.trim() ?? "" };
  const plain = /^\/?super(?:\s+([\s\S]*))?$/i.exec(text);
  if (plain) {
    const objective = plain[1]?.trim() ?? "";
    return { kind: "super", objective, keyword: hasKeyword(objective) };
  }
  return hasKeyword(text) ? { kind: "keyword" } : { kind: "none" };
}

export interface TurnResult {
  readonly state: State;
  readonly messages: readonly string[];
}

const CLARIFY_REMINDER =
  "Superkit: ask the user only when plausible readings would produce materially different deliverables and the evidence cannot settle it. Decide routine or reversible choices yourself, state the choice in one line, and proceed.";

function superstackMessage(libraryDir: string, scope: "conversation" | "request"): string {
  return `Superkit: Superstack is on for this ${scope}. Read ${libraryDir}/superstack/SKILL.md in full with read_file and route the request by its playbook. Library skills live in ${libraryDir}/<name>/SKILL.md; resolve skill://<name> and relative skill links there.`;
}

// Runs once at the first model call of each user turn.
export function startTurn(previous: State, userStep: number, input: string, libraryDir: string): TurnResult {
  let state: State = { ...previous, userStep, continuations: 0 };
  const messages: string[] = [];
  const command = parseCommand(input);
  let requestSuperstack = false;
  switch (command.kind) {
    case "stop-continuation":
      state = { ...state, continuationStopped: true };
      messages.push("Superkit: automatic SUPER continuation is stopped for this conversation. The objective and its records are kept. Do not resume work on it until the user sends /resume-continuation.");
      break;
    case "resume-continuation":
      state = { ...state, continuationStopped: false };
      messages.push("Superkit: automatic SUPER continuation is enabled again for this conversation.");
      break;
    case "superstack-off":
      state = { ...state, superstack: false };
      messages.push("Superkit: Superstack mode is off for this conversation. This does not change SUPER or its objective.");
      break;
    case "superstack":
      state = { ...state, superstack: true };
      if (!command.task) messages.push("Superkit: Superstack mode is on for this conversation. No task was given; acknowledge and wait for one.");
      break;
    case "super":
      state = { ...state, superStatus: "active", objective: command.objective || state.objective };
      messages.push(`Superkit: SUPER mode is activated by the user. Read the installed skill \`super\` in full and follow it.${state.objective ? ` Objective: ${state.objective}` : " No objective was given; ask for one and end with `SUPER: waiting`."}`);
      requestSuperstack = command.keyword;
      break;
    case "keyword":
      requestSuperstack = true;
      break;
    case "none":
      break;
  }
  if (command.kind !== "super" && (state.superStatus === "blocked" || state.superStatus === "waiting")) state = { ...state, superStatus: "active" };
  if (state.superstack) messages.push(superstackMessage(libraryDir, "conversation"));
  else if (requestSuperstack) messages.push(superstackMessage(libraryDir, "request"));
  if (state.superStatus === "active" && command.kind !== "super") {
    messages.push(`Superkit: SUPER mode is active. Objective: ${state.objective || "(none given)"}.${state.continuationStopped ? " Automatic continuation is stopped." : ""} End the final reply with the SUPER status line.`);
  }
  messages.push(`${CLARIFY_REMINDER} The superkit library is ${libraryDir}.`);
  return { state, messages };
}

export type FinalStatus = Exclude<SuperStatus, "active">;

export function statusLine(reply: string): FinalStatus | undefined {
  const last = reply.trimEnd().split("\n").at(-1)?.trim() ?? "";
  const match = /^`?SUPER:\s*(done|blocked|waiting)\b/i.exec(last);
  return match ? (match[1].toLowerCase() as FinalStatus) : undefined;
}

export interface StopInput {
  readonly terminationReason: string;
  readonly fullyIdle: boolean;
  readonly lastReply: string;
}

export interface StopResult {
  readonly state: State;
  readonly reason?: string;
}

export function decideStop(state: State, input: StopInput): StopResult {
  if (state.superStatus !== "active") return { state };
  const status = statusLine(input.lastReply);
  if (status) return { state: { ...state, superStatus: status } };
  if (state.continuationStopped || input.terminationReason !== "NO_TOOL_CALL" || !input.fullyIdle) return { state };
  if (state.continuations >= MAX_CONTINUATIONS) return { state };
  return {
    state: { ...state, continuations: state.continuations + 1 },
    reason: `Superkit: the SUPER objective is still open (${state.objective || "no objective recorded"}). Take the next authorized step now instead of recapping. If it is delivered and verified, end with \`SUPER: done\`; if no authorized step remains, end with \`SUPER: blocked - <what would unblock it>\`; if you need the user's answer, end with \`SUPER: waiting\`. Automatic continuation ${state.continuations + 1}/${MAX_CONTINUATIONS} for this turn.`,
  };
}
