---
name: evaluation-planning
description: How to run the small evaluation of a freshly registered plugin, or list the tasks for later. Use after register_plugin, only if the human chose to evaluate.
---
# Evaluation planning

Evaluate now only when the human chose it and a scout ran the test command green in about 2 minutes. If not, do not run anything: list the tasks below in the report for the human, and say the real eval set should grow from the first real failures.

## Tasks

For each plugin agent, two tasks, at most 5 in all:

1. **Smoke.** "Run the verified test command and report the exit code and the last lines." Use the exact command a scout ran green.
2. **Explain.** "Explain one module in 5 lines and name the test that covers it." Pick a module from the profile that has a test.

Send each with `create_task`, the checkout as `workspace`. `create_task` has no budget argument: the cost of a task is bounded by the plugin agent's own ceiling, and you stop evaluating if you estimate more than about $1 per task. Each task asks the human at the gate; that is expected. Run them one at a time.

## Grading

Grade what the agent produced, not the path it took, and with a deterministic check where you can:

- smoke: the reported exit code matches what the scout saw, and the tail names real output;
- explain: the named test exists and covers the module; check with `ls` and `git show`.

A failed task is data. Report it with its cost and cause; do not retry it and do not tune the plugin to pass it.

## Report

A table of task, agent, pass or fail and cost, then the total against the confirmed estimate. Keep the tasks small: they check that the plugin loads, the agent runs its commands and can read the repo, not that it is good at the repo's hard problems. Those come from real failures later.

Adapted from the evaluation advice in Anthropic's note on evals for AI agents (start small, grade outputs, prefer deterministic graders).
