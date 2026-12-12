import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main } from "../src/adapters/cli/main.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";

let root: string;
let db: string;
let agents: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cli-test-"));
  db = join(root, "data", "agents.db");
  agents = join(root, "agents");
  for (const id of ["planner", "writer"]) {
    mkdirSync(join(agents, id), { recursive: true });
    writeFileSync(
      join(agents, id, "agent.md"),
      `---\nmodel: default\ncan_message: []\n---\nYou are ${id}.\n`,
    );
  }
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

async function cli(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main([...args, "--db", db, "--agents", agents], {
    out: (l) => out.push(l),
    err: (l) => err.push(l),
  });
  return { code, out, err };
}

const TIME = String.raw`\d\d:\d\d:\d\d`;

describe("cli", () => {
  it("send prints the message id and thread, and log shows the message", async () => {
    const sent = await cli("send", "planner", "Write a haiku\nabout queues");
    expect(sent.code).toBe(0);
    const [id, thread] = sent.out[0]?.split(/\s+thread\s+/) ?? [];
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(thread).toMatch(/^t-[0-9a-f]{8}$/);

    const shown = await cli("log");
    expect(shown.out).toHaveLength(1);
    expect(shown.out[0]).toMatch(
      new RegExp(
        `^${TIME}  human   → planner  "Write a haiku about queues"  \\[queued\\]$`,
      ),
    );
  });

  it("log filters by thread and limits rows", async () => {
    await cli("send", "planner", "one", "--thread", "a");
    await cli("send", "writer", "two", "--thread", "b");
    await cli("send", "planner", "three", "--thread", "a");

    expect((await cli("log", "--thread", "a")).out.join("\n")).not.toContain(
      "two",
    );
    const last = await cli("log", "--limit", "1");
    expect(last.out).toHaveLength(1);
    expect(last.out[0]).toContain('"three"');
  });

  it("log shows a denied action with its rule and a turn's final text", async () => {
    const sent = await cli("send", "planner", "go", "--thread", "t");
    const messageId = sent.out[0]?.split(" ")[0] ?? "";
    const store = new SqliteStore(db);
    store.audit({
      agent: "planner",
      action: "send_message",
      args: { to: "writer", body: "draft" },
      decision: "deny",
      rule: "can_message/2",
      messageId,
    });
    store.saveTurn({
      messageId,
      agent: "planner",
      outputText: "Final: queues wait",
      toolCalls: [],
    });
    store.close();

    const { out } = await cli("log");
    expect(out[1]).toMatch(
      new RegExp(`^${TIME}  planner ✗ writer   denied by can_message$`),
    );
    expect(out[2]).toMatch(/planner = output {3}"Final: queues wait"$/);
  });

  it("rejects an unknown agent without queueing anything", async () => {
    const res = await cli("send", "ghost", "hello?");
    expect(res.code).toBe(1);
    expect(res.err[0]).toContain("unknown agent 'ghost'");
    expect((await cli("log")).out).toEqual([]);
  });

  it("lists, approves and rejects approvals; log marks the ask with ?", async () => {
    const sent = await cli("send", "planner", "go");
    const messageId = sent.out[0]?.split(" ")[0] ?? "";
    const store = new SqliteStore(db);
    const request = (command: string) =>
      store.approvals.request({
        agent: "planner",
        thread: "t1",
        messageId,
        action: "tool:Bash",
        args: { command },
        key: command,
        rule: "needs_approval/1",
      }).approval.id;
    const a = request("git status");
    const b = request("ls");
    store.audit({
      agent: "planner",
      action: "tool:Bash",
      args: { command: "git status" },
      decision: "ask",
      rule: "needs_approval/1",
      messageId,
    });
    store.close();

    expect((await cli("approvals")).out).toEqual([
      `${a}  planner  Bash \`git status\`  (needs_approval/1, thread t1)`,
      `${b}  planner  Bash \`ls\`  (needs_approval/1, thread t1)`,
    ]);
    expect((await cli("approve", a)).out).toEqual([
      `approved ${a}: planner Bash \`git status\``,
    ]);
    const rejected = await cli("reject", b, "--reason", "no");
    expect(rejected.out).toEqual([`rejected ${b}: planner Bash \`ls\``]);
    expect((await cli("approvals")).out).toEqual(["no pending approvals"]);
    expect((await cli("approve", a)).code).toBe(1);

    const log = (await cli("log")).out.join("\n");
    expect(log).toContain(
      'planner ? Bash     needs approval by needs_approval "git status"',
    );
    expect(log).toContain(
      `Approved: Bash \`git status\` (request ${a}). Retry it now.`,
    );
    expect(log).toContain(
      `Rejected: Bash \`ls\` (request ${b}): no. Do not retry it.`,
    );
  });

  it("prints usage for a bad command or missing arguments", async () => {
    expect((await cli("fly")).code).toBe(2);
    const res = await cli("send", "planner");
    expect(res.code).toBe(2);
    expect(res.err[0]).toContain("usage: pnpm cli");
    expect((await cli("log", "--limit", "0")).code).toBe(2);
    for (const bad of ["0", "65", "two"]) {
      const res = await cli("run", "--once", "--parallel", bad);
      expect(res.code).toBe(2);
      expect(res.err.join("\n")).toContain("--parallel must be 1-64");
    }
    expect((await cli("approve")).code).toBe(2);
  });

  it("rejects a --stall-minutes outside 0-1440 or not a whole number, for run and serve", async () => {
    for (const command of ["run", "serve"]) {
      for (const value of ["-1", "x", "1441"]) {
        const bad = `--stall-minutes=${value}`;
        const res = await cli(command, "--once", bad);
        expect(res.code).toBe(2);
        // A usage error from our own check, not parseArgs's unknown option.
        expect(res.err.join("\n")).toMatch(/^error: .*--stall-minutes/);
      }
    }
  });

  describe("plan", () => {
    const step = (id: string, agent: string, dependsOn: string[] = []) => ({
      id,
      template: id,
      title: id,
      agent,
      dependsOn,
      acceptance: [],
    });

    function storePlan() {
      const store = new SqliteStore(db);
      store.plans.revise(
        "task-1",
        "adaptive-change",
        {
          size: "small",
          rationale: "one change",
          risks: [],
          steps: [step("scout", "planner")],
          by: "planner",
        },
        { approval: "pending" },
      );
      store.plans.revise(
        "task-1",
        "adaptive-change",
        {
          size: "medium",
          rationale: "touches two modules",
          risks: [],
          steps: [step("scout", "planner"), step("build", "writer", ["scout"])],
          reason: "the scout found a second module",
          by: "planner",
        },
        { approval: "approved", by: "human" },
      );
      store.plans.mark("task-1", "scout", "done", "planner");
      store.close();
    }

    it("prints the plan's fields, steps and revisions", async () => {
      storePlan();
      const res = await cli("plan", "task-1");
      expect(res.code).toBe(0);
      expect(res.out).toEqual([
        "plan for task-1",
        "  workflow: adaptive-change",
        "  version: 2",
        "  size: medium",
        "  approval: approved (v2)",
        "  rationale: touches two modules",
        "steps (1/2 done):",
        "  scout  done  agent planner  depends on none",
        "  build  pending  agent writer  depends on scout",
        "revisions:",
        "  v1  first plan",
        "  v2  the scout found a second module",
      ]);
    });

    it("prints the plan as JSON with --json", async () => {
      storePlan();
      const res = await cli("plan", "task-1", "--json");
      expect(res.code).toBe(0);
      const view = JSON.parse(res.out.join("\n"));
      expect(view).toMatchObject({
        task: "task-1",
        workflow: "adaptive-change",
        version: 2,
        size: "medium",
        approval: "approved",
        rationale: "touches two modules",
        steps: [
          { id: "scout", status: "done", agent: "planner", dependsOn: [] },
          {
            id: "build",
            status: "pending",
            agent: "writer",
            dependsOn: ["scout"],
          },
        ],
        revisions: [
          { version: 1 },
          { version: 2, reason: "the scout found a second module" },
        ],
      });
    });

    it("says there is no plan and exits 1 for a task without one", async () => {
      const res = await cli("plan", "task-none");
      expect(res.code).toBe(1);
      expect(res.err).toEqual(["no plan for task-none"]);
      expect(res.out).toEqual([]);
      expect((await cli("plan")).code).toBe(2);
    });
  });
});
