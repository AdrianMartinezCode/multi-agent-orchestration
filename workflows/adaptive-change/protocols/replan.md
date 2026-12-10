---
name: replan
description: When and how to change the plan while it runs
---
Change the plan with `set_plan` and a `reason` when:

- a step failed twice;
- a check rejected the work twice;
- a result shows that later steps are wrong or missing (the scout found a second area, the spec needs research);
- the run has spent about 80% of its budget: keep only what finishes the change.

Copy the current plan from `get_plan`, keep every done or running step as it is, and change only pending steps. You may write the new version yourself or task `planner` with the plan and the reason. A version that adds no agent, no human gate and no size keeps its approval; any other goes back to your caller like the first.
