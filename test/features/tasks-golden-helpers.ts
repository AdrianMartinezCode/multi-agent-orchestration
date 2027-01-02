// The world of test/features/tasks-golden.test.ts: a few agents and a team,
// turns run one at a time on the native path (runTool) or the agentbus path
// (the MCP endpoint), committed as the runner commits them, with a gate that
// records the action term and task facts it decided on.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Hono } from "hono";
import { FsAgentFolderReader as Agent } from "../../src/adapters/out/definitions/fs-agent-folder.reader.ts";
import { RegistryToolOfferReader } from "../../src/adapters/out/registry/registry-tool-offer.reader.ts";
import { SqliteDatabase } from "../../src/adapters/out/sqlite/sqlite-database.ts";
import type { PlValue } from "../../src/adapters/out/swipl/engine.ts";
import { actionTerm } from "../../src/adapters/out/swipl/facts.ts";
import { systemIds } from "../../src/adapters/out/system/ids.ts";
import type { AgentRunner } from "../../src/core/engine/agent.runner.ts";
import { OpenTurnRegistry } from "../../src/core/engine/open-turn.registry.ts";
import { runTool } from "../../src/core/engine/tool-call/run-tool.ts";
import type { ToolCallContext } from "../../src/core/engine/tool-call/tool-call-context.ts";
import type { AuditEntry } from "../../src/core/gate/domain/model/audit-entry.ts";
import type { ActionPolicy } from "../../src/core/gate/ports/out/action.policy.ts";
import type { Message } from "../../src/core/message/domain/model/message.ts";
import { GetThreadContextQuery } from "../../src/core/message/queries/get-thread-context/get-thread-context.query.ts";
import { GetThreadContextUseCase } from "../../src/core/message/queries/get-thread-context/get-thread-context.use-case.ts";
import { DomainError } from "../../src/core/shared/domain.error.ts";
import { StartTaskRunCommand } from "../../src/core/task/commands/start-task-run/start-task-run.command.ts";
import type { Task } from "../../src/core/task/domain/model/task.ts";
import type { TaskChange as QueuedChange } from "../../src/core/task/domain/model/task-change.ts";
import type { TaskEvent } from "../../src/core/task/domain/model/task-event.ts";
import type { TaskState } from "../../src/core/task/domain/model/task-state.ts";
import type { FeatureDeps } from "../../src/features/feature-deps.ts";
import { dispatcherProcess } from "../../src/main/engine.module.ts";
import { systemClock } from "../clock.ts";
import { gitRepo } from "../git.ts";
import { hostPorts } from "../ports.ts";
import { prolog } from "../prolog.ts";
import { fsProject, projectDeps } from "../support/agents.ts";
import { createApp } from "../support/app.ts";
import { loadSpecs } from "../support/definitions.ts";
import { enqueue } from "../support/messages.ts";
import { moveTask, seedTask } from "../support/seed-task.ts";
import {
  approvalApi,
  commitTurn,
  featuresApi,
  taskApi,
  taskPorts,
  withTasks,
} from "../support/tasks.ts";
import { Masker } from "./golden.ts";

export type Args = Record<string, unknown>;
export type Call = [name: string, args: Args];
export type Path = "native" | "agentbus";
export const PATHS: Path[] = ["native", "agentbus"];

export const TASK_TOOLS = [
  "create_task",
  "update_task",
  "reply_task",
  "cancel_task",
  "get_task",
  "list_tasks",
];

/** Frontmatter after `model:` for each agent. */
const AGENTS: Record<string, string> = {
  boss: "accepts_tasks_from: [human]\n",
  mid: "accepts_tasks_from: [boss]\nmax_budget_usd: 5\n",
  leaf: "accepts_tasks_from: [mid, boss]\n",
  picky: "accepts_tasks_from: [mid]\n",
  capped: "accepts_tasks_from: [boss, mid]\nmax_budget_usd: 2\n",
  single:
    'kind: instantiated\nmax_concurrent_tasks: 1\naccepts_tasks_from: [boss, "external:*"]\n',
  coder:
    "route: claude-code\nworkspace: repos/default\nworkspaces: [repos/allowed]\naccepts_tasks_from: [boss]\n",
  stranger: "accepts_tasks_from: [leaf]\n",
};

/** What the gate saw and answered for one decision. */
export type GateRecord = {
  term: PlValue[];
  task?: unknown;
  team?: string;
  decision: string;
  rule: string;
};

