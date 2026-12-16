// Ending a task or thread dismisses what waits on the human (ADR 0093).
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cancel } from "../src/adapters/cli/commands.ts";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { EventBus } from "../src/adapters/memory/event-bus.ts";
import { openDatabase } from "../src/adapters/sqlite/schema.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { decideApproval } from "../src/core/app/approvals.ts";
import { cancelThread } from "../src/core/app/cancel.ts";
import { dismissStale } from "../src/core/app/dismiss.ts";
import { cancelTask } from "../src/core/app/task-service.ts";
import { settleAfterFailure } from "../src/core/app/tasks.ts";
import type { LiveEvent } from "../src/core/domain/events.ts";
import { answerQuestion } from "../src/features/questions/app/answer.ts";
import { systemClock } from "./clock.ts";
import { Harness } from "./harness.ts";
import { hostPorts } from "./ports.ts";
import { prolog } from "./prolog.ts";
import { pendingApproval, pendingQuestion, waitingTask } from "./waits.ts";

let h: Harness;
let bus: EventBus;
let events: LiveEvent[];
beforeEach(() => {
  h = new Harness();
  bus = new EventBus();
  events = [];
  bus.subscribe((e) => events.push(e));
});
afterEach(() => h.cleanup());

const approval = (id: string) => h.store.approvals.get(id);
const types = () => events.map((e) => e.type);

/** external:term → t_a → t_b → t_c. */
function tree() {
  waitingTask(h.store, "t_a", "external:term");
  waitingTask(h.store, "t_b", "agent-t_a", "t_a");
  waitingTask(h.store, "t_c", "agent-t_b", "t_b");
}

describe("dismissal on cancel", () => {
  it("cancel_task dismisses approvals and questions and wakes nobody", async () => {
    tree();
    const a = pendingApproval(h.store, "task:t_a");
    const q = pendingQuestion(h.store, "task:t_a");
    const agentsDir = join(h.root, "agents");
    h.setup({ planner: [] });
    await cancelTask(
      {
        ids: systemIds,
        clock: systemClock,
        store: h.store,
        definitions: fsDefinitions(agentsDir),
        workspace: hostPorts.workspace,
        events: bus,
        ...prolog(agentsDir),
      },
      "external:term",
      "t_a",
    );
    expect(approval(a.id)).toMatchObject({
      status: "rejected",
      decidedBy: "cancel",
      reason: "dismissed: canceled by external:term",
    });
    expect(h.store.questions.get(q.id)).toMatchObject({
      status: "answered",
      answeredBy: "cancel",
    });
    expect(h.store.questions.get(q.id)?.answer).toBeUndefined();
    expect(h.store.threadMessages("task:t_a")).toEqual([]);
    expect(types()).toContain("approval_decided");
    expect(types()).toContain("question_answered");
    expect(types()).not.toContain("thread_cancelled");
  });

  it("reaches subtasks of subtasks", () => {
    tree();
    const a = pendingApproval(h.store, "task:t_c");
    cancelThread({ store: h.store, events: bus }, "task:t_a");
    expect(approval(a.id)?.status).toBe("rejected");
  });

  it("the human's cancel dismisses the task and below, and counts them", () => {
    tree();
    const top = pendingApproval(h.store, "task:t_a", "one");
    const deep = pendingApproval(h.store, "task:t_c", "two");
    const res = cancelThread({ store: h.store, events: bus }, "task:t_a");
    expect(res.dismissed).toBe(2);
    expect(approval(top.id)?.decidedBy).toBe("cancel");
    expect(approval(deep.id)?.decidedBy).toBe("cancel");
    expect(types().filter((t) => t === "approval_decided")).toHaveLength(2);
  });

  it("dismisses in a thread that is not a task's; the CLI says so", () => {
    const a = pendingApproval(h.store, "chat-1");
    const lines: string[] = [];
    const ctx = {
      store: h.store,
      agentsDir: join(h.root, "agents"),
      definitions: fsDefinitions(join(h.root, "agents")),
      out: (l: string) => lines.push(l),
    };
    cancel(ctx, "chat-1");
    expect(approval(a.id)?.status).toBe("rejected");
    expect(lines[0]).toBe(
      "cancelled 0 message(s) and dismissed 1 approval(s) or question(s) in thread chat-1",
    );
    cancel(ctx, "chat-1");
    expect(lines[1]).toBe("nothing to cancel in thread chat-1");
  });

  it("voids an approved, unused grant and keeps who approved it", () => {
    tree();
    const a = pendingApproval(h.store, "task:t_b");
    h.store.approvals.decide(a.id, true);
    cancelThread({ store: h.store }, "task:t_a");
    expect(approval(a.id)).toMatchObject({
      status: "rejected",
      decidedBy: "human",
      reason: "dismissed after approval: canceled with task t_a",
    });
    expect(h.store.approvals.grantFor(a.agent, a.key)).toBeNull();
  });

  it("a failed task dismisses its own and its subtasks' waits", () => {
    tree();
    const own = pendingApproval(h.store, "task:t_a", "one");
    const deep = pendingApproval(h.store, "task:t_b", "two");
    const m = h.store.enqueue({
      thread: "task:t_a",
      from: "external:term",
      to: "agent-t_a",
      kind: "task",
      body: "work",
      hops: 0,
    });
    h.store.fail(m.id, "boom");
    settleAfterFailure(h.store, m, "failed", "boom", bus);
    expect(approval(own.id)?.reason).toBe("dismissed: boom");
    expect(approval(deep.id)?.status).toBe("rejected");
    expect(types().filter((t) => t === "approval_decided")).toHaveLength(2);
  });
});

