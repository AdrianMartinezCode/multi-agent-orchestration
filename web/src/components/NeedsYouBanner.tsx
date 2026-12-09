import { plainTitle } from "../thread.ts";
import type { Approval, Question } from "../wire.ts";
import { approvalVerb } from "./ApprovalCard.tsx";
import { Avatar } from "./ui.tsx";

/** The first line of a question as plain text, for the one-line banner. */
const oneLine = (text: string) =>
  plainTitle(text.split("\n").find((l) => l.trim()) ?? "");

/** The id of a question's card in the chat, which the banner's Answer button goes to. */
export const questionDomId = (id: string) => `question-${id}`;

/** The id of an approval's card in the chat, which the banner's Review button goes to. */
export const approvalDomId = (id: string) => `approval-${id}`;

/** Scrolls to a card in the chat and puts the focus on it. */
function goTo(domId: string) {
  const card = document.getElementById(domId);
  if (!card) return;
  card.scrollIntoView?.({ block: "center" });
  card.focus();
}

/** Scrolls to the question's card in the chat and puts the focus on it. */
export function goToQuestion(id: string) {
  goTo(questionDomId(id));
}

/**
 * Pinned under the thread header while an agent waits for the human, so the
 * question or the approval is seen without scrolling to the end of the chat
 * (design step 5). Questions come first.
 */
export function NeedsYouBanner({
  questions,
  approvals = [],
}: {
  questions: Question[];
  approvals?: Approval[];
}) {
  const [firstQuestion] = questions;
  const [firstApproval] = approvals;
  const total = questions.length + approvals.length;
  if (total === 0) return null;
  const label = !firstApproval
    ? "Waiting for your answer"
    : !firstQuestion
      ? "Waiting for your approval"
      : "Waiting for you";
  return (
    <section className="needs-banner" aria-label={label}>
      {firstQuestion ? (
        <>
          <Avatar id={firstQuestion.agent} />
          <span
            className="banner-text"
            title={plainTitle(firstQuestion.question)}
          >
            <b>{firstQuestion.agent} asks you:</b>{" "}
            <span>{oneLine(firstQuestion.question)}</span>
          </span>
        </>
      ) : (
        firstApproval && (
          <>
            <Avatar id={firstApproval.agent} />
            <span className="banner-text">
              <b>{firstApproval.agent}</b> wants to{" "}
              <span>{approvalVerb(firstApproval)}</span>
            </span>
          </>
        )
      )}
      {total > 1 && <span className="more-chip">+{total - 1} more</span>}
      <button
        type="button"
        className="btn"
        onClick={() =>
          firstQuestion
            ? goToQuestion(firstQuestion.id)
            : firstApproval && goTo(approvalDomId(firstApproval.id))
        }
      >
        {firstQuestion ? "Answer" : "Review"}
      </button>
    </section>
  );
}
