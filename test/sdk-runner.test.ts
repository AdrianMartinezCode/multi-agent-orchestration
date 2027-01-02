import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  HookCallback,
  Options,
  SDKMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { QueryFn } from "../src/adapters/out/claude/claude-sdk.runner.ts";
import { WRAP_UP_PROMPT } from "../src/adapters/out/claude/sdk-budget.ts";
import { sdkOptions } from "../src/adapters/out/claude/sdk-options.ts";
import { loadAgents } from "../src/adapters/out/definitions/agents.ts";
import { SqliteDatabase } from "../src/adapters/out/sqlite/sqlite-database.ts";
import { systemIds } from "../src/adapters/out/system/ids.ts";
import type { AgentSpec } from "../src/core/agent/domain/model/agent-spec.ts";
import type { AgentRunner } from "../src/core/engine/agent.runner.ts";
import { OpenTurnRegistry } from "../src/core/engine/open-turn.registry.ts";
import type { OpenTurn } from "../src/core/engine/open-turn.ts";
import {
  CANCELLED,
  RunningTurnRegistry,
} from "../src/core/engine/running-turn.registry.ts";
import type { TurnOutcome } from "../src/core/turn/domain/model/turn.ts";
import { dispatcherProcess } from "../src/main/engine.module.ts";
import { claudeSdkRunnerModule } from "../src/main/headless-runners.module.ts";
import { systemClock } from "./clock.ts";
import { gitRepo } from "./git.ts";
import { prolog } from "./prolog.ts";
import { enqueue } from "./support/messages.ts";
import { moveTask, seedTask } from "./support/seed-task.ts";
import { approvalApi, taskPorts } from "./support/tasks.ts";
import { withToolUse } from "./support/tool-calls.ts";

let root: string;
let agentsDir: string;
let store: SqliteDatabase;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sdk-runner-test-"));
  gitRepo(join(root, "repo"));
  agentsDir = join(root, "agents");
  mkdirSync(join(agentsDir, "coder"), { recursive: true });
  writeFileSync(
    join(agentsDir, "coder", "agent.md"),
    "---\nroute: claude-code\nrunner: sdk\nworkspace: repo\nmodel: sonnet\nbash: [ls]\nsubagents: true\n---\nCode.\n",
  );
  store = new SqliteDatabase(join(root, "agents.db"));
});

afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const init = (status = "connected") =>
  ({
    type: "system",
    subtype: "init",
    session_id: "sess-1",
    mcp_servers: [{ name: "agentbus", status }],
  }) as unknown as SDKMessage;

const reply = (
  id: string,
  text: string,
  parent: string | null = null,
  model = "claude-sonnet-5-6",
) =>
  ({
    type: "assistant",
    parent_tool_use_id: parent,
    message: {
      id,
      model,
      content: [{ type: "text", text }],
      usage: { input_tokens: 10, output_tokens: 5 },
    },
  }) as unknown as SDKMessage;

const result = (text: string, extra: Record<string, unknown> = {}) =>
  ({
    type: "result",
    subtype: "success",
    is_error: false,
    result: text,
    session_id: "sess-1",
    total_cost_usd: 0.25,
    duration_ms: 1000,
    modelUsage: {},
    ...extra,
  }) as unknown as SDKMessage;

type Script = (opts: Options, hook: HookCallback) => AsyncIterable<SDKMessage>;

/** A fake query() that records its options and runs `script`. */
function fakeQuery(script: Script) {
  const calls: { prompt: string; options: Options }[] = [];
  const fn = ((params: { prompt: string; options: Options }) => {
    calls.push(params);
    const hook = params.options.hooks?.PreToolUse?.[0]?.hooks[0];
    if (!hook) throw new Error("no PreToolUse hook");
    return script(params.options, hook);
  }) as unknown as QueryFn;
  return { fn, calls };
}

/** Calls the in-process gate hook as the SDK would before a tool runs. */
const useTool = (
  hook: HookCallback,
  tool: string,
  input: Record<string, unknown>,
  agentId?: string,
) =>
  hook(
    {
      hook_event_name: "PreToolUse",
      tool_name: tool,
      tool_input: input,
      tool_use_id: `toolu_${tool}`,
      session_id: "sess-1",
      transcript_path: "",
      cwd: "",
      ...(agentId && { agent_id: agentId }),
    },
    `toolu_${tool}`,
    { signal: new AbortController().signal },
  );

