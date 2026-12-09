import { plainTitle } from "../thread.ts";
import type { Question } from "../wire.ts";
import { Avatar } from "./ui.tsx";

/** The first line of a question as plain text, for the one-line banner. */
const oneLine = (text: string) =>
  plainTitle(text.split("\n").find((l) => l.trim()) ?? "");

/** The id of a question's card in the chat, which the banner's Answer button goes to. */
export const questionDomId = (id: string) => `question-${id}`;

/** Scrolls to the question's card in the chat and puts the focus on it. */
export function goToQuestion(id: string) {
  const card = document.getElementById(questionDomId(id));
  if (!card) return;
  card.scrollIntoView?.({ block: "center" });
  card.focus();
}

/**
 * Pinned under the thread header while an agent waits for the human, so the
 * question is seen without scrolling to the end of the chat (design step 5).
 */
export function NeedsYouBanner({ questions }: { questions: Question[] }) {
  const [first, ...rest] = questions;
  if (!first) return null;
  return (
    <section className="needs-banner" aria-label="Waiting for your answer">
      <Avatar id={first.agent} />
      <span className="banner-text" title={plainTitle(first.question)}>
        <b>{first.agent} asks you:</b> <span>{oneLine(first.question)}</span>
      </span>
      {rest.length > 0 && (
        <span className="more-chip">+{rest.length} more</span>
      )}
      <button
        type="button"
        className="btn"
        onClick={() => goToQuestion(first.id)}
      >
        Answer
      </button>
    </section>
  );
}
