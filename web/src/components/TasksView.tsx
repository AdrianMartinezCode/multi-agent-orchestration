import { useCallback, useEffect, useState } from "react";
import { api } from "../api.ts";
import { money } from "../tasks.ts";
import { pickTarget, recipientOptions } from "../teams.ts";
import type { AgentCard, Task, TeamView } from "../wire.ts";
import { Composer } from "./Composer.tsx";
import { RecipientSelect } from "./RecipientSelect.tsx";
import { TaskPanel } from "./TaskPanel.tsx";
import { TaskState, TeamChip } from "./TaskTree.tsx";

/** How often the list refreshes while the view is open (task events are not on the shared stream). */
const LIST_POLL_MS = 3000;

type Props = {
  agents: AgentCard[];
  teams: TeamView[];
  /** The task in the address (`/tasks/:id`). */
  selected: string | null;
  onSelect: (id: string | null) => void;
  onThread: (thread: string) => void;
  onError: (e: unknown) => void;
};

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