function setup(
  script: Script,
  opts: { timeoutMs?: number; cancels?: RunningTurnRegistry } = {},
) {
  const { fn, calls } = fakeQuery(script);
  const { gate } = prolog(agentsDir);
  const { "claude-sdk": runner } = claudeSdkRunnerModule(
    withToolUse({
      store,
      turns: new OpenTurnRegistry(systemIds),
      clock: systemClock,
      gate,
      approvals: approvalApi({ store }),
      tasks: taskPorts(store),
    }),
    {
      port: 7777,
      worktreesDir: join(root, "worktrees"),
      query: fn,
      ...(opts.timeoutMs !== undefined && { timeoutMs: opts.timeoutMs }),
    },
  );
  const outcomes: TurnOutcome[] = [];
  const dispatcher = dispatcherProcess({
    clock: systemClock,
    store,
    tasks: taskPorts(store),
    agents: (id) => loadAgents(agentsDir).find((a) => a.id === id),
    runners: { "claude-sdk": runner },
    gate,
    onTurn: (o) => outcomes.push(o),
    cancels: opts.cancels,
  });
  return { dispatcher, calls, outcomes };
}

const send = (body: string, thread = "t1") =>
  enqueue(store, {
    thread,
    from: "human",
    to: "coder",
    kind: "tell",
    body,
    hops: 0,
  });

