---
name: writing-memory-notes
description: How to write one memory note from a confirmed lesson (one lesson, trigger plus action plus why), choose its scope and topic, and avoid duplicates. Use before calling amend_memory.
---
# Writing memory notes

A note is read by another agent at the start of a turn, with no knowledge of the task that taught it. It must make sense alone. The rated agent reviews each note, and the human decides when it is unsure or its review fails: a good one is quick to accept.

## 1. One lesson per note

Only a confirmed lesson (`judging-feedback`) becomes a note. One lesson each, even if the feedback held three; the others get their own `amend_memory` call. Not a note: a rule the agent already has in `agent.md`, `rules/` or a skill (it belongs there, as a system change), the giver's mood, a summary of the task, what the giver asked in that one task.

## 2. Shape: trigger, action, why

One sentence (two at most), at most 300 characters, in your own words (never copied from the feedback):

> When <specific trigger>, <do this>, because <the reason or what went wrong>.

- **Trigger** names a situation the agent can recognise ("when a report cites a library version", "when the request names a repo path"), not "always" or "in general".
- **Action** is something to do, stated positively. "Name the file you changed in the result" beats "do not forget files".
- **Why** is short and real: the consequence the giver saw. It lets the agent apply the note to a nearby case.
- Generalise from the task, keep what is specific: drop task ids and names of this run, keep the repo's tool or path when it is the point ("tests live in `test/routes/`").
- A fact or a preference is also fine: "The human wants results under 20 lines, with the branch name first." Say whose preference.

## 3. Scope and topic

- **`role`**: true in any repo (how this agent should work, what the human prefers everywhere).
- **`project`**: true only for the repo of the rated task (its commands, paths, conventions). A turn in another repo never sees it (ADR 0125). When unsure, choose `project`: a wrong `role` note misleads every repo.
- **Topic**: lowercase words joined by `-`, at most 48 characters, named for the subject (`test-commands`, `result-format`). `get_feedback`'s `memory` lists the existing topics and their notes. Reuse a topic when the subject fits; a topic holds at most 30 notes. A new topic needs a one-line description.

## 4. No duplicates, no conflicts

Read the topic's notes in `get_feedback` before writing. If an existing note says the same, write nothing: the lesson is already there, so look for why it did not work (is it unclear? Is the topic too long to be read? Then the fix is a rewrite, not a second note), and say so in the resolution. If an existing note is wrong or contradicts the new lesson, `op: forget` it (with the note's exact text) and `remember` the corrected one. If two notes together are one lesson, replace them with one.

## 5. Before you call

Is it one lesson? Specific trigger? Action and why? Under 300 characters? Right scope? Not already there? Then call `amend_memory`, one note at a time. If the note is rejected, read the reason, then propose a better note or resolve the feedback. End your turn only when the call says it waits for approval, and call it again with the same arguments when the approval arrives.

Adapted from github/awesome-copilot skills/remember (MIT).
