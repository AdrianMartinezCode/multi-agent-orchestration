// The shapes of an agent's own code, `agents/<id>/agent.ts`: tools (ADR 0082),
// hooks and its own runner (ADR 0084). Agent packages import them through
// `src/sdk/agent.ts`; core reads them from here (core never imports the sdk).
// Loading the file is `adapters/definitions/agent-code.ts`.
import type { AgentSpec, CodeToolDef } from "./agent-spec.ts";
import type { AgentId, Envelope } from "./message.ts";
import type { TurnStatus } from "./turn.ts";

/** What a tool's `run` gets besides its arguments. */
export type ToolContext = {
  agent: AgentId;
  thread: string;
  /** The message whose turn called the tool. */
  messageId: string;
  /** The agent's folder. */
  dir: string;
};

/** A tool the agent offers its model, gated as `custom_tool` (ADR 0082). */
export type AgentTool = CodeToolDef & {
  /** Text for the model; other values are sent as JSON. Throwing reports an error. */
  run(args: Record<string, unknown>, ctx: ToolContext): unknown;
};

/** The turn a hook runs for (ADR 0084). */
export type TurnInfo = {
  agent: AgentId;
  thread: string;
  messageId: string;
  dir: string;
  /** Who sent the message, and its text. */
  from: string;
  body: string;
};

/** What `afterTurn` is told: the turn's result, as the dispatcher saw it. */
export type TurnReport = {
  status: TurnStatus;
  output?: string;
  error?: string;
};

/** What `run` gets for a `runner: code` turn (ADR 0084). */
export type CodeTurn = TurnInfo & {
  message: Envelope;
  spec: AgentSpec;
  /** Earlier messages in the thread, oldest first, as native turns see them. */
  history: Envelope[];
  /** Aborted when the human cancels the thread. */
  signal?: AbortSignal;
  /** Runs a built-in or code tool through the gate; returns its text. */
  tool(name: string, args: Record<string, unknown>): Promise<string>;
};

/** What `agent.ts` default-exports; every member is optional. */
export type AgentDefinition = {
  tools?: AgentTool[];
  /** Text for this turn: a `## Context` section (native) or before the message (Claude). */
  context?(turn: TurnInfo): string | Promise<string>;
  /** Runs after every turn; observes only, errors are printed and ignored. */
  afterTurn?(report: TurnReport, turn: TurnInfo): unknown;
  /** The whole turn for `runner: code`; returns the turn's final text. */
  run?(turn: CodeTurn): string | Promise<string>;
};

/** The checked contents of `agent.ts`. */
export type AgentCode = {
  tools: Map<string, AgentTool>;
  context?: NonNullable<AgentDefinition["context"]>;
  afterTurn?: NonNullable<AgentDefinition["afterTurn"]>;
  run?: NonNullable<AgentDefinition["run"]>;
};

/** The hook fields of a turn's message. */
export const turnInfo = (spec: AgentSpec, message: Envelope): TurnInfo => ({
  agent: spec.id,
  thread: message.thread,
  messageId: message.id,
  dir: spec.dir,
  from: message.from,
  body: message.body,
});

/** The data part of each tool, for the spec, the gate facts and the model. */
export function toolDefs(tools: Map<string, AgentTool>): CodeToolDef[] {
  return [...tools.values()].map(
    ({ name, description, parameters, risky }) => ({
      name,
      description,
      parameters,
      ...(risky && { risky: true }),
    }),
  );
}

/** The `context` hook's text for this turn, trimmed; "" without one (ADR 0084). */
export async function contextText(
  code: AgentCode,
  spec: AgentSpec,
  message: Envelope,
): Promise<string> {
  if (!code.context) return "";
  const text = await code.context(turnInfo(spec, message));
  if (typeof text !== "string") {
    throw new Error(`agents/${spec.id}/agent.ts: context must return text`);
  }
  return text.trim();
}
