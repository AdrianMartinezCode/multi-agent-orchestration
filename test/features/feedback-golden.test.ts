// Records how feedback (ADR 0126) behaves today, before it moves into
// src/features/feedback/ (feature modules phase 2). GOLDEN_RECORD=1 rewrites
// test/features/feedback-golden.json (then run pnpm lint --write to format
// it); otherwise any difference fails.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import Database from "better-sqlite3";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, it } from "vitest";
import { main, usage } from "../../src/adapters/cli/main.ts";
import { FsAgent as Agent } from "../../src/adapters/definitions/agents.ts";
import { createApp } from "../../src/adapters/http/app.ts";
import { noticeInstructions } from "../../src/adapters/mcp/external-notices.ts";
import { agentFacts } from "../../src/adapters/swipl/facts.ts";
import { systemIds } from "../../src/adapters/system/ids.ts";
import { pendingNotices, subscribe } from "../../src/core/app/notices.ts";
import { agentToolSpecs } from "../../src/core/app/tools.ts";
import { registry } from "../../src/features/registry.ts";
import { systemClock } from "../clock.ts";
import { Harness, text } from "../harness.ts";
import { prolog } from "../prolog.ts";
import { golden, Masker, sameNames } from "./golden.ts";

const BASE = "http://127.0.0.1:7777";
const check = golden(join(import.meta.dirname, "feedback-golden.json"));

let h: Harness;
let app: Hono;
let token: string;
let m: Masker;
let runner: { runOnce(): Promise<unknown> };

function patch(id: string, front: string) {
  const file = join(h.root, "agents", id, "agent.md");
  writeFileSync(
    file,
    readFileSync(file, "utf8").replace("---\n", `---\n${front}\n`),
  );
}

beforeEach(() => {
  h = new Harness();
  m = new Masker(h.root);
  ({ runner } = h.setup({ writer: [[text("The draft.")]], curator: [] }));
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
});
afterEach(() => h.cleanup());

async function connect(): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(
    new URL(`${BASE}/mcp/external`),
    {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
      fetch: async (url, init) => app.request(String(url), init),
    },
  );
  const client = new Client({ name: "golden", version: "0" });
  await client.connect(transport);
  return client;
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<unknown> {
  const res = await client.callTool({ name, arguments: args });
  const body = (res.content as { text: string }[])[0]?.text ?? "";
  return res.isError ? { error: body } : JSON.parse(body);
}

/** A finished writer task created by external:term. */
async function finishedTask(client: Client): Promise<string> {
  const created = (await call(client, "create_task", {
    agent: "writer",
    input: "Draft the intro.",
  })) as { task_id: string };
  await runner.runOnce();
  return created.task_id;
}

async function http(path: string, init: RequestInit = {}) {
  const res = await app.request(`${BASE}${path}`, {
    ...init,
    headers: {
      authorization: "Bearer page-token",
      "content-type": "application/json",
    },
  });
  return { status: res.status, body: await res.json() };
}

