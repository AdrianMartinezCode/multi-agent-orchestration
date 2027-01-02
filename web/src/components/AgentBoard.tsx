import { useContext } from "react";
import { OpenRouteContext } from "../hooks/openRoute.ts";
import type { UiState } from "../model.ts";
import { indexCount, stateWord } from "../plugins.ts";
import { type PluginGroup, pluginGroups, type RosterGroup } from "../teams.ts";
import type { AgentCard, ThreadSummary } from "../wire.ts";
import { Card } from "./AgentCardView.tsx";
import { OriginChip } from "./OriginChip.tsx";
import { PluginHead, PluginNotices, PluginStatus } from "./PluginBand.tsx";
import { RouteLink } from "./RouteLink.tsx";
import { TeamWorkflows } from "./WorkflowChip.tsx";

export { handsTo, takesFrom } from "./AgentCardView.tsx";

type Props = {
  state: UiState;
  threads: ThreadSummary[];
  onDetails: (id: string) => void;
  onThread: (thread: string) => void;
  /** Reads `/api/plugins` again, after it failed. */
  onRetryPlugins?: () => void;
};

const count = (n: number) => `${n} agent${n === 1 ? "" : "s"}`;

/** The agent cards a plugin's band shows, code-off placeholders included: its one count. */
const shownIn = (p: PluginGroup) =>
  p.groups.reduce((sum, g) => sum + g.agents.length, 0);

/** Scroll a team's or plugin's section into view and move focus to its heading. */
function goTo(headingId: string) {
  const heading = document.getElementById(headingId);
  if (!heading) return;
  heading.closest("section")?.scrollIntoView?.({ block: "start" });
  heading.focus({ preventScroll: true });
}

/**
 * The Agents view: every agent as a card, grouped by team like the Threads
 * rail, with a summary that jumps to each team (ADR 0060, 0096). Core's teams
 * come first, as they always did; each outside project plugin follows as a band
 * with its own state and teams (ADR 0154).
 */
