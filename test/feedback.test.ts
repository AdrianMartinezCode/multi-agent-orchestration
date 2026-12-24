import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FakeScript } from "../src/adapters/fake/fake-model.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { decideApproval } from "../src/core/app/approvals.ts";
import { readTopic } from "../src/features/memory/app/files.ts";
import { systemClock } from "./clock.ts";
import { Harness, text, toolCall } from "./harness.ts";
import { prolog } from "./prolog.ts";

const BASE = "http://127.0.0.1:7777";

let h: Harness;
let app: Hono;
let token: string;

beforeEach(() => {
  h = new Harness();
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
