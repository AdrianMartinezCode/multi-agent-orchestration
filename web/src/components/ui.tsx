import { statusOf } from "../status.ts";
import { hue } from "../thread.ts";

/** An agent's initial in a coloured circle; decorative, the name is always next to it. */
export function Avatar({ id }: { id: string }) {
  const human = id === "human";
  return (
    <span
      className={`avatar ${human ? "you" : `h${hue(id)}`}`}
      aria-hidden="true"
    >
      {human ? "Y" : (id.replace(/^source:/, "")[0] ?? "?").toUpperCase()}
    </span>
  );
}

/** A display name: "You" for the human. */
export const who = (id: string) => (id === "human" ? "You" : id);

/** An agent's shown state: a key of status.ts, from `agentState`. */
export type Shown = string;

/** A status dot plus its word (from status.ts): colour never stands alone. */
export function Status({ state, count }: { state: Shown; count?: number }) {
  const s = statusOf(state);
  return (
    <span className={`status ${state} tone-${s.tone}`}>
      <span className="dot" aria-hidden="true" />
      {s.label}
      {count !== undefined && count > 1 && ` · ${count}`}
    </span>
  );
}
