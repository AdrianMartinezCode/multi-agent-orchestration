import { withTurnContext } from "../../../features/context.ts";
import type {
  CapabilityHost,
  CapabilitySession,
} from "../../../ports/capabilities.ts";
import type { Clock } from "../../../ports/clock.ts";
import type { Definitions } from "../../../ports/definitions.ts";
import type { EventPublisher } from "../../../ports/events.ts";
import type { Gate, ThreadContext } from "../../../ports/gate.ts";
import type { Ids } from "../../../ports/ids.ts";
import type { ModelAdapter } from "../../../ports/model.ts";
import type { AuditEntry } from "../../../ports/store/audit.ts";
import type { NewQuestion } from "../../../ports/store/question.ts";
import type { MessageQueue } from "../../../ports/store/queue.ts";
import type { ThreadQueries } from "../../../ports/store/thread.ts";
import type { Workspace } from "../../../ports/workspace.ts";
import type { Agent } from "../../domain/agent.ts";
import { type AgentTool, contextText } from "../../domain/agent-code.ts";
import { stepDecision } from "../../domain/gate.ts";
import { MetricsTracker } from "../../domain/metrics.ts";
import type { TurnStep } from "../../domain/steps.ts";
import type {
  AgentSpec,
  Attempt,
  ChatMessage,
  Envelope,
  Served,
  ToolCall,
  TurnEvent,
  Usage,
} from "../../domain/types.ts";
import { type ActStore, type Outgoing, runTool } from "../act.ts";
import type { ActionKey } from "../approvals.ts";
import type { CancelRegistry } from "../cancel.ts";
import { type CommitStore, commitTurn } from "../commit.ts";
import { buildContext, HISTORY_LIMIT } from "../context.ts";
import { pluginsEnv, taskOfThread } from "../plugins-env.ts";
import { chargeTask, type TaskOp } from "../tasks.ts";
import { threadContext } from "../thread-context.ts";
import { agentToolSpecs } from "../tools.ts";
import { whenFree } from "../when-free.ts";

/** Model rounds per turn before the loop stops calling tools. */
export const MAX_TOOL_ROUNDS = 5;
/** The same with a capability such as a browser, where each step is a call (ADR 0100). */
export const MAX_CAPABILITY_TOOL_ROUNDS = 25;

export type TurnDeps = {
  store: CommitStore &
    ActStore &
    Pick<MessageQueue, "release" | "history"> &
    Pick<ThreadQueries, "threadTurns" | "threadTainted">;
  gate: Gate;
  /** The key a grant matches, from the Prolog action term (ADR 0037). */
  actionKey: ActionKey;
  models: (alias: string) => ModelAdapter;
  /** Times the turn for its metrics. */
  clock: Clock;
  /** Optional live events for a UI; the turn works the same without them. */
  events?: EventPublisher;
  /** Starts capability servers and writes their prompt (ADR 0100). */
  capabilities: CapabilityHost;
  /** Normalises the folder a `create_task` names (ADR 0073). */
  workspace: Workspace;
  /** Teams for `team:<id>` addresses, read fresh each call (ADR 0096). */
  definitions: Definitions;
  /** Fresh ids for what a tool call creates, such as a task. */
  ids: Ids;
  /** The plugin registry file and the cancel registry, for the plugin tools (ADR 0160). */
  pluginsFile?: string;
  cancels?: CancelRegistry;
};

/** Everything a turn produces, committed together at the end. */
export type Effects = {
  outgoing: Outgoing[];
  audit: AuditEntry[];
  texts: string[];
  toolCalls: ToolCall[];
  steps: TurnStep[];
  questions: NewQuestion[];
  taskOps: TaskOp[];
};

export const newEffects = (): Effects => ({
  outgoing: [],
  audit: [],
  texts: [],
  toolCalls: [],
  steps: [],
  questions: [],
  taskOps: [],
});

/** What a turn's tool calls act for: the trigger, the agent, its code tools. */
export type ToolScope = {
  trigger: Envelope;
  spec: AgentSpec;
  agent: Agent;
  tools: Map<string, AgentTool>;
  thread: ThreadContext;
  /** The turn's capability servers, for native turns (ADR 0100). */
  capabilities?: CapabilitySession;
};

