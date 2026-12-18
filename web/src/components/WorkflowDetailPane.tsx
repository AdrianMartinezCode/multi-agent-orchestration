import { useEffect, useState } from "react";
import { api } from "../api.ts";
import { when } from "../format.ts";
import { useFetched } from "../hooks/useFetched.ts";
import type { Route } from "../route.ts";
import { plainTitle } from "../thread.ts";
import type { WorkflowDetail, WorkflowRun } from "../wire.ts";
import { ownerLabel, stepChip } from "../workflows.ts";
import { BudgetMeter } from "./BudgetMeter.tsx";
import { OriginChip } from "./OriginChip.tsx";
import { RouteLink } from "./RouteLink.tsx";
import { TaskState } from "./TaskTree.tsx";
import { Avatar, Icon } from "./ui.tsx";
import { kindLabel, kindPanel } from "./workflow-kinds/index.ts";

/** How often the runs refresh while the pane is open (task events are not on the shared stream). */
const POLL_MS = 5000;

function RunsTable({
  runs,
  onOpen,
}: {
  runs: WorkflowRun[];
  onOpen: (r: Route) => void;
}) {
  return (
    <div className="wf-table-wrap">
      <table className="wf-table" aria-label="Runs">
        <thead>
          <tr>
            <th scope="col">Task</th>
            <th scope="col">Request</th>
            <th scope="col">Step</th>
            <th scope="col">State</th>
            <th scope="col">Cost</th>
            <th scope="col">Started</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => {
            const chip = stepChip(r);
            return (
              <tr key={r.task}>
                <td>
                  <RouteLink
                    to={{ view: "tasks", id: r.task }}
                    onOpen={onOpen}
                    title="Open the task"
                  >
                    {r.task}
                  </RouteLink>
                </td>
                <td className="wf-request">
                  <RouteLink
                    to={{ view: "threads", id: r.thread }}
                    onOpen={onOpen}
                    title={r.title}
                  >
                    {r.title}
                  </RouteLink>
                </td>
                <td>
                  {chip ? (
                    <span className="chip at">{chip}</span>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
                <td>
                  <TaskState state={r.state} />
                </td>
                <td>
                  <BudgetMeter spent={r.costUsd} max={r.budgetUsd} />
                  {r.budgetUsd === undefined && `$${r.costUsd.toFixed(2)}`}
                </td>
                <td>{when(r.createdAt)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Attached({
  attachedBy,
  onOpen,
}: {
  attachedBy: string[];
  onOpen: (r: Route) => void;
}) {
  if (attachedBy.length === 0) {
    return (
      <p className="muted">
        Not attached to any team or agent, so no agent reads it. Name it in a
        team's or an agent's <code>workflows:</code>.
      </p>
    );
  }
  return (
    <ul className="wf-attached">
      {attachedBy.map((by) => {
        const [kind = "", id = ""] = by.split(":");
        return (
          <li key={by}>
            {kind === "agent" ? (
              <>
                <Avatar id={id} />
                <RouteLink to={{ view: "agents", id }} onOpen={onOpen}>
                  {`Agent ${id}`}
                </RouteLink>
              </>
            ) : (
              <>
                <Icon.Agents size={16} aria-hidden="true" />
                <span>{`Team ${id}`}</span>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Body({
  detail,
  onOpen,
}: {
  detail: WorkflowDetail;
  onOpen: (r: Route) => void;
}) {
  const broken = detail.errors.length > 0;
  const Panel = kindPanel(detail.kind);
  return (
    <div className="wf-body">
      {(detail.body.trim() || detail.description) && (
        <p className="wf-desc">
          {plainTitle(detail.body.trim() || detail.description || "")}
        </p>
      )}
      <section aria-labelledby="wf-steps">
        <h2 id="wf-steps">Steps</h2>
        {broken ? (
          <div className="wf-errors" role="alert">
            <p>
              <Icon.Alert size={16} aria-hidden="true" />
              This workflow does not load, so it has no steps:
            </p>
            <ul>
              {detail.errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </div>
        ) : (
          <Panel detail={detail} onOpen={onOpen} />
        )}
      </section>
      <section aria-labelledby="wf-runs">
        <h2 id="wf-runs">{`Runs · ${detail.runs.length}`}</h2>
        {detail.runs.length === 0 ? (
          <p className="muted">
            No runs yet. A run starts when a task's request begins with
            “Workflow: {detail.name}”.
          </p>
        ) : (
          <RunsTable runs={detail.runs} onOpen={onOpen} />
        )}
      </section>
      <section aria-labelledby="wf-attached">
        <h2 id="wf-attached">Attached to</h2>
        <Attached attachedBy={detail.attachedBy} onOpen={onOpen} />
      </section>
    </div>
  );
}

/** One workflow: header, steps, runs and where it is attached (`GET /api/workflows/:name`). */
export function WorkflowDetailPane({
  name,
  onOpen,
  narrow = false,
}: {
  name: string;
  onOpen: (r: Route) => void;
  /** On a phone the top bar holds the page's h1, so the title is an h2. */
  narrow?: boolean;
}) {
  const Title = narrow ? "h2" : "h1";
  const [tries, setTries] = useState(0);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), POLL_MS);
    return () => clearInterval(timer);
  }, []);
  const { data, error } = useFetched(
    () => api.workflow(name),
    `${name}:${tries}:${tick}`,
  );
  return (
    <main className="wf-detail" aria-label={name}>
      <header className="wf-head">
        <Title>{name}</Title>
        <OriginChip plugin={data?.plugin} />
        {data && <span className="chip">{ownerLabel(data)}</span>}
        {data?.kind && data.kind !== "sequence" && (
          <span className="chip kind">{kindLabel(data.kind)}</span>
        )}
        {data && <span className="xs muted">{`${data.files} files`}</span>}
      </header>
      {error !== "" && (
        <div className="wf-error" role="alert">
          <Icon.Alert size={16} aria-hidden="true" />
          <p>{`Could not load workflow: ${error}`}</p>
          <button
            type="button"
            className="btn secondary"
            onClick={() => setTries((n) => n + 1)}
          >
            Try again
          </button>
        </div>
      )}
      {data ? (
        <Body detail={data} onOpen={onOpen} />
      ) : (
        error === "" && (
          <div className="wf-body" aria-busy="true">
            <div className="skeleton" />
            <div className="skeleton short" />
            <div className="skeleton" />
          </div>
        )
      )}
    </main>
  );
}
