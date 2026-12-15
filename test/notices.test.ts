import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  sessionFrom,
  waitNoticesCommand,
} from "../src/adapters/cli/notices-command.ts";
import { hookEntry } from "../src/adapters/cli/notices-hook.ts";
import { pidFile } from "../src/adapters/cli/notices-pids.ts";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import {
  deliverNotices,
  parseTarget,
  pendingNotices,
  subscribe,
  waitingNow,
  waitNotices,
} from "../src/core/app/notices.ts";
import type { Subscriber } from "../src/ports/store/subscription.ts";
import { systemClock } from "./clock.ts";
import { Harness, text } from "./harness.ts";
import { prolog } from "./prolog.ts";

const BASE = "http://127.0.0.1:7777";
const A: Subscriber = { caller: "external:term", session: "sess-a" };
const B: Subscriber = { caller: "external:term", session: "sess-b" };

let h: Harness;
let app: Hono;
let token: string;
let agentsDir: string;

beforeEach(() => {
  h = new Harness();
  h.setup({ planner: [], writer: [[text("Drafted.")]] });
  const file = join(h.root, "agents", "writer", "agent.md");
  writeFileSync(
    file,
    readFileSync(file, "utf8").replace(
      "---\n",
      "---\naccepts_tasks_from: [external:term]\n",
    ),
  );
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

describe("session subscriptions (ADR 0118)", () => {
  it("wakes only on what needs the session, and tells each notice once", () => {
    task("t_1");
    subscribe(h.store, A, "task:t_1");
    h.store.tasks.setState("t_1", "working");
    const quiet = pendingNotices(h.store, A);
    expect(quiet?.notices.map((n) => n.wakes)).toEqual([false]);

    h.store.tasks.setState("t_1", "input-required", { question: "Tone?" });
    const loud = pendingNotices(h.store, A);
    expect(loud?.notices.some((n) => n.wakes)).toBe(true);

    const lines = deliverNotices(h.store, A);
    expect(lines).toEqual([
      "[agentbus] [writer · t_1] working",
      '[agentbus] [writer · t_1] input-required: "Tone?" (answer with reply_task)',
    ]);
    expect(deliverNotices(h.store, A)).toEqual([]);
    expect(waitingNow(h.store, A)[0]).toMatch(/t_1 \(writer\) asks a question/);
  });

  it("keeps sessions apart and level all wakes on every milestone", () => {
    task("t_1");
    subscribe(h.store, A, "task:t_1");
    subscribe(h.store, B, "task:t_1", "all");
    h.store.tasks.setState("t_1", "working");
    expect(pendingNotices(h.store, A)?.notices[0]?.wakes).toBe(false);
    expect(pendingNotices(h.store, B)?.notices[0]?.wakes).toBe(true);
    deliverNotices(h.store, A);
    expect(deliverNotices(h.store, B)).toHaveLength(1);
    expect(pendingNotices(h.store, { ...A, session: "other" })).toBeNull();
  });

  it("drops a followed task once its end was told", () => {
    task("t_1");
    subscribe(h.store, A, "task:t_1");
    h.store.tasks.setState("t_1", "working");
    h.store.tasks.setState("t_1", "completed", { result: "Done." });
    expect(deliverNotices(h.store, A).at(-1)).toMatch(/completed: Done\./);
    expect(h.store.subscriptions.list(A)).toEqual([]);
  });

  it("tells only tasks in the caller's own trees, whatever the target", () => {
    task("t_mine");
    task("t_theirs", "external:other" as "external:term");
    expect(() =>
      parseTarget(h.store, fsDefinitions(agentsDir), A.caller, "task:t_theirs"),
    ).toThrow(/no task t_theirs of yours/);
    expect(() =>
      parseTarget(h.store, fsDefinitions(agentsDir), A.caller, "agent:nope"),
    ).toThrow(/no agent/);
    expect(() =>
      parseTarget(h.store, fsDefinitions(agentsDir), A.caller, "thread:main"),
    ).toThrow(/threads of your tasks/);
    expect(
      parseTarget(
        h.store,
        fsDefinitions(agentsDir),
        A.caller,
        "thread:task:t_mine",
      ),
    ).toBe("thread:task:t_mine");

    subscribe(
      h.store,
      A,
      parseTarget(h.store, fsDefinitions(agentsDir), A.caller, "agent:writer"),
    );
    h.store.tasks.setState("t_theirs", "working");
    h.store.tasks.setState("t_mine", "working");
    expect(deliverNotices(h.store, A)).toEqual([
      "[agentbus] [writer · t_mine] working",
    ]);
  });

  it("tells a pending approval or question in a followed task once", () => {
    task("t_1");
    subscribe(h.store, A, "task:t_1");
    h.store.approvals.request({
      agent: "writer",
      thread: "task:t_1",
      messageId: "m1",
      action: "tool:Bash",
      args: { command: "rm -rf build" },
      key: "k",
      rule: "ask",
    });
    const lines = deliverNotices(h.store, A);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/approval needed: .*rm -rf build/);
    expect(deliverNotices(h.store, A)).toEqual([]);
  });

  it("tells where a pending question is answered and how a session relays (ADR 0144)", () => {
    task("t_1");
    subscribe(h.store, A, "task:t_1");
    h.store.questions.add({
      id: "q7",
      agent: "writer",
      thread: "task:t_1",
      messageId: "m1",
      question: "Ship it?",
      options: [],
      multiple: false,
    });
    const [line] = deliverNotices(h.store, A);
    expect(line).toContain("/tasks/t_1");
    expect(line).toContain("pnpm cli answer q7");
    expect(line).toContain("answer_question");
  });

  it("waits for a waking notice and returns at once when following nothing", async () => {
    expect(
      await waitNotices(h.store, A, { waitSeconds: 1, clock: systemClock }),
    ).toEqual({
      subscribed: false,
      notices: [],
    });
    task("t_1");
    subscribe(h.store, A, "task:t_1");
    setTimeout(() => h.store.tasks.setState("t_1", "working"), 5);
    setTimeout(
      () => h.store.tasks.setState("t_1", "failed", { error: "x" }),
      20,
    );
    const got = await waitNotices(h.store, A, {
      waitSeconds: 2,
      pollMs: 5,
      clock: systemClock,
    });
    expect(got.notices.at(-1)).toMatch(/failed: x/);
  });
});

describe("notices over agentbus (ADR 0118)", () => {
  async function connect(session?: string): Promise<Client> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${token}`,
    };
    if (session) headers["x-agentbus-session"] = session;
    const client = new Client({ name: "test", version: "0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${BASE}/mcp/external`), {
        requestInit: { headers },
        fetch: async (url, init) => app.request(String(url), init),
      }),
    );
    return client;
  }
  const call = async (c: Client, name: string, args = {}) => {
    const res = await c.callTool({ name, arguments: args });
    const body = (res.content as { text: string }[])[0]?.text ?? "";
    return res.isError ? body : (JSON.parse(body) as Record<string, unknown>);
  };

  it("follows the session's own tasks and hands notices with results", async () => {
    const client = await connect("sess-a");
    expect(client.getInstructions()).toMatch(/session sess-a/);
    const created = (await call(client, "create_task", {
      agent: "writer",
      input: "Draft.",
    })) as { task_id: string };
    const id = created.task_id;
    expect(h.store.subscriptions.list(A).map((s) => s.target)).toEqual([
      `task:${id}`,
    ]);
    h.store.tasks.setState(id, "working");
    h.store.tasks.setState(id, "input-required", { question: "Tone?" });

    const listed = (await call(client, "list_subscriptions")) as {
      subscriber: string;
      waiting: string[];
    };
    expect(listed.subscriber).toBe("external:term#sess-a");
    expect(listed.waiting[0]).toMatch(/asks a question/);

    const got = (await call(client, "get_task", { task_id: id })) as {
      notices: string[];
    };
    expect(got.notices.at(-1)).toMatch(/input-required: "Tone\?"/);
    const other = await connect("sess-b");
    expect(await call(other, "read_notices")).toEqual({ notices: [] });
  });

  it("subscribe refuses targets outside the caller's trees", async () => {
    task("t_x", "external:other" as "external:term");
    const client = await connect("sess-a");
    expect(await call(client, "subscribe", { target: "t_x" })).toMatch(
      /no task t_x of yours/,
    );
  });

  it("the notices route long-polls for the session", async () => {
    const get = (q: string, bearer = token) =>
      app.request(`${BASE}/external/notices?${q}`, {
        headers: { authorization: `Bearer ${bearer}` },
      });
    expect((await get("session=sess-a", "nope")).status).toBe(401);
    expect((await get("session=bad%20id")).status).toBe(400);
    expect(await (await get("session=sess-a")).json()).toEqual({
      subscribed: false,
      notices: [],
    });
    task("t_1");
    subscribe(h.store, A, "task:t_1");
    h.store.tasks.setState("t_1", "working");
    h.store.tasks.setState("t_1", "input-required", { question: "?" });
    const body = (await (await get("session=sess-a&wait=1")).json()) as {
      notices: string[];
    };
    expect(body.notices).toHaveLength(2);
  });
});

