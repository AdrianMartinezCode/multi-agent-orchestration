import { useSubagentRuns } from "../hooks/data.ts";
import { Markdown } from "./Markdown.tsx";
import { TurnSteps } from "./TurnSteps.tsx";

type Props = {
  thread: string;
  agent: string;
  type: string;
  onClose: () => void;
  onDetails: (agent: string) => void;
  onError: (e: unknown) => void;
};

/** What a subagent node in the tree stands for: each run, its prompt, steps and report (ADR 0052). */
export function SubagentRuns(props: Props) {
  const { thread, agent, type, onClose, onDetails, onError } = props;
  const { data: runs } = useSubagentRuns(thread, agent, type, onError);

  return (
    <section className="side-view" aria-label={`${agent}'s subagent ${type}`}>
      <div className="side-head">
        <h3>
          {agent} → subagent {type}
        </h3>
        <button type="button" className="btn ghost sm" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="side-scroll">
        <p className="hint">
          A subagent runs inside {agent}'s turn, under the same rules; it has no
          messages of its own.{" "}
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => onDetails(agent)}
          >
            {agent}'s details
          </button>
        </p>
        {runs === null && <p className="hint">Loading…</p>}
        {runs?.length === 0 && <p className="hint">No runs stored yet.</p>}
        {runs?.map((r, i) => (
          <article key={r.id} className="subagent-run">
            <h4>
              Run {i + 1}
              {r.description && `: ${r.description}`}
            </h4>
            <div className="bubble theirs">
              <div className="bubble-head">
                <b>{agent}</b> → <b>{type}</b>
              </div>
              <div className="body">
                <Markdown text={r.prompt} />
              </div>
            </div>
            <TurnSteps steps={r.steps} />
            {r.report && (
              <div className="bubble theirs">
                <div className="bubble-head">
                  <b>{type}</b> → <b>{agent}</b>
                </div>
                <div className="body">
                  <Markdown text={r.report} />
                </div>
              </div>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
