import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ClaudeCodeRunner } from "../src/adapters/claude/runner.ts";
import { loadAgents } from "../src/adapters/definitions/agents.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { freePort, listenLocal } from "../src/adapters/http/start.ts";
import { EventBus } from "../src/adapters/memory/event-bus.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import {
  CANCELLED,
  CancelRegistry,
  cancelThread,
} from "../src/core/app/cancel.ts";
import { Dispatcher } from "../src/core/app/dispatcher.ts";
import { TurnRegistry } from "../src/core/app/turns.ts";
import type { LiveEvent } from "../src/core/domain/events.ts";
import type { TurnOutcome } from "../src/ports/runner.ts";
import { systemClock } from "./clock.ts";
import { gitRepo } from "./git.ts";
import { prolog } from "./prolog.ts";

const FAKE = join(import.meta.dirname, "fixtures", "fake-claude.mjs");

let root: string;
let store: SqliteStore;
let turns: TurnRegistry;
let bus: EventBus;
let events: LiveEvent[];
let server: { close: () => Promise<void> };
let port: number;
let recordFile: string;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "claude-runner-test-"));
  gitRepo(join(root, "repo"));
  const agents = join(root, "agents");
  for (const [id, md] of [
    [
      "coder",
      "route: claude-code\nworkspace: repo\ncan_message: [planner]\nbash: [ls]",
    ],
    ["planner", "model: default\ncan_message: [coder]"],
  ]) {
    mkdirSync(join(agents, id as string), { recursive: true });
    writeFileSync(
      join(agents, id as string, "agent.md"),
      `---\n${md}\n---\nPrompt.\n`,
    );
  }
  store = new SqliteStore(join(root, "agents.db"));
  turns = new TurnRegistry(systemIds);
  bus = new EventBus();
  events = [];
  bus.subscribe((e) => events.push(e));
  port = await freePort();
  const app = createApp({
    ids: systemIds,
    clock: systemClock,
    store,
    agentsDir: agents,
    token: "page",
    port,
    events: bus,
    turns,
    ...prolog(agents),
  });
  server = await listenLocal(app, port);
  recordFile = join(root, "record.jsonl");
});

afterEach(async () => {
  await server.close();
  store.close();
  rmSync(root, { recursive: true, force: true });
});

type Script = Record<string, unknown>;

/** A dispatcher whose claude-code runner spawns the fake CLI with `script`. */
function setup(
  script: Script,
  opts: {
    timeoutMs?: number;
    sampleMs?: number;
    cancels?: CancelRegistry;
    memoryRoot?: string;
  } = {},
) {
  const runner = new ClaudeCodeRunner({
    store,
    turns,
    port,
    worktreesDir: join(root, "worktrees"),
    events: bus,
    bin: FAKE,
    ...(opts.timeoutMs !== undefined && { timeoutMs: opts.timeoutMs }),
    ...(opts.sampleMs !== undefined && { sampleMs: opts.sampleMs }),
    env: {
      ...process.env,
      CLAUDECODE: "1",
      FAKE_CLAUDE: JSON.stringify({ record: recordFile, ...script }),
    },
  });
  const outcomes: TurnOutcome[] = [];
  const dispatcher = new Dispatcher({
    clock: systemClock,
    store,
    agents: (id) =>
      loadAgents(join(root, "agents"), opts.memoryRoot).find(
        (a) => a.id === id,
      ),
    runners: { "claude-cli": runner },
    gate: prolog(join(root, "agents")).gate,
    events: bus,
    onTurn: (o) => outcomes.push(o),
    ...(opts.cancels && { cancels: opts.cancels }),
  });
  return { dispatcher, outcomes };
}

const task = (body = "fix it", thread = "t1") =>
  store.enqueue({
    thread,
    from: "planner",
    to: "coder",
    kind: "tell",
    body,
    hops: 1,
  });

// The fake claude appends one line per entry while tests poll this file, so
// only lines that already end with a newline are complete; a partial last line
// is skipped until the next read.
const records = (): Record<string, unknown>[] => {
  if (!existsSync(recordFile)) return [];
  const text = readFileSync(recordFile, "utf8");
  return text
    .slice(0, text.lastIndexOf("\n") + 1)
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => JSON.parse(l));
};

const toPlanner = () =>
  store
    .log()
    .flatMap((r) =>
      r.type === "message" && r.message.to === "planner" ? [r.message] : [],
    );

