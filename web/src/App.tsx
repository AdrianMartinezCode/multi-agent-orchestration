import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { api } from "./api.ts";
import { AgentBoard } from "./components/AgentBoard.tsx";
import { NeedsYou } from "./components/NeedsYou.tsx";
import { PostForm } from "./components/PostForm.tsx";
import { ThreadList } from "./components/ThreadList.tsx";
import { Transcript } from "./components/Transcript.tsx";
import { useLiveEvents } from "./events.ts";
import { initialState, reducer, refreshesAgents } from "./model.ts";
import type { LiveEvent } from "./wire.ts";

const CONNECTION_TEXT = {
  connecting: "connecting…",
  live: "live",
  down: "reconnecting…",
};

export function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [error, setError] = useState("");
  const showError = useCallback((e: unknown) => {
    setError(e instanceof Error ? e.message : String(e));
  }, []);

  const reload = useCallback(async () => {
    const [agents, rows, approvals] = await Promise.all([
      api.agents(),
      api.log(),
      api.approvals(),
    ]);
    dispatch({ type: "loaded", agents, rows, approvals });
  }, []);

  // Live events change queued counts and pending approvals: refetch the cards, debounced.
  const agentsTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const refreshAgentsSoon = useCallback(() => {
    clearTimeout(agentsTimer.current);
    agentsTimer.current = setTimeout(() => {
      api.agents().then(
        (agents) => dispatch({ type: "agents", agents }),
        () => {},
      );
    }, 150);
  }, []);

  const onEvent = useCallback(
    (event: LiveEvent) => {
      dispatch({ type: "event", event });
      if (refreshesAgents(event)) refreshAgentsSoon();
    },
    [refreshAgentsSoon],
  );
  const conn = useLiveEvents(onEvent, () => {
    reload().catch(showError);
  });

  useEffect(() => {
    reload().catch(showError);
  }, [reload, showError]);

  const select = (thread: string | null) =>
    dispatch({ type: "select", thread });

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

  const post = async (to: string, body: string) => {
    setError("");
    const sent = await api.post({
      to,
      body,
      ...(state.selected !== null && { thread: state.selected }),
    });
    select(sent.thread);
  };

  return (
    <div className="app">
      <header>
        <h1>agents</h1>
        <span className={`conn ${conn}`}>{CONNECTION_TEXT[conn]}</span>
      </header>
      <aside>
        <NeedsYou state={state} onDecide={decide} onSelect={select} />
        <AgentBoard state={state} />
        <ThreadList state={state} onSelect={select} />
      </aside>
      <main>
        <Transcript state={state} />
        <PostForm
          state={state}
          error={error}
          onPost={post}
          onError={showError}
        />
      </main>
    </div>
  );
}
