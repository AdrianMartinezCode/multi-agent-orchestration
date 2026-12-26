import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import type { Envelope } from "../src/core/domain/types.ts";

let dir: string;
let path: string;
let store: SqliteStore;

const tell = (
  to: string,
  body: string,
  extra: Partial<Envelope> = {},
): Omit<Envelope, "id" | "createdAt"> => ({
  thread: "t1",
  from: "human",
  to,
  kind: "tell",
  body,
  hops: 0,
  ...extra,
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "store-test-"));
  path = join(dir, "nested", "agents.db");
  store = new SqliteStore(path);
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("SqliteStore", () => {
  it("enqueue → claim → complete, then nothing left", () => {
    const sent = store.enqueue(tell("planner", "hello"));
    expect(sent.id).toBeTruthy();
    expect(store.get(sent.id)?.status).toBe("queued");

    const claimed = store.claimNext();
    expect(claimed).toEqual(sent);
    expect(store.get(sent.id)).toMatchObject({
      status: "claimed",
      attempts: 1,
    });

    store.complete(sent.id);
    expect(store.get(sent.id)?.status).toBe("done");
    expect(store.claimNext()).toBeNull();
  });

  it("keeps optional replyTo through the round trip", () => {
    const sent = store.enqueue(tell("planner", "re", { replyTo: "m0" }));
    expect(store.claimNext()?.replyTo).toBe("m0");
    const plain = store.enqueue(tell("planner", "plain"));
    expect(store.get(plain.id)).not.toHaveProperty("replyTo");
    expect(sent.replyTo).toBe("m0");
  });

  it("claims FIFO per receiver and ignores other agents", () => {
    const w1 = store.enqueue(tell("writer", "w1"));
    const p1 = store.enqueue(tell("planner", "p1"));
    const w2 = store.enqueue(tell("writer", "w2"));

    expect(store.claimNext("planner")?.id).toBe(p1.id);
    expect(store.claimNext("planner")).toBeNull();
    expect(store.claimNext("writer")?.id).toBe(w1.id);
    store.complete(w1.id);
    expect(store.claimNext("writer")?.id).toBe(w2.id);
  });

  describe("instances (ADR 0049)", () => {
    const to = (agent: string, thread: string) =>
      store.enqueue({ ...tell(agent, thread), thread });
    const inst = { instantiated: ["researcher"] };

    it("never claims a second message for a busy static agent, in any thread", () => {
      const a = to("writer", "t1");
      to("writer", "t2");
      const p = to("planner", "t3");
      expect(store.claimNext(null, inst)?.id).toBe(a.id);
      expect(store.claimNext(null, inst)?.id).toBe(p.id); // skips writer's t2
      expect(store.claimNext(null, inst)).toBeNull();
      store.complete(a.id);
      expect(store.claimNext(null, inst)?.thread).toBe("t2");
    });

    it("claims an instantiated agent's messages in other threads, not in the same one", () => {
      const r1 = to("researcher", "t1");
      to("researcher", "t1");
      const r3 = to("researcher", "t2");
      expect(store.claimNext(null, inst)?.id).toBe(r1.id);
      expect(store.claimNext(null, inst)?.id).toBe(r3.id);
      expect(store.claimNext(null, inst)).toBeNull(); // t1's second waits
      store.complete(r1.id);
      expect(store.claimNext(null, inst)?.thread).toBe("t1");
    });

    it("treats an agent not listed as static", () => {
      to("researcher", "t1");
      to("researcher", "t2");
      expect(store.claimNext()).not.toBeNull();
      expect(store.claimNext()).toBeNull();
    });
  });

  it("never hands the same message to two claims", () => {
    store.enqueue(tell("planner", "once"));
    expect(store.claimNext()).not.toBeNull();
    expect(store.claimNext()).toBeNull();
  });

  it("redelivers a claimed message after a restart", () => {
    const sent = store.enqueue(tell("planner", "survive"));
    store.claimNext();
    store.close(); // crash: never completed

    store = new SqliteStore(path);
    expect(store.claimNext()).toBeNull(); // still claimed until recovery
    expect(store.recover()).toBe(1);

    expect(store.claimNext()?.id).toBe(sent.id);
    expect(store.get(sent.id)?.attempts).toBe(2);
  });

  it("keeps queued messages across a restart", () => {
    const sent = store.enqueue(tell("planner", "durable"));
    store.close();
    store = new SqliteStore(path);
    expect(store.claimNext()?.id).toBe(sent.id);
  });

  it("release puts the message back with its error", () => {
    const sent = store.enqueue(tell("planner", "retry me"));
    store.claimNext();
    store.release(sent.id, "model timeout");
    expect(store.get(sent.id)).toMatchObject({
      status: "queued",
      lastError: "model timeout",
    });
    expect(store.claimNext()?.id).toBe(sent.id);
  });

  it("keeps the reason of every released attempt, across a restart", () => {
    const sent = store.enqueue(tell("planner", "retry me"));
    expect(store.get(sent.id)).not.toHaveProperty("attemptErrors");
    store.claimNext();
    store.release(sent.id, "API overloaded (529)");
    store.claimNext();
    store.release(sent.id, "rate limited (429)");
    store.close();
    store = new SqliteStore(path);
    expect(store.get(sent.id)?.attemptErrors).toEqual([
      "API overloaded (529)",
      "rate limited (429)",
    ]);
    expect(store.log({ thread: "t1" })[0]).toMatchObject({
      message: {
        attemptErrors: ["API overloaded (529)", "rate limited (429)"],
      },
    });
  });

  it("adds attempt_errors to an older messages table", async () => {
    const { default: Database } = await import("better-sqlite3");
    const old = join(dir, "v13.db");
    const db = new Database(old);
    db.exec(
      `CREATE TABLE messages (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
        thread TEXT NOT NULL, from_agent TEXT NOT NULL, to_agent TEXT NOT NULL, kind TEXT NOT NULL,
        reply_to TEXT, body TEXT NOT NULL, hops INTEGER NOT NULL, status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, lease_until TEXT, cause TEXT, team TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
    );
    db.exec(
      "INSERT INTO messages (id, thread, from_agent, to_agent, kind, body, hops, status, last_error, created_at, updated_at) VALUES ('m0', 't1', 'human', 'planner', 'tell', 'old', 0, 'failed', 'boom', 'x', 'x')",
    );
    db.pragma("user_version = 13");
    db.close();
    const upgraded = new SqliteStore(old);
    expect(upgraded.get("m0")).toMatchObject({ lastError: "boom" });
    expect(upgraded.get("m0")).not.toHaveProperty("attemptErrors");
    upgraded.claimNext();
    upgraded.close();
  });

  it("unclaim puts the message back and gives the attempt back", () => {
    const sent = store.enqueue(tell("planner", "later"));
    store.claimNext();
    store.unclaim(sent.id);
    expect(store.get(sent.id)).toMatchObject({ status: "queued", attempts: 0 });
    expect(() => store.unclaim(sent.id)).toThrow(/not claimed/);
  });

  it("a thread is tainted once it holds a message from a source", () => {
    store.enqueue(tell("planner", "hi"));
    expect(store.threadTainted("t1")).toBe(false);
    store.enqueue(
      tell("planner", "build failed", {
        from: "source:ci",
        kind: "event",
        thread: "t2",
      }),
    );
    expect(store.threadTainted("t2")).toBe(true);
    expect(store.threadTainted("t1")).toBe(false);
  });

  it("a schedule's message does not taint a thread; a source's still does", () => {
    const from = (thread: string, sender: string) =>
      store.enqueue(tell("planner", "go", { thread, from: sender }));
    from("t1", "schedule:ci");
    expect(store.threadTainted("t1")).toBe(false);
    from("t1", "source:ci");
    expect(store.threadTainted("t1")).toBe(true);
    from("t2", "source:ci");
    from("t2", "schedule:ci");
    expect(store.threadTainted("t2")).toBe(true);
  });

  it("fails a message once it used every attempt", () => {
    store.close();
    store = new SqliteStore(path, { maxAttempts: 2 });
    const sent = store.enqueue(tell("planner", "poison"));

    store.claimNext();
    store.release(sent.id, "boom 1");
    store.claimNext();
    store.release(sent.id, "boom 2");

    expect(store.claimNext()).toBeNull();
    expect(store.get(sent.id)).toMatchObject({
      status: "failed",
      attempts: 2,
      lastError: "boom 2",
    });
  });

  it("fail marks a message failed and it is never claimed", () => {
    const sent = store.enqueue(tell("planner", "bad"));
    store.fail(sent.id, "invalid agent");
    expect(store.claimNext()).toBeNull();
    expect(store.get(sent.id)).toMatchObject({
      status: "failed",
      lastError: "invalid agent",
    });
  });

  it("rejects completing a message that is not claimed", () => {
    const sent = store.enqueue(tell("planner", "x"));
    expect(() => store.complete(sent.id)).toThrow(
      /is queued, expected claimed/,
    );
    expect(() => store.complete("nope")).toThrow(/No message nope/);
  });

  it("rolls back enqueue, complete and audit together when the transaction throws", () => {
    const trigger = store.enqueue(tell("planner", "go"));
    store.claimNext();

    expect(() =>
      store.transaction(() => {
        store.enqueue(tell("writer", "draft", { from: "planner", hops: 1 }));
        store.audit({
          agent: "planner",
          action: "send_message",
          args: { to: "writer" },
          decision: "allow",
          rule: "can_message/2",
          messageId: trigger.id,
        });
        store.complete(trigger.id);
        throw new Error("crash before commit");
      }),
    ).toThrow("crash before commit");

    expect(store.get(trigger.id)?.status).toBe("claimed");
    expect(store.claimNext("writer")).toBeNull();
    expect(store.log().filter((r) => r.type === "audit")).toHaveLength(0);
  });

  it("history returns the agent's messages in a thread, oldest first, limited", () => {
    store.enqueue(tell("planner", "1"));
    store.enqueue(tell("writer", "2", { from: "planner" }));
    store.enqueue(tell("planner", "3", { from: "writer" }));
    store.enqueue(tell("planner", "other thread", { thread: "t2" }));
    store.enqueue(tell("writer", "not planner", { from: "human" }));

    expect(store.history("planner", "t1", 10).map((m) => m.body)).toEqual([
      "1",
      "2",
      "3",
    ]);
    expect(store.history("planner", "t1", 2).map((m) => m.body)).toEqual([
      "2",
      "3",
    ]);
  });

  it("log shows messages, a denial with its rule, and turns in order", () => {
    const m1 = store.enqueue(tell("planner", "write a haiku"));
    store.claimNext();
    store.transaction(() => {
      store.audit({
        agent: "planner",
        action: "send_message",
        args: { to: "writer", body: "draft" },
        decision: "deny",
        rule: "can_message/2",
        messageId: m1.id,
      });
      store.saveTurn({
        messageId: m1.id,
        agent: "planner",
        outputText: "could not delegate",
        toolCalls: [],
      });
      store.complete(m1.id);
    });
    store.enqueue(tell("planner", "elsewhere", { thread: "t2" }));

    const rows = store.log({ thread: "t1" });
    expect(rows.map((r) => r.type)).toEqual(["message", "audit", "turn"]);
    expect(rows[1]).toMatchObject({
      type: "audit",
      entry: {
        agent: "planner",
        decision: "deny",
        rule: "can_message/2",
        args: { to: "writer", body: "draft" },
        messageId: m1.id,
      },
    });
    expect(rows[2]).toMatchObject({
      type: "turn",
      turn: { outputText: "could not delegate" },
    });

    expect(store.log()).toHaveLength(4);
    const last = store.log({ limit: 1 });
    expect(last).toHaveLength(1);
    expect(last[0]).toMatchObject({
      type: "message",
      message: { body: "elsewhere" },
    });
  });
});

describe("approvals", () => {
  const req = (key = "k1") => ({
    agent: "coder",
    thread: "t1",
    messageId: "m1",
    action: "tool:Bash",
    args: { command: "git status" },
    key,
    rule: "needs_approval/1",
  });

  it("reuses a pending request for the same agent, key and thread only", () => {
    const first = store.approvals.request(req());
    expect(first.created).toBe(true);
    expect(first.approval.id).toMatch(/^[0-9a-f]{8}$/);
    expect(store.approvals.request(req()).created).toBe(false);
    expect(store.approvals.request(req("k2")).created).toBe(true);
    expect(store.approvals.request({ ...req(), thread: "t2" }).created).toBe(
      true,
    );
    store.approvals.decide(first.approval.id, false);
    expect(store.approvals.request(req()).created).toBe(true);
  });

  it("a grant is used once and only after approval", () => {
    const { approval } = store.approvals.request(req());
    expect(store.approvals.grantFor("coder", "k1")).toBeNull();
    expect(store.approvals.use(approval.id)).toBe(false);
    store.approvals.decide(approval.id, true);
    expect(store.approvals.grantFor("coder", "k1")?.id).toBe(approval.id);
    expect(store.approvals.grantFor("writer", "k1")).toBeNull();
    expect(store.approvals.use(approval.id)).toBe(true);
    expect(store.approvals.use(approval.id)).toBe(false);
    expect(store.approvals.grantFor("coder", "k1")).toBeNull();
    expect(() => store.approvals.decide(approval.id, true)).toThrow(
      /is used, not pending/,
    );
    expect(() => store.approvals.decide("nope", true)).toThrow(/no approval/);
  });

  it("keeps requests across a restart", () => {
    const { approval } = store.approvals.request(req());
    store.close();
    store = new SqliteStore(path);
    expect(store.approvals.pending()).toEqual([approval]);
  });
});

describe("schema upgrade", () => {
  it("adds cause to a v5 messages table and keeps its rows", async () => {
    const { default: Database } = await import("better-sqlite3");
    const path = join(dir, "v5.db");
    const old = new Database(path);
    old.exec(
      `CREATE TABLE messages (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
        thread TEXT NOT NULL, from_agent TEXT NOT NULL, to_agent TEXT NOT NULL, kind TEXT NOT NULL,
        reply_to TEXT, body TEXT NOT NULL, hops INTEGER NOT NULL, status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, lease_until TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
    );
    old.exec(
      "INSERT INTO messages (id, thread, from_agent, to_agent, kind, body, hops, status, created_at, updated_at) VALUES ('m0', 't1', 'human', 'planner', 'tell', 'old', 0, 'done', 'x', 'x')",
    );
    old.pragma("user_version = 5");
    old.close();

    const store = new SqliteStore(path);
    expect(store.get("m0")).toMatchObject({ body: "old" });
    expect(store.get("m0")).not.toHaveProperty("cause");
    const sent = store.enqueue({
      ...tell("writer", "new"),
      from: "planner",
      cause: "m0",
    });
    expect(store.get(sent.id)?.cause).toBe("m0");
    store.close();
  });

  it("adds metrics_json to a v7 turns table; old turns have no metrics (ADR 0053)", async () => {
    const { default: Database } = await import("better-sqlite3");
    const path = join(dir, "v7.db");
    const old = new Database(path);
    old.exec(
      "CREATE TABLE turns (message_id TEXT PRIMARY KEY, agent TEXT NOT NULL, output_text TEXT NOT NULL, tool_calls_json TEXT NOT NULL, created_at TEXT NOT NULL)",
    );
    old.pragma("user_version = 7");
    old.close();

    const store = new SqliteStore(path);
    const msg = store.enqueue(tell("planner", "old"));
    store.saveTurn({
      messageId: msg.id,
      agent: "planner",
      outputText: "ok",
      toolCalls: [],
    });
    expect(store.activity("planner").turns[0]).not.toHaveProperty("metrics");
    const next = store.enqueue(tell("planner", "new"));
    const metrics = {
      inputTokens: 1,
      cachedTokens: 0,
      outputTokens: 2,
      durationMs: 3,
    };
    store.saveTurn({
      messageId: next.id,
      agent: "planner",
      outputText: "ok",
      toolCalls: [],
      metrics,
    });
    expect(
      store.activity("planner").turns.find((t) => t.messageId === next.id)
        ?.metrics,
    ).toEqual(metrics);
    store.close();
  });

  it("adds prompt_hash to a v2 sessions table and keeps its rows", async () => {
    const { default: Database } = await import("better-sqlite3");
    const path = join(dir, "v2.db");
    const old = new Database(path);
    old.exec(
      "CREATE TABLE sessions (agent TEXT NOT NULL, thread TEXT NOT NULL, session_id TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (agent, thread))",
    );
    old.exec("INSERT INTO sessions VALUES ('coder', 't1', 's1', 'x')");
    old.pragma("user_version = 2");
    old.close();

    const store = new SqliteStore(path);
    expect(store.getSession("coder", "t1")).toEqual({
      id: "s1",
      promptHash: null,
    });
    store.saveSession("coder", "t1", { id: "s1", promptHash: "h" });
    expect(store.getSession("coder", "t1")?.promptHash).toBe("h");
    store.close();
  });
});

describe("a relayed answer waiting for the human (ADR 0144)", () => {
  const question = {
    id: "q1",
    agent: "worker",
    thread: "task:t_1",
    messageId: "m1",
    question: "Ship it?",
    options: ["Yes", "No"],
    multiple: false,
  };

  it("adds the proposal columns to a v17 questions table and keeps its rows", async () => {
    const { default: Database } = await import("better-sqlite3");
    const { openDatabase } = await import("../src/adapters/sqlite/schema.ts");
    const path = join(dir, "v17.db");
    const old = new Database(path);
    old.exec(
      `CREATE TABLE questions (id TEXT PRIMARY KEY, agent TEXT NOT NULL, thread TEXT NOT NULL,
        message_id TEXT NOT NULL, question TEXT NOT NULL, options_json TEXT NOT NULL,
        multiple INTEGER NOT NULL, status TEXT NOT NULL, answer TEXT, created_at TEXT NOT NULL,
        answered_at TEXT, answered_by TEXT)`,
    );
    old.exec(
      `INSERT INTO questions (id, agent, thread, message_id, question, options_json, multiple, status, created_at)
       VALUES ('q0', 'worker', 'task:t_1', 'm1', 'Old?', '[]', 0, 'pending', 'x')`,
    );
    old.pragma("user_version = 17");
    old.close();

    const db = openDatabase(path);
    expect(db.pragma("user_version", { simple: true })).toBe(27);
    const columns = db.pragma("table_info(questions)") as { name: string }[];
    expect(columns.map((c) => c.name)).toEqual(
      expect.arrayContaining(["proposed_json", "proposed_by", "proposed_at"]),
    );
    db.close();

    const upgraded = new SqliteStore(path);
    expect(upgraded.questions.get("q0")).toMatchObject({ question: "Old?" });
    expect(upgraded.questions.get("q0")).not.toHaveProperty("proposal");
    upgraded.close();
  });

  it("stores a proposal on a pending question, replaces it, and refuses an answered one", () => {
    store.questions.add(question);
    const first = store.questions.propose("q1", {
      choices: ["Yes"],
      answer: "Yes",
      by: "external:term",
    });
    expect(first).toMatchObject({
      status: "pending",
      proposal: { choices: ["Yes"], answer: "Yes", by: "external:term" },
    });
    expect(first.proposal?.at).toBeTruthy();
    const second = store.questions.propose("q1", {
      text: "later",
      answer: "later",
      by: "external:term",
    });
    expect(second.proposal).toMatchObject({ text: "later", answer: "later" });
    expect(second.proposal).not.toHaveProperty("choices");
    store.questions.answer("q1", "Yes");
    expect(store.questions.get("q1")?.proposal?.answer).toBe("later");
    expect(() =>
      store.questions.propose("q1", {
        answer: "x",
        text: "x",
        by: "external:t",
      }),
    ).toThrow(/answered/);
    expect(() =>
      store.questions.propose("nope", { answer: "x", text: "x", by: "x" }),
    ).toThrow(/no question/);
  });
});

describe("the team a message or task was addressed to (ADR 0096)", () => {
  it("adds team to v12 messages and tasks tables and keeps their rows", async () => {
    const { default: Database } = await import("better-sqlite3");
    const { openDatabase } = await import("../src/adapters/sqlite/schema.ts");
    const path = join(dir, "v12.db");
    const old = new Database(path);
    old.exec(
      `CREATE TABLE messages (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
        thread TEXT NOT NULL, from_agent TEXT NOT NULL, to_agent TEXT NOT NULL, kind TEXT NOT NULL,
        reply_to TEXT, body TEXT NOT NULL, hops INTEGER NOT NULL, status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, lease_until TEXT, cause TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
    );
    old.exec(
      `CREATE TABLE tasks (id TEXT PRIMARY KEY, agent TEXT NOT NULL, requested_by TEXT NOT NULL,
        parent_task_id TEXT, thread TEXT NOT NULL, reply_thread TEXT, cause TEXT, input TEXT NOT NULL,
        state TEXT NOT NULL, result TEXT, error TEXT, budget_usd REAL, workspace TEXT,
        cost_usd REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
    );
    old.exec(
      "INSERT INTO messages (id, thread, from_agent, to_agent, kind, body, hops, status, created_at, updated_at) VALUES ('m0', 't1', 'human', 'planner', 'tell', 'old', 0, 'done', 'x', 'x')",
    );
    old.exec(
      "INSERT INTO tasks (id, agent, requested_by, thread, input, state, created_at, updated_at) VALUES ('t_old', 'writer', 'planner', 'task:t_old', 'old', 'submitted', 'x', 'x')",
    );
    old.pragma("user_version = 12");
    old.close();

    const db = openDatabase(path);
    expect(db.pragma("user_version", { simple: true })).toBe(27);
    for (const table of ["messages", "tasks"]) {
      const columns = db.pragma(`table_info(${table})`) as { name: string }[];
      expect(columns.map((c) => c.name)).toContain("team");
    }
    db.close();

    const upgraded = new SqliteStore(path);
    expect(upgraded.get("m0")).toMatchObject({ body: "old" });
    expect(upgraded.get("m0")).not.toHaveProperty("team");
    expect(upgraded.tasks.get("t_old")).toMatchObject({ input: "old" });
    expect(upgraded.tasks.get("t_old")).not.toHaveProperty("team");
    upgraded.close();
  });

  it("reads back the team of a message and of a task", () => {
    const sent = store.enqueue(tell("lead", "hi", { team: "dev" }));
    expect(store.get(sent.id)?.team).toBe("dev");
    const plain = store.enqueue(tell("lead", "plain"));
    expect(store.get(plain.id)).not.toHaveProperty("team");

    const task = store.tasks.create({
      agent: "lead",
      requestedBy: "boss",
      input: "do it",
      team: "dev",
    });
    expect(store.tasks.get(task.id)?.team).toBe("dev");
  });
});
