# 0057. Questions answered in the chat; metrics per thread instance

- Status: accepted
- Date: 2026-12-02
- Extends: [0053](0053-turn-metrics.md), [0055](0055-questions-to-the-human.md)

## Context

After iteration 8 the human reported:

- **Metrics only while running:** "only can be seen when an agent is running … when is idle, I cannot see anything". Cards show live numbers, and the details list per-turn numbers, but nothing summed what an instance (agent, thread, [0049](0049-instances-and-agent-kinds.md)) has used.
- **Questions not interactive:** in the conversation, a question showed as text with its options as a list. The buttons were only under "Needs you" in the left column. Their page also predated the event subscription fix, so "Needs you" did not appear live.

## Decision

- **Answer in the chat:** while a question is pending, its "`<agent>` asks you" row shows the question's controls, the same component as "Needs you" (`QuestionCard`, inline mode without the header). The row is matched to the pending question by the asking message id and the question text. Once answered, the row is plain text again, and the answer follows as the human's message. "Needs you" stays, for questions in other threads.
- **Metrics per thread:** a **metrics** button on the thread's panel shows, for each agent with turns in the thread, its instance totals: turns, input/cached/output tokens, cost, time and CPU summed; the highest memory any turn reached; and the context after its last measured turn. A running turn adds its live line. The data comes from `GET /api/threads/:id/metrics`, aggregated on request from `turns.metrics_json`; nothing new is stored. Turns from before metrics were kept are counted and named, not guessed.

## Consequences

- The human answers where the question is asked, and can see what an idle conversation has cost.
- The totals are as good as the stored per-turn metrics: a turn that never committed (released, failed) is not counted.
