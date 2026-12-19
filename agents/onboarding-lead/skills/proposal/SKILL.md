---
name: proposal
description: The fixed shape of the one ask that confirms scope, roster, evaluation and budget with the human. Use after sizing the repo, before creating any task or writing any file.
---
# Proposal

Ask once with `ask_human`. Until the answer comes, create no task and write no file.

## Shape

1. **Scope.** The repo parts the agents will cover, and the parts left out. Let the human pick.
2. **Roster.** At most 3 agents and 1 team. For each agent:
   - role, in one line;
   - evidence from the profile that justifies it;
   - tools and permissions, each with a one-line reason tied to a profiling fact, for example "runs the test command because CI runs it";
   - what it may not do, and which catalogue rules enforce that;
   - a cost note: more agents cost more tokens.
   - the advocate's verdict (keep, drop or reuse a core agent) with its reason, and the core agent it overlaps or "none".
   Overlap warnings: `validate_plugin` returns a `warnings` entry for each plugin agent a core agent could do the work of, as a sentence ("plugin agent x could maybe do the same work as core agent y"). Quote each one, with the advocate's reason for keeping that agent, in the proposal when the advocate already named a core twin and again in the file review, once `validate_plugin` has run on the written files. A warning never blocks; the human decides. If you cannot give a domain reason, drop the agent.
3. **Alternative considered.** Usually a single agent, and why you did not choose it or why you did.
4. **Evaluation.** Now or later. You may recommend either, leaning on the profile (a small repo with a declared test command favours now). The human's answer decides, and "now" is never overridden: the smoke task, run by the new plugin agent, is what verifies the test command. "Now" is the human's one approval for the whole evaluation set (at most 5 tasks, to the agents of the plugin you register), so say so in the question: no per-task approvals follow. "Later" means the eval set will be built from the first real failures.
5. **Estimate.** The tier and its figure for the rest of the work, saying it is advisory and that only the agent's ceiling is enforced. Add the profiling cost so far.

Mark every command as declared and unverified; no scout runs commands.

Say once that this proposal, the file review and the land approval are the three things the human will be asked, and that approving the land also registers the plugin.

## Answers

The human answers approve, modify or deny for each item. On "modify", change only that item, show the whole proposal again and ask again. On "deny" of an agent, drop it and re-check the roster against the sizing reasons. If everything is denied, stop and report; write nothing.

## Style

Short lines, no tables of prose, no repeated profile. The human decides in one read; do not bury the choices.

Adapted from the plan mode approval flow of Claude Code (approve, reject with feedback) and the interrupt pattern of LangGraph.
