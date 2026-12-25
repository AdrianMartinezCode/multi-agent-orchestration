import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import type { FakeScript } from "../src/adapters/fake/fake-model.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { decideApproval } from "../src/core/app/approvals.ts";
import type { TaskServiceDeps } from "../src/core/app/task-service.ts";
import { FEEDBACK_CLI } from "../src/features/feedback/adapters/cli.ts";
import { recordReaction } from "../src/features/feedback/app/reaction-rating.ts";
import { setNoteReviewer } from "../src/features/feedback/app/review-step.ts";
import { giveFeedback } from "../src/features/feedback/app/service.ts";
import { readTopic } from "../src/features/memory/app/files.ts";
import { systemClock } from "./clock.ts";
import { Harness, text, toolCall } from "./harness.ts";
import { hostPorts } from "./ports.ts";
import { prolog } from "./prolog.ts";

const BASE = "http://127.0.0.1:7777";

let h: Harness;
let app: Hono;
let token: string;

beforeEach(() => {
  h = new Harness();
  // No note review here, and never the real `claude` (ADR 0184).
  setNoteReviewer(null);
});
afterEach(() => h.cleanup());

function patch(id: string, front: string) {
  const file = join(h.root, "agents", id, "agent.md");
  writeFileSync(
    file,
    readFileSync(file, "utf8").replace("---\n", `---\n${front}\n`),
  );
}

/** Writer takes tasks from external:term; curator handles feedback. */
function setup(curator: FakeScript = []) {
  const out = h.setup({ writer: [[text("The draft.")]], curator });
  patch("writer", "accepts_tasks_from: [external:term]");
  patch(
    "curator",
    'handles_feedback: true\naccepts_tasks_from: ["human", "external:*"]',
  );
  const agentsDir = join(h.root, "agents");
  app = createApp({
    ids: systemIds,
    clock: systemClock,
    store: h.store,
    agentsDir,
    token: "page-token",
    port: 7777,
    ...prolog(agentsDir),
  });
  token = h.store.externals.add("term").token;
  return out;
}

async function connect(): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(
    new URL(`${BASE}/mcp/external`),
    {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
      fetch: async (url, init) => app.request(String(url), init),
    },
  );
  const client = new Client({ name: "test", version: "0" });
  await client.connect(transport);
  return client;
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<Record<string, unknown> | string> {
  const res = await client.callTool({ name, arguments: args });
  const body = (res.content as { text: string }[])[0]?.text ?? "";
  return res.isError ? body : (JSON.parse(body) as Record<string, unknown>);
}

/** A finished writer task created by external:term. */
async function finishedTask(
  client: Client,
  runner: { runOnce(): Promise<unknown> },
) {
  const created = (await call(client, "create_task", {
    agent: "writer",
    input: "Draft the intro.",
  })) as { task_id: string };
  return { id: created.task_id, run: () => runner.runOnce() };
}

