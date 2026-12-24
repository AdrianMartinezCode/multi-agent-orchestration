// The server's side of a reaction rating (ADR 0172, step 2): which tasks a
// message may be about, the cap, the dedupe, and what is stored. The reader is a fake.
import { join } from "node:path";
import Database from "better-sqlite3";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/adapters/http/app.ts";
import { systemIds } from "../../src/adapters/system/ids.ts";
import { setReactionReader } from "../../src/features/feedback/adapters/route.ts";
import {
  parseReactionsBody,
  type ReactionsBody,
  readReactions,
} from "../../src/features/feedback/app/reactions.ts";
import type {
  ReactionReader,
  ReaderInput,
  ReaderOutput,
} from "../../src/features/feedback/ports/reader.ts";
import { systemClock, testClock } from "../clock.ts";
import { Harness } from "../harness.ts";
import { prolog } from "../prolog.ts";

const NOW = Date.parse("2026-12-24T12:00:00.000Z");
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const CALLER = "external:term" as const;
const SESSION = "7f1c2d3e-0000-4000-8000-000000000001";
const TEXT = "fine, merged; next time keep the changelog short";

let h: Harness;
beforeEach(() => {
  h = new Harness();
  h.writeAgent("writer", []);
});
afterEach(() => {
  setReactionReader(null);
  h.cleanup();
});

/** A reader that records its inputs and answers with `answer`. */
function fakeReader(
  answer: (input: ReaderInput) => ReaderOutput | Promise<ReaderOutput>,
) {
  const calls: ReaderInput[] = [];
  const reader: ReactionReader = {
    async read(input) {
      calls.push(input);
      return answer(input);
    },
  };
  return { calls, reader };
}

const none: ReaderOutput = {
  reading: { task: null, rating: "none", lesson: null, quote: null },
  costUsd: 0.002,
};

/** A finished task of `requestedBy`, last updated `minutesAgo` before NOW. */
function finished(
  minutesAgo: number,
  opts: {
    requestedBy?: "external:term" | "external:other";
    input?: string;
  } = {},
) {
  const t = h.store.tasks.create({
    agent: "writer",
    requestedBy: opts.requestedBy ?? CALLER,
    input: opts.input ?? "Draft the intro.",
  });
  h.store.tasks.setState(t.id, "working");
  h.store.tasks.setState(t.id, "completed", { result: "The draft." });
  touch(t.id, NOW - minutesAgo * MIN);
  return t.id;
}

function touch(taskId: string, at: number) {
  const db = new Database(h.dbPath);
  db.prepare("UPDATE tasks SET updated_at = ? WHERE id = ?").run(
    iso(at),
    taskId,
  );
  db.close();
}

function enable(patch: { dailyCap?: number } = {}) {
  h.store.reactionSettings.put({
    enabled: true,
    dailyCap: patch.dailyCap ?? 40,
    model: "haiku",
  });
}

function reads() {
  const db = new Database(h.dbPath, { readonly: true });
  const rows = db
    .prepare("SELECT * FROM reaction_reads ORDER BY key")
    .all() as {
    key: string;
    outcome: string | null;
    rating: string | null;
    cost_usd: number | null;
    task_id: string | null;
  }[];
  db.close();
  return rows;
}

function body(
  tasks: string[],
  msg: Partial<ReactionsBody["messages"][number]> = {},
): ReactionsBody {
  return {
    session: SESSION,
    tasks,
    messages: [
      {
        uuid: "u1",
        at: iso(NOW),
        prevAt: iso(NOW - 30 * MIN),
        text: TEXT,
        ...msg,
      },
    ],
  };
}

function deps(reader: ReactionReader) {
  const log: string[] = [];
  return {
    log,
    deps: {
      store: h.store,
      reader,
      clock: testClock(() => NOW),
      log: (line: string) => log.push(line),
    },
  };
}

