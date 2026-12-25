# 0185. The eval judge runs on Claude Sonnet

- Status: accepted
- Date: 2026-12-25
- Amends: [0162](0162-evals.md) §5

## Context

ADR 0162 §5 made `eval-judge` a native agent on a non-Anthropic model chain (`groq-oss`), so that the judge was a different family from the Claude agents it grades.

## Decision

The human decided to move the judge to Claude Sonnet: `eval-judge` is a `claude-sdk` agent on `model: sonnet`. The rest of §5 stands: it answers in text with no tool and no feature context, and its input is the packed item.

Because a judge task is capped at $0.05, a toolless agent (`isToolless`) runs small:

- In the SDK runner its system prompt is a plain string, not the `claude_code` preset, and it is offered no built-in tools and no MCP servers. The turn therefore does not require a connected `agentbus` server.
- That string is its own prompt, its `SOUL.md` and a short runtime section (no tools, the text reply is the result). It has no workspace, Bash, memory, team or agentbus text, and no `USER.md`, whose section asks the agent to use `ask_human`.
- Its turn runs in the shared empty repo `.no-repo`, so no judged item makes a git worktree.

Other agents' prompts, options and working directories do not change.

## Consequences

- Risk: the judge is now the same family as the agents it grades, so it may share their blind spots or favour their style, and the different-family guard of §5 is gone. The check is calibration: a rubric's judge is trusted only when it agrees with human labels (ADR 0162), per rubric version and per judge model. A model change marks the rubric uncalibrated again, so the existing verdicts and labels of `groq-oss` do not carry over to `sonnet`.
- Cost per judged item is higher than on `groq-oss`; the $0.05 cap per task stays.
- The judge no longer sees the human's standing preferences.
- `config/models.json` is not changed: it still names `groq-oss` for the native agents that use it.
