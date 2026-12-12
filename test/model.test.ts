import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ChatCompletion,
  ChatCompletionCreateParamsNonStreaming,
} from "openai/resources/chat/completions";
import { describe, expect, it } from "vitest";
import {
  type ChatClient,
  fromCompletion,
  OpenAICompatibleModel,
  toOpenAIMessage,
} from "../src/adapters/openai/openai-model.ts";
import type { ToolSpec, TurnEvent } from "../src/core/domain/types.ts";
import { createModel } from "../src/main/create-model.ts";
import {
  loadModelsConfig,
  parseModelsConfig,
} from "../src/main/models-config.ts";

type ToolCallFixture = { id: string; name: string; arguments: string };

function completion(
  content: string | null,
  toolCalls: ToolCallFixture[] = [],
  usage = true,
): ChatCompletion {
  return {
    id: "cmpl-1",
    object: "chat.completion",
    created: 0,
    model: "test-model",
    choices: [
      {
        index: 0,
        finish_reason: toolCalls.length ? "tool_calls" : "stop",
        logprobs: null,
        message: {
          role: "assistant",
          content,
          refusal: null,
          ...(toolCalls.length
            ? {
                tool_calls: toolCalls.map((c) => ({
                  id: c.id,
                  type: "function" as const,
                  function: { name: c.name, arguments: c.arguments },
                })),
              }
            : {}),
        },
      },
    ],
    ...(usage
      ? { usage: { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 } }
      : {}),
  };
}

describe("fromCompletion", () => {
  it("maps a text reply with usage", () => {
    expect(fromCompletion(completion("Hello"))).toEqual([
      { type: "text", text: "Hello" },
      { type: "done", usage: { inputTokens: 12, outputTokens: 5 } },
    ]);
  });

  it("maps one tool call and parses its arguments", () => {
    const events = fromCompletion(
      completion(null, [
        {
          id: "c1",
          name: "send_message",
          arguments: '{"to":"writer","body":"draft"}',
        },
      ]),
    );
    expect(events).toEqual([
      {
        type: "tool_call",
        call: {
          id: "c1",
          name: "send_message",
          args: { to: "writer", body: "draft" },
        },
      },
      { type: "done", usage: { inputTokens: 12, outputTokens: 5 } },
    ]);
  });

  it("maps text plus two tool calls in order; empty arguments become {}", () => {
    const events = fromCompletion(
      completion(
        "On it.",
        [
          { id: "c1", name: "remember", arguments: '{"note":"likes haiku"}' },
          { id: "c2", name: "noop", arguments: "" },
        ],
        false,
      ),
    );
    expect(events.map((e) => e.type)).toEqual([
      "text",
      "tool_call",
      "tool_call",
      "done",
    ]);
    expect(events[2]).toMatchObject({ call: { name: "noop", args: {} } });
    expect(events[3]).toEqual({ type: "done" });
  });

  it("turns invalid arguments into a text event and a warning, not a crash", () => {
    const warnings: string[] = [];
    const events = fromCompletion(
      completion(null, [
        { id: "c1", name: "send_message", arguments: '{"to": "wri' },
      ]),
      (w) => warnings.push(w),
    );
    expect(events[0]).toEqual({
      type: "text",
      text: '[invalid arguments for tool send_message: {"to": "wri]',
    });
    expect(events.some((e) => e.type === "tool_call")).toBe(false);
    expect(warnings).toHaveLength(1);
  });

  it("rejects arguments that are valid JSON but not an object", () => {
    const events = fromCompletion(
      completion(null, [
        { id: "c1", name: "remember", arguments: '"just a string"' },
      ]),
    );
    expect(events[0]?.type).toBe("text");
  });
});

describe("toOpenAIMessage", () => {
  it("maps assistant tool calls and tool results", () => {
    expect(
      toOpenAIMessage({
        role: "assistant",
        content: "",
        toolCalls: [{ id: "c1", name: "remember", args: { note: "x" } }],
      }),
    ).toEqual({
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: "c1",
          type: "function",
          function: { name: "remember", arguments: '{"note":"x"}' },
        },
      ],
    });
    expect(
      toOpenAIMessage({ role: "tool", toolCallId: "c1", content: "sent" }),
    ).toEqual({
      role: "tool",
      tool_call_id: "c1",
      content: "sent",
    });
    expect(toOpenAIMessage({ role: "system", content: "You plan." })).toEqual({
      role: "system",
      content: "You plan.",
    });
  });
});

