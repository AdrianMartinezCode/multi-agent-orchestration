---
name: chat-ui-patterns
description: "Patterns from current AI chat interfaces (message layout, streaming, tool calls, reasoning, multi-agent turns, composer) to draw on when designing or modernising a conversation view."
---
# Chat UI patterns

From the primitives of assistant-ui (MIT) and Vercel AI Elements (MIT; Conversation, Message, Reasoning, Tool, CodeBlock), and current assistant products. Patterns only: the page adds no dependency for them.

## Conversation

- One column, comfortable measure (60–80 characters), generous vertical rhythm. The human's messages compact and right-aligned or tinted; agents' messages full width, unboxed, with a small header (avatar or initial, name, team chip, time).
- Group consecutive messages from the same sender; show the header once.
- Stick to the bottom while streaming unless the reader scrolled up; then show a "new messages" pill to jump down.
- Dates as dividers, not on every message.

## Agent work inside a turn

- **Tool calls**: a collapsed row per call or group ("Read 4 files", "Ran pnpm test ✓"), expandable to input and output. Running shows a spinner; failed shows red with the reason. Gate decisions (allowed, asked, denied) as a small badge on the row.
- **Reasoning or steps**: collapsed by default ("Thought for 12 s"), expandable.
- **Delegation**: a message to another agent or a subagent run as an inline card (who, what, status) that opens its subconversation; the thread stays readable without opening it.
- **Questions and approvals**: inline cards at the point in the conversation where they arose, with their options as buttons, and the same card in "Needs you".
- **Streaming**: text appears progressively with a caret; a running turn shows who is working and for how long; Stop is near the composer while anything runs.

## Several agents

- Each agent a stable colour or initial used everywhere (rail, cards, messages); team shown as a chip next to the name.
- "To" picker inside the composer, showing the recipient as a chip with its team; @-mention as a fast path.

## Composer

- Grows with input up to a limit; Enter sends, Shift+Enter adds a line; disabled send while empty; keeps the draft per thread.
- Attachments and options as small icon buttons with labels on focus.

## Content

- Markdown with code blocks (language label, copy button, horizontal scroll), tables that scroll, links that show their target.
- Errors and cancellations as quiet system rows, not as messages from an agent.

## What makes a chat feel dated

Boxed bubbles for every message, timestamps on every line, raw JSON for tool calls, no grouping, no streaming state, a fixed-height plain textarea, and a page jump on every update.
