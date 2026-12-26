import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { api } from "../api.ts";
import { useLiveEvents } from "../events.ts";
import { errorText } from "../format.ts";
import {
  initialState,
  reducer,
  refreshesAgents,
  type Whole,
} from "../model.ts";
import type { LiveEvent, Task, ThreadSummary } from "../wire.ts";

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

/** Tasks that are not finished: the nav's "N open". */
const OPEN = new Set(["submitted", "working", "input-required"]);

/**
 * One `/api/tasks` answer: the list the Tasks view draws, the tasks that wait
 * for input (the Needs you count, ADR 0111) and how many are open (the nav).
 */
const loadTasks = () =>
  api.tasks().then((all) => ({
    all,
    waiting: all.filter((t) => t.state === "input-required"),
    open: all.filter((t) => OPEN.has(t.state)).length,
  }));
type TaskCounts = Awaited<ReturnType<typeof loadTasks>>;

/** Loads what the page shows and keeps it current from live events (ADR 0020). */
export function useWorld() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [error, setError] = useState("");
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  // The shared refresh signal (RefreshContext): bumped when messages arrive, so
  // the graph, open conversation and drawers refetch through their data hooks.
  const [refresh, setRefresh] = useState(0);
  const showError = useCallback((e: unknown) => {
    setError(e instanceof Error ? e.message : String(e));
  }, []);

  // Null until the first answer: the nav shows no count rather than a false 0.
  const [openTasks, setOpenTasks] = useState<number | null>(null);
  const [threadsLoaded, setThreadsLoaded] = useState(false);
  // The Tasks view's list comes from the same answer as the counts, so a
  // message event costs one request.
  const [tasks, setTasks] = useState<Task[]>([]);
  const applyTasks = useCallback((c: TaskCounts) => {
    dispatch({ type: "tasks", tasks: c.waiting });
    setOpenTasks(c.open);
    setTasks(c.all);
  }, []);
  /** Reads the tasks; a failure rejects, for a caller that shows it. */
  const loadAndApplyTasks = useCallback(
    () => loadTasks().then(applyTasks),
    [applyTasks],
  );
  /** Reads the tasks in the background; a failure keeps what is shown. */
  const refreshTasks = useCallback(
    () => loadAndApplyTasks().catch(() => {}),
    [loadAndApplyTasks],
  );

  // Each piece is applied when its own request returns, so a slow one (the
  // log) does not hold back the counts and the thread list.
  const loadPlugins = useCallback(
    () =>
      api.plugins().then(
        ({ plugins }) =>
          dispatch({ type: "plugins", plugins: { status: "ready", plugins } }),
        (e: unknown) =>
          dispatch({
            type: "plugins",
            plugins: {
              status: "failed",
              reason: e instanceof Error ? e.message : String(e),
            },
          }),
      ),
    [],
  );

  const thinking = useRef(state.thinking);
  thinking.current = state.thinking;
  const reload = useCallback(async () => {
    const since = thinking.current;
    await Promise.all([
      api
        .agents()
        .then((agents) => dispatch({ type: "agents", agents, since })),
      api.teams().then((teams) => dispatch({ type: "teams", teams })),
      loadPlugins(),
      Promise.all([api.approvals(), api.questions()]).then(
        ([approvals, questions]) =>
          dispatch({ type: "pending", approvals, questions }),
      ),
      api.log().then((rows) => dispatch({ type: "log", rows })),
      api.threads().then((list) => {
        setThreads(list);
        setThreadsLoaded(true);
      }),
      refreshTasks(),
    ]);
    setRefresh((v) => v + 1);
  }, [refreshTasks, loadPlugins]);

  // Live events change queued counts and pending approvals: refetch the cards.
  const refreshAgentsSoon = useDebounced(() => {
    api.agents().then(
      (agents) => dispatch({ type: "agents", agents }),
      () => {},
    );
  });
  // A plugin added, removed, enabled or trusted from the terminal changes the
  // plugins, the agents and the teams together (ADR 0154).
  const refreshPluginsSoon = useDebounced(() => {
    void loadPlugins();
    api.teams().then(
      (teams) => dispatch({ type: "teams", teams }),
      () => {},
    );
  });
  const refreshThreadsSoon = useDebounced(() => {
    setRefresh((v) => v + 1);
    api.threads().then(setThreads, () => {});
    void refreshTasks();
  });

  const onEvent = useCallback(
    (event: LiveEvent) => {
      dispatch({ type: "event", event });
      if (refreshesAgents(event)) refreshAgentsSoon();
      if (event.type === "plugins_changed") refreshPluginsSoon();
      // A turn's subagents and steps are stored when it finishes, often with no message sent.
      if (
        event.type === "message_queued" ||
        event.type === "turn_finished" ||
        event.type === "thread_cancelled"
      ) {
        refreshThreadsSoon();
      }
    },
    [refreshAgentsSoon, refreshPluginsSoon, refreshThreadsSoon],
  );
  // A cut log holds only part of an old thread: the open one is read by itself,
  // again after a reconnect, which may have missed rows of it.
  const [threadTries, setThreadTries] = useState(0);
  const retryThread = useCallback(() => setThreadTries((n) => n + 1), []);
  const open = state.cut ? state.selected : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: threadTries is a refetch trigger.
  useEffect(() => {
    if (open === null) return;
    let alive = true;
    const say = (whole: Whole) => alive && dispatch({ type: "whole", whole });
    say({ thread: open, status: "loading" });
    api.log(open).then(
      (rows) => {
        if (!alive) return;
        dispatch({ type: "threadRows", thread: open, rows });
        say({ thread: open, status: "ready" });
      },
      (e: unknown) =>
        say({ thread: open, status: "failed", why: errorText(e) }),
    );
    return () => {
      alive = false;
    };
  }, [open, threadTries]);

  const conn = useLiveEvents(onEvent, () => {
    reload().catch(showError);
    retryThread();
  });

  useEffect(() => {
    reload().catch(showError);
  }, [reload, showError]);

  return {
    state,
    dispatch,
    threads,
    threadsLoaded,
    setThreads,
    refresh,
    conn,
    error,
    setError,
    showError,
    reload,
    reloadPlugins: loadPlugins,
    retryThread,
    refreshTasks,
    loadTasks: loadAndApplyTasks,
    tasks,
    openTasks,
  };
}
