import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Port, TraceNode } from "../../../src/contract/gate.ts";
import {
  countNodes,
  failedSummary,
  lastSolutionNote,
  portHistory,
  portStatus,
  type Row,
  retryGroups,
  searchTree,
  splitFailed,
  stepClause,
  stepsOf,
} from "../gate.ts";
import type { Route } from "../route.ts";
import { ClauseLink } from "./GateBits.tsx";

const PORT_WORD: Record<Port, string> = {
  call: "CALL",
  exit: "EXIT",
  fail: "FAIL",
  redo: "REDO",
  exception: "EXC",
};
const PORT_TONE: Record<Port, string> = {
  call: "neutral",
  exit: "ok",
  fail: "bad",
  redo: "warn",
  exception: "bad",
};

type Props = {
  root: TraceNode;
  selected: number | null;
  onSelect: (id: number | null) => void;
  /** Nodes open at first: the path to the answer. */
  initialOpen: number[];
  /** Step-through: the index of the port shown, or null. */
  step: number | null;
  onStep: (step: number | null) => void;
  onOpen: (r: Route) => void;
};

/** Text with the search needle in `<mark>`. */
function Marked({ text, q }: { text: string; q: string }) {
  const needle = q.trim().toLowerCase();
  if (needle === "") return <>{text}</>;
  const parts: ReactNode[] = [];
  let from = 0;
  const low = text.toLowerCase();
  for (
    let at = low.indexOf(needle);
    at !== -1;
    at = low.indexOf(needle, from)
  ) {
    parts.push(text.slice(from, at));
    parts.push(<mark key={at}>{text.slice(at, at + needle.length)}</mark>);
    from = at + needle.length;
  }
  parts.push(text.slice(from));
  return <>{parts}</>;
}

/**
 * The AND/OR proof tree of decide/4 (DESIGN.md): a goal lists the clauses it
 * tried, a clause its body goals. Only the path to the answer is open; failed
 * clauses fold into one line; the tree can be searched and stepped through.
 */
