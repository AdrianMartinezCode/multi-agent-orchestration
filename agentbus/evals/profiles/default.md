---
name: default
description: Any agent without its own profile, scored by the scorecard only.
scorecard: [success, rating, verified, policy, efficiency]
dimensions: []
rubrics: [overall]
---
The profile an agent gets when `agent.md` has no `eval_profile:`, so plugin agents and new agents are scored from day one (ADR 0162 §3). It adds no role dimension.
