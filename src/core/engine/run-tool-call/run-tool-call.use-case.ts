import type { AuditEntry } from "../../gate/domain/model/audit-entry.ts";
import {
  type GateResult,
  stepDecision,
} from "../../gate/domain/model/gate-result.ts";
import type { AuditLog } from "../../gate/ports/out/audit.log.ts";
import { FindThreadTaskQuery } from "../../task/queries/find-thread-task/find-thread-task.query.ts";
import type { ToolCall } from "../../turn/domain/model/tool-call.ts";
import type { EntityDeps, TaskReads } from "../entity-use-cases.ts";
import type { ToolPath } from "../tool-call/interceptor.ts";
import { runTool } from "../tool-call/run-tool.ts";
import { taskContextOf } from "../tool-call/task-context.ts";
import type { ToolCallContext } from "../tool-call/tool-call-context.ts";
import type { RunToolCallCommand, ToolScope } from "./run-tool-call.command.ts";
import type { RunToolCallPort } from "./run-tool-call.port.ts";
import type { Effects } from "./turn-effects.ts";

export type RunToolCallDeps = Pick<
  ToolCallContext,
  "features" | "gate" | "approvals" | "events" | "ids" | "clock" | "toolOffers"
> &
  EntityDeps & {
    tasks: TaskReads;
    auditLog: Pick<AuditLog, "audit">;
  };

/** How one call ended: what the caller reads, and what the gate said. */
type Outcome = {
  content: string;
  decision: GateResult | undefined;
  audited: AuditEntry | undefined;
};

/**
 * Runs one tool call through the gate (`runTool`), holds its effects for the
 * commit, records it as a step and announces it. Shared by native turns,
 * `runner: code` turns (ADR 0084) and agentbus. Returns the text for the caller.
 */
export class RunToolCallUseCase implements RunToolCallPort {
  constructor(private readonly deps: RunToolCallDeps) {}

  async execute({
    call,
    effects,
    scope,
    path,
  }: RunToolCallCommand): Promise<string> {
    let audited: AuditEntry | undefined;
    const context = this.context(scope, effects, path, (entry) => {
      audited = entry;
      // A turn's MCP call already happened, like a hook's: write it at once.
      if (path === "agentbus") this.deps.auditLog.audit(entry);
      else effects.audit.push(entry);
    });
    // A call whose arguments could not be read never reaches the gate.
    const { content, decision } =
      call.invalid === undefined
        ? await runTool(call, context)
        : { content: `error: ${call.invalid}`, decision: undefined };
    this.record(call, effects, scope, { content, decision, audited });
    return content;
  }

  /** What the chain reads and writes for a call of this turn. */
  private context(
    scope: ToolScope,
    effects: Effects,
    path: ToolPath,
    audit: ToolCallContext["audit"],
  ): ToolCallContext {
    const deps = this.deps;
    const { trigger, spec, agent, tools, thread, capabilities } = scope;
    const task = taskContextOf(
      deps.tasks.findThreadTask.execute(
        new FindThreadTaskQuery(trigger.thread),
      ),
    );
    return {
      trigger,
      spec,
      agent,
      gate: deps.gate,
      agents: deps.agents,
      listPlugins: deps.listPlugins,
      projectRoot: deps.projectRoot,
      agentsDir: deps.agentsDir,
      ids: deps.ids,
      clock: deps.clock,
      thread,
      tasks: deps.tasks,
      approvals: deps.approvals,
      features: deps.features,
      toolOffers: deps.toolOffers,
      ...(deps.events && { events: deps.events }),
      audit,
      outgoing: effects.outgoing,
      questions: effects.questions,
      taskOps: effects.taskOps,
      givenReads: effects.givenReads,
      tools,
      ...(capabilities && { capabilities }),
      path,
      ...(task && { task }),
    };
  }

  /** Holds the call and its step for the commit, and announces the result. */
  private record(
    call: ToolCall,
    effects: Effects,
    { trigger, spec }: ToolScope,
    { content, decision, audited }: Outcome,
  ): void {
    effects.toolCalls.push(call);
    effects.steps.push({
      kind: "tool_call",
      name: call.name,
      args: call.args,
      result: content,
      ...(decision && { decision: stepDecision(decision) }),
    });
    this.deps.events?.publish({
      type: "tool_result",
      agent: spec.id,
      messageId: trigger.id,
      call,
      result: content,
      ...(decision && { decision: stepDecision(decision) }),
      ...(audited && {
        audit: { action: audited.action, args: audited.args },
      }),
    });
  }
}
