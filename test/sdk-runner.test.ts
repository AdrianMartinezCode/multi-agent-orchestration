import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  HookCallback,
  Options,
  SDKMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ClaudeSdkRunner,
  type QueryFn,
  sdkOptions,
  WRAP_UP_PROMPT,
} from "../src/adapters/claude/sdk-runner.ts";
import { loadAgents } from "../src/adapters/definitions/agents.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { actionKey } from "../src/adapters/swipl/facts.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { Dispatcher } from "../src/core/app/dispatcher.ts";
import { type OpenTurn, TurnRegistry } from "../src/core/app/turns.ts";
import type { AgentSpec } from "../src/core/domain/types.ts";
import type { AgentRunner, TurnOutcome } from "../src/ports/runner.ts";
import { systemClock } from "./clock.ts";
import { gitRepo } from "./git.ts";
import { prolog } from "./prolog.ts";

let root: string;
let agentsDir: string;
let store: SqliteStore;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sdk-runner-test-"));
  gitRepo(join(root, "repo"));
  agentsDir = join(root, "agents");
  mkdirSync(join(agentsDir, "coder"), { recursive: true });
  writeFileSync(
    join(agentsDir, "coder", "agent.md"),
    "---\nroute: claude-code\nrunner: sdk\nworkspace: repo\nmodel: sonnet\nbash: [ls]\nsubagents: true\n---\nCode.\n",
  );
  store = new SqliteStore(join(root, "agents.db"));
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

function setup(script: Script, opts: { timeoutMs?: number } = {}) {
  const { fn, calls } = fakeQuery(script);
  const { gate } = prolog(agentsDir);
  const runner = new ClaudeSdkRunner({
    store,
    turns: new TurnRegistry(systemIds),
    gate,
    actionKey,
    port: 7777,
    worktreesDir: join(root, "worktrees"),
    query: fn,
    ...(opts.timeoutMs !== undefined && { timeoutMs: opts.timeoutMs }),
  });
  const outcomes: TurnOutcome[] = [];
  const dispatcher = new Dispatcher({
    clock: systemClock,
    store,
    agents: (id) => loadAgents(agentsDir).find((a) => a.id === id),
    runners: { "claude-sdk": runner },
    gate,
    onTurn: (o) => outcomes.push(o),
  });
  return { dispatcher, calls, outcomes };
}

const send = (body: string, thread = "t1") =>
  store.enqueue({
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
    expect(store.getSession("coder", "t1")?.id).toBe("sess-1");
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
    const [turn] = store
      .log()
      .flatMap((r) => (r.type === "turn" ? [r.turn] : []));
    expect(turn).toMatchObject({
      outputText: "Done.",
      metrics: { costUsd: 0.25 },
    });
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
    const sent = store.enqueue({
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
    const metrics = store
      .log()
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
      store.steps
        .forMessage(msg.id)
        .filter((s) => s.kind === "tool_call")
        .map((s) => s.kind === "tool_call" && s.decision?.rule),
    ).toEqual(["bash_allowed/2", "bash_allowed/2"]);
  });

  it("logs a task run's subagents as task events and tags their steps", async () => {
    const task = store.tasks.create({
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
    store.enqueue({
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
    const steps = store.steps.forMessage(message?.id as string);
    expect(steps.filter((s) => s.parent === "toolu_Agent")).toHaveLength(2);
    expect(store.tasks.get(task.id)).toMatchObject({
      state: "completed",
      result: "Report ready.",
      costUsd: 0.5,
    });
  });

  it("asks a task's run stopped at its soft limit to finish, on the rest of its budget (ADR 0079)", async () => {
    const task = store.tasks.create({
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
    store.enqueue({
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
    const [turn] = store
      .log()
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

  it("flags a run its own timer stopped as timed out", async () => {
    const { dispatcher, outcomes } = setup(hangsUntilAborted, {
      timeoutMs: 50,
    });
    const msg = send("slow job");
    await dispatcher.runOnce();
    expect(outcomes[0]).toMatchObject({ status: "released", timedOut: true });
    expect(store.get(msg.id)?.status).toBe("queued");
  });

  it("puts the resume note before the prompt of a message that already timed out once", async () => {
    const task = store.tasks.create({
      agent: "coder",
      requestedBy: "human",
      input: "build it",
    });
    const msg = store.enqueue({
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
    expect(store.getSession("coder", "t1")?.id).toBe("sess-1");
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
      ...(budgetUsd !== undefined && { budgetUsd }),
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
    const [turn] = store
      .log()
      .flatMap((r) => (r.type === "turn" ? [r.turn] : []));
    expect({ ...costs(), turn: turn?.metrics?.costUsd }).toEqual({
      child: 5,
      parent: 5,
      turn: 5,
    });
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
    const dispatcher = new Dispatcher({
      clock: systemClock,
      store,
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
