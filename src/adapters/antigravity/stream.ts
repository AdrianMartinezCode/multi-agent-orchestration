// agy's stream-json output, one line at a time
// (docs/plan/antigravity-cli/spec.md, "Probe facts").
import { isRecord, keyArgument } from "./tool-map.ts";

/** Token counts as agy reports them; only the ones it gave, none derived. */
export type AgyUsage = {
  input?: number;
  output?: number;
  thinking?: number;
  cacheRead?: number;
  total?: number;
};

export type AgyEvent =
  | { kind: "init"; conversationId: string; model?: string }
  /**
   * A piece of the reply. An `agent_response` step also carries the usage of its
   * model call, with an empty `text` when the model only called tools.
   */
  | { kind: "text"; text: string; stepIndex?: number; usage?: AgyUsage }
  /**
   * A tool step. It has no call id: match `tool` and `key` to a `HookCall`.
   * `ERROR` is a call that was refused, or one that ran and failed.
   */
  | {
      kind: "tool";
      state: "ACTIVE" | "DONE" | "ERROR";
      tool: string;
      stepIndex: number;
      /** `keyArgument` of the step's parameters; empty when they lack it. */
      key: string;
    }
  | {
      kind: "result";
      success: boolean;
      status: string;
      response: string;
      error?: string;
      conversationId?: string;
      usage?: AgyUsage;
    }
  /** A line that cannot be read, so it may hide a tool step. */
  | { kind: "malformed"; reason: string; line: string };

type Json = Record<string, unknown>;

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const num = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

const isToolStep = (v: unknown) =>
  isRecord(v) &&
  (v.step_type === "tool" || "tool_name" in v || "tool_info" in v);

const USAGE_FIELDS = {
  input: "input_tokens",
  output: "output_tokens",
  thinking: "thinking_tokens",
  cacheRead: "cache_read_tokens",
  total: "total_tokens",
} satisfies Record<keyof AgyUsage, string>;

function usageOf(u: Json): AgyUsage {
  return Object.fromEntries(
    Object.entries(USAGE_FIELDS).flatMap(([name, field]) => {
      const count = num(u[field]);
      return count === undefined ? [] : [[name, count]];
    }),
  );
}

/** A tool step, or why it cannot be read. */
function toolStep(step: Json): AgyEvent | string {
  const info = isRecord(step.tool_info) ? step.tool_info : {};
  const tool = str(step.tool_name) || str(info.name);
  if (!tool) return "a tool step without a tool name";
  const stepIndex = num(step.step_index);
  if (stepIndex === undefined) return "a tool step without a step_index";
  const { state } = step;
  if (state !== "ACTIVE" && state !== "DONE" && state !== "ERROR") {
    return `a tool step in state ${JSON.stringify(state)}`;
  }
  const parameters = isRecord(info.parameters) ? info.parameters : {};
  const key = keyArgument(tool, parameters);
  return { kind: "tool", state, tool, stepIndex, key };
}

/** An event, null for one the runner ignores, or why the line cannot be read. */
function read(line: string): AgyEvent | string | null {
  let data: unknown;
  try {
    data = JSON.parse(line);
  } catch {
    return "not JSON";
  }
  if (!isRecord(data) || typeof data.event !== "string") {
    return "not a stream event";
  }
  const { event } = data;
  const nested = data[event];

  if (event === "step_update") {
    if (!isRecord(nested)) return "a step_update without its step";
    if (isToolStep(nested)) return toolStep(nested);
    const text = str(nested.text_delta);
    const usage =
      nested.step_type === "agent_response" && isRecord(nested.usage)
        ? usageOf(nested.usage)
        : undefined;
    if (text === undefined && !usage) return null;
    const stepIndex = num(nested.step_index);
    return {
      kind: "text",
      text: text ?? "",
      ...(stepIndex !== undefined && { stepIndex }),
      ...(usage && { usage }),
    };
  }

  // Take these two nested or flat: a real init has its conversation_id beside
  // `init`, a real result has it inside `result`.
  const body = isRecord(nested) ? nested : data;

  if (event === "init") {
    const conversationId = str(data.conversation_id ?? body.conversation_id);
    if (!conversationId) return "an init without a conversation_id";
    const model = str(body.model);
    return { kind: "init", conversationId, ...(model && { model }) };
  }

  if (event === "result") {
    const status = str(body.status) ?? "";
    const error =
      body.error == null ? "" : (str(body.error) ?? JSON.stringify(body.error));
    const conversationId = str(body.conversation_id);
    return {
      kind: "result",
      success: status === "SUCCESS",
      status,
      response: str(body.response) ?? "",
      ...(error && { error }),
      ...(conversationId && { conversationId }),
      ...(isRecord(body.usage) && { usage: usageOf(body.usage) }),
    };
  }

  return isToolStep(data) || isToolStep(nested)
    ? `a tool step in an unknown event '${event}'`
    : null;
}

/**
 * One stdout line → an event, or null for a blank line or one the runner
 * ignores. Never throws: what it cannot read is a `malformed` event.
 */
export function parseLine(line: string): AgyEvent | null {
  if (line.trim() === "") return null;
  const event = read(line);
  return typeof event === "string"
    ? { kind: "malformed", reason: event, line: line.slice(0, 200) }
    : event;
}
