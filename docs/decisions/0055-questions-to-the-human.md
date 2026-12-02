# 0055. Questions to the human are a tool of our own

- Status: accepted
- Date: 2026-12-02

## Context

The human asked a Claude agent to "ask me something interactively with some options" (thread `t-d1de49fd`). The agent could only ask in text: Claude Code's question tool (`AskUserQuestion`) is not in the tool list of a headless `claude -p` run, and native agents had no such tool. Approvals ([0037](0037-approvals-grants.md)) start only when a rule answers `ask`; an agent cannot request one.

## Decision

- **A tool, `ask_human(question, options?, multiple?)`,** for native agents and, through agentbus ([0023](0023-agentbus-mcp-endpoint.md)), for Claude agents. Up to six different options; `multiple` only counts with two or more. It answers `asked (question <id>); end your turn, the answer arrives as a message`.
- **The agent ends its turn.** Nothing holds a model call or a `claude` process open while the human thinks; a question never times out.
- **Gate:** action `ask_human` (the term `ask_human`), allowed for every agent by `ask_human_any/0`, in tainted threads too ([0039](0039-tainted-threads.md)): asking reads nothing and grants nothing. It is audited like `remember`. (The plan named the action `ask`; `ask_human` keeps it apart from the `ask` decision.)
- **Held like sends:** the question is kept with the turn and stored when the turn commits, in a `questions` table (schema v9); a turn that does not commit leaves no question.
- **The answer is a message:** choices (each one of the options, one unless `multiple`) and/or free text. Answering marks the question answered and enqueues, in one transaction, `human → agent` in the same thread, `kind: reply`, `cause` and `replyTo` the asking message, with the body `Answer to your question <id> ("<question>"): <answer>`, like an approval's wake-up.
- **Surfaces:** `GET /api/questions`, `POST /api/questions/:id` `{ choices?, text? }` (400 bad answer, 404 unknown, 409 answered), `pnpm cli questions`, `pnpm cli answer <id> "<text>"` (an exact option is chosen, other text is free), and live `question_asked` and `question_answered` events.
- **A question is not an approval.** The tool description and both system prompts say an answer such as "Approve" is information only; only rules and approval grants let an action through.

## Consequences

- Agents can ask with choices whatever their route, and the conversation stays in its thread.
- An agent that asks and keeps working without ending its turn just gets the answer later; nothing breaks.
- The page shows questions in E3; until then the API and CLI answer them.
