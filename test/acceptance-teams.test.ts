// Iteration 12's flow over real HTTP, without a model: an outside caller sees
// the teams, hands `team:dev` a task, its lead routes it to `architect` under
// `team_routes/2`, and the result comes back.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import Database from "better-sqlite3";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  NO_KEEP_ALIVE,
  startTeamSandbox,
  type TeamSandbox,
} from "./team-sandbox.ts";

let dir: string;
let sandbox: TeamSandbox;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "acceptance-teams-"));
  sandbox = await startTeamSandbox(dir);
});
afterEach(async () => {
  await sandbox.close();
  rmSync(dir, { recursive: true, force: true });
});

async function connect(): Promise<Client> {
  const client = new Client({ name: "terminal", version: "0" });
  await client.connect(
    new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${sandbox.port}/mcp/external`),
      {
        requestInit: {
          headers: {
            authorization: `Bearer ${sandbox.externalToken}`,
            ...NO_KEEP_ALIVE,
          },
        },
      },
    ),
  );
  return client;
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown>,
) {
  const res = await client.callTool({ name, arguments: args });
  const text = (res.content as { text: string }[])[0]?.text ?? "";
  if (res.isError) throw new Error(text);
  return JSON.parse(text) as Record<string, unknown>;
}

async function waitDone(client: Client, id: string) {
  let cursor = 0;
  for (let i = 0; i < 20; i++) {
    const watched = await call(client, "watch_task", {
      task_id: id,
      after_seq: cursor,
      wait_seconds: 5,
    });
    cursor = watched.cursor as number;
    if (["completed", "failed"].includes(watched.state as string)) break;
  }
  return call(client, "get_task", { task_id: id });
}

type TeamView = { id: string; lead: string; acceptsTasks: boolean };
type AgentView = { id: string; team?: string };

it("team:dev → lead → architect under team_routes/2, and the result comes back", async () => {
  const client = await connect();

  // 1. The caller sees the teams.
  const listed = (await call(client, "list_agents", {})) as {
    teams: TeamView[];
    agents: AgentView[];
  };
  expect(listed.teams.map((t) => t.id)).toEqual([
    "bughunt",
    "dev",
    "evals",
    "ml",
    "onboarding",
    "ui",
  ]);
  const dev = listed.teams.find((t) => t.id === "dev");
  expect(dev?.lead).toBe("lead");
  expect(dev?.acceptsTasks).toBe(true);
  expect(listed.agents.find((a) => a.id === "ops")?.team).toBeUndefined();

  // 2. It hands the team a task; the lead takes it and the result comes back.
  const created = await call(client, "create_task", {
    agent: "team:dev",
    input: "Add a --json flag",
  });
  const id = created.task_id as string;
  const task = sandbox.store.tasks.get(id);
  expect(task?.agent).toBe("lead");
  expect(task?.team).toBe("dev");
  const done = await waitDone(client, id);
  expect(done.state).toBe("completed");
  expect(done.result).toContain("SPEC: add the flag.");

  // 3. The lead's instructions carried its team block.
  expect(sandbox.systems.get("lead")?.[0]).toContain(
    "## Your team: Software development (team:dev)",
  );

  // 4. The lead's create_task was allowed by the team rule, and made one subtask.
  const db = new Database(join(dir, "agents.db"), { readonly: true });
  const routed = db
    .prepare(
      "SELECT decision, rule FROM audit WHERE agent = 'lead' AND action = 'create_task'",
    )
    .all();
  db.close();
  expect(routed).toEqual([{ decision: "allow", rule: "team_routes/2" }]);
  const children = sandbox.store.tasks.children(id);
  expect(children).toHaveLength(1);
  expect(children[0]).toMatchObject({
    agent: "architect",
    state: "completed",
    requestedBy: "lead",
  });

  // 5. A member and 6. an agent in no team still take tasks directly.
  for (const [agent, input] of [
    ["scout", "Where is X?"],
    ["ops", "Status?"],
  ] as const) {
    const next = await call(client, "create_task", { agent, input });
    const finished = await waitDone(client, next.task_id as string);
    expect(finished.state).toBe("completed");
    expect(finished.result).toBe(`ok from ${agent}`);
  }
  await client.close();
}, 60_000); // about 14 s alone; a full `pnpm check` next to running agents went past 20 s

// The client shares this process's event loop with the server. Under CPU load
// one long synchronous stretch (git, SQLite) can outlast the server's
// keep-alive timeout (5 s + 1 s) before the client's idle timer gets to run:
// the client then reuses a socket the server closes on its next timers phase.
it("a call right after the event loop stalls past the keep-alive timeout succeeds", async () => {
  const client = await connect();
  await call(client, "list_agents", {});
  const until = Date.now() + 6_500;
  while (Date.now() < until) {
    // a stalled event loop, as under load
  }
  const again = await call(client, "list_agents", {});
  expect(again.teams).toBeDefined();
  await client.close();
}, 20_000);
