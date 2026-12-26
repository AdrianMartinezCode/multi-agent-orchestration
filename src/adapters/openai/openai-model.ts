import OpenAI from "openai";
import type {
  ChatCompletion,
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions";
import type { Price } from "../../core/domain/models/config.ts";
import type {
  ChatMessage,
  Served,
  ToolSpec,
  TurnEvent,
  TurnRequest,
  Usage,
} from "../../core/domain/types.ts";
import type { ModelAdapter } from "../../ports/model.ts";

/** The part of the OpenAI client this adapter uses; tests pass a stub. */
export type ChatClient = {
  chat: {
    completions: {
      create(
        params: ChatCompletionCreateParamsNonStreaming,
      ): Promise<ChatCompletion>;
    };
  };
};

export type OpenAICompatibleOptions = {
  id: string;
  model: string;
  baseURL: string;
  apiKey: string;
  /** The provider's name in `config/models.json`, for the served model. */
  provider?: string;
  contextWindow?: number;
  /** Client retries on 429 and 5xx; 1 by default, 0 inside a chain (the chain retries). */
  maxRetries?: number;
  timeoutMs?: number;
  price?: Price;
  client?: ChatClient;
  onWarning?: (message: string) => void;
};

/**
 * OpenRouter, Ollama or any OpenAI-compatible server (ADR 0013).
 * Non-streaming for now; the AsyncIterable keeps callers ready for streaming.
 */
export class OpenAICompatibleModel implements ModelAdapter {
  readonly id: string;
  readonly contextWindow?: number;
  private readonly model: string;
  private readonly served: Served;
  private readonly price: Price | undefined;
  private readonly client: ChatClient;
  private readonly onWarning: (message: string) => void;

  constructor(opts: OpenAICompatibleOptions) {
    this.id = opts.id;
    this.model = opts.model;
    this.served = {
      name: opts.id,
      provider: opts.provider ?? "unknown",
      model: opts.model,
      ...(opts.contextWindow !== undefined && {
        contextWindow: opts.contextWindow,
      }),
    };
    this.price = opts.price;
    if (opts.contextWindow !== undefined) {
      this.contextWindow = opts.contextWindow;
    }
    // The client retries 429 and 5xx with backoff; one retry, then the error reaches the loop.
    this.client =
      opts.client ??
      new OpenAI({
        baseURL: opts.baseURL,
        apiKey: opts.apiKey,
        maxRetries: opts.maxRetries ?? 1,
        ...(opts.timeoutMs !== undefined && { timeout: opts.timeoutMs }),
      });
    this.onWarning = opts.onWarning ?? ((m) => console.warn(m));
  }

  async *complete(req: TurnRequest): AsyncIterable<TurnEvent> {
    const params: ChatCompletionCreateParamsNonStreaming = {
      model: this.model,
      messages: req.messages.map(toOpenAIMessage),
    };
    if (req.tools.length > 0) params.tools = req.tools.map(toOpenAITool);
    const completion = await this.client.chat.completions.create(params);
    const events = fromCompletion(completion, this.onWarning);
    const done = events.pop() as Extract<TurnEvent, { type: "done" }>;
    // OpenRouter reports the call's cost in `usage.cost`; otherwise use the configured price.
    const reported = (completion.usage as { cost?: unknown } | undefined)?.cost;
    const costUsd =
      typeof reported === "number"
        ? reported
        : done.usage && this.price
          ? this.cost(done.usage)
          : undefined;
    yield* events;
    yield {
      ...done,
      served: this.served,
      ...(costUsd !== undefined && { costUsd }),
    };
  }

  /** From `price` in `config/models.json`; 0 without one (free tiers and local models). */
  cost(usage: Usage): number {
    if (!this.price) return 0;
    return (
      (usage.inputTokens * this.price.input +
        usage.outputTokens * this.price.output) /
      1_000_000
    );
  }
}

export function toOpenAIMessage(msg: ChatMessage): ChatCompletionMessageParam {
  if (msg.role === "tool") {
    return { role: "tool", tool_call_id: msg.toolCallId, content: msg.content };
  }
  if (msg.role === "assistant" && msg.toolCalls?.length) {
    return {
      role: "assistant",
      content: msg.content || null,
      tool_calls: msg.toolCalls.map((c) => ({
        id: c.id,
        type: "function",
        function: { name: c.name, arguments: JSON.stringify(c.args) },
      })),
    };
  }
  return { role: msg.role, content: msg.content };
}

export function toOpenAITool(tool: ToolSpec): ChatCompletionTool {
  return {
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters as Record<string, unknown>,
    },
  };
}

/** How much of a malformed call's arguments the model reads back. */
const RAW_ARGS_SHOWN = 500;

/** Maps one completion to our events: text, then tool calls, then done. */
export function fromCompletion(
  completion: ChatCompletion,
  onWarning: (message: string) => void = () => {},
): TurnEvent[] {
  const events: TurnEvent[] = [];
  const message = completion.choices[0]?.message;
  if (message?.content) events.push({ type: "text", text: message.content });

  for (const call of message?.tool_calls ?? []) {
    if (call.type !== "function") continue;
    const { name, arguments: rawArgs } = call.function;
    let args: unknown;
    try {
      args = rawArgs.trim() === "" ? {} : JSON.parse(rawArgs);
    } catch {
      args = undefined;
    }
    if (typeof args !== "object" || args === null || Array.isArray(args)) {
      onWarning(`Model returned invalid arguments for ${name}: ${rawArgs}`);
      // The loop answers the call with the reason, so the model can repeat it.
      const invalid = `the arguments of ${name} are not a JSON object, call it again with one: ${rawArgs.slice(0, RAW_ARGS_SHOWN)}`;
      events.push({
        type: "tool_call",
        call: { id: call.id, name, args: {}, invalid },
      });
      continue;
    }
    events.push({
      type: "tool_call",
      call: { id: call.id, name, args: args as Record<string, unknown> },
    });
  }

  const usage = completion.usage;
  events.push(
    usage
      ? {
          type: "done",
          usage: {
            inputTokens: usage.prompt_tokens,
            outputTokens: usage.completion_tokens,
          },
        }
      : { type: "done" },
  );
  return events;
}
