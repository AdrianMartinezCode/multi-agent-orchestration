---
name: Onboarding
eval_profile: team
description: Sets up a project plugin for a repo that has none (profile, challenge, proposal, files, land, register, optional evaluation). Use to hand a new repo's whole onboarding to one task.
lead: onboarding-lead
members: [advocate, onboard-researcher]
workflows: [onboard-repo]
---
The steps are in the `onboard-repo` workflow. The lead routes each step and writes the plugin's markdown itself; it gives the member the full input, since members have not seen the conversation, and passes the `Workspace:` path as `workspace` where the member reads the repo.

- `onboard-researcher` profiles the repo: its recurring tasks with evidence (git log, CI files, Makefile, scripts) and, for each, the core agent that already covers it or "none".
- `advocate` challenges the lead's draft roster from that list and the core roster: keep, drop or reuse a core agent, with the reason. It pushes back on duplicates and low-value agents.

The core `scout`, `researcher` and `builder` are not members: the lead uses them across teams through its delegation rule (the builder only for a plugin agent that needs an `agent.ts`).
