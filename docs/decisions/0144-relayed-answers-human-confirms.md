# 0144. Outside sessions relay an answer; the human confirms it on the page

- Status: accepted
- Date: 2026-12-15
- Refines: [0055](0055-questions-to-the-human.md), [0093](0093-outside-approvals-and-cancel-dismissal.md). Supersedes 0093's line "Outside callers do not answer `ask_human` questions".

## Context

A human who answered an agent's `ask_human` question inside an outside Claude session could not get the answer to the agent. `reply_task` refused, because the task was `working` (a question from `ask_human` does not make it `input-required`), and the error said only "not waiting for input". Outside callers may not answer questions at all ([0093](0093-outside-approvals-and-cancel-dismissal.md)), so the human had to switch to the page or the CLI and type the answer again.

## Decision

- **A clearer error.** When `reply_task` hits a task that waits on a question or an approval, the error names it (`waits on a human question (<qid>)`), says that only the human can answer it, and says how (the page, `pnpm cli answer <qid> <option>`, or `pnpm cli approve <aid>`). An outside caller also gets the way to relay.
- **Relay, then confirm.** `answer_question { question_id, choices?, text? }` on `/mcp/external` stores a proposal on the question (schema v18: `proposed_json`, `proposed_by`, `proposed_at`). The question stays `pending`, nothing is sent to the agent, and a `question_proposed` event shows it on the page: "Proposed by external:x: ..." with a Confirm button. Confirm is `POST /api/questions/:id/confirm` with `{ proposedAt }`, which takes the page token only and then calls `answerQuestion` with the stored proposal. The agent's message ends `(relayed by external:x, confirmed by the human)`; `answered_by` stays `human`; the proposal stays on the row as the record.
- **Scope** is that of `decide_approval`: a question of a live task in the caller's own trees, else `not_found`. No grant flag: a proposal does nothing until the human confirms it. A bad option fails at once (`bad_request`). A new proposal replaces the old one, and confirm carries the `proposedAt` the page showed, so a swapped proposal is a 409 and the human never confirms what they did not see.
- **The gate denies it to every agent**: `human_answers_only/1` denies an `answer_question` action and the Claude code tools `answer_question` and `confirm_answer` (also behind an `mcp__<server>__` prefix), a hard deny, not `ask`. Agents are never offered the tool anyway: external tools run outside the chain.
- **Not MCP elicitation.** `/mcp/external` builds a stateless server per request, so it cannot send `elicitation/create` in the middle of a call, and a client can answer an elicitation without a human.

## Consequences

- The human still clicks once, but types nothing and does not need the CLI.
- A session can spam proposals; the last wins and nothing happens without the click.
- The guarantee rests on the page token, which no agent can read ([0094](0094-claude-push-deny-and-token-reads.md)), as it does for approvals in 0093: `/api/*` refuses an outside caller's token ([0018](0018-hono-server-token-cookie.md), [0066](0066-external-orchestrators.md)), and no agent's `bash:` allows `pnpm cli`.
- Proposal text is written by a model: the page shows it as plain text.
- No CLI confirm; `pnpm cli answer` is unchanged.
