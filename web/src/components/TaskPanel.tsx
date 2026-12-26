import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api.ts";
import { openStream } from "../events.ts";
import { errorText } from "../format.ts";
import {
  askedOf,
  money,
  questionOf,
  type TaskDetail,
  withEvents,
} from "../tasks.ts";
import type { TaskEvent, TeamView } from "../wire.ts";
import { BudgetMeter } from "./BudgetMeter.tsx";
import { Composer } from "./Composer.tsx";
import { ReportForm, useReportForm } from "./evals/ReportForm.tsx";
import { Markdown } from "./Markdown.tsx";
import { AgentOrigin } from "./OriginChip.tsx";
import { TaskState, TaskTree, TeamChip } from "./TaskTree.tsx";
import { WorkflowChip } from "./WorkflowChip.tsx";

const FINAL = new Set(["completed", "failed", "canceled"]);

/** One task: what was asked, its live tree, its question or result (ADR 0070). */
export function TaskPanel({
  id,
  teams,
  onTask,
  onThread,
  onStart,
  onError,
  onChanged,
}: {
  id: string;
  teams: TeamView[];
  onChanged: () => void;
  onTask: (id: string) => void;
  onThread: (thread: string) => void;
  /** An action starts: what the last one said goes. */
  onStart?: (() => void) | undefined;
  onError: (e: unknown) => void;
}) {
  const [detail, setDetail] = useState<TaskDetail | null>(null);
  // A task's report has its own draft, whoever it is about.
  const report = useReportForm("", id);
  // A failed read is said in the panel, and the next good one takes it back.
  const [failed, setFailed] = useState<{ id: string; why: string }>();
  const refresh = useCallback(
    () =>
      api.task(id).then(
        (d) => {
          setFailed(undefined);
          setDetail(d);
          onChanged();
        },
        (e: unknown) => setFailed({ id, why: errorText(e) }),
      ),
    [id, onChanged],
  );

  useEffect(() => {
    setFailed(undefined);
    setDetail(null);
    void refresh();
  }, [refresh]);

  // Live: the task's own SSE stream (the shared one carries no task events),
  // opened from the last event loaded; the browser resumes it with
  // Last-Event-ID, and a page that was hidden opens it again and reloads.
  const after = useRef(0);
  after.current = detail?.events.at(-1)?.seq ?? 0;
  const reload = useRef(refresh);
  reload.current = refresh;
  const loaded = detail !== null;
  // The server ends the stream of a finished task, and EventSource would
  // reconnect forever: a final task gets no stream, and one that turns final
  // closes its own.
  const done = detail !== null && FINAL.has(detail.task.state);
  useEffect(() => {
    if (!loaded || done) return;
    return openStream(
      () =>
        `/api/tasks/${encodeURIComponent(id)}/stream?after=${after.current}`,
      (source, returned) => {
        if (returned) void reload.current();
        source.addEventListener("task_event", (m) => {
          let e: TaskEvent;
          try {
            e = JSON.parse((m as MessageEvent<string>).data) as TaskEvent;
          } catch {
            return; // a malformed frame must not stop the stream
          }
          setDetail((d) => (d ? withEvents(d, [e]) : d));
          // Children and cost live on other rows: reload them on milestones.
          if (e.type === "task.state" || e.type === "run.done") {
            void reload.current();
          }
        });
        return undefined;
      },
    );
  }, [id, loaded, done]);

  if (!detail) {
    return failed?.id === id ? (
      <p className="run-error" role="alert">
        This task could not be loaded: {failed.why}
      </p>
    ) : (
      <p className="muted">Loading…</p>
    );
  }
  const { task } = detail;
  const question = questionOf(detail.events);
  const final = FINAL.has(task.state);
  return (
    <section className="task-panel" aria-label={`Task ${task.id}`}>
      <header className="task-head">
        <h2>Task for {task.agent}</h2>
        <AgentOrigin id={task.agent} />
        <TeamChip task={task} teams={teams} />
        {task.workflow && (
          <WorkflowChip
            workflow={task.workflow}
            step={task.step}
            task={task.id}
            link
          />
        )}
        <TaskState state={task.state} />
        <span className="muted">
          from {task.requestedBy}
          {task.budgetUsd === undefined && ` · ${money(task.costUsd)}`}
        </span>
        <BudgetMeter spent={task.costUsd} max={task.budgetUsd} />
        <span className="task-actions">
          <button
            type="button"
            className="btn secondary sm"
            {...report.trigger}
          >
            Report behaviour
          </button>
          <button
            type="button"
            className="btn secondary sm"
            onClick={() => onThread(task.thread)}
          >
            Open thread
          </button>
          {!final && (
            <button
              type="button"
              className="btn secondary sm"
              onClick={() => {
                onStart?.();
                api.cancelTask(task.id).then(refresh, onError);
              }}
            >
              Cancel task
            </button>
          )}
        </span>
      </header>
      {report.open && (
        <ReportForm
          key={task.id}
          target={task.agent}
          targetName={task.agent}
          taskId={task.id}
          takeFocus={report.takeFocus}
          onClose={report.onClose}
        />
      )}
      {failed?.id === id && (
        <p className="run-error" role="status">
          This task could not be refreshed: {failed.why}
        </p>
      )}
      {detail.chain.length > 0 && (
        <p className="muted">
          Part of{" "}
          {detail.chain.map((t, i) => (
            <span key={t.id}>
              {i > 0 && " ← "}
              <button
                type="button"
                className="linkish"
                onClick={() => onTask(t.id)}
              >
                {t.agent}'s task
              </button>
            </span>
          ))}
        </p>
      )}
      <h3>Asked</h3>
      <div className="task-input">
        <Markdown text={task.input} />
      </div>
      {question !== undefined && (
        <div className="task-question" role="status">
          <h3>{task.agent} asks</h3>
          <Markdown text={question} />
          {task.requestedBy === "human" ? (
            <Composer
              draftKey={`task:${task.id}`}
              label="answer"
              placeholder="Answer, then Enter"
              question={askedOf(detail.events)}
              onSend={(text) => {
                onStart?.();
                const asked = askedOf(detail.events);
                return api
                  .replyTask(task.id, text, asked)
                  .then(refresh, (e) => {
                    onError(e);
                    throw e;
                  });
              }}
            />
          ) : (
            <p className="muted">{task.requestedBy} answers this.</p>
          )}
        </div>
      )}
      <h3>Runs</h3>
      <TaskTree detail={detail} teams={teams} onTask={onTask} />
      {task.result !== undefined && (
        <>
          <h3>Result</h3>
          <div className="task-result">
            <Markdown text={task.result} />
          </div>
        </>
      )}
      {task.error !== undefined && (
        <p className="run-error" role="alert">
          {task.error}
        </p>
      )}
    </section>
  );
}
