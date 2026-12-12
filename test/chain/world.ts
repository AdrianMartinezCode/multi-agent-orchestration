// A small fixture world for calling `runTool` directly (the refactor onto the
// interceptor chain, ADR 0128): agents, two teams, an adaptive workflow,
// seeded tasks and a triaged feedback, with a scripted gate that records
// every input it sees.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FsAgent as Agent } from "../../src/adapters/definitions/agents.ts";
import { fsDefinitions } from "../../src/adapters/definitions/definitions.ts";
import { decideToolUse } from "../../src/adapters/http/gate-route.ts";
import { SqliteStore } from "../../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../../src/adapters/system/ids.ts";
import {
  type ActContext,
  runTool,
  type ToolOutcome,
} from "../../src/core/app/act.ts";
import { newEffectSink } from "../../src/core/app/chain/run.ts";
import type { TaskServiceDeps } from "../../src/core/app/task-service.ts";
import { TurnRegistry } from "../../src/core/app/turns.ts";
import type { Envelope, GateResult } from "../../src/core/domain/types.ts";
import type { Feedback } from "../../src/features/feedback/ports/store.ts";
import type { EventPublisher } from "../../src/ports/events.ts";
import type { Gate, GateInput } from "../../src/ports/gate.ts";
import type { AuditEntry } from "../../src/ports/store/audit.ts";
import { systemClock } from "../clock.ts";
import { hostPorts } from "../ports.ts";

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
  ctx: ActContext;
};

export class World {
  readonly root = mkdtempSync(join(tmpdir(), "chain-test-"));
  readonly agentsDir = join(this.root, "agents");
  readonly memoryRoot = join(this.root, "data", "memory");
  readonly store = new SqliteStore(join(this.root, "agents.db"));
  readonly triggers: Envelope[] = [];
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
    const wf = join(this.root, "workflows", "x");
    write(
      join(wf, "WORKFLOW.md"),
      "---\nname: x\ndescription: Adaptive change\nkind: adaptive\nplanner: planner\nmax_steps: 3\napproval: above-size\napprove_above: trivial\n---\nBody.\n",
    );
    write(
      join(wf, "build.md"),
      "---\nname: build\ndescription: Step build\nwhen: always\nagent: builder\nwrites: true\n---\nDo build.\n",
    );
    write(
      join(wf, "review.md"),
      "---\nname: review\ndescription: Step review\nwhen: small and up\nagent: reviewer\nchecks: true\n---\nDo review.\n",
    );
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
      tasks.create({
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
    tasks.setState(T.lead, "working");
    make(T.rated, "writer", "human", "Write the README");
    tasks.setState(T.rated, "working");
    tasks.setState(T.rated, "completed", { result: "README written" });
    make(T.triage, "lead", "human", "Triage feedback");
    tasks.setState(T.triage, "working");
    make(T.child, "writer", "lead", "Draft the docs", T.lead);
    tasks.setState(T.child, "working");
    tasks.setState(T.child, "input-required", { question: "Which file?" });
    make(T.open, "writer", "lead", "Proofread", T.lead);
    tasks.setState(T.open, "working");
    make(T.done, "writer", "lead", "Old job", T.lead);
    tasks.setState(T.done, "working");
    tasks.setState(T.done, "completed", { result: "done" });
    make(T.other, "builder", "human", "Someone else's work");
    tasks.setState(T.other, "working");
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
  trigger(thread = "t1", agent = "lead"): Envelope {
    const msg = this.store.enqueue({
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
    opts: { thread?: string; agent?: string; trigger?: Envelope } = {},
  ): { ctx: ActContext; gateInputs: GateInput[]; audit: AuditEntry[] } {
    const id = opts.agent ?? "lead";
    const agent = new Agent({
      dir: join(this.agentsDir, id),
      memoryRoot: this.memoryRoot,
    });
    const trigger = opts.trigger ?? this.trigger(opts.thread, id);
    const gateInputs: GateInput[] = [];
    const audit: AuditEntry[] = [];
    const gate: Gate = async (input) => {
      gateInputs.push(input);
      return result;
    };
    const ctx: ActContext = {
      trigger,
      spec: agent.load(),
      agent,
      gate,
      thread: { id: trigger.thread, hops: trigger.hops, turns: 0 },
      workspace: hostPorts.workspace,
      definitions: fsDefinitions(this.agentsDir),
      ids: systemIds,
      clock: systemClock,
      approvals: { store: this.store, actionKey: hostPorts.actionKey },
      audit: (e) => audit.push(e),
      outgoing: [],
      questions: [],
      taskOps: [],
    };
    return { ctx, gateInputs, audit };
  }

  /** One `runTool` call with a fresh context. */
  async call(
    name: string,
    args: Record<string, unknown>,
    result: GateResult = ALLOW,
    opts: { thread?: string; agent?: string; trigger?: Envelope } = {},
  ): Promise<Call> {
    const { ctx, gateInputs, audit } = this.context(result, opts);
    const outcome = await runTool({ id: "c1", name, args }, ctx);
    return { outcome, gateInputs, audit, ctx };
  }

  /** The store, with every audit row also copied into `rows`. */
  auditedStore(rows: AuditEntry[]): SqliteStore {
    const store = Object.create(this.store) as SqliteStore;
    store.audit = (e) => {
      rows.push(e);
      this.store.audit(e);
    };
    return store;
  }

  /** A gate that answers `result` and records its inputs. */
  scriptedGate(result: GateResult): { gate: Gate; gateInputs: GateInput[] } {
    const gateInputs: GateInput[] = [];
    const gate: Gate = async (input) => {
      gateInputs.push(input);
      return result;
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
    const turn = new TurnRegistry(systemIds).open({
      agent: new Agent({
        dir: join(this.agentsDir, "lead"),
        memoryRoot: this.memoryRoot,
      }),
      message: this.trigger("t1"),
      workdir: this.root,
    });
    const deps = {
      store: this.auditedStore(audit),
      gate,
      actionKey: hostPorts.actionKey,
      events: {
        emit: (e: unknown) => events.push(e),
      } as unknown as EventPublisher,
    };
    const effects = newEffectSink();
    const reply = await decideToolUse(
      deps,
      turn,
      { tool, input, id: "tu1" },
      path,
      effects,
    );
    return { reply, gateInputs, audit, turn, events, effects };
  }

  /** Task-service deps with a scripted gate (the external and HTTP APIs). */
  taskDeps(result: GateResult) {
    const { gate, gateInputs } = this.scriptedGate(result);
    const audit: AuditEntry[] = [];
    const deps: TaskServiceDeps = {
      clock: systemClock,
      ids: systemIds,
      store: this.auditedStore(audit),
      gate,
      workspace: hostPorts.workspace,
      definitions: fsDefinitions(this.agentsDir),
    };
    return { deps, gateInputs, audit };
  }

  cleanup() {
    this.store.close();
    rmSync(this.root, { recursive: true, force: true });
  }
}
