---
name: defining-workflow-shapes
description: How to draw a workflow graph that passes the check the first time, from the goal to steps, edges, loops, joins, lists, human steps and budget. Load it before you write the graph of a `workflow` call (`check`, `define`, `start`).
---
# Defining a workflow shape

A shape is a graph of steps. The server runs it: it gives each step to its agent, follows the edges by how the step ended, and wakes you only when you are needed. You have one good try, so read `format.md` before you write JSON, take the nearest of the three graphs in `examples.md`, and read `mistakes.md` when `check` answers with problems. Without skills, `workflow` with `action: "help"` and `topic: "defining/format"`, `"defining/examples"` or `"defining/mistakes"` gives the same files.

## 1. When to draw, and when not

- One agent and one result: **do not draw**. Create a plain task.
- A question you can answer yourself: do not draw.
- More than one step that depends on another, a check with a way back, a list of like items, or a decision in the middle: draw.
- Look first (`action: "list"`). A shape that fits is better than a new one, and one that nearly fits is better changed than redrawn: `get` it, edit the graph, `start` with `shape` and `graph`.

## 2. From the goal back to the steps

1. Write what must exist at the end: a report, a checked branch, a decision. That is what the `end` returns.
2. Ask who makes it and what they need for it. Each need is an output of an earlier step, or a parameter that the caller gives.
3. Go on backwards until every need is a parameter. Then draw forwards.

- **One step is one agent's work with one result.** Two agents, or two results that are checked apart, are two steps. Do not split what one agent does in one sitting: every step costs a fresh start and loses what the last one saw.
- **Outcomes are what the next step depends on, and nothing else.** `pass` and `findings` lead to different places, so they are two. `done` and `mostly done` lead to the same place, so they are one. List them best first.
- **Outputs are what somebody reads.** Name each one because an input, an `end` or a condition uses it. A step sees no other step's work unless its `inputs` name the output. At most 16 KB each: for more, return a branch or a path.
- **Instructions stand alone.** The agent gets the instructions, its inputs, `acceptance` and documents, and knows nothing else: not the request, not your conversation. Put what differs from run to run in parameters, as `{{name}}`.
- Give each step an agent whose job it is. `$owner` is you: for what needs your own context, such as the summary for your caller.

## 3. The choices that matter

**Loops.** A way back is an edge with `max_times` (1 to 10; 1 or 2 is usual, because a third round rarely finds what two did not). Every node that a loop edge leaves also needs an `exhausted` edge: say where the run goes when the limit is used up, usually `$owner`, or an `end` that says `failed`. A check that may repeat the same list of findings can also have an `unchanged` edge.

**Branches and joins.** Two edges on one outcome start two branches. Where they meet, `"join": "all"` starts only if every branch arrived, so a failed check stops it: use it for "merge when both pass". `"join": "some"` starts with what came: use it to collect findings from either. With `all`, draw where the failing branch goes, usually an `end`.

**Lists.** The same work on many items is one node with `for_each`, not one node each. It takes a `list` from a parameter or an earlier output, runs up to 20 items, `at_once` side by side, and returns `results`. Read `left_out` too, or what did not run goes unseen.

**A human step** is for what is the human's to decide, and only that: taste, money, risk, what to release, a plan before costly work. What an agent or you can check is not a question for a person, who may take a day to answer. Use `"asks": "human"` only when your caller may not decide it for them.

**Failures.** A step that fails comes to you unless an `error` edge says otherwise. `retry: 1` is worth it for a step that reads or checks.

**Several steps that write files** (`"tags": ["writes"]`) must not run side by side in one worktree. Put them one after the other.

**Budget.** `limits.budget_usd` is the most the whole run may spend. Count the steps, the items and the loop rounds, and leave a third spare: a run that runs out stops and waits for you. A run above the server's approval limit needs the human, so do not ask for much more than the job needs.

**Keep it or not.** A shape you draw is ephemeral: it lives with your task, and nothing more is needed. Make it persistent (`define` with `persistent: true`, or `persist` after a good run) only when the same job will come again and its texts are free of this one case.

## 4. Check, then start

1. `workflow` with `action: "check"` and your `graph`. It stores nothing and gives every problem, or the graph in lines and the most it can run.
2. Read the lines as a stranger: can each step do its work with what it is given? Does every outcome lead somewhere you meant?
3. Start it:

```json workflow
{ "action": "start", "graph": { "start": "a" }, "budget_usd": 3 }
```

The graph there is cut short: give the whole one, with the five texts of a shape. Then **end your turn**. The skill `running-workflows` (`help` with `topic: "running"`) says what comes next.
