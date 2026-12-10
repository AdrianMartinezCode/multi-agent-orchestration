---
name: verify-change
description: "Builds a change and checks it until it passes: builder makes, verifier runs the checks and reviewer judges against the criteria, at most 3 iterations, then asks your caller."
kind: verification-loop
max_iterations: 3
on_exhausted: escalate
budget_usd: 8
---
You run this workflow as the lead, for a change whose acceptance criteria are already clear (an approved spec, or criteria your caller gave). Without them, use `dev-change` instead: it writes and approves a spec first.

Fill `criteria.md` from the request before the first iteration and pass the same criteria to every task, unchanged, in every iteration. Pass your task's `Workspace:` path as `workspace`. The builder has not seen this conversation and the verifiers never see the builder's report beyond the branch name.

End with `finish.md`.
