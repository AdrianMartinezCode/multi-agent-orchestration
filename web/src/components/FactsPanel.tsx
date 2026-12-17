import type { FactGroup, TraceNode } from "../../../src/contract/gate.ts";
import { prologFacts } from "../gate.ts";

/** The facts the proof read: the exit form of its fact nodes. */
export function factsRead(root: TraceNode): Set<string> {
  const out = new Set<string>();
  const visit = (n: TraceNode) => {
    if (n.kind === "fact") out.add(n.goalAtExit ?? n.goal);
    for (const c of n.children) visit(c);
  };
  visit(root);
  return out;
}

const SHOWN = 3;

function Group({
  pred,
  facts,
  read,
  decision,
}: {
  pred: string;
  facts: string[];
  read: Set<string>;
  decision: boolean;
}) {
  // Facts this proof read come first, and are marked in words, not colour only.
  const sorted = [...facts].sort(
    (a, b) => Number(read.has(b)) - Number(read.has(a)),
  );
  const many = sorted.length > 5;
  const list = (items: string[]) =>
    items.map((f) => (
      <li key={f} className={read.has(f) ? "read" : undefined}>
        <code>{f}</code>
        {read.has(f) && <span className="gt-tag">read</span>}
      </li>
    ));
  return (
    <details open={read.size > 0 && sorted.some((f) => read.has(f))}>
      <summary>
        <span className="gt-pred">{pred}</span>{" "}
        <span className="gt-n">{facts.length}</span>
        {decision && <span className="gt-tag decision">decision</span>}
      </summary>
      <ul className="gt-facts">
        {list(many ? sorted.slice(0, SHOWN) : sorted)}
        {many && (
          <li>
            <details>
              <summary>… {sorted.length - SHOWN} more</summary>
              <ul className="gt-facts">{list(sorted.slice(SHOWN))}</ul>
            </details>
          </li>
        )}
      </ul>
    </details>
  );
}

const functorOf = (f: string): string => {
  const name = f.replace(/\(.*$/s, "").replace(/\.$/, "");
  const args = f.includes("(") ? f.split(",").length : 0;
  return `${name}/${args}`;
};

/**
 * Facts in force for this decision: the decision's own facts, then the agent's,
 * grouped by functor. Copy as Prolog gives them as clauses.
 */
export function FactsPanel({
  decision,
  agent,
  root,
}: {
  decision: string[];
  agent: FactGroup[];
  /** The proof, to list the facts it read first; none on the rules page. */
  root?: TraceNode;
}) {
  const read = root ? factsRead(root) : new Set<string>();
  const byFunctor = new Map<string, string[]>();
  for (const f of decision) {
    const k = functorOf(f);
    byFunctor.set(k, [...(byFunctor.get(k) ?? []), f]);
  }
  const total = decision.length + agent.reduce((n, g) => n + g.facts.length, 0);
  const all = [...decision, ...agent.flatMap((g) => g.facts)];
  return (
    <section className="gt-panel" aria-label="Facts in force">
      <div className="gt-panel-head">
        <h3>Facts in force ({total})</h3>
        <button
          type="button"
          className="btn sm"
          onClick={() => void navigator.clipboard?.writeText(prologFacts(all))}
        >
          Copy as Prolog
        </button>
      </div>
      <p className="muted gt-hint">
        For this decision and the agent's facts. Facts this proof read are
        listed first.
      </p>
      {[...byFunctor].map(([pred, facts]) => (
        <Group
          key={`d${pred}`}
          pred={pred}
          facts={facts}
          read={read}
          decision
        />
      ))}
      {agent.map((g) => (
        <Group
          key={g.pred}
          pred={g.pred}
          facts={g.facts}
          read={read}
          decision={false}
        />
      ))}
    </section>
  );
}
