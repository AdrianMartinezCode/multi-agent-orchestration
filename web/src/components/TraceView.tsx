import { useMemo, useState } from "react";
import type {
  Answer,
  D,
  Decision,
  Explanation,
  Mode,
  Trace,
  TraceNode,
} from "../../../src/contract/gate.ts";
import { api } from "../api.ts";
import { countNodes, findNode, matchedPath } from "../gate.ts";
import { useFetched } from "../hooks/useFetched.ts";
import type { Route } from "../route.ts";
import { FactsPanel } from "./FactsPanel.tsx";
import {
  ClauseLink,
  DecisionChip,
  GateLink,
  MODE_WORDS,
  Note,
  when,
} from "./GateBits.tsx";
import { LayerStrip } from "./LayerStrip.tsx";
import { AgentOrigin } from "./OriginChip.tsx";
import { ProofTree } from "./ProofTree.tsx";

type Props = {
  id: number;
  query: Record<string, string>;
  onRoute: (r: Route, opts?: { replace?: boolean }) => void;
};

/** Whether a recording mode keeps the trace of a decision. */
const covers = (mode: Mode, d: D | undefined) =>
  mode === "all" || (mode === "non_allow" && d !== "allow");
const kindOf = (d: D | undefined) => (d === "deny" ? "denial" : (d ?? "ask"));

const short = (hash: string | null) =>
  hash ? hash.slice(0, 8) : "an unknown version";

/** The clause behind the selected goal, as the rules browser prints it. */
function Selected({
  node,
  onOpen,
}: {
  node: TraceNode;
  onOpen: (r: Route) => void;
}) {
  const entity = useFetched(
    node.clause
      ? () => api.gateRule((node.clause as { origin: string }).origin)
      : null,
    `sel:${node.clause?.origin}`,
  );
  const text = entity.data?.clauses.find(
    (c) => c.ref.line === node.clause?.line,
  )?.text;
  return (
    <section className="gt-panel" aria-label="Selected goal">
      <h3>Selected goal</h3>
      <code className="gt-block">{node.goalAtExit ?? node.goal}</code>
      <p className="muted">
        {node.kind} · {node.ports.join(" → ")}
        {node.pred ? ` · ${node.pred}` : ""}
      </p>
      {node.clause && (
        <p>
          <ClauseLink c={node.clause} onOpen={onOpen} />
        </p>
      )}
      {text && <pre className="gt-source">{text}</pre>}
      {node.bindings?.map((b) => (
        <p key={b.name} className="gt-bind">
          <code>{b.name}</code> = <code className="gt-bound">{b.value}</code>
        </p>
      ))}
    </section>
  );
}

