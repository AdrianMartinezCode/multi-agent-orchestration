import { useState } from "react";
import { money } from "../format.ts";
import { taskPlugin } from "../plugins.ts";
import { FILTERS, type Filter, filterCounts, taskTree } from "../task-list.ts";
import type { AgentCard, Task, TeamView } from "../wire.ts";
import { BudgetMeter } from "./BudgetMeter.tsx";
import { InlineCode } from "./InlineCode.tsx";
import { OriginChip } from "./OriginChip.tsx";
import { TaskState, TeamChip } from "./TaskTree.tsx";
import { WorkflowChip } from "./WorkflowChip.tsx";

type Props = {
  tasks: Task[];
  /** To tell a plugin's agent from core's: the chip follows the name. */
  agents?: AgentCard[];
  teams: TeamView[];
  selected: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
};

/** The tasks as a tree with state filters (ADR 0113): Open by default, input-required first. */
export function TaskList({
  tasks,
  agents = [],
  teams,
  selected,
  onSelect,
  onNew,
}: Props) {
  const [filter, setFilter] = useState<Filter>("open");
  const counts = filterCounts(tasks);
  const rows = taskTree(tasks, filter);
  return (
    <>
      <div className="task-filters">
        <fieldset aria-label="Task filters" className="filters">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className="pill"
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
            >
              {f.label} <span className="muted">{counts[f.id]}</span>
            </button>
          ))}
        </fieldset>
        <button type="button" className="btn secondary sm" onClick={onNew}>
          New task
        </button>
      </div>
      {rows.length === 0 && (
        <p className="muted">
          {tasks.length === 0 ? (
            "No tasks yet."
          ) : (
            <>
              No {filter === "all" ? "" : `${filter.replace("-", " ")} `}tasks.{" "}
              <button
                type="button"
                className="linkish"
                onClick={() => setFilter("all")}
              >
                Show all
              </button>
            </>
          )}
        </p>
      )}
      {rows.map(({ task: t, depth }) => (
        <button
          key={t.id}
          type="button"
          className={`task-item depth-${Math.min(depth, 2)}${t.id === selected ? " selected" : ""}`}
          aria-pressed={t.id === selected}
          onClick={() => onSelect(t.id)}
        >
          <span className="task-item-head">
            <strong>{t.agent}</strong>
            <OriginChip plugin={taskPlugin(t, agents, teams)} />
            <TeamChip task={t} teams={teams} />
            {t.workflow && (
              <WorkflowChip workflow={t.workflow} step={t.step} task={t.id} />
            )}
            <TaskState state={t.state} />
          </span>
          <span className="input" title={t.input}>
            <InlineCode text={t.input} />
          </span>
          <span className="muted">
            {t.requestedBy}
            {t.parentTaskId && " · subtask"} · {money(t.costUsd)}
          </span>
          <BudgetMeter spent={t.costUsd} max={t.budgetUsd} />
        </button>
      ))}
    </>
  );
}
