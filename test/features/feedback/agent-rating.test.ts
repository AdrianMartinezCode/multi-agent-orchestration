// An agent rates a finished subtask with give_feedback (ADR 0173 §7, deferred
// in ADR 0126). A builder on a scripted model calls it through the real gate
// and chain over a temp database; the rating is stored as source agent, status
// noted, and never starts a triage task. Migration v24 lets the table hold it.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FsAgentFolderReader as Agent } from "../../../src/adapters/out/definitions/fs-agent-folder.reader.ts";
import { FakeModel } from "../../../src/adapters/out/fake/fake-model.ts";
import { SqliteDatabase } from "../../../src/adapters/out/sqlite/sqlite-database.ts";
import { GIVE_FEEDBACK } from "../../../src/features/feedback/adapters/in/turn/rate-task.tool.ts";
import {
  FEEDBACK_MIGRATION,
  FEEDBACK_MIGRATION_V25,
} from "../../../src/features/feedback/adapters/out/sqlite/migration.ts";
import {
  dispatcherProcess,
  nativeRunnerModule,
} from "../../../src/main/engine.module.ts";
import { systemClock } from "../../clock.ts";
import { AGENTS } from "../../definitions.ts";
import { hostPorts } from "../../ports.ts";
import { prolog } from "../../prolog.ts";
import { fsProject, projectDeps } from "../../support/agents.ts";
import { enqueue } from "../../support/messages.ts";
import { moveTask, seedTask } from "../../support/seed-task.ts";
import { approvalApi, taskApi, taskPorts } from "../../support/tasks.ts";
import { withToolCalls } from "../../support/tool-calls.ts";

const { toolCall, text } = FakeModel;

let dir: string;
let store: SqliteDatabase;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "agent-rating-"));
  store = new SqliteDatabase(join(dir, "agents.db"));
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

/** A task of `agent` asked by `by`, in `state`. */
function task(
  id: string,
  agent: string,
  by: string,
  state: "working" | "completed",
  parent?: string,
) {
  seedTask(store.tasks, {
    id,
    agent,
    requestedBy: by,
    input: "Add slugify",
    ...(parent !== undefined && { parentTaskId: parent }),
  });
  moveTask(store.tasks, id, "working");
  if (state === "completed") moveTask(store.tasks, id, state);
}

/** One script step per model request, in order; text once it is spent. */
function setup(agentId: string, script: ReturnType<typeof toolCall>[]) {
  const fake = new FakeModel((_req, call) => [script[call] ?? text("done")]);
  const gate = prolog(AGENTS, {
    granted: (agent, key) => store.approvals.grantFor(agent, key) !== null,
  }).gate;
  const { native } = nativeRunnerModule(
    withToolCalls({
      clock: systemClock,
      store,
      gate,
      models: { get: () => fake },
      ...hostPorts,
      approvals: approvalApi({ store }),
      tasks: taskApi({
        store,
        gate,
        project: fsProject(AGENTS),
        clock: systemClock,
        ...hostPorts,
      }),
      ...projectDeps(fsProject(AGENTS)),
    }),
  );
  const agent = new Agent({
    dir: join(AGENTS, agentId),
    memoryRoot: join(dir, "memory"),
  });
  const runner = dispatcherProcess({
    clock: systemClock,
    store,
    tasks: taskPorts(store),
    agents: (id) => (id === agentId ? agent : undefined),
    // The real agents run on claude-sdk; the dry run answers for it.
    runners: { "claude-sdk": native },
    gate,
  });
  return { runner, fake };
}

const tell = (thread: string, to: string) =>
  enqueue(store, {
    thread,
    from: "human",
    to,
    kind: "tell",
    body: "Go on.",
    hops: 0,
  });

/** The tool results the model was given, in call order. */
const resultsOf = (fake: FakeModel) =>
  (fake.requests.at(-1)?.messages ?? [])
    .filter((m) => m.role === "tool")
    .map((m) => m.content as string);

const decisions = () =>
  store.logReader
    .read()
    .flatMap((r) =>
      r.type === "audit" && r.entry.action === "rate_task"
        ? [r.entry.decision]
        : [],
    );

