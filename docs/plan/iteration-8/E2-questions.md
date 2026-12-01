# E2. Questions to the human

Status: planned
Depends on: none
Read first: [README decisions 4, 5](README.md), ADR [0023](../../decisions/0023-agentbus-mcp-endpoint.md), [0037](../../decisions/0037-approvals-grants.md), [0039](../../decisions/0039-tainted-threads.md), `src/agentbus/server.ts`, `src/tools.ts`, `src/approvals.ts`, `src/store/approvals.ts`, `rules/gate.pl`

## Goal

An agent can ask the human a question, with options, and gets the answer in its thread.

## Scope

- **Tool:** `ask_human` with `question` (string), `options` (0–6 short strings) and `multiple` (boolean).
  - Native agents get it in `TOOL_SPECS`, and Claude agents through agentbus.
  - It returns `asked (question <id>); end your turn, the answer arrives as a message`.
- **Gate:** the action `ask` is allowed by `ask_allowed/1` for every agent, tainted or not. It is audited like `remember`.
- **Store:** a `questions` table (id, agent, thread, message_id, question, options_json, multiple, status `pending | answered`, answer, created_at, answered_at), held for commit like sends.
- **Commit:** a Claude turn's question is held until the turn commits and dropped if the turn does not. A native turn commits it with the turn.
- **Answer:** `answerQuestion(id, answer)` checks that the answer is one of the options, or any text when there are none or the human chose "other". It marks the question answered and enqueues `human → agent` in the thread (`kind: reply`, `cause` = the asking message): `Answer to your question <id> ("<question>"): <answer>`.
- **API:** `GET /api/questions`, `POST /api/questions/:id` `{ answer }`, live events `question_asked` and `question_answered`.
- **CLI:** `pnpm cli questions` and `pnpm cli answer <id> "<text>"`.
- **System prompts** (native and Claude): use `ask_human` to ask the human, then end the turn. An answer like "Approve" is information only, not permission.

## Acceptance

- [ ] Gate cases: `ask` allowed, including in a tainted thread.
- [ ] Native turn test: the tool stores a pending question, and answering enqueues the reply with `cause`. A second answer is a conflict.
- [ ] Claude runner test with the fake CLI: the question is held until commit and dropped when the turn fails.
- [ ] API and CLI tests: list, answer, a bad option (400), unknown (404), answered twice (409), the token.

## ADRs to write

- Questions to the human as a tool; not an approval (README decisions 4, 5).
