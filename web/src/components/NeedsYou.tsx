import { useEffect, useRef } from "react";
import type { EvalReportView } from "../../../src/contract/evals.ts";
import { markSeen } from "../evalsSeen.ts";
import type { UiState } from "../model.ts";
import { needsYou } from "../selectors.ts";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { VerdictChip } from "./evals/BehaviourReports.tsx";
import { type Answer, QuestionCard } from "./QuestionCard.tsx";
import { TaskQuestionCard } from "./TaskQuestionCard.tsx";

const NO_VERDICTS: EvalReportView[] = [];

/** The name of an agent or `team:<id>` for a sentence. */
const targetName = (state: UiState, target: string): string =>
  target.startsWith("team:")
    ? (state.teams.find((t) => `team:${t.id}` === target)?.name ?? target)
    : (state.agents.find((a) => a.id === target)?.name ?? target);

type Props = {
  /** Closed reports the human filed and has not read (ADR 0173); they add to the count. */
  verdicts?: EvalReportView[];
  /** Goes to the report's row on Evals › Reports. */
  onOpenReport?: (id: string) => void;
  state: UiState;
  onDecide: (id: string, approve: boolean, reason?: string) => void;
  onAnswer: (id: string, answer: Answer) => void;
  onAnswerTask: (id: string, message: string, asked?: number) => Promise<void>;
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
  verdicts = NO_VERDICTS,
  onOpenReport,
}: Props) {
  const need = needsYou(state);
  const questions = need.questions.length + need.tasks.length;
  const total = need.count + verdicts.length;
  const box = useRef<HTMLElement>(null);
  // The cards as last drawn: a removed one says where focus was taken from.
  const drawn = useRef<HTMLElement[]>([]);
  const heading = useRef<HTMLHeadingElement>(null);
  // Set by "Mark read": the report whose row gets focus once the read one is
  // gone (null: none follows).
  const afterRead = useRef<{ next: string | null; others: boolean } | null>(
    null,
  );
  const markRead = (id: string) => {
    const at = verdicts.findIndex((v) => v.id === id);
    afterRead.current = {
      next: verdicts[at + 1]?.id ?? null,
      others: verdicts.length > 1,
    };
    markSeen(id);
  };
  // After an answer the card is gone and focus falls to the page. A second or
  // held Enter must not decide the next item, so focus goes to that card's
  // heading, or the drawer's when none is left: never to a control. After
  // "Mark read" it stays among the reports.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const previous = drawn.current;
    const cards = [...el.querySelectorAll<HTMLElement>(".card.needs")];
    drawn.current = cards;
    const gone = previous.findIndex((c) => !c.isConnected);
    if (gone < 0 || el.contains(document.activeElement)) return;
    const read = afterRead.current;
    afterRead.current = null;
    if (read) {
      const row = read.next
        ? [...el.querySelectorAll<HTMLElement>("[data-verdict]")].find(
            (n) => n.dataset.verdict === read.next,
          )
        : undefined;
      (
        row?.querySelector<HTMLElement>("button") ??
        (read.others ? heading.current : null) ??
        el
      ).focus();
      return;
    }
    const next = cards[Math.min(gone, cards.length - 1)];
    (
      next?.querySelector<HTMLElement>(".card-head") ??
      el.closest('[role="dialog"]')?.querySelector<HTMLElement>("h2") ??
      el
    ).focus();
  });
  return (
    <section
      className="needs-you"
      aria-label="Needs you"
      ref={box}
      tabIndex={-1}
    >
      {total === 0 && (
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
      {verdicts.length > 0 && (
        <h3 className="group" ref={heading} tabIndex={-1}>
          Verdicts on your reports
        </h3>
      )}
      {verdicts.map((r) => (
        <section
          key={r.id}
          data-verdict={r.id}
          className="card needs ev-rep-need"
          aria-label={`verdict on your report about ${targetName(state, r.target)}`}
        >
          <h4 className="card-head" tabIndex={-1}>
            <span>
              <b>{targetName(state, r.target)}</b> · {r.kind.replace("-", " ")}
            </span>
            {r.verdict && <VerdictChip verdict={r.verdict} />}
          </h4>
          {r.verdict && (
            <p className="ev-rep-summary clamp">{r.verdict.summary}</p>
          )}
          <div className="card-foot">
            <span />
            <span className="actions">
              <button
                type="button"
                className="btn secondary"
                onClick={() => markRead(r.id)}
              >
                Mark read
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  markSeen(r.id);
                  onOpenReport?.(r.id);
                }}
              >
                Open report
              </button>
            </span>
          </div>
        </section>
      ))}
    </section>
  );
}