describe("feedback over agentbus (ADR 0126)", () => {
  it("is offered to outside sessions and explained in the instructions", async () => {
    setup();
    const client = await connect();
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toContain("give_feedback");
    expect(names).toContain("list_feedback");
    expect(client.getInstructions()).toMatch(/give_feedback/);
  });

  it("takes feedback only on a finished task of the caller's tree", async () => {
    const { runner } = setup();
    const client = await connect();
    const { id, run } = await finishedTask(client, runner);
    expect(
      await call(client, "give_feedback", { task_id: id, rating: "bad" }),
    ).toMatch(/is submitted; give feedback once it has ended/);
    await run();
    expect(
      await call(client, "give_feedback", {
        task_id: "t_00000000",
        rating: "bad",
      }),
    ).toMatch(/no task t_00000000 of yours/);
    expect(
      await call(client, "give_feedback", { task_id: id, rating: "meh" }),
    ).toMatch(/'rating' must be one of good, mixed, bad/);
    expect(
      await call(client, "give_feedback", {
        task_id: id,
        rating: "bad",
        categories: ["nope"],
      }),
    ).toMatch(/'categories' must be a list of/);
    expect(await call(client, "get_task", { task_id: id })).toMatchObject({
      state: "completed",
      feedback_hint: expect.stringMatching(/give_feedback/),
    });
  });

  it("records a plain good rating without a triage task", async () => {
    const { runner } = setup();
    const client = await connect();
    const { id, run } = await finishedTask(client, runner);
    await run();
    const out = (await call(client, "give_feedback", {
      task_id: id,
      rating: "good",
    })) as { feedback: Record<string, unknown>; next: string };
    expect(out.feedback).toMatchObject({
      taskId: id,
      agent: "writer",
      givenBy: "external:term",
      source: "user",
      rating: "good",
      status: "noted",
    });
    expect(out).not.toHaveProperty("triage_task");
    expect(h.store.tasks.eventsOfType(id, "feedback.given")).toHaveLength(1);
    expect(await call(client, "get_task", { task_id: id })).toMatchObject({
      feedback: { rating: "good", status: "noted" },
    });
  });

  it("starts a triage task the giver follows, and replaces its earlier feedback", async () => {
    const { runner } = setup();
    const client = await connect();
    const { id, run } = await finishedTask(client, runner);
    await run();
    await call(client, "give_feedback", { task_id: id, rating: "good" });
    const out = (await call(client, "give_feedback", {
      task_id: id,
      rating: "bad",
      categories: ["incomplete"],
      comment: "It left out the summary.",
      expected: "An intro with a one-line summary.",
    })) as {
      feedback: { id: string; status: string; triageTaskId: string };
      triage_task: { task_id: string; agent: string };
    };
    expect(out.feedback.status).toBe("triaging");
    expect(out.triage_task.agent).toBe("curator");
    expect(out.feedback.triageTaskId).toBe(out.triage_task.task_id);
    // The same record, updated: one per giver and task.
    expect(h.store.feedback.list({ taskId: id })).toHaveLength(1);
    const triage = h.store.tasks.get(out.triage_task.task_id);
    expect(triage).toMatchObject({ requestedBy: "external:term" });
    // The words stay in the store, framed as data; the task names the id.
    expect(triage?.input).toContain(`get_feedback("${out.feedback.id}")`);
    expect(triage?.input).not.toContain("summary");
    expect(
      await call(client, "give_feedback", { task_id: id, rating: "mixed" }),
    ).toMatch(/is being triaged in task/);
    expect(await call(client, "list_feedback")).toMatchObject({
      feedback: [
        { id: out.feedback.id, rating: "bad", triageState: "submitted" },
      ],
    });
  });
});