/** A task the commit changed, with the events it added. */
export type TaskChange = { task: Task; events: TaskEvent[] };

const write = (path: string, text: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
};

export class TasksWorld {
  readonly root = realpathSync(mkdtempSync(join(tmpdir(), "tasks-golden-")));
  readonly agentsDir = join(this.root, "agents");
  readonly memoryRoot = join(this.root, "data", "memory");
  readonly store: SqliteDatabase;
  readonly masker: Masker;
  readonly rules: ReturnType<typeof prolog>;
  readonly gateLog: GateRecord[] = [];
  /** Audit rows written straight to the store (agentbus, task service). */
  readonly storeAudit: AuditEntry[] = [];
  private readonly turns = new OpenTurnRegistry(systemIds);
  private readonly seen = new Map<string, number>();
  private app?: Hono;

  constructor() {
    for (const [id, extra] of Object.entries(AGENTS)) {
      const model = id === "coder" ? "sonnet" : "default";
      write(
        join(this.agentsDir, id, "agent.md"),
        `---\nmodel: ${model}\n${extra}---\nYou are ${id}.\n`,
      );
    }
    write(
      join(this.root, "teams", "squad", "team.md"),
      "---\nname: squad\ndescription: Team squad\nlead: mid\nmembers: [leaf]\n---\nCharter.\n",
    );
    this.store = new SqliteDatabase(join(this.root, "agents.db"));
    this.masker = new Masker(this.root);
    this.rules = prolog(this.agentsDir);
  }

  /** The real gate, recording the action term and facts of each decision. */
  readonly gate: ActionPolicy = {
    decide: async (input) => {
      const result = await this.rules.gate.decide(input);
      this.gateLog.push({
        term: actionTerm(input),
        ...(input.task && { task: input.task }),
        ...(input.team && { team: input.team }),
        decision: result.decision,
        rule: result.rule,
      });
      return result;
    },
  };

  /** Git repos for the workspace cases (ADR 0073). */
  repos() {
    gitRepo(join(this.root, "repos", "default"));
    gitRepo(join(this.root, "repos", "allowed", "one"));
    gitRepo(join(this.root, "repos", "other"));
    mkdirSync(join(this.root, "repos", "allowed", "one", "src"));
    mkdirSync(join(this.root, "plain"));
  }

  mask<T>(value: T): T {
    return this.masker.mask(value);
  }

  /** A stored task in `state`, not recorded as a change. */
  seed(
    id: string,
    agent: string,
    requestedBy: string,
    opts: {
      parent?: string;
      budgetUsd?: number;
      costUsd?: number;
      state?: TaskState;
    } = {},
  ) {
    const tasks = this.store.tasks;
    seedTask(tasks, {
      id,
      agent,
      requestedBy,
      input: `Seeded ${id}`,
      ...(opts.parent && {
        parentTaskId: opts.parent,
        replyThread: `task:${opts.parent}`,
      }),
      ...(opts.budgetUsd !== undefined && { budgetUsd: opts.budgetUsd }),
    });
    const state = opts.state ?? "working";
    if (state !== "submitted") moveTask(tasks, id, "working");
    if (state === "input-required") {
      moveTask(tasks, id, state, { question: "Seeded question?" });
    }
    if (opts.costUsd) tasks.addCost(id, opts.costUsd);
    this.changed();
  }

  /** The id of the task created with `input`. */
  taskId(input: string): string {
    const task = this.store.tasks.list({ limit: 1000 }).find((t) => {
      return t.input === input;
    });
    if (!task) throw new Error(`no task with input ${input}`);
    return task.id;
  }

  /** Tasks with events added since the last call, oldest first. */
  changed(): TaskChange[] {
    const out: TaskChange[] = [];
    for (const task of this.store.tasks.list({ limit: 1000 }).reverse()) {
      const events = this.store.tasks.events(task.id, this.seen.get(task.id));
      const last = events.at(-1);
      if (!last) continue;
      this.seen.set(task.id, last.seq);
      out.push({ task, events });
    }
    return out;
  }

  /** Every task with every event, oldest first. */
  allTasks(): TaskChange[] {
    return this.store.tasks
      .list({ limit: 1000 })
      .reverse()
      .map((task) => ({ task, events: this.store.tasks.events(task.id) }));
  }

