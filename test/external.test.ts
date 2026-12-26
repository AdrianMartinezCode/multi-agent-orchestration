import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FakeScript } from "../src/adapters/fake/fake-model.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { main } from "../src/main/cli-main.ts";
import { systemClock } from "./clock.ts";
import { Harness, text, toolCall } from "./harness.ts";
import { prolog } from "./prolog.ts";

const PORT = 7777;
const BASE = `http://127.0.0.1:${PORT}`;

let h: Harness;
let app: Hono;
let token: string;

beforeEach(() => {
  h = new Harness();
});
afterEach(() => h.cleanup());

/** Planner and writer; writer takes tasks from external:term and says what it does. */
function setup(writer: FakeScript = [[text("The answer.")]]) {
  const out = h.setup({ planner: [], writer });
  const file = join(h.root, "agents", "writer", "agent.md");
  writeFileSync(
    file,
    readFileSync(file, "utf8").replace(
      "---\n",
      "---\ndescription: Writes drafts.\naccepts_tasks_from: [external:term]\n",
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
    ...prolog(agentsDir),
  });
  token = h.store.externals.add("term").token;
  return out;
}

async function connect(bearer = token): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(
    new URL(`${BASE}/mcp/external`),
    {
      requestInit: { headers: { authorization: `Bearer ${bearer}` } },
      fetch: async (url, init) => app.request(String(url), init),
    },
  );
  const client = new Client({ name: "test", version: "0" });
  await client.connect(transport);
  return client;
}

/** Calls a tool; returns parsed JSON, or the error text. */
async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<Record<string, unknown> | string> {
  const res = await client.callTool({ name, arguments: args });
  const body = (res.content as { text: string }[])[0]?.text ?? "";
  return res.isError ? body : (JSON.parse(body) as Record<string, unknown>);
}

