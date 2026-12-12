// The audit row is written before the effect (ADR 0010, 0129): the `audit`
// stage runs before the `execute` stage applies the effect.
import { afterAll, expect, it } from "vitest";
import type { Outgoing } from "../../src/core/app/act.ts";
import { runTool } from "../../src/core/app/act.ts";
import { newEffectSink } from "../../src/core/app/chain/run.ts";
import type { AuditEntry } from "../../src/ports/store/store.ts";
import { ALLOW, T, World } from "./world.ts";

const world = new World();
afterAll(() => world.cleanup());

it.each([
  ["send_message", { to: "builder", body: "hi" }, "t1"],
  ["create_task", { agent: "writer", input: "Write it" }, `task:${T.lead}`],
])(
  "%s: nothing is applied yet when the audit row is written",
  async (name, args, thread) => {
    const { ctx } = world.context(ALLOW, { thread });
    const effects = newEffectSink();
    const seen: unknown[] = [];
    ctx.audit = (entry: AuditEntry) => {
      seen.push({
        action: entry.action,
        outgoing: [...ctx.outgoing],
        taskOps: [...ctx.taskOps],
        effects: [...effects.effects],
      });
    };
    const out = await runTool({ id: "c1", name, args }, { ...ctx, effects });
    expect(out.decision?.decision).toBe("allow");
    expect(seen).toEqual([
      { action: name, outgoing: [], taskOps: [], effects: [] },
    ]);
    // The effect did happen, after the audit.
    expect(ctx.outgoing.length + ctx.taskOps.length).toBe(1);
    expect(effects.effects).toHaveLength(1);
  },
);

it("the audit row stays when the effect throws", async () => {
  const { ctx, audit } = world.context(ALLOW);
  // A frozen queue makes the send's push throw.
  ctx.outgoing = Object.freeze([]) as unknown as Outgoing[];
  const args = { to: "builder", body: "hi" };
  await expect(
    runTool({ id: "c1", name: "send_message", args }, ctx),
  ).rejects.toThrow(TypeError);
  expect(audit).toEqual([
    expect.objectContaining({
      action: "send_message",
      decision: "allow",
      args,
    }),
  ]);
});
