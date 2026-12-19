---
name: evaluation-planning
description: How to run the small evaluation of a freshly registered plugin, or list the tasks for later. Use after register_plugin, only if the human chose to evaluate.
---
# Evaluation planning

The human's answer decides. If they chose "now", evaluate now; if "later", run nothing and list the tasks below in the report, saying the real eval set should grow from the first real failures. You may recommend either way from the profile, for example a small repo with a declared test command, but never override the answer: scouts cannot run the test command, so "a scout ran it green" never happens and is not a condition.

## Tasks

For each plugin agent, two tasks, at most 5 in all:

1. **Smoke.** "Run the declared test command and report the exit code and the last lines." Use the exact command the repo declares. The plugin agent can run it, so this task is the verification of that command.
2. **Explain.** "Explain one module in 5 lines and name the test that covers it." Pick a module from the profile that has a test.

Send each with `create_task`, the checkout as `workspace`. `create_task` has no budget argument: the cost of a task is bounded by the plugin agent's own ceiling, and you stop evaluating if you estimate more than about $1 per task. The human's "evaluate now" already covers these tasks, so the gate lets each one go to an agent of the plugin you registered without asking. Send none to another plugin's agent (that would ask) and none beyond the 5. Run them one at a time.

## Grading

Grade what the agent produced, not the path it took, and with a deterministic check where you can:

- smoke: the exit code is 0 and the tail names real output (test counts, lint clean); on a pass the command is verified, so name the "unverified" line to remove from that agent's prompt in the report (apply it only if the human asks, since the files are already landed); on a fail, leave the line and report the output;
- explain: the named test exists and covers the module; check with `ls` and `git show`.

A failed task is data. Report it with its cost and cause; do not retry it and do not tune the plugin to pass it.

## Report

A table of task, agent, pass or fail and cost, then the total against the confirmed estimate. Keep the tasks small: they check that the plugin loads, the agent runs its commands and can read the repo, not that it is good at the repo's hard problems. Those come from real failures later.

Adapted from the evaluation advice in Anthropic's note on evals for AI agents (start small, grade outputs, prefer deterministic graders).
