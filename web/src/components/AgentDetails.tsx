import { openTaskSpend } from "../budget.ts";
import { useAgent, useTasks } from "../hooks/data.ts";
import type { LiveUse } from "../model.ts";
import { pluginState, usePlugin } from "../plugins.ts";
import type { AgentCard, Approval, Question, TeamView } from "../wire.ts";
import { AgentActivity } from "./AgentActivity.tsx";
import { handsTo as handsToText } from "./AgentCardView.tsx";
import { AgentDefinition } from "./AgentDefinition.tsx";
import { AgentMemory } from "./AgentMemory.tsx";
import { AgentSections } from "./AgentSections.tsx";
import { Drawer } from "./Drawer.tsx";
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
  onClose: () => void;
};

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
  return (
    <Drawer
      title={card?.name ?? id}
      label={`Agent ${id}`}
      onClose={onClose}
      before={<Avatar id={id} />}
      after={<OriginChip plugin={card?.plugin} />}
    >
      <div className="details">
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
        {error && <p className="error">{error}</p>}
        {!details ? (
          !error && <p className="hint">Loading…</p>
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

            {details.memory && (
              <AgentMemory memory={details.memory} agent={id} />
            )}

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

            <AgentActivity details={details} running={running} />
          </>
        )}
      </div>
    </Drawer>
  );
}
