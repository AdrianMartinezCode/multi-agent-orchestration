// The rows rules/core/trace.pl logs → the proof tree of the page's contract
// (src/contract/gate.ts). Pure: no engine. Rows are `[n, …]` nodes, `[p, …]`
// ports and `[h, …]` clauses whose head did not unify (see trace.pl).
import type {
  ClauseRef,
  Origin,
  Port,
  TraceNode,
} from "../../contract/gate.ts";

/** What `trace_decide/8` returned: the node and port rows, the step rows, the cap hit. */
export type RawTrace = {
  rows: unknown[][];
  steps: unknown[][];
  /** The node number at which logging stopped, 0 when it did not. */
  truncated: number;
};

/** A run of this many sibling facts of one predicate folds into one node. */
const COLLAPSE_AT = 3;

/**
 * A clause's place in the repo, from the wasm path it was consulted from:
 * `/rules/<p>` → `rules/<p>`, `/teams/<id>/<f>` → `teams/<id>/rules/<f>`,
 * `/agents/<id>/<f>` → `agents/<id>/rules/<f>`. Undefined for an asserted fact.
 */
export function clauseRefOf(
  file: string,
  line: number,
  pred: string,
  index: number,
): ClauseRef | undefined {
  const at = (path: string, origin: Origin): ClauseRef => ({
    file: path,
    line,
    pred,
    index,
    origin,
  });
  const owned = /^\/(teams|agents)\/([^/]+)\/(.+)$/.exec(file);
  if (owned) {
    const [, kind, id, name] = owned;
    return at(
      `${kind}/${id}/rules/${name}`,
      `${kind === "teams" ? "team" : "agent"}:${id}`,
    );
  }
  const global = /^\/rules\/(.+)$/.exec(file);
  if (!global) return undefined;
  const feature = /^features\/(.+)\.pl$/.exec(global[1] ?? "");
  const origin: Origin = feature
    ? `feature:${feature[1]}`
    : global[1]?.startsWith("lib/")
      ? "lib"
      : "core";
  return at(`rules/${global[1]}`, origin);
}

const str = (v: unknown): string => (typeof v === "string" ? v : String(v));
const num = (v: unknown): number => (typeof v === "number" ? v : Number(v));
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

type Built = { node: TraceNode; parent: number };

/** The tree of `raw`, its node count, and the nodes by id. */
export function buildTree(
  raw: RawTrace,
  decisionPreds: Set<string>,
): {
  root: TraceNode;
  nodeCount: number;
  byId: Map<number, TraceNode>;
  parentOf: Map<number, number>;
} {
  const byId = new Map<number, Built>();
  const exits = new Map<number, string>();
  for (const r of raw.rows) {
    if (r[0] === "n") {
      const [, id, parent, kind, goal, pred, module, file, line, index] = r;
      const pr = str(pred);
      const clause =
        kind === "clause"
          ? clauseRefOf(str(file), num(line), pr, num(index))
          : undefined;
      const node: TraceNode = {
        id: num(id),
        kind: kind as TraceNode["kind"],
        goal: str(goal),
        pred: pr,
        module: str(module),
        ports: [],
        at: [],
        result: "not_tried",
        children: [],
      };
      if (clause) node.clause = clause;
      if (kind === "fact") {
        node.factSource = decisionPreds.has(pr) ? "decision" : "agent";
      }
      const bindings = list(r[10]).map((b) => ({
        name: str(list(b)[0]),
        value: str(list(b)[1]),
      }));
      if (bindings.length > 0) node.bindings = bindings;
      byId.set(node.id, { node, parent: num(parent) });
      if (kind === "cut") {
        const [pruned, prunedPred] = list(r[11]);
        node.cut = {
          at: undefined as unknown as ClauseRef,
          pruned: num(pruned),
          prunedPred: str(prunedPred),
        };
      }
    }
  }
  raw.rows.forEach((r, i) => {
    if (r[0] !== "p") return;
    const built = byId.get(num(r[1]));
    if (!built) return;
    const port = str(r[2]) as Port;
    built.node.ports.push(port);
    built.node.at?.push(r[4] === undefined ? i : num(r[4]));
    if (port === "exit" && r[3]) exits.set(built.node.id, str(r[3]));
    if (port === "exception") built.node.exception = str(r[3]);
  });
  let root: TraceNode | undefined;
  for (const { node, parent } of byId.values()) {
    finish(node, exits);
    const up = byId.get(parent)?.node;
    if (up) up.children.push(node);
    else root ??= node;
  }
  addHeadFailures(raw, byId);
  for (const { node } of byId.values()) {
    if (node.cut) setCutAt(node, byId);
    node.children = collapse(sortByClause(node));
  }
  if (!root) throw new Error("trace has no root node");
  return {
    root,
    nodeCount: byId.size,
    byId: new Map([...byId].map(([id, b]) => [id, b.node])),
    parentOf: new Map([...byId].map(([id, b]) => [id, b.parent])),
  };
}

