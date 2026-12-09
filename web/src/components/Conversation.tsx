import type { Pair } from "../chat.ts";
import { useConversation } from "../hooks/data.ts";
import { Bubble } from "./Bubble.tsx";

/** One subconversation of the thread, read-only; the page's one message box writes into it (ADR 0108). */
export function Conversation({
  thread,
  pair,
  onClose,
  onError,
}: {
  thread: string;
  pair: Pair;
  onClose: () => void;
  onError: (e: unknown) => void;
}) {
  const messages = useConversation(thread, pair, onError).data ?? [];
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
