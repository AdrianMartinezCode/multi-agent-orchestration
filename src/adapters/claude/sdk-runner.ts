// A claude-code agent's turn through the Agent SDK's query() (ADR 0068):
// the same worktree, session, prompt, agentbus and gate as the CLI runner,
// with the gate as an in-process PreToolUse callback and a budget per run.
import { createHash } from "node:crypto";
import {
  type HookCallback,
  type HookJSONOutput,
  type Options,
  query,
} from "@anthropic-ai/claude-agent-sdk";
import type { ActionKey } from "../../core/app/approvals.ts";
import { commitTurn } from "../../core/app/commit.ts";
import { releaseOrCancelled } from "../../core/app/runners/release.ts";
import { resumeNote, withNote } from "../../core/app/task-timeout.ts";
import type { OpenTurn, TurnRegistry } from "../../core/app/turns.ts";
import { whenFree } from "../../core/app/when-free.ts";
import type { Agent } from "../../core/domain/agent.ts";
import { contextText } from "../../core/domain/agent-code.ts";
import { qualifiedSkill } from "../../core/domain/skills.ts";
import { taskIdOf } from "../../core/domain/task.ts";
import type { AgentSpec, Envelope } from "../../core/domain/types.ts";
import { isToolless, withTurnContext } from "../../features/context.ts";
import type { EventPublisher } from "../../ports/events.ts";
import type { Gate } from "../../ports/gate.ts";
import type { AgentRunner, TurnResult } from "../../ports/runner.ts";
import type { Repositories } from "../../ports/store/store.ts";
import { claudeCapabilityServers } from "../capabilities/registry.ts";
import { turnWorkdir } from "../headless/workdir.ts";
import { decideToolUse } from "../http/gate-route.ts";
import { systemClock } from "../system/clock.ts";
import {
  claudeDeny,
  claudeEnv,
  claudePrompt,
  claudeSystemPrompt,
} from "./args.ts";
import { type ClaudeStore, DEFAULT_TIMEOUT_MS } from "./runner.ts";
import { claudeSkillPlugins } from "./skill-plugins.ts";
import { parseMessage, REFUSED } from "./stream.ts";
import { type ClaudeResult, TurnStream } from "./turn-stream.ts";

export type QueryFn = typeof query;

export type SdkRunnerDeps = {
  store: ClaudeStore;
  turns: TurnRegistry;
  gate: Gate;
  actionKey: ActionKey;
  /** Port of the server that serves agentbus at `/mcp`. */
  port: number;
  worktreesDir: string;
  events?: EventPublisher;
  /** The `claude` executable the SDK starts; its bundled one by default. */
  bin?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  /** query() itself; tests pass a fake. */
  query?: QueryFn;
};

const MISSING_SESSION = "No conversation found with session ID";
/** The result subtype when maxBudgetUsd stopped the run. */
const BUDGET_SPENT = "error_max_budget_usd";

/** Share of a task's budget held back so a run stopped at its soft limit can still finish (ADR 0079). */
export const WRAP_UP_SHARE = 0.2;

/** Where a task's run is first stopped: its budget less the wrap-up share. */
export const softBudget = (budget: number) => budget * (1 - WRAP_UP_SHARE);

/** Told to the agent before a task's run, so it can size its work. */
export const budgetNote = (budget: number) =>
  `[runtime] This task has $${budget.toFixed(2)} left to spend. When most of it is spent you will be stopped and asked to finish.`;

/** Sent when a task's run hits its soft limit (ADR 0079). */
export const WRAP_UP_PROMPT =
  "[runtime] This task's budget is nearly spent. Start no new searches, subagents or other new work. Finish now with what you already have: write your result, and say clearly what is missing or unchecked.";

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message : String(e);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** What the turn's task has left to spend, when it has a budget (ADR 0067). */
function budgetLeft(
  store: Pick<Repositories, "tasks">,
  thread: string,
): number | undefined {
  const id = taskIdOf(thread);
  const task = id ? store.tasks.get(id) : null;
  if (task?.budgetUsd === undefined) return undefined;
  return Math.max(0, task.budgetUsd - task.costUsd);
}

