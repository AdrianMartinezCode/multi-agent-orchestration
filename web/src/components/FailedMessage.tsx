import { failureChain } from "../failure-chain.ts";
import type { UiState } from "../model.ts";
import { failureText } from "../thread.ts";
import type { StoredMessage } from "../wire.ts";
import { FailureCard } from "./FailureCard.tsx";

/** A stored message that failed: who stopped and why (ADR 0058, 0060, 0110). */
export function FailedMessage({
  m,
  state,
  onRetry,
}: {
  m: StoredMessage;
  state: UiState;
  onRetry?: (m: StoredMessage) => void;
}) {
  if (m.status !== "failed") return null;
  const text = failureText(m.lastError);
  // Your own cancel is not a failure: grey, not red (ADR 0108).
  if (text === "cancelled by you") {
    return (
      <div className="line cancelled" role="status">
        <b>{m.to}</b> stopped: {text}
      </div>
    );
  }
  const model = state.agents.find((a) => a.id === m.to)?.model;
  return (
    <FailureCard
      agent={m.to}
      attempts={m.attempts}
      error={text}
      chain={failureChain(state.rows, m.id)}
      {...(model && { model })}
      {...(onRetry && m.from === "human" && { onRetry: () => onRetry(m) })}
    />
  );
}
