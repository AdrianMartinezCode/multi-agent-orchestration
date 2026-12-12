import { describe, expect, it } from "vitest";
import { FakeModel } from "../src/adapters/fake/fake-model.ts";
import type { TurnEvent, TurnRequest } from "../src/core/domain/types.ts";

const request = (content: string): TurnRequest => ({
  model: "default",
  messages: [{ role: "user", content }],
  tools: [],
});

async function collect(it: AsyncIterable<TurnEvent>): Promise<TurnEvent[]> {
  const out: TurnEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

describe("FakeModel", () => {
  it("plays one scripted response per call and records requests", async () => {
    const send = FakeModel.toolCall("send_message", {
      to: "writer",
      body: "draft",
    });
    const model = new FakeModel([[send], [FakeModel.text("thanks")]]);

    expect(await collect(model.complete(request("first")))).toEqual([
      send,
      { type: "done" },
    ]);
    expect(await collect(model.complete(request("second")))).toEqual([
      { type: "text", text: "thanks" },
      { type: "done" },
    ]);
    expect(model.requests.map((r) => r.messages[0]?.content)).toEqual([
      "first",
      "second",
    ]);
  });

  it("can decide its response from the request", async () => {
    const model = new FakeModel((req, call) => [
      FakeModel.text(`${call}:${req.messages.at(-1)?.content}`),
    ]);
    expect(await collect(model.complete(request("hi")))).toContainEqual({
      type: "text",
      text: "0:hi",
    });
  });

  it("keeps a copy of each request, unaffected by later mutation", async () => {
    const model = new FakeModel([[FakeModel.text("ok")]]);
    const req = request("original");
    await collect(model.complete(req));
    req.messages.push({ role: "user", content: "added later" });
    expect(model.requests[0]?.messages).toHaveLength(1);
  });

  it("fails loudly when the script runs out", async () => {
    const model = new FakeModel([]);
    await expect(collect(model.complete(request("x")))).rejects.toThrow(
      /no response for call 1/,
    );
  });

  it("gives every tool call a unique id", () => {
    const a = FakeModel.toolCall("remember", { note: "a" });
    const b = FakeModel.toolCall("remember", { note: "b" });
    expect(a.type === "tool_call" && b.type === "tool_call").toBe(true);
    if (a.type === "tool_call" && b.type === "tool_call") {
      expect(a.call.id).not.toBe(b.call.id);
    }
  });
});
