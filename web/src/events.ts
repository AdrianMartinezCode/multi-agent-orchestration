import { useEffect, useRef, useState } from "react";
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
};

export const EVENT_TYPES = Object.keys(SUBSCRIBED) as LiveEvent["type"][];

export type Connection = "connecting" | "live" | "down";

/**
 * Subscribes to `/api/events` (SSE). EventSource reconnects by itself; after a
 * reconnect events may be missing, so `onReconnect` reloads history (ADR 0017).
 */
export function useLiveEvents(
  onEvent: (e: LiveEvent) => void,
  onReconnect: () => void,
): Connection {
  const [conn, setConn] = useState<Connection>("connecting");
  const handlers = useRef({ onEvent, onReconnect });
  handlers.current = { onEvent, onReconnect };
  useEffect(() => {
    const source = new EventSource("/api/events");
    let opened = false;
    source.onopen = () => {
      setConn("live");
      if (opened) handlers.current.onReconnect();
      opened = true;
    };
    source.onerror = () => setConn("down");
    for (const type of EVENT_TYPES) {
      source.addEventListener(type, (m) => {
        let event: LiveEvent;
        try {
          event = JSON.parse((m as MessageEvent).data);
        } catch {
          return; // a malformed frame must not stop the stream
        }
        handlers.current.onEvent(event);
      });
    }
    return () => source.close();
  }, []);
  return conn;
}
