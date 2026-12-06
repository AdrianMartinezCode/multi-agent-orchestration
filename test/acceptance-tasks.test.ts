// Iteration 11's acceptance test with a fake SDK: an outside caller hands the
// researcher a task over /mcp/external, follows it with watch_task, sees two
// research workers start and finish, and get_task returns the report path.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import Database from "better-sqlite3";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  startTasksSandbox,
  type TasksSandbox,
} from "../scripts/sandbox-tasks.ts";

let dir: string;
let sandbox: TasksSandbox;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "acceptance-tasks-"));
  sandbox = await startTasksSandbox({ root: dir, port: 0, stepMs: 0 });
});
afterEach(async () => {
  await sandbox.close();
  rmSync(dir, { recursive: true, force: true });
});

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

type Milestone = { type: string; data: Record<string, unknown> };

it("create_task → watch_task → two workers → get_task returns the report", async () => {
  const client = new Client({ name: "terminal", version: "0" });
  await client.connect(
    new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${sandbox.port}/mcp/external`),
      {
        requestInit: {
          headers: { authorization: `Bearer ${sandbox.externalToken}` },
        },
      },
    ),
  );
  const created = await call(client, "create_task", {
    agent: "researcher",
    input: "Which durable queue fits local agents?",
  });
  const id = created.task_id as string;
  expect(id).toMatch(/^t_/);

  const seen: Milestone[] = [];
  let cursor = 0;
  for (let i = 0; i < 20; i++) {
    const watched = await call(client, "watch_task", {
      task_id: id,
      after_seq: cursor,
      wait_seconds: 5,
    });
    seen.push(...(watched.events as Milestone[]));
    cursor = watched.cursor as number;
    if (["completed", "failed"].includes(watched.state as string)) break;
  }
  await client.close();

  const subagents = (type: string) =>
    seen
      .filter((m) => m.type === type && m.data.subagent === "research-worker")
      .map((m) => m.data.toolUseId);
  expect(subagents("subagent.started")).toHaveLength(2);
  expect(subagents("subagent.done")).toEqual(subagents("subagent.started"));
  expect(seen.map((m) => m.data.state).filter(Boolean)).toEqual([
    "submitted",
    "working",
    "completed",
  ]);

  const client2 = new Client({ name: "terminal", version: "0" });
  await client2.connect(
    new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${sandbox.port}/mcp/external`),
      {
        requestInit: {
          headers: { authorization: `Bearer ${sandbox.externalToken}` },
        },
      },
    ),
  );
  const task = await call(client2, "get_task", { task_id: id });
  await client2.close();
  expect(task.state).toBe("completed");
  expect(task.result).toContain(`runs/${id}/report.md`);
  expect(task.cost_usd).toBeCloseTo(0.42);
  const worktree = join(dir, "data", "worktrees", `researcher@task@${id}`);
  expect(existsSync(join(worktree, "runs", id, "report.md"))).toBe(true);

  // Each subagent start went through the gate, allowed as the researcher's own type.
  const db = new Database(join(dir, "agents.db"), { readonly: true });
  const agentCalls = db
    .prepare(
      "SELECT decision, rule FROM audit WHERE agent = 'researcher' AND action = 'tool:Agent'",
    )
    .all();
  db.close();
  expect(agentCalls).toEqual(
    Array(3).fill({ decision: "allow", rule: "subagent_allowed/1" }),
  );
});
