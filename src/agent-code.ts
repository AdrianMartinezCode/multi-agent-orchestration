// An agent's own code, `agents/<id>/agent.ts`: tools (ADR 0082), hooks and
// its own runner (ADR 0084). Optional; read
// fresh on every turn like `agent.md`: the import carries the file's mtime
// and size, so an edit loads on the next turn. Modules it imports are not
// reloaded until the server restarts.
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PLAN_TOOL_NAMES } from "./adaptive/plan-tools.ts";
import { registry } from "./features/registry.ts";
import { AgentConfigError } from "./frontmatter.ts";
import type { TurnStatus } from "./runner.ts";
import { TOOL_SPECS } from "./tools.ts";
import type { AgentId, AgentSpec, CodeToolDef, Envelope } from "./types.ts";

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

const HOOKS = ["context", "afterTurn", "run"] as const;

/** The hook fields of a turn's message. */
export const turnInfo = (spec: AgentSpec, message: Envelope): TurnInfo => ({
  agent: spec.id,
  thread: message.thread,
  messageId: message.id,
  dir: spec.dir,
  from: message.from,
  body: message.body,
});

/** Typed identity: `export default defineAgent({ tools: [...] })`. */
export function defineAgent(def: AgentDefinition): AgentDefinition {
  return def;
}

const TOOL_NAME = /^[a-z][a-z0-9_]*$/;
/** Names an agent's code tool may not take; the registry is read lazily. */
const builtIn = () =>
  new Set([
    ...TOOL_SPECS.map((t) => t.name),
    ...PLAN_TOOL_NAMES,
    ...registry.tools.keys(),
  ]);

/** The agent's code tools by name; empty without `agent.ts`. Throws `AgentConfigError`. */
export async function loadAgentTools(
  dir: string,
): Promise<Map<string, AgentTool>> {
  return (await loadAgentCode(dir)).tools;
}

/** Tools and hooks of `agent.ts`; none without the file. Throws `AgentConfigError`. */
export async function loadAgentCode(dir: string): Promise<AgentCode> {
  const file = join(dir, "agent.ts");
  if (!existsSync(file)) return { tools: new Map() };
  const { mtimeMs, size } = statSync(file);
  let mod: { default?: unknown };
  try {
    mod = await import(`${pathToFileURL(file).href}?v=${mtimeMs}-${size}`);
  } catch (err) {
    throw new AgentConfigError(
      file,
      null,
      `does not load: ${(err as Error).message}`,
    );
  }
  const def = mod.default;
  if (typeof def !== "object" || def === null) {
    throw new AgentConfigError(
      file,
      null,
      "must default-export defineAgent({ ... })",
    );
  }
  const tools = (def as AgentDefinition).tools ?? [];
  if (!Array.isArray(tools)) {
    throw new AgentConfigError(file, "tools", "must be a list of tools");
  }
  const byName = new Map<string, AgentTool>();
  for (const tool of tools) {
    const problem = toolProblem(tool, byName);
    if (problem) throw new AgentConfigError(file, "tools", problem);
    byName.set(tool.name, tool);
  }
  const code: AgentCode = { tools: byName };
  for (const hook of HOOKS) {
    const fn = (def as AgentDefinition)[hook];
    if (fn === undefined) continue;
    if (typeof fn !== "function") {
      throw new AgentConfigError(file, hook, "must be a function");
    }
    Object.assign(code, { [hook]: fn });
  }
  return code;
}

function toolProblem(
  tool: AgentTool,
  seen: Map<string, AgentTool>,
): string | null {
  const name = (tool as { name?: unknown })?.name;
  if (typeof name !== "string" || !TOOL_NAME.test(name)) {
    return `each tool needs a name matching ${TOOL_NAME} (got ${JSON.stringify(name)})`;
  }
  if (builtIn().has(name)) return `'${name}' is a built-in tool`;
  if (seen.has(name)) return `'${name}' is defined twice`;
  if (typeof tool.description !== "string" || tool.description.trim() === "") {
    return `'${name}' needs a description`;
  }
  const params = tool.parameters as { type?: unknown } | undefined;
  if (
    typeof params !== "object" ||
    params === null ||
    params.type !== "object"
  ) {
    return `'${name}' parameters must be a JSON Schema with type: "object"`;
  }
  if (tool.risky !== undefined && typeof tool.risky !== "boolean") {
    return `'${name}' risky must be true or false`;
  }
  if (typeof tool.run !== "function") return `'${name}' needs a run function`;
  return null;
}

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