describe("feedback golden (before feature modules phase 2)", () => {
  it("1. the external tool list and instructions", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    check(
      "external.tools",
      tools.map((t) => t.name),
    );
    check(
      "external.feedbackTools",
      tools.filter((t) => t.name.includes("feedback")),
    );
    check("external.instructions", m.mask(client.getInstructions()));
    check("external.noticeInstructions", [
      noticeInstructions("sess-1"),
      noticeInstructions(undefined),
    ]);
  });

  it("2. give_feedback, list_feedback and get_task over agentbus", async () => {
    const client = await connect();
    const id = await finishedTask(client);
    check(
      "external.get_task.before",
      m.mask(await call(client, "get_task", { task_id: id })),
    );
    check(
      "external.give_feedback.good",
      m.mask(
        await call(client, "give_feedback", { task_id: id, rating: "good" }),
      ),
    );
    check(
      "external.get_task.good",
      m.mask(await call(client, "get_task", { task_id: id })),
    );
    check(
      "external.give_feedback.mixed",
      m.mask(
        await call(client, "give_feedback", {
          task_id: id,
          rating: "mixed",
          categories: ["incomplete"],
          comment: "It left out the summary.",
          expected: "An intro with a one-line summary.",
        }),
      ),
    );
    check(
      "external.get_task.mixed",
      m.mask(await call(client, "get_task", { task_id: id })),
    );
    check(
      "external.list_feedback",
      m.mask(await call(client, "list_feedback")),
    );
    check(
      "external.give_feedback.errors",
      m.mask([
        await call(client, "give_feedback", { task_id: id, rating: "meh" }),
        await call(client, "give_feedback", {
          task_id: "t_00000000",
          rating: "bad",
        }),
        await call(client, "give_feedback", { task_id: id, rating: "bad" }),
      ]),
    );
  });

  it("3. the notice when the caller's own task ends", async () => {
    const client = await connect();
    const created = (await call(client, "create_task", {
      agent: "writer",
      input: "Draft the intro.",
    })) as { task_id: string };
    const who = { caller: "external:term", session: "golden" } as const;
    subscribe(h.store, who, `task:${created.task_id}`);
    await runner.runOnce();
    check("notices.taskEnded", m.mask(pendingNotices(h.store, who)?.notices));
  });

  it("4. the feedback routes", async () => {
    const client = await connect();
    const id = await finishedTask(client);
    const post = await http(`/api/tasks/${id}/feedback`, {
      method: "POST",
      body: JSON.stringify({
        rating: "bad",
        categories: ["wrong"],
        comment: "Not what I asked.",
      }),
    });
    check("http.post", m.mask(post));
    check(
      "http.post.errors",
      m.mask([
        await http(`/api/tasks/${id}/feedback`, { method: "POST", body: "[]" }),
        await http(`/api/tasks/${id}/feedback`, {
          method: "POST",
          body: JSON.stringify({ rating: "meh" }),
        }),
        await http("/api/tasks/t_00000000/feedback", {
          method: "POST",
          body: JSON.stringify({ rating: "good" }),
        }),
      ]),
    );
    check("http.list", m.mask(await http("/api/feedback")));
    check(
      "http.list.filtered",
      m.mask([
        await http(`/api/feedback?task=${id}&agent=writer&status=triaging`),
        await http("/api/feedback?status=noted"),
        await http("/api/feedback?limit=0"),
      ]),
    );
    const fb = (post.body as { feedback: { id: string } }).feedback.id;
    check("http.get", m.mask(await http(`/api/feedback/${fb}`)));
    check("http.get.missing", await http("/api/feedback/fb_00000000"));
  });

  it("5. pnpm cli feedback", async () => {
    const io = () => {
      const lines: string[] = [];
      return {
        lines,
        io: {
          out: (l: string) => lines.push(l),
          err: (l: string) => lines.push(`err: ${l}`),
        },
      };
    };
    const db = ["--db", h.dbPath, "--agents", join(h.root, "agents")];
    const empty = io();
    await main(["feedback", ...db], empty.io);
    check("cli.empty", empty.lines);

    const client = await connect();
    const id = await finishedTask(client);
    await call(client, "give_feedback", {
      task_id: id,
      rating: "mixed",
      comment: "Good start,\nbut too long.",
    });
    const plain = io();
    const plainCode = await main(["feedback", ...db], plain.io);
    check("cli.text", m.mask({ code: plainCode, lines: plain.lines }));
    const one = io();
    await main(["feedback", id, ...db], one.io);
    check("cli.text.task", m.mask(one.lines));
    const json = io();
    await main(["feedback", "--json", ...db], json.io);
    check("cli.json", m.mask(JSON.parse(json.lines.join("\n"))));
    check(
      "cli.help",
      usage()
        .split("\n")
        .filter((l) => l.includes("feedback")),
    );
  });

  it("6. a handles_feedback agent: facts, tools, spec and a bad value", () => {
    const spec = new Agent({
      dir: join(h.root, "agents", "curator"),
      memoryRoot: join(h.root, "data", "memory"),
    }).load();
    // Recorded before ADR 0132 renamed `memory` to `featureContext`, which
    // holds the same block under its `## Memory` heading.
    // `memory` takes the place of `featureContext`, keeping the saved key order.
    check(
      "agent.spec",
      m.mask(
        Object.fromEntries(
          Object.entries(spec).map(([k, v]) =>
            k === "featureContext"
              ? ["memory", (v as string).replace(/^## Memory\n/, "")]
              : [k, v],
          ),
        ),
      ),
    );
    check(
      "agent.facts",
      m.mask(agentFacts([spec]).map((f) => `${f.name}(${f.args.join(", ")})`)),
    );
    const tools = agentToolSpecs(spec);
    // Memory's tools moved after the built-in ones (ADR 0132): same names,
    // new order, so this key is checked without its order.
    const saved = JSON.parse(
      readFileSync(join(import.meta.dirname, "feedback-golden.json"), "utf8"),
    );
    sameNames(
      saved["agent.tools"],
      tools.map((t) => t.name),
    );
    check(
      "agent.tools.feedback",
      tools.filter((t) => registry.tools.get(t.name)?.feature === "feedback"),
    );

    const dir = join(h.root, "agents", "bad");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "agent.md"),
      "---\nmodel: bad-model\nhandles_feedback: sometimes\n---\nYou are bad.\n",
    );
    let error = "";
    try {
      new Agent({ dir, memoryRoot: join(h.root, "data", "memory") }).load();
    } catch (e) {
      error = (e as Error).message;
    }
    check("agent.badValue", m.mask(error));
  });

  it("7. the schema: user_version and the feedback table", () => {
    const db = new Database(h.dbPath, { readonly: true });
    try {
      check("schema.userVersion", db.pragma("user_version", { simple: true }));
      check(
        "schema.feedback",
        db
          .prepare(
            "SELECT type, name, sql FROM sqlite_master WHERE tbl_name = 'feedback' ORDER BY type DESC, name",
          )
          .all(),
      );
    } finally {
      db.close();
    }
  });
});
