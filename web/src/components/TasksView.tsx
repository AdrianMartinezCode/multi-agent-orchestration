import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api.ts";
import { money, questionOf, type TaskDetail, withEvents } from "../tasks.ts";
import { pickTarget, recipientOptions } from "../teams.ts";
import type { AgentCard, Task, TaskEvent, TeamView } from "../wire.ts";
import { Composer } from "./Composer.tsx";
import { Markdown } from "./Markdown.tsx";
import { RecipientSelect } from "./RecipientSelect.tsx";
import { TaskState, TaskTree, TeamChip } from "./TaskTree.tsx";

/** How often the list refreshes while the view is open. */
const LIST_POLL_MS = 3000;

const FINAL = new Set(["completed", "failed", "canceled"]);

type Props = {
  agents: AgentCard[];
  teams: TeamView[];
  /** The task in the address (`/tasks/:id`). */
  selected: string | null;
  onSelect: (id: string | null) => void;
  onThread: (thread: string) => void;
  onError: (e: unknown) => void;
};

/** One task: what was asked, its live tree, its question or result (ADR 0070). */
function TaskPanel({
  id,
  teams,
  onTask,
  onThread,
  onError,
  onChanged,
}: {
  id: string;
  teams: TeamView[];
  onChanged: () => void;
  onTask: (id: string) => void;
  onThread: (thread: string) => void;
  onError: (e: unknown) => void;
}) {
  const [detail, setDetail] = useState<TaskDetail | null>(null);
  const refresh = useCallback(
    () =>
      api.task(id).then((d) => {
        setDetail(d);
        onChanged();
      }, onError),
    [id, onError, onChanged],
  );

  useEffect(() => {
    setDetail(null);
    void refresh();
  }, [refresh]);

  // Live: the task's own SSE stream, opened once per task from the last
  // event loaded; the browser resumes it with Last-Event-ID.
  const after = useRef(0);
  after.current = detail?.events.at(-1)?.seq ?? 0;
  const reload = useRef(refresh);
  reload.current = refresh;
  const loaded = detail !== null;
  useEffect(() => {
    if (!loaded) return;
    const source = new EventSource(
      `/api/tasks/${encodeURIComponent(id)}/stream?after=${after.current}`,
    );
    source.addEventListener("task_event", (m) => {
      const e = JSON.parse((m as MessageEvent<string>).data) as TaskEvent;
      setDetail((d) => (d ? withEvents(d, [e]) : d));
      // Children and cost live on other rows: reload them on milestones.
      if (e.type === "task.state" || e.type === "run.done") {
        void reload.current();
      }
    });
    return () => source.close();
  }, [id, loaded]);

  if (!detail) return <p className="muted">Loading…</p>;
  const { task } = detail;
  const question = questionOf(detail.events);
  const final = FINAL.has(task.state);
  return (
    <section className="task-panel" aria-label={`Task ${task.id}`}>
      <header className="task-head">
        <h2>Task for {task.agent}</h2>
        <TeamChip task={task} teams={teams} />
        <TaskState state={task.state} />
        <span className="muted">
          from {task.requestedBy} · {money(task.costUsd)}
          {task.budgetUsd !== undefined && ` of ${money(task.budgetUsd)}`}
        </span>
        <span className="spacer" />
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
            onClick={() => api.cancelTask(task.id).then(refresh, onError)}
          >
            Cancel task
          </button>
        )}
      </header>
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
              label="answer"
              placeholder="Answer, then Enter"
              onSend={(text) =>
                api.replyTask(task.id, text).then(refresh, (e) => {
                  onError(e);
                  throw e;
                })
              }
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

/** Tasks: the list, a form to hand one to an agent, and the selected task. */
export function TasksView({
  agents,
  teams,
  selected,
  onSelect: setSelected,
  onThread,
  onError,
}: Props) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [agent, setAgent] = useState("");

  const load = useCallback(
    () => api.tasks().then(setTasks, onError),
    [onError],
  );
  useEffect(() => {
    void load();
    const timer = setInterval(load, LIST_POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  const options = recipientOptions(agents, teams);
  const target = pickTarget(agent, undefined, options);
  return (
    <div className="tasks-view">
      <aside className="task-list" aria-label="Tasks">
        <form className="new-task" onSubmit={(e) => e.preventDefault()}>
          <RecipientSelect
            label="New task for"
            options={options}
            value={target}
            onChange={setAgent}
          />
          <Composer
            label="task"
            placeholder="What should it do? Enter to send"
            onSend={async (text) => {
              try {
                const task = await api.createTask(target, text);
                setSelected(task.id);
                await load();
              } catch (e) {
                onError(e);
                throw e;
              }
            }}
          />
        </form>
        {tasks.length === 0 && <p className="muted">No tasks yet.</p>}
        {tasks.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`task-item${t.id === selected ? " selected" : ""}`}
            aria-pressed={t.id === selected}
            onClick={() => setSelected(t.id)}
          >
            <span className="task-item-head">
              <strong>{t.agent}</strong>
              <TeamChip task={t} teams={teams} />
              <TaskState state={t.state} />
            </span>
            <span className="input" title={t.input}>
              {t.input}
            </span>
            <span className="muted">
              {t.requestedBy}
              {t.parentTaskId && " · subtask"} · {money(t.costUsd)}
            </span>
          </button>
        ))}
      </aside>
      <main className="task-main">
        {selected ? (
          <TaskPanel
            key={selected}
            id={selected}
            teams={teams}
            onTask={setSelected}
            onChanged={load}
            onThread={onThread}
            onError={onError}
          />
        ) : (
          <p className="muted">
            Pick a task to watch it live, or hand an agent a new one.
          </p>
        )}
      </main>
    </div>
  );
}