describe("stale waits of ended tasks", () => {
  function ended() {
    waitingTask(h.store, "t_old", "human");
    h.store.tasks.setState("t_old", "canceled");
  }

  it("refuses to decide or answer them, and dismisses them", () => {
    ended();
    const a = pendingApproval(h.store, "task:t_old");
    const q = pendingQuestion(h.store, "task:t_old");
    expect(() => decideApproval({ store: h.store }, a.id, true)).toThrow(
      `approval ${a.id} belongs to an ended task (task t_old is canceled); dismissed`,
    );
    expect(approval(a.id)).toMatchObject({
      status: "rejected",
      decidedBy: "cancel",
    });
    expect(() =>
      answerQuestion({ store: h.store }, q.id, { text: "x" }),
    ).toThrow(/ended task|already answered/);
    expect(h.store.questions.get(q.id)?.answeredBy).toBe("cancel");
    expect(h.store.threadMessages("task:t_old")).toEqual([]);
  });

  it("the routes answer 409 and emit the dismissal", async () => {
    ended();
    const a = pendingApproval(h.store, "task:t_old");
    h.setup({ planner: [] });
    const agentsDir = join(h.root, "agents");
    const app = createApp({
      ids: systemIds,
      clock: systemClock,
      store: h.store,
      agentsDir,
      token: "page-token",
      port: 7777,
      events: bus,
      ...prolog(agentsDir),
    });
    const post = (path: string, body: unknown) =>
      app.request(`http://127.0.0.1:7777${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer page-token",
        },
        body: JSON.stringify(body),
      });
    expect(
      (await post(`/api/approvals/${a.id}`, { approve: true })).status,
    ).toBe(409);
    expect(types()).toContain("approval_decided");
    const q = pendingQuestion(h.store, "task:t_old");
    expect((await post(`/api/questions/${q.id}`, { text: "x" })).status).toBe(
      409,
    );
    expect(types()).toContain("question_answered");
  });

  it("dismissStale sweeps ended tasks only", () => {
    ended();
    waitingTask(h.store, "t_live", "human");
    const old = pendingApproval(h.store, "task:t_old", "one");
    const granted = pendingApproval(h.store, "task:t_old", "two");
    h.store.approvals.decide(granted.id, true);
    const live = pendingApproval(h.store, "task:t_live", "three");
    pendingQuestion(h.store, "task:t_old");
    const swept = dismissStale(h.store);
    expect(swept.approvals.map((a) => a.id).sort()).toEqual(
      [old.id, granted.id].sort(),
    );
    expect(swept.questions).toHaveLength(1);
    expect(approval(live.id)?.status).toBe("pending");
    expect(dismissStale(h.store).approvals).toEqual([]);
  });
});

describe("schema v12", () => {
  it("adds the columns to a v11 database", () => {
    const path = join(h.root, "old.db");
    openDatabase(path).close();
    const db = new Database(path);
    db.exec("ALTER TABLE approvals DROP COLUMN decided_by");
    db.exec("ALTER TABLE questions DROP COLUMN answered_by");
    db.exec("ALTER TABLE externals DROP COLUMN can_approve");
    db.exec("ALTER TABLE externals DROP COLUMN trust_answers");
    db.exec(
      "INSERT INTO externals (name, token_hash, created_at) VALUES ('old', 'x', 'now')",
    );
    db.exec(
      `INSERT INTO approvals (id, agent, thread, message_id, action, args_json, key, rule, status, created_at)
       VALUES ('a1', 'w', 't', 'm', 'tool:Bash', '{}', 'k', 'r', 'used', 'now')`,
    );
    db.pragma("user_version = 11");
    db.close();
    const store = new SqliteStore(path);
    expect(store.externals.get("old")?.canApprove).toBe(false);
    expect(store.externals.get("old")?.trustsAnswers).toBe(false);
    expect(store.approvals.get("a1")?.decidedBy).toBe("human");
    store.close();
  });
});