export function ProofTree({
  root,
  selected,
  onSelect,
  initialOpen,
  step,
  onStep,
  onOpen,
}: Props) {
  const [open, setOpen] = useState(() => new Set(initialOpen));
  const [all, setAll] = useState(false);
  const [failedOpen, setFailedOpen] = useState<Set<number>>(new Set());
  const [showAllFailed, setShowAllFailed] = useState(false);
  const [q, setQ] = useState("");
  const search = useMemo(() => searchTree(root, q), [root, q]);
  const steps = useMemo(() => stepsOf(root), [root]);
  const total = useMemo(() => countNodes(root), [root]);
  const failedCount = useMemo(() => {
    let n = 0;
    const visit = (x: TraceNode) => {
      if (x.kind === "clause" && x.result === "failed") n++;
      for (const c of x.children) visit(c);
    };
    visit(root);
    return n;
  }, [root]);
  const box = useRef<HTMLDivElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);

  const current = step === null ? undefined : steps[step];
  const stepOpen = useMemo(() => {
    const ids = new Set<number>();
    if (!current) return ids;
    const walk = (n: TraceNode, path: number[]): boolean => {
      if (n.id === current.node.id) {
        for (const p of path) ids.add(p);
        return true;
      }
      return n.children.some((c) => walk(c, [...path, n.id]));
    };
    walk(root, []);
    return ids;
  }, [root, current]);
  const sel = current ? current.node.id : selected;
  const isOpen = (id: number) =>
    all || open.has(id) || search.open.has(id) || stepOpen.has(id);
  const toggle = (id: number) =>
    setOpen((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const goStep = (to: number) =>
    onStep(Math.max(0, Math.min(steps.length - 1, to)));
  const sameGoalNext = () => {
    if (!current || step === null) return;
    const at = steps.findIndex(
      (s, i) => i > step && s.node.id === current.node.id,
    );
    goStep(at === -1 ? step + 1 : at);
  };

  // The keys work from anywhere in the tree panel, so the arrows step right
  // after Step through or Next is clicked; the search box keeps its own keys.
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const typing = e.target instanceof HTMLInputElement;
    if (e.key === "Escape" && step !== null) return onStep(null);
    if (e.key === "/" && !typing) {
      e.preventDefault();
      return searchBox.current?.focus();
    }
    if (typing) return;
    if (step !== null && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
      e.preventDefault();
      return goStep(step + (e.key === "ArrowRight" ? 1 : -1));
    }
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-row]");
    if (!row) return;
    const id = Number(row.dataset.id);
    const rows = [
      ...(box.current?.querySelectorAll<HTMLElement>("[data-row]") ?? []),
    ];
    const at = rows.indexOf(row);
    const move = (to: HTMLElement | undefined) => {
      if (!to) return;
      e.preventDefault();
      to.focus();
    };
    if (e.key === "ArrowDown") move(rows[at + 1]);
    else if (e.key === "ArrowUp") move(rows[at - 1]);
    else if (e.key === "ArrowRight") {
      if (row.getAttribute("aria-expanded") === "false") {
        e.preventDefault();
        toggle(id);
      } else if (row.getAttribute("aria-expanded") === "true")
        move(rows[at + 1]);
    } else if (e.key === "ArrowLeft") {
      if (row.getAttribute("aria-expanded") === "true") {
        e.preventDefault();
        if (open.has(id)) toggle(id);
        else if (all) setAll(false);
      } else {
        // the row of the nearest list item above that has one (retry groups and folds have none)
        let up = row.closest("li")?.parentElement?.closest("li");
        while (up && !up.querySelector(":scope > [data-row]")) {
          up = up.parentElement?.closest("li");
        }
        move(
          up?.querySelector<HTMLElement>(":scope > [data-row]") ?? undefined,
        );
      }
    } else if (e.key === "Enter" && (e.target as Element).closest("a")) {
      // The focused clause link opens itself.
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onSelect(id);
    }
  };

  const nodeRow = (
    n: TraceNode,
    level: number,
    note: string | null = null,
  ): ReactNode => {
    const ports = n.ports;
    const status = portStatus(ports);
    const history = portHistory(ports);
    const kids = childRows(n, level + 1);
    const hasKids = kids !== null;
    const expanded = hasKids && isOpen(n.id);
    const shown = n.goalAtExit && n.goalAtExit !== n.goal ? n.goalAtExit : null;
    const matchClass = search.matches.has(n.id) ? " match" : "";
    const groupId = `gt-group-${n.id}`;
    // The row is the tree item and the focus stop; its children's list is the
    // group it owns.
    const item = {
      role: "treeitem",
      "aria-level": level,
      "aria-expanded": hasKids ? expanded : undefined,
      "aria-selected": sel === n.id,
      "aria-owns": expanded && kids ? groupId : undefined,
      "data-row": true,
      "data-id": n.id,
      tabIndex: sel === n.id || (sel === null && n.id === root.id) ? 0 : -1,
      // A clause link in the row goes to Rules; selecting would come back here.
      onClick: (e: MouseEvent) => {
        if (!(e.target as Element).closest("a")) onSelect(n.id);
      },
    } as const;
    return (
      <li key={n.id} role="none">
        {n.kind === "cut" ? (
          <div
            {...item}
            className={`gt-row cut${sel === n.id ? " selected" : ""}`}
          >
            <span className="gt-twisty" aria-hidden="true" />
            <span className="gt-cut">
              {n.cut
                ? `! cut at ${n.cut.at.file}:${n.cut.at.line}: ${n.cut.pruned} remaining ${n.cut.prunedPred} alternatives pruned`
                : "! cut"}
            </span>
          </div>
        ) : (
          <div
            {...item}
            className={`gt-row${sel === n.id ? " selected" : ""}${matchClass}${n.result === "failed" ? " failed" : ""}`}
          >
            <button
              type="button"
              className="gt-twisty"
              tabIndex={-1}
              aria-label={
                hasKids ? (expanded ? "Collapse" : "Expand") : undefined
              }
              aria-hidden={hasKids ? undefined : true}
              onClick={(e) => {
                e.stopPropagation();
                if (hasKids) toggle(n.id);
              }}
            >
              {hasKids ? (expanded ? "▾" : "▸") : ""}
            </button>
            <span
              className={`gt-port ${PORT_TONE[status]}`}
              title={`${ports.map((p) => PORT_WORD[p]).join(" → ")}`}
            >
              {PORT_WORD[status]}
            </span>
            <span className="gt-goal">
              {history && (
                <span
                  className="gt-redo"
                  title={`Every port: ${ports.map((p) => PORT_WORD[p]).join(" → ")}. Each EXIT after the first came on a REDO (backtracking into the goal for another solution).`}
                >
                  {history}
                </span>
              )}
              <span className="gt-kind">{n.kind}</span>{" "}
              <code>
                <Marked text={n.goal} q={q} />
              </code>
              {n.collapsed && (
                <span className="gt-collapsed">
                  {" "}
                  ×{n.collapsed.count} tried
                </span>
              )}
              {shown && (
                <code className="gt-bound">
                  {" ⇒ "}
                  <Marked text={shown} q={q} />
                </code>
              )}
              {n.bindings && n.bindings.length > 0 && (
                <span className="gt-bindings">
                  {n.bindings.map((b) => (
                    <code
                      key={b.name}
                      className="gt-bound"
                      title={`${b.name} = ${b.value}`}
                    >
                      {b.name} = {b.value}
                    </code>
                  ))}
                </span>
              )}
              {n.failedAt === "head" && (
                <span className="gt-why"> head did not unify</span>
              )}
              {n.exception && (
                <span className="gt-exc"> exception: {n.exception}</span>
              )}
            </span>
            <span className="gt-where">
              {n.clause ? (
                <ClauseLink c={n.clause} onOpen={onOpen} />
              ) : n.kind === "fact" ? (
                `${n.factSource ?? "agent"} fact`
              ) : null}
            </span>
          </div>
        )}
        {note && <p className="gt-fold gt-last">{note}</p>}
        {expanded && kids && (
          // biome-ignore lint/a11y/useSemanticElements: an ARIA tree's group is a list, not a fieldset
          <ul role="group" id={groupId} className="gt-children">
            {kids}
          </ul>
        )}
      </li>
    );
  };

  /** The children of a node as list items, or null when it has none to show. */
  function childRows(n: TraceNode, level: number): ReactNode[] | null {
    if (n.children.length === 0) return null;
    if (!isOpen(n.id)) return [];
    if (n.kind === "goal") {
      const { shown, failed } = splitFailed(n);
      const out: ReactNode[] = [];
      if (failed.length > 0) {
        const open = showAllFailed || failedOpen.has(n.id);
        out.push(
          <li key={`f${n.id}`} className="gt-fold">
            <span>{failedSummary(n) ?? `${failed.length} clauses failed`}</span>{" "}
            <button
              type="button"
              className="gt-link"
              aria-expanded={open}
              onClick={() =>
                setFailedOpen((s) => {
                  const next = new Set(s);
                  if (!next.delete(n.id)) next.add(n.id);
                  return next;
                })
              }
            >
              {open ? "Hide them" : "Show them"}
            </button>
          </li>,
        );
        if (open) out.push(...failed.map((c) => nodeRow(c, level)));
      }
      for (const c of shown) {
        out.push(nodeRow(c, level, lastSolutionNote(n, c)));
      }
      return out;
    }
    const rows: Row[] =
      n.kind === "clause"
        ? retryGroups(n.children)
        : n.children.map((node) => ({ node }));
    return rows.map((r) => {
      if ("node" in r) {
        return nodeRow(r.node, level, lastSolutionNote(n, r.node));
      }
      return (
        <li key={`r${r.solution.id}`} className="gt-retry" role="none">
          <p className="gt-retry-head">
            {`Retry ${r.index} of ${r.total}: ${r.solution.goalAtExit ?? r.solution.goal}`}
          </p>
          {/* biome-ignore lint/a11y/useSemanticElements: an ARIA tree's group is a list, not a fieldset */}
          <ul role="group" className="gt-children">
            {r.nodes.map((c) => nodeRow(c, level + 1))}
          </ul>
        </li>
      );
    });
  }

  const matches = search.matches.size;
  const where = current ? stepClause(root, current.node.id) : undefined;
  const statusLine = current
    ? `Port event ${(step ?? 0) + 1} of ${steps.length} · ${PORT_WORD[current.port]} ${current.node.goal}${where ? ` at ${where.file}:${where.line}` : ""}`
    : "";
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys of the tree and of step mode work from any control in the panel
    <div className="gt-tree" ref={box} onKeyDown={onKeyDown}>
      <div className="gt-toolbar">
        <input
          ref={searchBox}
          type="search"
          className="gt-search"
          aria-label="Search goals, clauses and bindings"
          placeholder="Search goals, clauses and bindings"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {q.trim() !== "" && (
          <span className="gt-count" role="status">
            {matches} {matches === 1 ? "match" : "matches"}
          </span>
        )}
        <button
          type="button"
          className="btn sm"
          aria-pressed={showAllFailed}
          onClick={() => setShowAllFailed((v) => !v)}
        >
          Show failed clause tries ({failedCount})
        </button>
        <button
          type="button"
          className="btn sm"
          aria-pressed={all}
          onClick={() => setAll((v) => !v)}
        >
          Expand all
        </button>
        {step === null && (
          <button type="button" className="btn sm" onClick={() => onStep(0)}>
            Step through
          </button>
        )}
      </div>
      {step !== null && (
        <div className="gt-steps">
          <button type="button" className="btn sm" onClick={() => goStep(0)}>
            First goal
          </button>
          <button
            type="button"
            className="btn sm"
            onClick={() => goStep(step - 1)}
          >
            Back
          </button>
          <button
            type="button"
            className="btn sm"
            onClick={() => goStep(step + 1)}
          >
            Next
          </button>
          <button type="button" className="btn sm" onClick={sameGoalNext}>
            Next port of this goal
          </button>
          <button type="button" className="btn sm" onClick={() => onStep(null)}>
            Exit step mode
          </button>
          <span className="gt-step-line" role="status">
            {statusLine}
          </span>
        </div>
      )}
      <ul
        // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: an ARIA tree is a nested list
        role="tree"
        aria-label="Proof tree"
        className="gt-root"
      >
        {nodeRow(root, 1)}
      </ul>
      <p className="gt-total">
        {`${total.toLocaleString("en-US")} nodes in this proof (goals, clauses, facts and builtins) · ${failedCount.toLocaleString("en-US")} failed clause tries · ${steps.length.toLocaleString("en-US")} port events`}
      </p>
    </div>
  );
}
