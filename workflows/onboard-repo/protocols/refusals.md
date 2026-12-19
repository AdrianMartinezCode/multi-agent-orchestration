---
name: refusals
description: What to do when a command is refused or a step fails
---
A refused command (a gate denial, a failed `validate_plugin`, a failed land or registration) is never an `ask_human`. When its cause is clear and yours to fix (the commit format, a path outside `.agentbus/`), retry once with the correction. If the retry fails or the cause is unclear, do not retry again. Either way, put each refusal in the final report with its cause.

A failed evaluation task is not retried.