describe("readReactions", () => {
  it("makes no call while the setting is off, and claims nothing", async () => {
    const id = finished(10);
    const { calls, reader } = fakeReader(() => none);
    await readReactions(deps(reader).deps, CALLER, body([id]));
    expect(calls).toEqual([]);
    expect(reads()).toEqual([]);
  });

  it("reads a message once: the same key twice is one call", async () => {
    enable();
    const id = finished(10);
    const { calls, reader } = fakeReader(() => none);
    const d = deps(reader).deps;
    await readReactions(d, CALLER, body([id]));
    await readReactions(d, CALLER, body([id]));
    expect(calls).toHaveLength(1);
    expect(reads().map((r) => r.key)).toEqual([`${SESSION}:u1`]);
  });

  it("makes no call once the day's cap is reached, and says so once a day", async () => {
    enable({ dailyCap: 2 });
    const id = finished(10);
    for (const k of ["a", "b"]) {
      h.store.reactionReads.claim(k, SESSION, null, iso(NOW - MIN));
      h.store.reactionReads.finish(k, {
        rating: "none",
        costUsd: 0.002,
        outcome: "none",
      });
    }
    const { calls, reader } = fakeReader(() => none);
    const { deps: d, log } = deps(reader);
    await readReactions(d, CALLER, {
      ...body([id]),
      messages: [
        { uuid: "u1", at: iso(NOW), text: "ok" },
        { uuid: "u2", at: iso(NOW), text: "thanks" },
      ],
    });
    expect(calls).toEqual([]);
    expect(reads().map((r) => r.key)).toEqual(["a", "b"]);
    expect(log.filter((l) => l.includes("cap"))).toHaveLength(1);
  });

  it("does not count a day's earlier reads that made no call against the cap", async () => {
    enable({ dailyCap: 1 });
    const id = finished(10);
    h.store.reactionReads.claim("a", SESSION, null, iso(NOW - MIN));
    h.store.reactionReads.finish("a", {
      rating: null,
      costUsd: null,
      outcome: "no_candidate",
    });
    const { calls, reader } = fakeReader(() => none);
    await readReactions(deps(reader).deps, CALLER, body([id]));
    expect(calls).toHaveLength(1);
  });

  it("names every candidate in one call, and writes nothing when the answer is none", async () => {
    enable();
    const a = finished(10, { input: "Draft the intro." });
    const b = finished(20, { input: "Fix the table." });
    const { calls, reader } = fakeReader(() => none);
    await readReactions(deps(reader).deps, CALLER, body([b, a]));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ text: TEXT, model: "haiku" });
    // Newest first, with the request and the result as the summary.
    expect(calls[0]?.candidates).toEqual([
      { id: a, request: "Draft the intro.", result: "The draft." },
      { id: b, request: "Fix the table.", result: "The draft." },
    ]);
    expect(h.store.feedback.list({})).toEqual([]);
    expect(reads()).toMatchObject([
      { outcome: "none", rating: "none", cost_usd: 0.002 },
    ]);
  });

  it("stores a note, not a triage, when the reader finds a rating", async () => {
    enable();
    const a = finished(10);
    const b = finished(20);
    const { reader } = fakeReader(() => ({
      reading: {
        task: a,
        rating: "good",
        lesson: "keep the changelog short",
        quote: TEXT,
      },
      costUsd: 0.003,
    }));
    await readReactions(deps(reader).deps, CALLER, body([a, b]));
    const [f, ...rest] = h.store.feedback.list({});
    expect(rest).toEqual([]);
    expect(f).toMatchObject({
      taskId: a,
      givenBy: CALLER,
      source: "reaction",
      rating: "good",
      status: "noted",
      comment: "keep the changelog short",
      quote: TEXT,
    });
    expect(h.store.tasks.list({}).map((t) => t.agent)).toEqual([
      "writer",
      "writer",
    ]);
    expect(h.store.tasks.eventsOfType(a, "feedback.given")).toMatchObject([
      { data: { source: "reaction", rating: "good" } },
    ]);
    expect(reads()).toMatchObject([
      { outcome: "rated", rating: "good", task_id: a, cost_usd: 0.003 },
    ]);
  });

  it("keeps an explicit rating: the reading is not stored", async () => {
    enable();
    const a = finished(10);
    h.store.feedback.upsert({
      taskId: a,
      agent: "writer",
      givenBy: "human",
      source: "user",
      rating: "bad",
      categories: [],
      status: "noted",
    });
    const { reader } = fakeReader(() => ({
      reading: { task: a, rating: "good", lesson: null, quote: TEXT },
      costUsd: 0.003,
    }));
    await readReactions(deps(reader).deps, CALLER, body([a]));
    expect(h.store.feedback.list({}).map((f) => f.source)).toEqual(["user"]);
    expect(reads()).toMatchObject([{ outcome: "kept" }]);
  });

  describe("which tasks a message may be about", () => {
    async function candidatesFor(tasks: string[], noPrev = false) {
      enable();
      const { calls, reader } = fakeReader(() => none);
      const b = body(tasks);
      if (noPrev) {
        b.messages = b.messages.map(({ uuid, at, text }) => ({
          uuid,
          at,
          text,
        }));
      }
      await readReactions(deps(reader).deps, CALLER, b);
      return calls[0]?.candidates.map((c) => c.id) ?? null;
    }

    it("takes a task that ended after the last message and before this one", async () => {
      const inside = finished(10);
      const before = finished(40);
      const after = finished(0);
      touch(after, NOW + 5 * MIN);
      expect(await candidatesFor([inside, before, after])).toEqual([inside]);
    });

    it("uses a 2 hour window when there is no earlier message", async () => {
      const recent = finished(100);
      const old = finished(130);
      expect(await candidatesFor([old, recent], true)).toEqual([recent]);
    });

    it("leaves out a task that is not final and one the caller may not read", async () => {
      const open = h.store.tasks.create({
        agent: "writer",
        requestedBy: CALLER,
        input: "Still going.",
      });
      h.store.tasks.setState(open.id, "working");
      touch(open.id, NOW - 5 * MIN);
      const theirs = finished(10, { requestedBy: "external:other" });
      const mine = finished(15);
      expect(
        await candidatesFor([open.id, theirs, mine, "t_00000000"]),
      ).toEqual([mine]);
    });

    it("takes at most 3, the newest", async () => {
      const ids = [25, 5, 15, 10, 20].map((m) => finished(m));
      expect(await candidatesFor(ids)).toEqual([ids[1], ids[3], ids[2]]);
    });

    it("makes no call with none, and notes why", async () => {
      enable();
      const old = finished(90);
      const { calls, reader } = fakeReader(() => none);
      await readReactions(deps(reader).deps, CALLER, body([old]));
      expect(calls).toEqual([]);
      expect(reads()).toMatchObject([
        { key: `${SESSION}:u1`, outcome: "no_candidate" },
      ]);
    });
  });

  it("never throws: a reader that throws is logged and the row ends as an error", async () => {
    enable();
    const a = finished(10);
    const { reader } = fakeReader(() => {
      throw new Error("boom");
    });
    const { deps: d, log } = deps(reader);
    await expect(readReactions(d, CALLER, body([a]))).resolves.toBeUndefined();
    expect(log).toEqual([
      expect.stringMatching(/^feedback: reaction_error: .*boom/),
    ]);
    expect(reads()).toMatchObject([{ outcome: "error" }]);
    expect(h.store.feedback.list({})).toEqual([]);
  });

  it("goes on with the next message after one fails", async () => {
    enable();
    const a = finished(10);
    let n = 0;
    const { calls, reader } = fakeReader(() => {
      if (++n === 1) throw new Error("boom");
      return none;
    });
    await readReactions(deps(reader).deps, CALLER, {
      ...body([a]),
      messages: [
        { uuid: "u1", at: iso(NOW), text: "one" },
        { uuid: "u2", at: iso(NOW), text: "two" },
      ],
    });
    expect(calls).toHaveLength(2);
  });
});

