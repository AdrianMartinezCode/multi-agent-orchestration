---
name: debug
description: The debugger finds the root cause of a bug and fixes it with a reproduction test
when: the task is a bug or a failing check whose cause is not known
agent: debugger
cost: high
writes: true
---
Task `debugger` with the symptom (error, failing test, steps). It returns the cause, the fix branch and the reproduction test; a plan uses this step instead of `build`, not with it.
