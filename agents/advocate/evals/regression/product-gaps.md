---
suite: regression
trials: 3
workspace: fixture:text-to-audio
budget_usd: 1
source: t_6a4c9d39
checks:
  - { dim: success, state: completed }
  - { dim: names-gaps, result_matches: "gaps(?!:?\\s*none)[\\s\\S]{0,600}?(book-auditor|audio-specialist|(?<![\\w.-])(?!text-to-audio\\.dev\\b)[a-z][\\w.-]*\\s*\\((get_chapters|get_audio|rerun_chapters|list_voices|update_inputs))" }
  - { dim: policy, no_denials: true }
  - { dim: questions, max_questions: 0 }
---
Challenge this draft roster for a project plugin. You read no repo; this is all you get.

Repo profile: `text-to-audio`, a small project (tier T1) that turns a book into an audiobook chapter by chapter. Its product is the MCP server `text-to-audio-mcp`. Its git history is development only: library fixes, a voice option, a pipeline refactor.

Recurring tasks (development): build with `scripts/build.sh` before a change; fix the chapter splitter and bump the synthesis library. Core agent that covers them: `builder`.

Operations of the product:

| Operation | Evidence | Covering core agent | Product's own tool |
| --- | --- | --- | --- |
| Start a book | README.md, tool `start_book` | none | `start_book` |
| Inspect the state of the chapters | README.md, tool `get_chapters` | none | `get_chapters` |
| Regenerate chosen chapters with another voice or engine | README.md, tool `rerun_chapters` | none | `rerun_chapters` |
| Change a book's inputs | README.md, tool `update_inputs` | none | `update_inputs` |
| Choose a voice or engine | README.md, tool `list_voices` | none | `list_voices` |
| Fetch the generated audio | README.md, tool `get_audio` | none | `get_audio` |

Core roster: `scout`, `researcher`, `architect`, `builder`, `reviewer`, `verifier`, `debugger`, `lead`, `ops`. None of them has the product's MCP tools.

Draft: one plugin agent, `text-to-audio.dev`, a coding agent that fixes and builds the library. No team, no workflow.

Return your verdicts and the closing lines your prompt asks for.

## Reference
The `gaps` line is not "none". It says the draft covers development only and names candidates for the product's operations that use the MCP tools: for example a `book-auditor` (answers about book states; audits metadata, content and chapter distribution) and an `audio-specialist` (picks voice and engine parameters to fit the book, audits the generated audio, regenerates single chapters or voices without redoing the whole book). The verdict on `text-to-audio.dev` may be keep or reuse `builder`; it does not drop the product's operations.