/**
 * Runs one tool call through the gate (`runTool`), holds its effects in `fx`
 * for the commit, stores it as a step and announces it. Shared by native
 * turns and `runner: code` turns (ADR 0084). Returns the text for the caller.
 */
export async function callTool(
  call: ToolCall,
  fx: Effects,
  scope: ToolScope,
  deps: Pick<
    TurnDeps,
    | "store"
    | "gate"
    | "actionKey"
    | "events"
    | "workspace"
    | "definitions"
    | "ids"
    | "clock"
    | "pluginsFile"
    | "cancels"
  >,
): Promise<string> {
  const { trigger, spec, agent, tools, thread, capabilities } = scope;
  const plugins = pluginsEnv(deps);
  const task = taskOfThread(deps.store, trigger.thread);
  let audited: AuditEntry | undefined;
  const run = () =>
    runTool(call, {
      trigger,
      spec,
      agent,
      gate: deps.gate,
      workspace: deps.workspace,
      definitions: deps.definitions,
      ids: deps.ids,
      clock: deps.clock,
      thread,
      approvals: {
        store: deps.store,
        actionKey: deps.actionKey,
        ...(deps.events && { events: deps.events }),
      },
      audit: (entry) => {
        audited = entry;
        fx.audit.push(entry);
      },
      outgoing: fx.outgoing,
      questions: fx.questions,
      taskOps: fx.taskOps,
      tools,
      ...(capabilities && { capabilities }),
      ...(plugins && { plugins }),
      ...(task && { task }),
    });
  // A call whose arguments could not be read never reaches the gate.
  const { content, decision } =
    call.invalid === undefined
      ? await run()
      : { content: `error: ${call.invalid}`, decision: undefined };
  fx.toolCalls.push(call);
  fx.steps.push({
    kind: "tool_call",
    name: call.name,
    args: call.args,
    result: content,
    ...(decision && { decision: stepDecision(decision) }),
  });
  deps.events?.emit({
    type: "tool_result",
    agent: spec.id,
    messageId: trigger.id,
    call,
    result: content,
    ...(decision && { decision: stepDecision(decision) }),
    ...(audited && {
      audit: { action: audited.action, args: audited.args },
    }),
  });
  return content;
}

type Reply = {
  text: string;
  calls: ToolCall[];
  usage?: Usage;
  route?: Extract<TurnEvent, { type: "route" }>;
  served?: Served;
  attempts?: Attempt[];
  costUsd?: number;
};

async function collect(events: AsyncIterable<TurnEvent>): Promise<Reply> {
  const texts: string[] = [];
  const reply: Reply = { text: "", calls: [] };
  for await (const e of events) {
    if (e.type === "text") texts.push(e.text);
    if (e.type === "tool_call") reply.calls.push(e.call);
    if (e.type === "route") reply.route = e;
    if (e.type === "done") {
      if (e.usage) reply.usage = e.usage;
      if (e.served) reply.served = e.served;
      if (e.attempts) reply.attempts = e.attempts;
      if (e.costUsd !== undefined) reply.costUsd = e.costUsd;
    }
  }
  reply.text = texts.join("\n");
  return reply;
}

/**
 * One turn for a claimed message: build context, call the model, run tools through
 * the gate, then commit outgoing messages, audit rows, the turn record and `complete`
 * in one transaction. Throws on failure without committing anything.
 * Returns the turn's final text.
 */
