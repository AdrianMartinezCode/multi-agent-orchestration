import type { Agent } from "./agent.ts";
import { buildContext, HISTORY_LIMIT } from "./context.ts";
import { describeDecision, type Gate } from "./gate.ts";
import type { ModelAdapter } from "./model.ts";
import type { AuditEntry, Store } from "./store.ts";
import { TOOL_SPECS, toAction } from "./tools.ts";
import type {
  AgentSpec,
  ChatMessage,
  Envelope,
  ToolCall,
  TurnEvent,
} from "./types.ts";

/** Model rounds per turn before the loop stops calling tools. */
export const MAX_TOOL_ROUNDS = 5;

export type TurnDeps = {
  store: Store;
  gate: Gate;
  models: (alias: string) => ModelAdapter;
};

/** Everything a turn produces, committed together at the end. */
type Effects = {
  outgoing: Omit<Envelope, "id" | "createdAt">[];
  audit: AuditEntry[];
  texts: string[];
  toolCalls: ToolCall[];
};

async function collect(
  events: AsyncIterable<TurnEvent>,
): Promise<{ text: string; calls: ToolCall[] }> {
  const texts: string[] = [];
  const calls: ToolCall[] = [];
  for await (const e of events) {
    if (e.type === "text") texts.push(e.text);
    if (e.type === "tool_call") calls.push(e.call);
  }
  return { text: texts.join("\n"), calls };
}

/** Checks one tool call with the gate, runs it if allowed, returns the tool result text. */
async function runTool(
  call: ToolCall,
  trigger: Envelope,
  spec: AgentSpec,
  agent: Agent,
  deps: TurnDeps,
  fx: Effects,
): Promise<string> {
  const parsed = toAction(call);
  if ("error" in parsed) return `error: ${parsed.error}`;
  const { action } = parsed;

  const result = await deps.gate({ agent: spec.id, action, spec });
  const { kind, ...args } = action;
  fx.audit.push({
    agent: spec.id,
    action: kind,
    args,
    decision: result.decision,
    rule: result.rule,
    messageId: trigger.id,
  });
  if (result.decision !== "allow") return describeDecision(result);

  if (action.kind === "send_message") {
    fx.outgoing.push({
      thread: trigger.thread,
      from: spec.id,
      to: action.to,
      kind: "tell",
      replyTo: trigger.id,
      body: action.body,
      hops: trigger.hops + 1,
    });
    return `sent to ${action.to}`;
  }
  // The only effect outside the transaction; tagged so a replayed turn writes it once (ADR 0014).
  agent.appendMemory(action.note, trigger.id);
  return "saved to memory";
}

/**
 * One turn for a claimed message: build context, call the model, run tools through
 * the gate, then commit outgoing messages, audit rows, the turn record and `complete`
 * in one transaction. Throws on failure without committing anything.
 */
export async function runTurn(
  trigger: Envelope,
  agent: Agent,
  deps: TurnDeps,
): Promise<void> {
  const spec = agent.load(); // fresh read: edits apply on this turn
  const model = deps.models(spec.model);
  const history = deps.store.history(spec.id, trigger.thread, HISTORY_LIMIT);
  const messages: ChatMessage[] = buildContext(spec, history, trigger);
  const fx: Effects = { outgoing: [], audit: [], texts: [], toolCalls: [] };

  for (let round = 1; ; round++) {
    const { text, calls } = await collect(
      model.complete({ model: spec.model, messages, tools: TOOL_SPECS }),
    );
    if (text) fx.texts.push(text);
    if (calls.length === 0) break;
    if (round > MAX_TOOL_ROUNDS) {
      fx.texts.push(`[stopped: more than ${MAX_TOOL_ROUNDS} tool rounds]`);
      break;
    }
    fx.toolCalls.push(...calls);
    messages.push({ role: "assistant", content: text, toolCalls: calls });
    for (const call of calls) {
      const content = await runTool(call, trigger, spec, agent, deps, fx);
      messages.push({ role: "tool", toolCallId: call.id, content });
    }
  }

  deps.store.transaction(() => {
    for (const entry of fx.audit) deps.store.audit(entry);
    for (const msg of fx.outgoing) deps.store.enqueue(msg);
    deps.store.saveTurn({
      messageId: trigger.id,
      agent: spec.id,
      outputText: fx.texts.join("\n"),
      toolCalls: fx.toolCalls,
    });
    deps.store.complete(trigger.id);
  });
}