describe("Agent SDK runner (ADR 0068)", () => {
  it("commits a turn, saves the session and resumes it next time", async () => {
    const { dispatcher, calls } = setup(async function* () {
      yield init();
      yield reply("m1", "Looking.");
      yield result("Done.");
    });
    const first = send("fix it");
    await dispatcher.runUntilIdle();
    expect(store.get(first.id)?.status).toBe("done");
    expect(store.sessions.find("coder", "t1")?.id).toBe("sess-1");
    const opts = calls[0]?.options as Options;
    expect(opts).toMatchObject({
      model: "sonnet",
      permissionMode: "dontAsk",
      settingSources: [],
      strictMcpConfig: true,
      forwardSubagentText: true,
      mcpServers: {
        agentbus: { type: "http", url: "http://127.0.0.1:7777/mcp" },
      },
      systemPrompt: { type: "preset", preset: "claude_code" },
    });
    expect(opts.cwd).toContain(join("worktrees", "coder"));
    expect(opts.resume).toBeUndefined();
    expect(opts.maxBudgetUsd).toBeUndefined();
    expect(calls[0]?.prompt).toContain("fix it");

    send("again");
    await dispatcher.runUntilIdle();
    expect(calls[1]?.options.resume).toBe("sess-1");
    expect(calls[1]?.options.systemPrompt).toBeUndefined();
    const [turn] = store.logReader
      .read()
      .flatMap((r) => (r.type === "turn" ? [r.turn] : []));
    expect(turn).toMatchObject({
      outputText: "Done.",
      metrics: { costUsd: 0.25 },
    });
  });

  it.each([
    ["the task's effort over the agent's", { effort: "high" as const }, "high"],
    ["the agent's effort for a task without one", {}, "low"],
  ])("runs a task's turn with %s", async (_name, extra, expected) => {
    writeFileSync(
      join(agentsDir, "coder", "agent.md"),
      "---\nroute: claude-code\nrunner: sdk\nworkspace: repo\nmodel: sonnet\neffort: low\n---\nCode.\n",
    );
    const child = seedTask(store.tasks, {
      agent: "coder",
      requestedBy: "human",
      input: "work",
      ...extra,
    });
    moveTask(store.tasks, child.id, "working");
    send("work", child.thread);
    const { dispatcher, calls } = setup(async function* () {
      yield init();
      yield result("Done.");
    });
    await dispatcher.runOnce();
    expect(calls[0]?.options.effort).toBe(expected);
  });

  it("commits a toolless agent's turn, which has no agentbus server", async () => {
    mkdirSync(join(agentsDir, "judge"), { recursive: true });
    writeFileSync(
      join(agentsDir, "judge", "agent.md"),
      "---\nrunner: claude-sdk\nworkspace: repo\nmodel: sonnet\njudges_evals: true\n---\nJudge.\n",
    );
    const { dispatcher, calls } = setup(async function* () {
      yield { ...init(), mcp_servers: [] } as unknown as SDKMessage;
      yield result('{"verdict":"pass"}');
    });
    const sent = enqueue(store, {
      thread: "t1",
      from: "human",
      to: "judge",
      kind: "tell",
      body: "Judge item t_1:overall.",
      hops: 0,
    });
    await dispatcher.runUntilIdle();
    expect(calls[0]?.options).toMatchObject({ tools: [], mcpServers: {} });
    expect(store.get(sent.id)?.status).toBe("done");
  });

  it("stores each turn's own share of a resumed session's running totals", async () => {
    // A resumed session's result carries the totals its transcript saved
    // (sdk.d.ts, total_cost_usd and modelUsage); a new session starts again.
    const usage = (input: number, output: number) => ({
      "claude-sonnet-5-6": {
        inputTokens: input,
        outputTokens: output,
        cacheReadInputTokens: input * 10,
        cacheCreationInputTokens: 0,
      },
    });
    const results = [
      { session_id: "sess-1", total_cost_usd: 0.25, modelUsage: usage(10, 5) },
      { session_id: "sess-1", total_cost_usd: 0.375, modelUsage: usage(30, 8) },
      { session_id: "sess-1", total_cost_usd: 0.375, modelUsage: usage(30, 8) },
      { session_id: "sess-2", total_cost_usd: 0.125, modelUsage: usage(4, 2) },
    ];
    let n = 0;
    const { dispatcher } = setup(async function* () {
      const r = results[n++] ?? { session_id: "sess-1" };
      yield { ...init(), session_id: r.session_id } as unknown as SDKMessage;
      yield reply(`m${n}`, "Looking.");
      yield result("Done.", r);
    });
    for (const body of ["one", "two", "three", "four"]) {
      send(body);
      await dispatcher.runUntilIdle();
    }
    const metrics = store.logReader
      .read()
      .flatMap((r) => (r.type === "turn" ? [r.turn.metrics] : []));
    expect(
      metrics.map((m) => [
        m?.costUsd,
        m?.inputTokens,
        m?.cachedTokens,
        m?.outputTokens,
      ]),
    ).toEqual([
      [0.25, 10, 100, 5],
      [0.125, 20, 200, 3],
      [0, 0, 0, 0],
      [0.125, 4, 40, 2],
    ]);
  });

  it("decides tool calls in-process with the gate, and records them", async () => {
    const decisions: unknown[] = [];
    const { dispatcher } = setup(async function* (_o, hook) {
      yield init();
      decisions.push(await useTool(hook, "Bash", { command: "ls" }));
      decisions.push(await useTool(hook, "Bash", { command: "rm -rf ." }));
      yield result("Done.");
    });
    const msg = send("look around");
    await dispatcher.runUntilIdle();
    expect(decisions).toMatchObject([
      { hookSpecificOutput: { permissionDecision: "allow" } },
      {
        hookSpecificOutput: {
          permissionDecision: "deny",
          permissionDecisionReason: "denied by bash_allowed",
        },
      },
    ]);
    expect(
      store.turns
        .steps(msg.id)
        .filter((s) => s.kind === "tool_call")
        .map((s) => s.kind === "tool_call" && s.decision?.rule),
    ).toEqual(["bash_allowed/2", "bash_allowed/2"]);
  });

  it("logs a task run's subagents as task events and tags their steps", async () => {
    const task = seedTask(store.tasks, {
      agent: "coder",
      requestedBy: "human",
      input: "research",
      budgetUsd: 1,
    });
    store.tasks.addCost(task.id, 0.25);
    const { dispatcher, calls } = setup(async function* (_o, hook) {
      yield init();
      yield {
        type: "system",
        subtype: "task_started",
        task_id: "w1",
        tool_use_id: "toolu_Agent",
        subagent_type: "research-worker",
        description: "Sub-question 1",
      } as unknown as SDKMessage;
      yield reply("s1", "Searching.", "toolu_Agent");
      await useTool(hook, "Read", { file_path: "a.txt" }, "w1");
      yield {
        type: "system",
        subtype: "task_notification",
        task_id: "w1",
        status: "completed",
        summary: "3 sources",
        output_file: "",
      } as unknown as SDKMessage;
      yield result("Report ready.");
    });
    enqueue(store, {
      thread: task.thread,
      from: "human",
      to: "coder",
      kind: "task",
      body: "research",
      hops: 0,
    });
    await dispatcher.runUntilIdle();
    // The soft limit: the $0.75 left less the wrap-up share (ADR 0079).
    expect(calls[0]?.options.maxBudgetUsd).toBeCloseTo(0.6);
    expect(calls[0]?.prompt).toMatch(/^\[runtime\] This task has \$0\.75 left/);
    const events = store.tasks.events(task.id).map((e) => [e.type, e.data]);
    expect(events).toContainEqual([
      "subagent.started",
      {
        agent: "coder",
        subagent: "research-worker",
        toolUseId: "toolu_Agent",
        description: "Sub-question 1",
      },
    ]);
    expect(events).toContainEqual([
      "subagent.done",
      {
        agent: "coder",
        subagent: "research-worker",
        status: "completed",
        toolUseId: "toolu_Agent",
        summary: "3 sources",
      },
    ]);
    const [message] = store.threadMessages(task.thread);
    const steps = store.turns.steps(message?.id as string);
    expect(steps.filter((s) => s.parent === "toolu_Agent")).toHaveLength(2);
    expect(store.tasks.get(task.id)).toMatchObject({
      state: "completed",
      result: "Report ready.",
      costUsd: 0.5,
    });
  });

  it("asks a task's run stopped at its soft limit to finish, on the rest of its budget (ADR 0079)", async () => {
    const task = seedTask(store.tasks, {
      agent: "coder",
      requestedBy: "human",
      input: "research",
      budgetUsd: 1,
    });
    let run = 0;
    const { dispatcher, calls } = setup(async function* () {
      run += 1;
      yield init();
      if (run === 1) {
        yield result("", {
          subtype: "error_max_budget_usd",
          is_error: true,
          errors: [],
        });
      } else {
        yield result("Partial report: two parts missing.");
      }
    });
    enqueue(store, {
      thread: task.thread,
      from: "human",
      to: "coder",
      kind: "task",
      body: "research",
      hops: 0,
    });
    await dispatcher.runUntilIdle();
    expect(calls).toHaveLength(2);
    expect(calls[0]?.options.maxBudgetUsd).toBeCloseTo(0.8);
    expect(calls[1]?.options).toMatchObject({ resume: "sess-1" });
    expect(calls[1]?.options.maxBudgetUsd).toBeCloseTo(0.2);
    expect(calls[1]?.prompt).toBe(WRAP_UP_PROMPT);
    expect(store.tasks.get(task.id)).toMatchObject({
      state: "completed",
      result: "Partial report: two parts missing.",
    });
  });

  /** A task with a budget and its queued message, so a run gets a wrap-up. */
  function budgetedTask() {
    const task = seedTask(store.tasks, {
      agent: "coder",
      requestedBy: "human",
      input: "research",
      budgetUsd: 1,
    });
    return enqueue(store, {
      thread: task.thread,
      from: "human",
      to: "coder",
      kind: "task",
      body: "research",
      hops: 0,
    });
  }

  const budgetStop = () =>
    result("", {
      subtype: "error_max_budget_usd",
      is_error: true,
      errors: [],
    });

  it("keeps a turn cancelled during its wrap-up cancelled", async () => {
    const cancels = new RunningTurnRegistry(systemClock);
    const msg = budgetedTask();
    let run = 0;
    const { dispatcher, calls, outcomes } = setup(
      async function* () {
        run += 1;
        yield init();
        if (run === 1) {
          yield budgetStop();
        } else {
          // As CancelThreadUseCase does: the message first, then the run.
          store.fail(msg.id, CANCELLED);
          cancels.abort([msg.id]);
        }
      },
      { cancels },
    );
    await dispatcher.runOnce();
    expect(calls).toHaveLength(2);
    expect(outcomes[0]).toMatchObject({
      status: "cancelled",
      error: CANCELLED,
    });
    expect(store.get(msg.id)?.lastError).toBe(CANCELLED);
  });

  it("releases a turn that timed out during its wrap-up", async () => {
    const msg = budgetedTask();
    let run = 0;
    const { dispatcher, calls, outcomes } = setup(
      async function* (options, hook) {
        run += 1;
        if (run === 1) {
          yield init();
          yield budgetStop();
        } else {
          yield* hangsUntilAborted(options, hook);
        }
      },
      // Long enough for the first run to end before the timer fires.
      { timeoutMs: 1000 },
    );
    await dispatcher.runOnce();
    expect(calls).toHaveLength(2);
    expect(outcomes[0]).toMatchObject({ status: "released", timedOut: true });
    expect(store.get(msg.id)?.status).toBe("queued");
  });

  it("fails the message instead of retrying when the budget stopped the run", async () => {
    const { dispatcher, calls } = setup(async function* () {
      yield init();
      yield result("", {
        subtype: "error_max_budget_usd",
        is_error: true,
        errors: [],
      });
    });
    const msg = send("big job");
    await dispatcher.runUntilIdle();
    expect(calls).toHaveLength(1);
    expect(store.get(msg.id)).toMatchObject({
      status: "failed",
      lastError: "claude stopped: error_max_budget_usd",
    });
  });

  /** A query() that hangs until the runner aborts it, as a stuck run would. */
  const hangsUntilAborted: Script = async function* (opts) {
    yield init();
    await new Promise((resolve) =>
      opts.abortController?.signal.addEventListener("abort", resolve),
    );
  };

  const noFallback = {
    type: "system",
    subtype: "model_refusal_no_fallback",
    original_model: "claude-sonnet-5-6",
    api_refusal_category: "cyber",
  } as unknown as SDKMessage;

  it("fails a turn the model refused, with the reason and no retry (ADR 0178)", async () => {
    const { dispatcher, calls } = setup(async function* () {
      yield init();
      yield noFallback;
      yield result("", { stop_reason: "refusal" });
    });
    const msg = send("Go.");
    await dispatcher.runUntilIdle();
    expect(calls).toHaveLength(1);
    expect(store.get(msg.id)).toMatchObject({
      status: "failed",
      lastError: "claude-sonnet-5-6 refused the request (cyber)",
    });
  });

  it("commits a turn whose subagent was refused but which ended normally (ADR 0178)", async () => {
    const { dispatcher } = setup(async function* () {
      yield init();
      yield noFallback;
      yield reply("m1", "Done without it.");
      yield result("Done without it.", { stop_reason: "end_turn" });
    });
    const msg = send("Go.");
    await dispatcher.runUntilIdle();
    expect(store.get(msg.id)?.status).toBe("done");
  });

  it("stores the model of the agent's own latest reply (ADR 0178)", async () => {
    const { dispatcher } = setup(async function* () {
      yield init();
      yield reply("m1", "Start.");
      yield reply("m2", "Sub.", "toolu_1", "claude-haiku-5-5");
      yield reply("m3", "Done.", null, "claude-opus-5-5");
      yield reply("m4", "", null, "<synthetic>");
      yield result("Done.");
    });
    send("Go.");
    await dispatcher.runUntilIdle();
    const [turn] = store.logReader
      .read()
      .flatMap((r) => (r.type === "turn" ? [r.turn] : []));
    expect(turn?.metrics?.model).toBe("claude-opus-5-5");
  });

  it("passes fallback models and sends settings over stdin, except to a custom binary (ADR 0178)", () => {
    const options = (bin?: string) =>
      sdkOptions({
        spec: {
          id: "coder",
          bash: [],
          fallbackModels: ["claude-opus-5-5", "sonnet"],
        } as unknown as AgentSpec,
        system: "SYS",
        session: null,
        port: 1,
        turn: { workdir: root, token: "t" } as unknown as OpenTurn,
        hook: async () => ({}),
        abortController: new AbortController(),
        env: {},
        ...(bin && { bin }),
      });
    expect(options()).toMatchObject({
      fallbackModel: "claude-opus-5-5,sonnet",
      settingsDelivery: "initialize",
    });
    expect(options("/usr/bin/claude").settingsDelivery).toBe("argv");
  });

  it("turns skill shell execution off for plain and plugin agents, with and without a custom binary", () => {
    const plain = { id: "coder", bash: [], disableSkillShellExecution: false };
    const plugin = {
      ...plain,
      id: "acme.coder",
      plugin: "acme",
      repoDir: root,
      serverRoot: root,
    };
    for (const spec of [plain, plugin]) {
      for (const bin of [undefined, "/usr/bin/claude"]) {
        const options = sdkOptions({
          spec: spec as unknown as AgentSpec,
          system: "SYS",
          session: null,
          port: 1,
          turn: { workdir: root, token: "t" } as unknown as OpenTurn,
          hook: async () => ({}),
          abortController: new AbortController(),
          env: {},
          ...(bin && { bin }),
        });
        expect(options.settings).toMatchObject({
          disableSkillShellExecution: true,
        });
      }
    }
  });

  it("flags a run its own timer stopped as timed out", async () => {
    const { dispatcher, outcomes } = setup(hangsUntilAborted, {
      timeoutMs: 50,
    });
    const msg = send("slow job");
    await dispatcher.runOnce();
    expect(outcomes[0]).toMatchObject({ status: "released", timedOut: true });
    expect(store.get(msg.id)?.status).toBe("queued");
  });

  it("does not commit a run that answered but was stopped before it ended", async () => {
    const { dispatcher, outcomes } = setup(
      async function* (options, hook) {
        yield init();
        yield result("Done.");
        yield* hangsUntilAborted(options, hook);
      },
      { timeoutMs: 50 },
    );
    const msg = send("slow end");
    await dispatcher.runOnce();
    expect(outcomes[0]).toMatchObject({ status: "released", timedOut: true });
    expect(store.get(msg.id)?.status).toBe("queued");
  });

  it("puts the resume note before the prompt of a message that already timed out once", async () => {
    const task = seedTask(store.tasks, {
      agent: "coder",
      requestedBy: "human",
      input: "build it",
    });
    const msg = enqueue(store, {
      thread: task.thread,
      from: "human",
      to: "coder",
      kind: "task",
      body: "build it",
      hops: 0,
    });
    store.tasks.append(task.id, "run.timeout", {
      messageId: msg.id,
      agent: "coder",
      error: "claude timed out after 900000 ms",
      count: 1,
    });
    const { dispatcher, calls } = setup(async function* () {
      yield init();
      yield result("Done.");
    });
    await dispatcher.runOnce();
    const prompt = calls[0]?.prompt ?? "";
    expect(prompt).toContain("commit your work first");
    expect(prompt).toContain("short turns");
    expect(prompt.indexOf("commit your work first")).toBeLessThan(
      prompt.indexOf("build it"),
    );
  });

  it("stops and releases the turn when agentbus is not connected", async () => {
    const { dispatcher } = setup(async function* () {
      yield init("failed");
      yield result("never");
    });
    const msg = send("hi");
    await dispatcher.runOnce();
    expect(store.get(msg.id)).toMatchObject({
      status: "queued",
      lastError: "agentbus MCP server is failed",
    });
    expect(store.sessions.find("coder", "t1")?.id).toBe("sess-1");
  });

  it("releases with the error when query() throws", async () => {
    const { dispatcher } = setup(() => {
      throw new Error("spawn failed");
    });
    const msg = send("hi");
    await dispatcher.runOnce();
    expect(store.get(msg.id)?.lastError).toBe("spawn failed");
  });

  /** A working task for the coder under a parent task, its message queued. */
  function subtask(budgetUsd?: number) {
    const parent = seedTask(store.tasks, {
      agent: "planner",
      requestedBy: "human",
      input: "work",
    });
    const child = seedTask(store.tasks, {
      agent: "coder",
      requestedBy: "planner",
      input: "work",
      parentTaskId: parent.id,
      ...(budgetUsd !== undefined && { budgetUsd }),
    });
    moveTask(store.tasks, child.id, "working");
    const message = enqueue(store, {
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

  const errored = (subtype: string, costUsd: number) =>
    result("", {
      subtype,
      is_error: true,
      errors: [],
      total_cost_usd: costUsd,
    });

  it("adds what a run stopped by its budget spent to its task and the parent", async () => {
    const { dispatcher } = setup(async function* () {
      yield init();
      yield errored("error_max_budget_usd", 6);
    });
    const { message, costs } = subtask(5);
    await dispatcher.runOnce();
    expect(store.get(message.id)?.lastError).toBe(
      "claude stopped: error_max_budget_usd",
    );
    expect(costs()).toEqual({ child: 6, parent: 6 });
  });

  it("charges a released run's cost once when the retry resumes its session", async () => {
    let attempt = 0;
    const { dispatcher } = setup(async function* () {
      yield init();
      // total_cost_usd is the session's running total.
      yield ++attempt === 1
        ? errored("error_during_execution", 2)
        : result("Done.", { total_cost_usd: 5 });
    });
    const { message, costs } = subtask();
    await dispatcher.runOnce();
    expect(store.get(message.id)?.status).toBe("queued");
    expect(costs()).toEqual({ child: 2, parent: 2 });

    await dispatcher.runOnce();
    expect(store.get(message.id)?.status).toBe("done");
    const [turn] = store.logReader
      .read()
      .flatMap((r) => (r.type === "turn" ? [r.turn] : []));
    expect({ ...costs(), turn: turn?.metrics?.costUsd }).toEqual({
      child: 5,
      parent: 5,
      turn: 5,
    });
  });
});

describe("Agent SDK runner: the turn time limit note", () => {
  const LIMIT_NOTE =
    "[runtime] A turn is stopped after 15 minutes, and the task fails on the second stop. Commit each finished piece, and do not start a run that may not finish in time.";

  /** A coder task with one message of `kind` queued in its thread. */
  function taskMessage(kind: "task" | "reply", budgetUsd?: number) {
    const task = seedTask(store.tasks, {
      agent: "coder",
      requestedBy: "human",
      input: "build it",
      ...(budgetUsd !== undefined && { budgetUsd }),
    });
    if (kind === "reply") moveTask(store.tasks, task.id, "working");
    const message = enqueue(store, {
      thread: task.thread,
      from: "human",
      to: "coder",
      kind,
      body: "build it",
      hops: 0,
    });
    return { task, message };
  }

  /** The prompt of the one run that the queued message gets. */
  async function promptSent(opts: { timeoutMs?: number } = {}) {
    const { dispatcher, calls } = setup(async function* () {
      yield init();
      yield result("Done.");
    }, opts);
    await dispatcher.runOnce();
    expect(calls).toHaveLength(1);
    const prompt = calls[0]?.prompt ?? "";
    expect(prompt).toContain("build it");
    return prompt;
  }

  it("tells a task's first turn the time limit before the message", async () => {
    taskMessage("task");
    const prompt = await promptSent();
    expect(prompt).toContain(LIMIT_NOTE);
    expect(prompt.indexOf(LIMIT_NOTE)).toBeLessThan(prompt.indexOf("build it"));
  });

  it("gives a task with a budget both the budget note and the time limit", async () => {
    taskMessage("task", 5);
    const prompt = await promptSent();
    expect(prompt).toContain("[runtime] This task has $5.00 left to spend");
    expect(prompt).toContain(LIMIT_NOTE);
    expect(prompt.indexOf(LIMIT_NOTE)).toBeLessThan(prompt.indexOf("build it"));
  });

  it("states the configured time limit in minutes", async () => {
    taskMessage("task");
    const prompt = await promptSent({ timeoutMs: 20 * 60_000 });
    expect(prompt).toContain(LIMIT_NOTE.replace("15 minutes", "20 minutes"));
    expect(prompt).not.toContain("15 minutes");
  });

  it("does not repeat the time limit on a later turn of the task", async () => {
    taskMessage("reply");
    expect(await promptSent()).not.toContain("A turn is stopped after");
  });

  it("gives a turn resumed after a timeout the resume note only", async () => {
    const { task, message } = taskMessage("task");
    store.tasks.append(task.id, "run.timeout", {
      messageId: message.id,
      agent: "coder",
      error: "claude timed out after 900000 ms",
      count: 1,
    });
    const prompt = await promptSent();
    expect(prompt).toContain("Your last turn was stopped after");
    expect(prompt).not.toContain("A turn is stopped after");
  });

  it("does not tell a message outside a task about the time limit", async () => {
    send("build it");
    expect(await promptSent()).not.toContain("A turn is stopped after");
  });
});

describe("runner kinds", () => {
  it("sends each turn to the runner its agent.md names, read every turn", async () => {
    const used: string[] = [];
    const fake = (name: string): AgentRunner => ({
      deliver: async (message) => {
        used.push(name);
        store.complete(message.id);
        return { status: "done" };
      },
    });
    const dispatcher = dispatcherProcess({
      clock: systemClock,
      store,
      tasks: taskPorts(store),
      agents: (id) => loadAgents(agentsDir).find((a) => a.id === id),
      runners: { "claude-cli": fake("cli"), "claude-sdk": fake("sdk") },
      gate: prolog(agentsDir).gate,
    });
    send("x");
    await dispatcher.runOnce();
    writeFileSync(
      join(agentsDir, "coder", "agent.md"),
      "---\nrunner: claude-cli\nworkspace: repo\n---\nCode.\n",
    );
    send("y");
    await dispatcher.runOnce();
    expect(used).toEqual(["sdk", "cli"]);
  });
});