  /** A claimed trigger for `agent` in `thread`, started as the dispatcher starts it. */
  private trigger(agent: string, thread: string): Message {
    // What an earlier turn left queued for the agent has run.
    for (
      let m = this.store.claimNext(agent);
      m;
      m = this.store.claimNext(agent)
    ) {
      this.store.complete(m.id);
    }
    enqueue(this.store, {
      thread,
      from: "human",
      to: agent,
      kind: thread.startsWith("task:") ? "task" : "tell",
      body: "go",
      hops: 0,
    });
    const msg = this.store.claimNext(agent) as Message;
    taskPorts(this.store).startTaskRun.execute(new StartTaskRunCommand(msg));
    return msg;
  }

  private loadAgent(id: string) {
    return new Agent({
      dir: join(this.agentsDir, id),
      memoryRoot: this.memoryRoot,
    });
  }

  /** One turn of `agent` in `thread` making `calls`, committed or dropped. */
  turn(
    path: Path,
    agent: string,
    thread: string,
    calls: Call[],
    commit = true,
  ) {
    return path === "native"
      ? this.native(agent, thread, calls, commit)
      : this.bus(agent, thread, calls, commit);
  }

  private finish(
    trigger: Message,
    agent: string,
    commit: boolean,
    held: {
      outgoing: ToolCallContext["outgoing"];
      taskOps: QueuedChange[];
      audit?: AuditEntry[];
    },
  ) {
    if (!commit) {
      this.store.complete(trigger.id);
      return {};
    }
    commitTurn(
      this.store,
      {
        trigger,
        agent,
        output: "",
        toolCalls: [],
        ...held,
      },
      taskPorts(this.store),
    );
    return { committed: this.changed() };
  }

  private async native(
    agent: string,
    thread: string,
    calls: Call[],
    commit: boolean,
  ) {
    const trigger = this.trigger(agent, thread);
    const a = this.loadAgent(agent);
    const audit: AuditEntry[] = [];
    const project = fsProject(this.agentsDir);
    const ctx: ToolCallContext = {
      trigger,
      spec: a.load(),
      agent: a,
      gate: this.gate,
      thread: new GetThreadContextUseCase(this.store).execute(
        new GetThreadContextQuery(trigger),
      ),
      features: featuresApi({ store: this.store, project }),
      ...projectDeps(project),
      tasks: taskApi({
        store: this.store,
        gate: this.gate,
        project,
        clock: systemClock,
        ...hostPorts,
      }),
      ids: systemIds,
      clock: systemClock,
      toolOffers: new RegistryToolOfferReader(this.store),
      approvals: approvalApi({ store: this.store }),
      audit: (e) => audit.push(e),
      outgoing: [],
      questions: [],
      taskOps: [],
      givenReads: new Map(),
    };
    const steps: unknown[] = [];
    for (const [name, args] of calls) {
      const g = this.gateLog.length;
      const au = audit.length;
      const ops = ctx.taskOps.length;
      const outcome = await runTool({ id: "c1", name, args }, ctx);
      steps.push({
        call: { name, args },
        content: outcome.content,
        ...(outcome.decision && { decision: outcome.decision }),
        gate: this.gateLog.slice(g),
        audit: audit.slice(au),
        taskOps: ctx.taskOps.slice(ops),
      });
    }
    const done = this.finish(trigger, agent, commit, {
      outgoing: ctx.outgoing,
      taskOps: ctx.taskOps,
      audit,
    });
    return { path: "native", agent, thread, steps, ...done };
  }

  /** The store, with every audit row also copied into `storeAudit`. */
  auditedStore(): SqliteDatabase {
    const store = Object.create(this.store) as SqliteDatabase;
    store.audit = (e) => {
      this.storeAudit.push(e);
      this.store.audit(e);
    };
    return store;
  }

  private async connect(token: string): Promise<Client> {
    this.app ??= createApp({
      ids: systemIds,
      clock: systemClock,
      store: this.auditedStore(),
      agentsDir: this.agentsDir,
      token: "page-token",
      port: 7777,
      turns: this.turns,
      ...this.rules,
      gate: this.gate,
    });
    const app = this.app;
    const transport = new StreamableHTTPClientTransport(
      new URL("http://127.0.0.1:7777/mcp"),
      {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
        fetch: async (url, init) => app.request(String(url), init),
      },
    );
    const client = new Client({ name: "tasks-golden", version: "0" });
    await client.connect(transport);
    return client;
  }

