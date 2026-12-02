import type { UiState } from "../model.ts";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { type Answer, QuestionCard } from "./QuestionCard.tsx";

type Props = {
  state: UiState;
  onDecide: (id: string, approve: boolean, reason?: string) => void;
  onAnswer: (id: string, answer: Answer) => void;
  onSelect: (thread: string) => void;
};

/** Every pending question and approval, oldest first (ADR 0037, 0055), in the Needs you drawer. */
export function NeedsYou({ state, onDecide, onAnswer, onSelect }: Props) {
  const none = state.approvals.length === 0 && state.questions.length === 0;
  return (
    <section className="needs-you" aria-label="Needs you">
      {none && (
        <p className="empty">
          Nothing needs you. Questions from agents and actions waiting for your
          approval show here.
        </p>
      )}
      {state.questions.map((q) => (
        <QuestionCard
          key={q.id}
          question={q}
          onAnswer={onAnswer}
          onSelect={onSelect}
        />
      ))}
      {state.approvals.map((a) => (
        <ApprovalCard
          key={a.id}
          approval={a}
          onDecide={onDecide}
          onSelect={onSelect}
        />
      ))}
    </section>
  );
}