describe("triage by the agent with handles_feedback (ADR 0126)", () => {
  it("proposes a memory note the human approves, then records the outcome", async () => {
    const note = {
      feedback_id: "",
      op: "remember",
      scope: "role",
      topic: "drafts",
      note: "End every intro with a one-line summary.",
      description: "How the giver wants drafts written",
    };
    const curator: FakeScript = [];
    const { runner } = setup(curator);
    const client = await connect();
    const { id, run } = await finishedTask(client, runner);
    await run();
    const given = (await call(client, "give_feedback", {
      task_id: id,
      rating: "bad",
      comment: "No summary.",
    })) as { feedback: { id: string }; triage_task: { task_id: string } };
    const fb = given.feedback.id;
    note.feedback_id = fb;
    curator.push(
      [
        toolCall("get_feedback", { feedback_id: fb }),
        toolCall("amend_memory", note),
      ],
      [text("Waiting for the human to approve the note.")],
      [
        toolCall("amend_memory", note),
        toolCall("resolve_feedback", {
          feedback_id: fb,
          status: "applied",
          summary: "Saved a drafting lesson for writer.",
        }),
      ],
      [text("Done.")],
    );

    await runner.runOnce(); // curator: reads it, the note asks
    const [pending] = h.store.approvals.pending();
    expect(pending).toMatchObject({
      agent: "curator",
      action: "amend_memory",
      rule: "amend_memory/4",
    });
    expect(h.store.feedback.get(fb)?.actions).toEqual([]);

    decideApproval({ store: h.store }, pending?.id as string, true);
    await runner.runOnce(); // curator retries, resolves
    const topic = readTopic(
      join(h.root, "data", "memory", "writer", "role"),
      "drafts",
    );
    expect(topic?.notes).toEqual([
      `End every intro with a one-line summary. <!-- msg:${fb} -->`,
    ]);
    const after = h.store.feedback.get(fb);
    expect(after).toMatchObject({
      status: "applied",
      resolution: "Saved a drafting lesson for writer.",
      actions: [
        { kind: "memory", agent: "writer", topic: "drafts", by: "curator" },
      ],
    });
    expect(h.store.tasks.eventsOfType(id, "feedback.resolved")).toMatchObject([
      { data: { feedback: fb, status: "applied", by: "curator" } },
    ]);
  });

  it("touches only the feedback its own task triages", async () => {
    const curator: FakeScript = [];
    const { runner, fake } = setup(curator);
    const client = await connect();
    const { id, run } = await finishedTask(client, runner);
    await run();
    // Feedback stored by hand, with no triage task: not this turn's to change.
    const other = h.store.feedback.upsert({
      taskId: id,
      agent: "writer",
      givenBy: "human",
      source: "user",
      rating: "bad",
      categories: [],
      status: "new",
    });
    await call(client, "give_feedback", { task_id: id, rating: "mixed" });
    curator.push(
      [
        toolCall("resolve_feedback", {
          feedback_id: other.id,
          status: "dismissed",
          summary: "x",
        }),
      ],
      [text("Done.")],
    );
    await runner.runOnce();
    expect(h.store.feedback.get(other.id)?.status).toBe("new");
    const seen = JSON.stringify(fake("curator").requests[1]?.messages);
    expect(seen).toContain("is not the one your task triages");
  });
});

describe("feedback over HTTP (ADR 0126)", () => {
  it("lets the human rate any finished task and list all feedback", async () => {
    const { runner } = setup();
    const client = await connect();
    const { id, run } = await finishedTask(client, runner);
    await run();
    const res = await app.request(`${BASE}/api/tasks/${id}/feedback`, {
      method: "POST",
      headers: {
        authorization: "Bearer page-token",
        "content-type": "application/json",
      },
      body: JSON.stringify({ rating: "good" }),
    });
    expect(res.status).toBe(201);
    const list = await app.request(`${BASE}/api/feedback`, {
      headers: { authorization: "Bearer page-token" },
    });
    expect(await list.json()).toMatchObject([
      { taskId: id, givenBy: "human", status: "noted" },
    ]);
  });
});

