import { useEffect, useState } from "react";
import { api } from "../api.ts";
import type { SubagentRun } from "../wire.ts";
import { Markdown } from "./Markdown.tsx";
import { TurnSteps } from "./TurnSteps.tsx";

type Props = {
  thread: string;
  agent: string;
  type: string;
  /** Bumped when turns finish, so the runs are fetched again. */
  version: number;
  onClose: () => void;
  onDetails: (agent: string) => void;
  onError: (e: unknown) => void;
};

/** What a subagent node in the tree stands for: each run, its prompt, steps and report (ADR 0052). */
export function SubagentRuns(props: Props) {
  const { thread, agent, type, version, onClose, onDetails, onError } = props;
  const [runs, setRuns] = useState<SubagentRun[] | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: version is the refetch trigger
  useEffect(() => {
    let live = true;
    api.subagentRuns(thread, agent, type).then(
      (r) => live && setRuns(r),
      (e) => live && onError(e),
    );
    return () => {
      live = false;
    };
  }, [thread, agent, type, version, onError]);

  return (
    <section
      className="conversation"
      aria-label={`${agent}'s subagent ${type}`}
    >
      <div className="conversation-head">
        <h2>
          {agent} → subagent {type}
        </h2>
        <button type="button" className="link" onClick={onClose}>
          close
        </button>
      </div>
      <div className="conversation-messages">
        <p className="hint">
          A subagent runs inside {agent}'s turn, under the same rules; it has no
          messages of its own.{" "}
          <button
            type="button"
            className="link"
            onClick={() => onDetails(agent)}
          >
            {agent}'s details
          </button>
        </p>
        {runs === null && <p className="hint">Loading…</p>}
        {runs?.length === 0 && <p className="hint">No runs stored yet.</p>}
        {runs?.map((r, i) => (
          <article key={r.id} className="subagent-run">
            <h3>
              Run {i + 1}
              {r.description && `: ${r.description}`}
            </h3>
            <div className="row msg">
              <div className="head">
                <b>{agent}</b> → <b>{type}</b>
              </div>
              <div className="body">
                <Markdown text={r.prompt} />
              </div>
            </div>
            <TurnSteps steps={r.steps} />
            {r.report && (
              <div className="row msg">
                <div className="head">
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
