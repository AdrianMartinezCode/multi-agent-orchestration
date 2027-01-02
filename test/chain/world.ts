// A small fixture world for calling `runTool` directly (the refactor onto the
// interceptor chain, ADR 0128): agents, two teams,
// seeded tasks and a triaged feedback, with a scripted gate that records
// every input it sees.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { toPreToolUseReply } from "../../src/adapters/out/claude/pre-tool-use.mapper.ts";
import { FsAgentFolderReader as Agent } from "../../src/adapters/out/definitions/fs-agent-folder.reader.ts";
import { RegistryToolOfferReader } from "../../src/adapters/out/registry/registry-tool-offer.reader.ts";
import { SqliteDatabase } from "../../src/adapters/out/sqlite/sqlite-database.ts";
import { systemIds } from "../../src/adapters/out/system/ids.ts";
import { DecideToolUseCommand } from "../../src/core/engine/decide-tool-use/decide-tool-use.command.ts";
import { OpenTurnRegistry } from "../../src/core/engine/open-turn.registry.ts";
import type { ToolOutcome } from "../../src/core/engine/tool-call/interceptor.ts";
import { runTool } from "../../src/core/engine/tool-call/run-tool.ts";
import { newEffectSink } from "../../src/core/engine/tool-call/tool-call-chain.ts";
import type { ToolCallContext } from "../../src/core/engine/tool-call/tool-call-context.ts";
import type { AuditEntry } from "../../src/core/gate/domain/model/audit-entry.ts";
import type { GateInput } from "../../src/core/gate/domain/model/gate-input.ts";
import type { GateResult } from "../../src/core/gate/domain/model/gate-result.ts";
import type { ActionPolicy } from "../../src/core/gate/ports/out/action.policy.ts";
import type { Message } from "../../src/core/message/domain/model/message.ts";
import type { EventPublisher } from "../../src/core/shared/event.publisher.ts";
import type { Feedback } from "../../src/features/feedback/domain/model/feedback.ts";
import { systemClock } from "../clock.ts";
import { hostPorts } from "../ports.ts";
import { fsProject, projectDeps, type TestProject } from "../support/agents.ts";
import { enqueue } from "../support/messages.ts";
import { moveTask, seedTask } from "../support/seed-task.ts";
import {
  approvalApi,
  featuresApi,
  taskApi,
  taskPorts,
  withTasks,
} from "../support/tasks.ts";
import { withToolUse } from "../support/tool-calls.ts";

/** Seeded task ids: not 8 hex, so they never look like generated ones. */
export const T = {
  lead: "t_lead0001", // lead's own working task, a run of workflow x
  triage: "t_triage01", // lead's working task that triages the feedback
  rated: "t_rated001", // writer's completed task the feedback rates
  child: "t_child001", // lead's subtask, waiting for input
  open: "t_open0001", // lead's subtask, working
  done: "t_done0001", // lead's subtask, completed
  other: "t_other001", // someone else's task
} as const;

export const ALLOW: GateResult = { decision: "allow", rule: "test/0" };
export const DENY: GateResult = { decision: "deny", rule: "can_message/2" };
export const ASK: GateResult = { decision: "ask", rule: "tainted/1" };
export const GRANTED: GateResult = { decision: "allow", rule: "approved/0" };

const write = (path: string, text: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
};

export type Call = {
  outcome: ToolOutcome;
  gateInputs: GateInput[];
  audit: AuditEntry[];
  ctx: ToolCallContext;
};

export class World {
  readonly root = mkdtempSync(join(tmpdir(), "chain-test-"));
  readonly agentsDir = join(this.root, "agents");
  readonly memoryRoot = join(this.root, "data", "memory");
  readonly store = new SqliteDatabase(join(this.root, "agents.db"));
  readonly triggers: Message[] = [];
  feedback!: Feedback;

  constructor() {
    const agent = (id: string, extra = "") =>
      write(
        join(this.agentsDir, id, "agent.md"),
        `---\nmodel: default\n${extra}---\nYou are ${id}.\n`,
      );
    agent("lead", "handles_feedback: true\n");
    for (const id of ["planner", "builder", "reviewer", "writer", "scribe"]) {
      agent(id);
    }
    const team = (id: string, lead: string, members: string, extra = "") =>
      write(
        join(this.root, "teams", id, "team.md"),
        `---\nname: ${id}\ndescription: Team ${id}\nlead: ${lead}\nmembers: [${members}]\n${extra}---\nCharter.\n`,
      );
    team("dev", "lead", "planner, builder, reviewer", "workflows: [x]\n");
    team("docs", "writer", "scribe");
    this.seed();
  }

  private seed() {
    const tasks = this.store.tasks;
    const make = (
      id: string,
      agent: string,
      requestedBy: string,
      input: string,
      parentTaskId?: string,
    ) =>
      seedTask(tasks, {
        id,
        agent,
        requestedBy,
        input,
        ...(parentTaskId && {
          parentTaskId,
          replyThread: `task:${parentTaskId}`,
        }),
      });
    make(T.lead, "lead", "human", "Workflow: x\n\nAdd a health endpoint");
    moveTask(tasks, T.lead, "working");
    make(T.rated, "writer", "human", "Write the README");
    moveTask(tasks, T.rated, "working");
    moveTask(tasks, T.rated, "completed", { result: "README written" });
    make(T.triage, "lead", "human", "Triage feedback");
    moveTask(tasks, T.triage, "working");
    make(T.child, "writer", "lead", "Draft the docs", T.lead);
    moveTask(tasks, T.child, "working");
    moveTask(tasks, T.child, "input-required", { question: "Which file?" });
    make(T.open, "writer", "lead", "Proofread", T.lead);
    moveTask(tasks, T.open, "working");
    make(T.done, "writer", "lead", "Old job", T.lead);
    moveTask(tasks, T.done, "working");
    moveTask(tasks, T.done, "completed", { result: "done" });
    make(T.other, "builder", "human", "Someone else's work");
    moveTask(tasks, T.other, "working");
    const fb = this.store.feedback.upsert({
      taskId: T.rated,
      agent: "writer",
      givenBy: "human",
      source: "user",
      rating: "bad",
      categories: ["wrong"],
      comment: "Missing the install section",
      status: "new",
    });
    this.feedback = this.store.feedback.setTriage(fb.id, T.triage, "triaging");
  }

