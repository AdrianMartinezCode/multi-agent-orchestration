// Pure helpers of the Gate view (docs/design/gate-view/DESIGN.md): folding
// failed clauses, grouping retries, searching and stepping through a proof tree.
import type { ClauseRef, D, Port, TraceNode } from "../../src/contract/gate.ts";
import type { Tone } from "./status.ts";

/** A decision's tone: always shown with its word, never by colour alone. */
export const decisionTone = (d: D): Tone =>
  ({ allow: "ok", ask: "warn", deny: "bad" })[d] as Tone;

export const refText = (c: ClauseRef): string => `${c.file}:${c.line}`;

/** A node and its children, one level down. */
const failedClause = (n: TraceNode) =>
  n.kind === "clause" && n.result === "failed";

/** A goal's clauses: the ones that matched stay, the failed ones fold. */
export function splitFailed(goal: TraceNode): {
  shown: TraceNode[];
  failed: TraceNode[];
} {
  const failed = goal.children.filter(failedClause);
  failed.sort((a, b) => (a.clause?.index ?? 0) - (b.clause?.index ?? 0));
  return { shown: goal.children.filter((c) => !failedClause(c)), failed };
}

/** "21 clauses failed before gate.pl:217: 17 at head unification, 4 in the body (last: …)" */
export function failedSummary(goal: TraceNode): string | null {
  const { shown, failed } = splitFailed(goal);
  const matched = shown.find((c) => c.kind === "clause" && c.clause);
  const before = failed.filter(
    (f) =>
      matched?.clause === undefined ||
      f.clause === undefined ||
      f.clause.index < matched.clause.index,
  );
  if (before.length === 0) return null;
  const head = before.filter((f) => f.failedAt === "head").length;
  const body = before.length - head;
  const last = [...before].reverse().find((f) => f.failedAt !== "head");
  const lastGoal = last?.children.find((c) => c.id === last.failedAt);
  const where = matched?.clause ? ` before ${refText(matched.clause)}` : "";
  const lastText =
    last && lastGoal
      ? ` (last: ${lastGoal.pred ?? lastGoal.goal}${last.clause ? ` at ${refText(last.clause)}` : ""})`
      : "";
  return `${before.length} clause${before.length === 1 ? "" : "s"} failed${where}: ${head} at head unification, ${body} in the body${lastText}`;
}

export type Row =
  | { node: TraceNode }
  | {
      /** The solution (1-based) of an earlier goal that the nodes below ran for. */
      index: number;
      total: number;
      of: TraceNode;
      solution: TraceNode;
      nodes: TraceNode[];
    };

/**
 * A body's goals in event order. After a goal that gave several solutions (it
 * has REDO ports and one child per solution), the siblings that ran between
 * one solution's id and the next belong to that retry; they are grouped under
 * it. A body with nothing retried stays flat.
 */
export function retryGroups(body: TraceNode[]): Row[] {
  const at = body.findIndex(
    (n) =>
      n.ports.includes("redo") &&
      n.children.filter((c) => c.failedAt !== "head").length > 1 &&
      body.some((s) => s.id > n.id),
  );
  if (at === -1) return body.map((node) => ({ node }));
  const of = body[at] as TraceNode;
  const sols = of.children
    .filter((c) => c.failedAt !== "head")
    .sort((a, b) => a.id - b.id);
  const rest = body.slice(at + 1);
  const groups = sols.map((solution, i) => {
    const next = sols[i + 1]?.id ?? Number.POSITIVE_INFINITY;
    return {
      index: i + 1,
      total: sols.length,
      of,
      solution,
      nodes: rest.filter((n) => n.id > solution.id && n.id < next),
    };
  });
  const grouped = new Set(groups.flatMap((g) => g.nodes));
  if (grouped.size === 0) return body.map((node) => ({ node }));
  return [
    ...body.slice(0, at + 1).map((node) => ({ node })),
    ...rest.filter((n) => !grouped.has(n)).map((node) => ({ node })),
    ...groups.filter((g) => g.nodes.length > 0),
  ];
}

const SOLVERS = new Set([
  "findall/3",
  "forall/2",
  "foldl/4",
  "foldl/5",
  "foldl/6",
]);

/** Display point b: a child of findall that gave several solutions shows the last one's bindings. */
export function lastSolutionNote(
  parent: TraceNode,
  child: TraceNode,
): string | null {
  if (!parent.pred || !SOLVERS.has(parent.pred)) return null;
  const exits = child.ports.filter((p) => p === "exit").length;
  if (exits < 2) return null;
  return `last of ${exits} solutions: the bindings shown are the last one's; the ${parent.pred.split("/")[0]} result lists them all`;
}

