import { useCallback, useEffect, useState } from "react";
import { api } from "../api.ts";
import { pickTarget, recipientOptions } from "../teams.ts";
import type { AgentCard, Task, TeamView } from "../wire.ts";
import { Composer } from "./Composer.tsx";
import { ListDetail } from "./ListDetail.tsx";
import { RecipientSelect } from "./RecipientSelect.tsx";
import { TaskList } from "./TaskList.tsx";
import { TaskPanel } from "./TaskPanel.tsx";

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

/** Tasks: the list as a tree, a form to hand one to an agent, and the selected task. */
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
  const [creating, setCreating] = useState(false);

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
  const list = (
    <aside className="task-list" aria-label="Tasks">
      {(creating || tasks.length === 0) && (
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
                setCreating(false);
                setSelected(task.id);
                await load();
              } catch (e) {
                onError(e);
                throw e;
              }
            }}
          />
        </form>
      )}
      <TaskList
        tasks={tasks}
        teams={teams}
        selected={selected}
        onSelect={setSelected}
        onNew={() => setCreating((c) => !c)}
      />
    </aside>
  );
  return (
    <ListDetail
      className="tasks-view"
      list={list}
      picked={selected !== null}
      back={{ view: "tasks", id: null }}
      backLabel="Tasks"
      onBack={() => setSelected(null)}
      detail={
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
      }
    />
  );
}
