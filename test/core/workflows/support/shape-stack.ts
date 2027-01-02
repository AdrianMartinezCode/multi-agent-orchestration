// A whole stack for a default shape: this repo's agents, teams, shared skills and
// rules copied into a git repo in a temporary folder, SQLite, the dispatcher,
// the queue, the run timer and the gate. Only the model is scripted.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import Database from "better-sqlite3";
import { expect, onTestFinished, vi } from "vitest";
import { SqliteDatabase } from "../../../../src/adapters/out/sqlite/sqlite-database.ts";
import type { Stack } from "../../../../src/main/stack.ts";
import { DEFINITIONS } from "../../../definitions.ts";
import { addExternal } from "../../../support/externals.ts";
import { enqueue } from "../../../support/messages.ts";
import { seedTask } from "../../../support/seed-task.ts";
import {
  callMcp,
  type Model,
  scriptedQuery,
  type ToolCall,
  type Turn,
} from "./shape-agents.ts";

// Time passes without waiting: the engine ticks every 40 ms, not every 2 s.
vi.mock(
  "../../../../src/features/workflows/adapters/in/server/run-timer.ts",
  async (original) => {
    const real = await original<{
      startRunTimer: (port: unknown, everyMs: number) => () => Promise<void>;
    }>();
    return {
      startRunTimer: (port: unknown) => real.startRunTimer(port, 40),
    };
  },
);

export type Finish = { outcome: string; outputs?: Record<string, unknown> };

/** One execution of a step, as its agent sees it. */
export type Step = Turn & {
  readonly step: string;
  /** From 1, for a step of a `for_each`. */
  readonly item?: number;
  /** How often this step was given before, 0 for the first. */
  readonly time: number;
};

/** What the agent of a step does: end it, or act and answer in words. */
export type Answer = Finish | ((step: Step) => Promise<Finish | string>);

export type Scenario = {
  /** By step id: one answer for all times, or one for each time in order. */
  readonly steps: Record<string, Answer | readonly Answer[]>;
  /** Any other message to an agent; `undefined` when it was not expected. */
  readonly other?: (turn: Turn) => Promise<string | undefined>;
  /** The server offers the `workflow` tool to nobody. */
  readonly noWorkflowTool?: boolean;
};

export type Reply = { choices?: string[]; text?: string };

function git(cwd: string, ...args: string[]): void {
  execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@localhost", ...args],
    { cwd, stdio: "pipe" },
  );
}

/** As test/team-sandbox.ts: no memory, PDFs or agent.ts (it imports src/). */
function sandbox(): string {
  const root = mkdtempSync(join(tmpdir(), "shape-run-"));
  const filter = (src: string) =>
    !src.split(sep).includes("memory") &&
    !src.endsWith(".pdf") &&
    basename(src) !== "agent.ts";
  for (const dir of ["agents", "shared/skills", "teams", "rules"]) {
    cpSync(join(DEFINITIONS, dir), join(root, dir), {
      recursive: true,
      filter,
    });
  }
  mkdirSync(join(root, "config"), { recursive: true });
  cpSync(
    join(DEFINITIONS, "config/models.json"),
    join(root, "config", "models.json"),
  );
  writeFileSync(join(root, ".gitignore"), "data/\n");
  git(root, "init", "-q");
  git(root, "add", ".");
  git(root, "commit", "-q", "-m", "sandbox");
  // `researcher` and `advocate` work in `data/sandbox`, a repo of its own.
  const scratch = join(root, "data", "sandbox");
  mkdirSync(scratch, { recursive: true });
  git(scratch, "init", "-q");
  git(scratch, "commit", "-q", "--allow-empty", "-m", "sandbox");
  return root;
}

/** A value of each declared type, where a scenario gives none. */
const BLANK: Record<string, unknown> = {
  text: "x",
  number: 1,
  boolean: true,
  list: [],
  json: {},
};

