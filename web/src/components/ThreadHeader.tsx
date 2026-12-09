import { plainTitle } from "../thread.ts";
import { Avatar } from "./ui.tsx";

type Props = {
  thread: string | null;
  title?: string;
  agents: string[];
  /** The rail drawer's state, for the button shown on phones (ADR 0107). */
  railOpen: boolean;
  onRail: () => void;
  /** The flow panel's state, for the button shown on narrow screens. */
  flowOpen: boolean;
  onFlow: () => void;
  onMetrics: () => void;
  /** Shown while the thread has queued or running work (ADR 0058). */
  onStop?: () => void;
};

/** What thread this is, who is in it, and what can be done to it (ADR 0060). */
export function ThreadHeader({
  thread,
  title,
  agents,
  railOpen,
  onRail,
  flowOpen,
  onFlow,
  onMetrics,
  onStop,
}: Props) {
  const railToggle = (
    <button
      type="button"
      className="btn secondary rail-toggle"
      aria-label="Threads and agents"
      aria-haspopup="dialog"
      aria-expanded={railOpen}
      onClick={onRail}
    >
      <span className="burger" aria-hidden="true" />
      Threads
    </button>
  );
  if (thread === null) {
    return (
      <header className="thread-head">
        {railToggle}
        <div className="thread-title">
          <h2>New thread</h2>
          <span className="muted">Your next message starts it.</span>
        </div>
      </header>
    );
  }
  return (
    <header className="thread-head">
      {railToggle}
      <div className="thread-title">
        <h2 title={title}>{title ? plainTitle(title) : thread}</h2>
        <span className="muted">
          <span className="mono">{thread}</span>
          {agents.length > 0 && (
            <ul className="people" aria-label="Agents in this thread">
              {agents.map((a) => (
                <li key={a} className="person">
                  <Avatar id={a} />
                  {a}
                </li>
              ))}
            </ul>
          )}
        </span>
      </div>
      <div className="thread-actions">
        <button
          type="button"
          className="btn secondary flow-toggle"
          aria-expanded={flowOpen}
          onClick={onFlow}
        >
          Flow
        </button>
        <button type="button" className="btn secondary" onClick={onMetrics}>
          Metrics
        </button>
        {onStop && (
          <button
            type="button"
            className="btn danger"
            title="Cancel this thread's queued and running messages"
            onClick={onStop}
          >
            Stop
          </button>
        )}
      </div>
    </header>
  );
}
