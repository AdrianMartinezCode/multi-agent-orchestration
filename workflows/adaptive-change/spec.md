---
name: spec
description: The architect writes the spec; your caller approves it before anything is built
when: there is a design choice, a schema, API or data change, or more than a few files
agent: architect
cost: medium
gate: human
---
Task `architect` with the request and the scout's map or research, if any. When the spec arrives, ask your caller to approve it as `dev-change`'s `spec.md` does, and mark this step done only after the approval. On changes, task `architect` again.
