import { useEffect, useRef, useSyncExternalStore } from "react";
import type { LiveEvent } from "./wire.ts";

/**
 * Every live event type, as an object so TypeScript fails when the server adds
 * a type the page does not subscribe to (EventSource only delivers named
 * events someone listens for).
 */
const SUBSCRIBED: Record<LiveEvent["type"], true> = {
  message_queued: true,
  turn_started: true,
  model_call: true,
  tool_result: true,
  turn_finished: true,
  turn_metrics: true,
  approval_requested: true,
  approval_decided: true,
  question_asked: true,
  question_answered: true,
  question_proposed: true,
  thread_cancelled: true,
  plugins_changed: true,
  workflow_run_changed: true,
  channel_message_posted: true,
};

export const EVENT_TYPES = Object.keys(SUBSCRIBED) as LiveEvent["type"][];

export type Connection = "connecting" | "live" | "down";

// Every stream the page wants, open or not: it is "live" only when all are.
const streams = new Map<symbol, Connection>();
const watchers = new Set<() => void>();
const report = (stream: symbol, status: Connection | null) => {
  if (status === null) streams.delete(stream);
  else streams.set(stream, status);
  for (const watcher of watchers) watcher();
};
const watch = (watcher: () => void) => {
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
  };
};
const pageConnection = (): Connection => {
  const all = [...streams.values()];
  if (all.includes("down")) return "down";
  return all.length > 0 && all.every((s) => s === "live")
    ? "live"
    : "connecting";
};

/**
 * An SSE stream that is open only while the page is shown (ADR 0196). `url` is
 * read at each opening. `listen` sets up each new source; `returned` says the
 * page was hidden before it, so something may be missing. It may return what to
 * run on every open. Returns the function that closes the stream for good.
 */
export function openStream(
  url: () => string,
  listen: (source: EventSource, returned: boolean) => (() => void) | undefined,
): () => void {
  const key = Symbol();
  let source: EventSource | undefined;
  let returned = false;
  const sync = () => {
    if (document.hidden) {
      source?.close();
      source = undefined;
      returned = true;
      report(key, "connecting");
    } else if (!source) {
      report(key, "connecting");
      source = new EventSource(url());
      const onOpen = listen(source, returned);
      source.onopen = () => {
        report(key, "live");
        onOpen?.();
      };
      source.onerror = () => report(key, "down");
    }
  };
  sync();
  document.addEventListener("visibilitychange", sync);
  return () => {
    document.removeEventListener("visibilitychange", sync);
    source?.close();
    report(key, null);
  };
}

/**
 * Subscribes to `/api/events` (SSE). EventSource reconnects by itself; after a
 * reconnect, or a return to a hidden page, events may be missing, so
 * `onReconnect` reloads history (ADR 0017). The result is the status of all
 * the page's streams.
 */
export function useLiveEvents(
  onEvent: (e: LiveEvent) => void,
  onReconnect: () => void,
): Connection {
  const latest = useRef({ onEvent, onReconnect });
  latest.current = { onEvent, onReconnect };
  useEffect(
    () =>
      openStream(
        () => "/api/events",
        (source, returned) => {
          for (const type of EVENT_TYPES) {
            source.addEventListener(type, (m) => {
              let event: LiveEvent;
              try {
                event = JSON.parse((m as MessageEvent).data);
              } catch {
                return; // a malformed frame must not stop the stream
              }
              latest.current.onEvent(event);
            });
          }
          let missed = returned;
          return () => {
            if (missed) latest.current.onReconnect();
            missed = true;
          };
        },
      ),
    [],
  );
  return useSyncExternalStore(watch, pageConnection);
}
