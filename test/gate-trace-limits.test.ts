// The limits of a trace: the node cap (the rest runs plain and the decision
// stays) and runs of sibling facts that fold into one node.
import { describe, expect, it } from "vitest";
import type { Action } from "../src/core/domain/types.ts";
import { ruleFixture } from "./rule-fixture.ts";
import { nodes } from "./trace-gate.ts";

const bash = (command: string): Action => ({
  kind: "tool",
  tool: "Bash",
  input: { command },
});

describe("the limits of a trace", () => {
  const fx = ruleFixture();

  it("stops logging at the node cap and still gives the plain decision", async () => {
    const plain = await fx.decide("builder", bash("git status"));
    const { result, trace } = await fx.traced(
      "builder",
      bash("git status"),
      {},
      { cap: 50 },
    );
    expect(`${result.decision} ${result.rule}`).toBe(plain);
    expect(trace.truncatedAt).toBe(51);
    expect(trace.nodeCount).toBe(50);
    expect(trace.steps).toHaveLength(5);
    expect(trace.steps.at(-1)?.out).toEqual({
      decision: result.decision,
      rule: result.rule,
    });
  });

  it("does not mark a trace under the cap as truncated", async () => {
    const { trace } = await fx.traced("builder", bash("git status"));
    expect(trace.truncatedAt).toBeUndefined();
  });

  it("folds runs of facts of one predicate into one node with their count", async () => {
    const prefixes = Array.from({ length: 51 }, (_, i) => `tool${i}`);
    fx.agentFile(
      "builder",
      `---\nrunner: claude-cli\nworkspace: repo\nbash: [${prefixes.join(", ")}]\n---\nWork.\n`,
    );
    const { result, trace } = await fx.traced("builder", bash("zzz"));
    expect(result.decision).toBe("deny");
    const folded = nodes(trace).find((n) => n.collapsed);
    expect(folded?.collapsed).toEqual({ count: 51, pred: "bash_prefix/2" });
    expect(folded?.kind).toBe("fact");
    expect(folded?.factSource).toBe("agent");
    expect(folded?.children).toEqual([]);
    expect(
      nodes(trace).filter(
        (n) => n.pred === "bash_prefix/2" && n.kind === "fact",
      ),
    ).toHaveLength(1);
  });

  it("keeps the fact that matched under the folded node", async () => {
    const prefixes = Array.from({ length: 20 }, (_, i) => `tool${i}`);
    fx.agentFile(
      "builder",
      `---\nrunner: claude-cli\nworkspace: repo\nbash: [${prefixes.join(", ")}]\n---\nWork.\n`,
    );
    const { result, trace } = await fx.traced("builder", bash("tool19 x"));
    expect(result.decision).toBe("allow");
    const folded = nodes(trace).find((n) => n.collapsed);
    expect(folded?.children).toHaveLength(1);
    expect(
      folded?.children[0]?.goalAtExit ?? folded?.children[0]?.goal,
    ).toContain("tool19");
  });
});
