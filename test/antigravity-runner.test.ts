import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AntigravityRunner } from "../src/adapters/antigravity/runner.ts";
import { loadAgents } from "../src/adapters/definitions/agents.ts";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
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
import { createTask } from "../src/core/app/task-service.ts";
import { TurnRegistry } from "../src/core/app/turns.ts";
import type { TurnOutcome } from "../src/ports/runner.ts";
import { systemClock } from "./clock.ts";
import { gitRepo } from "./git.ts";
import { hostPorts } from "./ports.ts";
import { prolog } from "./prolog.ts";

const FAKE = join(import.meta.dirname, "fixtures", "fake-agy.mjs");

let root: string;
let home: string;
let store: SqliteStore;
let turns: TurnRegistry;
let bus: EventBus;
let server: { close: () => Promise<void> };
let port: number;
let recordFile: string;
/** The runner's temp folder, outside `root`, which stands for the data folder. */
let tmp: string;
let oldTmpdir: string | undefined;

const writeCoder = (prompt = "Prompt.", frontmatter = "") =>
  writeFileSync(
    join(root, "agents", "coder", "agent.md"),
    `---\nrunner: antigravity-cli\nmodel: gemini-3-pro\nworkspace: repo\ncan_message: [planner]\nbash: [ls]\n${frontmatter}---\n${prompt}\n`,
  );

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "antigravity-runner-test-"));
  home = join(root, "home");
  mkdirSync(home);
  gitRepo(join(root, "repo"));
  const agents = join(root, "agents");
  mkdirSync(join(agents, "coder"), { recursive: true });
  mkdirSync(join(agents, "planner"), { recursive: true });
  writeCoder();
  writeFileSync(
    join(agents, "planner", "agent.md"),
    "---\nmodel: default\ncan_message: [coder]\n---\nPrompt.\n",
  );
  store = new SqliteStore(join(root, "agents.db"));
  turns = new TurnRegistry(systemIds);
  bus = new EventBus();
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
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "antigravity-runner-tmp-")));
  oldTmpdir = process.env.TMPDIR;
  process.env.TMPDIR = tmp;
});