export function AgentBoard({
  state,
  threads,
  onDetails,
  onThread,
  onRetryPlugins,
}: Props) {
  const open = useContext(OpenRouteContext);
  const titles = new Map(threads.map((t) => [t.id, t.title]));
  const loaded =
    state.plugins.status === "ready" ? state.plugins.plugins : null;
  const codeOffIds = new Set(loaded?.flatMap((p) => p.codeOff) ?? []);
  const card = (a: AgentCard, lead = false) => (
    <Card
      key={a.id}
      state={state}
      agent={a}
      lead={lead}
      codeOff={codeOffIds.has(a.id)}
      stale={loaded?.find((p) => p.id === a.plugin)?.trust === "stale"}
      titles={titles}
      onDetails={onDetails}
      onThread={onThread}
    />
  );
  if (state.agents.length === 0) {
    return (
      <main className="view agents-view" aria-label="Agents">
        <h2 className="view-title">Agents</h2>
        <div className="empty">
          <h2>No agents yet</h2>
          <p>
            Add a folder under <code>agentbus/agents/</code> to create one.
          </p>
        </div>
      </main>
    );
  }
  const [first, ...plugins] = pluginGroups(state.agents, state.teams, loaded, {
    keepBroken: true,
  });
  const core = first ?? { groups: [] };
  const coreAgents = state.agents.filter((a) => !a.plugin);
  const coreTeams = state.teams.filter((t) => !t.plugin);
  // Without teams the board looks as it always did: one grid, no headings.
  if (coreTeams.length === 0 && plugins.length === 0) {
    return (
      <main className="view agents-view" aria-label="Agents">
        <h2 className="view-title">Agents</h2>
        <div className="agent-grid">{state.agents.map((a) => card(a))}</div>
      </main>
    );
  }
  const nameOf = (id: string) =>
    state.agents.find((a) => a.id === id)?.name ?? id;
  const teamSection = (g: RosterGroup, plugin?: string) => {
    const key = g.team?.id ?? (plugin ? `none-${plugin}` : "none");
    const heading = `agents-team-${key}`;
    const Heading = plugin ? "h4" : "h3";
    return (
      <section key={key} className="team-section" aria-labelledby={heading}>
        <div className="team-head">
          <Heading id={heading} tabIndex={-1}>
            {g.team ? (
              <RouteLink
                to={{ view: "teams", id: g.team.id }}
                onOpen={open}
                title={`Open team ${g.team.name}`}
              >
                {g.team.name}
              </RouteLink>
            ) : (
              "No team"
            )}
          </Heading>
          {g.team && <span className="id">team:{g.team.id}</span>}
          <span className="meta">
            {g.team
              ? `lead: ${nameOf(g.team.lead)} · ${count(g.agents.length)}`
              : `${count(g.agents.length)} · reached only by their own id`}
          </span>
          <TeamWorkflows names={g.team?.workflows} />
          {g.team?.description && (
            <p className="team-desc">{g.team.description}</p>
          )}
        </div>
        <div className="agent-grid">
          {g.agents.map((a) => card(a, g.team?.lead === a.id))}
        </div>
      </section>
    );
  };
  const band = (p: PluginGroup) => {
    const id = p.id as string;
    const heading = `agents-plugin-${id}`;
    return (
      <section key={id} className="plugin-section" aria-labelledby={heading}>
        <PluginHead
          id={id}
          plugin={p.plugin}
          heading={heading}
          shown={shownIn(p)}
        />
        {p.plugin && <PluginNotices plugin={p.plugin} />}
        {p.groups.map((g) => teamSection(g, id))}
      </section>
    );
  };
  const failed = state.plugins.status === "failed" ? state.plugins : null;
  return (
    <main className="view agents-view" aria-label="Agents">
      <h2 className="view-title with-index">Agents</h2>
      {coreTeams.length > 0 && (
        <ul className="team-index" aria-label="Teams">
          <li>{count(coreAgents.length)} ·</li>
          {core.groups.map((g) => {
            const label = g.team?.name ?? "No team";
            return (
              <li key={g.team?.id ?? "none"}>
                <button
                  type="button"
                  className="btn ghost sm"
                  aria-label={`Go to ${label}, ${count(g.agents.length)}`}
                  onClick={() => goTo(`agents-team-${g.team?.id ?? "none"}`)}
                >
                  {label} <span className="muted count">{g.agents.length}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {plugins.length > 0 && (
        <ul className="team-index plugins" aria-label="Plugins">
          <li>From plugins ·</li>
          {plugins.map((p) => {
            const shown = p.plugin
              ? indexCount(p.plugin, shownIn(p))
              : String(shownIn(p));
            const state = p.plugin ? stateWord(p.plugin) : "";
            return (
              <li key={p.id}>
                <button
                  type="button"
                  className="btn ghost sm"
                  // The visible text (the id, the count, then the state) stays whole in the name.
                  aria-label={`${[p.id, shown, state].filter(Boolean).join(" ")}, go to plugin`}
                  onClick={() => goTo(`agents-plugin-${p.id}`)}
                >
                  {/* A span, not a link: a link does not belong inside a button. */}
                  <OriginChip plugin={p.id} />{" "}
                  {shown && <span className="muted count">{shown}</span>}{" "}
                  {p.plugin && <PluginStatus plugin={p.plugin} />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {coreTeams.length === 0
        ? coreAgents.length > 0 && (
            <div className="agent-grid">{coreAgents.map((a) => card(a))}</div>
          )
        : core.groups.map((g) => teamSection(g))}
      {failed && (
        <div className="notice-retry" role="alert">
          <span>Could not load plugin details: {failed.reason}</span>
          {onRetryPlugins && (
            <button
              type="button"
              className="btn secondary sm"
              onClick={onRetryPlugins}
            >
              Try again
            </button>
          )}
        </div>
      )}
      {plugins.map(band)}
    </main>
  );
}
