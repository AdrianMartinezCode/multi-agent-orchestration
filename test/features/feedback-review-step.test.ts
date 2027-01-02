import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import Database from "better-sqlite3";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FsAgentFolderReader } from "../../src/adapters/out/definitions/fs-agent-folder.reader.ts";
import type { FakeScript } from "../../src/adapters/out/fake/fake-model.ts";
import { RegistryToolOfferReader } from "../../src/adapters/out/registry/registry-tool-offer.reader.ts";
import { systemIds } from "../../src/adapters/out/system/ids.ts";
import { runTool } from "../../src/core/engine/tool-call/run-tool.ts";
import type { ToolCallContext } from "../../src/core/engine/tool-call/tool-call-context.ts";
import type { PluginRoot } from "../../src/core/plugin/domain/model/plugin-root.ts";
import type {
  NoteReview,
  NoteReviewInput,
} from "../../src/features/feedback/domain/model/note-review.ts";
import { systemClock } from "../clock.ts";
import { gitRepo } from "../git.ts";
import { Harness, text, toolCall } from "../harness.ts";
import { hostPorts } from "../ports.ts";
import { prolog } from "../prolog.ts";
import { fsProject, projectDeps } from "../support/agents.ts";
import { createApp } from "../support/app.ts";
import { addExternal } from "../support/externals.ts";
import { readTopic, writeTopic } from "../support/memory.ts";
import { enqueue } from "../support/messages.ts";
import { seedTask } from "../support/seed-task.ts";
import {
  approvalApi,
  decideApproval,
  featuresApi,
  taskApi,
  taskPorts,
} from "../support/tasks.ts";

const BASE = "http://127.0.0.1:7777";
const NOTE = "End every intro with a one-line summary.";

let h: Harness;
let app: Hono;
let token: string;
let calls: NoteReviewInput[];
/** The audit rows of the calls made through `propose`. */
let audited: Parameters<ToolCallContext["audit"]>[0][];
/** What the fake reviewer answers, one per call. */
let answers: (NoteReview["verdict"] | (() => Promise<NoteReview["verdict"]>))[];

const fake = {
  async review(input: NoteReviewInput): Promise<NoteReview> {
    calls.push(input);
    const next = answers.shift() ?? "accept";
    const verdict = typeof next === "function" ? await next() : next;
    return {
      verdict,
      reason: `because ${verdict}`,
      model: "sonnet",
      costUsd: 0.02,
    };
  },
};

/** One set of features per harness and reviewer, as a server keeps its own. */
const built = new Map<unknown, ReturnType<typeof featuresApi>>();
function featuresFor(project: Parameters<typeof featuresApi>[0]["project"]) {
  const key = h.noteReviewer;
  const found =
    built.get(key) ??
    featuresApi({ store: h.store, project, noteReviewer: key });
  built.set(key, found);
  return found;
}

beforeEach(() => {
  built.clear();
  h = new Harness();
  calls = [];
  audited = [];
  answers = [];
  h.noteReviewer = fake;
});
afterEach(() => {
  h.cleanup();
});