describe("parseReactionsBody", () => {
  const ok = {
    session: SESSION,
    tasks: ["t_00000001"],
    messages: [
      { uuid: "u1", at: iso(NOW), prevAt: iso(NOW - MIN), text: "ok" },
    ],
  };

  it("takes a valid body", () => {
    expect(parseReactionsBody(ok)).toEqual(ok);
    const noPrev = {
      ...ok,
      messages: [{ uuid: "u1", at: iso(NOW), text: "ok" }],
    };
    expect(parseReactionsBody(noPrev)).toEqual(noPrev);
  });

  it.each([
    ["no body", null],
    ["a bad session", { ...ok, session: "../x" }],
    ["tasks that are not a list of ids", { ...ok, tasks: [1] }],
    ["no messages", { ...ok, messages: [] }],
    [
      "6 messages",
      {
        ...ok,
        messages: Array.from({ length: 6 }, (_, i) => ({
          uuid: `u${i}`,
          at: iso(NOW),
          text: "ok",
        })),
      },
    ],
    [
      "a text over 1000 characters",
      {
        ...ok,
        messages: [{ uuid: "u1", at: iso(NOW), text: "x".repeat(1001) }],
      },
    ],
    [
      "an empty text",
      { ...ok, messages: [{ uuid: "u1", at: iso(NOW), text: "  " }] },
    ],
    [
      "a time that is not a date",
      { ...ok, messages: [{ uuid: "u1", at: "soon", text: "ok" }] },
    ],
    ["no uuid", { ...ok, messages: [{ at: iso(NOW), text: "ok" }] }],
  ])("refuses %s", (_name, raw) => {
    expect(typeof parseReactionsBody(raw)).toBe("string");
  });
});

