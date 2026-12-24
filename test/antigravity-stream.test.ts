// One line of agy's stream-json output as an event
// (docs/plan/antigravity-cli/spec.md, "Probe facts"). `parseLine` never throws.
import { describe, expect, it } from "vitest";
import {
  type AgyEvent,
  parseLine,
} from "../src/adapters/antigravity/stream.ts";
import { keyArgument } from "../src/adapters/antigravity/tool-map.ts";

const json = JSON.stringify;
const update = (step: unknown) =>
  json({ event: "step_update", step_update: step });
const STEP = {
  conversation_id: "c",
  step_index: 2,
  state: "ACTIVE",
  step_type: "tool",
  tool_name: "read_file",
  duration_seconds: 0,
  tool_info: { name: "read_file", parameters: { Path: "p" }, output: "..." },
};
const tool = (name: string, key: string): AgyEvent => ({
  kind: "tool",
  state: "ACTIVE",
  tool: name,
  stepIndex: 2,
  key,
});

describe("parseLine: tool steps", () => {
  it.each<[string, Record<string, unknown>, string]>([
    ["run_command", { CommandLine: "ls -a", toolSummary: "list" }, "ls -a"],
    ["read_file", { Path: "p" }, "p"],
    [
      "call_mcp_tool",
      { ServerName: "bus_turn", ToolName: "send_message", Arguments: {} },
      "bus_turn/send_message",
    ],
  ])("keys a %s step on its key argument", (name, parameters, key) => {
    expect(keyArgument(name, parameters)).toBe(key);
    const line = update({
      ...STEP,
      tool_name: name,
      tool_info: { name, parameters },
    });
    expect(parseLine(line)).toEqual(tool(name, key));
  });

  it("reads a DONE step", () => {
    expect(parseLine(update({ ...STEP, state: "DONE" }))).toEqual({
      ...tool("read_file", "p"),
      state: "DONE",
    });
  });

  it("reads an ERROR step, as of a denied or failed call", () => {
    const error = {
      type: "TOOL_ERROR",
      message: "tool call denied by pre-tool hook: denied by bash_allowed",
    };
    const tool_info = { ...STEP.tool_info, error };
    expect(parseLine(update({ ...STEP, state: "ERROR", tool_info }))).toEqual({
      ...tool("read_file", "p"),
      state: "ERROR",
    });
  });

  it.each([undefined, null, "p", ["p"]])(
    "keeps a step with parameters %j as a tool event with an empty key",
    (parameters) => {
      const line = update({
        ...STEP,
        tool_info: { name: "read_file", parameters },
      });
      expect(parseLine(line)).toEqual(tool("read_file", ""));
    },
  );

  it("takes the name from tool_info when tool_name is absent", () => {
    const { tool_name: _, ...step } = STEP;
    expect(parseLine(update(step))).toEqual(tool("read_file", "p"));
  });
});

