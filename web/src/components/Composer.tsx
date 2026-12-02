import { type KeyboardEvent, useLayoutEffect, useRef, useState } from "react";

type Props = {
  /** Resolves when sent; the text is cleared then. A rejection keeps the text. */
  onSend: (text: string) => Promise<void>;
  placeholder?: string;
  label?: string;
};

const MAX_HEIGHT_PX = 160;

/** Enter sends, Shift+Enter adds a line; Enter while an IME is composing does nothing. */
export function Composer({ onSend, placeholder, label = "message" }: Props) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);

  // Grow with the text up to a few lines, then scroll.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT_PX)}px`;
  });

  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      await onSend(text);
      setText("");
    } catch {
      // The caller shows the error; keep the text so it can be sent again.
    } finally {
      setBusy(false);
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
        disabled={busy || !text.trim()}
        onClick={send}
      >
        Send
      </button>
    </div>
  );
}