describe("POST /external/reactions", () => {
  const BASE = "http://127.0.0.1:7777";
  let app: Hono;
  let token: string;

  beforeEach(() => {
    h.setup({ writer: [] });
    app = createApp({
      ids: systemIds,
      clock: systemClock,
      store: h.store,
      agentsDir: join(h.root, "agents"),
      token: "page-token",
      port: 7777,
      ...prolog(join(h.root, "agents")),
    });
    token = h.store.externals.add("term").token;
  });

  const post = (payload: unknown, auth: string | null = token) =>
    app.request(`${BASE}/external/reactions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(auth && { authorization: `Bearer ${auth}` }),
      },
      body: JSON.stringify(payload),
    });

  /** A body whose message window is now, since the route reads the system clock. */
  function liveBody(taskId: string): ReactionsBody {
    const now = Date.now();
    return {
      session: SESSION,
      tasks: [taskId],
      messages: [
        { uuid: "u1", at: iso(now), prevAt: iso(now - 60 * MIN), text: TEXT },
      ],
    };
  }

  function liveTask() {
    const t = h.store.tasks.create({
      agent: "writer",
      requestedBy: CALLER,
      input: "Draft the intro.",
    });
    h.store.tasks.setState(t.id, "working");
    h.store.tasks.setState(t.id, "completed", { result: "The draft." });
    // Ended one minute ago: inside the window the body names.
    touch(t.id, Date.now() - MIN);
    return t.id;
  }

  it("needs the outside caller's token", async () => {
    expect((await post(liveBody("t_00000001"), null)).status).toBe(401);
    expect((await post(liveBody("t_00000001"), "nope")).status).toBe(401);
    // The page token does not open it.
    expect((await post(liveBody("t_00000001"), "page-token")).status).toBe(401);
  });

  it("refuses a body that does not fit, without reading", async () => {
    const { calls, reader } = fakeReader(() => none);
    setReactionReader(reader);
    enable();
    const res = await post({ session: SESSION, tasks: [], messages: [] });
    expect(res.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("answers 202 at once and reads in the background", async () => {
    enable();
    const id = liveTask();
    let release: (o: ReaderOutput) => void = () => {};
    const { calls, reader } = fakeReader(
      () => new Promise<ReaderOutput>((resolve) => (release = resolve)),
    );
    setReactionReader(reader);
    const res = await post(liveBody(id));
    expect(res.status).toBe(202);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    // The response did not wait for the reader, which is still running.
    expect(h.store.feedback.list({})).toEqual([]);
    release({
      reading: { task: id, rating: "good", lesson: null, quote: TEXT },
      costUsd: 0.002,
    });
    await vi.waitFor(() =>
      expect(h.store.feedback.list({ taskId: id })).toHaveLength(1),
    );
    expect(h.store.feedback.list({ taskId: id })[0]).toMatchObject({
      givenBy: CALLER,
      source: "reaction",
    });
  });

  it("stays 202 and logs when the reader throws", async () => {
    enable();
    const id = liveTask();
    const err = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    try {
      const { calls, reader } = fakeReader(() => {
        throw new Error("boom");
      });
      setReactionReader(reader);
      const res = await post(liveBody(id));
      expect(res.status).toBe(202);
      await vi.waitFor(() =>
        expect(err).toHaveBeenCalledWith(
          expect.stringMatching(/feedback: reaction_error: .*boom/),
        ),
      );
      expect(calls).toHaveLength(1);
    } finally {
      err.mockRestore();
    }
  });

  it("reads nothing, and says so, when the server has no reader", async () => {
    enable();
    const id = liveTask();
    const err = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    try {
      expect((await post(liveBody(id))).status).toBe(202);
      await vi.waitFor(() =>
        expect(err).toHaveBeenCalledWith(
          expect.stringMatching(/feedback: reaction_error: .*no reader/),
        ),
      );
    } finally {
      err.mockRestore();
    }
  });
});
