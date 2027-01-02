import type { AgentId } from "../agent/domain/model/agent-id.ts";
import type { Approval } from "../approval/domain/model/approval.ts";
import type { StepDecision } from "../gate/domain/model/gate-result.ts";
import type { Message } from "../message/domain/model/message.ts";
import type { Question } from "../question/domain/model/question.ts";
import type { ToolCall } from "../turn/domain/model/tool-call.ts";
import type { TurnStatus } from "../turn/domain/model/turn.ts";
import type { TurnMetrics } from "../turn/domain/model/turn-metrics.ts";

/**
 * What the loop is doing right now. Not stored: the store keeps the durable record
 * (messages, audit, turns); these add the in-between steps a live page shows.
 */
export type LiveEventBody =
  /** A message became durable: posted by the human or committed by a turn. */
  | { type: "message_queued"; message: Message }
  | { type: "turn_started"; agent: AgentId; message: Message }
  | {
      type: "model_call";
      agent: AgentId;
      /** The message the turn is about: one agent may run turns in parallel (ADR 0050). */
      messageId: string;
      round: number;
      /** Set for a subagent's reply (ADR 0048). */
      parent?: string;
    }
  | {
      type: "tool_result";
      agent: AgentId;
      /** The message the turn is about (ADR 0050). */
      messageId: string;
      call: ToolCall;
      result: string;
      /** Absent for malformed calls, which never reach the gate. */
      decision?: StepDecision;
      /**
       * The action and args of the call's audit row, so a page can pair the live
       * call with the stored one. Absent on the Claude hook path, whose row is
       * `tool:<name>` with the call's args.
       */
      audit?: { action: string; args: Record<string, unknown> };
      /** Set for a subagent's tool call (ADR 0048). */
      parent?: string;
    }
  /** What a running turn has used so far, at most once a second (ADR 0053). */
  | {
      type: "turn_metrics";
      agent: AgentId;
      messageId: string;
      metrics: TurnMetrics;
    }
  /** The plugin registry changed: a plugin was added, removed, enabled, disabled or trusted (ADR 0154). */
  | { type: "plugins_changed" }
  /**
   * A workflow run or one of its steps changed: read it again (ADR 0221). It may
   * also come for a write that was undone. `counter` grows with the run's own
   * state, and stays when only a step changed.
   */
  | {
      type: "workflow_run_changed";
      run: string;
      counter: number;
      status: "open" | "ended" | "canceled";
      /** The task whose agent runs it. */
      task: string;
      /** The run it is a step of. */
      parent?: string;
    }
  /** A message of a channel was stored: read its channel again (ADR 0228). */
  | {
      type: "channel_message_posted";
      channel: string;
      /** Its number in the channel. */
      seq: number;
      /** The task that wrote it. */
      task: string;
    }
  /** The human stopped a thread: these messages will not run (ADR 0058). */
  | { type: "thread_cancelled"; thread: string; messageIds: string[] }
  /** An agent's question to the human is pending (ADR 0055). */
  | { type: "question_asked"; question: Question }
  | { type: "question_answered"; question: Question }
  /** An outside session relayed an answer; the human has not confirmed it (ADR 0144). */
  | { type: "question_proposed"; question: Question }
  /** A rule asked and a new approval request is pending (ADR 0037). */
  | { type: "approval_requested"; approval: Approval }
  | { type: "approval_decided"; approval: Approval }
  | {
      type: "turn_finished";
      agent: AgentId;
      messageId: string;
      status: TurnStatus;
      output?: string;
      error?: string;
    };

export type LiveEvent = LiveEventBody & { at: string };