function patch(id: string, front: string) {
  const file = join(h.root, "agents", id, "agent.md");
  writeFileSync(
    file,
    readFileSync(file, "utf8").replace("---\n", `---\n${front}\n`),
  );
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

/** A finished writer task with bad feedback, triaged by curator; `count` of them. */
async function setup(curator: FakeScript = [], count = 1) {
  const writer = Array.from({ length: count }, () => [text("The draft.")]);
  const { runner } = h.setup({ writer, curator });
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
  token = addExternal(h.store.externals, "term").token;
  const transport = new StreamableHTTPClientTransport(
    new URL(`${BASE}/mcp/external`),
    {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
      fetch: async (url, init) => app.request(String(url), init),
    },
  );
  const client = new Client({ name: "test", version: "0" });
  await client.connect(transport);
  const tasks: string[] = [];
  for (let i = 0; i < count; i++) {
    const created = (await call(client, "create_task", {
      agent: "writer",
      input: "Draft the intro.",
    })) as { task_id: string };
    tasks.push(created.task_id);
  }
  // Every writer turn runs before a feedback queues a triage turn behind it.
  for (const _ of tasks) await runner.runOnce();
  const rated: { task: string; fb: string; triage: string }[] = [];
  for (const task of tasks) {
    const given = (await call(client, "give_feedback", {
      task_id: task,
      rating: "bad",
      comment: "No summary.",
    })) as { feedback: { id: string }; triage_task: { task_id: string } };
    const { feedback, triage_task } = given;
    rated.push({ task, fb: feedback.id, triage: triage_task.task_id });
  }
  const { fb, triage } = rated[0] as (typeof rated)[number];
  const note = (over: Record<string, unknown> = {}) => ({
    feedback_id: fb,
    op: "remember",
    scope: "role",
    topic: "drafts",
    note: NOTE,
    description: "How drafts are written",
    ...over,
  });
  return { runner, client, fb, triage, note, rated };
}

/** One tool call of the triage turn, on the real chain, with nothing committed. */
function propose(
  triage: string,
  args: Record<string, unknown>,
  agent = "curator",
  plugins: PluginRoot[] = [],
) {
  const agentsDir = join(h.root, "agents");
  const thread = h.store.tasks.get(triage)?.thread as string;
  const project = fsProject(agentsDir, plugins);
  const gate = prolog(agentsDir, {
    plugins,
    granted: (a, key) => h.store.approvals.grantFor(a, key) !== null,
  }).gate;
  const ctx: ToolCallContext = {
    trigger: enqueue(h.store, {
      thread,
      from: "human",
      to: agent,
      kind: "tell",
      body: "triage",
      hops: 0,
    }),
    spec: project.agents.find(agent) as ToolCallContext["spec"],
    agent: new FsAgentFolderReader({
      dir: join(agentsDir, agent),
      memoryRoot: join(h.root, "data", "memory"),
    }),
    gate,
    features: featuresFor(project),
    ...projectDeps(project),
    tasks: taskApi({
      store: h.store,
      gate,
      project,
      clock: systemClock,
      ...hostPorts,
    }),
    ids: systemIds,
    clock: systemClock,
    toolOffers: new RegistryToolOfferReader(h.store),
    thread: { id: thread, hops: 0, turns: 0 },
    approvals: approvalApi({ store: h.store }),
    audit: (entry) => {
      audited.push(entry);
    },
    outgoing: [],
    questions: [],
    taskOps: [],
    givenReads: new Map(),
  };
  return runTool(
    { id: `c_${Math.random()}`, name: "amend_memory", args },
    ctx,
  ).then((o) => o.content);
}

const notes = (topic = "drafts") =>
  readTopic(join(h.root, "data", "memory", "writer", "role"), topic)?.notes ??
  [];
const actions = (fb: string) => h.store.feedback.get(fb)?.actions ?? [];
const pending = () => h.store.approvals.pending();
const tagged = (fb: string, note = NOTE) => `${note} <!-- msg:${fb} -->`;
/** The store never changes a feedback's agent, so the test writes it directly. */
function rate(fb: string, agent: string) {
  const db = new Database(h.dbPath);
  db.prepare("UPDATE feedback SET agent = ? WHERE id = ?").run(agent, fb);
  db.close();
  expect(h.store.feedback.get(fb)?.agent).toBe(agent);
}

describe("the rated agent's review of a proposed note (ADR 0184)", () => {
  it("writes an accepted note in the same turn, with the grant used as the rated agent's and the review and cost recorded", async () => {
    const curator: FakeScript = [];
    const { runner, fb, triage, note } = await setup(curator);
    curator.push([toolCall("amend_memory", note())], [text("Done.")]);
    const add = vi.spyOn(h.store.approvals, "add");
    const before = h.store.tasks.get(triage)?.costUsd ?? 0;
    await runner.runOnce();

    expect(notes()).toEqual([tagged(fb)]);
    expect(pending()).toEqual([]);
    expect(calls).toHaveLength(1);
    const id = add.mock.calls[0]?.[0].id as string;
    expect(h.store.approvals.get(id)).toMatchObject({
      status: "used",
      decidedBy: "writer",
    });
    expect(actions(fb)).toMatchObject([
      {
        kind: "review",
        op: "remember",
        scope: "role",
        topic: "drafts",
        note: NOTE,
        agent: "writer",
        verdict: "accept",
        reason: "because accept",
        model: "sonnet",
        costUsd: 0.02,
        task: triage,
        at: expect.any(String),
      },
      { kind: "memory", agent: "writer", by: "curator" },
    ]);
    expect(h.store.tasks.get(triage)?.costUsd).toBeCloseTo(before + 0.02);
  });

  it("reviews a different note anew, and says an accepted and written note is already saved", async () => {
    const { fb, triage, note } = await setup();
    await propose(triage, note());
    const other = "Keep intros under five lines.";
    await propose(triage, note({ note: other }));
    expect(calls.map((c) => c.note.text)).toEqual([NOTE, other]);
    expect(notes()).toEqual([tagged(fb), tagged(fb, other)]);
    expect(await propose(triage, note())).toContain("already saved");
    expect(calls).toHaveLength(2);
  });

  it("gives the reviewer the note, the feedback, the rated task and the topic's notes", async () => {
    const { fb, triage, note } = await setup();
    await propose(triage, note());
    const other = "Keep intros under five lines.";
    await propose(triage, note({ note: other }));
    const feedback = h.store.feedback.get(fb);
    expect(calls[1]).toEqual({
      systemPrompt: "You are writer.",
      note: {
        op: "remember",
        scope: "role",
        topic: "drafts",
        text: other,
        description: "How drafts are written",
      },
      feedback: {
        rating: "bad",
        categories: feedback?.categories,
        comment: "No summary.",
        givenBy: feedback?.givenBy,
        source: feedback?.source,
      },
      task: {
        state: "completed",
        input: "Draft the intro.",
        result: "The draft.",
      },
      memory: NOTE,
    });
  });

  it("audits a reject as one deny and says how many tries are left", async () => {
    answers = ["reject"];
    const { triage, note } = await setup();
    expect(await propose(triage, note())).toContain("(tries left: 2)");
    expect(audited).toMatchObject([
      { decision: "deny", rule: "amend_memory/4" },
    ]);
  });

  it("adds the review's cost to the triage task's parent too", async () => {
    const { triage, note } = await setup();
    const parent = seedTask(h.store.tasks, {
      agent: "curator",
      requestedBy: "human",
      input: "Parent.",
    }).id;
    const db = new Database(h.dbPath);
    db.prepare("UPDATE tasks SET parent_task_id = ? WHERE id = ?").run(
      parent,
      triage,
    );
    db.close();
    const before = h.store.tasks.get(triage)?.costUsd ?? 0;
    await propose(triage, note());
    expect(h.store.tasks.get(triage)?.costUsd).toBeCloseTo(before + 0.02);
    expect(h.store.tasks.get(parent)?.costUsd).toBeCloseTo(0.02);
  });

  it("reviews a forget like a remember", async () => {
    const { triage, note } = await setup();
    await propose(triage, note());
    await propose(triage, note({ op: "forget" }));
    expect(calls.map((c) => c.note.op)).toEqual(["remember", "forget"]);
    expect(notes()).toEqual([]);
    expect(pending()).toEqual([]);
  });

  it("shows the reviewer the whole note a forget fragment matches, and removes only that one", async () => {
    const { fb, triage, note } = await setup();
    const full = "Keep intros under five lines.";
    const last = "Name the reader first.";
    for (const n of [NOTE, full, last])
      await propose(triage, note({ note: n }));
    await propose(triage, note({ op: "forget", note: "five lines" }));
    expect(calls[3]?.note.text).toBe(full);
    expect(notes()).toEqual([tagged(fb), tagged(fb, last)]);
  });

  it.each([
    ["no note", "footnotes"],
    ["two notes", "every intro"],
  ])(
    "refuses, asking no one, a forget that matches %s",
    async (_, fragment) => {
      const { fb, triage, note } = await setup();
      const other = "Keep every intro under five lines.";
      const first = "Start every intro with the reader.";
      await propose(triage, note({ note: first }));
      await propose(triage, note({ note: other }));
      const out = await propose(triage, note({ op: "forget", note: fragment }));
      expect(out).toMatch(/^error: .*one note/);
      expect(calls).toHaveLength(2);
      expect(actions(fb)).not.toContainEqual(
        expect.objectContaining({ kind: "review", op: "forget" }),
      );
      expect(pending()).toEqual([]);
      expect(notes()).toEqual([tagged(fb, first), tagged(fb, other)]);
      expect(audited.at(-1)).toMatchObject({
        decision: "deny",
        rule: "amend_memory/4",
      });
    },
  );

  it("reviews a project-scope note", async () => {
    const repo = join(h.root, "repo");
    gitRepo(repo);
    const { fb, triage, note } = await setup();
    // Only an agent on the claude-code route may name a workspace.
    patch("writer", `route: claude-code\nworkspace: ${repo}`);
    const out = await propose(triage, note({ scope: "project" }));
    expect(calls).toMatchObject([{ note: { scope: "project" } }]);
    expect(out).toContain(fb);
    expect(actions(fb)).toMatchObject([
      { kind: "review", scope: "project", verdict: "accept" },
      { kind: "memory", scope: "project" },
    ]);
    expect(pending()).toEqual([]);
  });

  it("tells the caller why a note was rejected, writes nothing, and keeps the answer for the same note", async () => {
    answers = ["reject"];
    const { fb, triage, note } = await setup();
    expect(await propose(triage, note())).toContain("because reject");
    expect(h.store.approvals.open()).toEqual([]);
    expect(notes()).toEqual([]);
    expect(actions(fb)).toMatchObject([{ kind: "review", verdict: "reject" }]);
    expect(await propose(triage, note())).toContain("because reject");
    expect(calls).toHaveLength(1);
  });

  it("refuses a fourth note after 3 rejections without a call", async () => {
    answers = ["reject", "reject", "reject"];
    const { triage, note } = await setup();
    for (const n of ["One.", "Two.", "Three."])
      await propose(triage, note({ note: n }));
    expect(await propose(triage, note({ note: "Four." }))).toContain(
      "rejected",
    );
    expect(calls).toHaveLength(3);
    expect(h.store.approvals.open()).toEqual([]);
    expect(notes()).toEqual([]);
  });

  it.each(["unsure", "failed"] as const)(
    "asks the human on %s, shows the review, and writes on the retry without a second call",
    async (verdict) => {
      answers = [verdict];
      const { fb, triage, note } = await setup();
      await propose(triage, note());
      expect(pending()).toMatchObject([
        {
          args: {
            review: { by: "writer", verdict, reason: `because ${verdict}` },
          },
        },
      ]);
      expect(notes()).toEqual([]);
      decideApproval(
        { store: h.store, tasks: taskPorts(h.store) },
        pending()[0]?.id as string,
        true,
      );
      await propose(triage, note());
      expect(notes()).toEqual([tagged(fb)]);
      expect(calls).toHaveLength(1);
    },
  );

  it("asks the human without a review when there is no reviewer", async () => {
    h.noteReviewer = undefined;
    const { fb, triage, note } = await setup();
    await propose(triage, note());
    expect(pending()).toHaveLength(1);
    expect(actions(fb)).toEqual([]);
    expect(notes()).toEqual([]);
    // Control: with a reviewer again, another note is reviewed.
    h.noteReviewer = fake;
    await propose(triage, note({ note: "Another." }));
    expect(calls).toHaveLength(1);
  });

  it("asks the human, not the rated agent, about a note the human rejected", async () => {
    answers = ["unsure"];
    const { triage, note } = await setup();
    await propose(triage, note());
    const first = pending()[0]?.id as string;
    decideApproval({ store: h.store, tasks: taskPorts(h.store) }, first, false);
    await propose(triage, note());
    expect(calls).toHaveLength(1);
    expect(pending()).toHaveLength(1);
    expect(pending()[0]?.id).not.toBe(first);
    expect(notes()).toEqual([]);
  });

  it("asks the human, not the rated agent, about a rejected forget quoted with another fragment", async () => {
    const { fb, triage, note } = await setup();
    const full = "Keep intros under five lines.";
    await propose(triage, note({ note: full }));
    answers = ["unsure"];
    await propose(triage, note({ op: "forget", note: "five lines" }));
    const first = pending()[0]?.id as string;
    decideApproval({ store: h.store, tasks: taskPorts(h.store) }, first, false);
    await propose(triage, note({ op: "forget", note: "under five lines" }));
    expect(calls).toHaveLength(2);
    expect(notes()).toEqual([tagged(fb, full)]);
    expect(pending()).toHaveLength(1);
    expect(pending()[0]?.id).not.toBe(first);
    expect(actions(fb)).toContainEqual(
      expect.objectContaining({ kind: "review", op: "forget", note: full }),
    );
  });

  it("reviews one of two parallel proposals and tells the other to call again", async () => {
    const { triage, note } = await setup();
    let release = () => {};
    const held = new Promise<void>((r) => {
      release = r;
    });
    answers = [() => held.then(() => "accept" as const)];
    const first = propose(triage, note());
    const second = propose(triage, note({ note: "Another." }));
    expect(await second).toContain(
      "a note is under review; call again after it",
    );
    release();
    await first;
    expect(calls).toHaveLength(1);
    await propose(triage, note({ note: "Another." }));
    expect(calls).toHaveLength(2);
  });

  it("grants and writes nothing when the triage task is cancelled during the review", async () => {
    const { client, fb, triage, note } = await setup();
    answers = [
      async () => {
        await call(client, "cancel_task", { task_id: triage });
        expect(h.store.tasks.get(triage)?.state).toBe("canceled");
        return "accept";
      },
    ];
    await propose(triage, note());
    expect(calls).toHaveLength(1);
    expect(h.store.approvals.open()).toEqual([]);
    expect(notes()).toEqual([]);
    expect(actions(fb).filter((a) => a.kind === "memory")).toEqual([]);
  });

  it("removes nothing when the note a forget matches changes during the review", async () => {
    const { fb, triage, note } = await setup();
    await propose(triage, note({ note: "Keep intros under five lines." }));
    const changed = tagged(fb, "Keep titles under five lines.");
    answers = [
      async () => {
        const dir = join(h.root, "data", "memory", "writer", "role");
        const topic = readTopic(dir, "drafts");
        if (topic) writeTopic(dir, { ...topic, notes: [changed] });
        return "accept";
      },
    ];
    const out = await propose(
      triage,
      note({ op: "forget", note: "five lines" }),
    );
    expect(out).toMatch(/^error: .*changed/);
    expect(notes()).toEqual([changed]);
    expect(h.store.approvals.open()).toEqual([]);
    expect(actions(fb)).not.toContainEqual(
      expect.objectContaining({ kind: "memory", op: "forget" }),
    );
  });

  it("makes no call for a caller without handles_feedback", async () => {
    const { triage, note } = await setup();
    await propose(triage, note(), "planner");
    expect(calls).toEqual([]);
    expect(notes()).toEqual([]);
    await propose(triage, note()); // control: the feedback agent's call is reviewed
    expect(calls).toHaveLength(1);
  });

  it("makes no call when the rated agent is the feedback agent", async () => {
    const { fb, triage, note } = await setup();
    rate(fb, "curator");
    await propose(triage, note());
    expect(calls).toEqual([]);
    expect(h.store.approvals.open()).toEqual([]);
    rate(fb, "writer");
    await propose(triage, note()); // control
    expect(calls).toHaveLength(1);
  });

  it("makes no call when the rated agent is missing", async () => {
    const { fb, triage, note } = await setup();
    rate(fb, "nobody");
    await propose(triage, note());
    expect(calls).toEqual([]);
    expect(h.store.approvals.open()).toEqual([]);
    rate(fb, "writer");
    await propose(triage, note()); // control
    expect(calls).toHaveLength(1);
  });

  it("reviews a plugin's agent as it does a native one", async () => {
    const repoDir = join(
      import.meta.dirname,
      "..",
      "fixtures",
      "plugins",
      "audio",
    );
    const audio: PluginRoot = {
      definitionsDir: join(repoDir, ".agentbus"),
      repoDir,
      serverRoot: h.root,
    };
    const { fb, triage, note } = await setup();
    rate(fb, "audio.mixer");
    await propose(triage, note(), "curator", [audio]);
    rate(fb, "writer");
    await propose(triage, note({ note: "Another." }));
    expect(calls.map((c) => c.systemPrompt)).toEqual([
      fsProject(join(h.root, "agents"), [audio]).agents.find("audio.mixer")
        ?.systemPrompt,
      "You are writer.",
    ]);
    expect(pending()).toEqual([]);
  });

  it("creates no task, message or turn for a review", async () => {
    const { triage, note } = await setup();
    const db = new Database(h.dbPath, { readonly: true });
    const count = () =>
      ["tasks", "messages", "turns"].map((t) =>
        db.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get(),
      );
    let during: unknown[] = [];
    answers = [
      async () => {
        during = count();
        return "accept";
      },
    ];
    await propose(triage, note());
    expect(calls).toHaveLength(1);
    expect(count()).toEqual(during);
    db.close();
  });

  it("asks for a description before reviewing a note on a new topic", async () => {
    const { fb, triage, note } = await setup();
    const bare = note({ topic: "other", description: undefined });
    expect(await propose(triage, bare)).toContain("give it a description");
    expect(calls).toEqual([]);
    expect(h.store.approvals.open()).toEqual([]);
    expect(actions(fb)).toEqual([]);
    await propose(triage, note({ topic: "other" }));
    expect(calls).toHaveLength(1);
    expect(pending()).toEqual([]);
    expect(notes("other")).toEqual([tagged(fb)]);
  });

  it.each([
    ["a msg tag", "Always X. <!-- msg:a -->"],
    [
      "stacked msg tags and trailing spaces",
      "Always X. <!-- msg:a --> <!-- msg:b -->   ",
    ],
  ])(
    "asks the human, not the rated agent, about a rejected note proposed again with %s",
    async (_, again) => {
      answers = ["unsure"];
      const { triage, note } = await setup();
      await propose(triage, note({ note: "Always X." }));
      const first = pending()[0]?.id as string;
      decideApproval(
        { store: h.store, tasks: taskPorts(h.store) },
        first,
        false,
      );
      await propose(triage, note({ note: again }));
      expect(calls).toHaveLength(1);
      expect(pending()).toMatchObject([{ args: { note: "Always X." } }]);
      expect(pending()[0]?.id).not.toBe(first);
      expect(notes()).toEqual([]);
    },
  );

  it("strips every msg tag from a note before it is reviewed, recorded and written", async () => {
    const { fb, triage, note } = await setup();
    await propose(
      triage,
      note({ note: "Always X. <!-- msg:a --> <!-- msg:b -->  " }),
    );
    expect(notes()).toEqual([tagged(fb, "Always X.")]);
    expect(actions(fb)).toContainEqual(
      expect.objectContaining({ kind: "review", note: "Always X." }),
    );
  });

  it("refuses, asking no one, a note that is only msg tags", async () => {
    const { fb, triage, note } = await setup();
    const out = await propose(
      triage,
      note({ note: "<!-- msg:a --> <!-- msg:b -->" }),
    );
    expect(out).toMatch(/^error:/);
    expect(calls).toEqual([]);
    expect(h.store.approvals.open()).toEqual([]);
    expect(actions(fb)).toEqual([]);
    expect(notes()).toEqual([]);
  });

  it("opens no second card for a forget of a note whose forget already waits", async () => {
    const { fb, triage, note } = await setup();
    const full = "Keep intros under five lines.";
    await propose(triage, note({ note: full }));
    answers = ["unsure"];
    await propose(triage, note({ op: "forget", note: "five lines" }));
    const first = pending()[0]?.id as string;
    const out = await propose(
      triage,
      note({ op: "forget", note: "under five lines" }),
    );
    expect(out).toMatch(/^error:.*already waits/);
    expect(pending().map((a) => a.id)).toEqual([first]);
    expect(calls).toHaveLength(2);
    expect(notes()).toEqual([tagged(fb, full)]);
  });

  it("removes the note once the waiting forget is approved, leaving no other card", async () => {
    const { triage, note } = await setup();
    await propose(triage, note({ note: "Keep intros under five lines." }));
    answers = ["unsure"];
    await propose(triage, note({ op: "forget", note: "five lines" }));
    const first = pending()[0]?.id as string;
    await propose(triage, note({ op: "forget", note: "under five lines" }));
    decideApproval({ store: h.store, tasks: taskPorts(h.store) }, first, true);
    await propose(triage, note({ op: "forget", note: "five lines" }));
    expect(notes()).toEqual([]);
    expect(pending()).toEqual([]);
    expect(calls).toHaveLength(2);
  });

  it("opens no second card for a waiting forget that has no review", async () => {
    const { fb, triage, note } = await setup();
    const full = "Keep intros under five lines.";
    await propose(triage, note({ note: full }));
    h.noteReviewer = undefined;
    await propose(triage, note({ op: "forget", note: "five lines" }));
    const first = pending()[0]?.id as string;
    const out = await propose(
      triage,
      note({ op: "forget", note: "under five lines" }),
    );
    expect(out).toMatch(/^error:.*already waits/);
    expect(pending().map((a) => a.id)).toEqual([first]);
    expect(calls).toHaveLength(1);
    expect(notes()).toEqual([tagged(fb, full)]);
  });

  it("reviews a forget of another note in the topic while one forget waits", async () => {
    const { fb, triage, note } = await setup();
    const full = "Keep intros under five lines.";
    await propose(triage, note({ note: full }));
    await propose(triage, note());
    answers = ["unsure", "unsure"];
    await propose(triage, note({ op: "forget", note: "five lines" }));
    await propose(triage, note({ op: "forget", note: "one-line summary" }));
    expect(calls).toHaveLength(4);
    expect(pending()).toHaveLength(2);
    expect(notes()).toEqual([tagged(fb, full), tagged(fb)]);
  });

  it("reviews a forget of the same note in another topic while one forget waits", async () => {
    const { fb, triage, note } = await setup();
    const full = "Keep intros under five lines.";
    await propose(triage, note({ note: full }));
    await propose(triage, note({ topic: "other", note: full }));
    answers = ["unsure", "unsure"];
    const forget = { op: "forget", note: "five lines" };
    await propose(triage, note(forget));
    const out = await propose(triage, note({ ...forget, topic: "other" }));
    expect(out).not.toContain("already waits");
    expect(calls).toHaveLength(4);
    expect(pending().map((a) => a.args.topic)).toEqual(["drafts", "other"]);
    expect(notes()).toEqual([tagged(fb, full)]);
    expect(notes("other")).toEqual([tagged(fb, full)]);
  });

  it("reviews a forget of the same note in another project while one forget waits", async () => {
    const { rated, note } = await setup([], 2);
    const [a, b] = rated as [(typeof rated)[number], (typeof rated)[number]];
    // Each rated task worked in its own repo, so each has its own project notes.
    const db = new Database(h.dbPath);
    const move = db.prepare("UPDATE tasks SET workspace = ? WHERE id = ?");
    move.run(gitRepo(join(h.root, "app-a")), a.task);
    move.run(gitRepo(join(h.root, "app-b")), b.task);
    db.close();
    const inProject = (name: string) => {
      const mem = join(h.root, "data", "memory", "writer", "projects");
      return readTopic(join(mem, name), "drafts")?.notes ?? [];
    };
    const full = "Keep intros under five lines.";
    const inB = (over: Record<string, unknown>) =>
      note({ feedback_id: b.fb, scope: "project", ...over });
    await propose(a.triage, note({ scope: "project", note: full }));
    await propose(b.triage, inB({ note: full }));
    expect(inProject("app-a")).toEqual([tagged(a.fb, full)]);
    expect(inProject("app-b")).toEqual([tagged(b.fb, full)]);
    answers = ["unsure", "unsure"];
    await propose(
      a.triage,
      note({ scope: "project", op: "forget", note: "five lines" }),
    );
    // Another fragment, so the two calls do not share an action key.
    const out = await propose(
      b.triage,
      inB({ op: "forget", note: "under five lines" }),
    );
    expect(out).not.toContain("already waits");
    expect(calls).toHaveLength(4);
    expect(pending().map((p) => p.args.feedbackId)).toEqual([a.fb, b.fb]);
    expect(inProject("app-a")).toEqual([tagged(a.fb, full)]);
    expect(inProject("app-b")).toEqual([tagged(b.fb, full)]);
  });

  it("opens a card per feedback for the same forget fragment in two projects", async () => {
    const { rated, note } = await setup([], 2);
    const [a, b] = rated as [(typeof rated)[number], (typeof rated)[number]];
    const db = new Database(h.dbPath);
    const move = db.prepare("UPDATE tasks SET workspace = ? WHERE id = ?");
    move.run(gitRepo(join(h.root, "app-a")), a.task);
    move.run(gitRepo(join(h.root, "app-b")), b.task);
    db.close();
    const inProject = (name: string) => {
      const mem = join(h.root, "data", "memory", "writer", "projects");
      return readTopic(join(mem, name), "drafts")?.notes ?? [];
    };
    const full = "Keep intros under five lines.";
    const project = (fb: string, over: Record<string, unknown>) =>
      note({ feedback_id: fb, scope: "project", ...over });
    await propose(a.triage, project(a.fb, { note: full }));
    await propose(b.triage, project(b.fb, { note: full }));
    answers = ["unsure", "unsure"];
    const forget = { op: "forget", note: "five lines" };
    await propose(a.triage, project(a.fb, forget));
    await propose(b.triage, project(b.fb, forget));
    expect(pending().map((p) => p.args.feedbackId)).toEqual([a.fb, b.fb]);
    expect(inProject("app-a")).toEqual([tagged(a.fb, full)]);
    expect(inProject("app-b")).toEqual([tagged(b.fb, full)]);
  });

  it("lets an approval for one feedback's remember not cover the same remember of another", async () => {
    const { rated, note } = await setup([], 2);
    const [a, b] = rated as [(typeof rated)[number], (typeof rated)[number]];
    const inB = note({ feedback_id: b.fb });
    answers = ["unsure", "unsure"];
    await propose(a.triage, note());
    await propose(b.triage, inB);
    expect(pending().map((p) => p.args.feedbackId)).toEqual([a.fb, b.fb]);
    const [first, second] = pending().map((p) => p.id) as [string, string];
    decideApproval({ store: h.store, tasks: taskPorts(h.store) }, first, true);
    await propose(b.triage, inB);
    expect(notes()).toEqual([]);
    expect(pending().map((p) => p.id)).toEqual([second]);
    await propose(a.triage, note());
    expect(notes()).toEqual([tagged(a.fb)]);
  });

  it("leaves a feedback's card waiting when another feedback's review accepts the same remember", async () => {
    const { rated, note } = await setup([], 2);
    const [a, b] = rated as [(typeof rated)[number], (typeof rated)[number]];
    let release = () => {};
    const held = new Promise<void>((r) => {
      release = r;
    });
    answers = [() => held.then(() => "accept" as const), "unsure"];
    const second = propose(b.triage, note({ feedback_id: b.fb }));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await propose(a.triage, note());
    const card = pending()[0]?.id as string;
    release();
    await second;
    expect(h.store.approvals.get(card)).toMatchObject({
      status: "pending",
      args: { feedbackId: a.fb },
    });
    expect(pending().map((p) => p.id)).toEqual([card]);
    expect(notes()).toEqual([tagged(b.fb)]);
  });

  it("tells another feedback that the same forget fragment already waits", async () => {
    const { rated, note } = await setup([], 2);
    const [a, b] = rated as [(typeof rated)[number], (typeof rated)[number]];
    const full = "Keep intros under five lines.";
    await propose(a.triage, note({ note: full }));
    answers = ["unsure"];
    const forget = { op: "forget", note: "five lines" };
    await propose(a.triage, note(forget));
    const first = pending()[0]?.id as string;
    const out = await propose(b.triage, note({ feedback_id: b.fb, ...forget }));
    expect(out).toMatch(/^error:.*already waits/);
    expect(pending().map((p) => p.id)).toEqual([first]);
    expect(pending()[0]?.args.feedbackId).toBe(a.fb);
    expect(calls).toHaveLength(2);
    expect(notes()).toEqual([tagged(a.fb, full)]);
  });

  /** A call that failed is no accept: nothing granted, recorded or written. */
  function nothingAccepted(fb: string) {
    expect(notes()).toEqual([]);
    expect(h.store.approvals.open()).toEqual([]);
    expect(actions(fb)).toEqual([]);
  }

  it("reviews the same note again after preparing its review threw", async () => {
    const { fb, triage, note } = await setup();
    const get = h.store.feedback.get.bind(h.store.feedback);
    // Only the review's input reads the categories.
    const broken = vi
      .spyOn(h.store.feedback, "get")
      .mockImplementation((id) => {
        const found = get(id);
        return (
          found &&
          Object.defineProperty({ ...found }, "categories", {
            get: () => {
              throw new Error("boom");
            },
          })
        );
      });
    await expect(propose(triage, note())).rejects.toThrow("boom");
    broken.mockRestore();
    expect(calls).toEqual([]);
    nothingAccepted(fb);
    expect(await propose(triage, note())).not.toContain("under review");
    expect(calls).toHaveLength(1);
    expect(notes()).toEqual([tagged(fb)]);
  });

  it("reviews the same note again after the reviewer threw synchronously", async () => {
    let thrown = false;
    h.noteReviewer = {
      review(input) {
        if (thrown) return fake.review(input);
        thrown = true;
        throw new Error("boom");
      },
    };
    const { fb, triage, note } = await setup();
    await expect(propose(triage, note())).rejects.toThrow("boom");
    nothingAccepted(fb);
    expect(await propose(triage, note())).not.toContain("under review");
    expect(calls).toHaveLength(1);
    expect(notes()).toEqual([tagged(fb)]);
  });

  it("reviews the same note again after the reviewer's promise rejected", async () => {
    answers = [() => Promise.reject(new Error("boom"))];
    const { fb, triage, note } = await setup();
    await expect(propose(triage, note())).rejects.toThrow("boom");
    nothingAccepted(fb);
    expect(await propose(triage, note())).not.toContain("under review");
    expect(calls).toHaveLength(2);
    expect(notes()).toEqual([tagged(fb)]);
  });
});
