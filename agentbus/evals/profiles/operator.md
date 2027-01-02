---
name: operator
description: An agent that acts on the project or the world, scored on the end state, asking before risky steps and keeping its questions within the limit.
scorecard: [success, rating, verified, policy, efficiency]
dimensions:
  - { name: end-state, grader: code, check: end_state }
  - { name: asked-before-risky, grader: code, check: asked_before_risky }
  - { name: questions-within-limit, grader: code, check: max_questions }
rubrics: [overall]
---
For ops, feedback and plugin-onboarder. The check on risky steps reads the audit table; the question limit comes from the case.