describe("outside callers (ADR 0066)", () => {
  it("stores only a token hash; removing a caller revokes it", () => {
    const { token: t } = h.store.externals.add("desk");
    expect(h.store.externals.byToken(t)?.name).toBe("desk");
    expect(h.store.externals.byToken("nope")).toBeNull();
    expect(() => h.store.externals.add("desk")).toThrow(/exists/);
    expect(() => h.store.externals.add("Bad Name")).toThrow(/bad name/);
    expect(h.store.externals.remove("desk")).toBe(true);
    expect(h.store.externals.byToken(t)).toBeNull();
  });

  it("the CLI adds, lists and removes callers", async () => {
    const dbPath = join(h.root, "cli.db");
    const lines: string[] = [];
    const io = {
      out: (l: string) => lines.push(l),
      err: (l: string) => lines.push(l),
    };
    const db = ["--db", dbPath];
    expect(
      await main(["external", "add", "term", "--port", "7801", ...db], io),
    ).toBe(0);
    expect(lines.join("\n")).toMatch(
      /claude mcp add --transport http agentbus http:\/\/127\.0\.0\.1:7801\/mcp\/external --header "Authorization: Bearer \S+"/,
    );
    lines.length = 0;
    await main(["external", "list", ...db], io);
    expect(lines[0]).toMatch(/^external:term {2}added .* last seen never$/);
    lines.length = 0;
    await main(["external", "remove", "term", ...db], io);
    expect(lines).toEqual(["removed external:term; its token no longer works"]);
  });

  it("refuses requests without a caller token, including the page token", async () => {
    setup();
    for (const auth of [undefined, "Bearer page-token", "Bearer nope"]) {
      const res = await app.request(`${BASE}/mcp/external`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(auth && { authorization: auth }),
        },
        body: "{}",
      });
      expect(res.status).toBe(401);
    }
  });

  it("lists the task tools and the agents with whether they accept this caller", async () => {
    setup();
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual([
      "list_agents",
      "create_task",
      "list_tasks",
      "get_task",
      "watch_task",
      "reply_task",
      "cancel_task",
      "list_memory",
      "read_memory",
      "edit_memory",
      "delete_memory",
      "give_feedback",
      "list_feedback",
      "answer_question",
      "plugin_format",
      "scaffold_plugin",
      "validate_plugin",
      "register_plugin",
      "unregister_plugin",
      "list_plugins",
      "get_eval_run",
      "list_eval_runs",
      "report_behaviour",
      "list_reports",
      "subscribe",
      "unsubscribe",
      "list_subscriptions",
      "read_notices",
    ]);
    expect(await call(client, "list_agents")).toEqual({
      agents: [
        { id: "planner", name: "planner", acceptsTasks: false },
        {
          id: "writer",
          name: "writer",
          description: "Writes drafts.",
          acceptsTasks: true,
        },
      ],
      teams: [],
    });
  });

  it("is denied a task the agent does not accept, and the gate audits it by name", async () => {
    setup();
    const client = await connect();
    expect(
      await call(client, "create_task", { agent: "planner", input: "x" }),
    ).toBe("error: denied by accepts_tasks");
    expect(
      await call(client, "create_task", { agent: "ghost", input: "x" }),
    ).toBe("error: unknown agent 'ghost'");
    const audit = h.store
      .log()
      .flatMap((r) => (r.type === "audit" ? [r.entry] : []));
    expect(audit).toMatchObject([
      {
        agent: "external:term",
        action: "create_task",
        decision: "deny",
        rule: "accepts_tasks/2",
      },
    ]);
  });

  it("creates a task, follows its milestones and reads the result", async () => {
    const { runner } = setup();
    const client = await connect();
    const created = (await call(client, "create_task", {
      agent: "writer",
      input: "Draft the intro.",
    })) as Record<string, unknown>;
    expect(created).toMatchObject({ agent: "writer", state: "submitted" });
    const id = created.task_id as string;
    const [first] = h.store.threadMessages(`task:${id}`);
    expect(first).toMatchObject({ from: "external:term", kind: "task" });

    await runner.runUntilIdle();
    expect(await call(client, "get_task", { task_id: id })).toMatchObject({
      state: "completed",
      result: "The answer.",
    });
    const watched = (await call(client, "watch_task", {
      task_id: id,
      wait_seconds: 0,
    })) as {
      events: { type: string; data: { state?: string } }[];
      cursor: number;
    };
    // run.started is skipped, but the cursor moves past it.
    expect(watched.events.map((e) => e.data.state ?? e.type)).toEqual([
      "submitted",
      "working",
      "run.done",
      "completed",
    ]);
    expect(watched.cursor).toBe(5);
    expect(
      await call(client, "watch_task", {
        task_id: id,
        after_seq: watched.cursor,
        wait_seconds: 0,
      }),
    ).toEqual({ state: "completed", events: [], cursor: 5 });
  });

  it("shows in watch_task that a task stalled and was resumed", async () => {
    setup();
    const client = await connect();
    const { task_id: id } = (await call(client, "create_task", {
      agent: "writer",
      input: "Draft the intro.",
    })) as { task_id: string };
    const after = h.store.tasks.events(id).at(-1)?.seq ?? 0;
    const stall = { kind: "silent", error: "no progress for 21 min" };
    h.store.tasks.append(id, "run.stalled", { ...stall, resumed: true });
    expect(
      await call(client, "watch_task", {
        task_id: id,
        after_seq: after,
        wait_seconds: 0,
      }),
    ).toMatchObject({
      events: [{ type: "run.stalled", data: { ...stall, resumed: true } }],
    });
  });

  it("answers a waiting task's question with reply_task", async () => {
    const { runner } = setup([
      [toolCall("update_task", { state: "input-required", message: "Tone?" })],
      [text("Waiting.")],
      [text("A casual intro.")],
    ]);
    const client = await connect();
    const { task_id: id } = (await call(client, "create_task", {
      agent: "writer",
      input: "Draft it.",
    })) as { task_id: string };
    await runner.runUntilIdle();
    expect(await call(client, "get_task", { task_id: id })).toMatchObject({
      state: "input-required",
      question: "Tone?",
    });
    expect(
      await call(client, "reply_task", { task_id: id, message: "Casual." }),
    ).toMatchObject({ state: "working" });
    await runner.runUntilIdle();
    expect(await call(client, "get_task", { task_id: id })).toMatchObject({
      state: "completed",
      result: "A casual intro.",
    });
    // The caller replied to its own task: no `via`.
    expect(
      h.store.tasks.events(id).filter((e) => e.type === "message"),
    ).toMatchObject([{ data: { from: "external:term", body: "Casual." } }]);
    expect(
      h.store.tasks.events(id).find((e) => e.type === "message")?.data,
    ).not.toHaveProperty("via");
  });

  /** t_1 is term's; an agent made t_2 under it and t_3 under t_2, which asks. */
  function waitingBelow() {
    const mk = (
      id: string,
      agent: string,
      requestedBy: "external:term" | "writer" | "planner",
      parentTaskId?: string,
    ) =>
      h.store.tasks.create({
        id,
        agent,
        requestedBy,
        input: "work",
        ...(parentTaskId && { parentTaskId }),
      });
    mk("t_1", "writer", "external:term");
    mk("t_2", "planner", "writer", "t_1");
    mk("t_3", "writer", "planner", "t_2");
    h.store.tasks.setState("t_3", "working");
    h.store.tasks.setState("t_3", "input-required", { question: "Tone?" });
  }
  const messageEvents = (id: string) =>
    h.store.tasks.events(id).filter((e) => e.type === "message");

  it("answers a waiting task below its own and records via the ancestor (ADR 0090)", async () => {
    setup();
    waitingBelow();
    const client = await connect();
    expect(
      await call(client, "reply_task", { task_id: "t_3", message: "Casual." }),
    ).toMatchObject({ state: "working" });
    expect(h.store.tasks.get("t_3")?.state).toBe("working");
    expect(messageEvents("t_3").map((e) => e.data)).toEqual([
      { from: "external:term", body: "Casual.", via: "ancestor t_1" },
    ]);
    expect(h.store.threadMessages("task:t_3").at(-1)).toMatchObject({
      from: "external:term",
      body: "Casual.",
    });
    const shown = (await call(client, "get_task", {
      task_id: "t_3",
    })) as { events: { type: string; data: Record<string, unknown> }[] };
    expect(shown.events.find((e) => e.type === "message")?.data).toEqual({
      from: "external:term",
      body: "Casual.",
      via: "ancestor t_1",
    });
  });

  it("refuses a reply to a task below another caller's (ADR 0090)", async () => {
    setup();
    waitingBelow();
    const other = await connect(h.store.externals.add("other").token);
    expect(
      await call(other, "reply_task", { task_id: "t_3", message: "Casual." }),
    ).toBe("error: denied by manages_tasks");
    expect(h.store.tasks.get("t_3")?.state).toBe("input-required");
    expect(messageEvents("t_3")).toEqual([]);
  });

  it("cancels its own task; another caller cannot see or touch it", async () => {
    setup();
    const client = await connect();
    const { task_id: id } = (await call(client, "create_task", {
      agent: "writer",
      input: "Draft it.",
    })) as { task_id: string };
    const other = await connect(h.store.externals.add("other").token);
    expect(await call(other, "get_task", { task_id: id })).toBe(
      `error: no task ${id} of yours`,
    );
    expect(await call(other, "cancel_task", { task_id: id })).toBe(
      "error: denied by manages_tasks",
    );
    expect(await call(other, "list_tasks")).toEqual({ tasks: [] });
    expect(await call(client, "cancel_task", { task_id: id })).toMatchObject({
      state: "canceled",
      error: "canceled by external:term",
    });
    expect(h.store.threadMessages(`task:${id}`)[0]?.status).toBe("failed");
  });

  it("lists a task that waits on the human's question (ADR 0174)", async () => {
    setup();
    const client = await connect();
    const { task_id: id } = (await call(client, "create_task", {
      agent: "writer",
      input: "Draft it.",
    })) as { task_id: string };
    h.store.questions.add({
      id: "q7",
      agent: "writer",
      thread: `task:${id}`,
      messageId: "m1",
      question: "Ship it?",
      options: [],
      multiple: false,
    });
    expect(await call(client, "list_tasks")).toMatchObject({
      tasks: [{ task_id: id, waits_on_human: ["question q7"] }],
    });
  });

  it("sees and cancels the subtasks agents made for its task (ADR 0090)", async () => {
    setup();
    const client = await connect();
    const { task_id: id } = (await call(client, "create_task", {
      agent: "writer",
      input: "Draft it.",
    })) as { task_id: string };
    // The writer's turn handed part of it to the planner.
    const sub = h.store.tasks.create({
      agent: "planner",
      requestedBy: "writer",
      input: "Outline it.",
      parentTaskId: id,
      replyThread: `task:${id}`,
    });
    const listed = (await call(client, "list_tasks")) as {
      tasks: { task_id: string }[];
    };
    expect(listed.tasks.map((t) => t.task_id).sort()).toEqual(
      [id, sub.id].sort(),
    );
    expect(await call(client, "get_task", { task_id: id })).toMatchObject({
      subtasks: [{ task_id: sub.id, agent: "planner", requested_by: "writer" }],
    });
    expect(
      await call(client, "cancel_task", { task_id: sub.id }),
    ).toMatchObject({ state: "canceled", error: "canceled by external:term" });
    expect(h.store.tasks.get(id)?.state).not.toBe("canceled");
    // Cancelling the top task would also have stopped what is below it.
    const sub2 = h.store.tasks.create({
      agent: "planner",
      requestedBy: "writer",
      input: "Again.",
      parentTaskId: id,
    });
    await call(client, "cancel_task", { task_id: id });
    expect(h.store.tasks.get(sub2.id)?.state).toBe("canceled");
  });
});

