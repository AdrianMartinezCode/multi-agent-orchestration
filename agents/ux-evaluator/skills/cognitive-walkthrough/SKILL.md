---
name: cognitive-walkthrough
description: "The cognitive walkthrough: a persona, a goal, and four questions at each action. Load it to judge whether a first-time user can do a task on the page, or to reproduce user feedback."
---
# Cognitive walkthrough

Method after Wharton, Rieman, Lewis and Polson (1994), as packaged by mastepanoski `cognitive-walkthrough` (MIT). Simulated users are a dry run, not evidence (UXAgent, arXiv 2504.09407): say so in the report.

## Set up

- **Persona**: who, what they know. Default for this page: a developer who runs the server and knows what an agent is, but has not read the docs or the ADRs. For feedback, the person who gave it, from what they said.
- **Goal**: one concrete task, in the user's words ("see which agents are in the dev team", "find out why the task failed", "send the request to the UI team").
- **Correct path**: the steps the docs or the design intend, each one atomic action. Walk it in the browser, with a screenshot after each action.

## At each action, ask

1. **Will the user try to achieve the right effect?** Do they know this step is needed?
2. **Will they notice the right control is available?** Is it visible, or hidden in a menu, below the fold, behind hover?
3. **Will they associate the control with the effect?** Does its label or icon say what it does, in their words?
4. **Will they see progress after the action?** Does the page answer: something changed, it is running, it worked, it failed?

Mark each ✅ yes, ⚠️ maybe, ❌ no, with the screenshot and the reason. A ❌ is a finding (severity 3 or 4 if it blocks the goal); a ⚠️ is a finding of severity 2 or less.

## For feedback

Walk the goal the remark is about. Reproduced means a ❌ or ⚠️ at the step the user described; give the cause as what the page shows or hides there (for example: "teams appear only as rail grouping; the Agents cards carry no team"). Not reproduced means the path works: show the screenshots and say what the user may have missed.

## Output

The persona and goal, then a table: step | action | Q1 | Q2 | Q3 | Q4 | screenshot | note. Then the findings it yields. Success likelihood in words, never a made-up number.
