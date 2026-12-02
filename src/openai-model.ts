import OpenAI from "openai";
import type {
  ChatCompletion,
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions";
import type { ModelAdapter } from "./model.ts";
import type {
  ChatMessage,
  ToolSpec,
  TurnEvent,
  TurnRequest,
  Usage,
} from "./types.ts";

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
  contextWindow?: number;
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
  private readonly client: ChatClient;
  private readonly onWarning: (message: string) => void;

  constructor(opts: OpenAICompatibleOptions) {
    this.id = opts.id;
    this.model = opts.model;
    if (opts.contextWindow !== undefined) {
      this.contextWindow = opts.contextWindow;
    }
    // The client retries 429 and 5xx with backoff; one retry, then the error reaches the loop.
    this.client =
      opts.client ??
      new OpenAI({ baseURL: opts.baseURL, apiKey: opts.apiKey, maxRetries: 1 });
    this.onWarning = opts.onWarning ?? ((m) => console.warn(m));
  }

  async *complete(req: TurnRequest): AsyncIterable<TurnEvent> {
    const params: ChatCompletionCreateParamsNonStreaming = {
      model: this.model,
      messages: req.messages.map(toOpenAIMessage),
    };
    if (req.tools.length > 0) params.tools = req.tools.map(toOpenAITool);
    const completion = await this.client.chat.completions.create(params);
    yield* fromCompletion(completion, this.onWarning);
  }

  cost(_usage: Usage): number {
    return 0; // free tiers and local models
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
      events.push({
        type: "text",
        text: `[invalid arguments for tool ${name}: ${rawArgs}]`,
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
