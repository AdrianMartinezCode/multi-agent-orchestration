// A tool call whose arguments are not a JSON object goes back to the model as a
// failed call, and the loop goes on within its round limit.
import type { ChatCompletion } from "openai/resources/chat/completions";
import { afterEach, beforeEach, expect, it } from "vitest";
import { OpenAICompatibleModel } from "../src/adapters/openai/openai-model.ts";
import { applyTaskOps } from "../src/core/app/tasks.ts";
import type { TurnRequest } from "../src/core/domain/types.ts";
import { Harness } from "./harness.ts";

let h: Harness;
beforeEach(() => {
  h = new Harness();
});
afterEach(() => h.cleanup());

const call = (id: string, args: string) => ({
  id,
  type: "function",
  function: { name: "send_message", arguments: args },
});
const BAD = '{"to":';
const GOOD = JSON.stringify({ to: "planner", body: "hi" });

/** Runs a task of `writer` over the real adapter, whose server gives `replies`, then the last one again. */
async function run(
  replies: { content: string | null; tool_calls?: unknown[] }[],
) {
  const requests: TurnRequest[] = [];
  let calls = 0;
  const model = new OpenAICompatibleModel({
    id: "writer-model",
    model: "m",
    baseURL: "http://unused",
    apiKey: "k",
    onWarning: () => {},
    client: {
      chat: {
        completions: {
          create: async () => {
            const message = replies[Math.min(calls++, replies.length - 1)];
            return { choices: [{ message }] } as unknown as ChatCompletion;
          },
        },
      },
    },
  });
  const { runner, fake } = h.setup({ writer: [], planner: [] });
  fake("writer").complete = (req) => {
    requests.push(structuredClone(req));
    return model.complete(req);
  };
  h.store.transaction(() =>
    applyTaskOps(h.store, [
      {
        op: "create",
        id: "t_1",
        agent: "writer",
        input: "write",
        requestedBy: "human",
      },
    ]),
  );
  await runner.runUntilIdle();
  return { task: h.store.tasks.get("t_1"), requests };
}

const toolReplies = (req: TurnRequest | undefined) =>
  (req?.messages ?? []).filter((m) => m.role === "tool");

it("gives the model the reason and another round after a malformed call", async () => {
  const { task, requests } = await run([
    { content: null, tool_calls: [call("c1", BAD)] },
    { content: "All done." },
  ]);
  expect(task).toMatchObject({ state: "completed", result: "All done." });
  expect(toolReplies(requests[1])).toEqual([
    {
      role: "tool",
      toolCallId: "c1",
      content: expect.stringMatching(/^error: .*not a JSON object.*\{"to":/),
    },
  ]);
});

it("answers both calls when a malformed one is beside a good one", async () => {
  const { requests } = await run([
    { content: null, tool_calls: [call("c1", BAD), call("c2", GOOD)] },
    { content: "All done." },
  ]);
  // The good one ran: its message is in the thread.
  expect(h.store.threadMessages("task:t_1")).toContainEqual(
    expect.objectContaining({ from: "writer", to: "planner", body: "hi" }),
  );
  const replies = toolReplies(requests[1]);
  expect(replies.map((m) => "toolCallId" in m && m.toolCallId)).toEqual([
    "c1",
    "c2",
  ]);
  expect(replies[0]?.content).toMatch(/^error: /);
  expect(replies[1]?.content).not.toMatch(/JSON object/);
});

it("fails the turn when the model never gets the call right", async () => {
  const { task } = await run([
    { content: null, tool_calls: [call("c1", BAD)] },
  ]);
  expect(task?.state).toBe("failed");
  expect(task?.error).toMatch(/send_message.*not a JSON object/);
});