afterEach(async () => {
  vi.useRealTimers();
  if (oldTmpdir === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = oldTmpdir;
  rmSync(tmp, { recursive: true, force: true });
  await server.close();
  store.close();
  rmSync(root, { recursive: true, force: true });
});

type Script = Record<string, unknown>;

/** A dispatcher whose antigravity-cli runner spawns the fake CLI with `script`. */
function setup(
  script: Script = {},
  opts: {
    timeoutMs?: number;
    toolWaitMs?: number;
    port?: number;
    cancels?: CancelRegistry;
    bin?: string;
  } = {},
) {
  const runner = new AntigravityRunner({
    store,
    turns,
    port: opts.port ?? port,
    worktreesDir: join(root, "worktrees"),
    events: bus,
    bin: opts.bin ?? FAKE,
    home,
    ...(opts.timeoutMs !== undefined && { timeoutMs: opts.timeoutMs }),
    ...(opts.toolWaitMs !== undefined && { toolWaitMs: opts.toolWaitMs }),
    env: {
      ...process.env,
      FAKE_AGY: JSON.stringify({ record: recordFile, ...script }),
    },
  });
  const outcomes: TurnOutcome[] = [];
  const dispatcher = new Dispatcher({
    clock: systemClock,
    store,
    agents: (id) => loadAgents(join(root, "agents")).find((a) => a.id === id),
    runners: { "antigravity-cli": runner },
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

// Only lines that already end with a newline are complete.
const records = (): Record<string, unknown>[] => {
  if (!existsSync(recordFile)) return [];
  const text = readFileSync(recordFile, "utf8");
  return text
    .slice(0, text.lastIndexOf("\n") + 1)
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => JSON.parse(l));
};

/** One entry per spawn of the fake. */
const starts = () => records().filter((r) => r.argv);

const content = (start: Record<string, unknown> | undefined): string =>
  JSON.parse(String(start?.stdin)).message.content;

const sent = () =>
  store
    .log()
    .flatMap((r) =>
      r.type === "message" &&
      r.message.from === "coder" &&
      r.message.to === "planner"
        ? [r.message]
        : [],
    );

const committed = () => store.log().filter((r) => r.type === "turn");

/** The first spawn's `--add-dir`. */
const runDir = (): string => {
  const argv = starts()[0]?.argv as string[];
  return String(argv[argv.indexOf("--add-dir") + 1]);
};

/** The run folders left in the temp folder. */
const runDirs = () =>
  readdirSync(tmp).filter((name) => name.startsWith("agentbus-agy-"));

/** The files of the data folder with `text` in them, but the fake's record. */
const filesWith = (text: string): string[] =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
    .filter((p) => p !== recordFile && readFileSync(p).includes(text));

const send = {
  mcp: { tool: "send_message", args: { to: "planner", body: "fixed" } },
};
const read = { tool: "read_file", args: { Path: "a.txt" } };
const ls = { tool: "run_command", args: { CommandLine: "ls" } };
const push = { tool: "run_command", args: { CommandLine: "git push" } };

/**
 * Runs one turn with the runner's timers held back until the fake has got to
 * `ready`, so a slow machine cannot stop it sooner. The run must still go on
 * 1 ms before `ms` have passed, and the timer of `ms` must then end it.
 */
async function runPast(
  dispatcher: Dispatcher,
  ms: number,
  ready: () => boolean,
): Promise<void> {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  let ended = false;
  const run = dispatcher.runOnce().finally(() => {
    ended = true;
  });
  while (!ready() && !ended) await delay(20);
  await vi.advanceTimersByTimeAsync(ms - 1);
  await delay(200);
  expect(ended).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  vi.useRealTimers();
  await run;
}

const sentByFake = () => records().some((r) => r.mcp === "send_message");

/** The turn failed for good: no retry, held sends dropped, nothing committed. */
function expectStopped(outcomes: TurnOutcome[], msg: { id: string }): void {
  expect(outcomes[0]?.status).toBe("failed");
  expect(store.get(msg.id)?.status).toBe("failed");
  expect(starts()).toHaveLength(1);
  expect(sent()).toEqual([]);
  expect(committed()).toEqual([]);
  expect(turns.size).toBe(0);
  expect(existsSync(runDir())).toBe(false);
}

describe("AntigravityRunner with a fake agy", () => {
  it("runs in the worktree, commits a send, and stores steps and tokens without a cost", async () => {
    const { dispatcher, outcomes } = setup({
      steps: [read, ls, push, send],
      response: "All done.",
    });
    const msg = task();
    await dispatcher.runOnce();

    expect(outcomes[0]).toMatchObject({ status: "done" });
    expect(store.get(msg.id)?.status).toBe("done");
    expect(sent()).toMatchObject([
      { body: "fixed", thread: "t1", hops: 2, cause: msg.id },
    ]);

    const [start] = starts();
    expect(start?.cwd).toBe(join(root, "worktrees", "coder"));
    const argv = start?.argv as string[];
    expect(argv[argv.indexOf("--add-dir") + 1]).toContain(
      join(tmp, "agentbus-agy-"),
    );
    expect(argv[argv.indexOf("--model") + 1]).toBe("gemini-3-pro");
    expect(argv).not.toContain("--conversation");
    expect(String(start?.stdin).indexOf("\n")).toBe(
      String(start?.stdin).length - 1,
    );
    expect(content(start)).toContain("Prompt.");
    expect(content(start).endsWith("[from planner] fix it")).toBe(true);

    expect(
      records()
        .filter((r) => r.hook === "run_command")
        .map((r) => (r.reply as { decision: string }).decision),
    ).toEqual(["auto_approve", "deny"]);
    expect(store.steps.forMessage(msg.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "tool_call", name: "Read" }),
        expect.objectContaining({ kind: "tool_call", name: "send_message" }),
      ]),
    );
    expect(committed()).toMatchObject([
      { turn: { agent: "coder", outputText: "All done." } },
    ]);
    const metrics = store.activity("coder").turns[0]?.metrics;
    expect(metrics).toMatchObject({
      inputTokens: 100,
      cachedTokens: 40,
      outputTokens: 20,
    });
    expect(metrics).not.toHaveProperty("costUsd");
    expect(turns.size).toBe(0);
  });

  it("lets an allowed tool step pass, also when the hook answers after the ACTIVE step", async () => {
    const { dispatcher, outcomes } = setup(
      { steps: [read, read, { ...ls, late: 150 }] },
      { toolWaitMs: 5000 },
    );
    task();
    await dispatcher.runOnce();
    expect(outcomes[0]).toMatchObject({ status: "done" });
  });

  // The same key as `ls`, but the gate denies a daemon.
  const daemonLs = {
    tool: "run_command",
    args: { CommandLine: "ls", IsDaemon: true },
  };

  async function expectCommitted(steps: object[], toolWaitMs = 5000) {
    const { dispatcher, outcomes } = setup({ steps }, { toolWaitMs });
    task();
    await dispatcher.runOnce();
    expect(outcomes[0]?.error).toBeUndefined();
    expect(outcomes[0]).toMatchObject({ status: "done" });
  }

  it.each([
    ["at once", [push, send], 5000],
    ["after a pause", [{ ...push, late: 100, pause: 300 }, send], 5000],
    [
      "and toolWaitMs then passes",
      [{ ...push, late: 50 }, { sleep: 2000 }, send],
      1500,
    ],
  ])(
    "goes on and commits when a denied call ends in ERROR %s",
    async (_, steps, toolWaitMs) => {
      await expectCommitted(steps, toolWaitMs);
      expect(sent()).toMatchObject([{ body: "fixed" }]);
    },
  );

  it("commits when an allowed call ends in ERROR", async () => {
    await expectCommitted([{ ...ls, fail: true }, send]);
  });

  it.each([
    ["denied first", [daemonLs, ls]],
    ["allowed first", [ls, daemonLs]],
  ])(
    "commits one command denied once and allowed once, %s",
    async (_, steps) => {
      await expectCommitted(steps);
      expect(
        records()
          .filter((r) => r.hook === "run_command")
          .map((r) => (r.reply as { decision: string }).decision)
          .sort(),
      ).toEqual(["auto_approve", "deny"]);
    },
  );

  it("stops a denied call that never ends only after toolWaitMs", async () => {
    const { dispatcher, outcomes } = setup(
      {
        steps: [
          { ...push, states: ["ACTIVE"] },
          { sleep: 300 },
          send,
          // Longer than the test may take: only the timer can end the run.
          { sleep: 60_000 },
        ],
      },
      { toolWaitMs: 2000 },
    );
    const msg = task();
    await runPast(dispatcher, 2000, sentByFake);
    // agy was still running after the ACTIVE step of the denied call.
    expect(sentByFake()).toBe(true);
    expectStopped(outcomes, msg);
  }, 30_000);

  it("stops the turn for good on an ERROR step with no hook call", async () => {
    const { dispatcher, outcomes } = setup({
      steps: [send, { ...read, hook: false, fail: true }],
    });
    const msg = task();
    await dispatcher.runOnce();
    expect(outcomes[0]?.error).toContain("without an allow decision");
    expectStopped(outcomes, msg);
  });

  /** One line of one of several `ls` calls that run at the same time. */
  const line = (index: number, state: string, hook = true) => ({
    ...ls,
    index,
    hook,
    states: [state],
  });

  it("commits two parallel equal calls that the hook both allowed", async () => {
    await expectCommitted([
      line(11, "ACTIVE"),
      line(12, "ACTIVE"),
      line(11, "DONE", false),
      line(12, "DONE", false),
    ]);
  });

  it("lets a parallel call end DONE before the hook decides on its twin", async () => {
    await expectCommitted([
      line(11, "ACTIVE"),
      line(12, "ACTIVE", false),
      line(11, "DONE", false),
      line(12, "DONE"),
    ]);
  });

  it("stops two parallel equal calls that both end DONE on one hook call", async () => {
    const { dispatcher, outcomes } = setup({
      steps: [
        send,
        line(11, "ACTIVE"),
        line(12, "ACTIVE", false),
        line(11, "DONE", false),
        line(12, "DONE", false),
      ],
    });
    const msg = task();
    await dispatcher.runOnce();
    expectStopped(outcomes, msg);
  });

  /** An allowed `ls` that ends in ERROR, then one more that no hook saw. */
  const unseenAfterError = [
    line(11, "ACTIVE"),
    { ...line(11, "ERROR", false), fail: true },
    line(12, "ACTIVE", false),
  ];

  it("stops an unfinished call with no hook call after an allowed one of its key ended in ERROR", async () => {
    // Longer than the test may take: only the end of the run can stop it.
    const { dispatcher, outcomes } = setup(
      { steps: [send, ...unseenAfterError] },
      { toolWaitMs: 60_000 },
    );
    const msg = task();
    await dispatcher.runOnce();
    expectStopped(outcomes, msg);
    expect(outcomes[0]?.error).toContain("without an allow decision");
  });

  it("stops after toolWaitMs a call with no hook call after an allowed one of its key ended in ERROR", async () => {
    const { dispatcher, outcomes } = setup(
      { steps: [...unseenAfterError, { sleep: 300 }, send, { sleep: 60_000 }] },
      { toolWaitMs: 2000 },
    );
    const msg = task();
    await runPast(dispatcher, 2000, sentByFake);
    // agy was still running after the ACTIVE step no hook saw.
    expect(sentByFake()).toBe(true);
    expectStopped(outcomes, msg);
    expect(outcomes[0]?.error).toContain("without an allow decision");
  }, 30_000);

  it.each([
    ["at once", ls],
    ["after its ACTIVE step", { ...ls, late: 150 }],
  ])(
    "commits a second allowed call after one that ended in ERROR, the hook answering %s",
    async (_, second) => {
      await expectCommitted([{ ...ls, fail: true }, second, send]);
    },
  );

  const tokens = (input: number, output: number, cacheRead: number) => ({
    input_tokens: input,
    output_tokens: output,
    thinking_tokens: 0,
    cache_read_tokens: cacheRead,
    total_tokens: input + output,
  });

  it("sums the usage of the turn's steps and takes the context from the last", async () => {
    const { dispatcher } = setup({
      steps: [
        { reply: { usage: tokens(18043, 51, 0) } },
        read,
        { reply: { usage: tokens(500, 30, 17000) } },
        read,
      ],
    });
    task();
    await dispatcher.runOnce();
    // The last step is the final reply: 100 in, 20 out, 40 read from the cache.
    expect(store.activity("coder").turns[0]?.metrics).toMatchObject({
      inputTokens: 18643,
      outputTokens: 101,
      cachedTokens: 17040,
      contextTokens: 140,
    });
  });

  it("records no tokens from result.usage when no step has usage", async () => {
    const { dispatcher } = setup({ usage: false });
    task();
    await dispatcher.runOnce();
    const metrics = store.activity("coder").turns[0]?.metrics;
    expect(metrics).toMatchObject({
      inputTokens: 0,
      cachedTokens: 0,
      outputTokens: 0,
    });
    expect(metrics).not.toHaveProperty("contextTokens");
  });

  it("stores no model call for a step with usage only", async () => {
    const { dispatcher } = setup({ steps: [{ reply: {} }, read] });
    const msg = task();
    await dispatcher.runOnce();
    expect(
      store.steps.forMessage(msg.id).filter((s) => s.kind === "model_call"),
    ).toMatchObject([{ text: "Done." }]);
  });

  it("clears the session of a conversation agy does not know, then starts anew", async () => {
    store.saveSession("coder", "t1", { id: "gone", promptHash: null });
    const { dispatcher, outcomes } = setup({ unknown: true });
    task();
    await dispatcher.runOnce();
    expect(outcomes[0]?.status).toBe("released");
    expect(outcomes[0]?.error).toContain('conversation "gone" not found');
    expect(store.getSession("coder", "t1")).toBeNull();
    await dispatcher.runOnce();
    expect(outcomes[1]).toMatchObject({ status: "done" });
    expect(starts()[1]?.argv).not.toContain("--conversation");
  });

  it("keeps the run files private, then removes them, with the token on no command line", async () => {
    const { dispatcher } = setup();
    task();
    await dispatcher.runOnce();
    const [start] = starts();
    const token = String(start?.token);
    expect(token).not.toBe("");
    const files = start?.files as Record<
      string,
      { text: string; mode: number }
    >;
    expect(files["mcp_config.json"]?.mode).toBe(0o600);
    expect(files["mcp_config.json"]?.text).toContain(token);
    expect(files["hooks.json"]?.text).not.toContain(token);
    expect(String(start?.argv)).not.toContain(token);
    expect(existsSync(runDir())).toBe(false);
  });

  // The sleep holds agy running while the data folder is searched.
  const held = [send, { sleep: 1000 }];

  it.each([
    ["success", "done", { steps: held }],
    ["a failure", "released", { steps: held, result: "error" }],
    ["a violation", "failed", { steps: [...held, { ...read, hook: false }] }],
  ])(
    "keeps the token out of the data folder, and removes the run folder after %s",
    async (_, status, script) => {
      const { dispatcher, outcomes } = setup(script);
      task();
      const run = dispatcher.runOnce();
      while (!records().some((r) => r.mcp === "send_message")) {
        await new Promise((r) => setTimeout(r, 20));
      }
      const found = filesWith(String(starts()[0]?.token));
      const during = runDirs();
      expect(outcomes).toEqual([]);
      await run;
      expect(outcomes[0]?.status).toBe(status);
      expect(found).toEqual([]);
      expect(during).toHaveLength(1);
      expect(runDir()).toBe(join(tmp, String(during[0])));
      expect(existsSync(runDir())).toBe(false);
    },
  );

  it("removes the run files after a failed run", async () => {
    const { dispatcher, outcomes } = setup({ result: "error" });
    const msg = task();
    await dispatcher.runOnce();
    expect(outcomes[0]?.status).toBe("released");
    expect(outcomes[0]?.error).toContain("something broke");
    expect(store.get(msg.id)?.status).toBe("queued");
    const [start] = starts();
    expect(String(start?.argv)).not.toContain(String(start?.token));
    expect(existsSync(runDir())).toBe(false);
  });

  it.each([
    ["a non-zero exit after success", { exitCode: 2 }],
    ["no result at all", { result: "none" }],
  ])("does not commit on %s", async (_, script) => {
    const { dispatcher, outcomes } = setup({ steps: [send], ...script });
    task();
    await dispatcher.runOnce();
    expect(outcomes[0]?.status).toBe("released");
    expect(sent()).toEqual([]);
    expect(committed()).toEqual([]);
  });

  it("passes --conversation on the next message and does not resend the instructions", async () => {
    const { dispatcher } = setup();
    task("first");
    await dispatcher.runOnce();
    const session = store.getSession("coder", "t1");
    expect(session).toMatchObject({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      promptHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    task("second");
    await dispatcher.runOnce();
    const [, second] = starts();
    const argv = second?.argv as string[];
    expect(argv[argv.indexOf("--conversation") + 1]).toBe(session?.id);
    expect(content(second)).toBe("[from planner] second");
  });

  it("sends a changed agent prompt again, once", async () => {
    const { dispatcher } = setup();
    task("first");
    await dispatcher.runOnce();
    writeCoder("New prompt.");
    task("second");
    await dispatcher.runOnce();
    task("third");
    await dispatcher.runOnce();
    const [, second, third] = starts();
    expect(content(second)).toContain("New prompt.");
    expect(content(second).endsWith("[from planner] second")).toBe(true);
    expect(content(third)).toBe("[from planner] third");
  });

  it("clears the session when a resumed run fails before init", async () => {
    store.saveSession("coder", "t1", { id: "gone", promptHash: null });
    const { dispatcher, outcomes } = setup({
      init: false,
      result: "none",
      exitCode: 1,
    });
    task();
    await dispatcher.runOnce();
    expect(outcomes[0]?.status).toBe("released");
    expect(starts()[0]?.argv).toContain("gone");
    expect(store.getSession("coder", "t1")).toBeNull();
  });

  it("never spawns agy when the preflight fails, and retries as usual", async () => {
    // Nothing listens there: the hook denies, but the server records nothing.
    const { dispatcher, outcomes } = setup({}, { port: await freePort() });
    const msg = task();
    await dispatcher.runOnce();
    expect(outcomes[0]?.status).toBe("released");
    expect(store.get(msg.id)?.status).toBe("queued");
    expect(starts()).toEqual([]);
    expect(runDirs()).toEqual([]);
    expect(turns.size).toBe(0);
  });

  it.each([
    ["worktree", ".agents/hooks.json"],
    ["worktree", ".agents/plugins"],
    ["worktree", ".agents/mcp_config.json"],
    ["home", ".gemini/config/hooks.json"],
  ])("refuses to start when the %s has %s", async (where, file) => {
    // A first turn makes the worktree.
    const { dispatcher, outcomes } = setup();
    task("first");
    await dispatcher.runOnce();
    const base = where === "home" ? home : join(root, "worktrees", "coder");
    const path = join(base, file);
    if (file.endsWith(".json")) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, "{}\n");
    } else {
      mkdirSync(path, { recursive: true });
    }
    const msg = task("second");
    await dispatcher.runOnce();
    expect(outcomes[1]?.status).toBe("failed");
    expect(outcomes[1]?.error).toContain(file);
    expect(store.get(msg.id)?.status).toBe("failed");
    expect(starts()).toHaveLength(1);
  });

  it.each<[string, Script[], Script?]>([
    ["a tool step with no decision", [send, { ...read, hook: false }]],
    [
      "a tool step for another path than the hook allowed",
      [send, { ...read, parameters: { Path: "b.txt" } }],
    ],
    [
      "more tool steps than allow decisions",
      [send, read, { ...read, hook: false }],
    ],
    ["a denied call that ran anyway", [send, { ...push, anyway: true }]],
    [
      "a hook that is never called",
      [
        { ...send, hook: false },
        { ...ls, hook: false },
      ],
    ],
    [
      "an MCP step without ServerName and ToolName",
      [send, { ...send, parameters: {} }],
    ],
    ["a malformed line", [send, { raw: "Error: boom" }]],
    ["changed hooks.json", [send, { tamper: "hooks.json" }, read]],
    ["changed mcp_config.json", [send, { tamper: "mcp_config.json" }, read]],
    [
      "an ACTIVE step with no decision when agy exits with no result",
      [send, { ...ls, hook: false, states: ["ACTIVE"] }],
      { result: "none" },
    ],
  ])("stops the turn for good on %s", async (_, steps, script) => {
    // Longer than the test may take: only the end of the run can stop it.
    const { dispatcher, outcomes } = setup(
      { steps, ...script },
      { toolWaitMs: 60_000 },
    );
    const msg = task();
    await dispatcher.runOnce();
    expectStopped(outcomes, msg);
  });

  it("stops after toolWaitMs when an ACTIVE step gets no decision", async () => {
    const { dispatcher, outcomes } = setup(
      {
        // The send comes after, so the runner has read the ACTIVE step by then.
        steps: [
          { ...ls, hook: false, states: ["ACTIVE"] },
          { sleep: 300 },
          send,
          { sleep: 60_000 },
        ],
      },
      { toolWaitMs: 200 },
    );
    const msg = task();
    await runPast(dispatcher, 200, sentByFake);
    expectStopped(outcomes, msg);
  }, 30_000);

  it.each([
    ["no send", [{ stderr: "tool refused: no permission" }]],
    ["a held send", [send, { stderr: "tool refused: no permission" }]],
  ])(
    "fails a SUCCESS with an empty response and %s, showing stderr",
    async (_, steps) => {
      const { dispatcher, outcomes } = setup({ steps, response: "" });
      task();
      await dispatcher.runOnce();
      expect(outcomes[0]?.status).not.toBe("done");
      expect(outcomes[0]?.error).toContain("tool refused: no permission");
      expect(sent()).toEqual([]);
      expect(committed()).toEqual([]);
    },
  );

  it("commits an empty response when the turn holds a send and stderr is empty", async () => {
    const { dispatcher, outcomes } = setup({ steps: [send], response: "" });
    task();
    await dispatcher.runOnce();
    expect(outcomes[0]).toMatchObject({ status: "done" });
    expect(sent()).toMatchObject([{ body: "fixed" }]);
  });

  it("kills a run that takes too long and flags it as timed out", async () => {
    const { dispatcher, outcomes } = setup(
      { steps: [{ sleep: 60_000 }] },
      { timeoutMs: 500 },
    );
    task();
    await runPast(dispatcher, 500, () => starts().length > 0);
    expect(outcomes[0]).toMatchObject({
      status: "released",
      error: "timed out after 1s",
      timedOut: true,
    });
    expect(existsSync(runDir())).toBe(false);
  }, 30_000);

  it("stops a running turn when the human cancels its thread; its send never commits", async () => {
    const cancels = new CancelRegistry(systemClock);
    const { dispatcher, outcomes } = setup(
      { steps: [send, { sleep: 8000 }] },
      { cancels },
    );
    const msg = task();
    const run = dispatcher.runOnce();
    while (!records().some((r) => r.mcp === "send_message")) {
      await new Promise((r) => setTimeout(r, 20));
    }
    cancelThread({ store, cancels }, "t1");
    await run;
    expect(outcomes[0]).toMatchObject({
      status: "cancelled",
      error: CANCELLED,
    });
    expect(store.get(msg.id)).toMatchObject({ status: "failed" });
    expect(sent()).toEqual([]);
    expect(turns.size).toBe(0);
    expect(existsSync(runDir())).toBe(false);
  });
});