describe("parseLine: text, init and result", () => {
  // As agy 1.6.4 sends it: conversation_id beside `init`, not inside.
  const init = {
    event: "init",
    conversation_id: "c",
    init: {
      model: "m",
      cwd: "/w",
      tools: ["run_command"],
      permission_mode: "default",
    },
  };
  const response = {
    conversation_id: "c",
    step_index: 1,
    state: "DONE",
    step_type: "agent_response",
    duration_seconds: 1.7,
    usage: {
      input_tokens: 18043,
      output_tokens: 51,
      thinking_tokens: 12,
      cache_read_tokens: 0,
      total_tokens: 18094,
    },
  };
  const counted = {
    input: 18043,
    output: 51,
    thinking: 12,
    cacheRead: 0,
    total: 18094,
  };
  const started: AgyEvent = { kind: "init", conversationId: "c", model: "m" };
  const result = {
    conversation_id: "c",
    status: "SUCCESS",
    response: "done",
    num_turns: 1,
    total_cost_usd: 1,
    usage: {
      input_tokens: 1,
      output_tokens: 2,
      thinking_tokens: 3,
      cache_read_tokens: 4,
      total_tokens: 3,
      cost_usd: 1,
    },
  };
  const succeeded: AgyEvent = {
    kind: "result",
    success: true,
    status: "SUCCESS",
    response: "done",
    conversationId: "c",
    usage: { input: 1, output: 2, thinking: 3, cacheRead: 4, total: 3 },
  };

  it.each<[string, string, AgyEvent]>([
    [
      "a text delta",
      update({ step_index: 1, text_delta: "hi" }),
      { kind: "text", text: "hi", stepIndex: 1 },
    ],
    [
      "a text delta without a step index",
      update({ text_delta: "hi" }),
      { kind: "text", text: "hi" },
    ],
    [
      "an agent_response step with usage and no text",
      update(response),
      { kind: "text", text: "", stepIndex: 1, usage: counted } as AgyEvent,
    ],
    [
      "an agent_response step with text and usage",
      update({ ...response, text_delta: "hi" }),
      { kind: "text", text: "hi", stepIndex: 1, usage: counted } as AgyEvent,
    ],
    ["an init with its conversation_id beside it", json(init), started],
    [
      "a flat init",
      json({ event: "init", conversation_id: "c", model: "m" }),
      started,
    ],
    [
      "an init without a model",
      json({ event: "init", conversation_id: "c" }),
      { kind: "init", conversationId: "c" },
    ],
    [
      "a nested result, without its cost",
      json({ event: "result", result }),
      succeeded,
    ],
    [
      "a flat result, without its cost",
      json({ event: "result", ...result }),
      succeeded,
    ],
    [
      "only the usage agy gave",
      json({
        event: "result",
        status: "SUCCESS",
        response: "",
        usage: { input_tokens: 5 },
      }),
      {
        kind: "result",
        success: true,
        status: "SUCCESS",
        response: "",
        usage: { input: 5 },
      },
    ],
    [
      "an error result without a response",
      json({
        event: "result",
        status: "ERROR",
        error: "invalid model selection x",
      }),
      {
        kind: "result",
        success: false,
        status: "ERROR",
        response: "",
        error: "invalid model selection x",
      },
    ],
  ])("reads %s", (_, line, event) => {
    expect(parseLine(line)).toEqual(event);
  });
});

describe("parseLine: ignored and malformed lines", () => {
  it.each([
    ["an empty line", ""],
    ["a blank line", "  \t "],
    ["a step_update with only usage", update({ usage: { input_tokens: 1 } })],
    ["an unknown event with nothing tool-like", json({ event: "heartbeat" })],
  ])("ignores %s", (_, line) => {
    expect(parseLine(line)).toBeNull();
  });

  const { tool_name: _, tool_info: __, ...nameless } = STEP;

  it.each([
    ["non-JSON", "not json"],
    ["a truncated tool step", update(STEP).slice(0, -20)],
    ["a JSON array", "[1]"],
    ["a JSON number", "42"],
    ["a JSON string", '"x"'],
    ["JSON null", "null"],
    ["an object without an event", "{}"],
    ["a non-string event", json({ event: 1 })],
    ["a string step_update", update("x")],
    ["an array step_update", update([])],
    ["a null step_update", update(null)],
    ["a tool step with no name", update(nameless)],
    ["a tool_info with no name", update({ ...nameless, tool_info: {} })],
    ["a string step_index", update({ ...STEP, step_index: "2" })],
    ["an unknown state", update({ ...STEP, state: "FAILED" })],
    ["no state", update({ ...STEP, state: undefined })],
    [
      "a bad step that only has tool_name",
      update({ tool_name: "read_file", step_index: 2 }),
    ],
    [
      "an unknown event with tool_name",
      json({ event: "tool_call", tool_name: "read_file" }),
    ],
    [
      "an unknown event with a nested tool_info",
      json({ event: "tool_call", tool_call: { tool_info: {} } }),
    ],
    ["an init without conversation_id", json({ event: "init", model: "m" })],
  ])("reports %s as malformed", (_, line) => {
    expect(parseLine(line)).toEqual({
      kind: "malformed",
      reason: expect.any(String),
      line: line.slice(0, 200),
    });
  });

  it("cuts a malformed line to 200 characters", () => {
    expect(parseLine("x".repeat(500))).toEqual({
      kind: "malformed",
      reason: expect.any(String),
      line: "x".repeat(200),
    });
  });
});
