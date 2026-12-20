// An agent rates a finished subtask with give_feedback (ADR 0169 §7, deferred
// in ADR 0126). A builder on a scripted model calls it through the real gate
// and chain over a temp database; the rating is stored as source agent, status
// noted, and never starts a triage task. Migration v24 lets the table hold it.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FsAgent as Agent } from "../../../src/adapters/definitions/agents.ts";
import { fsDefinitions } from "../../../src/adapters/definitions/definitions.ts";
import { FakeModel } from "../../../src/adapters/fake/fake-model.ts";
import { SqliteStore } from "../../../src/adapters/sqlite/sqlite-store.ts";
import { Dispatcher } from "../../../src/core/app/dispatcher.ts";
import { NativeRunner } from "../../../src/core/app/loop.ts";
import {
  FEEDBACK_MIGRATION,
  FEEDBACK_MIGRATION_V24,
} from "../../../src/features/feedback/adapters/migration.ts";
import { GIVE_FEEDBACK } from "../../../src/features/feedback/app/agent-tool.ts";
import { systemClock } from "../../clock.ts";
import { hostPorts } from "../../ports.ts";
import { prolog } from "../../prolog.ts";

const { toolCall, text } = FakeModel;
const ROOT = join(import.meta.dirname, "..", "..", "..");
const AGENTS = join(ROOT, "agents");

let dir: string;
let store: SqliteStore;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "agent-rating-"));
  store = new SqliteStore(join(dir, "agents.db"));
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
  store.tasks.create({
    id,
    agent,
    requestedBy: by,
    input: "Add slugify",
    ...(parent !== undefined && { parentTaskId: parent }),
  });
  store.tasks.setState(id, "working");
  if (state === "completed") store.tasks.setState(id, state);
}

/** One script step per model request, in order; text once it is spent. */
function setup(agentId: string, script: ReturnType<typeof toolCall>[]) {
  const fake = new FakeModel((_req, call) => [script[call] ?? text("done")]);
  const gate = prolog(AGENTS, {
    granted: (agent, key) => store.approvals.grantFor(agent, key) !== null,
  }).gate;
  const native = new NativeRunner({
    clock: systemClock,
    store,
    gate,
    models: () => fake,
    ...hostPorts,
    definitions: fsDefinitions(AGENTS),
  });
  const agent = new Agent({
    dir: join(AGENTS, agentId),
    memoryRoot: join(dir, "memory"),
  });
  const runner = new Dispatcher({
    clock: systemClock,
    store,
    agents: (id) => (id === agentId ? agent : undefined),
    // The real agents run on claude-sdk; the dry run answers for it.
    runners: { "claude-sdk": native },
    gate,
  });
  return { runner, fake };
}

const tell = (thread: string, to: string) =>
  store.enqueue({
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
  store
    .log()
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

describe("feedback migration v24", () => {
  it("is version 24", () => {
    expect(FEEDBACK_MIGRATION_V24.version).toBe(24);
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

    FEEDBACK_MIGRATION_V24.up(db);
    expect(() => FEEDBACK_MIGRATION_V24.up(db)).not.toThrow();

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