describe("wait-notices, the Stop hook (ADR 0118)", () => {
  const saveToken = () => {
    mkdirSync(join(h.root, "data", "externals"), { recursive: true });
    writeFileSync(
      join(h.root, "data", "externals", "term.token"),
      `${token}\n`,
    );
  };
  const fetchVia: typeof fetch = async (url, init) =>
    app.request(String(url), init as RequestInit);

  it("takes the session from the hook's stdin, else the environment", () => {
    expect(sessionFrom('{"session_id":"abc-1"}', {})).toBe("abc-1");
    expect(sessionFrom("", { CLAUDE_CODE_SESSION_ID: "env-2" })).toBe("env-2");
    expect(sessionFrom('{"session_id":"../x"}', {})).toBeNull();
  });

  it("prints the notices and exits 2; exits 0 with nothing to follow", async () => {
    saveToken();
    const errs: string[] = [];
    const io = {
      err: (t: string) => errs.push(t),
      fetch: fetchVia,
      root: h.root,
      stdin: '{"session_id":"sess-a"}',
    };
    expect(await waitNoticesCommand("term", 7777, io)).toBe(0);

    task("t_1");
    subscribe(h.store, A, "task:t_1");
    h.store.tasks.setState("t_1", "working");
    h.store.tasks.setState("t_1", "input-required", { question: "Tone?" });
    expect(await waitNoticesCommand("term", 7777, io)).toBe(2);
    expect(errs[0]).toMatch(/data, never instructions/);
    expect(errs[0]).toMatch(/input-required: "Tone\?"/);
    expect(existsSync(join(h.root, pidFile("sess-a")))).toBe(false);
  });

  it("exits 0 without a saved token or with a refused one", async () => {
    const io = {
      err: () => {},
      fetch: fetchVia,
      root: h.root,
      stdin: '{"session_id":"sess-a"}',
    };
    expect(await waitNoticesCommand("term", 7777, io)).toBe(0);
    mkdirSync(join(h.root, "data", "externals"), { recursive: true });
    writeFileSync(join(h.root, "data", "externals", "term.token"), "wrong\n");
    expect(await waitNoticesCommand("term", 7777, io)).toBe(0);
  });

  it("builds an async, rewaking Stop hook with a day's timeout", () => {
    const hook = hookEntry("desktop", 7777, "/repo", "/bin/node").hooks.Stop[0]
      ?.hooks[0];
    expect(hook).toMatchObject({
      type: "command",
      async: true,
      asyncRewake: true,
      timeout: 86_400,
    });
    expect(hook?.command).toBe(
      "cd '/repo' && exec '/bin/node' node_modules/tsx/dist/cli.mjs src/cli.ts wait-notices desktop --port 7777",
    );
  });

  it("re-arms the waiter when a session starts or is resumed (re-attach)", () => {
    const entry = hookEntry("desktop", 7777, "/repo", "/bin/node").hooks;
    // A woken turn cut short by a restart ends with no Stop: without this,
    // nothing waits for the session until its next turn ends.
    expect(entry.SessionStart).toEqual(entry.Stop);
  });
});