/** query() options for one turn: the CLI runner's flags, as SDK options. */
export function sdkOptions(opts: {
  spec: AgentSpec;
  system: string;
  session: string | null;
  port: number;
  turn: OpenTurn;
  hook: HookCallback;
  abortController: AbortController;
  env: NodeJS.ProcessEnv;
  bin?: string;
  maxBudgetUsd?: number;
}): Options {
  const { spec, turn } = opts;
  // A toolless agent (the eval judge, ADR 0185) gets a plain system prompt, no
  // built-in tools and no MCP servers, so each turn stays small.
  const toolless = isToolless(spec);
  return {
    cwd: turn.workdir,
    abortController: opts.abortController,
    // A resumed session keeps the prompt it started with (ADR 0029).
    ...(opts.session
      ? { resume: opts.session }
      : {
          systemPrompt: toolless
            ? opts.system
            : {
                type: "preset",
                preset: "claude_code",
                append: opts.system,
              },
        }),
    ...(toolless && { tools: [] }),
    ...(spec.model && { model: spec.model }),
    ...(spec.effort && { effort: spec.effort }),
    ...(spec.fallbackModels && {
      fallbackModel: spec.fallbackModels.join(","),
    }),
    // Without it the stream carries a subagent's tool calls but not its text (ADR 0048).
    ...(spec.subagents && { forwardSubagentText: true }),
    // The agent's own subagents, run inside its run (ADR 0069).
    ...(spec.subagentDefs && {
      agents: Object.fromEntries(
        spec.subagentDefs.map((d) => [
          d.name,
          {
            description: d.description,
            prompt: d.prompt,
            // Foreground, so the lead waits for its findings (ADR 0080).
            background: false,
            ...(d.tools && { tools: d.tools }),
            ...(d.model && { model: d.model }),
            ...(d.maxTurns && { maxTurns: d.maxTurns }),
            ...(d.effort && { effort: d.effort }),
            ...(d.skills && {
              skills: d.skills.map((s) => qualifiedSkill(spec.id, s)),
            }),
          },
        ]),
      ),
    }),
    // The agent's folder is a local plugin for its skills (ADR 0078), and
    // `shared/` a second one for shared skills (ADR 0127); only their
    // descriptions are in context until Claude uses one.
    ...(spec.skills && {
      plugins: claudeSkillPlugins(spec).map((path) => ({
        type: "local" as const,
        path,
        skipMcpDiscovery: true,
      })),
      skills: spec.skills.map((s) => qualifiedSkill(spec.id, s.name)),
    }),
    settingSources: [],
    // Auto memory off, as in the CLI's settings (ADR 0149).
    settings: {
      autoMemoryEnabled: false,
      permissions: { deny: claudeDeny(spec) },
    },
    // Off the command line, and confirmed before the first prompt is sent. A
    // custom binary may be older than 2.1.327 or a stand-in (ADR 0178).
    settingsDelivery: opts.bin ? "argv" : "initialize",
    mcpServers: toolless
      ? {}
      : {
          // The agent's capabilities, one stdio server each (ADR 0100).
          ...claudeCapabilityServers(spec),
          agentbus: {
            type: "http",
            url: `http://127.0.0.1:${opts.port}/mcp`,
            headers: { Authorization: `Bearer ${turn.token}` },
          },
        },
    strictMcpConfig: true,
    permissionMode: "dontAsk",
    // Fail closed: a hook that throws blocks the tool call (ADR 0021).
    hooks: { PreToolUse: [{ hooks: [opts.hook], onFailure: "block" }] },
    env: opts.env,
    ...(opts.bin && { pathToClaudeCodeExecutable: opts.bin }),
    ...(opts.maxBudgetUsd !== undefined && {
      maxBudgetUsd: opts.maxBudgetUsd,
    }),
  };
}

/** Why a run did not commit. */
function failure(
  stopped: string | undefined,
  thrown: unknown,
  result: ClaudeResult | undefined,
): string {
  if (stopped) return stopped;
  if (thrown !== undefined) return errorMessage(thrown);
  if (result && !result.success) {
    return (
      result.errors.join("; ") ||
      result.text ||
      (result.reason && `claude stopped: ${result.reason}`) ||
      "claude reported an error"
    );
  }
  return "claude ended without a result";
}

/**
 * Runs a `runner: claude-sdk` agent through query(). Tool
 * calls are decided in-process by the same code as `POST /gate`; agentbus
 * sends are held in the open turn and commit with it, as in the CLI runner.
 */
export class ClaudeSdkRunner implements AgentRunner {
  constructor(private readonly deps: SdkRunnerDeps) {}