describe("ratings read from the human's reactions (ADR 0172)", () => {
  const CALLER = "external:term";
  const QUOTE = "fine, merged; next time keep the changelog short";

  async function finished() {
    const { runner } = setup();
    const client = await connect();
    const { id, run } = await finishedTask(client, runner);
    await run();
    return { client, id };
  }

  it("stores a noted rating with the lesson and the quote, and never starts a triage", async () => {
    const { id } = await finished();
    const before = h.store.tasks.list().length;
    const f = recordReaction(h.store, CALLER, {
      taskId: id,
      rating: "bad",
      lesson: "keep the changelog short",
      quote: QUOTE,
    });
    expect(f).toMatchObject({
      taskId: id,
      agent: "writer",
      givenBy: CALLER,
      source: "reaction",
      rating: "bad",
      comment: "keep the changelog short",
      quote: QUOTE,
      status: "noted",
    });
    expect(f).not.toHaveProperty("triageTaskId");
    expect(h.store.tasks.list()).toHaveLength(before);
    expect(h.store.tasks.eventsOfType(id, "feedback.given")).toMatchObject([
      {
        data: {
          feedback: f?.id,
          by: CALLER,
          rating: "bad",
          source: "reaction",
        },
      },
    ]);
  });

  it("writes nothing when the task already has an explicit rating, from any giver", async () => {
    const { client, id } = await finished();
    await call(client, "give_feedback", { task_id: id, rating: "good" });
    expect(recordReaction(h.store, CALLER, { taskId: id, rating: "bad" })).toBe(
      null,
    );
    h.store.feedback.upsert({
      taskId: id,
      agent: "writer",
      givenBy: "human",
      source: "model",
      rating: "mixed",
      categories: [],
      status: "noted",
    });
    const list = h.store.feedback.list({ taskId: id });
    expect(list.map((x) => x.source).sort()).toEqual(["model", "user"]);
    expect(h.store.tasks.eventsOfType(id, "feedback.given")).toHaveLength(1);
  });

  it("skips a rating another giver made explicitly, even for a different caller", async () => {
    const { id } = await finished();
    h.store.feedback.upsert({
      taskId: id,
      agent: "writer",
      givenBy: "human",
      source: "user",
      rating: "good",
      categories: [],
      status: "noted",
    });
    expect(recordReaction(h.store, CALLER, { taskId: id, rating: "bad" })).toBe(
      null,
    );
    expect(h.store.feedback.list({ taskId: id })).toHaveLength(1);
  });

  it("keeps one row for a task read twice, and an explicit rating by the same caller replaces it", async () => {
    const { client, id } = await finished();
    const first = recordReaction(h.store, CALLER, {
      taskId: id,
      rating: "mixed",
      quote: QUOTE,
    });
    const second = recordReaction(h.store, CALLER, {
      taskId: id,
      rating: "good",
      lesson: "keep the changelog short",
      quote: QUOTE,
    });
    expect(second?.id).toBe(first?.id);
    expect(h.store.feedback.list({ taskId: id })).toHaveLength(1);
    const out = (await call(client, "give_feedback", {
      task_id: id,
      rating: "good",
    })) as { feedback: { id: string; source: string } };
    expect(out.feedback).toMatchObject({ id: first?.id, source: "user" });
    const [only] = h.store.feedback.list({ taskId: id });
    expect(only).toMatchObject({ source: "user", rating: "good" });
    expect(only).not.toHaveProperty("quote");
    // A reaction after the explicit rating does not take it back.
    expect(recordReaction(h.store, CALLER, { taskId: id, rating: "bad" })).toBe(
      null,
    );
  });

  it("only rates a finished task the caller may read", async () => {
    const { runner } = setup();
    const client = await connect();
    const created = (await call(client, "create_task", {
      agent: "writer",
      input: "Draft the outro.",
    })) as { task_id: string };
    expect(
      recordReaction(h.store, CALLER, {
        taskId: created.task_id,
        rating: "bad",
      }),
    ).toBe(null);
    await runner.runOnce();
    expect(() =>
      recordReaction(h.store, "external:other", {
        taskId: created.task_id,
        rating: "bad",
      }),
    ).toThrow(/no task/);
    expect(h.store.feedback.list({ taskId: created.task_id })).toEqual([]);
  });

  it("cannot be given from outside: source reaction is rejected by agentbus and the page ignores it", async () => {
    const { client, id } = await finished();
    expect(
      await call(client, "give_feedback", {
        task_id: id,
        rating: "good",
        source: "reaction",
      }),
    ).toMatch(/'source' must be one of user, model/);
    const tools = (await client.listTools()).tools;
    const props = tools.find((t) => t.name === "give_feedback")?.inputSchema
      .properties as { source: { enum: string[] } };
    expect(props.source.enum).toEqual(["user", "model"]);
    expect(h.store.feedback.list({ taskId: id })).toEqual([]);

    const res = await app.request(`${BASE}/api/tasks/${id}/feedback`, {
      method: "POST",
      headers: {
        authorization: "Bearer page-token",
        "content-type": "application/json",
      },
      body: JSON.stringify({ rating: "good", source: "reaction" }),
    });
    expect(res.status).toBe(201);
    expect(h.store.feedback.list({ taskId: id })).toMatchObject([
      { givenBy: "human", source: "user" },
    ]);
  });

  it("is refused by giveFeedback itself with a 400", async () => {
    const { id } = await finished();
    const deps = { store: h.store } as unknown as TaskServiceDeps;
    await expect(
      giveFeedback(deps, "human", {
        taskId: id,
        rating: "good",
        source: "reaction",
      }),
    ).rejects.toMatchObject({ code: "bad_request" });
  });
});

