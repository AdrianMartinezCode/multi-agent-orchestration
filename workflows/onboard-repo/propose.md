---
name: propose
description: Question 1, the proposal; the human approves, modifies or denies each item before anything is written
agent: onboarding-lead
gate: human
next: [build]
order: 4
---
Load `proposal` and ask the human once with `mcp__agentbus__ask_human`, in the shape it gives. This is question 1 of the three; it shows, with approve, modify or deny per item:

1. the detected recurring tasks, with evidence;
2. the proposed plugin agents, each with the tasks it takes;
3. the teams;
4. the workflows;
5. the core agents reused, and for which tasks;
6. what the advocate dropped, and every `overlaps_core` warning as a plain per-agent sentence ("agent x could maybe do the same work as default agent y"), each with the advocate's reason for keeping the agent or the decision to drop or reuse;
7. evaluate now or later, and the cost estimate.

On modify, change the proposal and ask again. Until the answer comes, create no task and write no file. If everything is denied, stop and report.
