import { describe, expect, it } from "vitest";
import type { ClauseRef, Port, TraceNode } from "../../src/contract/gate.ts";
import {
  ancestorsOf,
  countNodes,
  decisionTone,
  failedSummary,
  findNode,
  lastSolutionNote,
  matchedPath,
  portHistory,
  portStatus,
  prologFacts,
  retryGroups,
  searchTree,
  splitFailed,
  stepClause,
  stepsOf,
} from "../src/gate.ts";

const ref = (file: string, line: number, index = 1): ClauseRef => ({
  file,
  line,
  pred: "p/1",
  index,
  origin: "core",
});
const node = (id: number, over: Partial<TraceNode> = {}): TraceNode => ({
  id,
  kind: "goal",
  goal: `g${id}`,
  ports: ["call", "exit"],
  result: "matched",
  children: [],
  ...over,
});

describe("decisions are words with a tone", () => {
  it("maps allow to ok, ask to warn, deny to bad", () => {
    expect(decisionTone("allow")).toBe("ok");
    expect(decisionTone("ask")).toBe("warn");
    expect(decisionTone("deny")).toBe("bad");
  });
});

describe("folding failed clauses", () => {
  const goal = node(1, {
    children: [
      node(2, {
        kind: "clause",
        result: "failed",
        failedAt: "head",
        ports: ["call", "fail"],
        clause: ref("rules/core/gate.pl", 200, 1),
      }),
      node(3, {
        kind: "clause",
        result: "failed",
        failedAt: 9,
        ports: ["call", "fail"],
        clause: ref("rules/core/gate.pl", 216, 2),
        children: [node(9, { pred: "compound_shell/1", result: "failed" })],
      }),
      node(4, { kind: "clause", clause: ref("rules/core/gate.pl", 217, 3) }),
      node(5, {
        kind: "clause",
        result: "failed",
        failedAt: "head",
        ports: ["call", "fail"],
        clause: ref("rules/core/gate.pl", 300, 4),
      }),
    ],
  });

  it("keeps the matched clause and folds the failed ones", () => {
    const { shown, failed } = splitFailed(goal);
    expect(shown.map((n) => n.id)).toEqual([4]);
    expect(failed.map((n) => n.id)).toEqual([2, 3, 5]);
  });

  it("says how many failed before the matched clause, where, and the last body failure", () => {
    expect(failedSummary(goal)).toBe(
      "2 clauses failed before rules/core/gate.pl:217: 1 at head unification, 1 in the body (last: compound_shell/1 at rules/core/gate.pl:216)",
    );
  });

  it("is silent for a goal with nothing failed", () => {
    expect(failedSummary(node(1))).toBeNull();
  });
});

describe("retry groups (display point a)", () => {
  // bash_ok body: Cmd\=='', bash_prefix(A,P) with three solutions, and the
  // test body that runs again after each solution (ids interleave in order).
  const solution = (id: number, p: string) =>
    node(id, {
      kind: "fact",
      goal: `bash_prefix(builder,A)`,
      goalAtExit: `bash_prefix(builder,${p})`,
    });
  const prefix = node(11, {
    pred: "bash_prefix/2",
    ports: ["call", "exit", "redo", "exit", "redo", "exit"],
    children: [
      solution(12, "ls"),
      solution(16, "git"),
      solution(20, "git push"),
    ],
  });
  const body = [
    node(10, { kind: "builtin", goal: "Cmd\\==''" }),
    prefix,
    node(13, { kind: "builtin", goal: "Cmd==ls", result: "failed" }),
    node(14, { kind: "builtin", goal: "atom_concat(ls,' ',A)" }),
    node(17, { kind: "builtin", goal: "Cmd==git", result: "failed" }),
    node(18, { kind: "builtin", goal: "atom_concat(git,' ',A)" }),
    node(21, { kind: "builtin", goal: "atom_concat('git push',' ',A)" }),
    node(22, { kind: "cut", goal: "!", result: "not_tried" }),
  ];

  it("puts the siblings after each solution under that retry, in event order", () => {
    const rows = retryGroups(body);
    expect(
      rows.map((r) => ("node" in r ? r.node.id : `retry${r.index}`)),
    ).toEqual([10, 11, "retry1", "retry2", "retry3"]);
    const groups = rows.filter((r) => "index" in r);
    expect(groups.map((g) => g.nodes.map((n) => n.id))).toEqual([
      [13, 14],
      [17, 18],
      [21, 22],
    ]);
    expect(groups[0]).toMatchObject({
      total: 3,
      solution: { goalAtExit: "bash_prefix(builder,ls)" },
    });
  });

  it("leaves a body flat when nothing was retried", () => {
    const flat = [node(1), node(2)];
    expect(retryGroups(flat)).toEqual([{ node: flat[0] }, { node: flat[1] }]);
  });
});