  /** A message to `agent` in `thread`, as the turn's trigger. */
  trigger(thread = "t1", agent = "lead"): Message {
    const msg = enqueue(this.store, {
      thread,
      from: "human",
      to: agent,
      kind: thread.startsWith("task:") ? "task" : "tell",
      body: "go",
      hops: 0,
    });
    this.triggers.push(msg);
    return msg;
  }

  /** A fresh context for one call; the gate answers `result` and records its input. */
  context(
    result: GateResult,
    opts: { thread?: string; agent?: string; trigger?: Message } = {},
  ): {
    ctx: ToolCallContext;
    project: TestProject;
    gateInputs: GateInput[];
    audit: AuditEntry[];
  } {
    const id = opts.agent ?? "lead";
    const agent = new Agent({
      dir: join(this.agentsDir, id),
      memoryRoot: this.memoryRoot,
    });
    const trigger = opts.trigger ?? this.trigger(opts.thread, id);
    const gateInputs: GateInput[] = [];
    const audit: AuditEntry[] = [];
    const gate: ActionPolicy = {
      decide: async (input) => {
        gateInputs.push(input);
        return result;
      },
    };
    const project = fsProject(this.agentsDir);
    const ctx: ToolCallContext = {
      trigger,
      spec: agent.load(),
      agent,
      gate,
      thread: { id: trigger.thread, hops: trigger.hops, turns: 0 },
      features: featuresApi({ store: this.store, project }),
      ...projectDeps(project),
      tasks: taskApi({
        store: this.store,
        gate,
        project,
        clock: systemClock,
        ...hostPorts,
      }),
      ids: systemIds,
      clock: systemClock,
      // Every opt-in tool, so that each tool has its row in the chain's tests.
      toolOffers: new RegistryToolOfferReader(this.store, () => true),
      approvals: approvalApi({ store: this.store }),
      audit: (e) => audit.push(e),
      outgoing: [],
      questions: [],
      taskOps: [],
      givenReads: new Map(),
    };
    return { ctx, project, gateInputs, audit };
  }

  /** One `runTool` call with a fresh context. */
  async call(
    name: string,
    args: Record<string, unknown>,
    result: GateResult = ALLOW,
    opts: { thread?: string; agent?: string; trigger?: Message } = {},
  ): Promise<Call> {
    const { ctx, gateInputs, audit } = this.context(result, opts);
    const outcome = await runTool({ id: "c1", name, args }, ctx);
    return { outcome, gateInputs, audit, ctx };
  }

  /** The store, with every audit row also copied into `rows`. */
  auditedStore(rows: AuditEntry[]): SqliteDatabase {
    const store = Object.create(this.store) as SqliteDatabase;
    store.audit = (e) => {
      rows.push(e);
      this.store.audit(e);
    };
    return store;
  }

  /** A gate that answers `result` and records its inputs. */
  scriptedGate(result: GateResult): {
    gate: ActionPolicy;
    gateInputs: GateInput[];
  } {
    const gateInputs: GateInput[] = [];
    const gate: ActionPolicy = {
      decide: async (input) => {
        gateInputs.push(input);
        return result;
      },
    };
    return { gate, gateInputs };
  }

  /** One Claude Code tool call for lead's open turn, as the hook decides it. */
  async hook(
    result: GateResult,
    tool: string,
    input: Record<string, unknown>,
    path: "hook" | "sdk" = "hook",
  ) {
    const { gate, gateInputs } = this.scriptedGate(result);
    const audit: AuditEntry[] = [];
    const events: unknown[] = [];
    const turn = new OpenTurnRegistry(systemIds).open({
      agent: new Agent({
        dir: join(this.agentsDir, "lead"),
        memoryRoot: this.memoryRoot,
      }),
      message: this.trigger("t1"),
      workdir: this.root,
    });
    const publisher: EventPublisher = {
      publish: (e) => {
        events.push(e);
      },
    };
    const { decideToolUse } = withToolUse({
      store: this.auditedStore(audit),
      tasks: taskPorts(this.store),
      gate,
      approvals: approvalApi({ store: this.store, events: publisher }),
      events: publisher,
    });
    const effects = newEffectSink();
    const decided = await decideToolUse.execute(
      new DecideToolUseCommand(turn, { tool, input, id: "tu1" }, path, effects),
    );
    const reply = toPreToolUseReply(decided);
    return { reply, gateInputs, audit, turn, events, effects };
  }

  /** Task-service deps with a scripted gate (the external and HTTP APIs). */
  taskDeps(result: GateResult) {
    const { gate, gateInputs } = this.scriptedGate(result);
    const audit: AuditEntry[] = [];
    const store = this.auditedStore(audit);
    const project = fsProject(this.agentsDir);
    const deps = withTasks({
      clock: systemClock,
      ids: systemIds,
      store,
      gate,
      workspace: hostPorts.workspace,
      project,
    });
    return { deps, project, gateInputs, audit };
  }

  cleanup() {
    this.store.close();
    rmSync(this.root, { recursive: true, force: true });
  }
}