describe("an agent rates a subtask with give_feedback", () => {
  it("stores a final subtask's rating as source agent, status noted, with no triage task", async () => {
    task("t_p", "builder", "human", "working");
    task("t_c", "writer", "builder", "completed", "t_p");
    const { runner, fake } = setup("builder", [
      toolCall("give_feedback", {
        task_id: "t_c",
        rating: "bad",
        categories: ["wrong"],
        comment: "It skipped the tests",
      }),
    ]);
    tell("task:t_p", "builder");
    await runner.runOnce();

    expect(decisions()).toEqual(["allow"]);
    const f = store.feedback.of("t_c", "builder");
    expect(f).toMatchObject({
      taskId: "t_c",
      agent: "writer",
      givenBy: "builder",
      source: "agent",
      rating: "bad",
      status: "noted",
      comment: "It skipped the tests",
    });
    expect(f?.triageTaskId).toBeUndefined();
    // Nothing was created to triage it.
    expect(store.tasks.get("t_c")).not.toBeNull();
    expect(store.tasks.list({}).every((t) => t.agent !== "curator")).toBe(true);
    expect(resultsOf(fake)[0]).toContain(f?.id as string);
  });

  it("refuses a task that is not a final subtask of the caller's task", async () => {
    task("t_p", "builder", "human", "working");
    task("t_other", "writer", "human", "completed");
    task("t_open", "writer", "builder", "working", "t_p");
    task("t_mid", "writer", "builder", "completed", "t_p");
    task("t_deep", "writer", "writer", "completed", "t_mid");
    const { runner, fake } = setup("builder", [
      toolCall("give_feedback", { task_id: "t_other", rating: "good" }),
      toolCall("give_feedback", { task_id: "t_open", rating: "good" }),
      toolCall("give_feedback", { task_id: "t_deep", rating: "good" }),
      toolCall("give_feedback", { task_id: "t_p", rating: "good" }),
    ]);
    tell("task:t_p", "builder");
    await runner.runOnce();

    expect(store.feedback.list({})).toEqual([]);
    const results = resultsOf(fake);
    expect(results).toHaveLength(4);
    for (const r of results) expect(r).toMatch(/^error:/);
    expect(results[0]).toMatch(/not a subtask of your task t_p/);
    expect(results[1]).toMatch(/give feedback once it has ended/);
  });

  it("refuses a rating from inside an eval trial tree", async () => {
    task("t_p", "builder", "evals:r1", "working");
    task("t_c", "reviewer", "builder", "completed", "t_p");
    const { runner, fake } = setup("builder", [
      toolCall("give_feedback", { task_id: "t_c", rating: "good" }),
    ]);
    tell("task:t_p", "builder");
    await runner.runOnce();

    expect(store.feedback.list({})).toEqual([]);
    expect(resultsOf(fake)[0]).toMatch(/^error:.*eval/);
  });

  it("is not offered to an agent with judges_evals, and is to the rest", () => {
    const spec = (id: string, judgesEvals?: boolean) =>
      ({ id, ...(judgesEvals && { judgesEvals }) }) as never;
    expect(GIVE_FEEDBACK.offered?.(spec("eval-judge", true))).toBe(false);
    expect(GIVE_FEEDBACK.offered?.(spec("builder"))).toBe(true);
  });
});

describe("feedback migration v25", () => {
  it("is version 25", () => {
    expect(FEEDBACK_MIGRATION_V25.version).toBe(25);
  });

  it("keeps the rows of a v17 table and then accepts source agent", () => {
    const db = new Database(":memory:");
    FEEDBACK_MIGRATION.up(db);
    db.prepare(
      `INSERT INTO feedback (id, task_id, agent, given_by, source, rating, categories_json,
         status, actions_json, created_at, updated_at)
       VALUES ('fb_1', 't_1', 'writer', 'human', 'user', 'good', '[]', 'noted', '[]', 'a', 'b'),
              ('fb_2', 't_2', 'writer', 'external:t', 'model', 'bad', '["wrong"]', 'new', '[]', 'a', 'b')`,
    ).run();
    expect(() =>
      db
        .prepare(
          `INSERT INTO feedback (id, task_id, agent, given_by, source, rating, categories_json,
             status, actions_json, created_at, updated_at)
           VALUES ('fb_3', 't_3', 'writer', 'builder', 'agent', 'good', '[]', 'noted', '[]', 'a', 'b')`,
        )
        .run(),
    ).toThrow(/CHECK/);

    FEEDBACK_MIGRATION_V25.up(db);
    expect(() => FEEDBACK_MIGRATION_V25.up(db)).not.toThrow();

    const rows = db.prepare("SELECT * FROM feedback ORDER BY id").all() as {
      id: string;
      source: string;
      categories_json: string;
    }[];
    expect(rows.map((r) => [r.id, r.source])).toEqual([
      ["fb_1", "user"],
      ["fb_2", "model"],
    ]);
    expect(rows[1]?.categories_json).toBe('["wrong"]');
    db.prepare(
      `INSERT INTO feedback (id, task_id, agent, given_by, source, rating, categories_json,
         status, actions_json, created_at, updated_at)
       VALUES ('fb_3', 't_3', 'writer', 'builder', 'agent', 'good', '[]', 'noted', '[]', 'a', 'b')`,
    ).run();
    // The unique key and the indexes survive the rebuild.
    expect(() =>
      db
        .prepare(
          `INSERT INTO feedback (id, task_id, agent, given_by, source, rating, categories_json,
             status, actions_json, created_at, updated_at)
           VALUES ('fb_4', 't_3', 'writer', 'builder', 'agent', 'good', '[]', 'noted', '[]', 'a', 'b')`,
        )
        .run(),
    ).toThrow(/UNIQUE/);
    const indexes = (
      db.pragma("index_list(feedback)") as { name: string }[]
    ).map((i) => i.name);
    expect(indexes).toContain("feedback_agent");
    expect(indexes).toContain("feedback_triage");
  });
});
