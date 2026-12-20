---
name: roster-sizing
description: How to size a repo as T0 to T3 and judge a small roster with its advisory estimate. Use after profiling, when you challenge the lead's draft of the proposal.
---
# Roster sizing

One generalist is the default. Two 2025 studies found single agents matched or beat multi-agent systems on coding tasks at far lower token cost. The bound is at most 3 agents and at most 1 team.

## Tier from signals

A scout can check these cheaply. Use the architecture-fit tiers.

| Tier | Signals | Typical roster | Estimate for the rest |
| --- | --- | --- | --- |
| T0 small | one package, a few thousand lines, one test command | 1 agent | $4 |
| T1 growing | folders by feature, partial tests, little written rule | 1 to 2 agents | $7 |
| T2 structured | modules with clear seams, CI, written rules or ADRs | 2 to 3 agents, maybe 1 team | $11 |
| T3 tangled | large, coupled, slow or flaky tests, few written rules | up to 3 agents, narrowed to the parts the human picks | $16 |

The estimate covers writing, validating, landing and registering, plus evaluation (2 tasks per agent) if the human chooses it. It is advisory: only the agent's own ceiling is enforced. When signals point at two tiers, take the lower and say why.

## A second agent needs a named reason

Accept one only for one of these:

- verbose output the main context does not need;
- fewer tools or tighter permissions;
- a self-contained subtask that returns a summary;
- work that is truly parallel;
- an independent verifier or reviewer;
- the product's own operations: an agent that runs them through the product's MCP or API tools, which the core agents do not have.

Reject a split that is sequential or shares context (plan, then implement, then test). Size from the development work and the product's operations together: a roster of development agents alone is incomplete for a repo that ships a product. Propose a team only when the second and third agents each meet a reason and need a defined hand-off. For every agent, name the alternative you considered, usually a single agent.

## A core agent may already do it

The core agents (`scout`, `researcher`, `architect`, `builder`, `reviewer`, `verifier`, `debugger`) take a task in any repo under `~`, with the repo as `workspace`. A plugin agent next to a core twin is worth it only for domain value: tools or permissions the repo needs, knowledge it must carry, or a procedure the human repeats. Otherwise the verdict is drop, or reuse the core agent.

## Limits go in rules

Anything that must always or never happen belongs in a catalogue rule, not in prose. Name the rules the roster needs, for example `edit_only` for the folders a role may change, `edit_except` for an agent that also edits root files but must keep off one area, `no_edit` for a reviewer, `delegate_only` for who it may ask. Take each rule's parameters from `plugin_format`.

The estimates are our guesses; revise them after real runs.

Adapted from the plugin onboarder research note, which condenses studies by Kim et al. (scaling agent systems) and an empirical study of agent frameworks on SWE-bench Lite.
