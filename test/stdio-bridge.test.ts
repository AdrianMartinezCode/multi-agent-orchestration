import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { desktopEntry } from "../src/adapters/cli/commands.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { externalTools } from "../src/adapters/mcp/external.ts";
import { NOTICE_TOOLS } from "../src/adapters/mcp/external-notices.ts";
import { runStdioBridge } from "../src/adapters/mcp/stdio-bridge.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { APPROVAL_TOOL_DEFS } from "../src/features/approvals/adapters/mcp.ts";
import { systemClock } from "./clock.ts";
import { Harness, text } from "./harness.ts";
import { prolog } from "./prolog.ts";

const BASE = "http://127.0.0.1:7777";
let h: Harness;
let app: Hono;
let runner: { runOnce(): Promise<unknown> };
beforeEach(() => {
  h = new Harness();
});
afterEach(() => h.cleanup());

/** A client talking to the bridge, which forwards to the app as `external:desk`. */
async function bridged(
  token: string,
  fetchFn?: typeof fetch,
  session?: string,
) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await runStdioBridge(
    {
      url: BASE,
      token,
      ...(session && { session }),
      fetch: fetchFn ?? (async (url, init) => app.request(String(url), init)),
    },
    serverSide,
  );
  const client = new Client({ name: "desktop", version: "0" });
  await client.connect(clientSide);
  return client;
}

const body = (res: unknown) =>
  (res as { content: { text: string }[] }).content[0]?.text ?? "";

describe("stdio bridge (ADR 0072)", () => {
  beforeEach(() => {
    ({ runner } = h.setup({ planner: [], writer: [[text("Drafted.")]] }));
    const file = join(h.root, "agents", "writer", "agent.md");
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace(
        "---\n",
        "---\naccepts_tasks_from: [external:desk]\n",
      ),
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
  });

  it("lists the external task tools and forwards calls as the caller", async () => {
    const { token } = h.store.externals.add("desk");
    const client = await bridged(token);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(
      [
        ...externalTools(),
        ...NOTICE_TOOLS,
        ...APPROVAL_TOOL_DEFS,
        // The granted tools of other features follow (ADR 0134, 0162).
        { name: "run_eval" },
        { name: "judge_sample" },
      ].map((t) => t.name),
    );
    // Every feature's tools, not the tasks part only (ADR 0141).
    expect(tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(["give_feedback", "list_feedback"]),
    );
    const created = JSON.parse(
      body(
        await client.callTool({
          name: "create_task",
          arguments: { agent: "writer", input: "Draft it." },
        }),
      ),
    );
    expect(h.store.tasks.get(created.task_id)).toMatchObject({
      requestedBy: "external:desk",
      agent: "writer",
    });
  });

  it("forwards give_feedback and list_feedback, which the task tools did not cover (ADR 0141)", async () => {
    const { token } = h.store.externals.add("desk");
    const client = await bridged(token);
    const created = JSON.parse(
      body(
        await client.callTool({
          name: "create_task",
          arguments: { agent: "writer", input: "Draft it." },
        }),
      ),
    );
    await runner.runOnce();
    expect(h.store.tasks.get(created.task_id)?.state).toBe("completed");

    const given = await client.callTool({
      name: "give_feedback",
      arguments: { task_id: created.task_id, rating: "good" },
    });
    expect(given.isError).toBeFalsy();
    expect(JSON.parse(body(given))).toMatchObject({
      feedback: { taskId: created.task_id, givenBy: "external:desk" },
    });
    const listed = await client.callTool({
      name: "list_feedback",
      arguments: {},
    });
    expect(listed.isError).toBeFalsy();
    expect(JSON.parse(body(listed))).toMatchObject({
      feedback: [{ taskId: created.task_id, rating: "good" }],
    });
  });

  it("sends its Claude session, so the session follows what it creates (ADR 0118)", async () => {
    const { token } = h.store.externals.add("desk");
    const client = await bridged(token, undefined, "sess-1");
    expect(client.getInstructions()).toMatch(/session sess-1/);
    const created = JSON.parse(
      body(
        await client.callTool({
          name: "create_task",
          arguments: { agent: "writer", input: "Draft it." },
        }),
      ),
    );
    const who = { caller: "external:desk" as const, session: "sess-1" };
    expect(h.store.subscriptions.list(who).map((s) => s.target)).toEqual([
      `task:${created.task_id}`,
    ]);
  });

  it("says when the token is refused or the server is down", async () => {
    const refused = await bridged("wrong");
    const r1 = await refused.callTool({ name: "list_agents", arguments: {} });
    expect(r1.isError).toBe(true);
    expect(body(r1)).toMatch(/refused this caller's token/);

    const down = await bridged("x", async () => {
      throw new TypeError("fetch failed");
    });
    const r2 = await down.callTool({ name: "list_agents", arguments: {} });
    expect(body(r2)).toMatch(/not reachable at http:\/\/127\.0\.0\.1:7777/);
  });

  it("builds the Claude Desktop entry that starts it inside WSL", () => {
    expect(
      desktopEntry(
        "desk",
        7777,
        "/home/a/repo",
        "Ubuntu",
        "/opt/node/bin/node",
      ),
    ).toEqual({
      command: "wsl.exe",
      args: [
        "-d",
        "Ubuntu",
        "--cd",
        "/home/a/repo",
        "-e",
        "/opt/node/bin/node",
        "node_modules/tsx/dist/cli.mjs",
        "src/cli.ts",
        "mcp-stdio",
        "desk",
        "--port",
        "7777",
      ],
    });
  });
});
