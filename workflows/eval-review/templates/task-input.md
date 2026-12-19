---
name: task-input
description: The input to pass to each agent's task
---
Fill this in for every `create_task`; leave out a line that does not apply.

```
Workflow: eval-review, file: <path of the step file, for example error-analysis.md>
Workspace: <the Workspace path of your task>

<the question or the ask, in full>

Target: <an agent id or team:id>
Earlier results: <the scorecard rows, task ids, finding ids and run ids the step needs>
```
