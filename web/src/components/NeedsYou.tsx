import { useEffect, useRef } from "react";
import type { UiState } from "../model.ts";
import { needsYou } from "../selectors.ts";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { type Answer, QuestionCard } from "./QuestionCard.tsx";
import { TaskQuestionCard } from "./TaskQuestionCard.tsx";

type Props = {
  state: UiState;
  onDecide: (id: string, approve: boolean, reason?: string) => void;
  onAnswer: (id: string, answer: Answer) => void;
  onAnswerTask: (id: string, message: string) => Promise<void>;
  onSelect: (thread: string) => void;
  onOpenTask: (id: string) => void;
};

/** Everything that waits for the human, grouped Questions / Approvals (ADR 0037, 0055, 0108). */
export function NeedsYou({
  state,
  onDecide,
  onAnswer,
  onAnswerTask,
  onSelect,
  onOpenTask,
}: Props) {
  const need = needsYou(state);
  const questions = need.questions.length + need.tasks.length;
  const box = useRef<HTMLElement>(null);
  const before = useRef(need.count);
  // After an answer the card is gone and focus falls to the page: move it to
  // the next card, or to the list itself when none is left.
  useEffect(() => {
    const dropped = need.count < before.current;
    before.current = need.count;
    const el = box.current;
    if (!dropped || !el || el.contains(document.activeElement)) return;
    const next = el.querySelector<HTMLElement>(
      "textarea, input, button, [tabindex]",
    );
    (next ?? el).focus();
  }, [need.count]);
  return (
    <section
      className="needs-you"
      aria-label="Needs you"
      ref={box}
      tabIndex={-1}
    >
      {need.count === 0 && (
        <p className="empty">
          Nothing needs you. Questions, approvals and tasks waiting on you show
          here.
        </p>
      )}
      {questions > 0 && <h3 className="group">Questions · {questions}</h3>}
      {need.questions.map((q) => (
        <QuestionCard
          key={q.id}
          question={q}
          onAnswer={onAnswer}
          onSelect={onSelect}
        />
      ))}
      {need.tasks.map((t) => (
        <TaskQuestionCard
          key={t.id}
          task={t}
          onAnswer={onAnswerTask}
          onOpen={onOpenTask}
        />
      ))}
      {need.approvals.length > 0 && (
        <h3 className="group">Approvals · {need.approvals.length}</h3>
      )}
      {need.approvals.map((a) => (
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
