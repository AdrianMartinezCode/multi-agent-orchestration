import { useState } from "react";
import { openTaskSpend } from "../budget.ts";
import { useAgent, useTasks } from "../hooks/data.ts";
import { topicsNotes } from "../memory-view.ts";
import type { LiveUse } from "../model.ts";
import { pluginState, usePlugin } from "../plugins.ts";
import type { AgentCard, Approval, Question, TeamView } from "../wire.ts";
import { AgentActivity } from "./AgentActivity.tsx";
import { handsTo as handsToText } from "./AgentCardView.tsx";
import { AgentDefinition } from "./AgentDefinition.tsx";
import { AgentMemory } from "./AgentMemory.tsx";
import { AgentSections } from "./AgentSections.tsx";
import { Drawer } from "./Drawer.tsx";
import { AgentEvals } from "./evals/AgentEvals.tsx";
import { Tabs, tabIds } from "./evals/Tabs.tsx";
import { OriginChip } from "./OriginChip.tsx";
import { PluginNotices } from "./PluginBand.tsx";
import { Avatar, Status } from "./ui.tsx";
import { AgentWorkflows } from "./WorkflowChip.tsx";

type Props = {
  id: string;
  /** Running turns' metrics from live events; newer than the fetched `live` (ADR 0053). */
  live?: LiveUse[];
  /** To name the agent's team; the id shows when it is not loaded. */
  teams?: TeamView[];
  /** The agent's card, for who it hands tasks to; `others` are the other loaded agents. */
  card?: AgentCard;
  /** The agent's shown state (a key of status.ts), as its card shows it. */
  status?: string;
  others?: string[];
  /** What waits for the human from this agent: the same state the cards read. */
  questions?: Question[];
  approvals?: Approval[];
  /** The tab the address names (`?tab=`); the drawer keeps its own when this is left out. */
  tab?: string | undefined;
  /** Called with the tab picked, for the page to put it in the address. */
  onTab?: (tab: string) => void;
  onClose: () => void;
};

const AGENT_TABS = ["overview", "activity", "memory", "evals"] as const;
type AgentTab = (typeof AGENT_TABS)[number];

/** A tab named in the address; anything unknown opens Overview. */
export const readAgentTab = (raw: string | undefined): AgentTab =>
  AGENT_TABS.find((t) => t === raw) ?? "overview";

/** Everything about one agent, from `GET /api/agents/:id` (ADR 0045). */
export function AgentDetails({
  id,
  live = [],
  teams = [],
  card,
  status,
  others = [],
  questions = [],
  approvals = [],
  tab,
  onTab,
  onClose,
}: Props) {
  const { data: details, error } = useAgent(id);
  const { data: tasks } = useTasks();
  const openTask = openTaskSpend(Array.isArray(tasks) ? tasks : [], id);
  const handsTo = card ? handsToText(card.handsTasksTo, others) : undefined;
  const def = details?.definition;
  const fm = def && !("error" in def) ? def.frontmatter : undefined;

  // Live events win; after a reload, the server's last known metrics fill in.
  const running: LiveUse[] =
    live.length > 0
      ? live
      : (details?.live ?? []).flatMap((t) =>
          t.metrics
            ? [{ messageId: t.messageId, thread: t.thread, metrics: t.metrics }]
            : [],
        );
  const plugin = usePlugin(card?.plugin ?? "");
  // The tab is in the address when the page gives it; alone, the drawer keeps it.
  const [kept, setKept] = useState<AgentTab>(readAgentTab(tab));
  const current = tab === undefined ? kept : readAgentTab(tab);
  const pick = (next: string) => {
    setKept(readAgentTab(next));
    onTab?.(next);
  };
  const queued = details?.pending.length ?? 0;
  const notes = details?.memory
    ? topicsNotes([
        ...details.memory.role,
        ...details.memory.projects.flatMap((p) => p.topics),
      ])
    : undefined;
  const tabs = (
    <Tabs
      label={`${card?.name ?? id} sections`}
      idBase={`agent-${id}`}
      selected={current}
      onSelect={pick}
      tabs={[
        { id: "overview", label: "Overview" },
        {
          id: "activity",
          label: "Activity",
          count: details ? running.length + queued : undefined,
        },
        { id: "memory", label: "Memory", count: notes },
        { id: "evals", label: "Evals" },
      ]}
    />
  );
  return (
    <Drawer
      title={card?.name ?? id}
      label={`Agent ${id}`}
      onClose={onClose}
      before={<Avatar id={id} />}
      after={<OriginChip plugin={card?.plugin} />}
      tabs={tabs}
      scrollKey={current}
    >
      <div
        className="details"
        role="tabpanel"
        id={tabIds(`agent-${id}`, current).panel}
        aria-labelledby={tabIds(`agent-${id}`, current).tab}
      >
        {current === "overview" && (
          <>
            <p className="origin-line">
              <code className="mono">{id}</code>
              {card?.route && <span>{card.route}</span>}
              {status && <Status state={status} />}
            </p>
            {plugin && pluginState(plugin) !== "loaded" && (
              <PluginNotices plugin={plugin} />
            )}
            {plugin && (
              <section aria-label="From plugin">
                <h3>From plugin</h3>
                <p>
                  <OriginChip plugin={plugin.id} link />
                  {plugin.name && ` · ${plugin.name}`}
                  {plugin.version && ` v${plugin.version}`}
                </p>
                <p className="mono">{plugin.path}</p>
              </section>
            )}
            <AgentWorkflows workflows={card?.workflows} />
          </>
        )}
        {error && current !== "evals" && <p className="error">{error}</p>}
        {current === "evals" ? (
          <AgentEvals target={id} name={card?.name ?? id} />
        ) : !details ? (
          !error && <p className="hint">Loading…</p>
        ) : current === "activity" ? (
          <AgentActivity details={details} running={running} />
        ) : current === "memory" ? (
          details.memory ? (
            <AgentMemory memory={details.memory} agent={id} />
          ) : (
            <p className="hint">No memory for this agent.</p>
          )
        ) : (
          <>
            <AgentSections
              {...(fm?.description && { description: fm.description })}
              reaches={details.rules.reaches}
              {...(handsTo && { handsTo })}
              {...(fm?.maxBudgetUsd !== undefined && {
                maxBudgetUsd: fm.maxBudgetUsd,
              })}
              {...(openTask && { openTask })}
              questions={questions}
              approvals={approvals}
            />

            <details className="raw-definition">
              <summary>Raw definition</summary>
              <AgentDefinition def={details.definition} teams={teams} />

              <section aria-label="Rules">
                <h3>Rules</h3>
                <p className="hint">
                  Facts the gate gets about this agent, read from agent.md on
                  every decision:
                </p>
                <ul className="facts">
                  {details.rules.facts.map((f) => (
                    <li key={f}>
                      <code>{f}</code>
                    </li>
                  ))}
                </ul>
                <p>
                  Rule files:{" "}
                  {details.rules.files.map((f) => `rules/${f}`).join(", ") ||
                    "none listed"}
                </p>
              </section>
            </details>
          </>
        )}
      </div>
    </Drawer>
  );
}
