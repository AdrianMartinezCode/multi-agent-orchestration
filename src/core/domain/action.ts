import type { AgentId } from "./message.ts";

/** Something an agent wants to do; every action goes through the gate. */
export type Action =
  | { kind: "send_message"; to: AgentId; body: string }
  /** A Claude Code tool call, as its PreToolUse hook reports it (ADR 0021). */
  | { kind: "tool"; tool: string; input: Record<string, unknown> }
  /** Running a claimed message's turn; checked by the dispatcher (ADR 0035). */
  | { kind: "turn" }
  /** Handing another agent a task (ADR 0065). */
  | {
      kind: "create_task";
      agent: AgentId;
      input: string;
      /** The repo to work in, normalised to its top before the gate (ADR 0073). */
      workspace?: string;
    }
  /** The task's own agent asks its caller or finishes (ADR 0065). */
  | {
      kind: "update_task";
      state: "input-required" | "completed" | "failed";
      message: string;
    }
  /** The caller answers an `input-required` task (ADR 0065). */
  | { kind: "reply_task"; taskId: string; message: string }
  /** The caller stops a task it asked for, or one below it (ADR 0065, 0090). */
  | { kind: "cancel_task"; taskId: string }
  /** Reads a task and its subtasks (ADR 0090). */
  | { kind: "get_task"; taskId: string }
  /** Lists the caller's tasks and those below them; `all` every task (ADR 0090). */
  | { kind: "list_tasks"; all?: boolean; open?: boolean }
  /** A tool from the agent's own `agent.ts` (ADR 0082). */
  | { kind: "custom_tool"; tool: string; input: Record<string, unknown> };

declare const featureBrand: unique symbol;

/**
 * An action a feature tool makes. The type-only brand keeps it apart from
 * core `Action`s, so `isFeatureAction` narrows core switches back to `Action`.
 */
export type FeatureAction = {
  kind: string;
  readonly [featureBrand]: true;
} & Record<string, unknown>;
