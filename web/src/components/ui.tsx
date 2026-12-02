import { hue } from "../thread.ts";
import type { AgentCard } from "../wire.ts";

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

export type Shown = AgentCard["state"] | "broken";

const WORDS: Record<Shown, string> = {
  idle: "idle",
  thinking: "thinking",
  waiting: "needs you",
  error: "error",
  broken: "broken",
};

/** A status dot plus its word: colour never stands alone. */
export function Status({ state, count }: { state: Shown; count?: number }) {
  return (
    <span className={`status ${state}`}>
      <span className="dot" aria-hidden="true" />
      {WORDS[state]}
      {count !== undefined && count > 1 && ` · ${count}`}
    </span>
  );
}
