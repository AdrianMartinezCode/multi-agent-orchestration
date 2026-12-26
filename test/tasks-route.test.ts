import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FakeScript } from "../src/adapters/fake/fake-model.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { feedSince, milestoneLine } from "../src/core/app/task-feed.ts";
import type { Task } from "../src/ports/store/task.ts";
import { systemClock } from "./clock.ts";
import { Harness, text } from "./harness.ts";
import { prolog } from "./prolog.ts";
import { readUntil } from "./sse-reader.ts";

const PORT = 7777;
const BASE = `http://127.0.0.1:${PORT}`;
const auth = { authorization: "Bearer page-token" };
const json = { ...auth, "content-type": "application/json" };

let h: Harness;
let app: Hono;
beforeEach(() => {
  h = new Harness();
});
afterEach(() => h.cleanup());

/** Writer takes tasks from the human and from external:term. */
function setup(writer: FakeScript = [[text("The answer.")]]) {
  const out = h.setup({ planner: [], writer });
  const file = join(h.root, "agents", "writer", "agent.md");
  writeFileSync(
    file,
    readFileSync(file, "utf8").replace(
      "---\n",
      "---\naccepts_tasks_from: [human, external:term]\n",
    ),
  );
  const agentsDir = join(h.root, "agents");
  app = createApp({
    ids: systemIds,
    clock: systemClock,
    store: h.store,
    agentsDir,
    token: "page-token",
    port: PORT,
    taskPollMs: 5,
    ...prolog(agentsDir),
  });
  return out;
}

const post = (path: string, body: unknown) =>
  app.request(`${BASE}${path}`, {
    method: "POST",
    headers: json,
    body: JSON.stringify(body),
  });

describe("task routes (ADR 0070)", () => {
  it("creates a task as the human, runs it, and lists and reads it", async () => {
    const { runner } = setup();
    const res = await post("/api/tasks", { agent: "writer", input: "Draft." });
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    await runner.runOnce();
    const list = (await (
      await app.request(`${BASE}/api/tasks`, { headers: auth })
    ).json()) as Task[];
    expect(list).toMatchObject([
      { id, agent: "writer", requestedBy: "human", state: "completed" },
    ]);
    const one = (await (
      await app.request(`${BASE}/api/tasks/${id}`, { headers: auth })
    ).json()) as { task: Task; events: { type: string }[] };
    expect(one.task.result).toBe("The answer.");
    expect(one.events.map((e) => e.type)).toContain("run.done");
    // Its thread is titled by what was asked, not the "Task <id> from" header.
    const threads = (await (
      await app.request(`${BASE}/api/threads`, { headers: auth })
    ).json()) as { id: string; title: string }[];
    expect(threads.find((t) => t.id === `task:${id}`)?.title).toBe("Draft.");
  });

  it("lets the human task any agent (human_any/0), and refuses bad requests", async () => {
    setup();
    expect(
      (await post("/api/tasks", { agent: "planner", input: "x" })).status,
    ).toBe(201);
    const missing = await post("/api/tasks", { agent: "nobody", input: "x" });
    expect(missing.status).toBeGreaterThanOrEqual(400);
    expect((await post("/api/tasks", { agent: "writer" })).status).toBe(400);
    expect(
      (await post("/api/tasks/nope/reply", { message: "hi" })).status,
    ).toBe(400);
    expect(
      (await app.request(`${BASE}/api/tasks`, { headers: {} })).status,
    ).toBe(401);
  });

  it("lists every unfinished task, however old, plus the newest finished ones", async () => {
    setup();
    const make = (input: string) =>
      h.store.tasks.create({ agent: "writer", requestedBy: "human", input }).id;
    const done = (input: string) => {
      const id = make(input);
      h.store.tasks.setState(id, "canceled");
      return id;
    };
    const oldOpen = make("open");
    done("oldest finished");
    const second = done("second");
    const waiting = make("waiting");
    h.store.tasks.setState(waiting, "working");
    h.store.tasks.setState(waiting, "input-required");
    const newest = done("newest");
    const res = await app.request(`${BASE}/api/tasks?limit=2`, {
      headers: auth,
    });
    const list = (await res.json()) as Task[];
    expect(list.map((t) => t.id)).toEqual([newest, waiting, second, oldOpen]);
  });

  it("cancels a task", async () => {
    setup();
    const { id } = (await (
      await post("/api/tasks", { agent: "writer", input: "Draft." })
    ).json()) as { id: string };
    const res = await post(`/api/tasks/${id}/cancel`, {});
    expect(await res.json()).toMatchObject({ id, state: "canceled" });
  });

  it("streams a task's events with ids, resumes after Last-Event-ID, and ends when final", async () => {
    const { runner } = setup();
    const { id } = (await (
      await post("/api/tasks", { agent: "writer", input: "Draft." })
    ).json()) as { id: string };
    await runner.runOnce();
    const res = await app.request(`${BASE}/api/tasks/${id}/stream`, {
      headers: auth,
    });
    const reader = res.body?.getReader();
    if (!reader) throw new Error("no body");
    const all = await readUntil(reader, () => false);
    const seqs = all.map((m) => m.data.seq as number);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(all.at(-1)?.data).toMatchObject({ type: "task.state" });

    const again = await app.request(`${BASE}/api/tasks/${id}/stream`, {
      headers: { ...auth, "last-event-id": String(seqs.at(-2)) },
    });
    const rest = await readUntil(
      again.body?.getReader() as ReadableStreamDefaultReader<Uint8Array>,
      () => false,
    );
    expect(rest.map((m) => m.data.seq)).toEqual([seqs.at(-1)]);
  });
});