export function findNode(root: TraceNode, id: number): TraceNode | undefined {
  if (root.id === id) return root;
  for (const c of root.children) {
    const hit = findNode(c, id);
    if (hit) return hit;
  }
  return undefined;
}

/** Ids from the root down to (not including) `id`; empty when `id` is not in the tree. */
export function ancestorsOf(root: TraceNode, id: number): number[] {
  if (root.id === id) return [];
  for (const c of root.children) {
    const below = ancestorsOf(c, id);
    if (below.length > 0 || c.id === id) return [root.id, ...below];
  }
  return [];
}

export const countNodes = (n: TraceNode): number =>
  1 + n.children.reduce((sum, c) => sum + countNodes(c), 0);

/** The open set that shows the path to the answer: every ancestor of the given nodes. */
export function matchedPath(root: TraceNode, ids: number[]): Set<number> {
  return new Set(ids.flatMap((id) => ancestorsOf(root, id)));
}

const text = (n: TraceNode) =>
  [
    n.goal,
    n.goalAtExit ?? "",
    n.pred ?? "",
    n.clause ? refText(n.clause) : "",
    ...(n.bindings ?? []).map((b) => `${b.name}=${b.value}`),
  ]
    .join(" ")
    .toLowerCase();

/** Nodes whose goal, predicate, binding or file:line has `q`; `open` holds their ancestors. */
export function searchTree(
  root: TraceNode,
  q: string,
): { matches: Set<number>; open: Set<number> } {
  const needle = q.trim().toLowerCase();
  const matches = new Set<number>();
  const open = new Set<number>();
  if (needle === "") return { matches, open };
  const visit = (n: TraceNode, path: number[]) => {
    if (text(n).includes(needle)) {
      matches.add(n.id);
      for (const a of path) open.add(a);
    }
    for (const c of n.children) visit(c, [...path, n.id]);
  };
  visit(root, []);
  return { matches, open };
}

/**
 * Every port of every node, in the order the run logged them (a goal's call
 * before its subgoals, its exit after). A trace stored before ports were
 * numbered has no order to read, so its ports come in pre-order.
 */
export function stepsOf(root: TraceNode): { node: TraceNode; port: Port }[] {
  const out: { node: TraceNode; port: Port; at: number }[] = [];
  let numbered = true;
  const visit = (n: TraceNode) => {
    if (n.at?.length !== n.ports.length) numbered = false;
    n.ports.forEach((port, i) => {
      out.push({ node: n, port, at: n.at?.[i] ?? out.length });
    });
    for (const c of n.children) visit(c);
  };
  visit(root);
  return numbered ? out.sort((a, b) => a.at - b.at) : out;
}

/**
 * What a goal came to: exit when it ever exited (a later REDO that failed
 * does not undo that), else fail, exception or just called.
 */
export function portStatus(ports: Port[]): Port {
  if (ports.includes("exception")) return "exception";
  if (ports.includes("exit")) return "exit";
  if (ports.includes("fail")) return "fail";
  return "call";
}

/**
 * A goal's ports after CALL, shortened for its row: each run of solutions is
 * one EXIT with a count (the REDO between them is implied), then how it ended
 * on the last redo. [call, exit, redo, exit, redo, fail] is "EXIT ×2 → FAIL";
 * a goal that only exited or only failed has no history worth a line (null).
 */
export function portHistory(ports: Port[]): string | null {
  const parts: { port: Port; n: number }[] = [];
  for (const p of ports) {
    if (p === "call" || p === "redo") continue;
    const last = parts.at(-1);
    if (last && last.port === p) last.n++;
    else parts.push({ port: p, n: 1 });
  }
  if (parts.length < 2 && (parts[0]?.n ?? 0) < 2) return null;
  const word = (p: Port) => (p === "exception" ? "EXC" : p.toUpperCase());
  return parts
    .map((x) => (x.n > 1 ? `${word(x.port)} ×${x.n}` : word(x.port)))
    .join(" → ");
}

/** The clause a node is in: its own, else the nearest one above it. */
export function stepClause(root: TraceNode, id: number): ClauseRef | undefined {
  const walk = (n: TraceNode, above?: ClauseRef): ClauseRef | undefined => {
    const here = n.clause ?? above;
    if (n.id === id) return here;
    for (const c of n.children) {
      const hit = walk(c, here);
      if (hit) return hit;
    }
    return undefined;
  };
  return walk(root);
}

/** Facts as Prolog source, one clause per line, each ending in a full stop. */
export const prologFacts = (facts: string[]): string =>
  facts.map((f) => `${f.replace(/\.$/, "")}.\n`).join("");
