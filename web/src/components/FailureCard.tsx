import type { ChainStep } from "../failure-chain.ts";
import { usePending } from "../hooks/usePending.ts";

type Props = {
  agent: string;
  /** Attempts the store counted for the message. */
  attempts: number;
  /** The stored last error, shown when the page saw no attempt itself. */
  error: string;
  chain: ChainStep[];
  /** The agent's `model:` (a model, chain or router), when known. */
  model?: string;
  /** Resends the message; absent when it cannot be resent. */
  onRetry?: () => unknown;
};

const LIMIT = "max attempts reached";

/** A message that failed for good: who stopped, each attempt and why, and Retry (ADR 0113). */
export function FailureCard({
  agent,
  attempts,
  error,
  chain,
  model,
  onRetry,
}: Props) {
  const n = Math.max(attempts, chain.length, 1);
  const [busy, run] = usePending();
  return (
    <section className="failure-card" role="status">
      <h3>
        {agent} stopped after {n} {n === 1 ? "attempt" : "attempts"}
      </h3>
      {model && (
        <p className="hint">
          Model: <code>{model}</code>
        </p>
      )}
      {chain.length > 0 ? (
        <ol className="attempts" aria-label="Attempts">
          {chain.map((c) => (
            <li key={c.n} className="attempt failed">
              {c.n} · {c.reason}
            </li>
          ))}
        </ol>
      ) : (
        // The heading already says the attempts ran out.
        error !== LIMIT && <p className="attempt-error">Last error: {error}</p>
      )}
      {onRetry && (
        <button
          type="button"
          className="btn secondary"
          disabled={busy}
          onClick={() => run(onRetry)}
        >
          Retry
        </button>
      )}
    </section>
  );
}
