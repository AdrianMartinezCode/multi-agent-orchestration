import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  offsetFile,
  waitNoticesCommand,
} from "../src/adapters/cli/notices-command.ts";
import {
  claimsFrom,
  linesSince,
} from "../src/adapters/cli/transcript-claims.ts";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { claimSubscriptions, subscribe } from "../src/core/app/notices.ts";
import type { Subscriber } from "../src/ports/store/subscription.ts";
import { systemClock } from "./clock.ts";
import { Harness, text } from "./harness.ts";
import { prolog } from "./prolog.ts";

const SHARED: Subscriber = { caller: "external:term", session: "" };
const A: Subscriber = { caller: "external:term", session: "sess-a" };

let h: Harness;
let app: Hono;
let token: string;
let agentsDir: string;

beforeEach(() => {
  h = new Harness();
  h.setup({ planner: [], writer: [[text("Drafted.")]] });
  agentsDir = join(h.root, "agents");
  app = createApp({
    ids: systemIds,
    clock: systemClock,
    store: h.store,
    agentsDir,
    token: "page-token",
    port: 7777,
    taskPollMs: 10,
    ...prolog(agentsDir),
  });
  token = h.store.externals.add("term").token;
});
afterEach(() => h.cleanup());

const task = (id: string, requestedBy = "external:term" as const) =>
  h.store.tasks.create({ id, agent: "writer", requestedBy, input: "Draft." });

/** Transcript lines as Claude Code writes them: a tool call, then its result. */
function call(id: string, name: string, input: object, result: string) {
  return [
    JSON.stringify({
      type: "assistant",
      message: { content: [{ type: "tool_use", id, name, input }] },
    }),
    JSON.stringify({
      type: "user",
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: id,
            content: [{ type: "text", text: result }],
          },
        ],
      },
    }),
  ];
}

describe("claims from the session's transcript (ADR 0124)", () => {
  it("reads successful create_task, subscribe and unsubscribe calls", () => {
    const lines = [
      ...call(
        "u1",
        "mcp__agentbus__create_task",
        { agent: "writer" },
        '{"task_id":"t_1"}',
      ),
      ...call(
        "u2",
        "mcp__agentbus__subscribe",
        { target: "agent:writer", level: "all" },
        "{}",
      ),
      ...call(
        "u3",
        "mcp__agentbus__subscribe",
        { target: "t_x" },
        "error: no task t_x of yours",
      ),
      ...call("u4", "mcp__agentbus__unsubscribe", { target: "task:t_0" }, "{}"),
      ...call("u5", "mcp__other__create_task", {}, '{"task_id":"t_9"}'),
      JSON.stringify({
        type: "api-request-blob",
        message: {
          content: [
            { type: "tool_use", id: "u1", name: "mcp__agentbus__create_task" },
          ],
        },
      }),
      "not json",
    ];
    expect(claimsFrom(lines)).toEqual({
      subscribe: [
        { target: "task:t_1" },
        { target: "agent:writer", level: "all" },
      ],
      unsubscribe: ["task:t_0"],
    });
  });

  it("reads only complete lines after an offset", () => {
    const file = join(h.root, "t.jsonl");
    writeFileSync(file, "a\nb\npartial");
    expect(linesSince(file, 0)).toEqual({ lines: ["a", "b"], next: 4 });
    expect(linesSince(file, 4)).toEqual({ lines: [], next: 4 });
    expect(linesSince(file, 999).lines).toEqual(["a", "b"]);
  });

  it("moves a shared subscription onto the session and skips what it may not follow", () => {
    task("t_1");
    task("t_theirs", "external:other" as "external:term");
    subscribe(h.store, SHARED, "task:t_1");
    h.store.tasks.setState("t_1", "working");
    h.store.tasks.setState("t_1", "input-required", { question: "Tone?" });

    const out = claimSubscriptions(h.store, fsDefinitions(agentsDir), A, {
      subscribe: [{ target: "task:t_1" }, { target: "task:t_theirs" }],
      unsubscribe: [],
    });
    expect(out).toEqual({
      subscribed: ["task:t_1"],
      unsubscribed: [],
      skipped: ["task:t_theirs"],
    });
    expect(h.store.subscriptions.list(SHARED)).toEqual([]);
    // It starts where the shared subscriber stood, so the question is not lost.
    expect(h.store.subscriptions.state(A)?.taskCursor).toBe(
      h.store.subscriptions.state(SHARED)?.taskCursor,
    );
  });
});

describe("the Stop hook claims, then wakes the session (ADR 0124)", () => {
  it("wakes the session for a task created through a bridge without its id", async () => {
    mkdirSync(join(h.root, "data", "externals"), { recursive: true });
    writeFileSync(
      join(h.root, "data", "externals", "term.token"),
      `${token}\n`,
    );
    // The call went through a bridge that sent no session id.
    task("t_1");
    subscribe(h.store, SHARED, "task:t_1");
    const transcript = join(h.root, "session.jsonl");
    writeFileSync(
      transcript,
      `${call("u1", "mcp__agentbus__create_task", {}, '{"task_id":"t_1"}').join("\n")}\n`,
    );
    h.store.tasks.setState("t_1", "working");
    h.store.tasks.setState("t_1", "input-required", { question: "Tone?" });

    const errs: string[] = [];
    const code = await waitNoticesCommand("term", 7777, {
      err: (t) => errs.push(t),
      fetch: async (url, init) => app.request(String(url), init as RequestInit),
      root: h.root,
      stdin: JSON.stringify({
        session_id: "sess-a",
        transcript_path: transcript,
      }),
    });
    expect(code).toBe(2);
    expect(errs[0]).toMatch(/input-required: "Tone\?"/);
    expect(h.store.subscriptions.list(SHARED)).toEqual([]);
    expect(
      readFileSync(join(h.root, offsetFile("sess-a")), "utf8").trim(),
    ).not.toBe("0");
  });

  it("the claim route checks the token and the session", async () => {
    const post = (b: object, bearer = token) =>
      app.request("http://127.0.0.1:7777/external/subscriptions", {
        method: "POST",
        headers: {
          authorization: `Bearer ${bearer}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(b),
      });
    expect((await post({ session: "sess-a" }, "nope")).status).toBe(401);
    expect((await post({ session: "" })).status).toBe(400);
    expect(
      await (
        await post({
          session: "sess-a",
          subscribe: [{ target: "agent:writer" }],
        })
      ).json(),
    ).toEqual({
      subscribed: ["agent:writer"],
      unsubscribed: [],
      skipped: [],
    });
  });
});
