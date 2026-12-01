# E3. Questions on the page

Status: planned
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

- [ ] Component tests: options render as buttons, a click posts the option, "Other…" posts text, `multiple` needs a submit, and the question leaves the panel after `question_answered`.
- [ ] App test: the card says "needs you" for a pending question.

## ADRs to write

- None expected.
