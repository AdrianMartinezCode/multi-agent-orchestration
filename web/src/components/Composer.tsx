import { type KeyboardEvent, useLayoutEffect, useRef } from "react";
import { useDraft } from "../hooks/useDraft.ts";

type Props = {
  /**
   * Resolves when sent; the sent text is cleared then. A rejection keeps it. A
   * key it resolves to takes what was typed meanwhile (a new thread's own).
   */
  onSend: (text: string) => Promise<unknown>;
  placeholder?: string;
  label?: string;
  /** Keeps the unsent text under this name when the box goes away. */
  draftKey?: string;
  /** Nothing can be sent for now; typing stays. */
  blocked?: boolean;
};

const MAX_HEIGHT_PX = 160;

/** Enter sends, Shift+Enter adds a line; Enter while an IME is composing does nothing. */
export function Composer({
  onSend,
  placeholder,
  label = "message",
  draftKey,
  blocked = false,
}: Props) {
  const { key, text, setText, sending: busy, store } = useDraft(draftKey);
  const box = useRef<HTMLTextAreaElement>(null);

  // Grow with the text up to a few lines, then scroll.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT_PX)}px`;
  });

  const send = async () => {
    if (!text.trim() || busy || blocked) return;
    store.setSending(key, true);
    try {
      const movedTo = await onSend(text);
      // Only what was sent goes: what was typed meanwhile stays.
      const now = store.text(key);
      const rest = now.startsWith(text)
        ? now.slice(text.length).trimStart()
        : now;
      if (typeof movedTo === "string" && rest) {
        store.write(movedTo, rest);
        store.write(key, "");
      } else store.write(key, rest);
    } catch {
      // The caller shows the error; keep the text so it can be sent again.
    } finally {
      store.setSending(key, false);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    send();
  };

  return (
    <div className="composer">
      <textarea
        ref={box}
        rows={1}
        aria-label={label}
        placeholder={placeholder}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <button
        type="button"
        className="btn primary send"
        disabled={busy || blocked || !text.trim()}
        onClick={send}
      >
        Send
      </button>
    </div>
  );
}
