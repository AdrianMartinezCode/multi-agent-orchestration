// What the tracer shows of cut, negation and the control and meta goals
// (rules/core/trace.pl), over a few predicates added to a copy of rules/.
import { describe, expect, it } from "vitest";
import type { Action } from "../src/core/domain/types.ts";
import { ruleFixture } from "./rule-fixture.ts";
import { nodes, probeRules } from "./trace-gate.ts";

const PROBE = `
qq(1). qq(2). qq(3).
pcut :- qq(X), !, X > 0.
pcut :- true.
pneg :- \\+ qq(9), \\+ ( qq(X), X > 5 ).
pite :- ( qq(X), X > 1 -> true ; fail ).
pfind :- findall(X, qq(X), L), L = [_|_].
pfold :- foldl(plus1, [1,2], 0, S), S == 3.
plus1(X, A, B) :- B is A + X.
pall :- forall(qq(X), X > 0).
pcatch :- catch(boom, _, true).
boom :- throw(oops).
plocal :- \\+ ( qq(X), !, X > 5 ).
pnames :- true.
`;

const RULE = (cmd: string, goal: string) =>
  `decide_rule(_, tool(_, bash(_, '${cmd}')), allow, 'probe/0') :- ${goal}.`;

const CMDS = ["cut", "neg", "ite", "find", "fold", "all", "catch", "local"];
const rules = probeRules(
  CMDS.map((c) => RULE(`probe ${c}`, `p${c}`)).join("\n"),
  PROBE,
);

const bash = (command: string): Action => ({
  kind: "tool",
  tool: "Bash",
  input: { command },
});

describe("the trace of cut and control", () => {
  const fx = ruleFixture();
  const run = (cmd: string) =>
    fx.traced("builder", bash(`probe ${cmd}`), {}, { rulesDir: rules });

  it("counts what a cut pruned: the untried clauses of its goal and of the goals to its left", async () => {
    const { result, trace } = await run("cut");
    expect(result).toMatchObject({ decision: "allow", rule: "probe/0" });
    const cut = nodes(trace).find(
      (n) => n.kind === "cut" && n.cut?.at.pred === "pcut/0",
    );
    // qq/1 had two clauses left, pcut/0 one.
    expect(cut?.cut).toMatchObject({ pruned: 3, prunedPred: "qq/1" });
    expect(cut?.cut?.at.file).toBe("rules/core/probe.pl");
    const qq = nodes(trace).find((n) => n.pred === "qq/1" && n.kind === "goal");
    expect(qq?.children).toHaveLength(1);
    const pcut = nodes(trace).find((n) => n.pred === "pcut/0");
    expect(pcut?.children.map((c) => c.result)).toEqual(["matched"]);
  });

  it("shows the features decide_rule/4 left untried when it cuts", async () => {
    const { trace } = await fx.traced("builder", bash("git status"));
    const cut = nodes(trace).find(
      (n) => n.kind === "cut" && n.cut?.at.pred === "decide_rule/4",
    );
    expect(cut?.cut?.pruned).toBeGreaterThan(0);
    expect(["member/2", "feature_rule/5"]).toContain(cut?.cut?.prunedPred);
  });

  it("keeps a cut inside negation local", async () => {
    const { result, trace } = await run("local");
    expect(result.decision).toBe("allow");
    const neg = nodes(trace).find((n) => n.pred === "\\+/1");
    expect(neg?.result).toBe("matched");
    expect(neg?.children.some((c) => c.kind === "cut")).toBe(true);
  });

  it("shows negation as a node whose child is the goal inside", async () => {
    const { trace } = await run("neg");
    const negs = nodes(trace).filter((n) => n.pred === "\\+/1");
    expect(negs).toHaveLength(2);
    expect(negs.every((n) => n.result === "matched")).toBe(true);
    const inner = negs[0]?.children[0];
    expect(inner).toMatchObject({ pred: "qq/1", result: "failed" });
  });

  it("interprets if-then-else, findall, foldl and forall", async () => {
    for (const [cmd, pred] of [
      ["ite", "pite/0"],
      ["find", "findall/3"],
      ["fold", "foldl/4"],
      ["all", "forall/2"],
    ] as const) {
      const { result, trace } = await run(cmd);
      expect(result.decision, cmd).toBe("allow");
      const node = nodes(trace).find((n) => n.pred === pred);
      expect(node?.result, cmd).toBe("matched");
    }
    const { trace } = await run("fold");
    const fold = nodes(trace).find((n) => n.pred === "foldl/4");
    expect(fold?.children.filter((c) => c.pred === "plus1/3")).toHaveLength(2);
  });

  it("shows the error a catch swallowed on the inner node, and the catch as matched", async () => {
    const { result, trace } = await run("catch");
    expect(result.decision).toBe("allow");
    const boom = nodes(trace).find((n) => n.pred === "boom/0");
    expect(boom?.ports).toContain("exception");
    expect(boom?.result).toBe("exception");
    const thrown = nodes(trace).find((n) => n.pred === "throw/1");
    expect(thrown?.exception).toBe("oops");
    expect(nodes(trace).find((n) => n.pred === "catch/3")?.result).toBe(
      "matched",
    );
  });

  it("shows builtins as leaves", async () => {
    const { trace } = await run("fold");
    const is = nodes(trace).find((n) => n.pred === "is/2");
    expect(is).toMatchObject({ kind: "builtin", children: [] });
  });
});