  /** The tool names agentbus lists for `agent`. */
  async busToolNames(agent: string): Promise<string[]> {
    const trigger = this.trigger(agent, "t-list");
    const turn = this.turns.open({
      agent: this.loadAgent(agent),
      message: trigger,
      workdir: this.root,
    });
    const client = await this.connect(turn.token);
    const names = (await client.listTools()).tools.map((t) => t.name);
    await client.close();
    this.store.complete(trigger.id);
    return names;
  }

  private async bus(
    agent: string,
    thread: string,
    calls: Call[],
    commit: boolean,
  ) {
    const trigger = this.trigger(agent, thread);
    const turn = this.turns.open({
      agent: this.loadAgent(agent),
      message: trigger,
      workdir: this.root,
    });
    const client = await this.connect(turn.token);
    const steps: unknown[] = [];
    for (const [name, args] of calls) {
      const g = this.gateLog.length;
      const au = this.storeAudit.length;
      const ops = turn.taskOps.length;
      const res = await client.callTool({ name, arguments: args });
      steps.push({
        call: { name, args },
        content: res.content,
        isError: res.isError ?? false,
        gate: this.gateLog.slice(g),
        audit: this.storeAudit.slice(au),
        taskOps: turn.taskOps.slice(ops),
      });
    }
    await client.close();
    const done = this.finish(trigger, agent, commit, {
      outgoing: turn.outgoing,
      taskOps: turn.taskOps,
    });
    return { path: "agentbus", agent, thread, steps, ...done };
  }

  /** Task-service deps with the recording gate and audit (ADR 0066). */
  serviceDeps(): FeatureDeps {
    const store = this.auditedStore();
    return withTasks({
      clock: systemClock,
      ids: systemIds,
      store,
      gate: this.gate,
      workspace: hostPorts.workspace,
      project: fsProject(this.agentsDir),
    });
  }

  /** One task use case call: its task or its error, the gate and audit rows, what changed. */
  async service(label: string, run: () => Promise<Task>) {
    const g = this.gateLog.length;
    const au = this.storeAudit.length;
    let result: unknown;
    try {
      result = { task: await run() };
    } catch (err) {
      if (!(err instanceof DomainError)) throw err;
      result = {
        error: err.message,
        code: err.kind === "invalid" ? "bad_request" : err.kind,
      };
    }
    return {
      call: label,
      ...(result as object),
      gate: this.gateLog.slice(g),
      audit: this.storeAudit.slice(au),
      changed: this.changed(),
    };
  }

  /**
   * Runs the queue through the dispatcher with two slots, max_concurrent_tasks
   * read as the stack reads it. Each turn of `watch` is recorded with the
   * states of `ids` when it starts and a little later, then commits.
   */
  async dispatch(watch: string, ids: string[]) {
    const store = this.store;
    const states = () =>
      ids.map((id) => `${id}:${store.tasks.get(id)?.state ?? "none"}`);
    const deliveries: unknown[] = [];
    const runner: AgentRunner = {
      deliver: async (message, agent) => {
        const start = states();
        await sleep(50);
        if (agent.id === watch) {
          deliveries.push({
            thread: message.thread,
            start,
            later: states(),
          });
        }
        const output = `done by ${agent.id}`;
        commitTurn(
          store,
          {
            trigger: message,
            agent: agent.id,
            output,
            toolCalls: [],
            outgoing: [],
          },
          taskPorts(store),
        );
        return { status: "done", output };
      },
    };
    const specs = () => loadSpecs(this.agentsDir, this.memoryRoot);
    const dispatcher = dispatcherProcess({
      clock: systemClock,
      store,
      tasks: taskPorts(store),
      agents: (id) =>
        existsSync(join(this.agentsDir, id)) ? this.loadAgent(id) : undefined,
      instantiated: () =>
        specs().flatMap((s) => (s.kind === "instantiated" ? [s.id] : [])),
      taskLimits: () =>
        Object.fromEntries(
          specs().flatMap((s) =>
            s.maxConcurrentTasks ? [[s.id, s.maxConcurrentTasks]] : [],
          ),
        ),
      runners: { native: runner },
      gate: this.rules.gate,
    });
    const run = await dispatcher.runUntilIdle({ parallel: 2, pollMs: 10 });
    return { run, deliveries };
  }

  cleanup() {
    this.store.close();
    rmSync(this.root, { recursive: true, force: true });
  }
}

/** Runs `body` in a fresh world and cleans it up. */
export async function inWorld<T>(
  body: (w: TasksWorld) => Promise<T>,
): Promise<T> {
  const w = new TasksWorld();
  try {
    return w.mask(await body(w));
  } finally {
    w.cleanup();
  }
}