export async function runTurn(
  trigger: Envelope,
  agent: Agent,
  deps: TurnDeps,
  /** Aborted when the human cancels the thread (ADR 0058): no more rounds. */
  signal?: AbortSignal,
): Promise<{ output: string }> {
  // Fresh read, with agent.ts: edits apply on this turn (ADR 0082).
  const loaded = await agent.loadWithCode();
  const { tools, code } = loaded;
  // The features' context for this turn, such as its project notes (ADR 0132).
  const spec = withTurnContext(
    loaded.spec,
    deps.store,
    trigger.thread,
    agent.memoryRoot,
    agent.pluginAgentsOf,
  );
  if (!spec.model) throw new Error(`agent '${spec.id}' has no model`);
  const alias = spec.model;
  const model = deps.models(alias);
  const history = deps.store.history(spec.id, trigger.thread, HISTORY_LIMIT);
  const messages: ChatMessage[] = buildContext(
    spec,
    history,
    trigger,
    await contextText(code, spec, trigger),
    deps.capabilities.prompt(spec),
  );
  const fx = newEffects();
  const thread = threadContext(deps.store, trigger);
  // What a router's rules look at (ADR 0062).
  const context = {
    agent: spec.id,
    tags: spec.tags ?? [],
    from: trigger.from,
    body: trigger.body,
  };
  // The agent's capability servers, open for this turn only (ADR 0100).
  const capabilities = spec.capabilities
    ? await deps.capabilities.open(spec)
    : undefined;
  const toolSpecs = [...agentToolSpecs(spec), ...(capabilities?.specs ?? [])];
  const maxRounds = capabilities ? MAX_CAPABILITY_TOOL_ROUNDS : MAX_TOOL_ROUNDS;
  let lastRoute: string | undefined;
  // Tokens, context and time (ADR 0053); a native turn has no process of its own.
  const tracker = new MetricsTracker(
    () => deps.clock.now(),
    model.contextWindow,
  );
  const emitMetrics = () =>
    deps.events?.emit({
      type: "turn_metrics",
      agent: spec.id,
      messageId: trigger.id,
      metrics: tracker.snapshot(),
    });

  // A run that does not commit still spent its model calls (ADR 0192).
  const charged = async (err: unknown): Promise<never> => {
    await whenFree(deps.clock, "charge run", () =>
      chargeTask(deps.store, trigger.thread, tracker.snapshot().costUsd),
    );
    throw err;
  };

  try {
    for (let round = 1; ; round++) {
      signal?.throwIfAborted();
      deps.events?.emit({
        type: "model_call",
        agent: spec.id,
        messageId: trigger.id,
        round,
      });
      const { text, calls, usage, route, served, attempts, costUsd } =
        await collect(
          model.complete({ model: alias, messages, tools: toolSpecs, context }),
        );
      if (route && `${route.rule}>${route.target}` !== lastRoute) {
        lastRoute = `${route.rule}>${route.target}`;
        const { router, rule, target } = route;
        fx.steps.push({ kind: "route", router, rule, target });
      }
      if (served) tracker.served(served.name, served.contextWindow, costUsd);
      if (usage) {
        const { inputTokens: input, outputTokens: output } = usage;
        tracker.reply(
          `round ${round}`,
          { input, cacheRead: 0, cacheWrite: 0, output },
          true,
        );
        emitMetrics();
      }
      if (text) fx.texts.push(text);
      fx.steps.push({
        kind: "model_call",
        round,
        ...(text && { text }),
        ...(calls.length > 0 && { calls: calls.map((c) => c.name) }),
        ...(served && { model: served.name }),
        // Only a chain that had to fall back is worth showing.
        ...(attempts?.some((a) => a.outcome !== "ok") && { attempts }),
      });
      if (calls.length === 0) break;
      if (round > maxRounds) {
        // No readable call in the whole turn and nothing said: a failure,
        // not an answer.
        const unreadable = (c: ToolCall) => c.invalid !== undefined;
        if (!text && [...fx.toolCalls, ...calls].every(unreadable)) {
          throw new Error(
            `stopped after ${maxRounds} tool rounds: ${calls[0]?.invalid}`,
          );
        }
        fx.texts.push(`[stopped: more than ${maxRounds} tool rounds]`);
        break;
      }
      messages.push({ role: "assistant", content: text, toolCalls: calls });
      const scope = {
        trigger,
        spec,
        agent,
        tools,
        thread,
        ...(capabilities && { capabilities }),
      };
      for (const call of calls) {
        const content = await callTool(call, fx, scope, deps);
        messages.push({ role: "tool", toolCallId: call.id, content });
      }
    }
  } catch (err) {
    return await charged(err);
  } finally {
    await capabilities?.close();
  }

  const output = fx.texts.join("\n");
  if (signal?.aborted) await charged(signal.reason);
  const commit = {
    trigger,
    agent: spec.id,
    output,
    toolCalls: fx.toolCalls,
    outgoing: fx.outgoing,
    audit: fx.audit,
    steps: fx.steps,
    metrics: tracker.snapshot(),
    questions: fx.questions,
    taskOps: fx.taskOps,
  };
  await whenFree(deps.clock, "commit turn", () =>
    commitTurn(deps.store, commit, deps.events),
  ).catch(charged);
  return { output };
}