describe("findall bindings (display point b)", () => {
  it("labels a child that gave several solutions as showing the last one", () => {
    const findall = node(1, { pred: "findall/3" });
    const many = node(2, {
      ports: ["call", "exit", "redo", "exit", "redo", "fail"],
    });
    expect(lastSolutionNote(findall, many)).toBe(
      "last of 2 solutions: the bindings shown are the last one's; the findall result lists them all",
    );
    expect(lastSolutionNote(findall, node(3))).toBeNull();
    expect(lastSolutionNote(node(4, { pred: "foo/1" }), many)).toBeNull();
  });
});

describe("search, path and steps", () => {
  const tree = node(1, {
    goal: "decide(builder,A,B)",
    children: [
      node(2, {
        kind: "clause",
        goal: "bash_ok(builder,Cmd)",
        clause: ref("rules/lib/shell.pl", 9),
        children: [
          node(3, {
            goal: "bash_prefix(builder,ls)",
            ports: ["call", "fail"],
            result: "failed",
          }),
        ],
      }),
      node(4, { goal: "other" }),
    ],
  });

  it("finds goals, predicates and file:line, with the ancestors to open", () => {
    const hit = searchTree(tree, "bash_prefix");
    expect([...hit.matches]).toEqual([3]);
    expect([...hit.open].sort()).toEqual([1, 2]);
    expect([...searchTree(tree, "shell.pl:9").matches]).toEqual([2]);
    expect(searchTree(tree, "").matches.size).toBe(0);
  });

  it("lists the ancestors of a node and finds it", () => {
    expect(ancestorsOf(tree, 3)).toEqual([1, 2]);
    expect(findNode(tree, 4)?.goal).toBe("other");
    expect(countNodes(tree)).toBe(4);
  });

  it("steps through the ports in pre-order", () => {
    const steps = stepsOf(tree);
    expect(steps.map((s) => `${s.node.id}:${s.port}`)).toEqual([
      "1:call",
      "1:exit",
      "2:call",
      "2:exit",
      "3:call",
      "3:fail",
      "4:call",
      "4:exit",
    ] as string[]);
    const ports: Port[] = steps.map((s) => s.port);
    expect(ports.length).toBe(8);
  });

  it("opens the path to the given nodes", () => {
    expect([...matchedPath(tree, [3])].sort()).toEqual([1, 2]);
  });

  it("steps in the order the run logged the ports when they carry it", () => {
    const logged = node(1, {
      ports: ["call", "exit"],
      at: [0, 7],
      children: [
        node(2, { ports: ["call", "exit", "redo", "fail"], at: [1, 2, 5, 6] }),
        node(3, { ports: ["call", "exit"], at: [3, 4] }),
      ],
    });
    expect(stepsOf(logged).map((s) => `${s.node.id}:${s.port}`)).toEqual([
      "1:call",
      "2:call",
      "2:exit",
      "3:call",
      "3:exit",
      "2:redo",
      "2:fail",
      "1:exit",
    ]);
  });

  it("names the clause a step is in: the node's own, else the nearest one above", () => {
    expect(stepClause(tree, 3)?.line).toBe(9);
    expect(stepClause(tree, 2)?.line).toBe(9);
    expect(stepClause(tree, 4)).toBeUndefined();
  });
});

describe("a goal's status", () => {
  it("is exit when it exited, even if it failed later on backtracking", () => {
    expect(portStatus(["call", "exit", "redo", "fail"])).toBe("exit");
    expect(portStatus(["call", "exit", "redo", "exit", "redo", "fail"])).toBe(
      "exit",
    );
    expect(portStatus(["call", "fail"])).toBe("fail");
    expect(portStatus(["call", "exception"])).toBe("exception");
    expect(portStatus(["call"])).toBe("call");
  });
});

describe("facts as Prolog", () => {
  it("ends every fact with a full stop, once", () => {
    expect(prologFacts(["tainted", "thread_hops(3)."])).toBe(
      "tainted.\nthread_hops(3).\n",
    );
  });
});

describe("portHistory", () => {
  it("counts each run of solutions and says how the last redo ended", () => {
    const h = (ports: Port[]) => portHistory(ports);
    expect(h(["call", "exit", "redo", "exit", "redo", "fail"])).toBe(
      "EXIT ×2 → FAIL",
    );
    expect(h(["call", "exit", "redo", "fail"])).toBe("EXIT → FAIL");
    expect(h(["call", "exit", "redo", "exit"])).toBe("EXIT ×2");
    expect(h(["call", "exit", "redo", "exception"])).toBe("EXIT → EXC");
  });

  it("is null when one port says it all", () => {
    expect(portHistory(["call", "exit"])).toBeNull();
    expect(portHistory(["call", "fail"])).toBeNull();
    expect(portHistory(["call"])).toBeNull();
  });
});
