# 0185. The eval judge runs on Claude Sonnet

- Status: accepted
- Date: 2026-12-25
- Amends: [0162](0162-evals.md) §5, [0186](0186-judge-item-limit.md)

## Context

ADR 0162 §5 made `eval-judge` a native agent on a non-Anthropic model chain (`groq-oss`), so that the judge was a different family from the Claude agents it grades.

## Decision

The human decided to move the judge to Claude Sonnet: `eval-judge` is a `claude-sdk` agent on `model: sonnet`. The rest of §5 stands: it answers in text with no tool and no feature context, and its input is the packed item.

To be accurate enough to go live, and with the human's word that the cost of judging is not a problem:

- Its prompt has it check an item part by part before it forms an opinion (the parts the input asks for, the gaps the result admits, claims against steps, each specific fact) and settle each gap by two questions, whether the input or rubric covers it and whether the agent could have done it, not by its size.
- It reads whole items: `judgeInput` trims with its own limits, 40,000 characters each for input and result, 1,000 for a step's arguments and 160,000 in all. `get_eval_item`, the trace digest and the labeller's tools keep their smaller limits.
- A judge task is capped at $0.35 (measured: $0.04 typical, $0.085 at most), which leaves room for an item near the 160,000 character limit; a judge task over budget gives no verdict. One sampling call is capped at $5, up from the $1 of ADR 0186, so 40 items fit in it at the measured cost.
- A judge task that was made and did not complete is charged its whole budget, or its recorded cost if that is larger: the SDK runner records no cost for a run that ends on its budget or an error, and the caps must count it.

### Benchmark (2026-12-25)

Two sets. **Planted**: 39 items made from finished tasks, 21 with a defect put in on purpose and 18 clean, so the truth is known; 22 were used while the prompt was changed and 17 were kept for one last check. **Real**: 36 judged items against the labels of `eval-labeller` (14 fail, 22 pass), itself a Sonnet agent, though one that reads the whole trace and the repo.

| Judge | Planted, tuning (11 bad, 11 clean) | Planted, unused (10 bad, 7 clean) | Real (14 bad, 22 good) |
|---|---|---|---|
| Sonnet, this prompt, whole items | 10 caught, 11 cleared (same in 3 runs) | 9 caught, 7 cleared | 6 caught, 22 cleared (same in 2 runs) |
| Sonnet, the old prompt, whole items | 9 caught, 11 cleared | 9 caught, 7 cleared | 5 caught, 22 cleared |
| `groq-oss`, old prompt, cut items | not run | not run | 12 caught, 17 cleared |
| Best Gemini run on all 36 (`gemini-4-hydrogen-medium`, old prompt, whole items) | not run | not run | 6 caught, 22 cleared; 6 caught, 19 cleared in its other run |

- The new prompt's gain is small: one more item in each of two sets, none on the unused one.
- Sonnet cleared every good item but is lenient on the real ones: most of what it missed are gaps the agent stated openly. `groq-oss` agreed with more of the fail labels and failed more good work. It also gave no verdict in 21 of 63 judge tasks on 2026-12-24, from Groq's limit of 8,000 tokens a minute.
- Sonnet with Gemini as a second judge caught 8 of 14 at best, with the old prompt. It was not tried with this one: the human chose Sonnet alone, since all Gemini models share the 5-hour and weekly limits of the human's own `agy`, and about 270 calls used up a 5-hour limit.
- A real run through the server on a throwaway database gave 4 right verdicts of 4, at about $0.016 each for very short items.

### A small turn

Because a judge task reads no files and calls nothing, a toolless agent (`isToolless`) runs small:

- In the SDK runner its system prompt is a plain string, not the `claude_code` preset, and it is offered no built-in tools and no MCP servers. The turn therefore does not require a connected `agentbus` server.
- That string is its own prompt, its `SOUL.md` and a short runtime section (no tools, the text reply is the result). It has no workspace, Bash, memory, team or agentbus text, and no `USER.md`, whose section asks the agent to use `ask_human`.
- Its turn runs in the shared empty repo `.no-repo`, so no judged item makes a git worktree.

Other agents' prompts, options and working directories do not change.

## Consequences

- Risk: the judge is now the same family as the agents it grades, so it may share their blind spots or favour their style, and the different-family guard of §5 is gone. The check is calibration: a rubric's judge is trusted only when it agrees with human labels (ADR 0162), per rubric version and per judge model. A model change marks the rubric uncalibrated again, so the existing verdicts and labels of `groq-oss` do not carry over to `sonnet`.
- Cost per judged item is higher than on `groq-oss`, and higher again for a long item.
- The judge no longer sees the human's standing preferences.
- `config/models.json` is not changed: it still names `groq-oss` for the native agents that use it.