describe("OpenAICompatibleModel", () => {
  const tool: ToolSpec = {
    name: "send_message",
    description: "Send a message",
    parameters: { type: "object", properties: {} },
  };

  function stubClient(response: ChatCompletion | Error) {
    const calls: ChatCompletionCreateParamsNonStreaming[] = [];
    const client: ChatClient = {
      chat: {
        completions: {
          create: async (params) => {
            calls.push(params);
            if (response instanceof Error) throw response;
            return response;
          },
        },
      },
    };
    return { client, calls };
  }

  async function collect(it: AsyncIterable<TurnEvent>) {
    const out: TurnEvent[] = [];
    for await (const e of it) out.push(e);
    return out;
  }

  it("sends its configured model, messages and tools, and yields mapped events", async () => {
    const { client, calls } = stubClient(completion("Hi"));
    const model = new OpenAICompatibleModel({
      id: "default",
      model: "vendor/model:free",
      baseURL: "http://unused",
      apiKey: "k",
      client,
    });
    const events = await collect(
      model.complete({
        model: "default",
        messages: [{ role: "user", content: "hello" }],
        tools: [tool],
      }),
    );
    expect(events[0]).toEqual({ type: "text", text: "Hi" });
    expect(calls[0]).toMatchObject({
      model: "vendor/model:free",
      messages: [{ role: "user", content: "hello" }],
      tools: [{ type: "function", function: { name: "send_message" } }],
    });
    expect(model.cost({ inputTokens: 1, outputTokens: 1 })).toBe(0);
  });

  it("omits tools when there are none and lets errors reach the caller", async () => {
    const ok = stubClient(completion("Hi"));
    const model = new OpenAICompatibleModel({
      id: "a",
      model: "m",
      baseURL: "http://unused",
      apiKey: "k",
      client: ok.client,
    });
    await collect(model.complete({ model: "a", messages: [], tools: [] }));
    expect(ok.calls[0]).not.toHaveProperty("tools");

    const failing = new OpenAICompatibleModel({
      id: "a",
      model: "m",
      baseURL: "http://unused",
      apiKey: "k",
      client: stubClient(new Error("429 rate limited")).client,
    });
    await expect(
      collect(failing.complete({ model: "a", messages: [], tools: [] })),
    ).rejects.toThrow("429 rate limited");
  });
});

describe("models config", () => {
  const config = parseModelsConfig(
    {
      default: { provider: "openrouter", model: "vendor/model:free" },
      local: { provider: "ollama", model: "qwen3:8b" },
    },
    "test",
  );

  it("loads the repo config", () => {
    const loaded = loadModelsConfig();
    expect(loaded.models.default?.provider).toBe("openrouter");
    expect(loaded.models.local?.provider).toBe("ollama");
  });

  it("rejects a bad entry with the alias and field", () => {
    const dir = mkdtempSync(join(tmpdir(), "models-"));
    const path = join(dir, "models.json");
    try {
      writeFileSync(
        path,
        JSON.stringify({ x: { provider: "openai", model: "m" } }),
      );
      expect(() => loadModelsConfig(path)).toThrow(/"x.provider"/);
      writeFileSync(path, JSON.stringify({ x: { provider: "ollama" } }));
      expect(() => loadModelsConfig(path)).toThrow(/"x.model"/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("creates adapters per alias and requires the OpenRouter key", () => {
    expect(createModel("local", config, {}).id).toBe("local");
    expect(createModel("default", config, { OPENROUTER_API_KEY: "k" }).id).toBe(
      "default",
    );
    expect(() => createModel("default", config, {})).toThrow(
      /OPENROUTER_API_KEY/,
    );
    expect(() => createModel("nope", config, {})).toThrow(
      /Unknown model alias "nope" \(known: default, local\)/,
    );
  });
});
