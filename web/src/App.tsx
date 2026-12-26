import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api.ts";
import { mainChat } from "./chat.ts";
import { AgentBoard } from "./components/AgentBoard.tsx";
import { AgentDetails } from "./components/AgentDetails.tsx";
import { DatabaseTab } from "./components/DatabaseTab.tsx";
import { Drawer } from "./components/Drawer.tsx";
import { ErrorNotice } from "./components/ErrorNotice.tsx";
import { EvalsView } from "./components/EvalsView.tsx";
import type { Side } from "./components/FlowPanel.tsx";
import { GateView } from "./components/GateView.tsx";
import { MemoryView } from "./components/MemoryView.tsx";
import { MetricsView } from "./components/MetricsView.tsx";
import { MobileBar } from "./components/MobileBar.tsx";
import { type Counts, Nav, SECTIONS, type View } from "./components/Nav.tsx";
import { NeedsDrawer } from "./components/NeedsDrawer.tsx";
import { PluginsView } from "./components/PluginsView.tsx";
import { SkipLink } from "./components/SkipLink.tsx";
import { TasksView } from "./components/TasksView.tsx";
import { TeamDetails } from "./components/TeamDetails.tsx";
import { ThreadList } from "./components/ThreadList.tsx";
import { ThreadsView } from "./components/ThreadsView.tsx";
import type { Shown } from "./components/ui.tsx";
import { WorkflowsView } from "./components/WorkflowsView.tsx";
import { unseenVerdicts, useSeen } from "./evalsSeen.ts";
import { OpenRouteContext } from "./hooks/openRoute.ts";
import { useActions } from "./hooks/useActions.ts";
import { DraftsContext, draftStore } from "./hooks/useDraft.ts";
import { RefreshContext, useFetched } from "./hooks/useFetched.ts";
import { useLayout } from "./hooks/useLayout.ts";
import { useRoute } from "./hooks/useRoute.ts";
import { useSelection } from "./hooks/useSelection.ts";
import { useWorld } from "./hooks/useWorld.ts";
import { noteCount, readAddress } from "./memory-view.ts";
import { readRange } from "./metrics-view.ts";
import { agentState, liveInThread, liveUse, needsYou } from "./model.ts";
import { PluginsContext, pluginCounts } from "./plugins.ts";
import { foldRetries } from "./retries.ts";
import { timelineLanes } from "./timeline.ts";
import type { PluginView } from "./wire.ts";

/** Before `/api/plugins` answers: no paths to show, one stable value for the context. */
const NO_PLUGINS: PluginView[] = [];

/** Agent states the nav counts as "busy". */
const BUSY = new Set(["running", "thinking", "working", "retrying"]);

