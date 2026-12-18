import { statusOf } from "../status.ts";
import { money, runsOf, type TaskDetail } from "../tasks.ts";
import { targetName } from "../teams.ts";
import type { Task, TeamView } from "../wire.ts";
import { AgentOrigin } from "./OriginChip.tsx";
import { Avatar } from "./ui.tsx";
import { WorkflowChip } from "./WorkflowChip.tsx";

/** A task state as a word with a coloured dot; colour never stands alone. */
export function TaskState({ state }: { state: Task["state"] }) {
  const s = statusOf(state);
  return (
    <span className={`task-state ${state} tone-${s.tone}`}>
      <span className="dot" aria-hidden="true" />
      {s.label}
    </span>
  );
}

/** `team:dev` after the agent name when the task was sent to a team (ADR 0096). */
export function TeamChip({
  task,
  teams,
}: {
  task: Pick<Task, "team">;
  teams: TeamView[];
}) {
  if (!task.team) return null;
  return (
    <span
      className="badge team-chip"
      title={`Sent to ${targetName(`team:${task.team}`, teams)}`}
    >
      team:{task.team}
    </span>
  );
}

/** Longer summaries fold to their start; a subagent's report can run long. */
const FOLD = 200;

function What({ text }: { text: string }) {
  if (text.length <= FOLD) return <span className="what">{text}</span>;
  return (
    <details className="what">
      <summary>{text.slice(0, FOLD).replace(/\s+/g, " ")}…</summary>
      <p>{text}</p>
    </details>
  );
}

/**
 * The task's live tree (ADR 0070): each run in its thread, the subagents
 * that run started, and the tasks it handed to other agents.
 */
export function TaskTree({
  detail,
  teams,
  onTask,
}: {
  detail: TaskDetail;
  teams: TeamView[];
  onTask: (id: string) => void;
}) {
  const runs = runsOf(detail.events);
  if (runs.length === 0 && detail.children.length === 0) {
    const over = ["completed", "failed", "canceled"].includes(
      detail.task.state,
    );
    return (
      <p className="muted">
        {over
          ? "No run was recorded for this task."
          : "No run yet: the task waits in the queue."}
      </p>
    );
  }
  return (
    <ul className="task-tree" aria-label="Runs">
      {runs.map((run, i) => (
        <li key={run.messageId} className={`run ${run.status}`}>
          <div className="run-row">
            <Avatar id={run.agent} />
            <span className="who">{run.agent}</span>
            <AgentOrigin id={run.agent} />
            <span className="muted">run {i + 1}</span>
            <span
              className={`run-status ${run.status} tone-${statusOf(run.status).tone}`}
            >
              {statusOf(run.status).label}
            </span>
          </div>
          {run.error && <p className="run-error">{run.error}</p>}
          {run.subagents.length > 0 && (
            <ul aria-label={`Subagents of run ${i + 1}`}>
              {run.subagents.map((s) => (
                <li key={s.key} className={`subagent-row ${s.status}`}>
                  <span className="who">{s.type}</span>
                  <span
                    className={`run-status ${s.status} tone-${statusOf(s.status).tone}`}
                  >
                    {statusOf(s.status).label}
                  </span>
                  {(s.summary ?? s.description) && (
                    <What text={(s.summary ?? s.description) as string} />
                  )}
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
      {detail.children.map((child) => (
        <li key={child.id} className="child-task">
          <button
            type="button"
            className="linkish"
            onClick={() => onTask(child.id)}
          >
            Task for {child.agent}
          </button>
          <AgentOrigin id={child.agent} />
          <TeamChip task={child} teams={teams} />
          {child.workflow && (
            <WorkflowChip
              workflow={child.workflow}
              step={child.step}
              task={child.id}
            />
          )}
          <TaskState state={child.state} />
          <span className="muted">{money(child.costUsd)}</span>
        </li>
      ))}
    </ul>
  );
}