describe("AntigravityRunner on agy errors", () => {
  const logins = () => records().flatMap((r) => (r.login ? [r.login] : []));

  /** One attempt only, failed with `error`; a second round finds nothing to do. */
  async function expectFailedForGood(
    { dispatcher, outcomes }: ReturnType<typeof setup>,
    msg: { id: string },
    error: string,
  ): Promise<void> {
    await dispatcher.runOnce();
    await dispatcher.runOnce();
    expect(outcomes[0]?.status).toBe("failed");
    expect(outcomes[0]?.error).toContain(error);
    expect(outcomes).toHaveLength(1);
    expect(store.get(msg.id)?.status).toBe("failed");
    expect(sent()).toEqual([]);
    expect(committed()).toEqual([]);
  }

  it("fails for good when the agy binary is missing", async () => {
    const run = setup({}, { bin: join(root, "no-such-agy") });
    await expectFailedForGood(run, task(), "agy was not found");
    expect(starts()).toEqual([]);
  });

  const signedOut = { result: "none", exitCode: 1, loginExit: 1 };

  it("fails for good when agy is signed out, as login --status tells", async () => {
    await expectFailedForGood(setup(signedOut), task(), "agy is signed out");
    expect(starts()).toHaveLength(1);
    expect(logins()).toEqual([["login", "--status"]]);
  });

  it("fails a task for good with the clear error when agy is signed out", async () => {
    writeCoder("Prompt.", 'accepts_tasks_from: ["*"]\n');
    const agents = join(root, "agents");
    const created = await createTask(
      {
        clock: systemClock,
        ids: systemIds,
        store,
        definitions: fsDefinitions(agents),
        workspace: hostPorts.workspace,
        ...prolog(agents),
      },
      "external:term",
      { agent: "coder", input: "Fix it." },
    );
    const { dispatcher } = setup(signedOut);
    await dispatcher.runOnce();
    await dispatcher.runOnce();
    expect(store.tasks.get(created.id)).toMatchObject({
      state: "failed",
      error: expect.stringContaining("agy is signed out"),
    });
    expect(starts()).toHaveLength(1);
    expect(committed()).toEqual([]);
  });

  const unknownModel = {
    init: false,
    result: "error",
    error: "invalid model selection: nope",
    exitCode: 1,
  };

  it("fails for good on an unknown model", async () => {
    await expectFailedForGood(
      setup(unknownModel),
      task(),
      "invalid model selection",
    );
    expect(starts()).toHaveLength(1);
  });

  it("keeps the stored session on an unknown model", async () => {
    const session = { id: "kept", promptHash: null };
    store.saveSession("coder", "t1", session);
    const { dispatcher } = setup(unknownModel);
    task();
    await dispatcher.runOnce();
    expect(store.getSession("coder", "t1")).toMatchObject(session);
  });

  it.each([
    [
      "stderr",
      {
        result: "none",
        exitCode: 1,
        steps: [{ stderr: "RESOURCE_EXHAUSTED: quota exceeded" }],
      },
    ],
    ["the result error", { result: "error", error: "429 rate limit reached" }],
  ])("fails for good when %s reports a spent quota", async (_, script) => {
    await expectFailedForGood(setup(script), task(), "agy quota");
    expect(starts()).toHaveLength(1);
  });

  it("still tries any other error three times", async () => {
    const { dispatcher, outcomes } = setup({ result: "error" });
    const msg = task();
    await dispatcher.runOnce();
    expect(store.get(msg.id)?.status).toBe("queued");
    await dispatcher.runOnce();
    expect(store.get(msg.id)?.status).toBe("queued");
    await dispatcher.runOnce();
    // The store fails a message with no attempts left at the next claim.
    await dispatcher.runOnce();
    expect(outcomes.map((o) => o.status)).toEqual([
      "released",
      "released",
      "released",
    ]);
    expect(store.get(msg.id)?.status).toBe("failed");
    expect(starts()).toHaveLength(3);
  });

  it("does not ask for the login status after a successful run", async () => {
    const { dispatcher, outcomes } = setup();
    task();
    await dispatcher.runOnce();
    expect(outcomes[0]).toMatchObject({ status: "done" });
    expect(logins()).toEqual([]);
  });
});
