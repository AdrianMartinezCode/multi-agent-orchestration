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

When a plugin agent needs the product's tools, item 2 says how it gets each one, and the proposal states these four limits before the human reviews any file:

- no MCP server can be attached to a plugin agent (the runtime reads no `.mcp.json` of the repo and the plugin format has no field for an outside server), so the agent gets the product's tools only from an `agent.ts` tool that wraps its API or CLI;
- an `agent.ts` wrapper reaches the repo only through a merged branch, because `land_plugin` refuses `agent.ts`;
- an untrusted `agent.ts` disables the agent until the human runs the trust command;
- shell allow-lists match by prefix, so `curl` or `rm` prefixes cannot be scoped safely.

Where there is no way to wrap a tool, say that the tool access is missing and let the human decide; never propose an agent that is told to use a tool it will not have.

On modify, change the proposal and ask again. Until the answer comes, create no task and write no file. If everything is denied, stop and report.