/** One decision: layer steps over the real proof tree, with its states. */
export function TraceView({ id, query, onRoute }: Props) {
  const [tries, setTries] = useState(0);
  const decision = useFetched(() => api.gateDecision(id), `gd:${id}:${tries}`);
  const traced = useFetched(() => api.gateTrace(id), `gt:${id}:${tries}`);
  const [re, setRe] = useState<{
    state: "idle" | "loading" | "error";
    data?: Explanation;
    error?: string;
  }>({ state: "idle" });

  const d: Decision | null = decision.data;
  const recorded =
    traced.data && "trace" in traced.data ? traced.data.trace : null;
  const trace: Trace | null = re.data?.trace ?? recorded;
  const result: Answer | null =
    re.data ?? (d ? { decision: d.decision, rule: d.rule } : null);
  const error = decision.error || traced.error;
  const node = query.node === undefined ? null : Number(query.node);
  const step = query.step === undefined ? null : Number(query.step);

  const go = (patch: Record<string, string | null>) => {
    const next = { ...query };
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) delete next[k];
      else next[k] = v;
    }
    onRoute(
      {
        view: "gate",
        id: "decisions",
        sub: String(id),
        ...(Object.keys(next).length > 0 && { query: next }),
      },
      { replace: true },
    );
  };
  const initialOpen = useMemo(() => {
    if (!trace) return [];
    const ids = [
      ...trace.steps.map((s) => s.nodeId),
      ...(node === null ? [] : [node]),
    ];
    return [...matchedPath(trace.root, ids), ...ids];
  }, [trace, node]);
  const open = (r: Route) => onRoute(r);

  const reevaluate = () => {
    setRe({ state: "loading" });
    api.gateReevaluate(id).then(
      (data) => setRe({ state: "idle", data }),
      (e) =>
        setRe({
          state: "error",
          error: e instanceof Error ? e.message : String(e),
        }),
    );
  };

  const back: Route = { view: "gate", id: "decisions" };
  const selected =
    trace && node !== null ? findNode(trace.root, node) : undefined;
  const reeval = re.data?.reEvaluation;
  const notRecorded =
    traced.data && "notRecorded" in traced.data && !re.data
      ? traced.data.notRecorded
      : null;

  return (
    <div className="gt-trace" aria-busy={!d && !error}>
      <nav aria-label="Breadcrumb" className="gt-crumb">
        <GateLink to={back} onOpen={open}>
          Decisions
        </GateLink>{" "}
        › #{id}
      </nav>
      {error && (
        <Note tone="bad">
          Could not load the trace: {error}.{" "}
          <button
            type="button"
            className="btn sm"
            onClick={() => setTries((n) => n + 1)}
          >
            Try again
          </button>
        </Note>
      )}
      {d && (
        <header className="gt-head">
          <h2>
            <DecisionChip d={result?.decision ?? d.decision} />{" "}
            {result?.rule ?? d.rule}
            {trace && (
              <span className="gt-chip neutral">
                {re.data ? "Re-evaluation" : "Recorded trace"}
              </span>
            )}
          </h2>
          <p className="muted">
            #{d.id} · {d.agent} <AgentOrigin id={d.agent} /> · {when(d.at)} ·
            thread {d.threadId ?? "none"} · layer {d.layer ?? "unknown"} · rules{" "}
            {short(d.rulesVersion)}
          </p>
          <div className="gt-actions">
            <GateLink
              to={{
                view: "gate",
                id: "explain",
                query: { from: String(d.id) },
              }}
              onOpen={open}
              className="btn sm"
            >
              Explain with edits
            </GateLink>
          </div>
          <p className="gt-label">
            {d.action === d.actionKind
              ? "Action kind (no term stored)"
              : re.data
                ? "Action term (stored)"
                : "Action term (writeq)"}
          </p>
          <pre className="gt-block">{d.action}</pre>
        </header>
      )}
      {!d && !error && (
        <div className="gt-skeleton">
          <span className="sr-only">Loading trace…</span>
          <i />
          <i />
          <i />
        </div>
      )}
      {notRecorded !== null && (
        <Note tone="info">
          <strong>Trace not recorded.</strong>{" "}
          {covers(notRecorded, d?.decision)
            ? `Recording is set to ${MODE_WORDS[notRecorded]}, which covers this ${kindOf(d?.decision)}, so it ran under another setting or its trace was removed.`
            : `Recording is set to ${MODE_WORDS[notRecorded]}, which does not cover this ${kindOf(d?.decision)}.`}{" "}
          The stored action can be run again against the current rules.{" "}
          <button
            type="button"
            className="btn sm"
            onClick={reevaluate}
            disabled={re.state === "loading"}
          >
            Re-evaluate against current rules
          </button>{" "}
          <GateLink
            to={{ view: "gate", id: "decisions", query: { traces: "1" } }}
            onOpen={open}
          >
            Change what gets recorded
          </GateLink>
          {re.state === "error" && <p>Could not re-evaluate: {re.error}.</p>}
        </Note>
      )}
      {reeval && re.data && (
        <Note tone={reeval.sameResult ? "warn" : "bad"}>
          <strong>Re-evaluation, not the original trace.</strong> Run{" "}
          {when(reeval.at)} against rules at {short(reeval.rulesVersion)} (the
          decision ran at {short(reeval.originalRulesVersion)},{" "}
          {reeval.changedFiles.length}{" "}
          {reeval.changedFiles.length === 1 ? "file" : "files"} changed since).
          Decision facts come from the ones stored with the decision.{" "}
          {reeval.sameResult ? (
            <span>Same result as stored.</span>
          ) : (
            <span>
              {`Re-evaluation gives ${re.data.decision} by ${re.data.rule}; the stored decision was ${d?.decision} by ${d?.rule}.`}
            </span>
          )}
        </Note>
      )}
      {trace?.error && (
        <Note tone="bad">
          The rules failed, so the gate denied (fail closed). No clause decided
          this action. <code>{trace.error.term}</code>
          {trace.error.at && (
            <>
              {" "}
              <ClauseLink c={trace.error.at} onOpen={open} open />
            </>
          )}
        </Note>
      )}
      {trace?.truncatedAt !== undefined && (
        <Note tone="warn">
          {`The trace was cut at ${trace.truncatedAt.toLocaleString("en-US")} goals; the decision is complete, the tree after goal ${trace.truncatedAt.toLocaleString("en-US")} is not stored.`}
        </Note>
      )}
      {trace && result && (
        <>
          <LayerStrip
            steps={trace.steps}
            result={result}
            onPick={(nodeId) => go({ node: String(nodeId) })}
          />
          {trace.nodeCount > 400 && (
            <Note tone="info">
              {`This proof has ${countNodes(trace.root).toLocaleString("en-US")} nodes. Showing the ${initialOpen.length} on the path to the answer; Expand all opens the rest, and search and step-through cover every node.`}
            </Note>
          )}
          <div className="gt-grid">
            <ProofTree
              key={`${id}:${re.data ? "re" : "stored"}`}
              root={trace.root}
              selected={node}
              onSelect={(n) => go({ node: n === null ? null : String(n) })}
              initialOpen={initialOpen}
              step={step}
              onStep={(s) => go({ step: s === null ? null : String(s) })}
              onOpen={open}
            />
            <aside className="gt-side">
              {selected && (
                <Selected key={selected.id} node={selected} onOpen={open} />
              )}
              <FactsPanel
                decision={trace.facts.decision}
                agent={trace.facts.agent}
                root={trace.root}
              />
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
