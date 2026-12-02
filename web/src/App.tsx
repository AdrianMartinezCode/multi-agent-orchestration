import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { api } from "./api.ts";
import { mainChat, type Pair } from "./chat.ts";
import { AgentBoard } from "./components/AgentBoard.tsx";
import { AgentDetails } from "./components/AgentDetails.tsx";
import { ConversationPanel } from "./components/ConversationPanel.tsx";
import { DatabaseTab } from "./components/DatabaseTab.tsx";
import { NeedsYou } from "./components/NeedsYou.tsx";
import { PostForm } from "./components/PostForm.tsx";
import { ThreadList } from "./components/ThreadList.tsx";
import { Transcript } from "./components/Transcript.tsx";
import { useLiveEvents } from "./events.ts";
import {
  initialState,
  liveInThread,
  liveUse,
  reducer,
  refreshesAgents,
  shownState,
} from "./model.ts";
import type { LiveEvent, ThreadSummary } from "./wire.ts";

const CONNECTION_TEXT = {
  connecting: "connecting…",
  live: "live",
  down: "reconnecting…",
};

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
  const [pair, setPair] = useState<Pair | null>(null);
  const [details, setDetails] = useState<string | null>(null);
  const [tab, setTab] = useState<"agents" | "database">("agents");
  const closeDetails = useCallback(() => setDetails(null), []);
  // Bumped when messages arrive: the thread list, graph and open conversation refetch.
  const [version, setVersion] = useState(0);
  const showError = useCallback((e: unknown) => {
    setError(e instanceof Error ? e.message : String(e));
  }, []);

  const reload = useCallback(async () => {
    const [agents, rows, approvals, questions, list] = await Promise.all([
      api.agents(),
      api.log(),
      api.approvals(),
      api.questions(),
      api.threads(),
    ]);
    dispatch({ type: "loaded", agents, rows, approvals, questions });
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
    if (thread !== state.selected) setPair(null);
    dispatch({ type: "select", thread });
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

  const states = Object.fromEntries(
    state.agents.map((a) => [a.id, a.error ? "error" : shownState(state, a)]),
  );

  return (
    <div className="app">
      <header>
        <h1>agents</h1>
        <nav className="tabs" aria-label="Views">
          {(["agents", "database"] as const).map((t) => (
            <button
              key={t}
              type="button"
              className={`tab${tab === t ? " selected" : ""}`}
              aria-pressed={tab === t}
              onClick={() => setTab(t)}
            >
              {t === "agents" ? "Agents" : "Database"}
            </button>
          ))}
        </nav>
        <span className={`conn ${conn}`}>{CONNECTION_TEXT[conn]}</span>
      </header>
      {tab === "database" ? (
        <DatabaseTab onError={showError} />
      ) : (
        <>
          <aside className="side">
            <NeedsYou
              state={state}
              onDecide={decide}
              onAnswer={answer}
              onSelect={select}
            />
            <AgentBoard state={state} onDetails={setDetails} />
            <ThreadList
              threads={threads}
              selected={state.selected}
              onSelect={select}
            />
          </aside>
          <main>
            <section className="chat">
              <Transcript
                state={state}
                items={mainChat(state)}
                onOpen={setPair}
                onAnswer={answer}
              />
              <PostForm
                state={state}
                error={error}
                onPost={post}
                onError={showError}
                {...(busy && { onStop: stop })}
              />
            </section>
            <ConversationPanel
              thread={state.selected}
              version={version}
              states={states}
              selected={pair}
              onSelect={setPair}
              onDetails={setDetails}
              onError={showError}
              live={state.selected ? liveInThread(state, state.selected) : []}
            />
          </main>
        </>
      )}
      {details !== null && (
        <AgentDetails
          id={details}
          version={version}
          live={liveUse(state, details)}
          onClose={closeDetails}
        />
      )}
    </div>
  );
}