function finish(node: TraceNode, exits: Map<number, string>): void {
  const { ports } = node;
  node.result = ports.includes("exception")
    ? "exception"
    : ports.includes("exit")
      ? "matched"
      : ports.includes("fail")
        ? "failed"
        : "not_tried";
  const exit = exits.get(node.id);
  if (exit && exit !== node.goal) node.goalAtExit = exit;
}

/** A clause whose head did not unify is a failed clause node under its goal. */
function addHeadFailures(raw: RawTrace, byId: Map<number, Built>): void {
  let next = Math.max(0, ...byId.keys()) + 1;
  raw.rows.forEach((r, i) => {
    if (r[0] !== "h") return;
    const goal = byId.get(num(r[1]))?.node;
    if (!goal) return;
    const seq = r[5] === undefined ? i : num(r[5]);
    const clause = clauseRefOf(
      str(r[2]),
      num(r[3]),
      goal.pred ?? "",
      num(r[4]),
    );
    const node: TraceNode = {
      id: next++,
      kind: "clause",
      goal: goal.goal,
      ports: ["call", "fail"],
      at: [seq, seq],
      result: "failed",
      failedAt: "head",
      children: [],
    };
    if (goal.pred) node.pred = goal.pred;
    if (goal.module) node.module = goal.module;
    if (clause) node.clause = clause;
    goal.children.push(node);
  });
}

/** A goal's clauses in the order of the predicate; other nodes in call order. */
function sortByClause(node: TraceNode): TraceNode[] {
  if (node.kind !== "goal") {
    if (node.kind === "clause" && node.result === "failed") {
      const last = [...node.children]
        .reverse()
        .find((c) => c.ports.includes("fail"));
      if (last) node.failedAt = last.id;
    }
    return node.children;
  }
  const clauses = node.children.every((c) => c.clause);
  return clauses && node.children.length > 0
    ? [...node.children].sort(
        (a, b) => (a.clause?.index ?? 0) - (b.clause?.index ?? 0),
      )
    : node.children;
}

function setCutAt(node: TraceNode, byId: Map<number, Built>): void {
  const at = byId.get(byId.get(node.id)?.parent ?? -1)?.node.clause;
  if (node.cut && at) node.cut.at = at;
  else delete node.cut;
}

/** Runs of COLLAPSE_AT or more sibling facts of one predicate become one node. */
function collapse(children: TraceNode[]): TraceNode[] {
  const out: TraceNode[] = [];
  let i = 0;
  while (i < children.length) {
    const first = children[i] as TraceNode;
    let j = i;
    while (
      first.kind === "fact" &&
      j < children.length &&
      children[j]?.kind === "fact" &&
      children[j]?.pred === first.pred
    ) {
      j++;
    }
    if (j - i >= COLLAPSE_AT) {
      const run = children.slice(i, j);
      const kept = run.filter((n) => n.ports.at(-1) === "exit");
      out.push({
        ...first,
        ports: [
          "call",
          ...(kept.length > 0 ? ["exit" as const] : ["fail" as const]),
        ],
        at: [first.at?.[0] ?? 0, run.at(-1)?.at?.at(-1) ?? 0],
        result: kept.length > 0 ? "matched" : "failed",
        collapsed: { count: run.length, pred: first.pred ?? "" },
        children: kept,
      });
      i = j;
    } else {
      out.push(first);
      i++;
    }
  }
  return out;
}

/** The deepest node an exception passed through, and the clause around it. */
export function errorSite(
  byId: Map<number, TraceNode>,
  parentOf: Map<number, number>,
): { nodeId: number; at?: ClauseRef } | undefined {
  let deepest: TraceNode | undefined;
  for (const n of byId.values()) {
    if (n.ports.includes("exception") && (!deepest || n.id > deepest.id))
      deepest = n;
  }
  if (!deepest) return undefined;
  for (let n: TraceNode | undefined = deepest; n; ) {
    if (n.clause) return { nodeId: deepest.id, at: n.clause };
    n = byId.get(parentOf.get(n.id) ?? -1);
  }
  return { nodeId: deepest.id };
}
