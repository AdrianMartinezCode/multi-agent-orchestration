import { useEffect, useRef, useState } from "react";
import type { LiveEvent } from "./wire.ts";

export const EVENT_TYPES = [
  "message_queued",
  "turn_started",
  "model_call",
  "tool_result",
  "turn_finished",
  "approval_requested",
  "approval_decided",
] as const;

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
      source.addEventListener(type, (m) =>
        handlers.current.onEvent(JSON.parse((m as MessageEvent).data)),
      );
    }
    return () => source.close();
  }, []);
  return conn;
}
