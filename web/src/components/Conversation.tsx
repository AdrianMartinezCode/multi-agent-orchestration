import { useEffect, useState } from "react";
import { api } from "../api.ts";
import type { Pair } from "../chat.ts";
import type { StoredMessage } from "../wire.ts";
import { Bubble } from "./Bubble.tsx";

/** One subconversation of the thread, read-only; the page's one message box writes into it (ADR 0108). */
export function Conversation({
  thread,
  pair,
  version,
  onClose,
  onError,
}: {
  thread: string;
  pair: Pair;
  version: number;
  onClose: () => void;
  onError: (e: unknown) => void;
}) {
  const [messages, setMessages] = useState<StoredMessage[]>([]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: version is the refetch trigger
  useEffect(() => {
    let live = true;
    api.conversation(thread, pair.a, pair.b).then(
      (m) => live && setMessages(m),
      (e) => live && onError(e),
    );
    return () => {
      live = false;
    };
  }, [thread, pair.a, pair.b, version]);
  return (
    <section
      className="side-view conversation"
      aria-label={`${pair.a} and ${pair.b}`}
    >
      <div className="side-head">
        <h3>
          {pair.a} ↔ {pair.b}
        </h3>
        <button type="button" className="btn ghost sm" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="side-scroll">
        {messages.map((m) => (
          <Bubble
            key={m.id}
            from={m.from}
            to={m.to}
            at={m.createdAt}
            body={m.body}
          />
        ))}
      </div>
    </section>
  );
}
