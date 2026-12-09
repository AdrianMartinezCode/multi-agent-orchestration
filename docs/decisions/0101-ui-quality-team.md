# 0101. A UI quality team that uses the browser capability

- Status: accepted; superseded in part by [0106](0106-devserver-capability.md) (the caller no longer starts the page; the agents do)
- Date: 2026-12-09

## Context

The page lags behind the features: agent souls ([0098](0098-every-agent-has-a-soul.md)) don't appear on it, teams ([0096](0096-teams.md)) are hard to see on the Agents tab, and the chat view feels dated. Until now, checking the page meant a human, or a Claude Code session following [0056](0056-browser-check.md). The human asked for agents, possibly a team, to take four kinds of task: audit a page against the product docs, check that a feature's spec shows on the page, act on a piece of user feedback, and iterate a view that feels old. The research on existing skills and on LLM usability evaluation is in [docs/research/ui-agents](../research/ui-agents/README.md).

[0100](0100-capabilities.md) gave agents a headless browser as an opt-in capability (`capabilities: [browser]`, Playwright MCP). By default Playwright MCP refuses `file://` URLs, which a designer needs in order to look at its own mockups. The browser also only reaches servers that are already running: an agent's Bash runs in the foreground only.

## Decision

- **Team `ui`** ("UI quality") with three new Claude agents:
  - **`ui-lead`** routes. It never reads code or looks at pages. It hands steps with `create_task` to `ux-evaluator`, `ui-designer` and, outside the team, `builder` (dev team, which stays the only writer of code). A redesign or fix is built only after the caller approves the design. After the build there is one fix round, as with `lead`. The lead asks the caller for the page URL when the task has none, and again for the builder's branch before the check.
  - **`ux-evaluator`** looks at pages and reports validated findings. It covers heuristic evaluation, cognitive walkthrough, spec coverage, reproducing feedback, and checking a built branch. For audit, coverage, redesign and check it runs `ux-inspector` subagents, one per lens. It then merges their findings and validates each against the screenshots: severity 0–4, with 0 dropped. For feedback it may inspect alone when the first screenshots and the code already settle the remark.
  - **`ui-designer`** turns findings, feedback or a request into a design: `runs/<id>/DESIGN.md` (problem, direction, components, states, copy, acceptance checks) and a static `runs/<id>/mockup.html`. It opens the mockup in its browser and screenshots it. It does not change production code.
- **The evaluator and the designer use the `browser` capability** ([0100](0100-capabilities.md)), not a tool of their own. Their `rules/browser.pl` keep it on this machine ([0005](0005-local-only.md)):
  - `http://localhost` and `http://127.0.0.1` only (`local_pages_only`);
  - for the designer, also `file://` URLs of `.html` files under a `runs/` folder, for its mockups.
- **A new browser option `file_urls: true`** passes `--allow-unrestricted-file-access` to Playwright MCP, so the browser may open `file://` URLs. Agents that set it should narrow which files their rules allow, as the designer's do. It is off by default.
- **`pnpm sandbox:ui [port] [minutes]`** serves the live demo page (`sandbox:live`'s seeded database and scripted Claude, so nothing costs money) on a chosen port. It stops by itself after 30 minutes by default. The caller starts it from a checkout of the branch to look at. This keeps the agents away from the human's sandbox on 7799 and the server on 7777.
- **Skills, written for this repo** after the methods in the research and credited in each one: `page-capture`, `heuristic-evaluation`, `cognitive-walkthrough` and `spec-coverage` for the evaluator; `ui-redesign`, `interface-guidelines` and `chat-ui-patterns` for the designer.
- **Least privilege through `rules/*.pl`**: the evaluator and the designer edit only under `runs/` and create no tasks. The lead edits nothing and tasks only its two members and `builder`.

## First real run

The task was user feedback, "I don't see the agents' team distribution on the Agents tab", sent to `team:ui` with a `sandbox:ui` URL. It ran on an earlier version of this design: the agents used a code tool, `capture_page`, which this ADR replaces with the browser capability. It stopped at the design approval and cost $2.18 in all (evaluator $0.65, designer $1.27).

- The evaluator reproduced the remark (S3). It found the cause in `AgentBoard.tsx`, a flat grid that never reads `team`, while the Threads rail already groups agents with `rosterGroups()`.
- The designer proposed team sections with a lead badge, a "No team" section and a summary line. It covered the broken-agent, no-teams and no-agents states, and wrote 12 acceptance checks.

The run led to these changes:

- The evaluator may skip the inspector subagents for feedback.
- The designer must hand off screenshots taken after its last edit. In the run, its desktop screenshot predated the last fix.
- Both agents are told to search with the Grep tool rather than `grep` in Bash. `grep "a\|b"` is denied as shell syntax, and it was tried twice.

A second run gave the same feedback straight to `ux-evaluator`, this time with the browser capability. It cost $0.50. The browser calls (`browser_resize`, `browser_navigate`, `browser_snapshot`, `browser_take_screenshot`, `browser_click`) were all allowed by `capability_allowed/2`. The run reproduced the remark again, with a second, plausible finding: every card says "Reaches: nobody", even the lead's. It led to two more changes:

- A relative `filename` saves a screenshot in the agent's working directory, so the skill now points screenshots at `runs/ui/`.
- `git grep` with a quoted `|` was still tried, so the prompt now says that a `|` anywhere in a command is denied.

The build round then ran on the first task. The human approved the design and `builder` built it, tests first ($1.12). The human started `pnpm sandbox:ui` from the builder's branch, and `ux-evaluator` checked it in the browser at 1440 px, 390 px and in dark mode ($1.19). The verdict was pass: 10 of the 12 acceptance checks were seen on the page, and the other 2 need states the demo data lacks. The lead's whole tree cost $5.14. The change is [0102](0102-agents-tab-by-team.md).

A coverage task on agent souls ([0098](0098-every-agent-has-a-soul.md)) ran `ux-inspector` subagents for two lenses ($0.89). The verdict was fail: no screen shows a soul (S4). It also found a real bug: the agent drawer prints "[object Object]" for skills, capabilities and subagents. The run made no denied calls, and the evaluator dropped two inspector findings during validation.

## Alternatives considered

- **An `agent.ts` code tool (`capture_page`)** that walks a whole flow in one call and blocks every request that leaves the machine. It was built first. It was dropped once [0100](0100-capabilities.md) landed, so that agents have one browser path and one gate rule.
- **One UI agent.** Evaluation and design pull in different directions: one finds problems, the other proposes a change. The research shows evaluation needs several lenses plus a validation step. A lead also keeps the approval gate out of both prompts.
- **The designer writes the code.** Two writers of `web/` would compete with `builder` and skip the tests-first flow.
- **Vendoring the external skills as files.** They target other tools (Chrome MCP, Figma, Next.js) and vary in quality. Our skills follow their methods for this page and credit them.
- **Letting agents start the page themselves.** That needs a dev-server capability ([0100](0100-capabilities.md) names it as the next piece). Until it exists, the caller starts `sandbox:ui` and the lead asks for the URL.

## Consequences

- A UI change can go from feedback to a checked branch with one approval. The human still starts the page twice: once to evaluate it and once to check the branch.
- LLM evaluation misses problems that span several screens and produces false positives. The skills ask for a cross-screen pass and for validation, and the human still reviews.
- `file_urls` lets a browser read any local file it is pointed at. Only agents with a rule that narrows the paths should set it.
- The builder cannot look at its own UI change: it lacks a page URL, so the evaluator's check does it. It also cannot add the `Co-Authored-By` trailer, because the gate denies the `<>` it needs.
