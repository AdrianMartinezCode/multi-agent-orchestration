import { useCallback, useEffect, useMemo, useState } from "react";
import { mainChat } from "./chat.ts";
import { AgentBoard } from "./components/AgentBoard.tsx";
import { AgentDetails } from "./components/AgentDetails.tsx";
import { AgentRoster } from "./components/AgentRoster.tsx";
import { DatabaseTab } from "./components/DatabaseTab.tsx";
import { Drawer } from "./components/Drawer.tsx";
import { FlowPanel, type Side } from "./components/FlowPanel.tsx";
import { NeedsYou } from "./components/NeedsYou.tsx";
import { PostForm } from "./components/PostForm.tsx";
import { TasksView } from "./components/TasksView.tsx";
import { ThreadHeader } from "./components/ThreadHeader.tsx";
import { ThreadList } from "./components/ThreadList.tsx";
import { TopBar } from "./components/TopBar.tsx";
import { Transcript } from "./components/Transcript.tsx";
import type { Shown } from "./components/ui.tsx";
import { useActions } from "./hooks/useActions.ts";
import { RefreshContext } from "./hooks/useFetched.ts";
import { useRoute } from "./hooks/useRoute.ts";
import { useWorld } from "./hooks/useWorld.ts";
import { agentState, liveInThread, liveUse, needsYou } from "./model.ts";
import { foldRetries } from "./retries.ts";
import { participants } from "./thread.ts";
import { timelineLanes } from "./timeline.ts";

/** The page: loads the world, reads the address, lays the views out (ADR 0112). */
export function App() {
  const world = useWorld();
  const { state, dispatch, threads, refresh, conn, error, showError } = world;
  const [route, navigate] = useRoute();
  const view = route.view;
  const [side, setSide] = useState<Side>(null);
  const [needsOpen, setNeedsOpen] = useState(false);
  // Below 1100 px the details panel is a drawer (ADR 0060).
  const [flowOpen, setFlowOpen] = useState(false);
  // Below 700 px the rail is a drawer from the left (ADR 0107).
  const [railOpen, setRailOpen] = useState(false);
  const closeRail = useCallback(() => setRailOpen(false), []);
  useEffect(() => {
    const wide = window.matchMedia?.("(min-width: 700px)");
    if (!wide) return;
    const onChange = () => wide.matches && setRailOpen(false);
    wide.addEventListener("change", onChange);
    return () => wide.removeEventListener("change", onChange);
  }, []);
  const closeNeeds = useCallback(() => setNeedsOpen(false), []);

  const select = useCallback(
    (thread: string | null) => {
      if (thread !== state.selected) setSide(null);
      dispatch({ type: "select", thread });
      navigate({ view: "threads", id: thread });
    },
    [state.selected, dispatch, navigate],
  );
  // The address wins on load, Back and reload; a thread the page picks goes into it.
  useEffect(() => {
    if (view !== "threads") return;
    if (route.id !== null && route.id !== state.selected) {
      setSide(null);
      dispatch({ type: "select", thread: route.id });
    } else if (route.id === null && state.selected !== null) {
      navigate({ view: "threads", id: state.selected }, { replace: true });
    }
  }, [view, route.id, state.selected, dispatch, navigate]);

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
  const summary = threads.find((t) => t.id === state.selected);
  const waiting = needsYou(state).count;
  const details = view === "agents" ? route.id : null;
  const card = state.agents.find((a) => a.id === details);

  return (
    <RefreshContext.Provider value={refresh}>
      <div className={`app view-${view}${flowOpen ? " flow-open" : ""}`}>
        <button
          type="button"
          className="skip"
          onClick={() => {
            const main = document.querySelector("main");
            main?.setAttribute("tabindex", "-1");
            main?.focus();
          }}
        >
          Skip to content
        </button>
        <TopBar
          view={view}
          onView={(v) => navigate({ view: v, id: null })}
          waiting={waiting}
          onNeedsYou={() => setNeedsOpen(true)}
          conn={conn}
        />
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
          <>
            <aside className="rail" aria-label="Threads and agents">
              {!railOpen && rail}
            </aside>
            <main className="thread" aria-label="Thread">
              <ThreadHeader
                thread={state.selected}
                {...(summary && { title: summary.title })}
                agents={
                  state.selected ? participants(state, state.selected) : []
                }
                railOpen={railOpen}
                onRail={() => setRailOpen(true)}
                flowOpen={flowOpen}
                onFlow={() => setFlowOpen((o) => !o)}
                {...(actions.busy && { onStop: actions.stop })}
              />
              <Transcript
                state={state}
                items={chat}
                onOpen={(pair) => openSide({ kind: "pair", pair })}
                onAnswer={actions.answer}
                onDecide={actions.decide}
                onRetry={actions.retry}
              />
              <PostForm
                key={`${state.selected ?? "new"}${side?.kind === "pair" ? `/${side.pair.a}/${side.pair.b}` : ""}`}
                state={state}
                error={error}
                pair={side?.kind === "pair" ? side.pair : null}
                onPost={actions.post}
                onError={showError}
              />
            </main>
            <FlowPanel
              thread={state.selected}
              states={states}
              side={side}
              onSide={openSide}
              onDetails={openAgent}
              onError={showError}
              onClose={() => setFlowOpen(false)}
              live={state.selected ? liveInThread(state, state.selected) : []}
              timeline={timeline}
            />
          </>
        )}
        {railOpen && view === "threads" && (
          <Drawer title="Threads and agents" side="left" onClose={closeRail}>
            <div className="rail-drawer">{rail}</div>
          </Drawer>
        )}
        {needsOpen && (
          <Drawer
            title={`Needs you (${waiting})`}
            label="Needs you"
            onClose={closeNeeds}
          >
            <NeedsYou
              state={state}
              onDecide={actions.decide}
              onAnswer={actions.answer}
              onAnswerTask={actions.answerTask}
              onSelect={(t) => {
                select(t);
                setNeedsOpen(false);
              }}
              onOpenTask={(id) => {
                navigate({ view: "tasks", id });
                setNeedsOpen(false);
              }}
            />
          </Drawer>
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
