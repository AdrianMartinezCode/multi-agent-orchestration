// A small but real-shaped trace: a tainted `git push` by builder that
// decide_rule allowed and the taint step turned into an ask.
import type {
  ClauseRef,
  Decision,
  Explanation,
  LayerStep,
  Trace,
  TraceNode,
} from "../../src/contract/gate.ts";

export const ref = (
  file: string,
  line: number,
  index = 1,
  origin: ClauseRef["origin"] = "core",
): ClauseRef => ({ file, line, pred: "decide_rule/4", index, origin });

const n = (id: number, over: Partial<TraceNode>): TraceNode => ({
  id,
  kind: "goal",
  goal: `g${id}`,
  ports: ["call", "exit"],
  result: "matched",
  children: [],
  ...over,
});

const headFail = (id: number, line: number, index: number) =>
  n(id, {
    kind: "clause",
    goal: "bash_ok(builder,Cmd)",
    ports: ["call", "fail"],
    result: "failed",
    failedAt: "head",
    clause: ref("rules/features/tools.pl", line, index, "feature:tools"),
  });

const prefixSolution = (id: number, p: string) =>
  n(id, {
    kind: "fact",
    goal: "bash_prefix(builder,A)",
    goalAtExit: `bash_prefix(builder,${p})`,
    factSource: "agent",
  });

export const bashOk = n(10, {
  kind: "clause",
  goal: "bash_ok(builder,'git push origin x')",
  clause: ref("rules/lib/shell.pl", 9, 2, "lib"),
  bindings: [{ name: "Agent", value: "builder" }],
  children: [
    n(11, {
      pred: "bash_prefix/2",
      goal: "bash_prefix(builder,A)",
      goalAtExit: "bash_prefix(builder,'git push')",
      ports: ["call", "exit", "redo", "exit"],
      children: [prefixSolution(12, "ls"), prefixSolution(15, "'git push'")],
    }),
    n(13, {
      kind: "builtin",
      goal: "'git push origin x'==ls",
      ports: ["call", "fail"],
      result: "failed",
    }),
    n(14, {
      kind: "builtin",
      goal: "atom_concat(ls,' ',A)",
      goalAtExit: "atom_concat(ls,' ','ls ')",
    }),
    n(16, {
      kind: "builtin",
      goal: "atom_concat('git push',' ',A)",
      goalAtExit: "atom_concat('git push',' ','git push ')",
    }),
    n(17, {
      kind: "cut",
      goal: "!",
      ports: ["call"],
      result: "not_tried",
      cut: {
        at: ref("rules/lib/shell.pl", 9, 2, "lib"),
        pruned: 39,
        prunedPred: "bash_prefix/2",
      },
    }),
  ],
});

export const root = n(1, {
  goal: "decide(builder,tool('Bash',bash('git push origin x')),D,R)",
  goalAtExit:
    "decide(builder,tool('Bash',bash('git push origin x')),ask,'tainted_thread/1')",
  pred: "decide/4",
  children: [
    n(2, {
      kind: "clause",
      goal: "decide(builder,Action,D,R)",
      clause: ref("rules/core/gate.pl", 57),
      children: [
        n(3, {
          pred: "decide_rule/4",
          goal: "decide_rule(builder,Action,D0,R0)",
          goalAtExit: "decide_rule(builder,Action,allow,'bash_allowed/2')",
          children: [
            headFail(4, 200, 1),
            {
              ...headFail(5, 210, 2),
              failedAt: 8,
              children: [
                n(8, {
                  pred: "compound_shell/1",
                  goal: "compound_shell('git push origin x')",
                  ports: ["call", "fail"],
                  result: "failed",
                }),
              ],
            },
            n(6, {
              kind: "clause",
              goal: "decide_rule(builder,Action,allow,'bash_allowed/2')",
              clause: ref("rules/features/tools.pl", 20, 3, "feature:tools"),
              children: [bashOk],
            }),
          ],
        }),
      ],
    }),
  ],
});

const answer = (decision: "allow" | "ask" | "deny", rule: string) => ({
  decision,
  rule,
});

export const steps: LayerStep[] = [
  {
    step: "decide_rule",
    in: null,
    out: answer("allow", "bash_allowed/2"),
    changed: false,
    applied: true,
    nodeId: 3,
    strength: "default",
  },
  {
    step: "team",
    in: answer("allow", "bash_allowed/2"),
    out: answer("allow", "bash_allowed/2"),
    changed: false,
    applied: true,
    nodeId: 3,
  },
  {
    step: "agent",
    in: answer("allow", "bash_allowed/2"),
    out: answer("allow", "bash_allowed/2"),
    changed: false,
    applied: false,
    nodeId: 3,
  },
  {
    step: "taint",
    in: answer("allow", "bash_allowed/2"),
    out: answer("ask", "tainted_thread/1"),
    changed: true,
    applied: true,
    nodeId: 2,
    clause: ref("rules/core/gate.pl", 90),
  },
  {
    step: "grant",
    in: answer("ask", "tainted_thread/1"),
    out: answer("ask", "tainted_thread/1"),
    changed: false,
    applied: true,
    nodeId: 2,
  },
];

export const trace: Trace = {
  decisionId: 12,
  rulesVersion: "abc123",
  steps,
  facts: {
    decision: ["tainted", "thread_hops(3)"],
    agent: [
      {
        pred: "bash_prefix/2",
        facts: ["bash_prefix(builder,ls)", "bash_prefix(builder,'git push')"],
        usedBy: ["bash_allowed/2"],
      },
    ],
  },
  root,
  nodeCount: 14,
};

export const decision = (over: Partial<Decision> = {}): Decision => ({
  id: 12,
  at: "2026-12-17T10:00:00.000Z",
  agent: "builder",
  threadId: "t-demo",
  messageId: null,
  actionKind: "tool:Bash",
  action: "tool('Bash',bash('git push origin x','git push origin x'))",
  decision: "ask",
  rule: "tainted_thread/1",
  base: { decision: "allow", rule: "bash_allowed/2" },
  layer: "taint",
  facts: ["tainted"],
  rulesVersion: "abc123",
  traced: true,
  ...over,
});

export const explanation = (over: Partial<Explanation> = {}): Explanation => ({
  decision: "ask",
  rule: "tainted_thread/1",
  trace,
  ...over,
});
