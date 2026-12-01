import { type FormEvent, useState } from "react";
import type { UiState } from "../model.ts";

type Props = {
  state: UiState;
  error: string;
  onPost: (to: string, body: string) => Promise<void>;
  onError: (e: unknown) => void;
};

/** Posts as the human to the selected thread, or to a new one. */
export function PostForm({ state, error, onPost, onError }: Props) {
  const agents = state.agents.filter((a) => !a.error);
  const [to, setTo] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const target = to || agents[0]?.id || "";

  const submit = async (ev?: FormEvent) => {
    ev?.preventDefault();
    if (!body.trim() || !target) return;
    setBusy(true);
    try {
      await onPost(target, body);
      setBody("");
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="post" onSubmit={submit}>
      <label>
        to
        <select value={target} onChange={(e) => setTo(e.target.value)} required>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.id}
            </option>
          ))}
        </select>
      </label>
      <label>
        message
        <textarea
          rows={2}
          required
          placeholder="Write a haiku about message queues"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) submit();
          }}
        />
      </label>
      <button type="submit" disabled={busy}>
        Send
      </button>
      <div className="where">
        <span>
          {state.selected === null
            ? "posting to a new thread"
            : `posting to thread ${state.selected}`}
        </span>
        <span className="error">{error}</span>
      </div>
    </form>
  );
}
