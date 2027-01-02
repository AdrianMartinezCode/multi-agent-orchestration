// Ops's `apply_update` says when the restart it asked for is held (ADR 0091).
import { afterEach, describe, expect, it, vi } from "vitest";
import ops from "../agentbus/agents/ops/agent.ts";
import { restart } from "../src/adapters/out/system/self-update.ts";

vi.mock(
  "../src/adapters/out/system/self-update.ts",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    pullUpdate: () => ({
      status: "pulled",
      from: "aaaaaaaa",
      to: "bbbbbbbb",
      commits: ["b x"],
      steps: [],
    }),
  }),
);

afterEach(() => {
  restart.clear();
  restart.holdWhile(null);
});

async function applyUpdate(): Promise<string> {
  const tool = ops.tools?.find((t) => t.name === "apply_update");
  if (!tool) throw new Error("ops has no apply_update tool");
  return String(
    await tool.run(
      {},
      {
        agent: "ops",
        thread: "t1",
        messageId: "m1",
        dir: "/srv/app/agents/ops",
      },
    ),
  );
}

describe("ops apply_update", () => {
  it("says the restart waits for what holds it, only when held", async () => {
    restart.holdWhile(() => "1 eval run(s) in progress");
    const held = await applyUpdate();
    expect(held).toContain("1 eval run(s) in progress");
    expect(held).toMatch(/waits for/i);

    restart.clear();
    restart.holdWhile(null);
    const free = await applyUpdate();
    expect(free).not.toContain("1 eval run(s) in progress");
    expect(free).not.toMatch(/waits for/i);
  });
});
