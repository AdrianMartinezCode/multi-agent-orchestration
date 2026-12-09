import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { api } from "./api.ts";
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
import { TopBar, type View } from "./components/TopBar.tsx";
import { Transcript } from "./components/Transcript.tsx";
import type { Shown } from "./components/ui.tsx";
import { useLiveEvents } from "./events.ts";
import {
  initialState,
  liveInThread,
  liveUse,
  reducer,
  refreshesAgents,
  shownState,
} from "./model.ts";
import { participants } from "./thread.ts";
import type { LiveEvent, ThreadSummary } from "./wire.ts";

/** Calls `fn` once, 150 ms after the last call. */
function useDebounced(fn: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef(fn);
  latest.current = fn;
  return useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => latest.current(), 150);
  }, []);
}

export function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [error, setError] = useState("");
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [side, setSide] = useState<Side>(null);
  const [details, setDetails] = useState<string | null>(null);
  const [view, setView] = useState<View>("threads");
  const [needsOpen, setNeedsOpen] = useState(false);
  // Below 1100 px the flow panel is a drawer (ADR 0060).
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
  const closeDetails = useCallback(() => setDetails(null), []);
  const closeNeeds = useCallback(() => setNeedsOpen(false), []);
  // Bumped when messages arrive: the thread list, graph and open conversation refetch.
  const [version, setVersion] = useState(0);
  const showError = useCallback((e: unknown) => {
    setError(e instanceof Error ? e.message : String(e));
  }, []);

  const reload = useCallback(async () => {
    const [agents, teams, rows, approvals, questions, list] = await Promise.all(
      [
        api.agents(),
        api.teams(),
        api.log(),
        api.approvals(),
        api.questions(),
        api.threads(),
      ],
    );
    dispatch({ type: "loaded", agents, teams, rows, approvals, questions });
    setThreads(list);
    setVersion((v) => v + 1);
  }, []);

  // Live events change queued counts and pending approvals: refetch the cards.
  const refreshAgentsSoon = useDebounced(() => {
    api.agents().then(
      (agents) => dispatch({ type: "agents", agents }),
      () => {},
    );
  });
  const refreshThreadsSoon = useDebounced(() => {
    setVersion((v) => v + 1);
    api.threads().then(setThreads, () => {});
  });

  const onEvent = useCallback(
    (event: LiveEvent) => {
      dispatch({ type: "event", event });
      if (refreshesAgents(event)) refreshAgentsSoon();
      // A turn's subagents and steps are stored when it finishes, often with no message sent.
      if (
        event.type === "message_queued" ||
        event.type === "turn_finished" ||
        event.type === "thread_cancelled"
      ) {
        refreshThreadsSoon();
      }
    },
    [refreshAgentsSoon, refreshThreadsSoon],
  );
  const conn = useLiveEvents(onEvent, () => {
    reload().catch(showError);
  });

  useEffect(() => {
    reload().catch(showError);
  }, [reload, showError]);

  const select = (thread: string | null) => {
    if (thread !== state.selected) setSide(null);
    dispatch({ type: "select", thread });
    setView("threads");
  };

  const decide = async (id: string, approve: boolean, reason?: string) => {
    setError("");
    try {
      await api.decide(id, approve, reason);
      dispatch({ type: "decided", id });
    } catch (e) {
      showError(e);
      reload().catch(showError); // decided elsewhere (CLI): show the current list
    }
  };

  const answer = async (
    id: string,
    a: { choices?: string[]; text?: string },
  ) => {
    setError("");
    try {
      await api.answer(id, a);
      dispatch({ type: "answered", id });
    } catch (e) {
      showError(e);
      reload().catch(showError); // answered elsewhere (CLI): show the current list
    }
  };

  // Work the Stop button would cancel: queued or running messages (ADR 0058).
  const busy =
    state.selected !== null &&
    ((threads.find((t) => t.id === state.selected)?.active ?? 0) > 0 ||
      Object.values(state.thinking).some((m) => m.thread === state.selected));
  const stop = async () => {
    if (state.selected === null) return;
    setError("");
    try {
      await api.cancelThread(state.selected);
      setThreads(await api.threads());
    } catch (e) {
      showError(e);
    }
  };

  const post = async (to: string, body: string) => {
    setError("");
    const sent = await api.post({
      to,
      body,
      ...(state.selected !== null && { thread: state.selected }),
    });
    select(sent.thread);
  };

  const states: Record<string, Shown> = Object.fromEntries(
    state.agents.map((a) => [a.id, a.error ? "broken" : shownState(state, a)]),
  );
  const openSide = (next: Side) => {
    setSide(next);
    if (next !== null) setFlowOpen(true);
  };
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
          setDetails(id);
        }}
      />
    </>
  );
  const summary = threads.find((t) => t.id === state.selected);
  const waiting = state.questions.length + state.approvals.length;

  return (
    <div className={`app view-${view}${flowOpen ? " flow-open" : ""}`}>
      <TopBar
        view={view}
        onView={setView}
        waiting={waiting}
        onNeedsYou={() => setNeedsOpen(true)}
        conn={conn}
      />
      {view === "database" ? (
        <DatabaseTab onError={showError} />
      ) : view === "tasks" ? (
        <TasksView
          agents={state.agents}
          teams={state.teams}
          onThread={select}
          onError={showError}
        />
      ) : view === "agents" ? (
        <AgentBoard
          state={state}
          threads={threads}
          onDetails={setDetails}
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
              agents={state.selected ? participants(state, state.selected) : []}
              railOpen={railOpen}
              onRail={() => setRailOpen(true)}
              flowOpen={flowOpen}
              onFlow={() => setFlowOpen((o) => !o)}
              onMetrics={() =>
                openSide(side?.kind === "metrics" ? null : { kind: "metrics" })
              }
              {...(busy && { onStop: stop })}
            />
            <Transcript
              state={state}
              items={mainChat(state)}
              onOpen={(pair) => openSide({ kind: "pair", pair })}
              onAnswer={answer}
              onDecide={decide}
            />
            <PostForm
              key={state.selected ?? "new"}
              state={state}
              error={error}
              onPost={post}
              onError={showError}
            />
          </main>
          <FlowPanel
            thread={state.selected}
            version={version}
            states={states}
            side={side}
            onSide={openSide}
            onDetails={setDetails}
            onError={showError}
            onClose={() => setFlowOpen(false)}
            live={state.selected ? liveInThread(state, state.selected) : []}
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
            onDecide={decide}
            onAnswer={answer}
            onSelect={(t) => {
              select(t);
              setNeedsOpen(false);
            }}
          />
        </Drawer>
      )}
      {details !== null && (
        <AgentDetails
          id={details}
          version={version}
          live={liveUse(state, details)}
          teams={state.teams}
          onClose={closeDetails}
        />
      )}
    </div>
  );
}
