// The judge answers in text (ADR 0162 §5): a native turn offers `eval-judge` no
// tool and no feature context, so a model such as groq-oss cannot turn its
// JSON verdict into a call to a `json` tool the provider then rejects.
import { describe, expect, it } from "vitest";
import { agentToolSpecs, toAction } from "../../../src/core/app/tools.ts";
import type { AgentSpec } from "../../../src/core/domain/types.ts";
import { featureContext, isToolless } from "../../../src/features/context.ts";

const judge = { id: "eval-judge", judgesEvals: true } as unknown as AgentSpec;
const scout = { id: "scout" } as unknown as AgentSpec;

describe("a toolless agent (eval-judge)", () => {
  it("is offered no tool at all, so no remember and no get_eval_item", () => {
    expect(isToolless(judge)).toBe(true);
    expect(agentToolSpecs(judge)).toEqual([]);
  });

  it("gets no feature context, so no memory section telling it to remember", () => {
    const turn = { memoryRoot: "/nonexistent", store: undefined, thread: null };
    expect(featureContext(judge, turn as never)).toBe("");
  });

  it("given a model that still tries a tool call named json, then it is an unknown tool, not a verdict", () => {
    expect(toAction({ id: "c1", name: "json", args: {} } as never)).toEqual({
      error: "unknown tool 'json'",
    });
  });

  it("leaves other agents their tools, remember included", () => {
    expect(isToolless(scout)).toBe(false);
    const names = agentToolSpecs(scout).map((t) => t.name);
    expect(names).toContain("send_message");
    expect(names).toContain("remember");
  });
});
