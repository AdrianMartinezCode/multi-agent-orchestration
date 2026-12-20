# 0170. Onboarding sees the operations of a product

- Status: accepted
- Date: 2026-12-20

## Context

The onboarding team profiled a repo for its development work only. Run t_6a4c9d39 onboarded `text-to-audio`, an MCP server that turns a book into an audiobook. The researcher read the git history and the scripts and found a coding workflow. The README listed six MCP tools (`start_book`, `get_chapters`, `rerun_chapters`, `update_inputs`, `list_voices`, `get_audio`), and that table was not read as a list of what the product does. The advocate pushed back on every plugin agent ([ADR 0165](0165-onboarding-team.md)), so the proposal was one coding agent (`dev`) that duplicates `builder`. The human gave feedback on it twice (fb_59223f3d, fb_bc09a0b0):
- the plugin should have domain agents that use the MCP tools, such as a book auditor (answers about book states; audits metadata, content and chapter distribution) and an audio specialist (picks voice and engine parameters to fit the book; audits generated audio; regenerates single chapters or voices without redoing the whole book);
- an agent that works on a product through its files, when the product has its own tool for that work, is wrong.

The cause is in the prompts. The researcher asked only "what does this repo's work repeat?". The advocate had one direction: drop. Nothing asked what a user does with the product, or checked what the draft misses.

## Decision

Prompt changes, no code:

1. **The researcher** answers a second question: what do people do with the product? A new step reads the README, `docs/`, the declared entry points, the MCP tool lists and the API routes, and its result gets a second table, **Operations of the product**: operation, evidence (tool name or doc `path:line`), covering core agent or "none", and the product's own tool (MCP or API) or "none". A core agent has none of the product's tools, so that is a reason for "none". The `repo-profiling` skill says the same. The output limit goes from 60 to 80 lines.
2. **The advocate** takes the operations table as input, asks for it when the repo is a product and it is missing, and has a fifth check, **the gaps**: each recurring operation no candidate takes, with the candidate to add, the product tools it would use and the rule that confines it. A candidate that edits the product's files when the product has its own tool for the work is a defect. Its closing lines get a `gaps` line. `roster-sizing` accepts one more reason for a separate agent (the product's own operations, through tools the core agents lack) and sizes the development and the product work together.
3. **The onboarding lead** asks the researcher for both tables, weighs domain agents before a coding agent, tells the agent that does the product's operations to use the product's MCP or API tools and not to edit the product's files, with rules that match, and sends the advocate both tables. An agent for an accepted gap is added before the human is asked. The workflow files `research.md`, `advocate.md` and `build.md` say the same, since the lead follows them step by step.
4. **A regression test** (`test/onboarding-product-operations.test.ts`) over a fixture, `evals/fixtures/text-to-audio/`: the README of an MCP server with those six tools, and development history and scripts only. It checks the prompts, skills and workflow steps (the table with its four columns, the gaps check and line, the lead's draft and the tool rule), and the grading of two live eval cases against good and bad answers. Run against the prompts as they were before this ADR, 15 of its 25 tests fail (the researcher, the advocate and the lead); the other three failed on the workflow files before they were edited; all 25 pass after.
5. **Two live eval cases**: `agents/advocate/evals/regression/product-gaps.md` (a draft with only a coding agent must get a `gaps` line naming domain candidates) and `agents/onboard-researcher/evals/regression/product-operations.md` (the table and the six tools from the fixture). They have not been run with a model.

The size line of the advocate (3 agents, 1 team) and the rule that a duplicate of a core agent needs a domain reason stay as they are.

## Consequences

- A repo that ships a product gets domain agents that use the product's tools, not only a copy of `builder`; the human sees them in question 1 with the advocate's reason.
- The researcher reads more (docs and tool lists) and may spend more of its $3; the output is longer by one table.
- The checks on prompts are phrase checks: they fail when the wording is lost, and say nothing on whether a model follows it. That is what the two live cases are for, and the human's calibration of them is pending.
- **Watch:**
  - whether the advocate now over-adds, and a roster goes over the size line with product agents;
  - whether a product with no MCP or API tool gets an "Operations" table of guesses; the prompt says "not found" over a guess, and the evidence column shows it.

## As built

Built through `team:dev` in two pieces (tasks t_78c6598e: the prompts, t_5229feb2: the test and this ADR). Where it differs from the decision above:

- **Fixture:** it is in `evals/fixtures/text-to-audio/`, not under `test/`, because a live case reads its workspace from there (`workspace: fixture:text-to-audio`); the test reads the same files.
- **Workflow files:** the test found that `research.md`, `advocate.md` and `build.md` still asked only for the recurring tasks and the task list, against the lead's prompt. They were fixed in this piece, a few lines each.
- **Scripted run:** none. The dry-turn harness of [ADR 0168](0168-evals-first-review-fixes.md) scripts the evals lead through the real gate; the onboarding turns are model output, so there is nothing for a script to stand in for. The names `book-auditor` and `audio-specialist` are asked of a model by the live case only.
- **How the agent gets the product's tools (fix round):** the decision above told the domain agent to use the product's MCP or API tools, but the runtime cannot give a plugin agent an external MCP server: `settingSources` is empty so a repo's `.mcp.json` is not read, `mcpServers` holds only `agentbus` and the capability servers with `strictMcpConfig` (`src/adapters/claude/sdk-runner.ts`, `src/adapters/claude/args.ts`), the capabilities are `browser` and `devserver` (not allowed for plugins), and `plugin_format` has no field for an outside server. The one route is an `agent.ts` tool that wraps the product's API or CLI, built by a `builder` task and trusted by the human. The lead prompt (step 3) and `build.md` now say so: the proposal states how each domain agent gets each tool, flags missing tool access for the human to decide, and no agent is told to use a tool it will not have. A product that only ships an MCP server with no API or CLI to wrap stays a gap the human sees.
- **Not done:** the live cases are not run, and the proposal skill's seven items are as before (the operations show under the detected tasks and the plugin agents).
- **Feedback and run:** fb_59223f3d, fb_bc09a0b0; run t_6a4c9d39.
