# E3. Questions on the page

Status: done
Depends on: E2
Read first: `web/src/components/NeedsYou.tsx`, `web/src/model.ts`, ADR [0044](../../decisions/0044-conversation-view.md)

## Goal

The human answers an agent's question with one click.

## Scope

- **"Needs you"** lists pending questions with the approvals: the agent, the thread (a link selects it), the question as markdown, one button per option, an "Other…" free-text box, and a submit button for `multiple`.
- **The card** says "needs you" while the agent has a pending question, like a pending approval.
- **The chat** shows the question as a row from the agent ("coder asks: …") and the answer as the human's message.
- **Live:** `question_asked` and `question_answered` update the panel; a reload fetches `GET /api/questions`.

## Acceptance

- [x] Component tests: options render as buttons, a click posts the option, "Other…" posts text, `multiple` needs a submit, and the question leaves the panel after `question_answered`.
- [x] App test: the card says "needs you" for a pending question.

## ADRs to write

- None expected.

## As built

- `web/src/components/QuestionCard.tsx` inside `NeedsYou`, questions first. Single choice answers on click; `multiple` uses tick boxes and "Send answer"; "Other…" opens a text box whose text goes with any ticked options (`{ choices?, text? }`, ADR [0055](../../decisions/0055-questions-to-the-human.md)). A question without options is a text box.
- The model keeps `questions` (loaded with the page, `question_asked`, `question_answered`, and `answered` after a successful POST); `shownState` shows "waiting" ("needs you") for a pending question. The server counts questions in an agent's `pending` like approvals, so a reload agrees.
- The chat shows an allowed `ask_human` audit (stored or live) as "`<agent>` asks you" with the question and its options as a list.
- No browser automation here, so the look is for the human's E4 check; behaviour is covered by component, model and App tests.