  async deliver(
    message: Envelope,
    agent: Agent,
    signal?: AbortSignal,
  ): Promise<TurnResult> {
    let turn: OpenTurn | undefined;
    const abortController = new AbortController();
    let stopped: string | undefined;
    let timedOut = false;
    const stop = (reason: string) => {
      stopped ??= reason;
      abortController.abort(new Error(reason));
    };
    const onAbort = () => stop(errorMessage(signal?.reason ?? "cancelled"));
    signal?.addEventListener("abort", onAbort, { once: true });
    let stream: TurnStream | undefined;
    // Before the message is failed or released, so a retry sees the cost.
    const charge = () =>
      whenFree(systemClock, "charge run", () => stream?.chargeFailed());
    const timeoutMs = this.deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const timer = setTimeout(() => {
      // Only when nothing else stopped the run first (ADR 0116).
      timedOut = stopped === undefined;
      stop(`claude timed out after ${timeoutMs} ms`);
    }, timeoutMs);
    try {
      // agent.ts too: its context hook (ADR 0084); a broken one fails the turn.
      const loaded = await agent.loadWithCode();
      const { code } = loaded;
      // The features' context for this turn, such as its project notes (ADR 0132).
      const spec = withTurnContext(
        loaded.spec,
        this.deps.store,
        message.thread,
        agent.memoryRoot,
        agent.pluginAgentsOf,
      );
      const context = await contextText(code, spec, message);
      // Per thread for instantiated agents (ADR 0051) and tasks naming a repo (ADR 0073).
      const workdir = turnWorkdir(
        this.deps.store,
        spec,
        message.thread,
        this.deps.worktreesDir,
      );
      const open = this.deps.turns.open({ agent, message, workdir });
      turn = open;
      const system = claudeSystemPrompt(spec, workdir);
      const promptHash = sha256(system);
      const session = this.deps.store.getSession(spec.id, message.thread);
      const changed = session !== null && session.promptHash !== promptHash;
      const events = new TurnStream(
        open,
        this.deps,
        promptHash,
        !isToolless(spec),
      );
      stream = events;
      const hook: HookCallback = async (input) => {
        if (input.hook_event_name !== "PreToolUse") return {};
        return (await decideToolUse(
          this.deps,
          open,
          {
            tool: input.tool_name,
            input: isRecord(input.tool_input) ? input.tool_input : {},
            id: input.tool_use_id,
            ...(input.agent_id && { subagent: input.agent_id }),
          },
          "sdk",
        )) as HookJSONOutput;
      };
      const budget = budgetLeft(this.deps.store, message.thread);
      let thrown: unknown;
      const runQuery = async (
        prompt: string,
        sessionId: string | null,
        maxBudgetUsd: number | undefined,
      ) => {
        const run = (this.deps.query ?? query)({
          prompt,
          options: sdkOptions({
            spec,
            system,
            session: sessionId,
            port: this.deps.port,
            turn: open,
            hook,
            abortController,
            env: claudeEnv(this.deps.env ?? process.env, open.token),
            ...(this.deps.bin && { bin: this.deps.bin }),
            ...(maxBudgetUsd !== undefined && { maxBudgetUsd }),
          }),
        });
        try {
          for await (const msg of run) {
            const event = parseMessage(msg);
            if (event) events.handle(event, stop);
            if (stopped) break;
          }
        } catch (e) {
          thrown = e;
        }
      };
      const prompt = claudePrompt(
        message,
        changed ? system : undefined,
        context,
      );
      // A task's run stops at a soft limit, then gets the rest of its budget
      // to finish with what it has (ADR 0079).
      const soft = budget === undefined ? undefined : softBudget(budget);
      await runQuery(
        withNote(
          resumeNote(this.deps.store, message),
          budget === undefined ? prompt : `${budgetNote(budget)}\n\n${prompt}`,
        ),
        session?.id ?? null,
        soft,
      );
      const resumed = this.deps.store.getSession(spec.id, message.thread);
      if (
        budget !== undefined &&
        soft !== undefined &&
        !stopped &&
        thrown === undefined &&
        events.result?.reason === BUDGET_SPENT &&
        resumed
      ) {
        await runQuery(WRAP_UP_PROMPT, resumed.id, budget - soft);
      }
      const metrics = events.finish();
      const { result } = events;
      if (!stopped && thrown === undefined && result?.success) {
        const commit = {
          trigger: message,
          agent: spec.id,
          output: result.text,
          toolCalls: open.toolCalls,
          outgoing: open.outgoing,
          questions: open.questions,
          taskOps: open.taskOps,
          steps: open.steps,
          metrics,
          chargedUsd: events.chargedUsd,
        };
        await whenFree(systemClock, "commit turn", () =>
          commitTurn(this.deps.store, commit, this.deps.events),
        );
        await whenFree(systemClock, "save session", () => events.saveTotals());
        return { status: "done", output: result.text };
      }
      await charge();
      const error = failure(stopped, thrown, result);
      if (result?.reason === BUDGET_SPENT || result?.reason === REFUSED) {
        // Retrying would spend more of a budget that is gone, or be refused again.
        await whenFree(systemClock, "fail turn", () =>
          this.deps.store.fail(message.id, error),
        );
        return { status: "failed", error };
      }
      if (session && error.includes(MISSING_SESSION)) {
        await whenFree(systemClock, "clear session", () =>
          this.deps.store.clearSession(spec.id, message.thread),
        );
      }
      return await whenFree(systemClock, "release turn", () =>
        releaseOrCancelled(this.deps.store, message, error, { timedOut }),
      );
    } catch (err) {
      await charge();
      return await whenFree(systemClock, "release turn", () =>
        releaseOrCancelled(this.deps.store, message, errorMessage(err), {
          timedOut,
        }),
      );
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (turn) this.deps.turns.close(turn.token);
    }
  }
}
