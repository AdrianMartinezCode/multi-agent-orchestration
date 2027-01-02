import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FsAgentFolderReader } from "../../src/adapters/out/definitions/fs-agent-folder.reader.ts";
import { RegistryToolOfferReader } from "../../src/adapters/out/registry/registry-tool-offer.reader.ts";
import { systemIds } from "../../src/adapters/out/system/ids.ts";
import { runTool } from "../../src/core/engine/tool-call/run-tool.ts";
import type { ToolCallContext } from "../../src/core/engine/tool-call/tool-call-context.ts";
import { FEEDBACK_CLI } from "../../src/features/feedback/adapters/in/cli/feedback.commands.ts";
import { ClaudeNoteReviewerGateway } from "../../src/features/feedback/adapters/out/claude/claude-note-reviewer.gateway.ts";
import type {
  NoteReview,
  NoteReviewInput,
} from "../../src/features/feedback/domain/model/note-review.ts";
import { wireFeatures } from "../../src/main/features.ts";
import { feedbackGatewaysModule } from "../../src/main/feedback-gateways.module.ts";
import { systemClock } from "../clock.ts";
import { Harness, text } from "../harness.ts";
import { hostPorts } from "../ports.ts";
import { prolog } from "../prolog.ts";
import { fsProject, projectDeps } from "../support/agents.ts";
import { createApp } from "../support/app.ts";
import { addExternal } from "../support/externals.ts";
import { readTopic } from "../support/memory.ts";
import { enqueue } from "../support/messages.ts";
import { approvalApi, featuresApi, taskApi } from "../support/tasks.ts";

/** What the stand-in for the Claude reviewer was asked: no test starts `claude`. */
const claude = vi.hoisted(() => {
  // The setup file loaded the features with the real reviewer; load them again.
  vi.resetModules();
  return { calls: [] as unknown[] };
});
vi.mock(
  "../../src/features/feedback/adapters/out/claude/claude-note-reviewer.gateway.ts",
  async (original) => ({
    ...(await original<object>()),
    // A class, so `new` can call it.
    ClaudeNoteReviewerGateway: vi.fn(
      class {
        async review(input: unknown) {
          claude.calls.push(input);
          return {
            verdict: "accept",
            reason: "because claude",
            model: "sonnet",
            costUsd: 0.02,
          };
        }
      },
    ),
  }),
);

wireFeatures();

const BASE = "http://127.0.0.1:7777";
const NOTE = "End every intro with a one-line summary.";

let h: Harness;

beforeEach(() => {
  h = new Harness();
  claude.calls.length = 0;
});
afterEach(() => h.cleanup());

/** What the server gives the features when it starts. */
const start = () => {
  h.noteReviewer = feedbackGatewaysModule().noteReviewer;
};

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
  const token = addExternal(h.store.externals, "term").token;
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
  const project = fsProject(agentsDir, []);
  const gate = prolog(agentsDir, {
    plugins: [],
    granted: (a, key) => h.store.approvals.grantFor(a, key) !== null,
  }).gate;
  const ctx: ToolCallContext = {
    trigger: enqueue(h.store, {
      thread,
      from: "human",
      to: "curator",
      kind: "tell",
      body: "triage",
      hops: 0,
    }),
    spec: project.agents.find("curator") as ToolCallContext["spec"],
    agent: new FsAgentFolderReader({
      dir: join(agentsDir, "curator"),
      memoryRoot: join(h.root, "data", "memory"),
    }),
    gate,
    features: featuresApi({
      store: h.store,
      project,
      noteReviewer: h.noteReviewer,
    }),
    ...projectDeps(project),
    tasks: taskApi({
      store: h.store,
      gate,
      project,
      clock: systemClock,
      ...hostPorts,
    }),
    toolOffers: new RegistryToolOfferReader(h.store),
    ids: systemIds,
    clock: systemClock,
    thread: { id: thread, hops: 0, turns: 0 },
    approvals: approvalApi({ store: h.store }),
    audit: () => {},
    outgoing: [],
    questions: [],
    taskOps: [],
    givenReads: new Map(),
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
  it("reviews a note with the Claude reviewer the server gives when it starts", async () => {
    expect(vi.isMockFunction(ClaudeNoteReviewerGateway)).toBe(true);
    start();
    const { fb, triage } = await setup();
    await propose(fb, triage);

    expect(claude.calls).toHaveLength(1);
    expect(pending()).toEqual([]);
    expect(notes()).toEqual([`${NOTE} <!-- msg:${fb} -->`]);
  });

  it("has no reviewer without a started server, so the human is asked", async () => {
    const { fb, triage } = await setup();
    await propose(fb, triage);

    expect(pending()).toHaveLength(1);
    expect(claude.calls).toEqual([]);
    expect(notes()).toEqual([]);
  });

  it("reviews with whatever reviewer the features are given", async () => {
    const calls: NoteReviewInput[] = [];
    h.noteReviewer = {
      async review(input): Promise<NoteReview> {
        calls.push(input);
        return {
          verdict: "unsure",
          reason: "because pinned",
          model: "sonnet",
          costUsd: null,
        };
      },
    };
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
        features: featuresApi({
          store: h.store,
          project: fsProject(join(h.root, "agents")),
        }),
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
