import type { AuditEntry } from "../../gate/domain/model/audit-entry.ts";
import type { NewMessage } from "../../message/domain/model/message.ts";
import type { NewQuestion } from "../../question/domain/model/question.ts";
import type { TaskChange } from "../../task/domain/model/task-change.ts";
import type { ToolCall } from "../../turn/domain/model/tool-call.ts";
import type { TurnStep } from "../../turn/domain/model/turn-step.ts";

/** Everything a turn produces, committed together at the end. */
export type Effects = {
  outgoing: NewMessage[];
  audit: AuditEntry[];
  texts: string[];
  toolCalls: ToolCall[];
  steps: TurnStep[];
  questions: NewQuestion[];
  taskOps: TaskChange[];
  /** The newest item each kind of read gave; not stored. */
  givenReads: Map<string, number>;
};

export const newEffects = (): Effects => ({
  outgoing: [],
  audit: [],
  texts: [],
  toolCalls: [],
  steps: [],
  questions: [],
  taskOps: [],
  givenReads: new Map(),
});
