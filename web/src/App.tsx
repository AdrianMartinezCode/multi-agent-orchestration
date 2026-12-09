import { useCallback, useEffect, useMemo, useState } from "react";
import { mainChat } from "./chat.ts";
import { AgentBoard } from "./components/AgentBoard.tsx";
import { AgentDetails } from "./components/AgentDetails.tsx";
import { AgentRoster } from "./components/AgentRoster.tsx";
import { DatabaseTab } from "./components/DatabaseTab.tsx";
import { Drawer } from "./components/Drawer.tsx";
import type { Side } from "./components/FlowPanel.tsx";
import { MobileBar } from "./components/MobileBar.tsx";
import { Nav, SECTIONS, type View } from "./components/Nav.tsx";
import { NeedsDrawer } from "./components/NeedsDrawer.tsx";
import { SkipLink } from "./components/SkipLink.tsx";
import { TasksView } from "./components/TasksView.tsx";
import { ThreadList } from "./components/ThreadList.tsx";
import { ThreadsView } from "./components/ThreadsView.tsx";
import type { Shown } from "./components/ui.tsx";
import { useActions } from "./hooks/useActions.ts";
import { RefreshContext } from "./hooks/useFetched.ts";
import { useLayout } from "./hooks/useLayout.ts";
import { useRoute } from "./hooks/useRoute.ts";
import { useSelection } from "./hooks/useSelection.ts";
import { useWorld } from "./hooks/useWorld.ts";
import { agentState, liveInThread, liveUse, needsYou } from "./model.ts";
import { foldRetries } from "./retries.ts";
import { timelineLanes } from "./timeline.ts";

/** Agent states the nav counts as "busy". */
const BUSY = new Set(["running", "thinking", "working", "retrying"]);

/** The page: loads the world, reads the address, lays the views out (ADR 0112). */
export function App() {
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
  const view = route.view;
  const [side, setSide] = useState<Side>(null);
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
    railOpen,
    setRailOpen,
    closeRail,
  } = useLayout();

  const clearSide = useCallback(() => setSide(null), []);
  const select = useSelection({
    state,
    dispatch,
    route,
    navigate,
    onChange: clearSide,
  });

  const actions = useActions({ ...world, select });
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
  const rail = (
    <>
      <ThreadList
        state={state}
        threads={threads}
        selected={state.selected}
        onSelect={(t) => {
          select(t);
          setRailOpen(false);
        }}
      />
      <AgentRoster
        state={state}
        onDetails={(id) => {
          setRailOpen(false);
          openAgent(id);
        }}
      />
    </>
  );
  const waiting = needsYou(state).count;
  const details = view === "agents" ? route.id : null;
  const card = state.agents.find((a) => a.id === details);
  const counts = {
    threads: threads.length,
    tasksOpen: openTasks,
    agentsBusy: state.agents.filter((a) =>
      BUSY.has(agentState(state, a, undefined)),
    ).length,
  };
  const nav = {
    view,
    onView: (v: View) => navigate({ view: v, id: null }),
    counts,
    waiting,
    onNeedsYou: () => setNeedsOpen(true),
    conn,
    updatedAt,
  };

  return (
    <RefreshContext.Provider value={refresh}>
      <div className={`app view-${view}${flowOpen ? " flow-open" : ""}`}>
        <SkipLink />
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
              onError={showError}
              table={route.id}
              onTable={(id) => navigate({ view: "database", id })}
              onBack={() => navigate({ view: "database", id: null })}
            />
          ) : view === "tasks" ? (
            <TasksView
              agents={state.agents}
              teams={state.teams}
              selected={route.id}
              onSelect={(id) => navigate({ view: "tasks", id })}
              onThread={select}
              onError={showError}
            />
          ) : view === "agents" ? (
            <AgentBoard
              state={state}
              threads={threads}
              onDetails={openAgent}
              onThread={select}
            />
          ) : (
            <ThreadsView
              state={state}
              summary={threads.find((t) => t.id === state.selected)}
              rail={rail}
              railOpen={railOpen}
              onRail={() => setRailOpen(true)}
              flowOpen={flowOpen}
              onFlow={setFlowOpen}
              chat={chat}
              actions={actions}
              error={error}
              onError={showError}
              side={side}
              onSide={openSide}
              onOpenPair={(pair) => openSide({ kind: "pair", pair })}
              onDetails={openAgent}
              states={states}
              live={state.selected ? liveInThread(state, state.selected) : []}
              timeline={timeline}
            />
          )}
        </div>
        {menuOpen && narrow && (
          <Drawer title="Menu" side="left" onClose={closeMenu}>
            <Nav {...nav} className="in-drawer" onPick={closeMenu} />
          </Drawer>
        )}
        {railOpen && view === "threads" && (
          <Drawer title="Threads and agents" side="left" onClose={closeRail}>
            <div className="rail-drawer">{rail}</div>
          </Drawer>
        )}
        {needsOpen && (
          <NeedsDrawer
            state={state}
            count={waiting}
            actions={actions}
            onClose={closeNeeds}
            onThread={select}
            onTask={(id) => navigate({ view: "tasks", id })}
          />
        )}
        {details !== null && (
          <AgentDetails
            id={details}
            live={liveUse(state, details)}
            teams={state.teams}
            {...(card && { card })}
            others={state.agents
              .filter((a) => !a.error && a.id !== details)
              .map((a) => a.id)}
            questions={state.questions.filter((q) => q.agent === details)}
            approvals={state.approvals.filter((a) => a.agent === details)}
            onClose={closeDetails}
          />
        )}
      </div>
    </RefreshContext.Provider>
  );
}
