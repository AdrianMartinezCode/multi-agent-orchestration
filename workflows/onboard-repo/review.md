---
name: review
description: Question 2, the human reviews the written files and the overlap warnings
agent: onboarding-lead
gate: human
next: [land]
order: 6
---
Ask the human with `ask_human`: each path with a one-line summary and the commit sha. This is question 2 of the three.

List each `warnings` entry of your last `validate_plugin` as it reads, one per agent ("agent x could maybe do the same work as default agent y"), with the advocate's reason for keeping that agent. A warning never blocks; the human decides. Say that the land approval that follows also registers the plugin.
