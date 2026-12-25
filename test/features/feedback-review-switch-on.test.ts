import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FsAgent } from "../../src/adapters/definitions/agents.ts";
import { fsDefinitions } from "../../src/adapters/definitions/definitions.ts";
import { createApp } from "../../src/adapters/http/app.ts";
import { systemIds } from "../../src/adapters/system/ids.ts";
import { type ActContext, runTool } from "../../src/core/app/act.ts";
import { createClaudeReviewer } from "../../src/features/feedback/adapters/claude-reviewer.ts";
import { FEEDBACK_CLI } from "../../src/features/feedback/adapters/cli.ts";
import type {
  NoteReview,
  NoteReviewInput,
} from "../../src/features/feedback/app/note-review.ts";
import { setNoteReviewer } from "../../src/features/feedback/app/review-step.ts";
import { feedback } from "../../src/features/feedback/index.ts";
import { readTopic } from "../../src/features/memory/app/files.ts";
import { systemClock } from "../clock.ts";
import { Harness, text } from "../harness.ts";
import { hostPorts } from "../ports.ts";
import { prolog } from "../prolog.ts";

/** What the stand-in for the Claude reviewer was asked: no test starts `claude`. */
const claude = vi.hoisted(() => ({ calls: [] as unknown[] }));
vi.mock(
  "../../src/features/feedback/adapters/claude-reviewer.ts",
  async (original) => ({
    ...(await original<object>()),
    createClaudeReviewer: vi.fn(() => ({
      async review(input: unknown) {
        claude.calls.push(input);
        return {
          verdict: "accept",
          reason: "because claude",
          model: "sonnet",
          costUsd: 0.02,
        };
      },
    })),
  }),
);

const BASE = "http://127.0.0.1:7777";
const NOTE = "End every intro with a one-line summary.";

let h: Harness;

beforeEach(() => {
  h = new Harness();
  claude.calls.length = 0;
});
afterEach(() => h.cleanup());

/** What the server does when it starts. */
const start = () =>
  feedback.onStart?.({} as Parameters<NonNullable<typeof feedback.onStart>>[0]);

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
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const res = await client.callTool({ name, arguments: args });
  return JSON.parse((res.content as { text: string }[])[0]?.text ?? "");
}

/** A finished writer task with bad feedback, triaged by curator. */
async function setup() {
  const { runner } = h.setup({ writer: [[text("The draft.")]], curator: [] });
  patch("writer", "accepts_tasks_from: [external:term]");
  patch(
    "curator",
    'handles_feedback: true\naccepts_tasks_from: ["human", "external:*"]',
  );
  const agentsDir = join(h.root, "agents");
  const app = createApp({
    ids: systemIds,
    clock: systemClock,
    store: h.store,
    agentsDir,
    token: "page-token",
    port: 7777,
    ...prolog(agentsDir),
  });
  const token = h.store.externals.add("term").token;
  const transport = new StreamableHTTPClientTransport(
    new URL(`${BASE}/mcp/external`),
    {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
      fetch: async (url, init) => app.request(String(url), init),
    },
  );
  const client = new Client({ name: "test", version: "0" });
  await client.connect(transport);
  const created = (await call(client, "create_task", {
    agent: "writer",
    input: "Draft the intro.",
  })) as { task_id: string };
  await runner.runOnce();
  const given = (await call(client, "give_feedback", {
    task_id: created.task_id,
    rating: "bad",
    comment: "No summary.",
  })) as { feedback: { id: string }; triage_task: { task_id: string } };
  return { fb: given.feedback.id, triage: given.triage_task.task_id };
}

