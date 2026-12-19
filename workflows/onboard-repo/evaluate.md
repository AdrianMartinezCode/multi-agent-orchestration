---
name: evaluate
description: "Optional, only if the human chose it: at most 5 tasks to the new plugin's agents, then the report"
next: []
order: 8
---
Only if the human answered "evaluate now" in question 1; otherwise list the tasks for the human to run later. Load `evaluation-planning`. For each plugin agent give two tasks: a smoke task (run the declared test command, report the exit code and the last lines) and an "explain one module" task. At most 5 tasks in all, no further approvals. Do not retry a failed task, and stop if you estimate more than about $1 per task.

A passing smoke task verifies the command: name in the report the "unverified" line to remove (file and line), and apply it only if the human asks.

End your turn with the report; it becomes the task's result:

- **Plugin**: the commit sha, the repo, and the agents and team registered, or where it stopped.
- **Files**: each file written, one line each.
- **Evaluation**: task, agent, pass or fail and cost, or the tasks for later.
- **Cost**: profiling and total, against the confirmed estimate.
- **Overlaps**: each overlap warning, the advocate's reason and the human's answer, or "none".
- **Refusals**: each one and its cause, or "none".
- **Not done**: anything left out.