describe("feedback confirm (ADR 0172)", () => {
  const CALLER = "external:term";
  const QUOTE = "fine, merged; next time keep the changelog short";

  /** A reaction row on a finished task, and `feedback confirm` over the same store. */
  async function confirmWith(rating: "good" | "mixed" | "bad") {
    const { runner } = setup([[text("Triaged.")]]);
    const client = await connect();
    const { id, run } = await finishedTask(client, runner);
    await run();
    const row = recordReaction(h.store, CALLER, {
      taskId: id,
      rating,
      lesson: "keep the changelog short",
      quote: QUOTE,
    });
    const agentsDir = join(h.root, "agents");
    const definitions = fsDefinitions(agentsDir);
    const out: string[] = [];
    const before = h.store.tasks.list().length;
    await FEEDBACK_CLI.run(
      {
        store: h.store,
        agentsDir,
        definitions,
        out: (l) => out.push(l),
        err: (l) => out.push(l),
        json: false,
        flags: {},
        taskDeps: async () => ({
          clock: systemClock,
          store: h.store,
          definitions,
          ...hostPorts,
          ...prolog(agentsDir),
        }),
      },
      ["confirm", row?.id ?? "none"],
    );
    return {
      row,
      out,
      newTasks: h.store.tasks.list().length - before,
      after: h.store.feedback.get(row?.id ?? "none"),
    };
  }

  it("keeps a good rating with a lesson as the person's own, noted, with its quote and no triage", async () => {
    const { row, newTasks, after } = await confirmWith("good");
    expect(after).toMatchObject({
      id: row?.id,
      source: "user",
      givenBy: CALLER,
      rating: "good",
      status: "noted",
      comment: "keep the changelog short",
      quote: QUOTE,
    });
    expect(after).not.toHaveProperty("triageTaskId");
    expect(newTasks).toBe(0);
  });

  it("starts the triage for a confirmed mixed rating, and keeps the quote", async () => {
    const { row, newTasks, after } = await confirmWith("mixed");
    expect(after).toMatchObject({
      id: row?.id,
      source: "user",
      rating: "mixed",
      status: "triaging",
      comment: "keep the changelog short",
      quote: QUOTE,
    });
    expect(after?.triageTaskId).toMatch(/^t_/);
    expect(newTasks).toBe(1);
  });
});

describe("the quote a rating came from (ADR 0172)", () => {
  it("is stored and read back, and a replacing rating without one clears it", async () => {
    const { runner } = setup();
    const client = await connect();
    const { id, run } = await finishedTask(client, runner);
    await run();
    const first = h.store.feedback.upsert({
      taskId: id,
      agent: "writer",
      givenBy: "external:term",
      source: "reaction",
      rating: "good",
      categories: [],
      comment: "keep the changelog short",
      quote: "fine, merged; next time keep the changelog short",
      status: "noted",
    });
    expect(first).toMatchObject({
      source: "reaction",
      quote: "fine, merged; next time keep the changelog short",
    });
    expect(h.store.feedback.get(first.id)?.quote).toBe(
      "fine, merged; next time keep the changelog short",
    );
    const replaced = h.store.feedback.upsert({
      taskId: id,
      agent: "writer",
      givenBy: "external:term",
      source: "user",
      rating: "good",
      categories: [],
      status: "noted",
    });
    expect(replaced.id).toBe(first.id);
    expect(replaced).not.toHaveProperty("quote");
  });

  it("is absent on feedback given without one", async () => {
    const { runner } = setup();
    const client = await connect();
    const { id, run } = await finishedTask(client, runner);
    await run();
    await call(client, "give_feedback", { task_id: id, rating: "good" });
    const [f] = h.store.feedback.list({ taskId: id });
    expect(f).not.toHaveProperty("quote");
  });
});