/** The triage turn's `amend_memory` call for the note, on the real chain. */
function propose(fb: string, triage: string) {
  const agentsDir = join(h.root, "agents");
  const thread = h.store.tasks.get(triage)?.thread as string;
  const definitions = fsDefinitions(agentsDir, []);
  const ctx: ActContext = {
    trigger: h.store.enqueue({
      thread,
      from: "human",
      to: "curator",
      kind: "tell",
      body: "triage",
      hops: 0,
    }),
    spec: definitions.spec("curator") as ActContext["spec"],
    agent: new FsAgent({
      dir: join(agentsDir, "curator"),
      memoryRoot: join(h.root, "data", "memory"),
    }),
    gate: prolog(agentsDir, {
      plugins: [],
      granted: (a, key) => h.store.approvals.grantFor(a, key) !== null,
    }).gate,
    workspace: hostPorts.workspace,
    definitions,
    ids: systemIds,
    clock: systemClock,
    thread: { id: thread, hops: 0, turns: 0 },
    approvals: { store: h.store, actionKey: hostPorts.actionKey },
    audit: () => {},
    outgoing: [],
    questions: [],
    taskOps: [],
  };
  return runTool(
    {
      id: "c_note",
      name: "amend_memory",
      args: {
        feedback_id: fb,
        op: "remember",
        scope: "role",
        topic: "drafts",
        note: NOTE,
        description: "How drafts are written",
      },
    },
    ctx,
  );
}

const notes = () =>
  readTopic(join(h.root, "data", "memory", "writer", "role"), "drafts")
    ?.notes ?? [];
const pending = () => h.store.approvals.pending();

describe("switching on the note review (ADR 0184)", () => {
  // Stays first: nothing in this file may have set a reviewer yet.
  it("reviews a note with the Claude reviewer when the server starts and none was set", async () => {
    expect(vi.isMockFunction(createClaudeReviewer)).toBe(true);
    start();
    const { fb, triage } = await setup();
    await propose(fb, triage);

    expect(claude.calls).toHaveLength(1);
    expect(pending()).toEqual([]);
    expect(notes()).toEqual([`${NOTE} <!-- msg:${fb} -->`]);
  });

  it("keeps a pinned null reviewer when the server starts, so the human is asked", async () => {
    setNoteReviewer(null);
    start();
    const { fb, triage } = await setup();
    await propose(fb, triage);

    expect(pending()).toHaveLength(1);
    expect(claude.calls).toEqual([]);
    expect(notes()).toEqual([]);
  });

  it("keeps a pinned other reviewer when the server starts", async () => {
    const calls: NoteReviewInput[] = [];
    setNoteReviewer({
      async review(input): Promise<NoteReview> {
        calls.push(input);
        return {
          verdict: "unsure",
          reason: "because pinned",
          model: "sonnet",
          costUsd: null,
        };
      },
    });
    start();
    const { fb, triage } = await setup();
    await propose(fb, triage);

    expect(calls).toHaveLength(1);
    expect(claude.calls).toEqual([]);
    expect(pending()).toHaveLength(1);
  });

  it("prints one line per review under its feedback in `cli feedback`, and none for other actions", async () => {
    const { fb, triage } = await setup();
    const at = new Date().toISOString();
    const note = {
      scope: "role" as const,
      topic: "style",
      note: NOTE,
      agent: "coder",
      at,
    };
    const review = {
      ...note,
      kind: "review" as const,
      model: "sonnet",
      costUsd: 0.02,
      task: triage,
    };
    h.store.feedback.addAction(fb, {
      ...review,
      op: "remember",
      verdict: "reject",
      reason: "too loose",
    });
    h.store.feedback.addAction(fb, {
      ...note,
      kind: "memory",
      op: "remember",
      by: "curator",
    });
    h.store.feedback.addAction(fb, {
      kind: "task",
      taskId: triage,
      agent: "coder",
      by: "curator",
      at,
    });
    h.store.feedback.addAction(fb, {
      ...review,
      op: "forget",
      verdict: "accept",
      reason: "it is\n\tstale   now",
    });

    const out: string[] = [];
    await FEEDBACK_CLI.run(
      {
        store: h.store,
        json: false,
        out: (line: string) => out.push(line),
      } as unknown as Parameters<typeof FEEDBACK_CLI.run>[0],
      [],
    );

    expect(out[0]).toContain(fb);
    expect(
      out.slice(1).filter((line) => !line.startsWith("    comment:")),
    ).toEqual([
      "    review: coder reject remember role/style: too loose",
      "    review: coder accept forget role/style: it is stale now",
    ]);
  });
});