describe("ClaudeCodeRunner with a fake claude", () => {
  it("puts this project's memory index in the system prompt, from an injected memory root", async () => {
    // As serve --memory <dir> passes it: the default data/memory is never read.
    const memoryRoot = join(root, "sandbox-memory");
    const project = join(memoryRoot, "coder", "projects", "repo");
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, ".path"), `${join(root, "repo")}\n`);
    writeFileSync(
      join(project, "audio.md"),
      "---\ndescription: The audio pipeline\nmodified: 2026-12-08T00:00:00.000Z\n---\n- n\n",
    );
    const real = join(root, "data", "memory", "coder", "role");
    mkdirSync(real, { recursive: true });
    writeFileSync(
      join(real, "real-only.md"),
      "---\ndescription: Not for the sandbox\n---\n- n\n",
    );
    const { dispatcher } = setup({ text: "ok" }, { memoryRoot });
    task();
    await dispatcher.runOnce();
    const argv = ((records()[0]?.argv ?? []) as string[]).join(" ");
    expect(argv).toContain(
      `### Project \`repo\` (${join(root, "repo")})\n- \`audio\` (1 note, 2026-12-08): The audio pipeline`,
    );
    expect(argv).not.toContain("real-only");
  });

  /** A working coder task under a parent task, its message queued. */
  function subtask() {
    const parent = store.tasks.create({
      agent: "planner",
      requestedBy: "human",
      input: "work",
    });
    const child = store.tasks.create({
      agent: "coder",
      requestedBy: "planner",
      input: "work",
      parentTaskId: parent.id,
    });
    store.tasks.setState(child.id, "working");
    const message = store.enqueue({
      thread: child.thread,
      from: "planner",
      to: "coder",
      kind: "task",
      body: "work",
      hops: 0,
    });
    const costs = () => ({
      child: store.tasks.get(child.id)?.costUsd,
      parent: store.tasks.get(parent.id)?.costUsd,
    });
    return { message, costs };
  }

  it("adds a failed run's cost to its task and the tasks above", async () => {
    const line = JSON.stringify({
      type: "result",
      subtype: "error_during_execution",
      is_error: true,
      errors: ["something broke"],
      total_cost_usd: 2,
    });
    const { dispatcher } = setup({ steps: [{ raw: line }], result: "none" });
    const { message, costs } = subtask();
    await dispatcher.runOnce();
    expect(store.get(message.id)?.lastError).toBe("something broke");
    expect(costs()).toEqual({ child: 2, parent: 2 });
  });

  it("leaves the cost unchanged when a run dies without a result line", async () => {
    const { dispatcher } = setup({ result: "none", exitCode: 1 });
    const { message, costs } = subtask();
    await dispatcher.runOnce();
    expect(store.get(message.id)?.status).toBe("queued");
    expect(costs()).toEqual({ child: 0, parent: 0 });
  });

  it("runs in the worktree, gates tools, commits a send and saves the session", async () => {
    const { dispatcher, outcomes } = setup({
      steps: [
        { gate: { tool: "Bash", input: { command: "ls" } } },
        { gate: { tool: "Bash", input: { command: "git push" } } },
        {
          mcp: { tool: "send_message", args: { to: "planner", body: "fixed" } },
        },
      ],
      text: "All done.",
    });
    const msg = task();
    await dispatcher.runOnce();

    expect(outcomes[0]).toMatchObject({ status: "done" });
    expect(store.get(msg.id)?.status).toBe("done");
    expect(toPlanner()).toMatchObject([
      {
        from: "coder",
        body: "fixed",
        thread: "t1",
        hops: 2,
        status: "queued",
        cause: msg.id,
      },
    ]);

    const [start, ls, push, send] = records();
    expect(start).toMatchObject({
      prompt: "[from planner] fix it",
      cwd: join(root, "worktrees", "coder"),
    });
    const argv = (start?.argv ?? []) as string[];
    expect(argv.join(" ")).not.toContain(String(start?.token));
    expect(start?.env).not.toContain("CLAUDECODE");
    expect(ls).toMatchObject({
      reply: { hookSpecificOutput: { permissionDecision: "allow" } },
    });
    expect(push).toMatchObject({
      reply: {
        hookSpecificOutput: {
          permissionDecision: "deny",
          permissionDecisionReason: "denied by bash_allowed",
        },
      },
    });
    expect(send).toMatchObject({
      mcp: "send_message",
      text: "sent to planner",
    });

    // The fake prints one assistant reply before each tool call, as Claude does.
    expect(store.steps.forMessage(msg.id)).toEqual([
      { kind: "model_call", round: 1 },
      {
        kind: "tool_call",
        id: "toolu_1",
        name: "Bash",
        args: { command: "ls" },
        result: "allowed by bash_allowed",
        decision: { decision: "allow", rule: "bash_allowed/2" },
      },
      { kind: "model_call", round: 2 },
      {
        kind: "tool_call",
        id: "toolu_2",
        name: "Bash",
        args: { command: "git push" },
        result: "denied by bash_allowed",
        decision: { decision: "deny", rule: "bash_allowed/2" },
      },
      { kind: "model_call", round: 3 },
      {
        kind: "tool_call",
        name: "send_message",
        args: { to: "planner", body: "fixed" },
        result: "sent to planner",
        decision: { decision: "allow", rule: "can_message/2" },
      },
      { kind: "model_call", round: 4, text: "All done." },
    ]);

    expect(argv).not.toContain("--effort");

    expect(store.getSession("coder", "t1")).toMatchObject({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      promptHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(store.log().find((r) => r.type === "turn")).toMatchObject({
      turn: { agent: "coder", outputText: "All done." },
    });
    expect(turns.size).toBe(0);
  });

  describe("subagents (ADR 0048)", () => {
    const withSubagents = (on: boolean) =>
      writeFileSync(
        join(root, "agents", "coder", "agent.md"),
        `---\nroute: claude-code\nworkspace: repo\ncan_message: [planner]\nbash: [ls]\nsubagents: ${on}\n---\nPrompt.\n`,
      );
    const subagent = (late = false) => ({
      steps: [
        {
          subagent: {
            type: "Explore",
            prompt: "look around",
            late,
            steps: [
              { text: "Listing." },
              { gate: { tool: "Bash", input: { command: "ls" } } },
              { gate: { tool: "Bash", input: { command: "git push" } } },
            ],
          },
        },
      ],
    });

    it("gates the subagent's tool calls as the agent's and stores them under the subagent call", async () => {
      withSubagents(true);
      const { dispatcher } = setup(subagent());
      const msg = task();
      await dispatcher.runOnce();

      const gated = records().filter((r) => r.gate);
      expect(
        gated.map((r) => [
          r.gate,
          (r.reply as { hookSpecificOutput: { permissionDecision: string } })
            .hookSpecificOutput.permissionDecision,
        ]),
      ).toEqual([
        ["Agent", "allow"],
        ["Bash", "allow"],
        ["Bash", "deny"],
      ]);
      expect(
        store
          .log()
          .flatMap((r) =>
            r.type === "audit" ? [[r.entry.action, r.entry.rule]] : [],
          ),
      ).toEqual([
        ["tool:Agent", "subagent_allowed/1"],
        ["tool:Bash", "bash_allowed/2"],
        ["tool:Bash", "bash_allowed/2"],
      ]);
      const steps = store.steps.forMessage(msg.id);
      expect(steps.slice(0, 5)).toEqual([
        { kind: "model_call", round: 1 },
        {
          kind: "tool_call",
          id: "toolu_1",
          name: "Agent",
          args: { subagent_type: "Explore", prompt: "look around" },
          result: "allowed by subagent_allowed",
          decision: { decision: "allow", rule: "subagent_allowed/1" },
        },
        { kind: "model_call", round: 1, parent: "toolu_1", text: "Listing." },
        { kind: "model_call", round: 2, parent: "toolu_1" },
        {
          kind: "tool_call",
          id: "toolu_msg_1_sub_2",
          parent: "toolu_1",
          name: "Bash",
          args: { command: "ls" },
          result: "allowed by bash_allowed",
          decision: { decision: "allow", rule: "bash_allowed/2" },
        },
      ]);
      expect(steps).toContainEqual(
        expect.objectContaining({
          parent: "toolu_1",
          name: "Bash",
          decision: { decision: "deny", rule: "bash_allowed/2" },
        }),
      );
      // The main agent's rounds are not the subagent's.
      expect(steps.at(-1)).toMatchObject({ kind: "model_call", round: 2 });
      expect(steps.at(-1)).not.toHaveProperty("parent");
      expect(
        events.filter((e) => e.type === "tool_result").map((e) => e.parent),
      ).toEqual([undefined, "toolu_1", "toolu_1"]);
    });

    it("resolves the parent when task_started comes after the subagent's calls", async () => {
      withSubagents(true);
      const { dispatcher } = setup(subagent(true));
      const msg = task();
      await dispatcher.runOnce();
      const bash = store.steps
        .forMessage(msg.id)
        .filter((s) => s.kind === "tool_call" && s.name === "Bash");
      expect(bash.map((s) => s.parent)).toEqual(["toolu_1", "toolu_1"]);
    });

    it("denies the subagent tool without subagents: true", async () => {
      withSubagents(false);
      const { dispatcher } = setup(subagent());
      task();
      await dispatcher.runOnce();
      const gated = records().filter((r) => r.gate);
      expect(gated).toHaveLength(1);
      expect(gated[0]).toMatchObject({
        gate: "Agent",
        reply: {
          hookSpecificOutput: {
            permissionDecision: "deny",
            permissionDecisionReason: "denied by subagent_allowed",
          },
        },
      });
    });
  });

  it("runs an instantiated agent's threads in their own worktrees (ADR 0051)", async () => {
    writeFileSync(
      join(root, "agents", "coder", "agent.md"),
      "---\nroute: claude-code\nworkspace: repo\nkind: instantiated\n---\nPrompt.\n",
    );
    const other = join(root, "worktrees", "coder@t2", "x.txt");
    const mine = join(root, "worktrees", "coder@t1", "x.txt");
    const { dispatcher } = setup({
      steps: [
        { gate: { tool: "Edit", input: { file_path: mine } } },
        { gate: { tool: "Edit", input: { file_path: other } } },
      ],
    });
    task("one", "t1");
    task("two", "t2");
    await dispatcher.runUntilIdle({ parallel: 2, pollMs: 5 });
    const starts = records().filter((r) => r.argv);
    expect(starts.map((r) => r.cwd).sort()).toEqual([
      join(root, "worktrees", "coder@t1"),
      join(root, "worktrees", "coder@t2"),
    ]);
    // In t1's turn, an edit in t2's worktree is outside the workdir.
    const t1Edits = store
      .log()
      .flatMap((r) =>
        r.type === "audit" && r.entry.action === "tool:Edit" ? [r.entry] : [],
      )
      .filter((e) => store.get(e.messageId ?? "")?.thread === "t1");
    expect(t1Edits.map((e) => [e.args.file_path, e.decision])).toEqual([
      [mine, "allow"],
      [other, "deny"],
    ]);
  });

  it("measures the turn: context, tokens, cost, time, memory and CPU (ADR 0053)", async () => {
    const { dispatcher } = setup(
      {
        steps: [
          { sleep: 120 },
          { gate: { tool: "Read", input: { file_path: "a.txt" } } },
        ],
      },
      { sampleMs: 20 },
    );
    const msg = task();
    await dispatcher.runOnce();
    const live = events.filter((e) => e.type === "turn_metrics");
    expect(live.length).toBeGreaterThan(0);
    expect(live.at(-1)).toMatchObject({ agent: "coder", messageId: msg.id });
    const [turn] = store.activity("coder").turns;
    // The fake prints usage per reply and modelUsage on the result, like the real CLI.
    expect(turn?.metrics).toMatchObject({
      contextTokens: 1200,
      contextWindow: 200000,
      inputTokens: 30,
      cachedTokens: 2400,
      outputTokens: 50,
      costUsd: 0.01,
      durationMs: 1234,
    });
    expect(turn?.metrics?.peakRssBytes).toBeGreaterThan(0);
    expect(turn?.metrics?.cpuSeconds).toBeGreaterThanOrEqual(0);
  });

  it("runs with the agent's effort", async () => {
    writeFileSync(
      join(root, "agents", "coder", "agent.md"),
      "---\nroute: claude-code\nworkspace: repo\neffort: low\n---\nPrompt.\n",
    );
    const { dispatcher } = setup({});
    task();
    await dispatcher.runOnce();
    const argv = (records()[0]?.argv ?? []) as string[];
    expect(argv[argv.indexOf("--effort") + 1]).toBe("low");
  });

  it("emits model calls per reply and a finished turn with the output", async () => {
    const { dispatcher } = setup({
      steps: [{ gate: { tool: "Read", input: { file_path: "a.txt" } } }],
      text: "Read it.",
    });
    task();
    await dispatcher.runOnce();
    // turn_metrics come from timed samples too; their count varies.
    const types = events.map((e) => e.type).filter((t) => t !== "turn_metrics");
    expect(types).toEqual([
      "turn_started",
      "model_call",
      "tool_result",
      "model_call",
      "turn_finished",
    ]);
    expect(events.at(-1)).toMatchObject({ status: "done", output: "Read it." });
  });

  it("resumes the thread's session on the next message", async () => {
    const { dispatcher } = setup({});
    task("first");
    await dispatcher.runOnce();
    const session = store.getSession("coder", "t1")?.id;
    task("second");
    await dispatcher.runOnce();
    const [first, second] = records();
    expect(first?.argv).not.toContain("--resume");
    const argv = second?.argv as string[];
    expect(argv[argv.indexOf("--resume") + 1]).toBe(session);
    expect(second?.prompt).toBe("[from planner] second");
  });

  it("sends changed instructions in the message, since a resumed session keeps its first prompt", async () => {
    const { dispatcher } = setup({});
    task("first");
    await dispatcher.runOnce();
    writeFileSync(
      join(root, "agents", "coder", "agent.md"),
      "---\nroute: claude-code\nworkspace: repo\ncan_message: [planner, writer]\n---\nNew prompt.\n",
    );
    task("second");
    await dispatcher.runOnce();
    task("third");
    await dispatcher.runOnce();
    const [, second, third] = records();
    expect(second?.prompt).toMatch(/^\[runtime\] Your instructions changed/);
    expect(second?.prompt).toContain("New prompt.");
    expect(second?.prompt).toContain("`writer`");
    expect(String(second?.prompt).endsWith("[from planner] second")).toBe(true);
    expect(third?.prompt).toBe("[from planner] third");
  });

  it("keeps sessions apart per thread", async () => {
    const { dispatcher } = setup({});
    task("a", "t1");
    task("b", "t2");
    await dispatcher.runUntilIdle();
    expect(store.getSession("coder", "t1")?.id).not.toBe(
      store.getSession("coder", "t2")?.id,
    );
    expect(records()[1]?.argv).not.toContain("--resume");
  });

  it.each([
    ["an error result", { result: "error" }, "something broke"],
    [
      "a non-zero exit after success",
      { exitCode: 2 },
      "claude exited with code 2",
    ],
    ["no result at all", { result: "none" }, "ended without a result"],
    ["a non-JSON line", { steps: [{ raw: "Error: boom" }] }, "non-JSON line"],
    [
      "agentbus not connected",
      { agentbus: "failed" },
      "agentbus MCP server is failed",
    ],
  ])("releases on %s and sends nothing", async (_, script, error) => {
    const { dispatcher, outcomes } = setup({
      steps: [
        { mcp: { tool: "send_message", args: { to: "planner", body: "x" } } },
      ],
      ...script,
    } as Script);
    const msg = task();
    await dispatcher.runOnce();
    expect(outcomes[0]?.status).toBe("released");
    expect(outcomes[0]?.error).toContain(error);
    expect(store.get(msg.id)).toMatchObject({ status: "queued" });
    expect(toPlanner()).toEqual([]);
    expect(turns.size).toBe(0);
  });

  it("holds a question to the human until the turn commits (ADR 0055)", async () => {
    const ask = {
      mcp: {
        tool: "ask_human",
        args: { question: "Ship it?", options: ["Yes", "No"] },
      },
    };
    const failed = setup({ steps: [ask], result: "error" } as Script);
    const msg = task();
    await failed.dispatcher.runOnce();
    expect(failed.outcomes[0]?.status).toBe("released");
    expect(store.questions.pending()).toEqual([]);

    // The retry of the same message asks again, and this time it commits.
    const ok = setup({ steps: [ask], text: "Asked." });
    await ok.dispatcher.runOnce();
    expect(ok.outcomes[0]?.status).toBe("done");
    const asked = records().find((r) => r.mcp === "ask_human");
    expect(asked?.text).toMatch(
      /^asked \(question [0-9a-f]{8}\); end your turn/,
    );
    expect(store.questions.pending()).toMatchObject([
      {
        agent: "coder",
        messageId: msg.id,
        question: "Ship it?",
        options: ["Yes", "No"],
      },
    ]);
  });

  it("stops a running turn when the human cancels its thread; its send never commits (ADR 0058)", async () => {
    const cancels = new CancelRegistry(systemClock);
    const { dispatcher, outcomes } = setup(
      {
        steps: [
          { mcp: { tool: "send_message", args: { to: "planner", body: "x" } } },
          { sleep: 5000 },
        ],
      },
      { cancels },
    );
    const msg = task();
    const started = Date.now();
    const run = dispatcher.runOnce();
    // Wait until the send was made, then cancel.
    while (!records().some((r) => r.mcp === "send_message")) {
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(cancelThread({ store, cancels }, "t1")).toMatchObject({
      messageIds: [msg.id],
      stopped: 1,
    });
    await run;
    expect(Date.now() - started).toBeLessThan(4000);
    expect(outcomes[0]).toMatchObject({
      status: "cancelled",
      error: CANCELLED,
    });
    expect(store.get(msg.id)).toMatchObject({
      status: "failed",
      lastError: CANCELLED,
    });
    expect(toPlanner()).toEqual([]);
    expect(turns.size).toBe(0);
  });

  it("kills a run that takes too long", async () => {
    const { dispatcher, outcomes } = setup(
      { steps: [{ sleep: 5000 }] },
      { timeoutMs: 300 },
    );
    task();
    await dispatcher.runOnce();
    expect(outcomes[0]).toMatchObject({
      status: "released",
      error: "timed out after 0s",
    });
  });

  it("flags a run its own timer stopped as timed out, and a cancelled turn not", async () => {
    const timed = setup({ steps: [{ sleep: 5000 }] }, { timeoutMs: 50 });
    const slow = task("slow", "t1");
    await timed.dispatcher.runOnce();
    expect(timed.outcomes[0]).toMatchObject({
      status: "released",
      timedOut: true,
    });
    // The released message is queued again; drop it so the next claim is t2's.
    store.fail(slow.id, "dropped");

    const cancels = new CancelRegistry(systemClock);
    const stopped = setup(
      {
        steps: [
          { mcp: { tool: "send_message", args: { to: "planner", body: "x" } } },
          { sleep: 5000 },
        ],
      },
      { cancels },
    );
    task("stopped", "t2");
    const run = stopped.dispatcher.runOnce();
    while (!records().some((r) => r.mcp === "send_message")) {
      await new Promise((r) => setTimeout(r, 20));
    }
    cancelThread({ store, cancels }, "t2");
    await run;
    expect(stopped.outcomes[0]).toMatchObject({ status: "cancelled" });
    expect(stopped.outcomes[0]).not.toHaveProperty("timedOut");
  });

  it("forgets a session whose transcript is gone, so the retry starts fresh", async () => {
    store.saveSession("coder", "t1", {
      id: "missing-session",
      promptHash: null,
    });
    const { dispatcher, outcomes } = setup({});
    task();
    await dispatcher.runOnce();
    expect(outcomes[0]?.error).toContain("No conversation found");
    expect(store.getSession("coder", "t1")).toBeNull();
    await dispatcher.runOnce();
    expect(outcomes[1]?.status).toBe("done");
  });

  it("fails a refused turn at once, with the reason (ADR 0178)", async () => {
    const line = (m: object) => ({ raw: JSON.stringify(m) });
    const { dispatcher, outcomes } = setup({
      steps: [
        line({
          type: "system",
          subtype: "model_refusal_no_fallback",
          original_model: "claude-opus-5-6",
          api_refusal_category: "cyber",
        }),
        line({ type: "result", subtype: "success", stop_reason: "refusal" }),
      ],
      result: "none",
    });
    task();
    await dispatcher.runUntilIdle();
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({
      status: "failed",
      error: "claude-opus-5-6 refused the request (cyber)",
    });
  });

  it("releases when the workspace is not a git repo", async () => {
    writeFileSync(
      join(root, "agents", "coder", "agent.md"),
      "---\nroute: claude-code\nworkspace: nowhere\n---\nPrompt.\n",
    );
    const { dispatcher, outcomes } = setup({});
    task();
    await dispatcher.runOnce();
    expect(outcomes[0]?.status).toBe("released");
    expect(outcomes[0]?.error).toMatch(/not a git repository/);
  });
});
