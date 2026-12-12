import { describe, expectTypeOf, it } from "vitest";
import type {
  Action,
  Envelope,
  GateResult,
  TurnEvent,
} from "../src/core/domain/types.ts";

describe("shared types", () => {
  it("narrow on their discriminants", () => {
    const action = { kind: "send_message", to: "writer", body: "hi" } as Action;
    if (action.kind === "send_message") {
      expectTypeOf(action.to).toEqualTypeOf<string>();
    }

    const event = { type: "text", text: "ok" } as TurnEvent;
    if (event.type === "tool_call") {
      expectTypeOf(event.call.args).toEqualTypeOf<Record<string, unknown>>();
    }

    expectTypeOf<GateResult["decision"]>().toEqualTypeOf<
      "allow" | "deny" | "ask"
    >();
    expectTypeOf<Envelope["from"]>().toEqualTypeOf<string>();
  });
});
