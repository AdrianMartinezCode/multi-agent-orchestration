import { afterAll, expect, it } from "vitest";
import { runChain } from "../../src/core/app/chain/run.ts";
import type {
  ChainState,
  Interceptor,
} from "../../src/core/app/chain/types.ts";
import { ALLOW, T, World } from "./world.ts";

const world = new World();
afterAll(() => world.cleanup());

it("a step that does not call next() ends the chain", async () => {
  const ran: string[] = [];
  const steps: Interceptor[] = [
    { stage: "guards", id: "stop", run: async () => void ran.push("stop") },
    {
      stage: "gate",
      id: "gate",
      run: async (_s, next) => {
        ran.push("gate");
        await next();
      },
    },
  ];
  await runChain(steps, {} as ChainState);
  expect(ran).toEqual(["stop"]);
});

it.each([
  ["get_task", { task_id: "t_missing1" }, `task:${T.lead}`],
  ["update_task", { state: "completed", message: "done" }, "t1"],
  ["send_message", { to: "team:nope", body: "hi" }, "t1"],
])(
  "a guard error from %s skips gate, execute and audit",
  async (name, args, thread) => {
    const r = await world.call(name, args, ALLOW, { thread });
    expect(r.outcome.content).toMatch(/^error: /);
    expect(r.outcome.decision).toBeUndefined();
    expect(r.gateInputs).toHaveLength(0);
    expect(r.audit).toHaveLength(0);
    expect(r.ctx.outgoing).toHaveLength(0);
    expect(r.ctx.taskOps).toHaveLength(0);
  },
);
