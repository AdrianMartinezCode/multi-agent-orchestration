// The pure parts of the trace: the repo path and origin of a clause, and the
// tree built from a fixed list of rows (src/adapters/swipl/trace.ts).
import { describe, expect, it } from "vitest";
import {
  buildTree,
  clauseRefOf,
  type RawTrace,
} from "../src/adapters/swipl/trace.ts";
import { layerOf } from "../src/core/domain/gate.ts";

describe("clauseRefOf", () => {
  it("maps the wasm paths to repo paths and origins", () => {
    expect(clauseRefOf("/rules/core/gate.pl", 217, "decide_rule/4", 3)).toEqual(
      {
        file: "rules/core/gate.pl",
        line: 217,
        pred: "decide_rule/4",
        index: 3,
        origin: "core",
      },
    );
    expect(clauseRefOf("/rules/features/tools.pl", 1, "f/5", 1)?.origin).toBe(
      "feature:tools",
    );
    expect(
      clauseRefOf("/rules/lib/git.pl", 8, "lib_restrict/5", 1)?.origin,
    ).toBe("lib");
    expect(clauseRefOf("/teams/dev/git.pl", 2, "restrict/3", 1)).toMatchObject({
      file: "teams/dev/rules/git.pl",
      origin: "team:dev",
    });
    expect(clauseRefOf("/agents/x/own.pl", 2, "restrict/3", 1)).toMatchObject({
      file: "agents/x/rules/own.pl",
      origin: "agent:x",
    });
  });

  it("has none for an asserted fact", () => {
    expect(clauseRefOf("", 0, "bash_prefix/2", 0)).toBeUndefined();
  });
});

describe("buildTree", () => {
  const node = (
    id: number,
    parent: number,
    kind: string,
    pred: string,
    file = "",
    index = 0,
  ) => [
    "n",
    id,
    parent,
    kind,
    `${pred}(x)`,
    pred,
    "user",
    file,
    5,
    index,
    [],
    [],
  ];
  const ports = (id: number, ...p: string[]) =>
    p.map((port) => ["p", id, port, ""]);

  it("builds goals, their clauses and failed heads in clause order", () => {
    const raw: RawTrace = {
      rows: [
        node(1, -1, "goal", "g/1"),
        node(2, 1, "clause", "g/1", "/rules/core/gate.pl", 2),
        node(3, 2, "builtin", "atom/1"),
        ...ports(1, "call", "exit"),
        ...ports(2, "call", "exit"),
        ...ports(3, "call", "exit"),
        ["h", 1, "/rules/core/gate.pl", 4, 1],
        ["h", 1, "/rules/core/gate.pl", 9, 3],
      ],
      steps: [],
      truncated: 0,
    };
    const { root, nodeCount } = buildTree(raw, new Set());
    expect(nodeCount).toBe(3);
    expect(root.result).toBe("matched");
    expect(root.children.map((c) => [c.clause?.index, c.result])).toEqual([
      [1, "failed"],
      [2, "matched"],
      [3, "failed"],
    ]);
    expect(root.children[0]).toMatchObject({ failedAt: "head", children: [] });
  });

  it("marks the child a clause failed at", () => {
    const raw: RawTrace = {
      rows: [
        node(1, -1, "goal", "g/1"),
        node(2, 1, "clause", "g/1", "/rules/core/gate.pl", 1),
        node(3, 2, "builtin", "a/0"),
        node(4, 2, "builtin", "b/0"),
        ...ports(1, "call", "fail"),
        ...ports(2, "call", "fail"),
        ...ports(3, "call", "exit"),
        ...ports(4, "call", "fail"),
      ],
      steps: [],
      truncated: 0,
    };
    const { root } = buildTree(raw, new Set());
    expect(root.children[0]?.failedAt).toBe(4);
  });

  it("folds three or more sibling facts and keeps the one that matched", () => {
    const fact = (id: number) => node(id, 1, "fact", "bash_prefix/2");
    const raw: RawTrace = {
      rows: [
        node(1, -1, "goal", "bash_prefix/2"),
        fact(2),
        fact(3),
        fact(4),
        ...ports(1, "call", "exit"),
        ...ports(2, "call", "exit", "redo"),
        ...ports(3, "call", "exit", "redo"),
        ...ports(4, "call", "exit"),
      ],
      steps: [],
      truncated: 0,
    };
    const { root } = buildTree(raw, new Set(["bash_prefix/2"]));
    expect(root.children).toHaveLength(1);
    expect(root.children[0]).toMatchObject({
      collapsed: { count: 3, pred: "bash_prefix/2" },
      factSource: "decision",
    });
    expect(root.children[0]?.children.map((c) => c.id)).toEqual([4]);
  });
});

describe("layerOf", () => {
  const a = (decision: "allow" | "ask" | "deny", rule: string) => ({
    decision,
    rule,
  });
  it("names the last step that changed the answer", () => {
    const base = a("allow", "bash_allowed/2");
    const ask = a("ask", "tainted_thread/1");
    const team = a("deny", "team:t:x");
    expect(layerOf([base, base, base, base])).toBe("decide_rule");
    expect(layerOf([base, team, team, team])).toBe("team");
    expect(
      layerOf([
        base,
        a("deny", "builder:x"),
        a("deny", "builder:x"),
        a("deny", "builder:x"),
      ]),
    ).toBe("agent");
    expect(layerOf([base, base, ask, ask])).toBe("taint");
    expect(layerOf([base, base, ask, base])).toBe("grant");
  });
});
