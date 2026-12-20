---
name: proposal
description: The fixed shape of the one ask that confirms tasks, roster, teams, workflows, overlaps, evaluation and budget with the human. Use after the advocate answered, before creating any other task or writing any file.
---
# Proposal

Ask once with `ask_human`. This is question 1 of the three. Until the answer comes, create no task and write no file.

## Shape

Seven items, in this order. The human answers approve, modify or deny per item.

1. **Detected recurring tasks, with evidence.** Each task the researcher found, with the evidence (git log, CI file, script) and the repo part it belongs to. Let the human pick the parts in scope.
2. **Proposed plugin agents, each with the tasks it takes.** At most 3 agents. For each: role in one line; the tasks from item 1 it takes; tools and permissions, each with a one-line reason tied to a profiling fact ("runs the test command because CI runs it"); what it may not do and which catalogue rules enforce that. More agents cost more tokens.
3. **Teams.** At most 1: its lead and members, or "none" and why.
4. **Workflows.** The workflows the team or agents follow, each in one line, or "none".
5. **Core agents reused, and for which tasks.** The tasks the advocate sent to a core agent instead of a new one.
6. **What the advocate dropped, and every `overlaps_core` warning.** List what it dropped with its reason. For each plugin agent a core agent could do the work of, write one plain sentence: "agent x could maybe do the same work as default agent y", from the `warnings` entry of `validate_plugin`, with the advocate's reason for keeping the agent, or the decision to drop it or reuse the core one. A warning never blocks; the human decides. If you cannot give a domain reason, drop the agent. Repeat each sentence in the file review once `validate_plugin` has run on the written files.
7. **Evaluate now or later, and the cost estimate.** You may recommend either, leaning on the profile (a small repo with a declared test command favours now). The human's answer decides and "now" is never overridden: it is the one approval for the whole evaluation set (at most 5 tasks, to the agents of the plugin you register), no per-task approvals follow. "Later" means the eval set is built from the first real failures. Give the tier and its figure for the rest of the work, say it is advisory and that only the agent's ceiling is enforced, and add the profiling cost so far.

Mark every command as declared and unverified; no scout runs commands.

When a plugin agent needs the product's tools, put in item 2 how it gets each one, and state these four limits in the proposal, before the human reviews any file:

- no MCP server can be attached to a plugin agent (the runtime reads no `.mcp.json` of the repo and the plugin format has no field for an outside server), so the agent gets the product's tools only from an `agent.ts` tool that wraps its API or CLI;
- an `agent.ts` wrapper reaches the repo only through a merged branch, because `land_plugin` refuses `agent.ts`;
- an untrusted `agent.ts` disables the agent until the human runs the trust command;
- shell allow-lists match by prefix, so `curl` or `rm` prefixes cannot be scoped safely.

Where there is no way to wrap a tool, say that the tool access is missing and let the human decide. Never propose an agent that is told to use a tool it will not have.

Say once that this proposal, the file review and the land approval are the three things the human will be asked, and that approving the land also registers the plugin. There is no fourth question.

## Answers

On "modify", change only that item, show the whole proposal again and ask again. On "deny" of an agent, drop it and re-check the roster against the sizing reasons. If everything is denied, stop and report; write nothing.

## Style

Short lines, no tables of prose, no repeated profile. The human decides in one read; do not bury the choices.

Adapted from the plan mode approval flow of Claude Code (approve, reject with feedback) and the interrupt pattern of LangGraph.