describe("a reply names the question it answers", () => {
  /** A task of writer's; `ask` puts a question and gives its event's seq. */
  const asking = async () => {
    setup();
    const { id } = (await (
      await post("/api/tasks", { agent: "writer", input: "Draft." })
    ).json()) as { id: string };
    const events = () => h.store.tasks.events(id, 0, 100);
    const ask = (question: string) => {
      h.store.tasks.setState(id, "working");
      h.store.tasks.setState(id, "input-required", { question });
      return events().findLast((e) => e.type === "task.state")?.seq;
    };
    const reply = (asked: number | undefined) =>
      post(`/api/tasks/${id}/reply`, { message: "Engineers.", asked });
    return { id, events, ask, reply };
  };

  it("answers 409 to an older question and applies only the latest one's reply", async () => {
    const { id, events, ask, reply } = await asking();
    const older = ask("Which audience?");
    const latest = ask("Which length?");
    const before = events();
    const stale = await reply(older);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toHaveProperty("error");
    expect(events()).toEqual(before);
    expect(h.store.tasks.get(id)?.state).toBe("input-required");
    expect((await reply(latest)).status).toBe(200);
    expect(h.store.tasks.get(id)?.state).not.toBe("input-required");
  });

  it("answers 409 when the task no longer waits for an answer", async () => {
    const { id, events, ask, reply } = await asking();
    const seq = ask("Which audience?");
    h.store.tasks.setState(id, "working");
    const before = events();
    const res = await reply(seq);
    expect(res.status).toBe(409);
    expect(await res.json()).toHaveProperty("error");
    expect(events()).toEqual(before);
  });
});

describe("external milestone feed (ADR 0070)", () => {
  it("gives one line per milestone, only for the caller's own tasks", async () => {
    const { runner } = setup();
    const start = h.store.tasks.latestCursor();
    await post("/api/tasks", { agent: "writer", input: "Human's task." });
    const mine = h.store.tasks.create({
      agent: "writer",
      requestedBy: "external:term",
      input: "Write\nthe intro.",
    });
    h.store.tasks.setState(mine.id, "working");
    h.store.tasks.append(mine.id, "subagent.started", {
      subagent: "research-worker",
      description: "Sources on X",
    });
    h.store.tasks.setState(mine.id, "input-required", {
      question: "Which audience?",
    });
    const feed = feedSince(h.store, "external:term", start);
    expect(feed.lines).toEqual([
      `[writer · ${mine.id}] submitted: Write the intro.`,
      `[writer · ${mine.id}] working`,
      `[writer · ${mine.id}] research-worker started: Sources on X`,
      `[writer · ${mine.id}] input-required: "Which audience?" (answer with reply_task)`,
    ]);
    expect(feedSince(h.store, "external:term", feed.cursor).lines).toEqual([]);
    void runner;
  });

  it("hides tool calls and run boundaries", () => {
    setup();
    const t = h.store.tasks.create({
      agent: "writer",
      requestedBy: "human",
      input: "x",
    });
    const e = { taskId: t.id, seq: 9, at: "", data: {} };
    expect(milestoneLine(t, { ...e, type: "tool.called" })).toBeNull();
    expect(milestoneLine(t, { ...e, type: "run.started" })).toBeNull();
  });

  it("streams lines from now on to a caller with its token, and refuses others", async () => {
    setup();
    const { token } = h.store.externals.add("term");
    expect(
      (await app.request(`${BASE}/external/stream`, { headers: auth })).status,
    ).toBe(401);
    const res = await app.request(`${BASE}/external/stream`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.headers.get("content-type")).toMatch(/text\/plain/);
    const reader = res.body?.getReader();
    if (!reader) throw new Error("no body");
    const t = h.store.tasks.create({
      agent: "writer",
      requestedBy: "external:term",
      input: "Go.",
    });
    const { value } = await reader.read();
    expect(new TextDecoder().decode(value)).toBe(
      `[writer · ${t.id}] submitted: Go.\n`,
    );
    await reader.cancel();
  });
});