/** The page: loads the world, reads the address, lays the views out (ADR 0112). */
export function App() {
  const [drafts] = useState(draftStore);
  const world = useWorld();
  const { state, dispatch, threads, refresh, conn, error, showError } = world;
  // "Updated" is when the page last heard from the server: any change of what it shows.
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: state and threads are the triggers.
  useEffect(() => {
    if (conn === "live") setUpdatedAt(Date.now());
  }, [conn, state, threads]);
  const openTasks = world.openTasks;
  const [route, navigate] = useRoute();
  // A team's drawer opens over the Agents board: that is the view the nav shows.
  const view = route.view === "teams" ? "agents" : route.view;
  const [side, setSide] = useState<Side>(null);
  // The workflow list feeds the nav's count and the Workflows view; Try again
  // bumps the key, and so does the refresh signal, so its run counts stay live
  // (App sits above the RefreshContext provider, so the hook cannot read it).
  const [workflowTries, setWorkflowTries] = useState(0);
  const workflows = useFetched(
    api.workflows,
    `workflows:${workflowTries}:${refresh}`,
  );
  // Memory feeds the nav's count and the Memory view, on the same cadence.
  const [memoryTries, setMemoryTries] = useState(0);
  const memory = useFetched(api.memory, `memory:${memoryTries}:${refresh}`);
  const {
    narrow,
    menuOpen,
    setMenuOpen,
    closeMenu,
    needsOpen,
    setNeedsOpen,
    closeNeeds,
    flowOpen,
    setFlowOpen,
    detailsHidden,
    setDetailsHidden,
  } = useLayout();

  const { setError } = world;
  // Runs on a real change of thread, not on the one picked by itself on load.
  const clearSide = useCallback(() => {
    setSide(null);
    setError("");
  }, [setError]);
  const select = useSelection({
    state,
    dispatch,
    route,
    navigate,
    onChange: clearSide,
    narrow,
  });

  const actions = useActions({ ...world, select });
  // What failed belongs to where it failed: another view, thread or task drops
  // it. The thread picked by itself on load is not a move the human made.
  const at = view === "threads" ? (route.id ?? state.selected) : route.id;
  const was = useRef({ view: route.view, at });
  useEffect(() => {
    const before = was.current;
    was.current = { view: route.view, at };
    if (before.view === route.view) {
      if (before.at === at) return;
      if (before.at === null && route.view === "threads") return;
    }
    setError("");
  }, [route.view, at, setError]);
  const dismissError = () => setError("");
  const openAgent = useCallback(
    (id: string | null) => navigate({ view: "agents", id }),
    [navigate],
  );
  const closeDetails = useCallback(() => openAgent(null), [openAgent]);

  // The Flow rows show each agent's state in this thread, not overall.
  const states: Record<string, Shown> = Object.fromEntries(
    state.agents.map((a) => [
      a.id,
      agentState(state, a, state.selected ?? undefined),
    ]),
  );
  const openSide = (next: Side) => {
    setSide(next);
    if (next !== null) setFlowOpen(true);
  };
  const chat = useMemo(
    () => mainChat({ ...state, rows: foldRetries(state.rows) }),
    [state],
  );
  const timeline = useMemo(
    () =>
      state.selected
        ? timelineLanes(state, state.selected, Date.now())
        : { lanes: [], from: 0, to: 0 },
    [state],
  );
  // The global roster is not in the rail: the Agents view lists every agent
  // (the thread's own People tab comes in step 6).
  const rail = (
    <ThreadList
      state={state}
      threads={threads}
      selected={state.selected}
      onSelect={select}
    />
  );
  const listedPlugins =
    state.plugins.status === "ready" ? state.plugins.plugins : NO_PLUGINS;
  // Verdicts on the human's own reports wait for them too (ADR 0173): the server
  // has no notice, so a closed report they filed counts until they open it.
  const filed = useFetched(
    () => api.evalReports(),
    `eval-reports:${refresh}:${route.view}`,
  );
  const seen = useSeen();
  const verdicts = unseenVerdicts(filed.data?.reports ?? [], seen);
  const waiting = needsYou(state).count + verdicts.length;
  const details = route.view === "agents" ? route.id : null;
  const team =
    route.view === "teams" && route.id !== null
      ? state.teams.find((t) => t.id === route.id)
      : undefined;
  const card = state.agents.find((a) => a.id === details);
  // The nav's "N to label": judged items that wait for the human's label.
  // A light count endpoint feeds it, fetched on load, on the refresh signal and
  // when a label is sent, not when the view changes. While the label queue is
  // open it reports its own count, so the nav never lags the queue's header (a
  // label that waits for its Undo already counts as done). Leaving the queue
  // drops that live count, so the nav shows the server's again: a skip is only
  // local, and a label sent on the way out refetches it.
  const [labelsSent, setLabelsSent] = useState(0);
  const [labelsLive, setLabelsLive] = useState<number | null>(null);
  const toLabel = useFetched(
    () =>
      api
        .evalLabelling({ limit: 1 })
        .then((v) => v.counts.needs_human + v.counts.failed),
    `eval-labels-count:${refresh}:${labelsSent}`,
  );
  const onQueue = route.view === "evals" && route.id === "labels";
  useEffect(() => {
    if (!onQueue) setLabelsLive(null);
  }, [onQueue]);
  // A count appears once its own data has loaded: no false 0 while it loads.
  const counts: Counts = {
    ...(world.threadsLoaded && { threads: threads.length }),
    ...(openTasks !== null && { tasksOpen: openTasks }),
    ...(workflows.data && { workflows: workflows.data.workflows.length }),
    ...(memory.data && { memoryNotes: noteCount(memory.data) }),
    ...(labelsLive !== null
      ? { toLabel: labelsLive }
      : toLabel.data !== null && { toLabel: toLabel.data }),
    ...(state.loaded && { gateAsks: state.approvals.length }),
    ...(state.plugins.status === "ready" && {
      plugins: pluginCounts(state.plugins.plugins),
    }),
    ...(state.agents.length > 0 && {
      agentsBusy: state.agents.filter((a) =>
        BUSY.has(agentState(state, a, undefined)),
      ).length,
    }),
  };
  const nav = {
    view,
    onView: (v: View) => navigate({ view: v, id: null }),
    counts,
    waiting: state.loaded ? waiting : null,
    onNeedsYou: () => setNeedsOpen(true),
    conn,
    updatedAt,
  };

  return (
    <RefreshContext.Provider value={refresh}>
      <PluginsContext.Provider value={listedPlugins}>
        <OpenRouteContext.Provider value={navigate}>
          <DraftsContext.Provider value={drafts}>
            <div
              className={`app view-${view}${flowOpen ? " flow-open" : ""}${detailsHidden ? " details-hidden" : ""}`}
            >
              <SkipLink />
              {!needsOpen && (
                <ErrorNotice error={error} onDismiss={dismissError} />
              )}
              {narrow ? (
                <MobileBar
                  title={SECTIONS.find((s) => s.id === view)?.label ?? ""}
                  waiting={waiting}
                  menuOpen={menuOpen}
                  onMenu={() => setMenuOpen(true)}
                  onNeedsYou={() => setNeedsOpen(true)}
                />
              ) : (
                <Nav {...nav} />
              )}
              <div className="stage">
                {view === "database" ? (
                  <DatabaseTab
                    table={route.id}
                    onTable={(id) => navigate({ view: "database", id })}
                    onBack={() => navigate({ view: "database", id: null })}
                  />
                ) : view === "tasks" ? (
                  <TasksView
                    agents={state.agents}
                    teams={state.teams}
                    tasks={world.tasks}
                    onReload={world.loadTasks}
                    selected={route.id}
                    onSelect={(id) => navigate({ view: "tasks", id })}
                    onThread={select}
                    onStart={dismissError}
                    onError={showError}
                  />
                ) : view === "workflows" ? (
                  <WorkflowsView
                    listing={workflows.data}
                    error={workflows.error}
                    onRetry={() => setWorkflowTries((n) => n + 1)}
                    selected={route.id}
                    onSelect={(name) =>
                      navigate({ view: "workflows", id: name })
                    }
                    onOpen={navigate}
                    narrow={narrow}
                  />
                ) : view === "plugins" ? (
                  <PluginsView
                    load={state.plugins}
                    selected={route.id}
                    onSelect={(id, opts) =>
                      navigate({ view: "plugins", id }, opts)
                    }
                    narrow={narrow}
                    workflows={workflows.data}
                  />
                ) : view === "memory" ? (
                  <MemoryView
                    data={memory.data}
                    error={memory.error}
                    onRetry={() => setMemoryTries((n) => n + 1)}
                    agents={state.agents}
                    address={readAddress(route.query)}
                    onRoute={navigate}
                  />
                ) : view === "gate" ? (
                  <GateView
                    route={route}
                    onRoute={navigate}
                    agents={state.agents.map((a) => a.id)}
                  />
                ) : view === "metrics" ? (
                  <MetricsView
                    scope={route.query?.scope ?? "all"}
                    range={readRange(route.query?.since)}
                    threads={threads}
                    agents={state.agents.map((a) => a.id)}
                  />
                ) : view === "evals" ? (
                  <EvalsView
                    sub={route.id}
                    detail={route.sub ?? null}
                    query={route.query}
                    teams={state.teams}
                    names={Object.fromEntries(
                      state.agents.map((a) => [a.id, a.name ?? a.id]),
                    )}
                    onRoute={navigate}
                    toLabel={counts.toLabel}
                    onWaiting={setLabelsLive}
                    onSent={() => setLabelsSent((n) => n + 1)}
                  />
                ) : view === "agents" ? (
                  <AgentBoard
                    state={state}
                    threads={threads}
                    onDetails={openAgent}
                    onThread={select}
                    onRetryPlugins={() => void world.reloadPlugins()}
                  />
                ) : (
                  <ThreadsView
                    state={state}
                    summary={threads.find((t) => t.id === state.selected)}
                    rail={rail}
                    narrow={narrow}
                    showList={route.id === null}
                    onBack={() => navigate({ view: "threads", id: null })}
                    detailsHidden={detailsHidden}
                    onHideDetails={() => setDetailsHidden(!detailsHidden)}
                    flowOpen={flowOpen}
                    onFlow={setFlowOpen}
                    chat={chat}
                    actions={actions}
                    onError={showError}
                    onRetryThread={world.retryThread}
                    side={side}
                    onSide={openSide}
                    onOpenPair={(pair) => openSide({ kind: "pair", pair })}
                    onDetails={openAgent}
                    states={states}
                    live={
                      state.selected ? liveInThread(state, state.selected) : []
                    }
                    timeline={timeline}
                  />
                )}
              </div>
              {menuOpen && narrow && (
                <Drawer title="Menu" side="left" onClose={closeMenu}>
                  <Nav {...nav} className="in-drawer" onPick={closeMenu} />
                </Drawer>
              )}
              {needsOpen && (
                <NeedsDrawer
                  state={state}
                  count={waiting}
                  actions={actions}
                  error={error}
                  onDismissError={dismissError}
                  onClose={closeNeeds}
                  onThread={select}
                  onTask={(id) => navigate({ view: "tasks", id })}
                  verdicts={verdicts}
                  onReport={(id) =>
                    navigate({
                      view: "evals",
                      id: "reports",
                      query: { report: id },
                    })
                  }
                />
              )}
              {team && (
                <TeamDetails
                  team={team}
                  agents={state.agents}
                  states={states}
                  tab={route.query?.tab}
                  onTab={(tab) =>
                    navigate(
                      {
                        view: "teams",
                        id: team.id,
                        ...(tab !== "overview" && { query: { tab } }),
                      },
                      { replace: true },
                    )
                  }
                  onOpenAgent={openAgent}
                  onClose={() => navigate({ view: "agents", id: null })}
                />
              )}
              {details !== null && (
                <AgentDetails
                  id={details}
                  live={liveUse(state, details)}
                  teams={state.teams}
                  {...(card && { card, status: agentState(state, card) })}
                  others={state.agents
                    .filter((a) => !a.error && a.id !== details)
                    .map((a) => a.id)}
                  questions={state.questions.filter((q) => q.agent === details)}
                  approvals={state.approvals.filter((a) => a.agent === details)}
                  tab={route.query?.tab}
                  onTab={(tab) =>
                    navigate(
                      {
                        view: "agents",
                        id: details,
                        ...(tab !== "overview" && { query: { tab } }),
                      },
                      { replace: true },
                    )
                  }
                  onClose={closeDetails}
                />
              )}
            </div>
          </DraftsContext.Provider>
        </OpenRouteContext.Provider>
      </PluginsContext.Provider>
    </RefreshContext.Provider>
  );
}
