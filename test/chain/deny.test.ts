import { afterAll, expect, it } from "vitest";
import { settle } from "../../src/core/app/approvals.ts";
import { DENY, World } from "./world.ts";

const world = new World();
afterAll(() => world.cleanup());

it("a denied call runs no effect, writes one deny audit row and settle's text", async () => {
  const r = await world.call(
    "send_message",
    { to: "builder", body: "hi" },
    DENY,
  );
  expect(r.ctx.outgoing).toEqual([]);
  expect(r.audit).toHaveLength(1);
  expect(r.audit[0]).toMatchObject({
    action: "send_message",
    decision: "deny",
  });
  const input = r.gateInputs[0];
  if (!input) throw new Error("gate not called");
  const { text } = settle(r.ctx.approvals, input, DENY, {
    action: "send_message",
    args: { to: "builder", body: "hi" },
    trigger: r.ctx.trigger,
  });
  expect(r.outcome).toEqual({ content: text, decision: DENY });
});