function outputsOf(prompt: string): Record<string, unknown> {
  const end = prompt.slice(prompt.lastIndexOf("## How to end"));
  return Object.fromEntries(
    [...end.matchAll(/^- `([^`]+)` \((\w+)\)$/gm)].map((m) => [
      m[1] as string,
      BLANK[m[2] as string],
    ]),
  );
}

// A node's brief, an owner's step, and the reminder to end a step.
const STEP =
  /(?:step of this workflow:|has a step for you:|Your turn ended, but step) `([^`]+)`/;

export type StartArgs = {
  shape: string;
  parameters?: Record<string, unknown>;
  budget_usd?: number;
};

export type ShapeStack = Awaited<ReturnType<typeof shapeStack>>;

export async function shapeStack(scenario: Scenario) {
  const { startStack } = await import("../../../../src/main/stack.ts");
  const root = sandbox();
  const file = join(root, "data", "agents.db");
  let store = new SqliteDatabase(file);
  const external = addExternal(store.externals, "term").token;
  const calls: ToolCall[] = [];
  /** Messages no script knew, and denied or refused calls of a step. */
  const unexpected: string[] = [];
  const seen: { agent: string; prompt: string }[] = [];
  const reports: string[] = [];
  const times = new Map<string, number>();
  let started: StartArgs | undefined;
  let ownerTask = "";

  const model: Model = async (turn) => {
    const { agent, prompt } = turn;
    seen.push({ agent, prompt });
    const step = STEP.exec(prompt)?.[1];
    if (step !== undefined && prompt.includes("## How to end")) {
      return doStep(turn, step);
    }
    if (prompt.includes("START-RUN") && started) {
      const result = await turn.tool("workflow", {
        action: "start",
        ...started,
      });
      started = undefined;
      if (result.startsWith("error") || result.startsWith("denied")) {
        unexpected.push(`start: ${result}`);
      }
      return result;
    }
    if (/ is over, as `/.test(prompt)) {
      reports.push(prompt);
      return "The run is over.";
    }
    const answer = await scenario.other?.(turn);
    if (answer !== undefined) return answer;
    unexpected.push(`${agent} got: ${prompt.slice(0, 900)}`);
    return "I do not know this message.";
  };

  async function doStep(turn: Turn, step: string): Promise<string> {
    const time = times.get(step) ?? 0;
    times.set(step, time + 1);
    const given = scenario.steps[step];
    const answer = Array.isArray(given) ? given[time] : (given as Answer);
    if (!answer) {
      unexpected.push(`no answer for step ${step}, time ${time + 1}`);
      return "No script.";
    }
    const number = /## Item (\d+) of \d+/.exec(turn.prompt)?.[1];
    const item = number === undefined ? undefined : Number(number);
    const finish =
      typeof answer === "function"
        ? await answer({ ...turn, step, time, ...(item && { item }) })
        : answer;
    if (typeof finish === "string") return finish;
    const result = await turn.tool("finish_node", {
      outcome: finish.outcome,
      outputs: { ...outputsOf(turn.prompt), ...finish.outputs },
      // A step of the owner names its item.
      ...(turn.prompt.includes("give `item: ") && { item }),
    });
    if (!result.includes("End your turn")) {
      unexpected.push(`${turn.agent} finish_node of ${step}: ${result}`);
    }
    return "Done.";
  }

  const boot = (): Promise<Stack> =>
    startStack({
      store,
      agentsDir: join(root, "agents"),
      port: 0,
      noAuth: true,
      query: scriptedQuery(model, calls),
      // Without the option everybody it is for has it; `[]` is nobody.
      ...(scenario.noWorkflowTool && { workflowTool: [] }),
      warn: () => {},
    });
  let stack = await boot();
  let open = true;
  const close = async () => {
    if (!open) return;
    open = false;
    await stack.close();
    store.close();
  };
  onTestFinished(async () => {
    await close();
    rmSync(root, { recursive: true, force: true });
  });

  const url = (path: string) => `http://127.0.0.1:${stack.port}${path}`;

  async function post(path: string, body: unknown): Promise<void> {
    const res = await fetch(url(path), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${stack.token}`,
        connection: "close",
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  }

  /** A call of the outside session `external:term`, such as `reply_task`. */
  const outside = (name: string, args: Record<string, unknown>) =>
    callMcp(
      url("/mcp/external"),
      { authorization: `Bearer ${external}` },
      name,
      args,
    );

  /** Reads the file as another process would. */
  function sql<Row>(query: string, ...args: unknown[]): Row[] {
    const db = new Database(file, { readonly: true });
    try {
      return db.prepare(query).all(...args) as Row[];
    } finally {
      db.close();
    }
  }

  /** The owner's task and its first message, which has it start the shape. */
  function start(
    owner: string,
    args: StartArgs,
    by: "human" | "external:term" = "human",
  ): string {
    started = args;
    ownerTask = seedTask(store.tasks, {
      agent: owner,
      requestedBy: by,
      input: "START-RUN",
    }).id;
    enqueue(store, {
      thread: `task:${ownerTask}`,
      from: by,
      to: owner,
      kind: "task",
      body: "START-RUN",
      hops: 0,
    });
    return ownerTask;
  }

  /** Every run of the owner's task, nested ones too, in the order made. */
  const runs = () =>
    sql<{ id: string }>(
      "SELECT id FROM workflow_runs WHERE owner_task = ? ORDER BY rowid",
      ownerTask,
    ).map(({ id }) => {
      const found = store.workflowRuns.get(id);
      if (!found) throw new Error(`no run ${id}`);
      return found;
    });
  /** The run the owner started, not a nested one. */
  const run = () => runs().find((r) => !r.parent);

  function dump(): string {
    return JSON.stringify(
      {
        unexpected,
        runs: runs().map((r) => ({
          id: r.id,
          status: r.status,
          attempts: store.workflowRuns
            .attempts(r.id)
            .map((a) => `${a.node} ${a.outcome ?? ""}`),
        })),
        tasks: tasks(),
        calls: calls.slice(-6),
        last: seen.slice(-2).map((s) => [s.agent, s.prompt.slice(0, 1200)]),
      },
      null,
      1,
    );
  }

  const tasks = () =>
    sql<{ id: string; agent: string; state: string }>(
      "SELECT id, agent, state FROM tasks ORDER BY rowid",
    );

  /**
   * Runs the dispatcher until `done`, the human answering with `replies` in
   * order. Fails at once on a message no script knew.
   */
  async function drive(
    opts: {
      done?: () => boolean;
      replies?: Reply[];
      /** What `external:term` replies when the owner's task asks it. */
      caller?: string[];
      /** No new turn starts while this is true. */
      hold?: () => boolean;
      waitMs?: number;
    } = {},
  ): Promise<string[]> {
    const done =
      opts.done ?? (() => store.tasks.get(ownerTask)?.state === "completed");
    const replies = [...(opts.replies ?? [])];
    const caller = [...(opts.caller ?? [])];
    const questions: string[] = [];
    // Below the tests' timeout of five minutes, so that a stuck run shows where
    // it stands. Long, as a busy machine makes a run ten times slower.
    const deadline = Date.now() + (opts.waitMs ?? 240_000);
    while (Date.now() < deadline) {
      // Turns side by side, as the server runs them.
      await stack.dispatcher.runUntilIdle({
        parallel: 4,
        pollMs: 20,
        ...(opts.hold && { hold: opts.hold }),
      });
      if (unexpected.length > 0) break;
      if (done()) return questions;
      const asked = sql<{ id: string; text: string }>(
        "SELECT id, question AS text FROM questions WHERE status = 'pending'",
      )[0];
      const reply = asked ? replies.shift() : undefined;
      if (asked && reply) {
        questions.push(asked.text);
        await post(`/api/questions/${asked.id}`, reply);
        continue;
      }
      if (store.tasks.get(ownerTask)?.state === "input-required") {
        const message = caller.shift();
        if (message !== undefined) {
          questions.push("caller");
          const out = await outside("reply_task", {
            task_id: ownerTask,
            message,
          });
          if (out.startsWith("error")) unexpected.push(`reply_task: ${out}`);
          continue;
        }
      }
      await sleep(30);
    }
    throw new Error(`the stack did not get there:\n${dump()}`);
  }

  const attempts = (id: string) =>
    store.workflowRuns.attempts(id).map((a) => `${a.node} ${a.outcome ?? "-"}`);

  /**
   * The check of the whole, at the end of a test: the result, each step's
   * executions in order, the report the owner got, and that nothing is left
   * open.
   */
  function whole(want: {
    result: string;
    status?: string;
    steps: string[];
    report?: string[];
    /** Tasks that did not complete, as `agent state`. */
    notCompleted?: string[];
    ownerState?: string;
  }): void {
    const top = run();
    if (!top) throw new Error("no run");
    expect(unexpected).toEqual([]);
    expect([top.status, top.result]).toEqual([
      want.status ?? "ended",
      want.result,
    ]);
    expect(attempts(top.id)).toEqual(want.steps);
    expect(reports).toHaveLength(1);
    for (const part of [
      `is over, as \`${want.result}\``,
      ...(want.report ?? []),
    ]) {
      expect(reports[0]).toContain(part);
    }
    expect(
      tasks()
        .filter((t) => t.state !== "completed" && t.id !== ownerTask)
        .map((t) => `${t.agent} ${t.state}`),
    ).toEqual(want.notCompleted ?? []);
    expect(store.tasks.get(ownerTask)?.state).toBe(
      want.ownerState ?? "completed",
    );
    expect(
      sql("SELECT question FROM questions WHERE status = 'pending'"),
    ).toEqual([]);
    expect(
      sql("SELECT action FROM approvals WHERE status = 'pending'"),
    ).toEqual([]);
    expect(
      runs().filter((r) => r.status !== "ended" && r.status !== "canceled"),
    ).toEqual([]);
  }

  return {
    attempts,
    whole,
    root,
    get store() {
      return store;
    },
    calls,
    seen,
    reports,
    unexpected,
    start,
    /** Follows a task that the server made, in place of one started here. */
    follow: (taskId: string) => {
      ownerTask = taskId;
    },
    drive,
    /** Fires the due schedules, as the server's poll does. */
    fireSchedules: (now: Date) => stack.fireSchedules(now),
    runs,
    run,
    sql,
    tasks,
    dump,
    post,
    outside,
    /** Closes the stack and the database, and opens both again. */
    async restart(between?: () => void | Promise<void>): Promise<void> {
      await close();
      await between?.();
      store = new SqliteDatabase(file);
      stack = await boot();
      open = true;
    },
    ownerTask: () => ownerTask,
  };
}
