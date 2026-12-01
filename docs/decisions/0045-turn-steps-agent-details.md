# 0045. Turn steps are stored; one endpoint and panel show everything about an agent

- Status: accepted
- Date: 2026-12-01

## Context

The human asked for one button that shows everything about an agent: its definition, rules, sessions, pending messages and its internal loop ([iteration 6](../plan/iteration-6/README.md), requirement 3). The loop's model calls and tool calls were only live events (ADR 0017), so a turn's steps were lost on reload or restart. The `turns` table kept only the output and the native tool calls, and `audit` only gate decisions.

## Decision

- **`turn_steps(message_id, seq, kind, data_json)`** (schema version 7) stores each committed turn's steps, written by `commitTurn` in the turn's transaction (ADR 0014). A turn that is released or crashes stores nothing; its retry stores its own steps.
  - `model_call`: round, reply text if any, and the names of the tools it called.
  - `tool_call`: name, args, the answer the agent got, and the gate decision.
- **Where steps come from:**
  - Native turns: the loop records each model reply and each tool result.
  - Claude turns: the runner records a `model_call` per API reply from the stream, joining text blocks of the same reply. The `PreToolUse` hook records each gated tool call, with the gate's answer as the result; Claude's own tool output is not seen. agentbus records `send_message` and `remember` with their results. Steps are kept in arrival order, so a hook's tool call can sit next to the reply that made it.
- **Live events are unchanged.** Storage is an addition, not a replacement for ADR 0017.
- **`GET /api/agents/:id`** returns:
  - `definition`: frontmatter without the folder path, prompt and memory, or the load error;
  - `rules`: the Prolog facts made from this agent's `agent.md`, the agents it can reach, and the rule files in the rules folder;
  - `sessions` per thread;
  - `pending`: queued and claimed messages to it;
  - pending `approvals`;
  - its last 20 `turns`, with trigger, output, steps and audit rows.
  - An unknown agent is 404.
- **The page:** a "details" button on each agent card opens a side panel with those sections. Turns expand into their steps. The panel refreshes as messages arrive and closes on Escape.

## Consequences

- What an agent did survives restarts and can be reviewed after the fact, not only while watching.
- Steps add a few rows per turn. Long text (prompts, outputs) is already stored elsewhere; step text is the model's reply, so the database grows by about the size of the conversation.
- Turns committed before version 7 show no steps.
- The "rules" section shows facts and files, not which clause decided each action; that is in each step's decision.