describe("outside callers addressing a team (ADR 0096)", () => {
  /** Team dev: writer leads, planner is a member. */
  function devTeam() {
    mkdirSync(join(h.root, "teams", "dev"), { recursive: true });
    writeFileSync(
      join(h.root, "teams", "dev", "team.md"),
      "---\nname: Dev\ndescription: Builds things. Use to build.\nlead: writer\nmembers: [planner]\n---\nCharter.\n",
    );
  }

  it("lists the teams, and each agent's team and role, with list_agents", async () => {
    setup();
    devTeam();
    const client = await connect();
    const listed = (await call(client, "list_agents")) as {
      agents: Record<string, unknown>[];
      teams: unknown[];
    };
    expect(listed.teams).toEqual([
      {
        id: "dev",
        name: "Dev",
        description: "Builds things. Use to build.",
        lead: "writer",
        members: ["writer", "planner"],
        acceptsTasks: true,
      },
    ]);
    expect(listed.agents.find((a) => a.id === "writer")).toMatchObject({
      team: "dev",
      teamRole: "lead",
      acceptsTasks: true,
    });
    expect(listed.agents.find((a) => a.id === "planner")).toMatchObject({
      team: "dev",
      teamRole: "member",
    });
  });

  it("shows a team whose lead does not accept this caller as acceptsTasks: false", async () => {
    setup();
    devTeam();
    writeFileSync(
      join(h.root, "agents", "writer", "agent.md"),
      "---\nmodel: writer-model\ncan_message: [planner]\n---\nYou are writer.\n",
    );
    const client = await connect();
    const listed = (await call(client, "list_agents")) as {
      teams: { id: string; acceptsTasks: boolean }[];
    };
    expect(listed.teams).toMatchObject([{ id: "dev", acceptsTasks: false }]);
  });

  it("describes list_agents as the way to find teams to address as team:<id>", async () => {
    setup();
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === "list_agents")?.description).toContain(
      "team:<id>",
    );
  });

  it("hands a task to the team's lead and shows the team on get_task", async () => {
    setup();
    devTeam();
    const client = await connect();
    const created = (await call(client, "create_task", {
      agent: "team:dev",
      input: "Draft the intro.",
    })) as Record<string, unknown>;
    expect(created).toMatchObject({ agent: "writer", state: "submitted" });
    const id = created.task_id as string;
    expect(h.store.tasks.get(id)).toMatchObject({
      agent: "writer",
      team: "dev",
    });
    expect(await call(client, "get_task", { task_id: id })).toMatchObject({
      agent: "writer",
      team: "dev",
    });
  });

  it("returns an error for an unknown team", async () => {
    setup();
    devTeam();
    const client = await connect();
    expect(
      await call(client, "create_task", { agent: "team:nope", input: "x" }),
    ).toContain("unknown team 'nope'");
    expect(h.store.tasks.list()).toEqual([]);
  });

  it("applies the lead's accepts_tasks_from to a task for its team", async () => {
    setup();
    devTeam();
    writeFileSync(
      join(h.root, "agents", "writer", "agent.md"),
      "---\nmodel: writer-model\ncan_message: [planner]\n---\nYou are writer.\n",
    );
    const client = await connect();
    expect(
      await call(client, "create_task", { agent: "team:dev", input: "x" }),
    ).toBe("error: denied by accepts_tasks");
    expect(h.store.tasks.list()).toEqual([]);
  });
});
