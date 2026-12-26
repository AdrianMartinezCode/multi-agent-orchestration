import { useEffect, useState } from "react";
import type { Explanation } from "../../../src/contract/gate.ts";
import { api, Unreachable } from "../api.ts";
import { matchedPath } from "../gate.ts";
import type { Route } from "../route.ts";
import { DecisionChip, Note } from "./GateBits.tsx";
import { LayerStrip } from "./LayerStrip.tsx";
import { ProofTree } from "./ProofTree.tsx";

type Props = {
  agents: string[];
  query: Record<string, string>;
  onRoute: (r: Route, opts?: { replace?: boolean }) => void;
};

/** What if: runs decide/4 on the current rules; nothing is stored. */
export function ExplainForm({ agents, query, onRoute }: Props) {
  const [agent, setAgent] = useState(query.agent ?? agents[0] ?? "");
  const [action, setAction] = useState(query.action ?? "");
  const [facts, setFacts] = useState("");
  const [was, setWas] = useState<{
    decision: string;
    rule: string;
    id: number;
  } | null>(null);
  const [out, setOut] = useState<Explanation | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [node, setNode] = useState<number | null>(null);
  const [step, setStep] = useState<number | null>(null);
  const from = query.from === undefined ? null : Number(query.from);

  // ?from=<id> pre-fills the form from a stored decision.
  useEffect(() => {
    if (from === null) return;
    api.gateDecision(from).then(
      (d) => {
        setAgent(d.agent);
        setAction(d.action);
        setFacts(d.facts.join("\n"));
        setWas({ decision: d.decision, rule: d.rule, id: d.id });
      },
      () => {},
    );
  }, [from]);

  const run = () => {
    setBusy(true);
    setProblem("");
    const list = facts
      .split("\n")
      .map((f) => f.trim())
      .filter(Boolean);
    api
      .gateExplain({
        agent,
        action,
        ...(facts.trim() !== "" && { facts: list }),
      })
      .then(
        (r) => {
          if ("explanation" in r) {
            setOut(r.explanation);
            setNode(null);
            setStep(null);
          } else {
            setProblem(
              r.error.error === "syntax"
                ? `Not a valid term: syntax error at column ${r.error.column}.`
                : `Not an action the gate knows: ${r.error.message}`,
            );
          }
        },
        (e) =>
          setProblem(
            e instanceof Unreachable
              ? e.message
              : `Could not explain: ${e instanceof Error ? e.message : String(e)}`,
          ),
      )
      .finally(() => setBusy(false));
  };

  const trace = out?.trace;
  const ids = trace ? trace.steps.map((s) => s.nodeId) : [];
  return (
    <div className="gt-explain">
      <p className="muted">
        What if: runs <code>decide/4</code> against the current rules with these
        inputs. Nothing is stored and no agent is affected.
      </p>
      <form
        className="gt-form"
        onSubmit={(e) => {
          e.preventDefault();
          run();
        }}
      >
        <label>
          Agent
          <select value={agent} onChange={(e) => setAgent(e.target.value)}>
            {agents.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </label>
        <label>
          Action term
          <textarea
            rows={3}
            spellCheck={false}
            value={action}
            placeholder="tool('Bash',bash('git push','git push'))"
            onChange={(e) => setAction(e.target.value)}
            aria-describedby={problem ? "gt-explain-problem" : undefined}
          />
        </label>
        {problem && (
          <p id="gt-explain-problem" className="gt-note bad" role="alert">
            {problem}
          </p>
        )}
        <label>
          Decision facts
          <textarea
            rows={3}
            spellCheck={false}
            value={facts}
            placeholder={"one per line, e.g. tainted"}
            onChange={(e) => setFacts(e.target.value)}
          />
        </label>
        <div className="gt-actions">
          <button type="submit" className="btn primary" disabled={busy}>
            Explain
          </button>
          {was && (
            <button
              type="button"
              className="btn"
              onClick={() =>
                onRoute({
                  view: "gate",
                  id: "explain",
                  query: { from: String(was.id) },
                })
              }
            >
              Reset to decision #{was.id}
            </button>
          )}
        </div>
      </form>
      {out && trace && (
        <section aria-label="Explain result">
          <h3>Result</h3>
          <p>
            <DecisionChip d={out.decision} /> {out.rule}
            {was &&
              (out.decision !== was.decision || out.rule !== was.rule) && (
                <span className="muted">
                  {" "}
                  was {was.decision} {was.rule}
                </span>
              )}
          </p>
          {trace.invalid && (
            <Note tone="bad">
              The tracer's own answer differed: {trace.invalid.decision}{" "}
              {trace.invalid.rule}. The plain answer above stands.
            </Note>
          )}
          <LayerStrip
            steps={trace.steps}
            result={{ decision: out.decision, rule: out.rule }}
            onPick={(n) => setNode(n)}
          />
          <ProofTree
            key={`${out.rule}:${trace.nodeCount}`}
            root={trace.root}
            selected={node}
            onSelect={setNode}
            initialOpen={[...matchedPath(trace.root, ids), ...ids]}
            step={step}
            onStep={setStep}
            onOpen={onRoute}
          />
        </section>
      )}
    </div>
  );
}
