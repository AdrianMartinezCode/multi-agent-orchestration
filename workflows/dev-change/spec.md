---
name: spec
description: The architect writes the spec and your caller approves it before anything is built
agent: architect
gate: human
next: [build]
order: 1
---
For a big or unfamiliar area, first task `scout` with one question about the code map and pass its answer to the architect.

Task `architect` with the request as given, plus anything the caller added. If the architect needs input, ask your caller with `update_task` (state `input-required`) and pass the answer on with `reply_task`.

When the spec arrives, call `update_task` with state `input-required` when you have a caller (`ask_human` when you have none): the spec's goal, changes and tests in at most 15 lines, then "Reply `approve`, or say what to change." End your turn. Offer the options Approve and Change.

Never build without an approval. On changes, task `architect` again with the spec and the changes.
