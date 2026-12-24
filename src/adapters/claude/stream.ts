import type { ReplyUsage } from "../../core/domain/metrics.ts";

/** The `reason` of a run whose model refused to answer (ADR 0178). */
export const REFUSED = "refusal";

/** The parts of Claude Code's stream-json output the runner uses (ADR 0026). */
export type ClaudeEvent =
  | { kind: "init"; sessionId: string; agentbus: string | undefined }
  | {
      kind: "assistant";
      messageId: string;
      text: string;
      /** Set on a subagent's reply: the tool call that started the subagent (ADR 0048). */
      parent?: string;
      /** The reply's token counts (ADR 0053). */
      usage?: ReplyUsage;
      /** The model that wrote the reply. */
      model?: string;
    }
  /** A subagent started: its task id (the hook's `agent_id`) and the tool call that started it. */
  | {
      kind: "task_started";
      taskId: string;
      toolUseId: string;
      /** `subagent_type`, e.g. `research-worker`. */
      type?: string;
      description?: string;
    }
  /** A subagent ended (ADR 0068): how, and its one-line summary. */
  | {
      kind: "task_done";
      taskId: string;
      status: string;
      summary?: string;
    }
  /** The model refused and no other model took over: what to tell the caller (ADR 0178). */
  | { kind: "refused"; notice: string }
  | {
      kind: "result";
      success: boolean;
      text: string;
      errors: string[];
      /** Why a run ended without success, e.g. `error_max_budget_usd` (ADR 0068). */
      reason?: string;
      sessionId: string | undefined;
      /** Totals over every model the run used, with their context windows (ADR 0053). */
      models: Record<
        string,
        {
          input: number;
          cached: number;
          output: number;
          contextWindow?: number;
        }
      >;
      costUsd?: number;
      durationMs?: number;
    };

type Json = Record<string, unknown>;

const isRecord = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const num = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

/** A reply's `usage`, or undefined when it has none. */
function replyUsage(u: unknown): ReplyUsage | undefined {
  if (!isRecord(u)) return undefined;
  return {
    input: num(u.input_tokens) ?? 0,
    cacheRead: num(u.cache_read_input_tokens) ?? 0,
    cacheWrite: num(u.cache_creation_input_tokens) ?? 0,
    output: num(u.output_tokens) ?? 0,
  };
}

/** `modelUsage` of a result line: per model, totals and the context window. */
function modelTotals(
  m: unknown,
): Extract<ClaudeEvent, { kind: "result" }>["models"] {
  if (!isRecord(m)) return {};
  return Object.fromEntries(
    Object.entries(m).flatMap(([model, u]) => {
      if (!isRecord(u)) return [];
      const window = num(u.contextWindow);
      return [
        [
          model,
          {
            input: num(u.inputTokens) ?? 0,
            cached:
              (num(u.cacheReadInputTokens) ?? 0) +
              (num(u.cacheCreationInputTokens) ?? 0),
            output: num(u.outputTokens) ?? 0,
            ...(window !== undefined && { contextWindow: window }),
          },
        ],
      ];
    }),
  );
}

/**
 * One stdout line → an event, or null for lines the runner ignores (hooks,
 * thinking, rate limits, tool results, other task updates, unknown types).
 * A subagent's replies are kept, marked with their parent (ADR 0048).
 * Throws on non-JSON.
 */
export function parseLine(line: string): ClaudeEvent | null {
  if (line.trim() === "") return null;
  let data: unknown;
  try {
    data = JSON.parse(line);
  } catch {
    throw new Error(`claude printed a non-JSON line: ${line.slice(0, 200)}`);
  }
  return parseMessage(data);
}

/**
 * One message → an event. The Agent SDK yields the same objects as the
 * stream-json lines (ADR 0068), so both runners read them here.
 */
export function parseMessage(data: unknown): ClaudeEvent | null {
  if (!isRecord(data)) return null;

  if (data.type === "system" && data.subtype === "init") {
    const sessionId = str(data.session_id);
    if (!sessionId) return null;
    const servers = Array.isArray(data.mcp_servers) ? data.mcp_servers : [];
    const agentbus = servers.find(
      (s): s is Json => isRecord(s) && s.name === "agentbus",
    );
    return { kind: "init", sessionId, agentbus: str(agentbus?.status) };
  }

  if (data.type === "system" && data.subtype === "task_started") {
    const taskId = str(data.task_id);
    const toolUseId = str(data.tool_use_id);
    const type = str(data.subagent_type);
    const description = str(data.description);
    return taskId && toolUseId
      ? {
          kind: "task_started",
          taskId,
          toolUseId,
          ...(type && { type }),
          ...(description && { description }),
        }
      : null;
  }

  if (data.type === "system" && data.subtype === "task_notification") {
    const taskId = str(data.task_id);
    const status = str(data.status);
    const summary = str(data.summary);
    return taskId && status
      ? { kind: "task_done", taskId, status, ...(summary && { summary }) }
      : null;
  }

  if (data.type === "system" && data.subtype === "model_refusal_no_fallback") {
    const model = str(data.original_model) ?? "the model";
    const category = str(data.api_refusal_category);
    const why = str(data.api_refusal_explanation);
    return {
      kind: "refused",
      notice: `${model} refused the request${category ? ` (${category})` : ""}${why ? `: ${why}` : ""}`,
    };
  }

  if (data.type === "assistant" && isRecord(data.message)) {
    const parent = str(data.parent_tool_use_id);
    const messageId = str(data.message.id) ?? "";
    const content = Array.isArray(data.message.content)
      ? data.message.content
      : [];
    const text = content
      .filter((c): c is Json => isRecord(c) && c.type === "text")
      .map((c) => str(c.text) ?? "")
      .join("\n");
    const usage = replyUsage(data.message.usage);
    const model = str(data.message.model);
    return {
      kind: "assistant",
      messageId,
      text,
      ...(parent && { parent }),
      ...(usage && { usage }),
      ...(model && { model }),
    };
  }

  if (data.type === "result") {
    const cost = num(data.total_cost_usd);
    const duration = num(data.duration_ms);
    const errors = Array.isArray(data.errors)
      ? data.errors.filter((e): e is string => typeof e === "string")
      : [];
    // A refusal can come as a "success" with little or no text (ADR 0178).
    const refused = data.stop_reason === REFUSED;
    const reason = refused
      ? REFUSED
      : data.subtype !== "success"
        ? str(data.subtype)
        : undefined;
    return {
      kind: "result",
      ...(reason && { reason }),
      success: data.subtype === "success" && data.is_error !== true && !refused,
      text: str(data.result) ?? "",
      errors,
      sessionId: str(data.session_id),
      models: modelTotals(data.modelUsage),
      ...(cost !== undefined && { costUsd: cost }),
      ...(duration !== undefined && { durationMs: duration }),
    };
  }
  return null;
}
